/* Cover neuronal: redes neuronales que corren dentro del teléfono (sin internet, sin pagar).
   - DDSP (Google Magenta): síntesis neuronal de instrumentos. Recibe la curva de tono y de volumen
     de la voz y la "toca" un violín, flauta, saxo o trompeta aprendidos por una red neuronal.
   - MusicRNN · Improv (Google Magenta): red LSTM que improvisa melodías nuevas siguiendo los acordes de la canción.
   Modelos y motor: Apache 2.0 (ver modelos/CREDITOS.md). */
import { NOTE_NAMES } from './sounds.js';

let C;
const FR = 250, SR16 = 16000, HOP = 64, LOW = -120;
export const DDSP_INST = { violin: 'Violín', flute: 'Flauta', tenor_saxophone: 'Saxo tenor', trumpet: 'Trompeta' };
const nn = { song: null, inst: null, voc: null, an: null, pitch: null, last: null, seed: 1 };

// ---------- motor ----------
let mmP = null;
function loadMagenta() {
  if (!mmP) mmP = new Promise((res, rej) => {
    if (window.mm) return res(window.mm);
    const s = document.createElement('script'); s.src = 'js/vendor/magentamusic.js';
    s.onload = () => (window.mm ? res(window.mm) : rej(new Error('El motor neuronal no se inició')));
    s.onerror = () => { mmP = null; rej(new Error('No pude cargar el motor neuronal')); };
    document.head.append(s);
  }).then(async (mm) => {
    const tf = mm.tf;
    try { await tf.setBackend('webgl'); } catch (e) { }
    if (tf.getBackend() !== 'webgl') { await tf.setBackend('cpu'); }
    await tf.ready();
    // operación propia del modelo DDSP (la registra Magenta al iniciar DDSP)
    tf.registerOp('Roll', (node) => { const p = tf.split(node.inputs[0], 2, 2), r = tf.concat([p[1], p[0]], 2); p.forEach(t => t.dispose()); return r; });
    tf.env().set('WEBGL_PACK', false); tf.env().set('WEBGL_CONV_IM2COL', false);
    return mm;
  });
  return mmP;
}
const ddspCache = {};
function ddspModel(name) {
  if (!ddspCache[name]) ddspCache[name] = loadMagenta().then(async (mm) => {
    const base = 'modelos/ddsp/' + name + '/';
    const [m, s] = await Promise.all([mm.tf.loadGraphModel(base + 'model.json'), fetch(base + 'settings.json').then(r => r.json())]);
    return { m, s, tf: mm.tf };
  }).catch(e => { delete ddspCache[name]; throw e; });
  return ddspCache[name];
}
let rnnP = null;
function improvModel() {
  if (!rnnP) rnnP = loadMagenta().then(async (mm) => { const r = new mm.MusicRNN('modelos/improv'); await r.initialize(); return r; }).catch(e => { rnnP = null; throw e; });
  return rnnP;
}

