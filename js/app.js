/*
 * Update Tracker 메인 스크립트: 데이터 읽기 → 키워드 필터 → AI 필터 → 화면 그리기, GitHub 동기화, 이벤트.
 *
 * 연결: index.html 맨 아래에서 이 순서로 불러와요 (앞의 셋이 만든 전역 KoTranslate, AI, GH를 여기서 써요)
 *   <script src="js/translator-ko.js"></script>
 *   <script src="js/ai.js"></script>
 *   <script src="js/github.js"></script>
 *   <script src="js/app.js"></script>
 */
/* ──────────────────────────────────────────────────────────
 * 데이터: data/data.json (수집 결과)을 읽어서 키워드별 카드로 바꿔요.
 * data.json 형식: { updated, queries, items: [{ id, source: '뽐뿌'|'뉴스', title, shop, price, link, published }] }
 * 키워드: keywords.json { keywords: [{ keyword, query }] } — 수집(collect.py)이 이 검색어로 Google 뉴스를 모아요.
 *         GitHub에 연결하면 페이지에서 키워드를 바꿀 때 이 파일을 대신 고쳐 줘요 (아래 GitHub 동기화)
 * 1차 거르기: 키워드가 제목에 들어 있는 글만 그 키워드 칸에 넣어요 (띄어쓰기·대소문자 무시)
 * 2차 거르기: "관심사에 맞는 글만 보기"를 누르면 AI가 판단해요 (아래 LLM 판단)
 * ────────────────────────────────────────────────────────── */
const DATA_URL = 'data/data.json';
const KEYWORDS_URL = 'keywords.json';
let ITEMS = [];            // data.json의 items 그대로
let DATA_UPDATED = null;   // data.json의 updated (마지막 수집 시각)
let DATA_QUERIES = null;   // data.json의 queries (그 수집에 쓴 검색어)
let dataError = null;

const norm = (s) => String(s).toLowerCase().replace(/\s+/g, '');
const mmdd = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : `${d.getMonth() + 1}.${String(d.getDate()).padStart(2, '0')}`; };

// 키워드 × 글 → 카드 목록. 같은 글이 여러 키워드에 걸리면 키워드마다 카드가 생겨요 (id = 글id|키워드)
let dealsMemo = { key: null, list: [] };
function allDeals() {
  const key = state.keywords.join('\u0001') + '|' + ITEMS.length + '|' + DATA_UPDATED;
  if (dealsMemo.key === key) return dealsMemo.list;
  const list = [];
  for (const kw of state.keywords) {
    for (const it of ITEMS) {
      if (!norm(it.title).includes(norm(kw))) continue;
      list.push({
        id: it.id + '|' + kw, item: it.id, kw, src: it.source, title: it.title, url: it.link,
        start: mmdd(it.published), end: null, ts: it.published || '', similar: []
      });
    }
  }
  dealsMemo = { key, list };
  return list;
}

async function fetchStatic(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}

async function loadData() {
  try {
    // GitHub에 연결돼 있으면 저장소에서 바로 읽어요 (Pages 배포나 git pull을 기다리지 않아도 최신)
    let data = null;
    if (GH.isConnected()) {
      try { data = await GH.readJson(DATA_URL); } catch (e) { console.warn('저장소에서 못 읽어서 페이지 파일을 써요:', e); }
    }
    if (!data) data = await fetchStatic(DATA_URL);
    ITEMS = Array.isArray(data.items) ? data.items : [];
    DATA_UPDATED = data.updated || null;
    DATA_QUERIES = Array.isArray(data.queries) ? data.queries : null;
    dataError = null;
  } catch (e) {
    dataError = e.message;
  }
  updateLast();
  render();
}

/* 키워드 개선 에이전트: LLM이 1단계(키워드) 필터에 넣을 포함어·제외어를 추천해요 (아래 suggestFilters → state.sugCache).
 * 아래 둘은 ai/suggest-prompt.md, ai/suggest-schema.json을 못 읽었을 때 쓰는 기본값이에요 (같은 내용의 요약). */
const SUGGEST_SCHEMA = {
  type: 'object',
  properties: { add_word: { type: 'string' }, exclude_word: { type: 'string' }, reason: { type: 'string' } },
  required: ['add_word', 'exclude_word', 'reason']
};
const SUGGEST_PROMPT = [
  'You improve a keyword filter for one shopper in Korea who only wants news about discounts, sales, and deals on the Keyword.',
  'Kept headlines are real deals. Removed headlines are not deals.',
  'add_word: ONE word describing a price cut (discount, sale, special price, coupon) to add to the search query. Not a word already in the query.',
  'exclude_word: ONE word that appears in the removed headlines but not in the kept headlines (launch, overseas, earnings, review).',
  'Never use the keyword, a brand, a store, or a product name. Write "none" when no word fits.',
  'Give the reason in one short sentence.'
].join('\n');

/* Prompt API(ai.js)와 Translator API(translator-ko.js)가 둘 다 있어야 판단할 수 있어요. */
const LLM_SUPPORTED = AI.isSupported() && KoTranslate.isSupported();
const STORE_KEY = 'update-tracker:v1';

/* ────────────────────────── 상태 ────────────────────────── */
const saved = (() => { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch (e) { return {}; } })();
let hadSavedKeywords = Array.isArray(saved.keywords);         // 처음 온 브라우저면 keywords.json의 목록으로 시작해요
const state = {
  keywords: saved.keywords || [],                              // 키워드 목록 + 순서
  queries: saved.queries || {},                                // 1단계 필터의 포함어 { 키워드: '키워드 포함어' } (없으면 키워드 그대로)
  selected: saved.selected || [],                              // 선택한 키워드
  kwSort: saved.kwSort || 'manual',                            // manual | asc | desc
  dealSort: saved.dealSort || 'end',                           // end | start
  expanded: !!saved.expanded,                                  // 태그 박스 펼침
  aiCache: saved.aiCache || {},                              // AI 판단 결과 { '글id|키워드': { ok: true(맞음) | false(안 맞음), hash: 판단할 때 쓴 prompt.md의 해시 } }
  excludes: saved.excludes || {},                              // 1단계 필터의 제외어 { 키워드: [제외어] }
  dismissed: saved.dismissed || [],                            // 닫은 제안 id
  sugCache: saved.sugCache || {},                              // LLM 추천 { '키워드|검색어': { add: 포함어 | null, exclude: 제외어 | null } | false(추천 없음) }
  dirty: !!saved.dirty,                                        // 저장소에 아직 저장하지 못한 키워드 변경이 있는지
  // 저장하지 않는 상태
  llm: 'idle', judged: 0, dialog: null, flash: null, open: {}, drag: null,
  sync: 'idle',        // idle | saving | collecting | late | error  (GitHub 동기화)
  syncError: null,
  ghDialog: null       // GitHub 연결 창 { repo, token, busy, error }
};
function persist() {
  const { keywords, queries, selected, kwSort, dealSort, expanded, aiCache, excludes, dismissed, sugCache, dirty } = state;
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ keywords, queries, selected, kwSort, dealSort, expanded, aiCache, excludes, dismissed, sugCache, dirty })); } catch (e) {}
}
function set(patch) { Object.assign(state, patch); noteKeywordChange(); persist(); render(); }

