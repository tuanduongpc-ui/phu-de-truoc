// Danh sách hãng và cách gọi từng hãng. Hết lượt ở hãng này thì chuyển sang hãng kế tiếp.
export class Stop extends Error {}
export const PROVIDERS = {
  groq: { name: 'Groq', does: 'Nhận dạng và dịch', keyUrl: 'https://console.groq.com/keys', url: 'https://api.groq.com/openai/v1',
    stt: 'whisper-large-v3', llm: 'openai/gpt-oss-120b', note: 'Miễn phí theo lượt mỗi ngày.' },
  google: { name: 'Google Gemini', does: 'Nhận dạng và dịch', keyUrl: 'https://aistudio.google.com/apikey', url: 'https://generativelanguage.googleapis.com/v1beta',
    stt: 'gemini-transcribe-1', llm: 'gemini-3.5-flash-lite', note: 'Miễn phí theo lượt mỗi ngày. Ở gói miễn phí, Google có thể dùng nội dung bạn gửi để cải thiện sản phẩm.' },
  deepgram: { name: 'Deepgram', does: 'Chỉ nhận dạng, không dịch', keyUrl: 'https://console.deepgram.com/', url: 'https://api.deepgram.com/v1',
    stt: 'nova-3', llm: '', note: 'Tặng tiền dùng thử khi đăng ký. Cần thêm Groq hoặc Google để dịch.' },
  mistral: { name: 'Mistral', does: 'Nhận dạng và dịch', keyUrl: 'https://console.mistral.ai/api-keys', url: 'https://api.mistral.ai/v1',
    stt: 'voxtral-mini-transcribe-3', llm: 'mistral-small-latest', note: 'Trả phí theo lượng dùng.' },
  custom: { name: 'Hãng khác', does: 'API theo chuẩn OpenAI', keyUrl: '', url: '', stt: '', llm: '', note: 'Điền địa chỉ API và tên mô hình. Để trống mô hình nào thì bỏ qua việc đó.' },
};
export const defaults = () => ({
  target: 'vi', source: '', order: Object.keys(PROVIDERS),
  p: Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, { key: '', url: v.url, stt: v.stt, llm: v.llm }])),
});
export function normalize(s = {}) {
  const d = defaults(), out = { target: s.target || d.target, source: s.source || '', order: [], p: d.p };
  for (const k in d.p) for (const f in d.p[k]) if (s.p?.[k]?.[f] != null) out.p[k][f] = s.p[k][f];
  if (s.sttKey) { // chuyển cài đặt từ bản 1.0
    const groq = !s.sttUrl || s.sttUrl.includes('groq.com');
    Object.assign(out.p[groq ? 'groq' : 'custom'], { key: s.sttKey, url: s.sttUrl || d.p.groq.url, stt: s.sttModel || d.p.groq.stt, llm: s.llmModel || d.p.groq.llm });
  }
  out.order = [...new Set([...(s.order || []), ...d.order])].filter((k) => k in d.p);
  return out;
}
export const usable = (set, task) => set.order.filter((k) => set.p[k].key && set.p[k].url && set.p[k][task]);

const base = (u) => u.trim().replace(/\/+$/, '');
const sleep = (ms, signal) => new Promise((ok, no) => {
  if (signal.aborted) return no(new Stop());
  const t = setTimeout(ok, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); no(new Stop()); }, { once: true });
});

