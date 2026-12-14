/* "Mi voz": reemplaza la voz de Suno por la tuya.
   1) Pista: canción de Suno completa (se separa), stems de Suno, o pista sin voz.
   2) Tu voz: grábala cantando (con afinación automática hacia la melodía de Suno) o clónala con IA.
   3) Mezcla profesional: cadena vocal de estudio, reverb/delay a tempo, ducking y master a -14 LUFS. */
import { settings, Replicate, ElevenLabs, wav16, zipStore, fetchAudio } from './cloud.js';
import { NOTE_NAMES } from './sounds.js';
import { vocalsAndInst } from './separar.js';
import { scaleOf } from './arranger.js';

let C; // utilidades compartidas de app.js
const vz = { mode: 'full', full: null, inst: null, guide: null, an: null, guidePitch: null, takes: [], ai: null, sampleBufs: [], tuned: {} };
const S = () => settings.load();

export function initVoz(core) {
  C = core;
  const { $, $$ } = C;
  // modo de pista
  for (const r of $$('input[name=vz-mode]')) r.onchange = () => { vz.mode = r.value; $('#vz-files').dataset.mode = r.value; };
  $('#vz-file-full').onchange = (e) => e.target.files[0] && loadFull(e.target.files[0]);
  $('#vz-file-inst').onchange = (e) => e.target.files[0] && loadStem('inst', e.target.files[0]);
  $('#vz-file-voc').onchange = (e) => e.target.files[0] && loadStem('voc', e.target.files[0]);
  // grabación
  $('#vz-rec').onclick = () => (rec.on ? stopRec() : startRec());
  $('#vz-from').oninput = () => { $('#vz-from-v').textContent = C.fmt(+$('#vz-from').value); };
  $('#vz-lat').oninput = () => { $('#vz-lat-v').textContent = $('#vz-lat').value; };
  // IA
  const st = S();
  $('#ia-provider').value = st.provider || 'replicate';
  $('#ia-key').value = (st.provider === 'elevenlabs' ? st.elevenKey : st.replicateKey) || '';
  $('#ia-model').value = st.rvcModel || '';
  const syncProv = () => { const p = $('#ia-provider').value; $('#ia-key').value = (p === 'elevenlabs' ? S().elevenKey : S().replicateKey) || ''; for (const el of $$('[data-prov]')) el.hidden = el.dataset.prov !== p; refreshModelState(); };
  $('#ia-provider').onchange = () => { settings.save({ provider: $('#ia-provider').value }); syncProv(); };
  $('#ia-key').onchange = () => { const p = $('#ia-provider').value; settings.save(p === 'elevenlabs' ? { elevenKey: $('#ia-key').value.trim() } : { replicateKey: $('#ia-key').value.trim() }); };
  $('#ia-model').onchange = () => { settings.save({ rvcModel: $('#ia-model').value.trim() }); refreshModelState(); };
  $('#ia-test').onclick = testKey;
  $('#ia-sample-rec').onclick = () => (sampleRec.on ? stopSampleRec() : startSampleRec());
  $('#ia-sample-file').onchange = (e) => addSampleFiles([...e.target.files]);
  $('#ia-use-takes').onclick = useTakesAsSamples;
  $('#ia-train').onclick = trainVoice;
  $('#ia-consent').onchange = (e) => e.target.closest('label').classList.remove('need');
  $('#ia-convert').onclick = convertVoice;
  $('#ia-forget').onclick = () => { if (confirm('¿Olvidar el modelo de voz guardado en este teléfono?')) { settings.save({ rvcModel: '', elevenVoice: '' }); $('#ia-model').value = ''; refreshModelState(); } };
  syncProv();
  // sin IA
  $('#na-go-rec').onclick = () => $('.subtabs [data-sub=grabar]').click();
  $('#na-preview').onclick = previewAlign;
  $('#na-voice-file').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) uploadVoice(f); };
  $('#na-align').onchange = () => { vz.tuned = {}; };
  $('#na-sample-rec').onclick = () => (sampleRec.on ? stopSampleRec() : startSampleRec('#na-sample-rec'));
  $('#na-sample-file').onchange = (e) => addSampleFiles([...e.target.files]);
  $('#na-use-takes').onclick = useTakesAsSamples;
  $('#na-morph').onclick = morphMine;
  // mezcla
  $('#mx-preset').onchange = () => applyPreset($('#mx-preset').value);
  applyPreset('balada');
  $('#mx-go').onclick = mixdown;
  $('#mx-ab').onclick = () => { const b = vz.full || vz.inst; if (b) C.player.toggle(b, 'vz-orig'); };
  for (const r of $$('input[name=vz-src]')) r.onchange = () => { $('#mx-tune-l').hidden = r.value !== 'takes'; };
}

// ---------------- PISTA ----------------
function busy(el, text) { el.hidden = false; el.innerHTML = ''; el.append(C.h('div', { class: 'busy' }, C.h('span', { class: 'spin' }), ' ' + text)); }
function setBusy(el, text) { const b = C.$('.busy', el); if (b) b.lastChild.textContent = ' ' + text; }
async function decode(file) { const ctx = C.audio(); return ctx.decodeAudioData(await file.arrayBuffer()); }