/* ────────────────────────── GitHub 동기화 ──────────────────────────
 * 화면의 키워드(와 검색어)가 저장소의 keywords.json과 달라지면 잠시 뒤 commit해요.
 * 수집은 바로 돌지 않아요. 다음 정기 수집(15분마다)이 그동안 바뀐 키워드를 한 번에 반영하고,
 * data.json에 새 검색어가 반영되면 화면을 새로 그려요.
 * 연결하지 않았으면 아무것도 보내지 않고, 키워드는 이 브라우저의 화면 필터로만 써요. */
let REMOTE = null;          // 저장소의 keywords.json 목록 [{ keyword, query }] (연결했을 때만)
let syncTimer = null, scheduledSig = null, failedSig = null, syncing = false;
let pollGen = 0, pollTimer = null;

// 1단계(키워드) 필터 → Google 뉴스 검색어. 예: 키워드 '모니터', 포함어 '할인', 제외어 '해외' → '모니터 할인 -해외'
const baseQuery = (k) => state.queries[k] || k;                                                         // 키워드 + 포함어
const queryOf = (k) => [baseQuery(k), ...(state.excludes[k] || []).map((w) => '-' + w)].join(' ');   // 제외어는 -단어로 붙여요
// 거꾸로: 저장소의 검색어 → 포함어 부분과 제외어 목록
function splitQuery(keyword, query) {
  const tokens = String(query).split(/\s+/).filter(Boolean);
  const isEx = (t) => /^-./.test(t);
  return { base: tokens.filter((t) => !isEx(t)).join(' ') || keyword, excludes: tokens.filter(isEx).map((t) => t.slice(1)) };
}
const kwList = () => state.keywords.map((k) => ({ keyword: k, query: queryOf(k) }));
const sig = (list) => JSON.stringify(list.map((x) => [x.keyword, x.query]).sort());   // 순서만 바뀐 건 같은 것으로 봐요
function toKwList(data) {
  const out = [];
  for (const raw of (data && data.keywords) || []) {
    const keyword = String((raw && raw.keyword) || (typeof raw === 'string' ? raw : '')).trim();
    if (!keyword || out.some((x) => x.keyword === keyword)) continue;
    out.push({ keyword, query: String((raw && raw.query) || keyword).trim() });
  }
  return out;
}

function noteKeywordChange() {
  if (!GH.isConnected() || !REMOTE) return;
  const now = sig(kwList());
  state.dirty = now !== sig(REMOTE);
  if (syncing || now === scheduledSig) return;
  clearTimeout(syncTimer);
  scheduledSig = null;
  if (state.dirty && now !== failedSig) {      // 실패한 내용은 자동으로 다시 보내지 않아요 ("다시 시도하기"로만)
    scheduledSig = now;
    syncTimer = setTimeout(pushKeywords, 1500); // 연달아 고치면 한 번에 모아서 저장
  }
}

function commitMessage(list) {
  const before = new Map(REMOTE.map((x) => [x.keyword, x.query]));
  const parts = [];
  for (const x of list) {
    if (!before.has(x.keyword)) parts.push('+' + x.keyword);
    else if (before.get(x.keyword) !== x.query) parts.push(`${x.keyword} → ${x.query}`);
  }
  for (const k of before.keys()) if (!list.some((x) => x.keyword === k)) parts.push('−' + k);
  return '키워드: ' + parts.slice(0, 5).join(', ') + (parts.length > 5 ? ` 외 ${parts.length - 5}개` : '');
}

async function pushKeywords() {
  clearTimeout(syncTimer);
  scheduledSig = null;
  if (syncing || !GH.isConnected() || !REMOTE) return;
  const list = kwList();
  if (sig(list) === sig(REMOTE)) return;
  syncing = true;
  set({ sync: 'saving', syncError: null });
  try {
    await GH.saveKeywords(list, commitMessage(list));
    REMOTE = list;
    failedSig = null;
    syncing = false;
    set({ sync: 'collecting' });   // set → 저장하는 동안 또 바뀌었으면 다시 예약돼요
    waitForCollect();
  } catch (e) {
    failedSig = sig(list);
    syncing = false;
    set({ sync: 'error', syncError: e.message });
  }
}

// 다음 정기 수집이 끝나 data.json에 지금 검색어가 반영될 때까지 1분마다 확인해요 (최대 40분: 15분 주기 + GitHub이 밀리는 시간)
const collected = () => !!DATA_QUERIES
  && JSON.stringify([...new Set(kwList().map((x) => x.query))].sort()) === JSON.stringify(DATA_QUERIES.slice().sort());
function waitForCollect() {
  clearTimeout(pollTimer);
  const gen = ++pollGen;
  const until = Date.now() + 40 * 60000;
  const tick = async () => {
    await loadData();
    if (gen !== pollGen || state.sync !== 'collecting') return;
    if (collected()) { set({ sync: 'idle' }); return; }
    if (Date.now() > until) { set({ sync: 'late' }); return; }
    pollTimer = setTimeout(tick, 60000);
  };
  tick();
}

