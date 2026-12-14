/* IA en la nube para clonar tu voz.
   - Replicate (RVC): entrena un modelo con tu voz cantada y convierte la voz de Suno a tu timbre.
     Modelos: replicate/train-rvc-model (entrenamiento) y zsxkib/realistic-voice-cloning (conversión).
   - ElevenLabs (alternativa): clonación instantánea + Voice Changer (speech-to-speech).
   Las claves se guardan solo en este dispositivo (localStorage) y se envían únicamente al proveedor elegido.
   En la APK las peticiones salen por HTTP nativo (CapacitorHttp), así no hay bloqueos CORS. */

const LS = 'estudio-cover-ia';
export const settings = {
  load() { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch (e) { return {}; } },
  save(patch) { const s = { ...this.load(), ...patch }; localStorage.setItem(LS, JSON.stringify(s)); return s; },
};
export const DEFAULT_MODELS = { train: 'replicate/train-rvc-model', convert: 'zsxkib/realistic-voice-cloning' };

// ---------- utilidades de archivo ----------
export function wav16(chs, sr) {
  const n = chs[0].length, c = chs.length, dv = new DataView(new ArrayBuffer(44 + n * c * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * c * 2, true); w(8, 'WAVE'); w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, c, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * c * 2, true); dv.setUint16(32, c * 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * c * 2, true);
  let o = 44; for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) { const s = Math.max(-1, Math.min(1, chs[k][i])); dv.setInt16(o, s < 0 ? s * 32768 : s * 32767, true); o += 2; }
  return new Blob([dv], { type: 'audio/wav' });
}
// ZIP sin compresión (suficiente para audio)
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (u8) => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
export async function zipStore(files) {
  const parts = [], central = []; let off = 0;
  for (const f of files) {
    const data = new Uint8Array(await f.blob.arrayBuffer()), name = new TextEncoder().encode(f.name), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    parts.push(h, name, data);
    const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(c, name); off += 30 + name.length + data.length;
  }
  const cs = central.reduce((a, p) => a + (p.byteLength ?? p.length), 0);
  const e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, e], { type: 'application/zip' });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
function netError(e, provider) {
  const m = String(e && e.message || e);
  if (!isNative() && /Failed to fetch|NetworkError|Load failed|CORS/i.test(m)) return new Error(`El navegador bloqueó la conexión con ${provider}. Usa la APK de Android (allí funciona) o revisa tu conexión.`);
  return e instanceof Error ? e : new Error(m);
}

// ================= REPLICATE =================
export class Replicate {
  constructor(token) { this.token = (token || '').trim(); this.base = 'https://api.replicate.com/v1'; }
  async api(path, opts = {}) {
    let r;
    try { r = await fetch(this.base + path, { ...opts, headers: { Authorization: 'Bearer ' + this.token, ...(opts.json ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) }, body: opts.json ? JSON.stringify(opts.json) : opts.body }); }
    catch (e) { throw netError(e, 'Replicate'); }
    const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch (e) { }
    if (r.status === 401) throw new Error('Replicate rechazó la clave (token). Revísala en Ajustes de IA.');
    if (r.status === 402) throw new Error('Tu cuenta de Replicate no tiene saldo. Agrega un método de pago en replicate.com/account/billing.');
    if (!r.ok) throw new Error('Replicate: ' + ((j && (j.detail || j.title)) || txt.slice(0, 200) || r.status));
    return j;
  }
  async check() { const a = await this.api('/account'); return a.username || a.name || 'ok'; }
  async upload(blob, filename) {
    const fd = new FormData(); fd.append('content', blob, filename);
    const j = await this.api('/files', { method: 'POST', body: fd });
    return j.urls && j.urls.get;
  }
  async model(name) { const j = await this.api('/models/' + name); if (!j.latest_version) throw new Error('El modelo ' + name + ' no está disponible.'); return { version: j.latest_version.id, props: j.latest_version.openapi_schema?.components?.schemas?.Input?.properties || {} }; }
  // ejecuta y espera; onp(fracción, mensaje)
  async run(name, input, onp, est = 120) {
    const m = await this.model(name);
    // enviar solo campos que el modelo acepta
    const clean = {}; for (const [k, v] of Object.entries(input)) if (v != null && (!Object.keys(m.props).length || k in m.props)) clean[k] = v;
    let p = await this.api('/predictions', { method: 'POST', json: { version: m.version, input: clean } });
    const t0 = Date.now();
    while (!['succeeded', 'failed', 'canceled'].includes(p.status)) {
      await sleep(3000);
      p = await this.api('/predictions/' + p.id);
      const pct = [...String(p.logs || '').matchAll(/(\d{1,3})%\|/g)].pop();
      const el = (Date.now() - t0) / 1000;
      onp && onp(pct ? Math.min(0.97, +pct[1] / 100) : Math.min(0.95, el / est), p.status === 'starting' ? 'Encendiendo el servidor de IA… (' + Math.round(el) + ' s)' : 'La IA está trabajando… (' + Math.round(el) + ' s)');
    }
    if (p.status !== 'succeeded') throw new Error('La IA no pudo terminar: ' + (p.error || p.status));
    return p.output;
  }
  // entrenar un modelo RVC con tu voz
  async train(zipUrl, name, epochs, onp) {
    const m = await this.model(DEFAULT_MODELS.train);
    const P = m.props, input = {};
    const zipKey = Object.keys(P).find(k => /zip|dataset/i.test(k)) || 'dataset_zip';
    input[zipKey] = zipUrl;
    const pick = (key, wanted) => { if (!P[key]) return; const en = P[key].enum || (P[key].allOf && P[key].allOf[0] && P[key].allOf[0].enum); if (!en || en.includes(wanted)) input[key] = wanted; };
    pick('version', 'v2'); pick('f0method', 'rmvpe_gpu'); pick('sample_rate', '48k'); pick('epoch', epochs); pick('batch_size', 7);
    const out = await this.run(DEFAULT_MODELS.train, input, onp, 60 * Math.max(6, epochs * 0.6));
    const url = typeof out === 'string' ? out : (Array.isArray(out) ? out[out.length - 1] : (out && (out.model || out.weights || Object.values(out)[0])));
    if (!url) throw new Error('El entrenamiento terminó pero no devolvió el modelo.');
    return url;
  }
  // convertir una voz (o canción) a tu voz
  async convert(audioUrl, modelUrl, o, onp) {
    const out = await this.run(DEFAULT_MODELS.convert, {
      song_input: audioUrl, rvc_model: 'CUSTOM', custom_rvc_model_download_url: modelUrl,
      pitch_change: o.pitchChange || 'no-change', pitch_change_all: o.semis || 0,
      index_rate: o.indexRate ?? 0.6, filter_radius: 3, rms_mix_rate: o.rmsMix ?? 0.3, protect: o.protect ?? 0.33,
      pitch_detection_algorithm: 'rmvpe', main_vocals_volume_change: 0, backup_vocals_volume_change: o.backup ?? 0,
      instrumental_volume_change: o.vocalsOnly ? -60 : 0,
      reverb_size: 0.1, reverb_wetness: o.vocalsOnly ? 0 : 0.15, reverb_dryness: 1, reverb_damping: 0.7, output_format: 'wav',
    }, onp, 150);
    return typeof out === 'string' ? out : (Array.isArray(out) ? out[0] : Object.values(out)[0]);
  }
}

