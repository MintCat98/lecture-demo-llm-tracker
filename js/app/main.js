/*
 * 시작: 모든 파일을 불러온 뒤 처음 한 번 그리고, 키워드와 데이터를 읽어요.
 *
 * js/app/ 의 파일들은 index.html이 정한 순서대로 불러오고, 맨 위에서 만든 이름(state, render, …)을 서로 그대로 써요.
 *   util → state → data → filter → sync → judge → suggest → render → events → main
 */
render();
Promise.all([loadKeywords(), loadData()]).then(resumeWait);
AI.showDiagnosis(aiDiag);