// ---------- Gọi mạng ----------
class ApiError extends Error { constructor(msg, status, wait) { super(msg); this.status = status; this.wait = wait; } }
function waitSeconds(res, body, msg) {
  if (/PerDay/i.test(body)) return 3 * 3600; // Google: hết lượt cả ngày
  const head = parseFloat(res.headers.get('retry-after'));
  if (head > 0) return head;
  const m = /try again in (?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?/i.exec(msg);
  const t = m && (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
  return t || +/"retryDelay":\s*"([\d.]+)s"/.exec(body)?.[1] || 0;
}
async function call(url, init, signal) {
  for (let n = 0; ; n++) {
    let res;
    try { res = await fetch(url, { ...init, signal, credentials: 'omit' }); }
    catch { if (signal.aborted) throw new Stop(); if (n >= 3) throw new ApiError('không kết nối được', 0); await sleep(2000 * 2 ** n, signal); continue; }
    if (res.ok) return res.json();
    const body = await res.text();
    let msg = body; try { const j = JSON.parse(body); msg = (j[0] || j).error?.message || j.err_msg || j.message || body; } catch {}
    msg = String(msg).slice(0, 240);
    if (res.status >= 500 && n < 3) { await sleep(2000 * 2 ** n, signal); continue; }
    throw new ApiError(msg, res.status, res.status === 429 ? waitSeconds(res, body, msg) : 0);
  }
}
const bearer = (c) => ({ Authorization: 'Bearer ' + c.key });

// ---------- Chọn hãng ----------
// cool: hãng đang nghỉ tới lúc nào. Giữ suốt thời gian trang mở để không gọi lại hãng đã hết lượt.
const cool = new Map();
export const resetLimits = () => cool.clear();
async function pick(task, set, signal, step, label, fn) {
  const skip = new Map();
  let shortTries = 0;
  for (;;) {
    if (signal.aborted) throw new Stop();
    const all = usable(set, task);
    if (!all.length) throw new Error(task === 'stt' ? 'Chưa có hãng nào để nhận dạng. Nhập API key trong Cài đặt.' : 'Chưa có hãng nào để dịch. Thêm key Groq hoặc Google trong Cài đặt.');
    const left = all.filter((k) => !skip.has(k));
    if (!left.length) throw new Error([...skip].map(([k, m]) => `${PROVIDERS[k].name}: ${m}`).join(' | '));
    const until = (k) => cool.get(k + task) || 0;
    const id = left.find((k) => until(k) <= Date.now());
    if (!id) {
      const t = Math.min(...left.map(until)), mins = Math.ceil((t - Date.now()) / 60000);
      if (mins > 70) throw new Error(`Các hãng đều hết lượt, cần chờ khoảng ${mins} phút. Phần đã làm vẫn được giữ. Có thể thêm key của hãng khác rồi bấm Tiếp tục.`);
      step(label, t); await sleep(Math.min(3000, t - Date.now() + 300), signal); continue; // xem lại thường xuyên, phòng khi vừa thêm key mới
    }
    step(`${label} (${PROVIDERS[id].name})`);
    try { return await fn(id, { ...set.p[id], url: base(set.p[id].url) }); }
    catch (e) {
      if (e instanceof Stop) throw e;
      console.warn(PROVIDERS[id].name, task, e.status, e.message);
      if (e.status === 429) cool.set(id + task, Date.now() + (e.wait || Math.min(600, 20 * 2 ** shortTries++)) * 1000);
      else if (e.status === 402) skip.set(id, 'hết tiền hoặc cần gói trả phí');
      else if (e.status === 401 || e.status === 403) skip.set(id, 'từ chối API key. ' + e.message);
      else skip.set(id, (e.status ? 'lỗi ' + e.status + ', ' : '') + e.message);
    }
  }
}

// ---------- Nhận dạng ----------
const CJK = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef\u0e00-\u0e7f]/;
const seconds = (v) => (v == null ? NaN : typeof v === 'number' ? v : parseFloat(v));
// Ghép từng từ thành câu phụ đề vừa đọc.
export function group(words) {
  const out = []; let cur = null;
  const push = () => { if (cur) { cur.t = cur.t.trim(); if (cur.t) out.push(cur); } cur = null; };
  for (const w of words) {
    const text = (w.w || '').trim(); if (!text || !(w.s >= 0)) continue;
    const e = w.e > w.s ? w.e : w.s + 0.2;
    if (cur && (w.s - cur.e > 0.7 || e - cur.s > 6 || cur.t.length + text.length > (CJK.test(cur.t) ? 30 : 84))) push();
    if (!cur) cur = { s: w.s, e, t: text };
    else {
      const glue = (CJK.test(cur.t.at(-1)) && CJK.test(text[0])) || /^[,.!?;:%)\]…]/.test(text) ? '' : ' ';
      cur.t += glue + text; cur.e = Math.max(cur.e, e);
    }
    if (/[.!?…。！？]["'”’)]*$/.test(text) && cur.e - cur.s > 1) push();
  }
  push();
  return out;
}
const BCP = { vi: 'vi-VN', en: 'en-US', zh: 'cmn-Hans-CN', ja: 'ja-JP', ko: 'ko-KR', th: 'th-TH', fr: 'fr-FR', de: 'de-DE', es: 'es-ES', ru: 'ru-RU' };
const toBase64 = (blob) => new Promise((ok, no) => {
  const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob);
});

