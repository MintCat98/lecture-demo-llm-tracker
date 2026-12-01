/*
 * GitHub 저장소 연결 (GitHub REST API)
 * 페이지에서 키워드를 바꾸면 저장소의 keywords.json을 대신 고쳐(commit) 준다.
 * 수집 workflow(.github/workflows/collect.yml)는 다음 정기 실행(15분마다) 때 바뀐 키워드로 모은다.
 *
 * 연결: <script src="js/github.js"></script> → 전역 GH 사용
 *
 *   GH.detectRepo()                        GitHub Pages 주소에서 'owner/repo'를 알아냄 (localhost면 '')
 *   GH.isConnected()                       토큰이 저장돼 있는지
 *   GH.repoName()                          연결된 저장소 'owner/repo'
 *   await GH.connect({ repo, token })      토큰을 확인하고 이 브라우저(localStorage)에 저장
 *   GH.disconnect()                        저장한 토큰 지우기
 *   await GH.readJson(path)                저장소의 JSON 파일을 최신 내용으로 읽기 (Pages 배포를 기다리지 않음)
 *   await GH.saveKeywords(list, message)   keywords.json을 commit. list = [{ keyword, query }]
 *   await GH.runCollect()                  수집 workflow를 지금 한 번 돌리고 끝날 때까지 기다림 → 'success' | 'failure' | 'timeout' …
 *
 * 토큰: fine-grained personal access token, 이 저장소 하나만 선택, Contents = Read and write, Actions = Read and write
 *       (Actions 권한은 runCollect에만 필요. 없으면 키워드 저장은 되고 "지금 수집하기"만 안 됨)
 */
