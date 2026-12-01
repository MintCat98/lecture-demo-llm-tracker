/*
 * 화면 그리기: state와 데이터를 HTML로 바꿔요. 모양 규칙은 docs/DESIGN.md, 스타일은 css/style.css.
 *
 *   render()                    전체 다시 그리기 (set()이 불러요): 태그 박스 → 제안 → 칸반 보드 → GitHub 한 줄 → 창
 *   updateLast()                "마지막 수집: n분 전"
 *   sortedKeywords(), dealsFor(kw)   화면에 보여줄 순서대로 고른 키워드와 글
 */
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

function dealsFor(kw) {
  const items = allDeals().filter((d) => d.kw === kw && !isExcluded(d) && !isHiddenByLlm(d));
  const newer = (a, b) => (b.ts || '').localeCompare(a.ts || '');   // 최신 글이 위로
  if (state.dealSort === 'end') items.sort((a, b) => (num(a.end) || 9999) - (num(b.end) || 9999) || newer(a, b));
  else items.sort(newer);
  return items;
}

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
