import { run, LANGS } from './engine.js';
import { PROVIDERS, Stop, normalize, usable, check, resetLimits } from './providers.js';

const $ = (id) => document.getElementById(id);
const store = chrome.storage.local;
let settings = normalize(), prefs = { show: true, bilingual: false, size: 100 };
const ready = () => usable(settings, 'stt').length > 0;
let jobs = {}, active = null; // active = {id, abort, label, until}
const files = new Map();

// ---------- Hàng chờ ----------
async function patch(id, p) {
  const cur = (await store.get(id))[id];
  if (!cur) return; // đã bị xóa
  jobs[id] = { ...cur, ...p };
  await store.set({ [id]: jobs[id] });
}

async function setReferer(job) {
  // Gửi kèm Referer của trang gốc, giống như khi trình phát của trang tự tải video.
  const tab = await chrome.tabs.getCurrent();
  const ref = job.referer;
  const hosts = Object.values(settings.p).filter((c) => URL.canParse(c.url)).map((c) => new URL(c.url).hostname);
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [1],
    addRules: ref && tab ? [{
      id: 1, condition: { tabIds: [tab.id], resourceTypes: ['xmlhttprequest'], excludedRequestDomains: hosts },
      action: { type: 'modifyHeaders', requestHeaders: [
        { header: 'referer', operation: 'set', value: ref },
        { header: 'origin', operation: 'set', value: new URL(ref).origin },
      ] },
    }] : [],
  });
}

let pumping = false;
async function pump() {
  if (pumping || !ready()) return;
  pumping = true;
  let lock;
  try {
    await navigator.locks.request('phu-de-truoc', { ifAvailable: true }, async (l) => {
      if (!l) return; // một trang Thư viện khác đang chạy
      for (;;) {
        const job = Object.values(jobs).filter((j) => j.status === 'queued').sort((a, b) => a.created - b.created)[0];
        if (!job) break;
        lock ||= await navigator.wakeLock?.request('screen').catch(() => null);
        const abort = new AbortController();
        active = { id: job.id, abort, label: '', until: 0 };
        await patch(job.id, { status: 'running', note: '' });
        try {
          if (job.local && !files.has(job.id)) throw new Error('Hãy chọn lại file để làm tiếp.');
          if (!job.local) await setReferer(job).catch((e) => console.warn('referer', e));
          await run(structuredClone(job), settings, {
            file: files.get(job.id), signal: abort.signal, save: (p) => patch(job.id, p),
            step: (label, until = 0) => { active.label = label; active.until = until; draw(); },
          });
        } catch (e) {
          if (e instanceof Stop || abort.signal.aborted) await patch(job.id, { status: 'paused', note: '' });
          else { console.error(e); await patch(job.id, { status: 'error', note: e.message || String(e) }); }
        }
        active = null; draw();
      }
    });
  } finally { pumping = false; lock?.release?.(); }
}

