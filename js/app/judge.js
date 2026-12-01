/*
 * 2단계(AI) 필터: 1단계 필터를 통과한 글이 관심사에 맞는지 브라우저 안의 LLM이 판단해요 (ai.js + translator-ko.js).
 * 판단 기준은 ai/prompt.md, 답 형식은 ai/schema.json.
 * 결과는 prompt.md의 해시와 함께 state.aiCache에 저장해서, 같은 글을 같은 기준으로 두 번 판단하지 않아요.
 *
 *   runLlm()            "관심사에 맞는 글만 보기"를 눌렀을 때 (모델 준비 → judge)
 *   verdict(id)         저장된 판단 결과 true | false | undefined
 *   isHiddenByLlm(d)    AI 필터가 켜져 있고 안 맞는다고 판단한 글인지
 *   removedNews(kw)     그 키워드에서 AI가 걸러낸 뉴스
 */
/* Prompt API(ai.js)와 Translator API(translator-ko.js)가 둘 다 있어야 판단할 수 있어요. */
const LLM_SUPPORTED = AI.isSupported() && KoTranslate.isSupported();

let promptHash = null;   // 지금 prompt.md의 해시. "관심사에 맞는 글만 보기"를 누를 때마다 다시 읽어요
// 지금 prompt.md로 판단해 저장해 둔 결과: true(맞음) | false(안 맞음) | undefined(없음 → 모델에게 보내야 함)
// 해시가 다르면(prompt.md를 고친 뒤면) 예전 기준으로 판단한 결과라서 없는 것으로 봐요. 해시 없이 저장된 예전 형식(true/false)도 마찬가지예요
function verdict(id) {
  const v = state.aiCache[id];
  return v && typeof v === 'object' && v.hash === promptHash ? v.ok : undefined;
}
function isHiddenByLlm(d) { return state.llm !== 'idle' && verdict(d.id) === false; }

const removedNews = (kw) => newsOf(kw).filter((d) => verdict(d.id) === false);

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
