/* Separación neuronal por instrumentos (estilo Moises): voz · batería · bajo · otros.
   Red: Spleeter 4 stems de Deezer (licencia MIT), 4 redes U-Net que corren dentro del teléfono con TensorFlow.js.
   Pesos cuantizados a 8 bits (modelos/separar/*.bin). Sin internet, sin pagar. */
export const STEMS = [
  { id: 'vocals', name: 'Voz', icon: '🎤' },
  { id: 'drums', name: 'Batería', icon: '🥁' },
  { id: 'bass', name: 'Bajo', icon: '🎸' },
  { id: 'other', name: 'Otros (guitarras, pianos, sintes…)', icon: '🎹' },
];
const SR = 44100, T = 256, F = 1024, HOP = 1024, NFFT = 4096, SEG = (T - 1) * HOP + NFFT;
let C;

// ---------- motor (el mismo TensorFlow.js que trae Magenta) ----------
let mmS = null, tfP = null;
export function loadMM() {
  if (!mmS) mmS = new Promise((res, rej) => {
    if (window.mm) return res(window.mm);
    const s = document.createElement('script'); s.src = 'js/vendor/magentamusic.js';
    s.onload = () => (window.mm ? res(window.mm) : rej(new Error('El motor neuronal no se inició')));
    s.onerror = () => { mmS = null; rej(new Error('No pude cargar el motor neuronal')); };
    document.head.append(s);
  });
  return mmS;
}
export function loadTF() {
  if (!tfP) tfP = loadMM().then(async (mm) => {
    const tf = mm.tf;
    if (tf.getBackend() !== 'webgl') { try { await tf.setBackend('webgl'); } catch (e) { } }
    if (tf.getBackend() !== 'webgl') await tf.setBackend('cpu');
    await tf.ready();
    tf.env().set('WEBGL_PACK', false); tf.env().set('WEBGL_CONV_IM2COL', false);
    return tf;
  }).catch(e => { tfP = null; throw e; });
  return tfP;
}

async function fetchBin(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('No encontré ' + url);
  return r;
}
// carga una U-Net y la deja lista en la GPU (pesos dequantizados)
async function loadNet(tf, id) {
  const base = 'modelos/separar/' + id;
  const [lay, bin] = await Promise.all([fetchBin(base + '.json').then(r => r.json()), fetchBin(base + '.bin').then(r => r.arrayBuffer())]);
  if (bin.byteLength < 9e6) throw new Error('El archivo del modelo “' + id + '” está incompleto');
  const L = {}; for (const e of lay) L[e.name] = e;
  const f32 = (n) => { const e = L[n], cnt = e.shape.reduce((a, b) => a * b, 1); return new Float32Array(bin.slice(e.offset, e.offset + cnt * 4)); };
  const qw = (n, axis) => {
    const e = L[n + '.w'], cnt = e.shape.reduce((a, b) => a * b, 1), u = new Uint8Array(bin, e.offset, cnt);
    const mn = f32(n + '.wmin'), sc = f32(n + '.wsc'), out = new Float32Array(cnt);
    const oc = e.shape[axis], inner = axis === 3 ? 1 : e.shape[3];
    for (let i = 0; i < cnt; i++) { const c = Math.floor(i / inner) % oc; out[i] = u[i] * sc[c] + mn[c]; }
    return tf.tensor(out, e.shape);
  };
  const net = { enc: [], dec: [], bn: [] };
  for (let k = 0; k < 6; k++) net.enc.push([qw('enc' + k, 3), tf.tensor(f32('enc' + k + '.b'))]);
  for (let k = 0; k < 6; k++) net.dec.push([qw('dec' + k, 2), tf.tensor(f32('dec' + k + '.b'))]);
  for (let k = 0; k < 12; k++) net.bn.push([tf.tensor(f32('bn' + k + '.s')), tf.tensor(f32('bn' + k + '.t'))]);
  net.fin = [tf.tensor(f32('fin.w'), L['fin.w'].shape), tf.tensor(f32('fin.b'))];
  net.dispose = () => { for (const g of [net.enc, net.dec, net.bn]) for (const p of g) p.forEach(t => t.dispose()); net.fin.forEach(t => t.dispose()); };
  return net;
}
// Espera a que la GPU termine lo pedido: así nunca se le manda un bloque enorme de trabajo de golpe
// (en Android eso congela la pantalla y la hace parpadear) y la interfaz se puede dibujar entre capa y capa.
let gpuLost = false;
function watchGpu(tf) {
  try {
    const cv = tf.backend()?.gpgpu?.gl?.canvas;
    if (cv && !cv.__watched) { cv.__watched = true; cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gpuLost = true; }); }
  } catch (e) { }
}
async function gpuSync(tf) {
  const be = tf.backend();
  try { if (be?.gpgpu?.createAndWaitForFence) await be.gpgpu.createAndWaitForFence(); } catch (e) { }
  await new Promise(r => setTimeout(r, 4));
  if (gpuLost) throw new Error('La GPU del teléfono se reinició');
}
// U-Net: espectro [1,T,1024,2] → máscara sigmoide [1,T,1024,2], capa por capa
async function runNet(tf, net, x) {
  const enc = []; let h = x;
  const step = async (fn) => { const y = tf.tidy(fn); await gpuSync(tf); return y; };
  try {
    for (let k = 0; k < 6; k++) {
      const [W, B] = net.enc[k], hin = h;
      const conv = await step(() => tf.add(tf.conv2d(hin, W, 2, 'same'), B)); enc.push(conv);
      const [s, t] = net.bn[k];
      const nh = await step(() => tf.elu(tf.add(tf.mul(conv, s), t)));
      if (h !== x) h.dispose(); h = nh;
    }
    h.dispose(); h = enc[5];
    for (let k = 0; k < 6; k++) {
      const [W, B] = net.dec[k], [, H, Wd] = h.shape, oc = W.shape[2], [s, t] = net.bn[6 + k], hin = h;
      const up = await step(() => tf.add(tf.mul(tf.elu(tf.add(tf.conv2dTranspose(hin, W, [1, H * 2, Wd * 2, oc], 2, 'same'), B)), s), t));
      if (k < 5) { const e = enc[4 - k]; const nh = await step(() => tf.concat([e, up], 3)); up.dispose(); e.dispose(); enc[4 - k] = null; if (h !== enc[5]) h.dispose(); h = nh; }
      else { if (h !== enc[5]) h.dispose(); h = up; }
    }
    const [W, B] = net.fin, hin = h;
    const out = await step(() => tf.sigmoid(tf.add(tf.conv2d(hin, W, 1, 'same', 'NHWC', 2), B)));
    h.dispose(); h = null;
    return out;
  } finally {
    for (const e of enc) if (e && !e.isDisposed) e.dispose();
    if (h && h !== x && !h.isDisposed) h.dispose();
  }
}

