/*
 * GitHub 동기화: 화면의 키워드(와 검색어)를 저장소의 keywords.json과 맞춰요. 실제 요청은 github.js(GH)가 보내요.
 * keywords.json 형식: { keywords: [{ keyword, query }] } — 수집(collect.py)이 이 검색어로 Google 뉴스를 모아요.
 *
 * 화면의 키워드가 저장소와 달라지면 잠시 뒤 commit해요.
 * 수집은 바로 돌지 않아요. 다음 정기 수집(15분마다)이 그동안 바뀐 키워드를 한 번에 반영하고,
 * data.json에 새 검색어가 반영되면 화면을 새로 그려요.
 * 연결하지 않았으면 아무것도 보내지 않고, 키워드는 이 브라우저의 화면 필터로만 써요.
 *
 *   noteKeywordChange()     set()이 부를 때마다 저장할 게 생겼는지 확인하고 저장을 예약
 *   await loadKeywords()    keywords.json을 읽어 화면 키워드에 반영
 *   await afterConnect()    연결 직후 처리
 *   await collectNow()      정기 수집을 기다리지 않고 지금 한 번 돌려요 ("지금 수집하기")
 *   waitForCollect(), resumeWait(), stopSync()
 */
let REMOTE = null;          // 저장소의 keywords.json 목록 [{ keyword, query }] (연결했을 때만)
let syncTimer = null, scheduledSig = null, failedSig = null, syncing = false;
let pollGen = 0, pollTimer = null;
let runGen = 0, runTimer = null;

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

// "지금 수집하기": 정기 수집(15분마다)이 밀리거나 안 돌 때, 수집 workflow를 바로 한 번 돌리고 끝나면 data.json을 다시 읽어요.
// 토큰에 Actions 권한(Read and write)이 있어야 해요.
async function collectNow() {
  if (!GH.isConnected() || state.collect === 'running') return;
  const gen = ++runGen;
  clearTimeout(runTimer);
  set({ collect: 'running', collectError: null });
  if (state.dirty) {                  // 아직 저장하지 않은 키워드가 있으면 먼저 저장해서 이번 수집에 반영해요
    await pushKeywords();
    if (gen !== runGen) return;
    if (state.sync === 'error') { set({ collect: 'idle' }); return; }
  }
  const before = DATA_UPDATED;
  let result;
  try {
    result = await GH.runCollect();
  } catch (e) {
    if (gen === runGen) set({ collect: 'error', collectError: e.message });
    return;
  }
  if (gen !== runGen) return;
  if (result === 'timeout') { set({ collect: 'late' }); return; }
  if (result !== 'success') { set({ collect: 'error', collectError: '저장소의 Actions 탭에서 collect 기록을 확인해요' }); return; }
  await loadData();
  if (gen !== runGen) return;
  const patch = state.sync === 'collecting' && collected() ? { sync: 'idle' } : {};   // 기다리던 키워드가 반영됐어요
  if (DATA_UPDATED !== before) { set({ ...patch, collect: 'idle' }); return; }         // 새 소식은 "마지막 수집: 방금"으로 보여요
  set({ ...patch, collect: 'none' });                                                  // 새 소식이 없으면 화면이 그대로라 잠깐 알려줘요
  runTimer = setTimeout(() => { if (gen === runGen && state.collect === 'none') set({ collect: 'idle' }); }, 6000);
}

function stopSync() {
  clearTimeout(syncTimer);
  clearTimeout(pollTimer);
  clearTimeout(runTimer);
  pollGen++;
  runGen++;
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