// ---------- rasgos para DDSP ----------
function resampleLinear(x, from, to) {
  if (from === to) return x;
  const r = from / to, n = Math.floor(x.length / r), o = new Float32Array(n), k = Math.max(1, Math.round(r));
  let src = x;
  if (k > 1) { src = new Float32Array(x.length); let a = 0; for (let i = 0; i < x.length; i++) { a += x[i]; if (i >= k) a -= x[i - k]; src[i] = a / k; } }
  for (let i = 0; i < n; i++) { const p = i * r, j = p | 0, f = p - j; o[i] = src[j] + ((src[j + 1] || 0) - src[j]) * f; }
  return o;
}
// volumen en dB cada 4 ms (como computePower de Magenta)
function loudnessDb(x16) {
  const n = Math.ceil(x16.length / HOP), cs = new Float64Array(x16.length + 1), out = new Float32Array(n);
  for (let i = 0; i < x16.length; i++) cs[i + 1] = cs[i] + x16[i] * x16[i];
  for (let f = 0; f < n; f++) {
    const c = f * HOP, a = Math.max(0, c - 512), b = Math.min(x16.length, c + 512);
    const rms = Math.sqrt((cs[b] - cs[a]) / 1024);
    out[f] = Math.max(LOW, 20 * Math.log10(Math.max(1e-20, rms)) - 20.7);
  }
  return out;
}
// tono (de pitchTrack) llevado a 250 cuadros/s; en silencios se mantiene la última nota (como SPICE en Magenta)
function f0Frames(pt, n) {
  const f0 = new Float32Array(n), conf = new Float32Array(n);
  let last = 0; for (let i = 0; i < pt.hz.length; i++) if (pt.hz[i] > 0) { last = pt.hz[i]; break; }
  for (let f = 0; f < n; f++) {
    const j = Math.round(f / FR / pt.hopSec), h = pt.hz[j] || 0;
    if (h > 0) { last = h; conf[f] = 0.95; } else conf[f] = 0.1;
    f0[f] = last || 220;
  }
  return { f0, conf };
}
// normalización de Magenta (normalizeAudioFeatures) en JS puro
function normalize(f0, ld, conf, s) {
  const n = ld.length;
  let mx = -Infinity; for (let i = 0; i < n; i++) mx = Math.max(mx, ld[i]);
  const p = new Float32Array(n); for (let i = 0; i < n; i++) p[i] = ld[i] + (s.averageMaxLoudness - mx);
  let sm = 0, cnt = 0; for (let i = 0; i < n; i++) if (p[i] > s.loudnessThreshold) { sm += p[i]; cnt++; }
  if (!cnt) { for (let i = 0; i < n; i++) sm += p[i]; cnt = n; }
  const m = sm / cnt, e = s.meanLoudness - m;
  const q = new Float32Array(n); let mn = Infinity;
  for (let i = 0; i < n; i++) { q[i] = Math.max(LOW, Math.min(s.averageMaxLoudness, p[i] + e)); mn = Math.min(mn, q[i]); }
  const o = (m - mn) || 1;
  const ldN = new Float32Array(n);
  for (let i = 0; i < n; i++) ldN[i] = (q[i] - mn) / o * (s.meanLoudness - LOW) + LOW;
  // confianza suavizada: donde no hay tono claro baja 25 dB
  const cc = new Float64Array(n + 1); for (let i = 0; i < n; i++) cc[i + 1] = cc[i] + conf[i];
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - 50), b = Math.min(n, i + 50), w = (cc[b] - cc[a]) / (b - a); if (w <= 0.7) ldN[i] = Math.max(LOW, ldN[i] - 25); }
  // llevar la melodía al registro del instrumento (por octavas)
  let ms = 0, mc = 0; for (let i = 0; i < n; i++) if (conf[i] > 0.7 && f0[i] > 0) { ms += 69 + 12 * Math.log2(f0[i] / 440); mc++; }
  const oct = mc ? Math.round((s.meanPitch - ms / mc) / 12) : 0, k = Math.pow(2, oct), top = 440 * Math.pow(2, (110 - 69) / 12);
  const f0N = new Float32Array(n); for (let i = 0; i < n; i++) f0N[i] = Math.min(top, f0[i] * k);
  return { f0: f0N, ld: ldN, oct };
}
// síntesis neuronal por tramos de 5 s con 1 s de fundido (como Magenta)
async function ddspSynth(name, f0, ld, onp) {
  const { m, s, tf } = await ddspModel(name);
  const N = s.modelMaxFrameLength || 1250, XF = FR, total = ld.length, parts = [];
  for (let F = 0; F < total; F += N - XF) {
    const a = new Float32Array(N), b = new Float32Array(N);
    for (let i = 0; i < N; i++) { const j = F + i; if (j < total) { a[i] = f0[j]; b[i] = ld[j]; } else { a[i] = -1; b[i] = LOW; } }
    let mx = LOW; for (let i = 0; i < N; i++) if (b[i] > mx) mx = b[i];
    if (mx < LOW + 25) parts.push(new Float32Array(N * HOP)); // tramo en silencio: no hace falta la red
    else { const out = tf.tidy(() => m.predict({ f0_hz: tf.tensor1d(a, 'float32'), loudness_db: tf.tensor1d(b, 'float32') })); parts.push(await out.data()); out.dispose(); }
    onp && onp(Math.min(1, (F + N) / total));
    await new Promise(r => setTimeout(r, 0));
    if (F + N >= total) break;
  }
  const T = XF * HOP, len = total * HOP, y = new Float32Array(len + T);
  let pos = 0;
  parts.forEach((p, k) => {
    for (let i = 0; i < p.length && pos + i < y.length; i++) {
      if (k > 0 && i < T) { const w = i / T; y[pos + i] = y[pos + i] * (1 - w) + p[i] * w; } else y[pos + i] = p[i];
    }
    pos += p.length - T;
  });
  const g = s.postGain || 1, out = y.subarray(0, len); for (let i = 0; i < len; i++) out[i] *= g;
  return out;
}
// notas → curvas de tono y volumen (para que el instrumento neural toque lo que improvisa la red)
function notesToCurves(notes, n) {
  const f0 = new Float32Array(n), ld = new Float32Array(n).fill(LOW), conf = new Float32Array(n).fill(0.1);
  let last = notes.length ? 440 * Math.pow(2, (notes[0].pitch - 69) / 12) : 220;
  const sorted = [...notes].sort((a, b) => a.t0 - b.t0);
  let k = 0;
  for (let f = 0; f < n; f++) {
    const t = f / FR;
    while (k < sorted.length && sorted[k].t1 <= t) k++;
    const nt = sorted[k];
    if (nt && t >= nt.t0 && t < nt.t1) {
      const hz = 440 * Math.pow(2, (nt.pitch - 69) / 12), u = t - nt.t0, left = nt.t1 - t;
      const vib = u > 0.22 ? 1 + 0.005 * Math.sin(2 * Math.PI * 5.4 * u) : 1;
      f0[f] = hz * vib; last = hz; conf[f] = 0.95;
      const att = Math.min(1, u / 0.035), rel = Math.min(1, left / 0.06);
      ld[f] = -22 + nt.vel * 8 - u * 4 + 20 * Math.log10(Math.max(0.01, att * rel));
    } else f0[f] = last;
  }
  return { f0, ld, conf };
}