async function loadFull(file) {
  const box = C.$('#vz-track');
  busy(box, 'Abriendo “' + file.name + '”…');
  try {
    const buf = await decode(file);
    vz.full = buf; vz.name = file.name.replace(/\.[^.]+$/, ''); vz.takes = []; vz.ai = null; vz.tuned = {};
    setBusy(box, 'Separando la voz de Suno de la música… 0%');
    const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
    // separación neuronal por instrumentos (voz | batería + bajo + otros); si falla, la clásica
    const { voc, iL, iR, neural } = await vocalsAndInst(buf, (p, m) => setBusy(box, m.replace('separando voz', 'separando la voz de Suno')));
    vz.neuralSep = neural;
    const inst = new AudioBuffer({ numberOfChannels: 2, length: buf.length, sampleRate: buf.sampleRate });
    inst.copyToChannel(iL, 0); inst.copyToChannel(iR, 1);
    const g = new AudioBuffer({ numberOfChannels: 1, length: buf.length, sampleRate: buf.sampleRate }); g.copyToChannel(voc, 0);
    vz.inst = inst; vz.guide = g;
    await afterTrack(box);
  } catch (e) { console.error(e); box.innerHTML = ''; box.append(C.h('p', { class: 'err' }, 'No pude abrir ese archivo: ' + e.message)); }
}
async function loadStem(kind, file) {
  const box = C.$('#vz-track');
  busy(box, 'Abriendo “' + file.name + '”…');
  try {
    const buf = await decode(file);
    if (kind === 'inst') { vz.inst = buf; vz.name = file.name.replace(/\.[^.]+$/, '').replace(/[ _-]*(instrumental|inst|music|pista)$/i, ''); vz.full = null; }
    else { const m = new AudioBuffer({ numberOfChannels: 1, length: buf.length, sampleRate: buf.sampleRate }); const d = new Float32Array(buf.length); for (let c = 0; c < buf.numberOfChannels; c++) { const x = buf.getChannelData(c); for (let i = 0; i < buf.length; i++) d[i] += x[i] / buf.numberOfChannels; } m.copyToChannel(d, 0); vz.guide = m; }
    vz.takes = vz.takes || []; vz.ai = null; vz.tuned = {};
    if (vz.inst) await afterTrack(box); else { box.innerHTML = ''; box.append(C.h('p', { class: 'note' }, 'Voz guía cargada. Ahora carga la pista instrumental.')); }
  } catch (e) { console.error(e); box.innerHTML = ''; box.append(C.h('p', { class: 'err' }, 'No pude abrir ese archivo: ' + e.message)); }
}
async function afterTrack(box) {
  const { h, fmt } = C;
  setBusy(box, 'Midiendo tempo y tonalidad…');
  const src = vz.full || vz.inst;
  const chs = [...Array(Math.min(2, src.numberOfChannels))].map((_, i) => src.getChannelData(i).slice());
  vz.an = await C.work('analyze', { channels: chs, sampleRate: src.sampleRate }, null, chs.map(c => c.buffer));
  vz.guidePitch = null;
  if (vz.guide) { setBusy(box, 'Leyendo la melodía de la voz de Suno…'); vz.guidePitch = await C.work('pitch', { x: vz.guide.getChannelData(0).slice(), sampleRate: vz.guide.sampleRate }); }
  box.innerHTML = '';
  const k = vz.an.key;
  box.append(
    h('div', { class: 'songhead' }, h('div', {}, h('strong', {}, vz.name || 'Pista'), h('small', {}, fmt(vz.inst.duration) + ' · ' + vz.an.bpm + ' BPM · ' + NOTE_NAMES[k.root] + (k.mode === 'min' ? ' menor' : ' mayor')))),
    h('div', { class: 'mini-players' },
      h('div', {}, h('span', { class: 'lbl' }, 'Pista (sin voz)'), C.playerEl(vz.inst, 'vz-inst')),
      vz.guide ? h('div', {}, h('span', { class: 'lbl' }, 'Voz de Suno (guía)'), C.playerEl(vz.guide, 'vz-guide')) : null),
    vz.mode === 'full' ? h('p', { class: 'note' }, (vz.neuralSep ? 'Voz separada con la red neuronal por instrumentos (voz · batería · bajo · otros). ' : (localStorage.getItem('sepNeural') === '0' ? 'Voz separada con el método rápido (clásico). ' : 'Voz separada con el método clásico (la red neuronal no pudo correr en este teléfono). ')) + 'Para un resultado de estudio descarga en Suno los stems (“Get Stems”: voz + instrumental) y elige el modo “Stems de Suno”.') : null,
  );
  C.$('#vz-from').max = Math.floor(vz.inst.duration - 1);
  for (const id of ['#vz-step2', '#vz-step3']) C.$(id).classList.remove('off');
  renderTakes(); refreshModelState();
}

