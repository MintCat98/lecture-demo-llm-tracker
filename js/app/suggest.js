/*
 * 필터 추천 (키워드 개선 에이전트): AI 판단 결과를 보고 LLM이 1단계 필터를 어떻게 고칠지 제안해요.
 * 관찰: 키워드마다 LLM이 남긴 글과 걸러낸 글 제목을 보여주고
 * 제안: 1단계(키워드) 필터에 넣을 포함어 하나, 제외어 하나를 추천받아요 (ai/suggest-prompt.md, ai/suggest-schema.json)
 * 실행: 사용자가 [적용하기]를 누르면 필터를 고치고, 그 필터로 검색어를 만들어 저장소에 저장 → 다음 정기 수집 때 그 검색어로 모아요
 *       (승인 없이는 아무것도 안 바꿔요). 모인 글은 마지막에 다시 LLM이 걸러요
 * 작은 모델이라 틀릴 수 있어서, 추천받은 단어는 코드로 한 번 더 확인하고 아니면 버려요.
 *
 *   await suggestFilters()   추천받아 state.sugCache에 저장 (judge.js가 판단을 마친 뒤 불러요)
 *   currentSuggestion()      지금 화면에 보여줄 제안 하나 (없으면 null)
 */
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

/* 필터 제안: LLM이 추천해 둔 포함어·제외어(state.sugCache)를 지금 데이터로 다시 확인해서 한 번에 하나씩 보여줘요 */
const sugKey = (kw) => kw + '|' + queryOf(kw);
const sugOf = (kw) => { const c = state.sugCache[sugKey(kw)]; return c === false || (c && 'add' in c) ? c : undefined; };   // 예전 형식은 없는 것으로 봐요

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