async function toRate(buf, rate) {
  if (buf.sampleRate === rate && buf.numberOfChannels === 2) return [buf.getChannelData(0), buf.getChannelData(1)];
  const n = Math.ceil(buf.duration * rate), ctx = new OfflineAudioContext(2, n, rate);
  const s = ctx.createBufferSource(); s.buffer = buf; s.channelCountMode = 'explicit'; s.connect(ctx.destination); s.start();
  const out = await ctx.startRendering();
  return [out.getChannelData(0), buf.numberOfChannels > 1 ? out.getChannelData(1) : out.getChannelData(0)];
}
function segmentOf(x, s) {
  const a = s * T * HOP - NFFT / 2, out = new Float32Array(SEG);
  const i0 = Math.max(0, a), i1 = Math.min(x.length, a + SEG);
  if (i1 > i0) out.set(x.subarray(i0, i1), i0 - a);
  return out;
}

/* Separa una canción (AudioBuffer). Devuelve { sampleRate, stems: { vocals:[L,R], drums:[L,R], bass:[L,R], other:[L,R] }, backend } */
export async function separate(buf, onp = () => { }) {
  if (!C) throw new Error('Separador no iniciado');
  onp(0.01, 'Encendiendo la red neuronal de separación…');
  const tf = await loadTF(); let backend = tf.getBackend(); gpuLost = false; watchGpu(tf);
  const [L, R] = await toRate(buf, SR);
  const len = L.length, nFrames = Math.ceil((len + NFFT / 2) / HOP), nSeg = Math.ceil(nFrames / T);
  const masks = STEMS.map(() => []);
  const total = STEMS.length * nSeg; let done = 0;
  for (let i = 0; i < STEMS.length; i++) {
    onp(0.02 + 0.85 * done / total, 'Cargando la red de ' + STEMS[i].name.split(' ')[0].toLowerCase() + '…');
    let net = await loadNet(tf, STEMS[i].id);
    try {
      for (let s = 0; s < nSeg; s++) {
        const spec = await C.work('sepSpec', { L: segmentOf(L, s), R: segmentOf(R, s), T });
        let x = tf.tensor4d(spec, [1, T, F, 2]);
        let m = await runNet(tf, net, x);
        let d = await m.data(); m.dispose();
        let bad = false; for (let k = 0; k < d.length; k += 97) if (!(d[k] >= 0 && d[k] <= 1)) { bad = true; break; }
        if (bad && backend === 'webgl') {
          // la GPU de este teléfono no tiene precisión suficiente: sigo en el procesador
          x.dispose(); net.dispose(); net = null;
          await tf.setBackend('cpu'); backend = 'cpu';
          onp(0.02 + 0.85 * done / total, 'Tu GPU no soporta esta red; sigo con el procesador (más lento)…');
          net = await loadNet(tf, STEMS[i].id);
          x = tf.tensor4d(spec, [1, T, F, 2]); m = await runNet(tf, net, x); d = await m.data(); m.dispose();
        }
        x.dispose();
        const q = new Uint8Array(d.length);
        for (let k = 0; k < d.length; k++) { const v = d[k]; q[k] = v > 0 ? Math.min(255, Math.round(Math.sqrt(v) * 255)) : 0; }
        masks[i].push(q);
        done++;
        onp(0.02 + 0.85 * done / total, 'Red neuronal separando ' + STEMS[i].name.split(' ')[0].toLowerCase() + '… ' + Math.round(100 * (s + 1) / nSeg) + '%');
        await new Promise(r => setTimeout(r, 0));
      }
    } finally { net?.dispose(); }
  }
  // reconstrucción de cada instrumento
  const stems = {}; for (const st of STEMS) stems[st.id] = [new Float32Array(len), new Float32Array(len)];
  for (let s = 0; s < nSeg; s++) {
    onp(0.87 + 0.12 * s / nSeg, 'Reconstruyendo los instrumentos… ' + Math.round(100 * s / nSeg) + '%');
    const sm = STEMS.map((_, i) => masks[i][s]);
    const out = await C.work('sepApply', { L: segmentOf(L, s), R: segmentOf(R, s), masks: sm, nValid: Math.min(T, nFrames - s * T), T }, null, sm.map(m => m.buffer));
    const a = s * T * HOP - NFFT / 2;
    STEMS.forEach((st, i) => {
      for (let c = 0; c < 2; c++) {
        const src = out[i][c], dst = stems[st.id][c];
        const j0 = Math.max(0, -a), j1 = Math.min(SEG, len - a);
        for (let j = j0; j < j1; j++) dst[a + j] += src[j];
      }
    });
    STEMS.forEach((_, i) => { masks[i][s] = null; });
  }
  onp(1, 'Listo');
  return { sampleRate: SR, stems, backend };
}