// ---------- Thư viện ----------
const pad = (n, w = 2) => String(n).padStart(w, '0');
const clock = (t) => (t >= 3600 ? Math.floor(t / 3600) + ':' : '') + pad(Math.floor(t / 60) % 60) + ':' + pad(Math.floor(t) % 60);
const stamp = (t) => { const ms = Math.round(t * 1000); return `${pad(Math.floor(ms / 36e5))}:${pad(Math.floor(ms / 6e4) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`; };
function saveSrt(j) {
  const srt = j.segs.flatMap((g) => PhuDe.split(g, 42, prefs.bilingual))
    .map((c, i) => `${i + 1}\n${stamp(c.s)} --> ${stamp(c.e)}\n${[...c.lines, ...c.orig].join('\n')}\n`).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + srt], { type: 'application/x-subrip' }));
  a.download = (j.title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'phu-de') + '.srt';
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function statusText(j) {
  if (active?.id === j.id) {
    if (active.until) return `Các hãng đều tạm hết lượt, tự chạy tiếp sau ${clock(Math.max(0, (active.until - Date.now()) / 1000))}`;
    return active.label;
  }
  return { queued: ready() ? 'Đang chờ' : 'Chờ nhập API key', running: 'Đang chạy ở trang khác', paused: 'Đã tạm dừng', error: 'Lỗi: ' + (j.note || ''), done: 'Đã xong' + (j.note ? '. ' + j.note : '') }[j.status];
}
const btn = (text, fn, cls) => { const b = document.createElement('button'); b.textContent = text; b.onclick = fn; if (cls) b.className = cls; return b; };
let sig = '';
function draw() {
  const list = Object.values(jobs).sort((a, b) => b.created - a.created);
  $('empty').hidden = !!list.length; $('nokey').hidden = ready(); $('keep').hidden = !active;
  const next = JSON.stringify(list.map((j) => [j.id, j.status, j.segs.length, j.title, ready()]));
  if (next !== sig) {
    sig = next;
    $('jobs').replaceChildren(...list.map((j) => {
      const d = document.createElement('section'); d.className = 'job'; d.dataset.id = j.id;
      const h = document.createElement('h2'); h.textContent = j.title;
      const acts = document.createElement('div'); acts.className = 'acts';
      if (j.pageUrl && j.segs.length) acts.append(btn('Xem video', () => chrome.tabs.create({ url: j.pageUrl }), 'main'));
      if (j.status === 'queued' || j.status === 'running') acts.append(btn('Tạm dừng', () => (active?.id === j.id ? active.abort.abort() : patch(j.id, { status: 'paused' }))));
      if (j.status === 'paused' || j.status === 'error') acts.append(btn('Tiếp tục', () => patch(j.id, { status: 'queued', note: '' }).then(pump), 'main'));
      if (j.segs.length) acts.append(btn('Tải .srt', () => saveSrt(jobs[j.id])));
      const del = btn('Xóa', () => {
        if (!del.dataset.sure) { del.dataset.sure = 1; del.textContent = 'Bấm lần nữa để xóa'; return; }
        if (active?.id === j.id) active.abort.abort();
        store.remove(j.id);
      });
      acts.append(del);
      d.append(h, document.createElement('p'), document.createElement('progress'), acts);
      return d;
    }));
  }
  for (const d of $('jobs').children) {
    const j = jobs[d.dataset.id]; if (!j) continue;
    d.querySelector('p').textContent = `${statusText(j).replace(/\.$/, "")}. ${clock(j.done)} / ${clock(j.duration || 0)}`;
    const p = d.querySelector('progress'); p.max = j.duration || 1; p.value = j.done; p.hidden = j.status === 'done';
  }
}
setInterval(() => active && draw(), 1000);

$('file').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const old = Object.values(jobs).find((j) => j.local === f.name + f.size && j.status !== 'done');
  const id = old?.id || 'job' + Date.now(); files.set(id, f);
  const job = old ? { ...old, status: 'queued', note: '' } :
    { id, created: Date.now(), title: f.name.replace(/\.\w+$/, ''), local: f.name + f.size, duration: 0, candidates: [], status: 'queued', done: 0, segs: [], lang: '' };
  await store.set({ [id]: job });
};