// ---------- canción ----------
async function loadSong(file) {
  const { $, h } = C, box = $('#nn-song');
  box.hidden = false; box.innerHTML = '';
  const st = h('p', { class: 'note' }, 'Abriendo “' + file.name + '”…'); box.append(st);
  try {
    const ctx = C.audio(), buf = await ctx.decodeAudioData(await file.arrayBuffer());
    nn.song = buf; nn.name = file.name.replace(/\.[^.]+$/, ''); nn.last = null;
    const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
    const voc = await C.work('isolate', { L: L.slice(), R: R.slice(), sampleRate: buf.sampleRate, opts: { low: 100, high: 11000 } }, p => st.textContent = 'Separando la voz de la música… ' + Math.round(p * 100) + '%');
    const inst = new AudioBuffer({ numberOfChannels: 2, length: buf.length, sampleRate: buf.sampleRate });
    const iL = new Float32Array(buf.length), iR = new Float32Array(buf.length);
    for (let i = 0; i < buf.length; i++) { iL[i] = L[i] - voc[i]; iR[i] = R[i] - voc[i]; }
    inst.copyToChannel(iL, 0); inst.copyToChannel(iR, 1);
    nn.inst = inst; nn.voc = voc;
    st.textContent = 'Midiendo tempo, tonalidad y acordes…';
    const chs = [L.slice(), R.slice()];
    nn.an = await C.work('analyze', { channels: chs, sampleRate: buf.sampleRate }, null, chs.map(c => c.buffer));
    st.textContent = 'Leyendo la melodía de la voz…';
    nn.pitch = await C.work('pitch', { x: voc.slice(), sampleRate: buf.sampleRate });
    const k = nn.an.key, chordsTxt = [...new Set(nn.an.chords.flat().map(c => NOTE_NAMES[c.root] + (c.q === 'min' ? 'm' : '')))].slice(0, 8).join(' · ');
    box.innerHTML = '';
    box.append(h('div', { class: 'songhead' }, h('div', {}, h('strong', {}, nn.name), h('small', {}, C.fmt(buf.duration) + ' · ' + nn.an.bpm + ' BPM · ' + NOTE_NAMES[k.root] + (k.mode === 'min' ? ' menor' : ' mayor')))),
      h('p', { class: 'note' }, 'Acordes: ' + chordsTxt),
      C.playerEl(buf, 'nn-orig'));
    $('#nn-step2').classList.remove('off');
  } catch (e) { console.error(e); box.innerHTML = ''; box.append(h('p', { class: 'err' }, 'No pude abrir ese archivo: ' + e.message)); }
}