// 페이지를 다시 열었을 때: 저장은 됐는데 아직 수집에 반영되지 않은 키워드가 있으면 이어서 기다려요
function resumeWait() {
  if (!GH.isConnected() || !REMOTE || state.dirty || state.sync !== 'idle' || !DATA_QUERIES || collected()) return;
  set({ sync: 'collecting' });
  waitForCollect();
}

function stopSync() {
  clearTimeout(syncTimer);
  clearTimeout(pollTimer);
  pollGen++;
  REMOTE = null;
  scheduledSig = failedSig = null;
}

// 저장소(연결했을 때) 또는 페이지의 keywords.json을 읽어 화면 키워드에 반영해요
async function loadKeywords() {
  let list = null;
  if (GH.isConnected()) {
    try {
      list = toKwList(await GH.readJson(KEYWORDS_URL));
    } catch (e) {
      if (e.status === 404) { list = []; state.dirty = state.keywords.length > 0; }   // 저장소에 아직 파일이 없으면 화면의 키워드로 만들어요
      else { state.sync = 'error'; state.syncError = e.message; }
    }
    if (list) REMOTE = list;
  }
  if (!list) {
    try { list = toKwList(await fetchStatic(KEYWORDS_URL)); } catch (e) { render(); return; }
  }
  if (REMOTE && state.dirty) { set({}); return; }   // 저장하지 못한 변경이 남아 있으면 그걸 다시 저장해요
  const follow = !!REMOTE || !hadSavedKeywords;   // 연결돼 있거나 처음 온 브라우저면 keywords.json을 그대로 따라요
  const patch = { queries: {}, excludes: { ...state.excludes } };
  for (const x of list) {
    const f = splitQuery(x.keyword, x.query);
    if (f.base !== x.keyword) patch.queries[x.keyword] = f.base;
    if (!follow) continue;                          // 연결하지 않은 브라우저의 제외어는 그 브라우저 것 그대로 둬요
    if (f.excludes.length) patch.excludes[x.keyword] = f.excludes; else delete patch.excludes[x.keyword];
  }
  if (follow) {
    for (const k of Object.keys(patch.excludes)) if (!list.some((x) => x.keyword === k)) delete patch.excludes[k];   // 없어진 키워드의 제외어 정리
    // 연결돼 있거나 처음 온 브라우저면 keywords.json의 목록을 따라요 (화면에서 정한 순서는 유지)
    const remote = list.map((x) => x.keyword);
    patch.keywords = state.keywords.filter((k) => remote.includes(k)).concat(remote.filter((k) => !state.keywords.includes(k)));
    patch.selected = state.selected.filter((k) => patch.keywords.includes(k));
    hadSavedKeywords = true;
  }
  set(patch);
}

// 연결 직후: 화면의 키워드가 저장소와 다르면 화면의 키워드를 저장해요
async function afterConnect() {
  try {
    REMOTE = toKwList(await GH.readJson(KEYWORDS_URL));
  } catch (e) {
    if (e.status !== 404) throw e;
    REMOTE = [];
  }
  failedSig = null;
  set({ sync: 'idle', syncError: null });
  loadData();
}

/* ────────────────────────── 유틸 ────────────────────────── */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const num = (d) => { if (!d) return 0; const [m, day] = d.split('.'); return +m * 100 + +day; };
const obj = (w) => { const c = w.charCodeAt(w.length - 1); return c >= 0xAC00 && c <= 0xD7A3 && (c - 0xAC00) % 28 ? '을' : '를'; };
const ro = (w) => { const c = w.charCodeAt(w.length - 1); const j = c >= 0xAC00 && c <= 0xD7A3 ? (c - 0xAC00) % 28 : 0; return j && j !== 8 ? '으로' : '로'; };   // 받침이 있으면 '으로' (ㄹ 받침은 '로')
const icon = {
  x: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  chev: (up) => `<svg aria-hidden="true" class="chev${up ? ' up' : ''}" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`,
  left: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M11 18l-6-6 6-6"/></svg>',
  right: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  grip: '<svg aria-hidden="true" class="grip" width="12" height="16" viewBox="0 0 12 16" fill="#4E5968"><circle cx="3.5" cy="4" r="1.3"/><circle cx="8.5" cy="4" r="1.3"/><circle cx="3.5" cy="8" r="1.3"/><circle cx="8.5" cy="8" r="1.3"/><circle cx="3.5" cy="12" r="1.3"/><circle cx="8.5" cy="12" r="1.3"/></svg>'
};