// ---------------- GRABAR ----------------
const rec = { on: false };
async function startRec() {
  const { $, toast } = C;
  if (!vz.inst) { toast('Primero carga la pista'); return; }
  const ctx = C.audio();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } }); }
  catch (e) { toast('Necesito permiso para usar el micrófono'); return; }
  try { await ctx.audioWorklet.addModule('js/rec-worklet.js'); } catch (e) { /* ya cargado */ }
  const micSrc = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, 'rec');
  const sink = ctx.createGain(); sink.gain.value = 0; micSrc.connect(node); node.connect(sink); sink.connect(ctx.destination);
  const chunks = []; let peak = 0;
  node.port.onmessage = (e) => { chunks.push(e.data); for (const v of e.data.data) { const a = Math.abs(v); if (a > peak) peak = a; } };
  const from = +$('#vz-from').value, beat = 60 / (vz.an ? vz.an.bpm : 100), countIn = beat * 4;
  const t0 = ctx.currentTime + 0.25 + countIn;
  // cuenta regresiva
  for (let i = 0; i < 4; i++) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = i === 0 ? 1500 : 1000; g.gain.setValueAtTime(0.25, t0 - countIn + i * beat); g.gain.exponentialRampToValueAtTime(0.001, t0 - countIn + i * beat + 0.06); o.connect(g); g.connect(ctx.destination); o.start(t0 - countIn + i * beat); o.stop(t0 - countIn + i * beat + 0.08); }
  const play = []; const add = (buf, gain) => { if (!buf) return; const s = ctx.createBufferSource(); s.buffer = buf; const g = ctx.createGain(); g.gain.value = gain; s.connect(g); g.connect(ctx.destination); s.start(t0, from); play.push(s); };
  add(vz.inst, 1); add(vz.guide, +$('#vz-guide-vol').value);
  Object.assign(rec, { on: true, stream, node, micSrc, sink, chunks, t0, from, play, peakRef: () => peak, sr: ctx.sampleRate });
  $('#vz-rec').classList.add('on'); $('#vz-rec').textContent = '■ Detener';
  const meter = $('#vz-meter i');
  const loop = () => { if (!rec.on) return; const last = chunks[chunks.length - 1]; let m = 0; if (last) for (const v of last.data) m = Math.max(m, Math.abs(v)); meter.style.width = Math.min(100, m * 110) + '%'; meter.style.background = m > 0.95 ? 'var(--red)' : 'var(--ok)'; const el = ctx.currentTime - t0; $('#vz-rec-t').textContent = el < 0 ? 'Entra en ' + Math.ceil(-el / beat) + '…' : C.fmt(from + el); requestAnimationFrame(loop); };
  loop();
  play[0].onended = () => { if (rec.on) stopRec(); };
}
async function stopRec() {
  const { $, toast } = C;
  if (!rec.on) return; rec.on = false;
  rec.node.port.postMessage('stop'); await new Promise(r => setTimeout(r, 150));
  rec.play.forEach(s => { try { s.stop(); } catch (e) { } });
  rec.stream.getTracks().forEach(t => t.stop()); rec.micSrc.disconnect(); rec.node.disconnect();
  $('#vz-rec').classList.remove('on'); $('#vz-rec').textContent = '● Grabar'; $('#vz-rec-t').textContent = ''; $('#vz-meter i').style.width = '0';
  const sr = rec.sr, startFrame = Math.round(rec.t0 * sr);
  const total = rec.chunks.reduce((a, c) => Math.max(a, c.frame + c.data.length), 0) - startFrame;
  if (total < sr) { toast('La toma fue muy corta'); return; }
  const x = new Float32Array(total);
  for (const c of rec.chunks) { const o = c.frame - startFrame; for (let i = 0; i < c.data.length; i++) { const j = o + i; if (j >= 0 && j < total) x[j] = c.data[i]; } }
  const ctx = C.audio();
  const lat = (ctx.baseLatency || 0) + (ctx.outputLatency || 0) + 0.012;
  const take = { id: Date.now(), x, sr, at: rec.from - lat, name: 'Toma ' + (vz.takes.length + 1), peak: rec.peakRef(), on: true };
  // auto-sincronía con la voz de Suno
  if (vz.guide) {
    try {
      const gsr = vz.guide.sampleRate, g = vz.guide.getChannelData(0), a = Math.max(0, Math.floor(take.at * gsr)), ref = g.slice(a, a + x.length);
      const off = await C.work('align', { ref, take: x.slice(0, ref.length), sampleRate: sr, maxSec: 0.35 });
      if (Math.abs(off) < 0.34) take.at += off, take.synced = Math.round(off * 1000);
    } catch (e) { console.warn(e); }
  }
  vz.takes.push(take);
  if (take.peak > 0.98) toast('Ojo: la toma saturó. Aleja un poco el micrófono y repite.');
  else if (take.peak < 0.08) toast('La toma quedó muy baja. Acércate al micrófono.');
  renderTakes();
}
function takeBuffer(t) { const b = new AudioBuffer({ numberOfChannels: 1, length: t.x.length, sampleRate: t.sr }); b.copyToChannel(t.x, 0); return b; }
function renderTakes() {
  const { h, $ } = C, box = $('#vz-takes'); box.innerHTML = '';
  if (!vz.takes.length) { box.append(h('p', { class: 'note' }, 'Aún no hay tomas. Ponte audífonos, pulsa “● Grabar” y canta encima de la pista. Puedes grabar por partes: las tomas nuevas reemplazan ese tramo.')); return; }
  vz.takes.forEach((t, i) => {
    box.append(h('div', { class: 'take' + (t.on ? '' : ' off') },
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: t.on, onchange: (e) => { t.on = e.target.checked; renderTakes(); } }), h('b', {}, t.name)),
      h('small', {}, 'desde ' + C.fmt(Math.max(0, t.at)) + ' · ' + C.fmt(t.x.length / t.sr) + (t.synced != null ? ' · sincronizada (' + (t.synced > 0 ? '+' : '') + t.synced + ' ms)' : '')),
      C.playerEl(takeBuffer(t), 'take' + t.id),
      h('button', { type: 'button', class: 'mini danger', 'aria-label': 'Borrar ' + t.name, onclick: () => { vz.takes.splice(i, 1); renderTakes(); } }, '✕')));
  });
}

