/*
 * 1단계(키워드) 필터와 검색어.
 * 키워드마다 필터가 하나 있어요: 포함어(state.queries) + 제외어(state.excludes).
 *   화면: 키워드가 제목에 들어 있고, 제외어는 없는 글만 그 키워드 칸에 넣어요 (띄어쓰기·대소문자 무시)
 *   수집: 같은 필터로 Google 뉴스 검색어를 만들어요. 예: '모니터' + 포함어 '할인' + 제외어 '해외' → '모니터 할인 -해외'
 *
 *   allDeals()                  키워드 × 글 → 카드 목록 (키워드가 제목에 있는 글)
 *   isExcluded(d)               그 키워드의 제외어에 걸리는지
 *   passedDeals(), passedOf(kw), newsOf(kw)   1단계 필터를 통과한 글
 *   baseQuery(k), queryOf(k)    필터 → 검색어
 *   splitQuery(keyword, query)  검색어 → 필터
 */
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

// 1단계 필터의 뒷부분: 그 키워드의 제외어가 제목에 하나라도 있으면 빼요 (띄어쓰기·대소문자 무시)
function isExcluded(d) { return (state.excludes[d.kw] || []).some((w) => norm(d.title).includes(norm(w))); }

const passedDeals = () => allDeals().filter((d) => !isExcluded(d));                 // 1단계(키워드) 필터를 통과한 글: 키워드가 제목에 있고 제외어는 없음
const passedOf = (kw) => passedDeals().filter((d) => d.kw === kw);                  // 그중 한 키워드의 글
const newsOf = (kw) => passedOf(kw).filter((d) => d.src === '뉴스');

// 1단계(키워드) 필터 → Google 뉴스 검색어. 예: 키워드 '모니터', 포함어 '할인', 제외어 '해외' → '모니터 할인 -해외'
const baseQuery = (k) => state.queries[k] || k;                                                         // 키워드 + 포함어
const queryOf = (k) => [baseQuery(k), ...(state.excludes[k] || []).map((w) => '-' + w)].join(' ');   // 제외어는 -단어로 붙여요
// 거꾸로: 저장소의 검색어 → 포함어 부분과 제외어 목록
function splitQuery(keyword, query) {
  const tokens = String(query).split(/\s+/).filter(Boolean);
  const isEx = (t) => /^-./.test(t);
  return { base: tokens.filter((t) => !isEx(t)).join(' ') || keyword, excludes: tokens.filter(isEx).map((t) => t.slice(1)) };
}
