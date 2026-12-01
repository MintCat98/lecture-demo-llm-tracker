/*
 * 키워드 개선 에이전트: "에이전트 실행"을 누르면 결과를 보고 1단계(키워드) 필터를 고쳐 봐요.
 * 무슨 행동을 할지 고르는 "한 번 판단"은 js/agent-loop.js(AgentLoop)가 하고, 이 파일은 그 앞뒤를 맡아요.
 *
 *   관찰: 키워드 → AI 판단을 돌린 뒤 점수, 깔때기 숫자, 틀린 글 제목을 모아요 (agentObserve)
 *   판단: AgentLoop.suggest()가 행동 하나를 골라요 — 제외어 추가(add_exclude) 또는 멈춤(stop)
 *   승인: 사용자가 [승인하기]를 눌러야만 필터를 고쳐요
 *         "자동 승인"을 켜 두면(state.agentAuto) 기다리지 않고 바로 고쳐요. 그래도 agent-loop.js의 검사에서 버린 제안은 넣지 않아요
 *   실행: 그 단어를 제외어에 넣고 키워드 → AI 판단을 다시 돌려요
 *   반복: 다시 관찰해서, 점수가 9/10 이상이거나 3번을 채웠거나 행동이 stop이면 멈추고 아니면 다음 회차로 가요
 *   기록: 회차마다 고른 행동, 이유, 점수 변화를 state.agent.log에 남겨서 화면에 보여줘요
 *
 * 정답지가 따로 없어서 AI 판단을 기준으로 삼아요.
 *   점수        = 1단계(키워드) 필터를 통과한 글 가운데 AI가 남긴 글의 비율 (10점 만점, 내림)
 *   틀린 글      = 키워드 필터는 통과했는데 AI가 걸러낸 글
 *   지키는 글    = AI가 남긴 글 (제외어가 이 글까지 지우면 안 돼요)
 * 그래서 이 점수는 "키워드 필터가 AI 판단과 얼마나 맞는지"예요. AI 판단이 틀리면 점수도 그쪽으로 끌려가요.
 */
const AGENT_GOAL = 9;         // 점수가 이 이상이면 멈춰요 (10점 만점)
const AGENT_MAX_ROUNDS = 3;   // 행동을 고르는 횟수의 상한
const agentActive = () => !!state.agent && !['done', 'error'].includes(state.agent.status);   // 에이전트가 돌고 있거나 승인을 기다리는 중
const agentPatch = (patch) => set({ agent: { ...state.agent, ...patch } });
// 기록 한 줄: 몇 회차에 무슨 행동을 왜 골랐고, 어떻게 됐고(승인·자동 승인·거절·버림·멈춤), 점수가 어떻게 바뀌었는지
// after가 null이면 "다시 판단한 뒤의 점수를 아직 모름" → 다음 관찰 때 채워요
const agentEntry = (round, step, score, result, extra = {}) =>
  ({ round, action: step.action, value: step.value, reason: step.reason, result, before: score.match, after: score.match, ...extra });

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
  set({ agent: { status: 'judging', round: 0, start: null, obs: null, step: null, declined: [], log: [], result: '', error: '' } });
  agentNext(ready);
}

// 한 회차: 실행(키워드 → AI 판단) → 관찰 → 멈출지 확인 → 판단(agent-loop.js)
async function agentNext(ready) {
  try {
    await judgeAll(ready);   // 키워드 → AI 판단 (저장된 결과가 있는 글은 다시 묻지 않아요)
    await ready;             // 저장된 결과만으로 끝났어도, 행동을 고르려면 모델이 있어야 해요
    const obs = agentObserve();
    const a = state.agent;
    const start = a.start || obs;   // 처음 점수 (끝났을 때 얼마나 올랐는지 보여주려고)
    const log = a.log.map((e) => (e.after === null ? { ...e, after: obs.score.match } : e));   // 승인한 회차의 바뀐 점수를 채워요
    const stop = (result, step = null) => agentPatch({ status: 'done', start, obs, step, result, log: step ? log.concat(agentEntry(a.round + 1, step, obs.score, '멈춤')) : log });
    // 멈출 조건 1, 2: 목표 점수에 닿았거나 횟수를 다 썼을 때
    if (obs.score.match >= AGENT_GOAL) return stop(`점수가 ${obs.score.match}/10이라서 멈췄어요`);
    if (a.round >= AGENT_MAX_ROUNDS) return stop(`${AGENT_MAX_ROUNDS}번을 채워서 멈췄어요`);

    agentPatch({ status: 'thinking', round: a.round + 1, start, obs, step: null, log });
    let step = await AgentLoop.suggest({
      keywords: state.keywords.slice(),
      excludes: [...new Set([...Object.values(state.excludes).flat(), ...a.declined])],   // 거절한 단어도 알려 줘서 다시 고르지 않게 해요
      wrong: obs.wrong,
      keep: obs.keep,
      score: obs.score,
      counts: obs.counts,
    });
    // 멈출 조건 3: 에이전트가 stop을 골랐을 때
    if (step.action !== 'add_exclude') return stop('에이전트가 멈추기를 골랐어요', step);
    if (step.rejected) {     // 하네스 검사에서 버린 제안: 제외어에 넣지 않고 다음 회차로
      if (a.declined.some((w) => norm(w) === norm(step.value))) step = { ...step, why: '앞에서 거절한 단어예요' };
      agentPatch({ step, log: log.concat(agentEntry(a.round + 1, step, obs.score, '버림', { why: step.why })) });
      return agentNext(ready);
    }
    agentPatch({ status: 'proposal', step });   // 승인을 기다려요
    if (state.agentAuto) agentApprove('자동 승인');   // 자동 승인 모드: 기다리지 않고 바로 적용
  } catch (e) {
    console.error(e);
    agentPatch({ status: 'error', error: e.message });
  }
}

// [승인하기] 또는 자동 승인: 그 단어를 제외어에 넣고 키워드 → AI 판단을 다시 돌린 뒤 다음 회차로
function agentApprove(result = '승인') {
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
  set({ excludes, agent: { ...a, status: 'applying', log: a.log.concat(agentEntry(a.round, a.step, a.obs.score, result, { after: null })) } });
  agentNext(Promise.resolve());
}

// [거절하기]: 아무것도 바꾸지 않고 다음 회차로 (같은 단어는 다시 받지 않아요)
function agentDecline() {
  const a = state.agent;
  if (!a || a.status !== 'proposal') return;
  set({ agent: { ...a, status: 'judging', declined: a.declined.concat(a.step.value), log: a.log.concat(agentEntry(a.round, a.step, a.obs.score, '거절')) } });
  agentNext(Promise.resolve());
}