// ---------------- IA: CLONAR TU VOZ ----------------
function prov() { return C.$('#ia-provider').value; }
function client() {
  const s = S(), p = prov();
  const key = C.$('#ia-key').value.trim() || (p === 'elevenlabs' ? s.elevenKey : s.replicateKey);
  if (!key) throw new Error('Falta tu clave de ' + (p === 'elevenlabs' ? 'ElevenLabs' : 'Replicate') + ' (paso 1).');
  return p === 'elevenlabs' ? new ElevenLabs(key) : new Replicate(key);
}
function iaStatus(text, cls) { const el = C.$('#ia-status'); el.textContent = text; el.className = 'ia-status ' + (cls || ''); }
async function testKey() {
  try { iaStatus('Probando conexión…'); const who = await client().check(); iaStatus('Conectado ✔ (' + who + ')', 'ok'); }
  catch (e) { iaStatus(e.message, 'err'); }
}
function refreshModelState() {
  const s = S(), p = prov(), el = C.$('#ia-model-state');
  const has = p === 'elevenlabs' ? s.elevenVoice : s.rvcModel;
  el.textContent = has ? '✔ Tu voz ya está lista en este teléfono' + (s.voiceName ? ' (“' + s.voiceName + '”)' : '') + '. Puedes pasar al paso 3.' : 'Todavía no hay un modelo de tu voz.';
  el.className = 'ia-status ' + (has ? 'ok' : '');
  C.$('#ia-convert').disabled = !has || !vz.guide && !vz.full;
}
// muestras de voz
const sampleRec = { on: false };
async function startSampleRec(btnSel = '#ia-sample-rec') {
  const ctx = C.audio();
  let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: false, channelCount: 1 } }); } catch (e) { C.toast('Necesito permiso para usar el micrófono'); return; }
  try { await ctx.audioWorklet.addModule('js/rec-worklet.js'); } catch (e) { }
  const src = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, 'rec'), sink = ctx.createGain(); sink.gain.value = 0;
  src.connect(node); node.connect(sink); sink.connect(ctx.destination);
  const chunks = []; node.port.onmessage = (e) => chunks.push(e.data.data);
  Object.assign(sampleRec, { on: true, stream, src, node, chunks, sr: ctx.sampleRate, t: performance.now() });
  sampleRec.btn = btnSel; const b = C.$(btnSel); b.classList.add('on'); b.textContent = '■ Detener';
  const tick = () => { if (!sampleRec.on) return; b.textContent = '■ Detener (' + C.fmt((performance.now() - sampleRec.t) / 1000) + ')'; setTimeout(tick, 500); }; tick();
}
async function stopSampleRec() {
  sampleRec.on = false; sampleRec.node.port.postMessage('stop'); await new Promise(r => setTimeout(r, 150));
  sampleRec.stream.getTracks().forEach(t => t.stop()); sampleRec.src.disconnect(); sampleRec.node.disconnect();
  const b = C.$(sampleRec.btn || '#ia-sample-rec'); b.classList.remove('on'); b.textContent = '● Grabar muestra';
  const n = sampleRec.chunks.reduce((a, c) => a + c.length, 0), x = new Float32Array(n); let o = 0; for (const c of sampleRec.chunks) { x.set(c, o); o += c.length; }
  await addSample(x, sampleRec.sr, 'Grabación ' + (vz.sampleBufs.length + 1));
}
async function addSampleFiles(files) { for (const f of files) { try { const b = await decode(f); const x = new Float32Array(b.length); for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < b.length; i++) x[i] += d[i] / b.numberOfChannels; } await addSample(x, b.sampleRate, f.name); } catch (e) { C.toast('No pude abrir ' + f.name); } } }
function useTakesAsSamples() { const ts = vz.takes.filter(t => t.on); if (!ts.length) { C.toast('Primero graba tomas en “Grabar mi voz”'); return; } ts.forEach(t => addSample(t.x.slice(), t.sr, t.name + ' (toma)')); }
async function addSample(x, sr, name) {
  const info = await C.work('dataset', { x, sampleRate: sr, chunkSec: 10 });
  vz.sampleBufs.push({ name, sr, ...info });
  renderSamples();
}
function renderSamples() {
  const { h, $ } = C, box = $('#ia-samples'); box.innerHTML = '';
  const total = vz.sampleBufs.reduce((a, s) => a + s.seconds, 0);
  vz.sampleBufs.forEach((s, i) => {
    const warn = s.clipPct > 0.05 ? 'saturada' : (s.snrDb < 25 ? 'con ruido de fondo' : (s.peak < 0.08 ? 'muy baja' : ''));
    box.append(h('div', { class: 'take' }, h('b', {}, s.name), h('small', {}, C.fmt(s.seconds) + ' de voz útil' + (warn ? ' · ⚠ ' + warn : ' · ✔ buena calidad')), h('button', { type: 'button', class: 'mini danger', 'aria-label': 'Quitar muestra', onclick: () => { vz.sampleBufs.splice(i, 1); renderSamples(); } }, '✕')));
  });
  const need = prov() === 'elevenlabs' ? 60 : 300;
  const pct = Math.min(100, total / need * 100);
  $('#ia-total').textContent = 'Voz reunida: ' + C.fmt(total) + (total < need ? ' — recomendado al menos ' + C.fmt(need) : ' — ¡suficiente!');
  $('#ia-total-bar i').style.width = pct + '%';
  $('#na-total').textContent = 'Voz reunida: ' + C.fmt(total) + (total < 20 ? ' — necesito al menos 0:20' : (total < 30 ? ' — sirve; con 0:30 o más sale mejor' : ' — ✔ suficiente'));
}
async function trainVoice() {
  const { $, toast } = C;
  const say = (m) => { const bar = $('#ia-prog'); bar.hidden = false; $('i', bar).style.width = '0%'; $('span', bar).textContent = m; toast(m); };
  if (!$('#ia-consent').checked) { const c = $('#ia-consent').closest('label'); c.classList.remove('need'); void c.offsetWidth; c.classList.add('need'); c.scrollIntoView({ block: 'center', behavior: 'smooth' }); say('Marca la casilla “Confirmo que esta voz es mía” para continuar.'); return; }
  const chunks = vz.sampleBufs.flatMap(s => s.chunks.map(c => ({ c, sr: s.sr })));
  if (!chunks.length) { say('Primero agrega muestras de tu voz (grabar, subir audios o usar tus tomas).'); return; }
  const key = prov() === 'elevenlabs' ? settings.load().elevenKey : settings.load().replicateKey;
  if (!key && !$('#ia-key').value.trim()) { say('Falta tu clave de ' + (prov() === 'elevenlabs' ? 'ElevenLabs' : 'Replicate') + ' (paso 1).'); $('#ia-key').focus(); return; }
  const name = ($('#ia-name').value.trim() || 'mi_voz').normalize('NFD').replace(/[^\w]/g, '_').slice(0, 30);
  const btn = $('#ia-train'); btn.disabled = true;
  const bar = $('#ia-prog'); bar.hidden = false;
  const onp = (p, m) => { $('i', bar).style.width = Math.round(p * 100) + '%'; $('span', bar).textContent = m; };
  try {
    const cl = client();
    if (prov() === 'elevenlabs') {
      onp(0.2, 'Subiendo tus muestras a ElevenLabs…');
      const blobs = chunks.slice(0, 25).map(({ c, sr }) => wav16([c], sr));
      const id = await cl.clone(name, blobs);
      settings.save({ elevenVoice: id, voiceName: name });
    } else {
      onp(0.02, 'Preparando tus muestras…');
      const files = chunks.map(({ c, sr }, i) => ({ name: 'dataset/' + name + '/split_' + i + '.wav', blob: wav16([c], sr) }));
      const zip = await zipStore(files);
      onp(0.05, 'Subiendo ' + Math.round(zip.size / 1e6) + ' MB a Replicate…');
      const url = await cl.upload(zip, name + '.zip');
      const epochs = +$('#ia-epochs').value;
      const model = await cl.train(url, name, epochs, (p, m) => onp(0.08 + p * 0.9, m + ' · entrenando tu voz (suele tardar 10–25 min; puedes dejar la app abierta)'));
      settings.save({ rvcModel: model, voiceName: name }); $('#ia-model').value = model;
    }
    onp(1, '¡Listo! Tu voz quedó guardada.'); refreshModelState();
  } catch (e) { console.error(e); onp(1, '✖ ' + e.message); }
  btn.disabled = false;
}
function mono(buf) { if (buf.numberOfChannels === 1) return buf.getChannelData(0); const n = buf.length, o = new Float32Array(n); for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) o[i] += d[i] / buf.numberOfChannels; } return o; }
async function mp3Of(chs, sr) { const L = chs[0].slice(), R = (chs[1] || chs[0]).slice(); return C.work('mp3', { L, R, sampleRate: sr, kbps: 192 }, null, [L.buffer, R.buffer]); }
async function convertVoice() {
  const { $ } = C;
  const bar = $('#ia-cprog'); bar.hidden = false;
  const onp = (p, m) => { $('i', bar).style.width = Math.round(p * 100) + '%'; $('span', bar).textContent = m; };
  const btn = $('#ia-convert'); btn.disabled = true;
  try {
    const cl = client(), s = S(), ctx = C.audio();
    const sunoG = $('#ia-suno-g').value, myG = $('#ia-my-g').value;
    const pitchChange = sunoG === myG ? 'no-change' : (sunoG === 'f' ? 'female-to-male' : 'male-to-female');
    if (prov() === 'elevenlabs') {
      const g = vz.guide ? mono(vz.guide) : null; if (!g) throw new Error('Necesito la voz de Suno (separada o como stem).');
      const sr = vz.guide.sampleRate, seg = sr * 90, out = new Float32Array(g.length);
      for (let o = 0, k = 0; o < g.length; o += seg, k++) {
        onp(o / g.length, 'Convirtiendo a tu voz… parte ' + (k + 1));
        const part = g.subarray(o, Math.min(g.length, o + seg));
        let energy = 0; for (let i = 0; i < part.length; i += 16) energy += part[i] * part[i];
        if (energy / (part.length / 16) < 1e-6) continue; // tramo sin voz
        const blob = await cl.change(s.elevenVoice, wav16([part], sr));
        const dec = await ctx.decodeAudioData(await blob.arrayBuffer()); const d = mono(dec);
        for (let i = 0; i < d.length && o + i < out.length; i++) { const f = i < 441 ? i / 441 : 1; out[o + i] += d[i] * f; }
      }
      vz.ai = new AudioBuffer({ numberOfChannels: 1, length: out.length, sampleRate: sr }); vz.ai.copyToChannel(out, 0);
    } else {
      // con stems: se envía solo la voz de Suno; con canción completa: se envía la canción y la IA separa
      const useFull = vz.mode === 'full' && vz.full;
      const src = useFull ? vz.full : vz.guide;
      onp(0.02, 'Preparando el audio…');
      const chs = [...Array(src.numberOfChannels)].map((_, i) => src.getChannelData(i));
      const url = await cl.upload(await mp3Of(chs, src.sampleRate), 'suno.mp3');
      const o = { pitchChange, semis: 0, indexRate: +$('#ia-fid').value, protect: 0.33, rmsMix: 0.25, vocalsOnly: true, backup: useFull ? -60 : 0 };
      onp(0.06, 'Enviando a la IA…');
      const outUrl = await cl.convert(url, s.rvcModel, o, (p, m) => onp(0.06 + p * (useFull ? 0.5 : 0.85), m + ' · cambiando la voz de Suno por la tuya'));
      onp(useFull ? 0.6 : 0.93, 'Descargando tu voz…');
      vz.ai = await ctx.decodeAudioData(await fetchAudio(outUrl));
      if (useFull) {
        // segunda pasada: instrumental limpio de la IA (con los coros también en tu voz)
        const instUrl = await cl.run('zsxkib/realistic-voice-cloning', { song_input: url, rvc_model: 'CUSTOM', custom_rvc_model_download_url: s.rvcModel, pitch_change: pitchChange, index_rate: o.indexRate, pitch_detection_algorithm: 'rmvpe', main_vocals_volume_change: -60, backup_vocals_volume_change: 0, instrumental_volume_change: 0, reverb_wetness: 0.1, reverb_dryness: 1, output_format: 'wav' }, (p, m) => onp(0.62 + p * 0.33, m + ' · limpiando la pista'));
        const iu = typeof instUrl === 'string' ? instUrl : (Array.isArray(instUrl) ? instUrl[0] : Object.values(instUrl)[0]);
        vz.inst = await ctx.decodeAudioData(await fetchAudio(iu)); vz.instFromAI = true;
      }
    }
    onp(1, '¡Listo! Escucha tu voz y pasa a la mezcla.');
    const slot = $('#ia-result'); slot.innerHTML = ''; slot.append(C.h('span', { class: 'lbl' }, 'Tu voz (convertida por IA)'), C.playerEl(vz.ai, 'vz-ai'));
    $('input[name=vz-src][value=ai]').checked = true; $('#mx-tune-l').hidden = true;
  } catch (e) { console.error(e); onp(1, '✖ ' + e.message); }
  btn.disabled = false;
}

