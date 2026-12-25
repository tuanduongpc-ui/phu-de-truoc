// Chia lời thoại dài thành các câu ngắn, mỗi câu tối đa 2 dòng, tự xuống dòng.
// Dùng chung cho phụ đề trên video và file .srt.
globalThis.PhuDe = (() => {
  const CJK = /[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uffef\u0e00-\u0e7f]/;
  const wide = (t) => [...t].reduce((n, c) => n + (/[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(c) ? 1.9 : 1), 0);
  const tokens = (t) => t.replace(/\s+/g, ' ').trim().split(' ').flatMap((w) => (CJK.test(w) && w.length > 8 ? [...w].map((c, i, a) => [c, i === a.length - 1]) : [[w, true]]));
  const join = (list) => list.map(([w, sp]) => w + (sp ? ' ' : '')).join('').trim();

  // Chia thành n phần dài gần bằng nhau, ưu tiên ngắt sau dấu câu.
  function parts(text, n) {
    const tk = tokens(text), out = [];
    let i = 0;
    for (let k = n; k > 0 && i < tk.length; k--) {
      if (k === 1) { out.push(join(tk.slice(i))); break; }
      const goal = wide(join(tk.slice(i))) / k;
      let best = i + 1, score = Infinity, len = 0;
      for (let j = i; j < tk.length - 1; j++) {
        len += wide(tk[j][0]) + (tk[j][1] ? 1 : 0);
        const stop = /[.!?…。！？]["'”’)]*$/.test(tk[j][0]) ? 0.3 : /[,;:，、]$/.test(tk[j][0]) ? 0.18 : 0;
        const d = Math.abs(len - goal) / goal - stop;
        if (d < score) { score = d; best = j + 1; }
        if (len > goal * 1.6) break;
      }
      out.push(join(tk.slice(i, best))); i = best;
    }
    return out;
  }
  function wrap(text, max) {
    const need = Math.ceil(wide(text) / max);
    if (need <= 1) return [text];
    for (let n = need; n < need + 3; n++) { // chia đều các dòng, không để dòng cuối trơ một chữ
      const tk = tokens(text), lines = [], goal = wide(text) / n; let cur = [];
      for (const t of tk) {
        const next = wide(join([...cur, t]));
        if (cur.length && (next > max || (lines.length < n - 1 && next - goal > goal - wide(join(cur))))) { lines.push(join(cur)); cur = []; }
        cur.push(t);
      }
      if (cur.length) lines.push(join(cur));
      if (lines.length <= n) return lines;
    }
    return [text];
  }
  function split(g, max, both) {
    const main = g.v || g.t, orig = both && g.v && g.v !== g.t ? g.t : '';
    const dur = Math.max(0.3, g.e - g.s), size = Math.max(wide(main), wide(orig)) / (max * (orig ? 1.4 : 1.9));
    // Không bao giờ quá 4 dòng một lúc: phụ đề cao quá thì trình duyệt ẩn luôn cả câu.
    const n = Math.max(1, Math.ceil(size / (orig ? 1 : 1.9)), Math.min(Math.ceil(size), Math.floor(dur / 1.1)));
    const a = parts(main, n), b = orig ? parts(orig, a.length) : [];
    const total = a.reduce((x, t) => x + wide(t), 0) || 1;
    let at = g.s;
    return a.map((t, i) => {
      const s = at; at = i === a.length - 1 ? g.e : at + (dur * wide(t)) / total;
      const lines = wrap(t, max), under = b[i] ? wrap(b[i], max) : [];
      return { s, e: at, lines, orig: lines.length + under.length > 5 ? [] : under }; // thiếu chỗ thì ưu tiên bản dịch
    });
  }
  return { split };
})();
