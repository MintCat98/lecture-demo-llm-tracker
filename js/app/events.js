/*
 * 이벤트: 입력·클릭·드래그를 받아 state를 바꿔요 (대부분 set() 한 번).
 * 버튼은 data-act 속성으로 구분하고, 화면을 다시 그려도 동작하도록 document에서 한 번에 받아요.
 */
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