// ---------------- CLONAR SIN IA ----------------
function progBar(sel) { const bar = C.$(sel); bar.hidden = false; return (p, m) => { C.$('i', bar).style.width = Math.round(p * 100) + '%'; C.$('span', bar).textContent = m; }; }
async function previewAlign() {
  const { $, h } = C;
  const t = [...vz.takes].reverse().find(t => t.on) || vz.takes[vz.takes.length - 1];
  const onp = progBar('#na-aprog');
  if (!vz.guide) { onp(0, 'Necesito la voz de Suno como guía (modo canción completa o stems).'); return; }
  if (!t) { onp(0, 'Primero graba una toma en “🎙 Grabar cantando”.'); return; }
  const btn = $('#na-preview'); btn.disabled = true;
  try {
    onp(0.05, 'Escuchando tu toma y la de Suno sílaba por sílaba…');
    const tt = await tunedTake(t, +$('#mx-tune').value, (p) => onp(0.05 + p * 0.7, 'Alineando sílaba por sílaba…'));
    onp(0.85, 'Armando la vista previa…');
    const sr = vz.inst.sampleRate, a = Math.round(tt.at * sr), ratio = t.sr / sr, n = Math.min(vz.inst.length - a, Math.floor(tt.x.length / ratio));
    const out = new AudioBuffer({ numberOfChannels: 2, length: Math.max(1, n), sampleRate: sr });
    for (let c = 0; c < 2; c++) { const src = vz.inst.getChannelData(Math.min(c, vz.inst.numberOfChannels - 1)), d = out.getChannelData(c); for (let i = 0; i < n; i++) d[i] = src[a + i] * 0.7 + tt.x[Math.floor(i * ratio)] * 0.9; }
    const box = $('#na-aresult'); box.innerHTML = '';
    box.append(h('span', { class: 'lbl' }, t.name + ' alineada y afinada, sobre la pista' + (tt.shift ? ' · se corrigieron hasta ' + Math.round(tt.shift * 1000) + ' ms' : '')), C.playerEl(out, 'na-prev'));
    onp(1, '¡Listo! Escucha la diferencia. En el paso 3 se aplica a todas tus tomas.');
  } catch (e) { console.error(e); onp(1, '✖ ' + e.message); }
  btn.disabled = false;
}
// Subir tu voz ya grabada: se convierte en una toma, se ubica en la canción y se alinea
async function uploadVoice(file) {
  const { $ } = C;
  const onp = progBar('#na-vprog');
  if (!vz.inst) { onp(0, 'Primero carga tu pista de Suno (paso 1).'); return; }
  try {
    onp(0.05, 'Abriendo “' + file.name + '”…');
    const buf = await decode(file), sr = buf.sampleRate;
    let x;
    if ($('#na-voice-mix').checked && buf.numberOfChannels > 1) {
      const L = buf.getChannelData(0).slice(), R = buf.getChannelData(1).slice();
      x = await C.work('isolate', { L, R, sampleRate: sr, opts: { low: 100, high: 11000 } }, (p) => onp(0.1 + p * 0.4, 'Separando tu voz de la música… ' + Math.round(p * 100) + '%'), [L.buffer, R.buffer]);
    } else x = mono(buf).slice();
    let peak = 0; for (let i = 0; i < x.length; i += 8) peak = Math.max(peak, Math.abs(x[i]));
    if (peak < 0.003) { onp(1, '✖ El archivo está en silencio.'); return; }
    if (peak < 0.5) { const g = 0.7 / peak; for (let i = 0; i < x.length; i++) x[i] *= g; peak = 0.7; }
    let at = 0, synced = null;
    if (vz.guide) {
      onp(0.55, 'Buscando dónde empieza tu voz en la canción…');
      const g = vz.guide.getChannelData(0), n = Math.min(g.length, x.length + sr * 30);
      const maxSec = Math.min(30, Math.max(1, x.length / sr / 2));
      const off = await C.work('align', { ref: g.slice(0, n), take: x.slice(0, Math.min(x.length, n)), sampleRate: sr, maxSec });
      at = off; synced = Math.round(off * 1000);
    }
    const take = { id: Date.now(), x, sr, at, name: file.name.replace(/\.[^.]+$/, ''), peak, on: true, synced, uploaded: true };
    vz.takes.push(take); renderTakes();
    onp(0.7, 'Voz cargada (' + C.fmt(x.length / sr) + (synced ? ', desfase ' + (synced / 1000).toFixed(2) + ' s corregido' : '') + '). Alineando sílaba por sílaba…');
    if (vz.guide) await previewAlign();
    else onp(1, 'Voz cargada. Sin voz guía de Suno solo se afinará a la tonalidad.');
    onp(1, '✔ ' + take.name + ' cargada y alineada. Escúchala abajo o mezcla en el paso 3.');
    $('input[name=vz-src][value=takes]').checked = true; $('#mx-tune-l').hidden = false;
  } catch (e) { console.error(e); onp(1, '✖ No pude trabajar ese archivo: ' + e.message); }
}
async function morphMine() {
  const { $, h } = C;
  const onp = progBar('#na-mprog');
  if (!vz.guide) { onp(0, 'Necesito la voz de Suno (modo canción completa o stems).'); return; }
  let parts = vz.sampleBufs.flatMap(s => s.chunks.map(c => ({ c, sr: s.sr })));
  if (!parts.length) parts = vz.takes.filter(t => t.on).map(t => ({ c: t.x, sr: t.sr }));
  const secs = parts.reduce((a, p) => a + p.c.length / p.sr, 0);
  if (secs < 20) { onp(0, 'Necesito al menos 20 segundos de tu voz: graba o sube muestras (o graba tomas).'); return; }
  const btn = $('#na-morph'); btn.disabled = true;
  try {
    onp(0.03, 'Midiendo tu voz (registro, formantes y color)…');
    const sr0 = parts[0].sr, use = parts.filter(p => p.sr === sr0), tot = Math.min(sr0 * 150, use.reduce((a, p) => a + p.c.length, 0)), mine = new Float32Array(tot);
    let o = 0; for (const p of use) { if (o >= tot) break; const k = Math.min(p.c.length, tot - o); mine.set(p.c.subarray(0, k), o); o += k; }
    const me = await C.work('profile', { x: mine, sampleRate: sr0 }, null, [mine.buffer]);
    const sunoG = $('#na-suno-g').value, myG = $('#na-my-g').value, octave = sunoG === myG ? 0 : (myG === 'f' ? 1 : -1);
    const g = vz.guide.getChannelData(0).slice();
    const r = await C.work('morph', { x: g, sampleRate: vz.guide.sampleRate, me, opts: { octave, amount: +$('#na-amount').value } }, (p) => onp(0.1 + p * 0.88, 'Transformando la voz de Suno hacia tu timbre… ' + Math.round(p * 100) + '%'), [g.buffer]);
    vz.ai = new AudioBuffer({ numberOfChannels: 1, length: r.x.length, sampleRate: vz.guide.sampleRate }); vz.ai.copyToChannel(r.x, 0);
    const box = $('#na-mresult'); box.innerHTML = '';
    const fm = Math.round((r.alpha - 1) * 100);
    box.append(h('span', { class: 'lbl' }, 'Voz de Suno con tu timbre' + (octave ? (octave > 0 ? ' · una octava arriba' : ' · una octava abajo') : '') + ' · formantes ' + (fm >= 0 ? '+' : '') + fm + ' %'), C.playerEl(vz.ai, 'na-morph'));
    $('input[name=vz-src][value=ai]').checked = true; $('#mx-tune-l').hidden = true;
    onp(1, '¡Listo! Ya puedes mezclar en el paso 3 (“Mi voz clonada”).');
  } catch (e) { console.error(e); onp(1, '✖ ' + e.message); }
  btn.disabled = false;
}

