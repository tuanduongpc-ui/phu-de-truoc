// Chạy trong trang web: nút CC nổi và gắn phụ đề vào video.
(() => {
  if (window.__phuDeTruoc) return;
  window.__phuDeTruoc = true;

  let video = null, job = null, jobId = null, track = null, ui = null, lastKey = '';
  let prefs = { show: true, bilingual: false, size: 100 };
  const shifts = {}; // lệch giờ theo từng việc
  const send = (m) => chrome.runtime.sendMessage(m).catch((e) => ({ error: String(e.message || e) }));
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function pickVideo() {
    let best = null, area = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect(), a = r.width * r.height;
      if (a > area && r.width > 180 && v.duration > 5) { best = v; area = a; }
    }
    return best;
  }

  // Cỡ chữ và số ký tự mỗi dòng tính theo khung video đang hiện, kể cả khi xoay hay phóng toàn màn hình.
  function measure() {
    const r = video.getBoundingClientRect();
    const want = Math.min(40, Math.max(14, Math.min(r.width * 0.045, r.height * 0.075))) * prefs.size / 100;
    const px = Math.min(want, Math.max(10, r.height * 0.115)); // đủ chỗ cho 4 dòng
    return { px: Math.round(px * 10) / 10, max: Math.min(42, Math.max(12, Math.floor((r.width * 0.88) / (px * 0.54)))) };
  }
  let shown = '', cssPx = 0, timer = 0;
  function fit() {
    if (!video) return;
    const m = measure(), key = m.px + '|' + m.max;
    if (m.px !== cssPx) { send({ type: 'css', px: m.px, old: cssPx }); cssPx = m.px; }
    if (key !== shown) { shown = key; render(); }
  }
  const sizer = new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(fit, 200); });

  function render() {
    if (track) {
      track.mode = 'hidden';
      for (const c of [...(track.cues || [])]) track.removeCue(c);
    }
    if (!video || !job?.segs?.length) return;
    if (!video.__pdt) video.__pdt = video.addTextTrack('subtitles', 'Phụ Đề Trước', 'vi');
    track = video.__pdt;
    const shift = shifts[jobId] || 0, { max } = measure();
    for (const g of job.segs) for (const c of PhuDe.split(g, max, prefs.bilingual)) {
      const s = Math.max(0, c.s + shift), e = Math.max(s + 0.3, c.e + shift);
      const cue = new VTTCue(s, e, c.lines.map(esc).join('\n') + c.orig.map((t) => '\n<i>' + esc(t) + '</i>').join(''));
      // Trình phát riêng của trang hay có thanh nút ở đáy, nên nâng phụ đề lên một dòng.
      if (!video.controls) cue.line = -(c.lines.length + c.orig.length + 1);
      track.addCue(cue);
    }
    track.mode = prefs.show ? 'showing' : 'hidden';
  }

  async function loadJob(id) {
    jobId = id;
    job = id ? (await chrome.storage.local.get(id))[id] || null : null;
    render(); paint();
  }

  async function refresh() {
    const v = pickVideo();
    if (!v) { if (ui) ui.host.style.display = 'none'; video = null; lastKey = ''; return; }
    if (!ui) buildUi();
    ui.host.style.display = '';
    const key = location.href + '|' + v.currentSrc + '|' + Math.round(v.duration);
    if (v !== video || key !== lastKey) {
      if (track) { track.mode = 'hidden'; for (const c of [...(track.cues || [])]) track.removeCue(c); track = null; }
      if (v !== video) { sizer.disconnect(); sizer.observe(v); }
      video = v; lastKey = key;
      const id = Number.isFinite(v.duration) ? await send({ type: 'find', duration: v.duration }) : null;
      if (key === lastKey) await loadJob(typeof id === 'string' ? id : null);
    } else if (track && prefs.show && track.mode !== 'showing' && job?.segs?.length) track.mode = 'showing';
  }

  function buildUi() {
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;right:10px;bottom:96px;z-index:2147483647';
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = `
      *{box-sizing:border-box;font:15px/1.4 system-ui,sans-serif}
      .cc{width:48px;height:48px;border-radius:50%;border:0;background:#12355b;color:#fff;font-weight:700;box-shadow:0 2px 8px #0006;float:right}
      .cc.ok{background:#1b7f4b}
      .box{position:absolute;right:0;bottom:56px;width:270px;max-width:calc(100vw - 20px);background:#fff;color:#1a1f26;border-radius:12px;padding:14px;box-shadow:0 4px 20px #0007}
      .box[hidden]{display:none}
      p{margin:0 0 10px}
      button.w{display:block;width:100%;min-height:44px;margin-top:8px;border-radius:8px;border:1px solid #c3cbd5;background:#f3f5f8;color:#1a1f26}
      button.m{background:#12355b;border-color:#12355b;color:#fff;font-weight:600}
      .row{display:flex;align-items:center;gap:8px;margin-top:8px}
      .row span{flex:1}
      .row button{min-width:46px;min-height:44px;border-radius:8px;border:1px solid #c3cbd5;background:#f3f5f8;color:#1a1f26}`;
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
    const st = el('style'); st.textContent = sheet;
    try { const cs = new CSSStyleSheet(); cs.replaceSync(sheet); root.adoptedStyleSheets = [cs]; } catch { root.append(st); }
    const box = el('div', 'box'); box.hidden = true;
    const cc = el('button', 'cc', 'CC'); cc.setAttribute('aria-label', 'Phụ đề');
    const info = el('p');
    const news = el('button', 'w', ''); news.style.display = 'none'; news.onclick = () => send({ type: 'open' });
    chrome.storage.local.get('update').then(({ update }) => { if (update?.version) { news.textContent = `Có bản mới ${update.version}, mở để cập nhật`; news.style.display = ''; } });
    const make = el('button', 'w m'), show = el('button', 'w');
    const row = (label, a, b) => {
      const r = el('div', 'row'), t = el('span', '', label), x = el('button', '', a[0]), y = el('button', '', b[0]);
      x.onclick = a[1]; y.onclick = b[1]; r.append(t, x, y); return { r, t };
    };
    const shiftBy = (d) => () => { shifts[jobId] = Math.round(((shifts[jobId] || 0) + d) * 10) / 10; render(); paint(); };
    const sizeBy = (d) => () => chrome.storage.local.set({ prefs: { ...prefs, size: Math.min(200, Math.max(50, prefs.size + d)) } });
    const sync = row('', ['−0.5', shiftBy(-0.5)], ['+0.5', shiftBy(0.5)]);
    const size = row('Cỡ chữ', ['A−', sizeBy(-15)], ['A+', sizeBy(15)]);
    const lib = el('button', 'w', 'Thư viện và cài đặt'), hide = el('button', 'w', 'Ẩn nút CC trên trang này');
    make.onclick = async () => {
      if (!video) return;
      if (!Number.isFinite(video.duration)) { info.textContent = 'Video trực tiếp không tạo phụ đề trước được.'; return; }
      make.disabled = true; info.textContent = 'Đang đưa vào hàng chờ…';
      const seen = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => /\.(m3u8|mp4|webm)(\?|$)/i.test(u)).slice(-20).reverse();
      const r = await send({ type: 'create', duration: video.duration, src: video.currentSrc, seen });
      make.disabled = false;
      if (r?.error) info.textContent = r.error; else await loadJob(r.id);
    };
    show.onclick = () => chrome.storage.local.set({ prefs: { ...prefs, show: !prefs.show } });
    lib.onclick = () => send({ type: 'open' });
    hide.onclick = () => host.remove();
    cc.onclick = () => { box.hidden = !box.hidden; paint(); };
    box.append(info, news, make, show, sync.r, size.r, lib, hide);
    root.append(box, cc);
    document.documentElement.append(host);
    ui = { host, cc, info, make, show, sync, size };
  }

  function paint() {
    if (!ui) return;
    const has = !!job?.segs?.length, pct = job ? Math.min(100, Math.round((job.done / job.duration) * 100)) : 0;
    const names = { queued: 'Đang chờ', running: 'Đang tạo phụ đề', paused: 'Đang tạm dừng', error: 'Bị lỗi', done: 'Đã có phụ đề' };
    ui.info.textContent = !job ? 'Video này chưa có phụ đề.' :
      names[job.status] + (job.status === 'done' ? '.' : `, xong ${pct}%.`) + (job.status === 'error' && job.note ? ' ' + job.note : '');
    ui.make.textContent = job ? (job.status === 'done' ? 'Đã xong' : 'Tiếp tục tạo') : 'Tạo phụ đề trước';
    ui.make.style.display = job && ['done', 'running', 'queued'].includes(job.status) ? 'none' : '';
    ui.show.textContent = prefs.show ? 'Tắt phụ đề' : 'Bật phụ đề';
    ui.show.style.display = ui.sync.r.style.display = ui.size.r.style.display = has ? '' : 'none';
    ui.sync.t.textContent = `Lệch giờ ${(shifts[jobId] || 0).toFixed(1)}s`;
    ui.cc.className = 'cc' + (has ? ' ok' : '');
  }

  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local') return;
    if (ch.prefs) {
      prefs = { ...prefs, ...ch.prefs.newValue };
      fit(); render(); paint();
    }
    if (jobId && ch[jobId]) {
      const n = (job?.segs || []).length; job = ch[jobId].newValue || null;
      if ((job?.segs || []).length !== n || job?.status === 'done') render();
      paint();
    }
  });
  chrome.storage.local.get('prefs').then(({ prefs: p }) => {
    prefs = { ...prefs, ...p };
    const tick = async () => {
      if (document.hidden) return;
      try {
        await refresh();
        fit();
      } catch (e) { if (!chrome.runtime?.id) clearInterval(loop); }
    };
    const loop = setInterval(tick, 1500); tick();
  });
})();