(() => {
  const API = 'https://api.github.com';
  const STORE_KEY = 'update-tracker:github';
  const KEYWORDS_FILE = 'keywords.json';
  const WORKFLOW_FILE = 'collect.yml';

  let conn = (() => {
    try {
      const c = JSON.parse(localStorage.getItem(STORE_KEY));
      return c && c.token && c.owner && c.repo ? c : null;
    } catch (err) {
      return null;
    }
  })();

  function detectRepo() {
    const host = location.hostname.match(/^([\w-]+)\.github\.io$/i);
    const first = location.pathname.split('/').filter(Boolean)[0];
    return host && first && !/\.html?$/i.test(first) ? `${host[1]}/${first}` : '';
  }

  const isConnected = () => !!conn;
  const repoName = () => (conn ? `${conn.owner}/${conn.repo}` : '');

  function explain(status) {
    if (status === 401) return '토큰이 맞지 않거나 만료됐어요';
    if (status === 403) return '토큰 권한이 부족해요. Contents를 Read and write로 주었는지 확인해요';
    if (status === 404) return '저장소나 파일을 찾지 못했어요. 저장소 이름과, 토큰에서 이 저장소를 골랐는지 확인해요';
    return `GitHub 요청이 실패했어요 (${status})`;
  }

  async function api(path, { method = 'GET', body, token = conn?.token, raw = false } = {}) {
    let res;
    try {
      res = await fetch(API + path, {
        method,
        cache: 'no-store',
        headers: {
          Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      throw new Error('GitHub에 닿지 못했어요. 인터넷 연결을 확인해요');
    }
    if (!res.ok) {
      const err = new Error(explain(res.status));
      err.status = res.status;
      throw err;
    }
    if (res.status === 204) return null;   // 내용 없이 성공 (workflow 실행 요청)
    return raw ? res.text() : res.json();
  }

  const contentsPath = (path) => `/repos/${conn.owner}/${conn.repo}/contents/${path}`;
  const withRef = (path) => `${contentsPath(path)}?ref=${encodeURIComponent(conn.branch)}`;

  // 한글이 들어간 글을 base64로 (btoa는 한글을 바로 못 받음)
  const toBase64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
  const fromBase64 = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

  async function connect({ repo, token }) {
    const name = String(repo || '').trim()
      .replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '')
      .match(/^([\w.-]+)\/([\w.-]+)$/);
    if (!name) throw new Error('저장소는 owner/repo 형태로 적어요');
    token = String(token || '').trim();
    if (!token) throw new Error('토큰을 붙여 넣어요');
    const info = await api(`/repos/${name[1]}/${name[2]}`, { token });
    if (info.permissions && !info.permissions.push) throw new Error('이 계정은 이 저장소에 쓸 수 없어요');
    conn = { owner: info.owner.login, repo: info.name, branch: info.default_branch, token };
    try { localStorage.setItem(STORE_KEY, JSON.stringify(conn)); } catch (err) {}
    return repoName();
  }

  function disconnect() {
    conn = null;
    try { localStorage.removeItem(STORE_KEY); } catch (err) {}
  }

  async function readJson(path) {
    if (!conn) throw new Error('GitHub에 연결돼 있지 않아요');
    return JSON.parse(await api(withRef(path), { raw: true }));
  }

  // 지금 저장소에 있는 파일 내용과 sha (고칠 때 sha가 필요). 파일이 아직 없으면 둘 다 null
  async function getFile(path) {
    try {
      const file = await api(withRef(path));
      return { text: fromBase64(file.content || ''), sha: file.sha };
    } catch (err) {
      if (err.status === 404) return { text: null, sha: null };
      throw err;
    }
  }

  async function saveKeywords(keywords, message = '키워드 변경') {
    if (!conn) throw new Error('GitHub에 연결돼 있지 않아요');
    const text = JSON.stringify({ keywords }, null, 2) + '\n';
    for (let attempt = 0; ; attempt++) {
      const current = await getFile(KEYWORDS_FILE);
      if (current.text === text) return { changed: false };
      try {
        await api(contentsPath(KEYWORDS_FILE), {
          method: 'PUT',
          body: { message, content: toBase64(text), branch: conn.branch, ...(current.sha ? { sha: current.sha } : {}) },
        });
        return { changed: true };
      } catch (err) {
        // 그 사이 다른 곳에서 파일이 바뀌었으면(sha 불일치) 한 번만 다시 읽고 시도
        if (attempt === 0 && (err.status === 409 || err.status === 422)) continue;
        throw err;
      }
    }
  }

  // 정기 실행(cron)을 기다리지 않고 수집 workflow를 지금 한 번 돌려요 (Actions 탭의 Run workflow 버튼과 같은 요청).
  // 그 실행이 끝나면 결과(conclusion: 'success', 'failure' …)를, 너무 오래 걸리면 'timeout'을 돌려줘요.
  async function runCollect({ every = 5000, timeout = 5 * 60000 } = {}) {
    if (!conn) throw new Error('GitHub에 연결돼 있지 않아요');
    let c = conn, base, before;
    const latest = async () => (await api(`${base}/runs?event=workflow_dispatch&per_page=1`, { token: c.token })).workflow_runs[0];
    try {
      // 연결한 뒤 저장소 이름이 바뀌었으면 새 이름으로 고쳐 둬요. 옛 이름으로 보낸 실행 요청(POST)은 새 주소로 넘어가지 못해요
      const info = await api(`/repos/${c.owner}/${c.repo}`, { token: c.token });
      if (conn !== c) return 'cancelled';
      if (info.owner.login !== c.owner || info.name !== c.repo) {
        c = conn = { ...c, owner: info.owner.login, repo: info.name };
        try { localStorage.setItem(STORE_KEY, JSON.stringify(conn)); } catch (err) {}
      }
      base = `/repos/${c.owner}/${c.repo}/actions/workflows/${WORKFLOW_FILE}`;
      before = await latest();   // 요청 전의 마지막 실행. 이것보다 새 실행이 내가 돌린 실행
      await api(`${base}/dispatches`, { method: 'POST', body: { ref: c.branch }, token: c.token });
    } catch (err) {
      if (err.status === 403) throw new Error('토큰에 Actions 권한이 없어요. GitHub의 토큰 설정에서 Actions를 Read and write로 바꿔요');
      if (err.status === 404) throw new Error(`저장소에서 .github/workflows/${WORKFLOW_FILE}을 찾지 못했어요`);
      throw err;
    }
    for (const until = Date.now() + timeout; Date.now() < until;) {
      await new Promise((done) => setTimeout(done, every));
      if (conn !== c) return 'cancelled';             // 그 사이 연결을 끊었어요
      const run = await latest().catch(() => null);   // 확인이 한 번 실패해도 다음에 다시 물어봐요
      if (run && (!before || run.id > before.id) && run.status === 'completed') return run.conclusion;
    }
    return 'timeout';
  }

  self.GH = { detectRepo, isConnected, repoName, connect, disconnect, readJson, saveKeywords, runCollect };
})();