// ---------------- MEZCLA PROFESIONAL ----------------
const PRESETS = {
  balada: { name: 'Balada / romántica', vox: 1, inst: 0.9, rev: 0.38, dly: 0.18, duck: 0.25, bright: 2.5, comp: 4, tune: 0.7 },
  tropical: { name: 'Salsa / cumbia / bachata', vox: 1, inst: 1, rev: 0.2, dly: 0.1, duck: 0.3, bright: 3, comp: 5, tune: 0.8 },
  urbano: { name: 'Pop / urbano (moderno)', vox: 1.05, inst: 0.95, rev: 0.16, dly: 0.22, duck: 0.35, bright: 4, comp: 6, tune: 0.95 },
  natural: { name: 'Natural / acústico', vox: 1, inst: 0.95, rev: 0.22, dly: 0, duck: 0.15, bright: 1, comp: 3, tune: 0.45 },
};
function applyPreset(k) {
  const p = PRESETS[k]; const $ = C.$;
  $('#mx-vox').value = p.vox; $('#mx-inst').value = p.inst; $('#mx-rev').value = p.rev; $('#mx-dly').value = p.dly; $('#mx-duck').value = p.duck; $('#mx-bright').value = p.bright; $('#mx-tune').value = p.tune; vz.comp = p.comp;
}
// Doblaje guiado: la toma se ajusta sílaba por sílaba al tiempo de la voz de Suno (sin IA)
async function alignedTake(t, onp) {
  if (t.aligned) return t.aligned;
  let x = t.x, at = t.at;
  if (at < 0) { x = x.subarray(Math.round(-at * t.sr)); at = 0; }
  const gsr = vz.guide.sampleRate, g = vz.guide.getChannelData(0), a = Math.round(at * gsr), n = Math.min(g.length - a, Math.round(x.length / t.sr * gsr));
  if (n < gsr) return (t.aligned = { x, at, shift: 0 });
  const r = await C.work('alignTake', { take: x.slice(), sampleRate: t.sr, ref: g.slice(a, a + n), refRate: gsr }, onp);
  return (t.aligned = { x: r.x, at, shift: r.maxShift });
}
async function tunedTake(t, strength, onp) {
  const align = !!(vz.guide && C.$('#na-align') && C.$('#na-align').checked);
  const key = t.id + ':' + strength + ':' + align; if (vz.tuned[key]) return vz.tuned[key];
  const base = align ? await alignedTake(t, onp) : { x: t.x, at: t.at, shift: null };
  if (strength <= 0.01) return (vz.tuned[key] = { ...base });
  const opts = { strength, speed: 0.05 - strength * 0.035, guide: null, scale: vz.an ? scaleOf(vz.an.key) : null };
  if (vz.guidePitch) {
    // guía recortada al tramo de la toma
    const g = vz.guidePitch, a = Math.max(0, Math.round(base.at / g.hopSec));
    opts.guide = { hz: g.hz.slice(a, a + Math.ceil(base.x.length / t.sr / g.hopSec) + 10), hopSec: g.hopSec };
  }
  const x = await C.work('tune', { x: base.x.slice(), sampleRate: t.sr, opts });
  return (vz.tuned[key] = { ...base, x });
}
function reverbIR(ctx, sec) { const n = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, n, ctx.sampleRate); for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2) * (i < ctx.sampleRate * 0.004 ? i / (ctx.sampleRate * 0.004) : 1); } return b; }