// separa y devuelve todo a la frecuencia de la canción original (para restar/mezclar con ella)
export async function separateLike(buf, onp) {
  const r = await separate(buf, onp);
  if (buf.sampleRate === SR) return r;
  const n = buf.length, out = {};
  for (const id in r.stems) {
    const b = new AudioBuffer({ numberOfChannels: 2, length: r.stems[id][0].length, sampleRate: SR });
    b.copyToChannel(r.stems[id][0], 0); b.copyToChannel(r.stems[id][1], 1);
    const ctx = new OfflineAudioContext(2, n, buf.sampleRate), s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start();
    const o = await ctx.startRendering(); out[id] = [o.getChannelData(0), o.getChannelData(1)];
  }
  return { sampleRate: buf.sampleRate, stems: out, backend: r.backend };
}

/* Voz + pista sin voz para “Mi voz” y “Neural”: usa la red neuronal y, si falla, la separación clásica. */
export async function vocalsAndInst(buf, onp) {
  const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L, n = buf.length;
  try {
    if (localStorage.getItem('sepNeural') === '0') throw new Error('elegiste la separación rápida');
    const r = await separateLike(buf, onp), v = r.stems.vocals;
    const voc = new Float32Array(n), iL = new Float32Array(n), iR = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      voc[i] = 0.5 * (v[0][i] + v[1][i]);
      iL[i] = r.stems.drums[0][i] + r.stems.bass[0][i] + r.stems.other[0][i];
      iR[i] = r.stems.drums[1][i] + r.stems.bass[1][i] + r.stems.other[1][i];
    }
    return { voc, iL, iR, neural: true };
  } catch (e) {
    console.warn('separación neuronal falló, uso la clásica', e);
    const voc = await C.work('isolate', { L: L.slice(), R: R.slice(), sampleRate: buf.sampleRate, opts: { low: 100, high: 11000 } }, p => onp(p, 'Separando la voz (modo clásico)… ' + Math.round(p * 100) + '%'));
    const iL = new Float32Array(n), iR = new Float32Array(n);
    for (let i = 0; i < n; i++) { iL[i] = L[i] - voc[i]; iR[i] = R[i] - voc[i]; }
    return { voc, iL, iR, neural: false, error: e.message };
  }
}

