/*
 * 작은 도우미 함수들 (글자 다루기). 다른 app 파일들이 함께 써요.
 *
 *   norm(s)          비교용으로 소문자로 바꾸고 띄어쓰기를 없애요
 *   mmdd(iso)        날짜를 '12.01' 형태로
 *   esc(s)           HTML에 넣어도 안전한 글자로
 *   num(d)           '12.01' → 1201 (날짜 정렬용)
 *   obj(w), ro(w)    받침에 맞는 조사 '을/를', '으로/로'
 *   hashText(text)   글을 짧은 지문(해시)으로
 */
const norm = (s) => String(s).toLowerCase().replace(/\s+/g, '');
const mmdd = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : `${d.getMonth() + 1}.${String(d.getDate()).padStart(2, '0')}`; };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const num = (d) => { if (!d) return 0; const [m, day] = d.split('.'); return +m * 100 + +day; };
const obj = (w) => { const c = w.charCodeAt(w.length - 1); return c >= 0xAC00 && c <= 0xD7A3 && (c - 0xAC00) % 28 ? '을' : '를'; };
const ro = (w) => { const c = w.charCodeAt(w.length - 1); const j = c >= 0xAC00 && c <= 0xD7A3 ? (c - 0xAC00) % 28 : 0; return j && j !== 8 ? '으로' : '로'; };   // 받침이 있으면 '으로' (ㄹ 받침은 '로')

// 글을 짧은 지문(해시)으로 바꿔요 (FNV-1a 32비트). 내용이 한 글자만 달라도 값이 달라져서, prompt.md를 고쳤는지 알 수 있어요
function hashText(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
