/*
 * 키워드 개선 에이전트: "에이전트 실행"을 누르면 결과를 보고 1단계(키워드) 필터를 고쳐 봐요.
 * 무슨 행동을 할지 고르는 "한 번 판단"은 js/agent-loop.js(AgentLoop)가 하고, 이 파일은 그 앞뒤를 맡아요.
 *
 *   관찰: 키워드 → AI 판단을 돌린 뒤 점수, 깔때기 숫자, 틀린 글 제목을 모아요 (agentObserve)
 *   판단: AgentLoop.suggest()가 행동 하나를 골라요 — 제외어 추가(add_exclude) 또는 멈춤(stop)
 *   승인: 사용자가 [승인하기]를 눌러야만 필터를 고쳐요
 *   실행: 그 단어를 제외어에 넣고 키워드 → AI 판단을 다시 돌려요
 *
 * 정답지가 따로 없어서 AI 판단을 기준으로 삼아요.
 *   점수        = 1단계(키워드) 필터를 통과한 글 가운데 AI가 남긴 글의 비율 (10점 만점, 내림)
 *   틀린 글      = 키워드 필터는 통과했는데 AI가 걸러낸 글
 *   지키는 글    = AI가 남긴 글 (제외어가 이 글까지 지우면 안 돼요)
 * 그래서 이 점수는 "키워드 필터가 AI 판단과 얼마나 맞는지"예요. AI 판단이 틀리면 점수도 그쪽으로 끌려가요.
 */
const agentActive = () => !!state.agent && !['done', 'error'].includes(state.agent.status);   // 에이전트가 돌고 있거나 승인을 기다리는 중
const agentPatch = (patch) => set({ agent: { ...state.agent, ...patch } });

// 관찰: 지금 필터의 성적표. 같은 글이 여러 키워드에 걸려도 한 번만 세요
function agentObserve() {
  const passed = passedDeals();
  const wrong = passed.filter((d) => verdict(d.id) === false);
  const kept = passed.filter((d) => verdict(d.id) !== false);
  const posts = (list) => new Set(list.map((d) => d.item)).size;
  const titles = (list) => [...new Set(list.map((d) => d.title))];
  const keyword = posts(passed), ai = posts(kept);
  return {
    score: { match: keyword ? Math.floor(ai / keyword * 10) : 0, total: 10 },
    counts: { collected: ITEMS.length, keyword, ai },   // 깔때기: 수집 → 키워드 → AI
    wrong: titles(wrong),
    keep: titles(kept),
  };
}

// "에이전트 실행" 버튼
function runAgent() {
  if (running || agentActive()) return;
  const ready = prepareModels();   // 클릭 직후에 불러야 해요 (agent-loop.js도 준비된 모델을 써요)
  set({ agent: { status: 'judging', obs: null, step: null, after: null, result: '', error: '' } });
  agentDecide(ready);
}

// 관찰 → 판단: 지금 상태를 agent-loop.js에 넘기고, 고른 행동을 받아요
async function agentDecide(ready) {
  try {
    await judgeAll(ready);   // 키워드 → AI 판단 (저장된 결과가 있는 글은 다시 묻지 않아요)
    await ready;             // 저장된 결과만으로 끝났어도, 행동을 고르려면 모델이 있어야 해요
    const obs = agentObserve();
    agentPatch({ status: 'thinking', obs });
    const step = await AgentLoop.suggest({
      keywords: state.keywords.slice(),
      excludes: [...new Set(Object.values(state.excludes).flat())],
      wrong: obs.wrong,
      keep: obs.keep,
      score: obs.score,
      counts: obs.counts,
    });
    if (step.action === 'add_exclude' && !step.rejected) agentPatch({ status: 'proposal', step });   // 승인을 기다려요
    else agentPatch({ status: 'done', step, result: step.rejected ? '쓸 수 없는 제안이라 버렸어요' : '에이전트가 멈추기를 골랐어요' });
  } catch (e) {
    console.error(e);
    agentPatch({ status: 'error', error: e.message });
  }
}

// [승인하기]: 그 단어를 제외어에 넣고 키워드 → AI 판단을 다시 돌려요
async function agentApprove() {
  const a = state.agent;
  if (!a || a.status !== 'proposal') return;
  const word = a.step.value.trim().replace(/\s+/g, ' ');
  // 제외어는 키워드마다 따로 있어서, 틀린 글 제목에 그 단어가 나온 키워드에 넣어요 (set → 검색어에도 -단어로 붙어요)
  const hit = (kw) => passedOf(kw).some((d) => verdict(d.id) === false && norm(d.title).includes(norm(word)));
  const targets = state.keywords.filter(hit);
  const excludes = { ...state.excludes };
  for (const kw of targets.length ? targets : state.keywords) {
    if (!(excludes[kw] || []).some((w) => norm(w) === norm(word))) excludes[kw] = (excludes[kw] || []).concat(word);
  }
  set({ excludes, agent: { ...a, status: 'applying' } });
  try {
    await judgeAll(Promise.resolve());
    agentPatch({ status: 'done', after: agentObserve(), result: `제외어 ‘${word}’${obj(word)} 넣고 다시 판단했어요` });
  } catch (e) {
    console.error(e);
    agentPatch({ status: 'error', error: e.message });
  }
}

// [거절하기]: 아무것도 바꾸지 않아요
function agentDecline() {
  const a = state.agent;
  if (!a || a.status !== 'proposal') return;
  agentPatch({ status: 'done', result: '거절해서 아무것도 바꾸지 않았어요' });
}
