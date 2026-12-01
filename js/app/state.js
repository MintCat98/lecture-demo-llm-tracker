/*
 * 상태: 화면이 기억하는 모든 값과, 그 값을 바꾸는 단 하나의 길 set().
 *
 *   state            지금 값 (키워드, 1단계 필터, 정렬, AI 판단 결과 …)
 *   set(patch)       값을 바꾸고 → GitHub에 저장할 게 생겼는지 확인(sync.js) → localStorage에 저장 → 화면 다시 그리기(render.js)
 *   persist()        저장해 둘 값만 localStorage('update-tracker:v1')에 써요
 */
const STORE_KEY = 'update-tracker:v1';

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