async function mixdown() {
  const { $, h, toast } = C;
  if (!vz.inst) { toast('Primero carga la pista'); return; }
  const srcKind = $('input[name=vz-src]:checked').value;
  const card = $('#mx-out'); card.innerHTML = '';
  const prog = h('div', { class: 'prog' }, h('div', { class: 'pbar' }, h('i')), h('span', {}, 'Preparando…')); card.append(prog);
  const onp = (p, m) => { $('i', prog).style.width = Math.round(p * 100) + '%'; $('span', prog).textContent = m; };
  $('#mx-go').disabled = true;
  try {
    const sr = vz.inst.sampleRate, len = vz.inst.length;
    // 1) armar la pista de voz
    const vox = new Float32Array(len);
    if (srcKind === 'ai') {
      if (!vz.ai) throw new Error('Aún no hay voz clonada: usa “Clonar sin IA” o “Clonar con IA” en el paso 2.');
      const d = mono(vz.ai), ratio = vz.ai.sampleRate / sr;
      for (let i = 0; i < len; i++) { const p = i * ratio, i0 = p | 0; vox[i] = d[i0] === undefined ? 0 : d[i0] + ((d[i0 + 1] || 0) - d[i0]) * (p - i0); }
    } else if (srcKind === 'takes') {
      const ts = vz.takes.filter(t => t.on); if (!ts.length) throw new Error('No hay tomas activas. Graba tu voz primero.');
      const strength = +$('#mx-tune').value, nudge = +$('#vz-lat').value / 1000;
      for (let k = 0; k < ts.length; k++) {
        onp(0.05 + 0.4 * k / ts.length, ($('#na-align').checked && vz.guide ? 'Alineando sílaba por sílaba y afinando ' : 'Afinando ') + ts[k].name + '…');
        const t = ts[k], tt = await tunedTake(t, strength), x = tt.x, ratio = t.sr / sr, start = Math.round((tt.at - (tt.shift == null ? nudge : 0)) * sr), n = Math.floor(x.length / ratio), fade = Math.round(sr * 0.015);
        for (let i = 0; i < n; i++) { const j = start + i; if (j < 0 || j >= len) continue; const v = x[Math.floor(i * ratio)]; const w = Math.min(1, i / fade, (n - i) / fade); vox[j] = vox[j] * (1 - w) + v * w; }
      }
    } else if (srcKind === 'guide') {
      if (!vz.guide) throw new Error('No hay voz guía.'); vox.set(mono(vz.guide).subarray(0, len));
    }
    onp(0.5, 'Mezclando como en estudio…');
    // 2) envolvente de la voz para el ducking
    const hop = Math.round(sr * 0.05), nEnv = Math.ceil(len / hop), env = new Float32Array(nEnv); let mx = 0;
    for (let i = 0; i < nEnv; i++) { let s = 0; for (let k = 0; k < hop; k += 4) { const v = vox[i * hop + k] || 0; s += v * v; } env[i] = Math.sqrt(s / (hop / 4)); if (env[i] > mx) mx = env[i]; }
    // 3) render
    const ctx = new OfflineAudioContext(2, len + sr * 2, sr);
    const master = ctx.createGain();
    const glue = ctx.createDynamicsCompressor(); glue.threshold.value = -12; glue.ratio.value = 2; glue.attack.value = 0.02; glue.release.value = 0.25; glue.knee.value = 6;
    master.connect(glue); glue.connect(ctx.destination);
    // pista con ducking inteligente
    const inst = ctx.createBufferSource(); inst.buffer = vz.inst;
    const ig = ctx.createGain(); const duck = +$('#mx-duck').value, instVol = +$('#mx-inst').value;
    const curve = new Float32Array(nEnv); let sm = 0; for (let i = 0; i < nEnv; i++) { const t = mx ? env[i] / mx : 0; sm = t > sm ? sm + (t - sm) * 0.6 : sm + (t - sm) * 0.15; curve[i] = instVol * (1 - duck * 0.45 * Math.min(1, sm * 1.4)); }
    ig.gain.setValueCurveAtTime(curve, 0, len / sr);
    const iLow = ctx.createBiquadFilter(); iLow.type = 'peaking'; iLow.frequency.value = 2800; iLow.Q.value = 0.8; iLow.gain.value = -1.5 * duck * 2; // deja espacio a la voz
    inst.connect(iLow); iLow.connect(ig); ig.connect(master); inst.start(0);
    if (srcKind !== 'none') {
      const vb = ctx.createBuffer(1, len, sr); vb.copyToChannel(vox, 0);
      const v = ctx.createBufferSource(); v.buffer = vb;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 85; hp.Q.value = 0.7;
      const mud = ctx.createBiquadFilter(); mud.type = 'peaking'; mud.frequency.value = 300; mud.Q.value = 1; mud.gain.value = -2.5;
      const pres = ctx.createBiquadFilter(); pres.type = 'peaking'; pres.frequency.value = 3200; pres.Q.value = 0.9; pres.gain.value = +$('#mx-bright').value;
      const air = ctx.createBiquadFilter(); air.type = 'highshelf'; air.frequency.value = 10000; air.gain.value = +$('#mx-bright').value * 0.8;
      const deess = ctx.createBiquadFilter(); deess.type = 'peaking'; deess.frequency.value = 6800; deess.Q.value = 3; deess.gain.value = -3;
      const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -24; comp.ratio.value = vz.comp || 4; comp.attack.value = 0.004; comp.release.value = 0.12; comp.knee.value = 6;
      const comp2 = ctx.createDynamicsCompressor(); comp2.threshold.value = -12; comp2.ratio.value = 3; comp2.attack.value = 0.001; comp2.release.value = 0.06;
      const sat = ctx.createWaveShaper(); const cv = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; cv[i] = Math.tanh(1.3 * x) / Math.tanh(1.3); } sat.curve = cv;
      const vg = ctx.createGain(); vg.gain.value = 1.9 * +$('#mx-vox').value;
      v.connect(hp); hp.connect(mud); mud.connect(deess); deess.connect(comp); comp.connect(pres); pres.connect(air); air.connect(sat); sat.connect(comp2); comp2.connect(vg); vg.connect(master);
      // reverb tipo "plate" con pre-delay
      const rs = ctx.createGain(); rs.gain.value = +$('#mx-rev').value * 0.9;
      const pre = ctx.createDelay(0.2); pre.delayTime.value = 0.035;
      const rhp = ctx.createBiquadFilter(); rhp.type = 'highpass'; rhp.frequency.value = 350;
      const conv = ctx.createConvolver(); conv.buffer = reverbIR(ctx, 2.2);
      vg.connect(rs); rs.connect(pre); pre.connect(rhp); rhp.connect(conv); conv.connect(master);
      // delay a tempo (corchea con puntillo)
      const dly = +$('#mx-dly').value;
      if (dly > 0) {
        const beat = 60 / (vz.an ? vz.an.bpm : 100);
        const ds = ctx.createGain(); ds.gain.value = dly * 0.5; const d = ctx.createDelay(2); d.delayTime.value = Math.min(1.9, beat * 0.75);
        const fb = ctx.createGain(); fb.gain.value = 0.3; const dlp = ctx.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 3800;
        const pan = ctx.createStereoPanner(); pan.pan.value = 0.35;
        vg.connect(ds); ds.connect(d); d.connect(dlp); dlp.connect(fb); fb.connect(d); dlp.connect(pan); pan.connect(master);
      }
      v.start(0);
    }
    const rendered = await ctx.startRendering();
    onp(0.75, 'Masterizando a nivel de streaming (-14 LUFS)…');
    const chs = [rendered.getChannelData(0).slice(), rendered.getChannelData(1).slice()];
    const m = await C.work('master', { channels: chs, sampleRate: sr, opts: { lufs: +$('#mx-lufs').value, ceiling: -1 } }, p => onp(0.75 + p * 0.24, 'Masterizando…'), chs.map(c => c.buffer));
    // recortar silencio final
    let end = m.channels[0].length; while (end > sr && Math.abs(m.channels[0][end - 1]) < 1e-4 && Math.abs(m.channels[1][end - 1]) < 1e-4) end--;
    const out = new AudioBuffer({ numberOfChannels: 2, length: end, sampleRate: sr });
    out.copyToChannel(m.channels[0].subarray(0, end), 0); out.copyToChannel(m.channels[1].subarray(0, end), 1);
    card.innerHTML = '';
    const title = (vz.name || 'Mi canción') + ' (mi voz)';
    const meta = 'Sonoridad ' + m.after.toFixed(1) + ' LUFS · pico -1 dB · ' + PRESETS[$('#mx-preset').value].name;
    card.append(h('h3', {}, title), h('p', { class: 'why' }, meta), C.playerEl(out, 'vz-mix'),
      h('div', { class: 'acts' },
        h('button', { type: 'button', onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { await C.saveBlob(await C.mp3Blob(out, p => b.textContent = 'MP3 ' + Math.round(p * 100) + '%'), C.safeName(title) + '.mp3'); } finally { b.textContent = '⬇ MP3'; b.disabled = false; } } }, '⬇ MP3'),
        h('button', { type: 'button', onclick: () => C.saveBlob(C.wavBlob(out), C.safeName(title) + '.wav') }, '⬇ WAV'),
        h('button', { type: 'button', onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { const blob = await C.mp3Blob(out); await C.DB.put({ id: Date.now(), name: title, desc: meta, date: new Date().toLocaleString('es'), blob }); C.toast('Guardado en “Mis temas”'); } finally { b.disabled = false; } } }, '★ Guardar'),
        h('button', { type: 'button', onclick: () => { const vb = new AudioBuffer({ numberOfChannels: 1, length: len, sampleRate: sr }); vb.copyToChannel(vox, 0); C.saveBlob(C.wavBlob(vb), C.safeName(title) + ' - voz sola.wav'); } }, '⬇ Voz sola')));
    vz.lastMix = out;
  } catch (e) { console.error(e); onp(1, '✖ ' + e.message); }
  $('#mx-go').disabled = false;
}
export const __vz = vz;