// ---------- pantalla “Separar” ----------
const sp = { buf: null, name: '', res: null, ctx: null, nodes: null, t0: 0, off: 0, playing: false, raf: 0 };
function stemBuffer(id) {
  const [l, r] = sp.res.stems[id], b = new AudioBuffer({ numberOfChannels: 2, length: l.length, sampleRate: sp.res.sampleRate });
  b.copyToChannel(l, 0); b.copyToChannel(r, 1); return b;
}
function mixState() {
  const anySolo = STEMS.some(s => sp.st[s.id].solo);
  return STEMS.map(s => { const st = sp.st[s.id]; return (st.mute || (anySolo && !st.solo)) ? 0 : st.vol; });
}
function applyGains() { if (!sp.nodes) return; const g = mixState(); sp.nodes.forEach((n, i) => n.g.gain.setTargetAtTime(g[i], sp.ctx.currentTime, 0.02)); }
function stop() {
  if (sp.nodes) { for (const n of sp.nodes) { try { n.s.stop(); } catch (e) { } } sp.nodes = null; }
  if (sp.playing) sp.off += sp.ctx.currentTime - sp.t0;
  sp.playing = false; cancelAnimationFrame(sp.raf);
  const b = C.$('#sp-play'); if (b) b.textContent = '▶ Reproducir';
}
function play() {
  C.player?.stop?.();
  const ctx = sp.ctx = C.audio();
  if (sp.off >= sp.bufs[0].duration - 0.05) sp.off = 0;
  const g = mixState();
  sp.nodes = sp.bufs.map((b, i) => { const s = ctx.createBufferSource(); s.buffer = b; const gn = ctx.createGain(); gn.gain.value = g[i]; s.connect(gn); gn.connect(ctx.destination); s.start(0, sp.off); return { s, g: gn }; });
  sp.nodes[0].s.onended = () => { if (sp.playing && ctx.currentTime - sp.t0 + sp.off >= sp.bufs[0].duration - 0.1) { stop(); sp.off = 0; tick(); } };
  sp.t0 = ctx.currentTime; sp.playing = true; C.$('#sp-play').textContent = '⏸ Pausa';
  const loop = () => { tick(); if (sp.playing) sp.raf = requestAnimationFrame(loop); }; loop();
}
function tick() {
  const pos = sp.playing ? sp.off + sp.ctx.currentTime - sp.t0 : sp.off, d = sp.bufs[0].duration;
  const r = C.$('#sp-seek'); if (r && !r.dragging) r.value = Math.min(1000, Math.round(1000 * pos / d));
  const t = C.$('#sp-time'); if (t) t.textContent = C.fmt(pos) + ' / ' + C.fmt(d);
}
async function renderMix() {
  const g = mixState(), d = sp.bufs[0], ctx = new OfflineAudioContext(2, d.length, d.sampleRate);
  sp.bufs.forEach((b, i) => { if (!g[i]) return; const s = ctx.createBufferSource(); s.buffer = b; const gn = ctx.createGain(); gn.gain.value = g[i]; s.connect(gn); gn.connect(ctx.destination); s.start(); });
  return ctx.startRendering();
}
async function exportBuf(b, name, fmtType, btn) {
  const t = btn.textContent; btn.disabled = true;
  try {
    if (fmtType === 'wav') await C.saveBlob(C.wavBlob(b), C.safeName(name) + '.wav');
    else await C.saveBlob(await C.mp3Blob(b, p => btn.textContent = Math.round(p * 100) + '%'), C.safeName(name) + '.mp3');
  } catch (e) { C.toast('No pude exportar: ' + e.message); }
  btn.textContent = t; btn.disabled = false;
}