const STT = {
  async google(c, clip, set, signal) {
    const a = await clip('stream'); // AAC trần hoặc Ogg, là các dạng Google nhận
    const j = await call(`${c.url}/models/${c.stt}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': c.key },
      body: JSON.stringify({
        contents: [{ parts: [{ inlineData: { mimeType: a.mime, data: await toBase64(a.blob) } }] }],
        generationConfig: { audioTranscriptionConfig: { wordTimestamp: true, languageCodes: set.source ? [BCP[set.source]] : [] } },
      }),
    }, signal);
    const parts = (j.candidates || []).flatMap((x) => x.content?.parts || []);
    const words = parts.flatMap((p) => p.audioTranscription?.words || []).map((w) => ({ w: w.word ?? w.text, s: seconds(w.startOffset ?? '0s'), e: seconds(w.endOffset) }));
    if (!words.length && parts.some((p) => p.text?.trim())) throw new Error('không trả về mốc thời gian');
    return { segs: group(words), lang: '' };
  },
  async deepgram(c, clip, set, signal) {
    const a = await clip('file');
    const q = new URLSearchParams({ model: c.stt, smart_format: 'true' });
    if (set.source) q.set('language', set.source); else q.set('detect_language', 'true');
    const j = await call(`${c.url}/listen?${q}`, { method: 'POST', headers: { Authorization: 'Token ' + c.key, 'Content-Type': a.mime }, body: a.blob }, signal);
    const ch = j.results?.channels?.[0];
    const words = (ch?.alternatives?.[0]?.words || []).map((w) => ({ w: w.punctuated_word || w.word, s: w.start, e: w.end }));
    return { segs: group(words), lang: (ch?.detected_language || set.source || '').split('-')[0] };
  },
  async openai(c, clip, set, signal, id) { // Groq, Mistral và API theo chuẩn OpenAI
    const a = await clip('file'), fd = new FormData();
    fd.append('file', new File([a.blob], 'audio.' + a.ext, { type: a.mime }));
    fd.append('model', c.stt);
    if (id === 'mistral') fd.append('timestamp_granularities', 'segment');
    else {
      fd.append('response_format', 'verbose_json'); fd.append('temperature', '0');
      if (set.source) fd.append('language', set.source);
    }
    const j = await call(c.url + '/audio/transcriptions', { method: 'POST', headers: bearer(c), body: fd }, signal);
    if (!j.segments?.length && j.text?.trim()) throw new Error('mô hình không trả về mốc thời gian');
    let last = '', rep = 0;
    const segs = (j.segments || []).filter((s) => {
      const t = s.text.trim();
      if (!t || (s.no_speech_prob > 0.6 && s.avg_logprob < -0.8)) return false;
      rep = t === last ? rep + 1 : 0; last = t;
      return rep < 3; // Whisper hay lặp một câu khi gặp nhạc nền
    }).map((s) => ({ s: s.start, e: s.end, t: s.text.trim() }));
    return { segs, lang: (j.language || '').toLowerCase() };
  },
};
export const transcribe = (clip, set, signal, step) =>
  pick('stt', set, signal, step, 'Đang nhận dạng giọng nói', (id, c) => (STT[id] || STT.openai)(c, clip, set, signal, id));

// ---------- Hỏi mô hình ngôn ngữ ----------
export const chat = (messages, set, signal, step) => pick('llm', set, signal, step, 'Đang dịch', async (id, c) => {
  const body = { model: c.llm, temperature: 0.3, messages, response_format: { type: 'json_object' } };
  if (/gpt-oss/.test(c.llm)) body.reasoning_effort = 'low';
  const url = c.url + (id === 'google' ? '/openai' : '') + '/chat/completions';
  const post = () => call(url, { method: 'POST', headers: { ...bearer(c), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, signal);
  let j;
  try { j = await post(); } catch (e) {
    if (e.status !== 400) throw e;
    delete body.response_format; delete body.temperature; j = await post(); // vài mô hình không nhận các tùy chọn này
  }
  return j.choices?.[0]?.message?.content || '';
});

// ---------- Kiểm tra key ----------
export async function check(id, c) {
  const signal = new AbortController().signal, url = base(c.url);
  let list;
  if (id === 'deepgram') { await call(url + '/projects', { headers: { Authorization: 'Token ' + c.key } }, signal); return 'Key dùng được.'; }
  if (id === 'google') list = ((await call(url + '/models?pageSize=1000', { headers: { 'x-goog-api-key': c.key } }, signal)).models || []).map((m) => m.name);
  else list = ((await call(url + '/models', { headers: bearer(c) }, signal)).data || []).map((m) => m.id);
  list = list.map((m) => m.replace(/^models\//, ''));
  const bad = [c.stt, c.llm].filter((m) => m && !list.includes(m));
  return bad.length ? `Key dùng được, nhưng danh sách của hãng không có ${bad.join(', ')}. Nếu bị lỗi, hãy đổi mô hình.` : 'Key và mô hình đều dùng được.';
}