// ---------- generar ----------
async function generate(again) {
  const { $, h } = C;
  if (!nn.inst) { C.toast('Primero elige la canción'); return; }
  const card = $('#nn-out'); card.innerHTML = '';
  const prog = h('div', { class: 'prog' }, h('div', { class: 'pbar' }, h('i')), h('span', {}, 'Encendiendo las redes neuronales…')); card.append(prog);
  const onp = (p, m) => { $('i', prog).style.width = Math.round(p * 100) + '%'; $('span', prog).textContent = m; };
  const btn = $('#nn-go'); btn.disabled = true;
  try {
    const useLead = $('#nn-lead-on').checked, useImp = $('#nn-imp-on').checked;
    if (!useLead && !useImp) throw new Error('Elige al menos una red neuronal (melodía o improvisación).');
    const leadI = $('#nn-lead').value, impI = $('#nn-imp').value, temp = +$('#nn-temp').value, where = $('#nn-imp-where').value, vocKeep = +$('#nn-voc').value;
    const sr = nn.song.sampleRate, dur = nn.song.duration, nF = Math.ceil(dur * FR);
    onp(0.02, 'Cargando el motor neuronal…');
    const mm = await loadMagenta();
    const be = mm.tf.getBackend();
    // voz → 16 kHz → volumen
    const v16 = resampleLinear(nn.voc, sr, SR16), ldV = loudnessDb(v16).subarray(0, nF);
    let lead = null, imp = null, impNotes = 0, impFallback = false;
    if (useLead) {
      onp(0.05, 'Red neuronal DDSP: ' + DDSP_INST[leadI] + ' aprendiendo la melodía de la voz…');
      const { f0, conf } = f0Frames(nn.pitch, nF), { s } = await ddspModel(leadI);
      const nrm = normalize(f0, ldV, conf, s);
      lead = await ddspSynth(leadI, nrm.f0, nrm.ld, p => onp(0.08 + p * (useImp ? 0.42 : 0.72), DDSP_INST[leadI] + ' neural tocando la melodía… ' + Math.round(p * 100) + '%'));
    }
    if (useImp) {
      const base = useLead ? 0.52 : 0.08;
      onp(base, 'Red neuronal MusicRNN improvisando sobre los acordes…');
      const rnn = await improvModel();
      const names = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
      const an = nn.an, prog2 = an.chords.flatMap(b => b.map(c => names[c.root] + (c.q === 'min' ? 'm' : '')));
      const steps = an.nBars * 16, stepSec = an.barSec / 16;
      const k0 = 60 + an.key.root;
      const seed = { quantizationInfo: { stepsPerQuarter: 4 }, notes: [{ pitch: k0, quantizedStartStep: 0, quantizedEndStep: 1 }], totalQuantizedSteps: 1 };
      const seq = await rnn.continueSequence(seed, steps - 1, temp, prog2);
      // dónde suena: en toda la canción o solo donde no canta la voz
      const vocAt = (t) => { const f = Math.min(ldV.length - 1, Math.max(0, Math.round(t * FR))); let m = -200; for (let q = -25; q <= 25; q++) m = Math.max(m, ldV[f + q] ?? -200); return m; };
      let vmax = -200; for (let i = 0; i < ldV.length; i++) vmax = Math.max(vmax, ldV[i]);
      const pick = (onlyGaps) => {
      const notes = [];
      for (const n of seq.notes) {
        const t0 = an.offset + (n.quantizedStartStep + 1) * stepSec, t1 = an.offset + (n.quantizedEndStep + 1) * stepSec;
        if (t0 >= dur - 0.2) continue;
        const bar = Math.floor((t0 - an.offset) / an.barSec), en = an.energy[bar] ?? 0.5;
        if (en <= 0) continue;
        if (onlyGaps && vocAt(t0) > vmax - 24) continue;
        notes.push({ pitch: n.pitch, t0, t1: Math.min(dur, t1 - 0.01), vel: 0.4 + 0.6 * en });
      }
      return notes; };
      let notes = pick(where === 'gaps');
      if (where === 'gaps' && notes.length < 8) { notes = pick(false); impFallback = true; }
      impNotes = notes.length;
      if (notes.length) {
        const cv = notesToCurves(notes, nF), { s } = await ddspModel(impI);
        const nrm = normalize(cv.f0, cv.ld, cv.conf, s);
        imp = await ddspSynth(impI, nrm.f0, nrm.ld, p => onp(base + 0.04 + p * (0.78 - base), DDSP_INST[impI] + ' neural tocando la improvisación… ' + Math.round(p * 100) + '%'));
      }
    }
    onp(0.82, 'Mezclando el cover…');
    const len = nn.song.length, ctx = new OfflineAudioContext(2, len + sr * 2, sr);
    const bus = ctx.createDynamicsCompressor(); bus.threshold.value = -14; bus.ratio.value = 2.5; bus.attack.value = 0.02; bus.release.value = 0.25; bus.connect(ctx.destination);
    const rev = ctx.createConvolver(); const irN = Math.floor(sr * 2.2), ir = ctx.createBuffer(2, irN, sr);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < irN; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irN, 3); }
    rev.buffer = ir; const revG = ctx.createGain(); revG.gain.value = 0.32; rev.connect(revG); revG.connect(bus);
    const play = (buf, gain, pan, send) => { const s = ctx.createBufferSource(); s.buffer = buf; const g = ctx.createGain(); g.gain.value = gain; const p = ctx.createStereoPanner(); p.pan.value = pan; s.connect(g); g.connect(p); p.connect(bus); if (send) { const sg = ctx.createGain(); sg.gain.value = send; p.connect(sg); sg.connect(rev); } s.start(0); };
    play(nn.inst, 0.9, 0, 0);
    if (vocKeep > 0) { const vb = new AudioBuffer({ numberOfChannels: 1, length: nn.voc.length, sampleRate: sr }); vb.copyToChannel(nn.voc, 0); play(vb, vocKeep, 0, 0.15); }
    const mk = (x) => { const b = new AudioBuffer({ numberOfChannels: 1, length: x.length, sampleRate: SR16 }); b.copyToChannel(x, 0); return b; };
    const norm = (x, target) => { let s = 0, c = 0; for (let i = 0; i < x.length; i += 4) { const v = x[i]; if (Math.abs(v) > 1e-3) { s += v * v; c++; } } const r = Math.sqrt(s / Math.max(1, c)) || 1; return target / r; };
    if (lead) play(mk(lead), norm(lead, 0.16), 0, 0.5);
    if (imp) play(mk(imp), norm(imp, useLead ? 0.1 : 0.15), useLead ? 0.35 : 0, 0.6);
    const out = await ctx.startRendering();
    let end = out.length; const d0 = out.getChannelData(0); while (end > sr && Math.abs(d0[end - 1]) < 1e-4) end--;
    const chs = [0, 1].map(c => out.getChannelData(c).slice(0, Math.min(out.length, end + Math.round(sr * 0.5))));
    const m = await C.work('master', { channels: chs, sampleRate: sr, opts: { lufs: -14, ceiling: -1 } }, p => onp(0.86 + p * 0.13, 'Masterizando…'), chs.map(c => c.buffer));
    const fin = new AudioBuffer({ numberOfChannels: 2, length: m.channels[0].length, sampleRate: sr }); fin.copyToChannel(m.channels[0], 0); fin.copyToChannel(m.channels[1], 1);
    nn.last = fin;
    const title = nn.name + ' (cover neuronal)';
    const meta = [lead ? DDSP_INST[leadI] + ' neural en la melodía' : '', imp ? DDSP_INST[impI] + ' neural improvisando (' + impNotes + ' notas' + (impFallback ? '; la canción casi no tiene espacios sin voz, así que improvisó como contramelodía' : '') + ')' : '', 'motor: ' + (be === 'webgl' ? 'GPU' : 'CPU')].filter(Boolean).join(' · ');
    card.innerHTML = '';
    card.append(h('h3', {}, title), h('p', { class: 'note' }, meta), C.playerEl(fin, 'nn-out'),
      h('div', { class: 'row wrap' },
        h('button', { type: 'button', class: 'mini', onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { await C.saveBlob(await C.mp3Blob(fin, p => b.textContent = 'MP3 ' + Math.round(p * 100) + '%'), C.safeName(title) + '.mp3'); } finally { b.textContent = '⬇ MP3'; b.disabled = false; } } }, '⬇ MP3'),
        h('button', { type: 'button', class: 'mini', onclick: () => C.saveBlob(C.wavBlob(fin), C.safeName(title) + '.wav') }, '⬇ WAV'),
        h('button', { type: 'button', class: 'mini', onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { const blob = await C.mp3Blob(fin); await C.DB.put({ id: Date.now(), name: title, desc: meta, date: new Date().toLocaleString('es'), blob }); C.toast('Guardado en “Mis temas”'); } finally { b.disabled = false; } } }, '★ Guardar'),
        useImp ? h('button', { type: 'button', class: 'mini', onclick: () => generate(true) }, '🎲 Otra improvisación') : null));
  } catch (e) { console.error(e); card.innerHTML = ''; card.append(h('p', { class: 'err' }, '✖ ' + e.message)); }
  btn.disabled = false;
}

export function initNeural(core) {
  C = core;
  const { $ } = C;
  $('#nn-file').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) loadSong(f); };
  $('#nn-go').onclick = () => generate(false);
  $('#nn-temp').oninput = () => { const v = +$('#nn-temp').value; $('#nn-temp-v').textContent = v < 0.8 ? 'segura' : (v < 1.15 ? 'equilibrada' : 'atrevida'); };
  // precargar el motor cuando se abre la pestaña (no bloquea)
  document.querySelector('[data-tab=neural]')?.addEventListener('click', () => { loadMagenta().catch(() => { }); }, { once: true });
}
export const __nn = nn;