async function runSeparation(file) {
  const { $, h } = C, box = $('#sp-out');
  stop(); sp.off = 0; sp.res = null;
  box.innerHTML = '';
  const prog = h('div', { class: 'prog' }, h('div', { class: 'pbar' }, h('i')), h('span', {}, 'Abriendo “' + file.name + '”…')); box.append(prog);
  const onp = (p, m) => { $('i', prog).style.width = Math.round(p * 100) + '%'; $('span', prog).textContent = m; };
  try {
    const buf = await C.audio().decodeAudioData(await file.arrayBuffer());
    if (buf.duration > 600) throw new Error('La canción dura más de 10 minutos; recórtala primero.');
    sp.buf = buf; sp.name = file.name.replace(/\.[^.]+$/, '');
    const t0 = performance.now();
    sp.res = await separate(buf, onp);
    sp.bufs = STEMS.map(s => stemBuffer(s.id));
    sp.st = {}; for (const s of STEMS) sp.st[s.id] = { vol: 1, mute: false, solo: false };
    const secs = Math.round((performance.now() - t0) / 1000);
    box.innerHTML = '';
    const rows = STEMS.map((s, i) => {
      const row = h('div', { class: 'stem' },
        h('div', { class: 'stem-h' }, h('strong', {}, s.icon + ' ' + s.name),
          h('button', { type: 'button', class: 'mini tg', title: 'Silenciar', onclick: (e) => { sp.st[s.id].mute = !sp.st[s.id].mute; e.currentTarget.classList.toggle('on', sp.st[s.id].mute); applyGains(); } }, 'M'),
          h('button', { type: 'button', class: 'mini tg', title: 'Solo', onclick: (e) => { sp.st[s.id].solo = !sp.st[s.id].solo; e.currentTarget.classList.toggle('on', sp.st[s.id].solo); applyGains(); } }, 'S')),
        h('input', { type: 'range', min: 0, max: 150, value: 100, 'aria-label': 'Volumen ' + s.name, oninput: (e) => { sp.st[s.id].vol = e.target.value / 100; applyGains(); } }),
        h('div', { class: 'row wrap' },
          h('button', { type: 'button', class: 'mini', onclick: (e) => exportBuf(sp.bufs[i], sp.name + ' - ' + s.name.split(' ')[0], 'mp3', e.currentTarget) }, '⬇ MP3'),
          h('button', { type: 'button', class: 'mini', onclick: (e) => exportBuf(sp.bufs[i], sp.name + ' - ' + s.name.split(' ')[0], 'wav', e.currentTarget) }, '⬇ WAV')));
      return row;
    });
    const seek = h('input', { type: 'range', id: 'sp-seek', min: 0, max: 1000, value: 0, 'aria-label': 'Posición' });
    seek.onpointerdown = () => seek.dragging = true;
    seek.onchange = () => { seek.dragging = false; const was = sp.playing; stop(); sp.off = seek.value / 1000 * sp.bufs[0].duration; if (was) play(); else tick(); };
    box.append(
      h('h3', {}, sp.name),
      h('p', { class: 'note' }, '4 instrumentos separados por la red neuronal en ' + secs + ' s (motor: ' + (sp.res.backend === 'webgl' ? 'GPU' : 'CPU') + '). Sube o baja cada uno, usa M (silenciar) y S (solo).'),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'gold', id: 'sp-play', onclick: () => sp.playing ? stop() : play() }, '▶ Reproducir'), h('span', { id: 'sp-time', class: 'note' }, '')),
      seek, ...rows,
      h('div', { class: 'row wrap' },
        h('button', { type: 'button', class: 'mini', onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { const m = await renderMix(); await C.saveBlob(await C.mp3Blob(m), C.safeName(sp.name + ' (mezcla)') + '.mp3'); } finally { b.disabled = false; } } }, '⬇ Mi mezcla MP3'),
        h('button', { type: 'button', class: 'mini', onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { const m = await renderMix(); const blob = await C.mp3Blob(m); await C.DB.put({ id: Date.now(), name: sp.name + ' (mezcla de stems)', desc: 'Separada por instrumentos', date: new Date().toLocaleString('es'), blob }); C.toast('Guardado en “Mis temas”'); } finally { b.disabled = false; } } }, '★ Guardar mezcla'),
        h('button', { type: 'button', class: 'mini', onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { const m = await renderMix(); await C.saveBlob(C.wavBlob(m), C.safeName(sp.name + ' (mezcla)') + '.wav'); } finally { b.disabled = false; } } }, '⬇ Mi mezcla WAV')));
    tick();
  } catch (e) { console.error(e); box.innerHTML = ''; box.append(h('p', { class: 'err' }, '✖ ' + e.message)); }
}

export function initSeparar(core) {
  C = core;
  const on = localStorage.getItem('sepNeural') !== '0';
  for (const c of C.$$('.sep-neural')) {
    c.checked = on;
    c.onchange = () => { localStorage.setItem('sepNeural', c.checked ? '1' : '0'); for (const o of C.$$('.sep-neural')) o.checked = c.checked; };
  }
  C.$('#sp-file').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) runSeparation(f); };
}
export const __sp = sp;
