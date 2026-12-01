/*
 * 데이터 읽기: 수집 결과(data/data.json)를 가져와요.
 * data.json 형식: { updated, queries, items: [{ id, source: '뽐뿌'|'뉴스', title, shop, price, link, published, collected }] }
 * GitHub에 연결돼 있으면 저장소에서 바로 읽고(github.js), 아니면 페이지와 같이 배포된 파일을 읽어요.
 *
 *   ITEMS, DATA_UPDATED, DATA_QUERIES   마지막으로 읽은 data.json 내용
 *   await loadData()                    data.json을 읽고 화면을 다시 그려요
 *   await fetchStatic(url)              페이지 옆의 JSON 파일 읽기
 */
const DATA_URL = 'data/data.json';
const KEYWORDS_URL = 'keywords.json';
let ITEMS = [];            // data.json의 items 그대로
let DATA_UPDATED = null;   // data.json의 updated (마지막 수집 시각)
let DATA_QUERIES = null;   // data.json의 queries (그 수집에 쓴 검색어)
let dataError = null;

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
