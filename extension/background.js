// Chạy nền: ghi lại địa chỉ video mà trang tải, tạo việc, mở trang Thư viện.
const APP = chrome.runtime.getURL('app.html');
const media = new Map(); // tabId -> [{url, kind, frameId, t}]
const loaded = chrome.storage.session.get('media').then(({ media: m }) => {
  for (const [k, v] of Object.entries(m || {})) if (!media.has(+k)) media.set(+k, v);
});
const persist = () => loaded.then(() => chrome.storage.session.set({ media: Object.fromEntries(media) }));

function kindOf(url, type) {
  const path = url.split(/[?#]/)[0].toLowerCase();
  if (/mpegurl/i.test(type) || path.endsWith('.m3u8')) return 'hls';
  // Các đoạn nhỏ của video phát dạng DASH/HLS không phải là file hoàn chỉnh.
  if (/\.(m4s|ts|mpd)$/.test(path) || /googlevideo\.com/.test(url)) return null;
  if (/^(video|audio)\/(mp4|webm|mpeg|x-m4a|ogg|quicktime)/i.test(type)) return 'file';
  if (/\.(mp4|webm|m4a|mp3|mov|mkv)$/.test(path)) return 'file';
  return null;
}

chrome.webRequest.onHeadersReceived.addListener((d) => {
  if (d.tabId < 0 || d.statusCode >= 400) return;
  if (d.type === 'main_frame') { media.delete(d.tabId); persist(); return; }
  const type = d.responseHeaders?.find((h) => h.name.toLowerCase() === 'content-type')?.value || '';
  const kind = kindOf(d.url, type);
  if (!kind) return;
  loaded.then(() => {
    const list = (media.get(d.tabId) || []).filter((x) => x.url !== d.url);
    list.push({ url: d.url, kind, frameId: d.frameId, t: Date.now() });
    media.set(d.tabId, list.slice(-30));
    persist();
  });
}, { urls: ['http://*/*', 'https://*/*'] }, ['responseHeaders']);

chrome.tabs.onRemoved.addListener((id) => { media.delete(id); persist(); });

async function openApp(hash = '') {
  const [tab] = (await chrome.tabs.query({})).filter((t) => t.url?.startsWith(APP));
  if (tab) return chrome.tabs.update(tab.id, { active: true });
  return chrome.tabs.create({ url: APP + hash });
}
chrome.action.onClicked.addListener(() => openApp());

const cleanUrl = (u) => (u || '').split('#')[0];
async function findJob(pageUrl, duration) {
  const all = await chrome.storage.local.get(null);
  return Object.values(all)
    .filter((j) => j?.id && j.pageUrl === cleanUrl(pageUrl) && Math.abs(j.duration - duration) < 3)
    .sort((a, b) => b.created - a.created)[0];
}

async function handle(msg, sender) {
  checkUpdate();
  const tab = sender.tab;
  if (msg.type === 'open') return void openApp();
  if (msg.type === 'update') return checkUpdate(true);
  if (msg.type === 'find') return (await findJob(tab.url, msg.duration))?.id || null;
  if (msg.type === 'css') {
    const target = { tabId: tab.id, frameIds: [sender.frameId] };
    const css = (px) => `video::cue{font-size:${Math.min(80, Math.max(8, +px || 16))}px!important;line-height:1.3!important;white-space:pre-line!important;background:rgba(0,0,0,.75);color:#fff}`;
    await chrome.scripting.insertCSS({ target, css: css(msg.px) });
    if (msg.old) await chrome.scripting.removeCSS({ target, css: css(msg.old) }).catch(() => {});
    return true;
  }
  if (msg.type === 'create') {
    await loaded;
    const old = await findJob(tab.url, msg.duration);
    const seen = (media.get(tab.id) || []).slice().reverse();
    const own = /^https?:/.test(msg.src || '') ? [{ url: msg.src, kind: kindOf(msg.src, '') || 'file', own: true }] : [];
    const extra = (msg.seen || []).map((url) => ({ url, kind: kindOf(url, '') })).filter((x) => x.kind);
    const byUrl = new Map();
    for (const c of [...own, ...seen.filter((x) => x.frameId === sender.frameId), ...extra, ...seen])
      if (!byUrl.has(c.url)) byUrl.set(c.url, { url: c.url, kind: c.kind, own: !!c.own });
    if (!byUrl.size) return { error: 'Chưa thấy địa chỉ video. Hãy bấm phát vài giây rồi thử lại. Trang như YouTube, Facebook, Netflix không hỗ trợ.' };
    const job = {
      id: old?.id || 'job' + Date.now(), created: Date.now(), pageUrl: cleanUrl(tab.url),
      title: tab.title || tab.url, referer: sender.url, duration: msg.duration,
      candidates: [...byUrl.values()], status: 'queued', done: old?.done || 0, segs: old?.segs || [], lang: old?.lang || '',
    };
    await chrome.storage.local.set({ [job.id]: job });
    await openApp();
    return { id: job.id };
  }
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  handle(msg, sender).then(reply, (e) => reply({ error: String(e?.message || e) }));
  return true;
});

// ---------- Bản mới ----------
// Chỉ đọc số phiên bản từ GitHub. Không tải mã về chạy.
const REPO = 'tuanduongpc-ui/phu-de-truoc';
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
let checking = false;
async function checkUpdate(force) {
  if (checking) return;
  checking = true;
  try {
    const { update } = await chrome.storage.local.get('update'), mine = chrome.runtime.getManifest().version;
    if (!force && update && Date.now() - update.at < 6 * 36e5 && (!update.version || newer(update.version, mine))) return;
    const r = await fetch(`https://raw.githubusercontent.com/${REPO}/main/version.json`, { cache: 'no-store', credentials: 'omit' });
    const j = r.ok ? await r.json() : {};
    const ok = /^\d+\.\d+\.\d+$/.test(j.version || '') && newer(j.version, mine);
    await chrome.storage.local.set({ update: { at: Date.now(), version: ok ? j.version : '', note: ok ? String(j.note || '').slice(0, 300) : '' } });
    if (ok) chrome.runtime.requestUpdateCheck?.()?.catch?.(() => {}); // nhờ trình duyệt tự cập nhật nếu có hỗ trợ
  } catch {} finally { checking = false; }
}
chrome.runtime.onInstalled.addListener(() => checkUpdate(true));
chrome.runtime.onStartup.addListener(() => checkUpdate());