// fetch propio del WebView (sin el puente nativo): ElevenLabs permite CORS y así el audio llega binario
const webFetch = (...a) => (globalThis.CapacitorWebFetch || fetch)(...a);
// si el puente nativo devolvió audio como base64, convertirlo a Blob
async function asAudioBlob(r) {
  const ct = r.headers.get('content-type') || '';
  if (/^(audio|application\/octet)/.test(ct) || !globalThis.Capacitor?.isNativePlatform?.()) return r.blob();
  const t = (await r.text()).trim();
  if (/^[A-Za-z0-9+/=\s]+$/.test(t.slice(0, 200))) { const bin = atob(t.replace(/\s/g, '')), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: 'audio/mpeg' }); }
  return new Blob([t], { type: ct });
}

// ================= ELEVENLABS =================
export class ElevenLabs {
  constructor(key) { this.key = (key || '').trim(); this.base = 'https://api.elevenlabs.io/v1'; }
  async req(path, opts = {}, binary) {
    let r;
    try { r = await webFetch(this.base + path, { ...opts, headers: { 'xi-api-key': this.key, ...(opts.headers || {}) } }); }
    catch (e) { throw netError(e, 'ElevenLabs'); }
    if (!r.ok) { const t = await r.text(); let msg = t; try { const j = JSON.parse(t); msg = (j.detail && (j.detail.message || j.detail)) || t; } catch (e) { } if (r.status === 401) msg = 'ElevenLabs rechazó la clave. Revísala en Ajustes de IA.'; throw new Error('ElevenLabs: ' + String(msg).slice(0, 220)); }
    return binary ? asAudioBlob(r) : r.json();
  }
  async check() { const u = await this.req('/user'); return (u.subscription && u.subscription.tier) || 'ok'; }
  async clone(name, blobs) {
    const fd = new FormData(); fd.append('name', name); fd.append('description', 'Voz creada con Estudio Cover'); fd.append('remove_background_noise', 'true');
    blobs.forEach((b, i) => fd.append('files', b, 'muestra' + (i + 1) + '.wav'));
    const j = await this.req('/voices/add', { method: 'POST', body: fd });
    return j.voice_id;
  }
  async change(voiceId, blob) {
    const fd = new FormData(); fd.append('audio', blob, 'voz.wav'); fd.append('model_id', 'eleven_multilingual_sts_v2'); fd.append('remove_background_noise', 'false');
    fd.append('voice_settings', JSON.stringify({ stability: 0.45, similarity_boost: 0.9, style: 0.2, use_speaker_boost: true }));
    return this.req('/speech-to-speech/' + voiceId + '?output_format=mp3_44100_192', { method: 'POST', body: fd }, true);
  }
}

// descargar un resultado (URL) como ArrayBuffer
export async function fetchAudio(url) {
  let r; try { r = await fetch(url); } catch (e) { throw netError(e, 'el servidor de IA'); }
  if (!r.ok) throw new Error('No se pudo descargar el resultado (' + r.status + ')');
  return r.arrayBuffer();
}
