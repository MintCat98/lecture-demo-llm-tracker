/*
 * 키워드 개선 에이전트의 "한 번 판단" (4차시)
 * 지금 필터가 틀린 글들을 보고, LLM이 다음 행동을 하나 고른다: 제외어 추가(add_exclude) 또는 멈춤(stop)
 * 반복·멈출 조건·승인 버튼은 index.html에서 연결한다 (이 파일은 수정하지 않기).
 *
 * 연결: <script src="js/translator-ko.js"></script>
 *       <script src="js/ai.js"></script>
 *       <script src="js/agent-loop.js"></script>      → 전역 AgentLoop 사용
 *
 *   const step = await AgentLoop.suggest({
 *     keywords,        // ['다이슨', '노트북']           config.json의 keywords
 *     excludes,        // ['중고']                       지금 제외어
 *     wrong,           // ['[11번가] 다이슨 필터 호환품 …'] 남았는데 정답지에서 X인 글 제목 (거짓 통과)
 *     keep,            // ['[쿠팡] 다이슨 V12 …']         정답지에서 O인 글 제목 (지우면 안 되는 글)
 *     score,           // { match: 6, total: 10 }        정답지 점수 (관찰용, 없어도 됨)
 *     counts,          // { collected: 120, keyword: 25, ai: 8 }  단계별 건수 (관찰용, 없어도 됨)
 *   });
 *   → { action: 'add_exclude' | 'stop', value: '호환', reason: '…(한국어)', rejected: false }
 *
 *   rejected: true 이면 하네스 검사에서 버린 제안 (실제 제목에 없는 단어, 정답 O 글까지 지우는 단어 등)
 *            → 화면에는 "버린 제안"으로만 보여주고 제외어에는 넣지 않는다.
 *   첫 사용 전에 버튼 클릭 핸들러 안에서 AI.prepare(), KoTranslate.prepare()가 먼저 호출돼 있어야 한다.
 */
(() => {
  const SCHEMA_URL = 'ai/agent-schema.json';
  const MAX_TITLES = 10;   // 작은 모델은 한 번에 넣을 수 있는 글자 수가 적어서 제목 수를 제한
  const MAX_LEN = 120;

  // agent-schema.json을 못 읽었을 때 쓰는 기본 답 형식 (agent-schema.json과 같은 내용)
  const AGENT_SCHEMA = {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['add_exclude', 'stop'] },
      value: { type: 'string' },
      reason: { type: 'string' },
    },
    required: ['action', 'value', 'reason'],
  };

  const SYSTEM_PROMPT = [
    'You improve a keyword filter for one user who tracks shopping deals in Korea.',
    'The filter keeps an item when its title contains one of the user\'s keywords and none of the exclude words.',
    'You see items the filter kept by mistake ("should be removed") and items it must keep ("must keep").',
    '',
    'Choose exactly one action:',
    '- add_exclude: value = ONE short word (1-2 words) that appears in the titles that should be removed,',
    '  and does NOT appear in any title that must be kept.',
    '  Good words describe why the item is wrong: used, refurbished, accessory, case, filter, overseas, launch, stock.',
    '  Never suggest a keyword, a brand, a store name, a price, or a product model name.',
    '- stop: no single word would help. value = "".',
    '',
    'reason: one short sentence in plain English.',
  ].join('\n');

  const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
  const clip = (list) => list.slice(0, MAX_TITLES).map((t) => String(t).slice(0, MAX_LEN));
  const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const has = (title, word) => norm(title).includes(norm(word));

  let schemaPromise = null;
  function loadSchema() {
    if (!schemaPromise) {
      schemaPromise = fetch(SCHEMA_URL, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : AGENT_SCHEMA))
        .catch(() => AGENT_SCHEMA);   // file:// 로 열었거나 파일이 없으면 기본 형식
    }
    return schemaPromise;
  }

  // 하네스: 모델의 제안을 코드로 한 번 더 검사한다 (3차시 "결과 검사"와 같은 역할)
  function check(word, { keywords, excludes, wrong, keep }) {
    const w = norm(word);
    if (!w || w.length > 20) return '빈 단어이거나 너무 길어요';
    if (keywords.some((k) => has(k, w) || has(w, k))) return '포함 키워드와 겹치는 단어예요';
    if (excludes.some((e) => norm(e) === w)) return '이미 제외어에 있어요';
    if (!wrong.some((t) => has(t, w))) return '걸러야 할 글 제목에 없는 단어예요';
    if (keep.some((t) => has(t, w))) return '정답 O인 글까지 지우게 돼요';
    return null;
  }

  async function suggest({ keywords = [], excludes = [], wrong = [], keep = [], score, counts } = {}) {
    wrong = clip(wrong);
    keep = clip(keep);
    if (!wrong.length) {
      return { action: 'stop', value: '', reason: '키워드 단계에서 잘못 통과한 글이 없어요.', rejected: false };
    }

    // 1) 관찰: 지금 상태를 영어로 정리 (내장 모델은 한국어를 직접 받지 못함)
    const [kwEn, exEn, wrongEn, keepEn] = await Promise.all([
      KoTranslate.toEnglish(keywords),
      excludes.length ? KoTranslate.toEnglish(excludes) : [],
      KoTranslate.toEnglish(wrong),
      keep.length ? KoTranslate.toEnglish(keep) : [],
    ]);
    const lines = [
      `User's keywords: ${kwEn.join(', ')}`,
      `Current exclude words: ${exEn.length ? exEn.join(', ') : 'none'}`,
    ];
    if (score) lines.push(`Answer sheet score: ${score.match}/${score.total}`);
    if (counts) lines.push(`Collected ${counts.collected} -> keyword filter ${counts.keyword} -> AI ${counts.ai}`);
    lines.push('', 'Should be removed:', ...wrongEn.map((t) => `- ${t}`));
    lines.push('', 'Must keep:', ...(keepEn.length ? keepEn.map((t) => `- ${t}`) : ['- (none)']));

    // 2) 판단: LLM이 행동 하나를 고른다
    const session = await AI.createSession(SYSTEM_PROMPT);
    const out = await AI.ask(session, lines.join('\n'), await loadSchema());
    session.destroy();
    const reason = out.reason ? await KoTranslate.toKorean(out.reason) : '';

    if (out.action !== 'add_exclude') {
      return { action: 'stop', value: '', reason, rejected: false };
    }

    // 3) 검사: 제안 단어를 한국어로 바꿔서 실제 제목에 있는지 확인 (영어 단어 그대로도 확인)
    const raw = String(out.value || '').trim();
    const ko = HANGUL.test(raw) ? raw : String(await KoTranslate.toKorean(raw)).trim();
    const state = { keywords, excludes, wrong, keep };
    for (const cand of [...new Set([ko, raw])]) {
      if (!check(cand, state)) return { action: 'add_exclude', value: cand, reason, rejected: false };
    }
    return { action: 'add_exclude', value: ko || raw, reason, rejected: true, why: check(ko || raw, state) };
  }

  self.AgentLoop = { suggest, check, SYSTEM_PROMPT, AGENT_SCHEMA };
})();