function sortedKeywords() {
  const list = state.keywords.slice();
  if (state.kwSort === 'asc') list.sort((a, b) => a.localeCompare(b, 'ko'));
  if (state.kwSort === 'desc') list.sort((a, b) => b.localeCompare(a, 'ko'));
  return list;
}
// 1단계 필터의 뒷부분: 그 키워드의 제외어가 제목에 하나라도 있으면 빼요 (띄어쓰기·대소문자 무시)
function isExcluded(d) { return (state.excludes[d.kw] || []).some((w) => norm(d.title).includes(norm(w))); }
// 글을 짧은 지문(해시)으로 바꿔요 (FNV-1a 32비트). 내용이 한 글자만 달라도 값이 달라져서, prompt.md를 고쳤는지 알 수 있어요
function hashText(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
let promptHash = null;   // 지금 prompt.md의 해시. "관심사에 맞는 글만 보기"를 누를 때마다 다시 읽어요
// 지금 prompt.md로 판단해 저장해 둔 결과: true(맞음) | false(안 맞음) | undefined(없음 → 모델에게 보내야 함)
// 해시가 다르면(prompt.md를 고친 뒤면) 예전 기준으로 판단한 결과라서 없는 것으로 봐요. 해시 없이 저장된 예전 형식(true/false)도 마찬가지예요
function verdict(id) {
  const v = state.aiCache[id];
  return v && typeof v === 'object' && v.hash === promptHash ? v.ok : undefined;
}
function isHiddenByLlm(d) { return state.llm !== 'idle' && verdict(d.id) === false; }
function dealsFor(kw) {
  const items = allDeals().filter((d) => d.kw === kw && !isExcluded(d) && !isHiddenByLlm(d));
  const newer = (a, b) => (b.ts || '').localeCompare(a.ts || '');   // 최신 글이 위로
  if (state.dealSort === 'end') items.sort((a, b) => (num(a.end) || 9999) - (num(b.end) || 9999) || newer(a, b));
  else items.sort(newer);
  return items;
}
/* 필터 제안: LLM이 추천해 둔 포함어·제외어(state.sugCache)를 지금 데이터로 다시 확인해서 한 번에 하나씩 보여줘요 */
const sugKey = (kw) => kw + '|' + queryOf(kw);
const sugOf = (kw) => { const c = state.sugCache[sugKey(kw)]; return c === false || (c && 'add' in c) ? c : undefined; };   // 예전 형식은 없는 것으로 봐요
const passedDeals = () => allDeals().filter((d) => !isExcluded(d));                 // 1단계(키워드) 필터를 통과한 글: 키워드가 제목에 있고 제외어는 없음
const passedOf = (kw) => passedDeals().filter((d) => d.kw === kw);                  // 그중 한 키워드의 글
const newsOf = (kw) => passedOf(kw).filter((d) => d.src === '뉴스');
const removedNews = (kw) => newsOf(kw).filter((d) => verdict(d.id) === false);
function currentSuggestion() {
  if (state.llm !== 'on') return null;
  for (const kw of state.keywords) {
    const hit = sugOf(kw);
    if (!hit) continue;
    const news = newsOf(kw), removed = removedNews(kw);
    if (removed.length < 2) continue;
    const cause = `‘${kw}’ 뉴스 ${news.length}개 중 ${removed.length}개가 관심사와 달랐어요`;
    if (hit.exclude) {   // 제외어: 화면에서 바로 빠지고, 검색어에도 -단어로 붙어요
      const id = `x:${kw}:${hit.exclude}`;
      const gone = passedOf(kw).filter((d) => norm(d.title).includes(norm(hit.exclude)));
      if (gone.length && !state.dismissed.includes(id)) {
        return { id, kw, exclude: hit.exclude, canApply: true, cause,
          title: `제외어 ‘${hit.exclude}’${obj(hit.exclude)} 추가하면 ${gone.length}개가 빠져요`, evidence: gone.slice(0, 3).map((d) => d.title) };
      }
    }
    if (hit.add) {       // 포함어: 검색어만 바꾸는 것이라 저장소에 연결돼 있어야 해요
      const query = `${baseQuery(kw)} ${hit.add}`, id = `q:${kw}:${query}`;
      if (!state.dismissed.includes(id)) {
        return { id, kw, query, canApply: GH.isConnected(), needsGithub: !GH.isConnected(), cause,
          title: `검색어를 ‘${query}’${ro(query)} 바꿔서 모을까요?`, evidence: removed.slice(0, 3).map((d) => d.title) };
      }
    }
  }
  return null;
}

/* ────────────────────────── 렌더 ────────────────────────── */
const app = document.getElementById('app');
const dialogRoot = document.getElementById('dialog-root');
function updateLast() {
  const el = document.getElementById('last');
  if (dataError) { el.textContent = `데이터를 불러오지 못했어요 (${dataError}) · localhost 주소로 열었는지 확인해요`; return; }
  if (!DATA_UPDATED) { el.textContent = '데이터 불러오는 중…'; return; }
  const min = Math.round((Date.now() - new Date(DATA_UPDATED)) / 60000);
  const d = new Date(DATA_UPDATED);
  el.textContent = '마지막 수집: ' + (min < 1 ? '방금' : min < 60 ? `${min}분 전` : min < 1440 ? `${Math.floor(min / 60)}시간 전`
    : `${mmdd(DATA_UPDATED)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
}
updateLast();

function renderTagBox() {
  if (!state.keywords.length) {
    return `<section class="box" aria-label="키워드"><p class="empty-kw">키워드를 추가하면 할인 소식을 모아볼 수 있어요</p></section>`;
  }
  const manual = state.kwSort === 'manual';
  const chips = sortedKeywords().map((k) => {
    const sel = state.selected.includes(k);
    const ex = state.excludes[k] || [];
    const q = baseQuery(k);
    const qLabel = q === k ? '' : q.startsWith(k + ' ') ? '+' + q.slice(k.length + 1) : '검색: ' + q;
    return `<div class="chip${sel ? ' sel' : ''}${state.flash === k ? ' flash' : ''}${manual ? ' manual' : ''}" data-k="${esc(k)}" ${manual ? 'draggable="true"' : ''}>
      ${manual ? icon.grip : ''}
      <button type="button" class="chip-k" data-act="toggle" aria-pressed="${sel}">${esc(k)}</button>
      ${qLabel ? `<button type="button" class="chip-ex" data-act="unquery" aria-label="검색어 ${esc(q)}${obj(q)} ${esc(k)}${ro(k)} 되돌리기">${esc(qLabel)}</button>` : ''}
      ${ex.map((w) => `<button type="button" class="chip-ex" data-act="unexclude" data-w="${esc(w)}" aria-label="제외어 ${esc(w)} 빼기">−${esc(w)}</button>`).join('')}
      <button type="button" class="chip-x" data-act="delete" aria-label="${esc(k)} 삭제">${icon.x}</button>
    </div>`;
  }).join('');

  let right = '';
  if (state.llm === 'judging') {
    const total = passedDeals().length;
    right += `<div class="status" role="status"><span>새 소식 ${total}개를 살펴보고 있어요</span><div class="bar"><div style="width:${Math.round(state.judged / total * 100)}%"></div></div></div>`;
  }
  if (!LLM_SUPPORTED) {
    right += `<p class="note">Chrome에서 열면 관심사에 맞는 글만 골라볼 수 있어요</p>`;
  } else if (state.llm === 'on') {
    right += `<button type="button" class="btn btn-sec on-surface" data-act="llm-off">모든 글 보기</button>`;
  } else {
    right += `<button type="button" class="btn btn-pri" data-act="llm-on" ${state.llm === 'judging' ? 'disabled' : ''}>관심사에 맞는 글만 보기</button>`;
  }

  return `<section class="box" aria-label="키워드">
    <div class="tags${state.expanded ? '' : ' collapsed'}" id="tags">${chips}</div>
    <div class="row">
      <div class="group">
        <button type="button" class="btn-text" id="more" data-act="more" aria-expanded="${state.expanded}" hidden>${state.expanded ? '접기' : '더보기'}${icon.chev(state.expanded)}</button>
        <div class="select on-surface">
          <select aria-label="키워드 정렬" data-act="kw-sort">
            <option value="manual"${state.kwSort === 'manual' ? ' selected' : ''}>직접 정렬</option>
            <option value="asc"${state.kwSort === 'asc' ? ' selected' : ''}>가나다순</option>
            <option value="desc"${state.kwSort === 'desc' ? ' selected' : ''}>가나다 역순</option>
          </select>${icon.chev(false).replace('class="chev"', 'class="chev" style="color:#4E5968"')}
        </div>
        ${state.selected.length ? `<button type="button" class="btn btn-sec on-surface" data-act="clear">선택 풀기</button>` : ''}
      </div>
      <div class="group end">${right}</div>
    </div>
  </section>`;
}

function renderSuggestion() {
  const s = currentSuggestion();
  if (!s) return '';
  return `<section class="sug" aria-label="키워드 개선 제안">
    <div class="sug-body">
      <p class="sug-cause">${esc(s.cause)}</p>
      <p class="sug-title">${esc(s.title)}</p>
      <ul class="sug-ev">${s.evidence.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
    </div>
    <div class="group">
      <button type="button" class="btn btn-sec on-surface" data-act="sug-close" data-id="${esc(s.id)}">닫기</button>
      ${s.canApply ? `<button type="button" class="btn btn-sec on-surface" data-act="sug-apply" data-id="${esc(s.id)}">적용하기</button>` : ''}
      ${s.needsGithub ? `<button type="button" class="btn btn-sec on-surface" data-act="gh-open">GitHub 연결하기</button>` : ''}
    </div>
  </section>`;
}

function renderCard(d) {
  const open = !!state.open[d.id];
  return `<article class="card">
    <span class="label">${esc(d.src)}</span>
    <h3><a class="card-link" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">${esc(d.title)}</a></h3>
    ${d.end ? `<span class="label">${esc(d.start)} – ${esc(d.end)}</span>` : ''}
    <div class="card-foot">
      <span class="orig">원문 보기</span>
      ${d.similar.length ? `<button type="button" class="sim-btn above" data-act="similar" data-id="${d.id}" aria-expanded="${open}">비슷한 기사 ${d.similar.length}개${icon.chev(open)}</button>` : ''}
    </div>
    ${open ? `<ul class="sim above">${d.similar.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('')}</ul>` : ''}
  </article>`;
}

function renderBoard() {
  if (!state.keywords.length) return '';
  const kws = sortedKeywords().filter((k) => !state.selected.length || state.selected.includes(k));
  const cols = kws.map((k) => {
    const deals = dealsFor(k);
    return `<section class="col" aria-label="${esc(k)}">
      <div class="col-head"><h2>${esc(k)}</h2><span class="label">${deals.length}개</span></div>
      <div class="cards">
        ${deals.length ? deals.map(renderCard).join('') : '<p class="col-empty">이 키워드로 모은 소식이 아직 없어요. 15분마다 새로 모아요</p>'}
      </div>
    </section>`;
  }).join('');
  // 목록 위 요약: 수집한 글 → 1단계(키워드) 필터를 통과한 글 → 2단계(AI) 필터까지 통과한 글
  // 같은 글이 여러 키워드에 걸려도 한 번만 세고, 키워드를 골라 보고 있으면 그 키워드만 세요. AI 건수는 AI 필터를 켰을 때만 보여줘요
  const passed = passedDeals().filter((d) => kws.includes(d.kw));
  const posts = (list) => new Set(list.map((d) => d.item)).size;
  const funnel = `수집 ${ITEMS.length}건 → 키워드 ${posts(passed)}건`
    + (state.llm === 'idle' ? '' : ` → AI ${posts(passed.filter((d) => !isHiddenByLlm(d)))}건`);
  return `<section class="board-wrap" aria-label="할인 소식">
    <div class="row">
      <div class="group">
        <div class="select">
          <select aria-label="소식 정렬" data-act="deal-sort">
            <option value="end"${state.dealSort === 'end' ? ' selected' : ''}>끝나는 순</option>
            <option value="start"${state.dealSort === 'start' ? ' selected' : ''}>최근 시작한 순</option>
          </select>${icon.chev(false).replace('class="chev"', 'class="chev" style="color:#4E5968"')}
        </div>
        <p class="note" id="funnel">${funnel}</p>
      </div>
      <div class="group">
        <button type="button" class="btn btn-sec btn-icon" id="prev" data-act="prev" aria-label="이전 키워드">${icon.left}</button>
        <button type="button" class="btn btn-sec btn-icon" id="next" data-act="next" aria-label="다음 키워드">${icon.right}</button>
      </div>
    </div>
    <div class="board" id="board">${cols}</div>
  </section>`;
}

/* GitHub 연결 상태 한 줄 (헤더). 진행 중일 때만 진행 문구를 보여주고, 끝나면 평소 문구로 돌아가요 */
const ghLine = document.getElementById('gh-line');
let ghLineHtml = null;
function renderGhLine() {
  const btn = (act, label) => `<button type="button" class="link-btn" data-act="${act}">${label}</button>`;
  let html;
  if (!GH.isConnected()) html = `GitHub에 연결하면 이 키워드로 뉴스도 모아요 ${btn('gh-open', 'GitHub 연결하기')}`;
  else if (state.sync === 'saving') html = '키워드를 저장하고 있어요';
  else if (state.sync === 'collecting') html = '바뀐 키워드는 다음 수집 때 한 번에 반영해요. 15분쯤 걸릴 수 있어요';
  else if (state.sync === 'late') html = `바뀐 키워드가 아직 반영되지 않았어요. 저장소의 Actions 탭에서 collect가 돌았는지 확인해요 ${btn('gh-check', '다시 확인하기')}`;
  else if (state.sync === 'error') html = `GitHub에 저장하지 못했어요 · ${esc(state.syncError)} ${btn('gh-retry', '다시 시도하기')} ${btn('gh-off', '연결 끊기')}`;
  else html = `GitHub 연결됨 · ${esc(GH.repoName())} ${btn('gh-off', '연결 끊기')}`;
  if (html === ghLineHtml) return;   // 같은 내용이면 다시 그리지 않아요 (버튼 포커스 유지)
  ghLineHtml = html;
  ghLine.innerHTML = html;
}

let dialogKey = '';
function renderDialog() {
  const g = state.ghDialog;
  const key = state.dialog ? 'del|' + state.dialog : g ? `gh|${g.busy}|${g.error}` : '';
  if (key === dialogKey) return;     // 같은 창이면 다시 그리지 않아요 (입력하던 글자 유지)
  dialogKey = key;
  if (!key) { dialogRoot.innerHTML = ''; return; }
  if (!state.dialog) {
    dialogRoot.innerHTML = `<div class="overlay">
      <form class="dialog" id="gh-form" role="dialog" aria-modal="true" aria-labelledby="dlg-t" aria-describedby="dlg-d">
        <div style="display:flex;flex-direction:column;gap:4px">
          <h2 id="dlg-t">GitHub 저장소에 연결할까요?</h2>
          <p id="dlg-d">키워드를 바꾸면 저장소의 keywords.json에 저장하고, 다음 수집 때부터 그 키워드로 뉴스를 모아요. 토큰은 이 브라우저에만 저장해요</p>
        </div>
        <div class="fields">
          <label class="field">저장소
            <input name="repo" type="text" autocomplete="off" spellcheck="false" placeholder="owner/repo" value="${esc(g.repo)}">
          </label>
          <label class="field">토큰 (이 저장소만, Contents: Read and write)
            <input name="token" type="password" autocomplete="off" placeholder="github_pat_…" value="${esc(g.token)}">
          </label>
          ${g.error ? `<p class="field-err" role="alert">${esc(g.error)}</p>` : ''}
        </div>
        <div class="btns">
          <button type="button" class="btn btn-sec" data-act="gh-close">닫기</button>
          <button type="submit" class="btn btn-sec" ${g.busy ? 'disabled' : ''}>${g.busy ? '확인하고 있어요' : '연결하기'}</button>
        </div>
      </form>
    </div>`;
    const form = document.getElementById('gh-form');
    (g.repo ? form.token : form.repo).focus();
    return;
  }
  const k = state.dialog;
  dialogRoot.innerHTML = `<div class="overlay" data-act="dialog-close-bg">
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-t" aria-describedby="dlg-d">
      <div style="display:flex;flex-direction:column;gap:4px">
        <h2 id="dlg-t">‘${esc(k)}’${obj(k)} 삭제할까요?</h2>
        <p id="dlg-d">이 키워드로 모은 소식도 화면에서 사라져요</p>
      </div>
      <div class="btns">
        <button type="button" class="btn btn-sec" data-act="dialog-close">닫기</button>
        <button type="button" class="btn btn-sec btn-danger" data-act="dialog-delete">삭제하기</button>
      </div>
    </div>
  </div>`;
  dialogRoot.querySelector('[data-act="dialog-close"]').focus();
}

function updateArrows() {
  const b = document.getElementById('board');
  if (!b) return;
  const max = b.scrollWidth - b.clientWidth;
  document.getElementById('prev').disabled = b.scrollLeft <= 2;
  document.getElementById('next').disabled = b.scrollLeft >= max - 2;
}
function updateMore() {
  const tags = document.getElementById('tags');
  const more = document.getElementById('more');
  if (!tags || !more) return;
  more.hidden = !(state.expanded || tags.scrollHeight > 80);
}

function render() {
  const oldBoard = document.getElementById('board');
  const scroll = oldBoard ? oldBoard.scrollLeft : 0;
  app.innerHTML = renderTagBox() + renderSuggestion() + renderBoard();
  const board = document.getElementById('board');
  if (board) {
    board.style.scrollBehavior = 'auto';
    board.scrollLeft = scroll;
    board.style.scrollBehavior = '';
    board.addEventListener('scroll', updateArrows, { passive: true });
  }
  updateArrows();
  updateMore();
  renderGhLine();
  renderDialog();
}

/* ────────────────────────── LLM 판단 (ai.js + translator-ko.js) ────────────────────────── */
const aiDiag = document.getElementById('ai-diag');
const showAiStatus = (msg) => { aiDiag.textContent = msg; };
let running = false;
function runLlm() {
  if (running) return;
  running = true;
  // 모델 다운로드는 클릭 직후(사용자 활성화가 살아 있을 때)에만 시작돼요 → 어떤 await보다 먼저 호출
  const ready = Promise.all([
    AI.prepare((p) => showAiStatus(`언어 모델 다운로드 ${Math.round(p * 100)}%`)),
    KoTranslate.prepare((p, key) => showAiStatus(`번역 모델(${key}) 다운로드 ${Math.round(p * 100)}%`)),
  ]);
  ready.catch(() => {});   // 모델 준비 실패는 모델이 실제로 필요할 때(await ready)만 알려요. 저장된 결과만으로 끝나면 모델이 없어도 돼요
  judge(ready);
}

async function judge(ready) {
  try {
    // 저장된 결과가 없거나, 저장할 때의 해시가 지금 prompt.md와 다른 글만 모델에게 보내요
    promptHash = hashText(await AI.loadPrompt('ai/prompt.md'));   // '#' 메모 줄은 빼고 계산 (메모만 고치면 다시 판단하지 않아요)
    // 2단계(AI)는 1단계(키워드) 필터를 통과한 글만 봐요. 제외어에 걸린 글은 모델에게 보내지 않아요
    const passed = passedDeals();
    const pending = passed.filter((d) => verdict(d.id) === undefined);
    const counts = `새로 판단 ${pending.length}건 / 저장된 결과 ${passed.length - pending.length}건`;   // 진단 줄에 보여줄 내용
    if (pending.length) {
      set({ llm: 'judging', judged: passed.length - pending.length });
      await ready;
      showAiStatus(`${counts} · 판단 중`);
      const interests = await KoTranslate.toEnglish(state.keywords.slice());   // 관심사(키워드)도 영어로
      const session = await AI.createSession(await AI.loadPrompt('ai/prompt.md', { interests }));   // 판단 기준
      const schema = await AI.loadSchema('ai/schema.json');                                              // 답 형식
      for (const d of pending) {
        try {
          const [kw, title] = await KoTranslate.toEnglish([d.kw, d.title]);
          const out = await AI.ask(session, `Keyword: ${kw}\nItem (${d.src === '뉴스' ? 'news headline' : 'deal post'}): ${title}`, schema);
          state.aiCache[d.id] = { ok: !!out.relevant, hash: promptHash };   // set()이 localStorage에 저장해요
        } catch (e) {
          console.warn('판단 실패 (저장하지 않고, 숨기지 않고 보여줘요):', d.title, e);
        }
        set({ judged: state.judged + 1 });
      }
      session.destroy();
    }
    set({ llm: 'on', judged: passed.length });
    if (suggestTargets().length) {
      try { await ready; await suggestFilters(); } catch (e) { console.warn('필터 추천을 건너뛰어요:', e); }   // 에이전트 단계: 결과를 보고 1단계 필터를 제안
    }
    await AI.showDiagnosis(aiDiag);
    aiDiag.textContent += ` · ${counts}`;
  } catch (e) {
    console.error(e);
    set({ llm: 'idle' });
    showAiStatus('AI 준비 실패: ' + e.message);
  } finally {
    running = false;
  }
}

/* ────────────────────────── 필터 추천 (키워드 개선 에이전트) ──────────────────────────
 * 관찰: 키워드마다 LLM이 남긴 글과 걸러낸 글 제목을 보여주고
 * 제안: 1단계(키워드) 필터에 넣을 포함어 하나, 제외어 하나를 추천받아요 (ai/suggest-prompt.md, ai/suggest-schema.json)
 * 실행: 사용자가 [적용하기]를 누르면 필터를 고치고, 그 필터로 검색어를 만들어 저장소에 저장 → 다음 정기 수집 때 그 검색어로 모아요
 *       (승인 없이는 아무것도 안 바꿔요). 모인 글은 마지막에 다시 LLM이 걸러요
 * 작은 모델이라 틀릴 수 있어서, 추천받은 단어는 코드로 한 번 더 확인하고 아니면 버려요. */
const DEAL_WORDS = { discount: '할인', discounts: '할인', sale: '세일', sales: '세일', 'special price': '특가', deal: '특가', deals: '특가', coupon: '쿠폰', 'lowest price': '최저가', event: '행사' };
const suggestTargets = () => state.keywords.filter((kw) => sugOf(kw) === undefined && removedNews(kw).length >= 2);
const cleanEn = (en) => { const c = String(en || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(); return c === 'none' ? '' : c; };

// LLM이 준 영어 단어 → 검색어에 붙일 한국어 포함어. 쓸 수 없으면 null
async function toDealWord(en, query, keptTitles) {
  const clean = cleanEn(en);
  if (!clean) return null;
  let word = DEAL_WORDS[clean];
  if (!word) {
    // 목록에 없는 말은 한국어로 번역한 뒤, LLM이 남긴 글 제목에 실제로 나올 때만 받아들여요
    word = (await KoTranslate.toKorean(clean)).replace(/[^0-9A-Za-z가-힣 ]/g, '').replace(/\s+/g, ' ').trim();
    if (!/^[0-9A-Za-z가-힣]{1,8}( [0-9A-Za-z가-힣]{1,8})?$/.test(word)) return null;
    if (!keptTitles.some((t) => t.includes(norm(word)))) return null;
  }
  return norm(query).includes(norm(word)) ? null : word;   // 이미 검색어에 있는 말이면 버려요
}

// LLM이 준 영어 단어 → 한국어 제외어. 쓸 수 없으면 null
async function toExcludeWord(en, kw, keptTitles, removedTitles) {
  const clean = cleanEn(en);
  if (!clean) return null;
  const word = (await KoTranslate.toKorean(clean)).replace(/[^0-9A-Za-z가-힣 ]/g, '').trim();
  if (!/^[0-9A-Za-z가-힣]{2,8}$/.test(word)) return null;        // 검색어에 -단어로 붙일 수 있게 한 단어만
  if (norm(queryOf(kw)).includes(norm(word))) return null;         // 키워드·포함어에 들어 있거나 이미 제외어인 말
  const count = (titles) => titles.filter((t) => t.includes(norm(word))).length;
  return count(removedTitles) > count(keptTitles) ? word : null;   // 걸러진 글 제목에 실제로 나오고, 남은 글보다 걸러진 글에 더 많을 때만
}

async function suggestFilters() {
  const targets = suggestTargets();
  if (!targets.length) return;
  showAiStatus('키워드 필터를 살펴보고 있어요');
  const session = await AI.createSession(await AI.loadPrompt('ai/suggest-prompt.md', { fallback: SUGGEST_PROMPT }));
  const schema = await AI.loadSchema('ai/suggest-schema.json', SUGGEST_SCHEMA);
  const allKept = passedDeals().filter((d) => verdict(d.id) === true).map((d) => norm(d.title));
  const bullets = (titles) => (titles.length ? titles.map((t) => '- ' + t).join('\n') : '- (none)');
  try {
    for (const kw of targets) {
      const key = sugKey(kw), query = baseQuery(kw);
      try {
        // 한 번에 넣을 수 있는 글자 수가 제한돼 있어서 제목은 5개씩만 보여줘요
        const kept = newsOf(kw).filter((d) => verdict(d.id) === true).slice(0, 5).map((d) => d.title);
        const removed = removedNews(kw).slice(0, 5).map((d) => d.title);
        const [kwEn, queryEn, ...titles] = await KoTranslate.toEnglish([kw, query, ...kept, ...removed]);
        const out = await AI.ask(session, [
          `Keyword: ${kwEn}`,
          `Current search query: ${queryEn}`,
          `Kept headlines (real deals):\n${bullets(titles.slice(0, kept.length))}`,
          `Removed headlines (not deals):\n${bullets(titles.slice(kept.length))}`,
        ].join('\n'), schema);
        const titlesOf = (ok) => passedOf(kw).filter((d) => verdict(d.id) === ok).map((d) => norm(d.title));
        const add = await toDealWord(out.add_word, query, allKept);
        const exclude = await toExcludeWord(out.exclude_word, kw, titlesOf(true), titlesOf(false));
        set({ sugCache: { ...state.sugCache, [key]: add || exclude ? { add, exclude } : false } });
      } catch (e) {
        console.warn('필터 추천 실패 (다음에 다시 물어봐요):', kw, e);
      }
    }
  } finally {
    session.destroy();
  }
}

/* ────────────────────────── 이벤트 ────────────────────────── */
const input = document.getElementById('kw');
input.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
  const v = input.value.trim();
  if (!v) return;
  input.value = '';
  if (state.keywords.includes(v)) {
    set({ flash: v });
    setTimeout(() => { if (state.flash === v) set({ flash: null }); }, 1200);
    return;
  }
  set({ keywords: state.keywords.concat(v) });
});

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const chip = el.closest('.chip');
  const k = chip && chip.dataset.k;

  if (act === 'toggle') set({ selected: state.selected.includes(k) ? state.selected.filter((x) => x !== k) : state.selected.concat(k) });
  else if (act === 'unexclude') {   // 태그의 −제외어 하나만 빼요 (set → 검색어에서도 빠져요)
    const ex = { ...state.excludes, [k]: (state.excludes[k] || []).filter((w) => w !== el.dataset.w) };
    if (!ex[k].length) delete ex[k];
    set({ excludes: ex });
  }
  else if (act === 'unquery') { const q = { ...state.queries }; delete q[k]; set({ queries: q }); }   // 검색어를 키워드 그대로 되돌려요
  else if (act === 'delete') set({ dialog: k });
  else if (act === 'clear') set({ selected: [] });
  else if (act === 'more') set({ expanded: !state.expanded });
  else if (act === 'llm-on') runLlm();
  else if (act === 'llm-off') set({ llm: 'idle' });
  else if (act === 'similar') { state.open[el.dataset.id] = !state.open[el.dataset.id]; render(); }
  else if (act === 'prev') document.getElementById('board').scrollBy({ left: -336, behavior: 'smooth' });
  else if (act === 'next') document.getElementById('board').scrollBy({ left: 336, behavior: 'smooth' });
  else if (act === 'sug-close') set({ dismissed: state.dismissed.concat(el.dataset.id) });
  else if (act === 'sug-apply') {
    const s = currentSuggestion();
    if (!s || s.id !== el.dataset.id) return;
    const rest = sugOf(s.kw);
    // 필터를 고치면 검색어가 바뀌어요 → set이 keywords.json에 저장하고, 다음 정기 수집 때 그 검색어로 모아요
    if (s.exclude) state.excludes = { ...state.excludes, [s.kw]: (state.excludes[s.kw] || []).concat(s.exclude) };
    else state.queries = { ...state.queries, [s.kw]: s.query };
    // 같은 키워드에 남은 제안(포함어 또는 제외어)은 바뀐 검색어 밑으로 옮겨 둬요
    set({ sugCache: { ...state.sugCache, [sugKey(s.kw)]: s.exclude ? { add: rest.add, exclude: null } : { add: null, exclude: rest.exclude } } });
  }
  else if (act === 'dialog-close' || (act === 'dialog-close-bg' && e.target === el)) set({ dialog: null });
  else if (act === 'dialog-delete') {
    const d = state.dialog;
    const q = { ...state.queries }, ex = { ...state.excludes };
    delete q[d];
    delete ex[d];
    set({ dialog: null, keywords: state.keywords.filter((x) => x !== d), selected: state.selected.filter((x) => x !== d), queries: q, excludes: ex });
  }
  else if (act === 'gh-open') set({ ghDialog: { repo: GH.detectRepo(), token: '', busy: false, error: '' } });
  else if (act === 'gh-close') set({ ghDialog: null });
  else if (act === 'gh-off') { GH.disconnect(); stopSync(); set({ sync: 'idle', syncError: null, dirty: false }); }
  else if (act === 'gh-check') { set({ sync: 'collecting' }); waitForCollect(); }
  else if (act === 'gh-retry') {
    failedSig = null;
    set({ sync: 'idle', syncError: null });   // set → 저장할 변경이 남아 있으면 다시 예약돼요
    if (!REMOTE) loadKeywords();              // 처음에 저장소를 못 읽었던 경우
  }
});

document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'gh-form') return;
  e.preventDefault();
  const repo = e.target.repo.value, token = e.target.token.value;
  set({ ghDialog: { repo, token, busy: true, error: '' } });
  try {
    await GH.connect({ repo, token });
    await afterConnect();
    set({ ghDialog: null });
  } catch (err) {
    GH.disconnect();
    stopSync();
    set({ ghDialog: { repo, token, busy: false, error: err.message } });
  }
});

document.addEventListener('change', (e) => {
  const act = e.target.dataset && e.target.dataset.act;
  if (act === 'kw-sort') set({ kwSort: e.target.value });
  if (act === 'deal-sort') set({ dealSort: e.target.value });
});

/* 태그 드래그 정렬 (직접 정렬일 때만) */
let dragEl = null;
document.addEventListener('dragstart', (e) => {
  const chip = e.target.closest && e.target.closest('.chip[draggable="true"]');
  if (!chip) return;
  dragEl = chip;
  chip.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', chip.dataset.k);
});
document.addEventListener('dragover', (e) => {
  if (!dragEl) return;
  const over = e.target.closest && e.target.closest('.chip');
  if (!over || over === dragEl || over.parentNode !== dragEl.parentNode) return;
  e.preventDefault();
  const r = over.getBoundingClientRect();
  const after = e.clientX > r.left + r.width / 2;
  over.parentNode.insertBefore(dragEl, after ? over.nextSibling : over);
});
document.addEventListener('drop', (e) => { if (dragEl) e.preventDefault(); });
document.addEventListener('dragend', () => {
  if (!dragEl) return;
  const order = [...document.querySelectorAll('#tags .chip')].map((c) => c.dataset.k);
  dragEl = null;
  set({ keywords: order });
});

window.addEventListener('resize', () => { updateArrows(); updateMore(); });
document.fonts && document.fonts.ready.then(() => { updateArrows(); updateMore(); });

render();
Promise.all([loadKeywords(), loadData()]).then(resumeWait);
AI.showDiagnosis(aiDiag);