// ---------- Cài đặt ----------
const form = $('form').elements;
for (const [k, [name]] of Object.entries(LANGS)) { form.target.add(new Option(name, k)); form.source.add(new Option(name, k)); }
form.source.add(new Option('Tự nhận biết', ''), 0);
let order = [];
const cards = {};
function field(id, name, label, type = 'text') {
  const l = document.createElement('label'), i = document.createElement('input');
  i.name = id + '.' + name; i.type = type; i.autocomplete = 'off'; i.spellcheck = false; i.autocapitalize = 'off';
  l.append(label, i); cards[id].inputs[name] = i; return l;
}
for (const [id, v] of Object.entries(PROVIDERS)) {
  const box = document.createElement('section'); box.className = 'prov';
  cards[id] = { box, inputs: {} };
  const top = document.createElement('div'), h = document.createElement('h3'), hint = document.createElement('p'), res = document.createElement('p');
  top.className = 'top'; hint.className = 'hint'; res.className = 'res'; res.setAttribute('role', 'status');
  const up = btn('↑ Ưu tiên', () => { const i = order.indexOf(id); if (i > 0) { order.splice(i, 1); order.splice(i - 1, 0, id); place(); } });
  const test = btn('Kiểm tra', async () => { res.textContent = 'Đang kiểm tra…'; try { res.textContent = await check(id, read().p[id]) + ' Nhớ bấm Lưu.'; } catch (e) { res.textContent = 'Không dùng được: ' + e.message; } });
  up.type = test.type = 'button';
  cards[id].name = h; cards[id].up = up;
  top.append(h, up); hint.append(v.does + '. ' + v.note + ' ');
  if (v.keyUrl) { const a = document.createElement('a'); a.href = v.keyUrl; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Lấy API key'; hint.append(a); }
  const acts = document.createElement('div'); acts.className = 'acts'; acts.append(test);
  const more = [field(id, 'url', 'Địa chỉ API', 'url'), field(id, 'stt', 'Mô hình nhận dạng')];
  if (id !== 'deepgram') more.push(field(id, 'llm', 'Mô hình dịch'));
  const key = field(id, 'key', 'API key', 'password');
  const d = document.createElement('details'), s = document.createElement('summary'); s.textContent = 'Địa chỉ và mô hình'; d.open = id === 'custom'; d.append(s, ...more);
  box.append(top, hint, key, d, acts, res);
}
function place() { order.forEach((id, i) => { cards[id].name.textContent = `${i + 1}. ${PROVIDERS[id].name}`; cards[id].up.disabled = !i; $('provs').append(cards[id].box); }); }
function fill() {
  form.target.value = settings.target; form.source.value = settings.source; form.bilingual.checked = prefs.bilingual;
  for (const id in cards) for (const f in cards[id].inputs) cards[id].inputs[f].value = settings.p[id][f];
  order = [...settings.order]; place();
}
function read() {
  const p = {};
  for (const id in cards) {
    p[id] = { llm: '' };
    for (const f in cards[id].inputs) p[id][f] = cards[id].inputs[f].value.trim() || (f === 'key' ? '' : PROVIDERS[id][f]);
  }
  return normalize({ target: form.target.value, source: form.source.value, order, p });
}
$('form').onsubmit = async (e) => {
  e.preventDefault();
  const s = read(), msg = $('msg');
  resetLimits();
  await store.set({ settings: s, prefs: { ...prefs, bilingual: form.bilingual.checked } });
  const stt = usable(s, 'stt'), llm = usable(s, 'llm');
  msg.textContent = !stt.length ? 'Đã lưu, nhưng chưa có key nào để nhận dạng giọng nói.' :
    !llm.length ? 'Đã lưu, nhưng chưa có hãng nào để dịch. Thêm key Groq hoặc Google.' : `Đã lưu. Đang dùng ${new Set([...stt, ...llm]).size} hãng.`;
};
for (const b of document.querySelectorAll('[data-tab]')) b.onclick = () => {
  for (const t of ['lib', 'set']) $(t).hidden = t !== b.dataset.tab;
  for (const n of document.querySelectorAll('nav button')) n.classList.toggle('on', n.dataset.tab === b.dataset.tab);
};

const DIST = 'https://github.com/tuanduongpc-ui/phu-de-truoc/raw/main/dist/phu-de-truoc.';
$('ver').textContent = chrome.runtime.getManifest().version;
function showUpdate(u) {
  $('update').hidden = !u?.version;
  if (u?.version) $('upText').textContent = `Có bản mới ${u.version}. ${u.note || ''}`;
}
$('getCrx').href = DIST + 'crx'; $('getZip').href = DIST + 'zip';
$('look').onclick = async () => {
  $('looked').textContent = 'Đang kiểm tra…';
  await chrome.runtime.sendMessage({ type: 'update' });
  const { update } = await store.get('update');
  $('looked').textContent = update?.version ? `Có bản mới ${update.version}.` : 'Bạn đang dùng bản mới nhất, hoặc chưa kết nối được GitHub.';
};
chrome.runtime.sendMessage({ type: 'ping' }).catch(() => {});

chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  for (const [k, { newValue }] of Object.entries(ch)) {
    if (k === 'settings') Object.assign(settings, normalize(newValue)); // việc đang chạy cũng thấy ngay key mới
    else if (k === 'prefs') prefs = { ...prefs, ...newValue };
    else if (k === 'update') showUpdate(newValue);
    else if (newValue) jobs[k] = newValue; else delete jobs[k];
  }
  draw(); pump();
});
const all = await store.get(null);
for (const [k, v] of Object.entries(all)) if (v?.id) jobs[k] = v;
settings = normalize(all.settings); prefs = { ...prefs, ...all.prefs };
showUpdate(all.update); fill();
// Việc đang dở khi trang bị đóng thì xếp lại vào hàng chờ, trừ khi trang khác đang chạy nó.
await navigator.locks.request('phu-de-truoc', { ifAvailable: true }, async (l) => {
  if (l) for (const j of Object.values(jobs)) if (j.status === 'running') await patch(j.id, { status: 'queued' });
});
draw(); pump();
