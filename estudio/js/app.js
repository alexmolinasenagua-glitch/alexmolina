/* Estudio Cover — lógica de la interfaz */
import { SoundBank, INSTRUMENTS, KITS, PERC, NOTE_NAMES, pickSample } from './sounds.js';
import { STYLES, render, makeCreatePlan } from './arranger.js';
import { makeProposals, refine, parsePrompt } from './prompt.js';
import { initVoz } from './voz.js';
import { initNeural } from './neural.js';
import { initSeparar } from './separar.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v); } for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k)); return e; };
const fmt = (s) => { s = Math.max(0, s); return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

// ---------- audio y worker ----------
let ctx = null, bank = null;
function audio() {
  if (!ctx) { ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }); bank = new SoundBank(ctx, 'sonidos/'); }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
const worker = new Worker('js/worker.js');
let jobId = 0; const jobs = {};
worker.onmessage = (ev) => { const { id, progress, result, error } = ev.data; const j = jobs[id]; if (!j) return; if (progress != null) { j.onp && j.onp(progress); return; } delete jobs[id]; error ? j.reject(new Error(error)) : j.resolve(result); };
function work(cmd, data, onp, transfer = []) { return new Promise((resolve, reject) => { const id = ++jobId; jobs[id] = { resolve, reject, onp }; worker.postMessage({ id, cmd, data }, transfer); }); }

// ---------- reproductor único ----------
const player = {
  src: null, buf: null, start: 0, offset: 0, playing: false, owner: null, raf: 0,
  play(buf, owner, from = 0) {
    audio(); this.stop();
    this.buf = buf; this.owner = owner; this.offset = from;
    const s = ctx.createBufferSource(); s.buffer = buf; s.connect(ctx.destination); s.start(0, from);
    s.onended = () => { if (this.src === s) { this.playing = false; this.offset = 0; this.ui(); } };
    this.src = s; this.start = ctx.currentTime; this.playing = true; this.ui(); this.tick();
  },
  stop() { if (this.src) { this.src.onended = null; try { this.src.stop(); } catch (e) { } this.src = null; } if (this.playing) this.offset = this.pos(); this.playing = false; this.ui(); },
  pos() { return this.playing ? Math.min(this.buf.duration, this.offset + ctx.currentTime - this.start) : this.offset; },
  toggle(buf, owner) { if (this.playing && this.owner === owner) this.stop(); else this.play(buf, owner, this.owner === owner && this.offset < buf.duration - 0.2 ? this.offset : 0); },
  seek(buf, owner, frac) { const t = frac * buf.duration; if (this.playing && this.owner === owner) this.play(buf, owner, t); else { this.owner = owner; this.buf = buf; this.offset = t; this.ui(); } },
  tick() { cancelAnimationFrame(this.raf); const f = () => { this.ui(); if (this.playing) this.raf = requestAnimationFrame(f); }; this.raf = requestAnimationFrame(f); },
  ui() {
    for (const el of $$('[data-player]')) {
      const mine = el._owner === this.owner && this.owner;
      const b = el._buf; if (!b) continue;
      const pos = mine ? this.pos() : 0;
      $('.pp', el).textContent = mine && this.playing ? '❚❚' : '▶';
      $('.pp', el).setAttribute('aria-label', mine && this.playing ? 'Pausa' : 'Reproducir');
      $('.bar i', el).style.width = (pos / b.duration * 100) + '%';
      $('.tm', el).textContent = fmt(pos) + ' / ' + fmt(b.duration);
    }
  },
};
function playerEl(buf, owner) {
  const el = h('div', { class: 'player', 'data-player': '' },
    h('button', { class: 'pp', type: 'button', 'aria-label': 'Reproducir', onclick: () => player.toggle(buf, owner) }, '▶'),
    h('div', { class: 'bar', onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); player.seek(buf, owner, (e.clientX - r.left) / r.width); } }, h('i')),
    h('span', { class: 'tm' }, '0:00 / ' + fmt(buf.duration)));
  el._buf = buf; el._owner = owner;
  return el;
}

// ---------- utilidades de archivo ----------
function wavBlob(buf) {
  const n = buf.length, chs = buf.numberOfChannels, sr = buf.sampleRate, data = new DataView(new ArrayBuffer(44 + n * chs * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) data.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); data.setUint32(4, 36 + n * chs * 2, true); w(8, 'WAVE'); w(12, 'fmt '); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, chs, true);
  data.setUint32(24, sr, true); data.setUint32(28, sr * chs * 2, true); data.setUint16(32, chs * 2, true); data.setUint16(34, 16, true); w(36, 'data'); data.setUint32(40, n * chs * 2, true);
  const c = [...Array(chs)].map((_, i) => buf.getChannelData(i)); let o = 44;
  for (let i = 0; i < n; i++) for (let ch = 0; ch < chs; ch++) { const s = Math.max(-1, Math.min(1, c[ch][i])); data.setInt16(o, s < 0 ? s * 32768 : s * 32767, true); o += 2; }
  return new Blob([data], { type: 'audio/wav' });
}
async function mp3Blob(buf, onp) {
  const L = buf.getChannelData(0).slice(), R = (buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)).slice();
  return work('mp3', { L, R, sampleRate: buf.sampleRate, kbps: 160 }, onp, [L.buffer, R.buffer]);
}
const safeName = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'cover';
async function saveBlob(blob, filename) {
  if (isNative()) {
    const { Filesystem, Share } = window.Capacitor.Plugins;
    const b64 = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
    let uri;
    try { uri = (await Filesystem.writeFile({ path: 'EstudioCover/' + filename, data: b64, directory: 'DOCUMENTS', recursive: true })).uri; toast('Guardado en Documentos/EstudioCover'); }
    catch (e) { uri = (await Filesystem.writeFile({ path: filename, data: b64, directory: 'CACHE' })).uri; }
    try { await Share.share({ title: filename, text: 'Hecho con Estudio Cover', files: [uri], dialogTitle: 'Compartir o guardar' }); } catch (e) { /* cancelado */ }
    return;
  }
  const url = URL.createObjectURL(blob); const a = h('a', { href: url, download: filename }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 3200); }

// ---------- biblioteca (IndexedDB) ----------
const DB = {
  db: null,
  open() { if (this.db) return Promise.resolve(this.db); return new Promise((res, rej) => { const r = indexedDB.open('estudio-cover', 1); r.onupgradeneeded = () => r.result.createObjectStore('temas', { keyPath: 'id' }); r.onsuccess = () => res(this.db = r.result); r.onerror = () => rej(r.error); }); },
  async tx(mode, fn) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction('temas', mode), st = t.objectStore('temas'); const out = fn(st); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); }); },
  put(item) { return this.tx('readwrite', s => s.put(item)); },
  del(id) { return this.tx('readwrite', s => s.delete(id)); },
  all() { return this.tx('readonly', s => s.getAll()); },
};

// ================= PESTAÑAS =================
function showTab(name) {
  for (const b of $$('.tabs button')) b.setAttribute('aria-selected', b.dataset.tab === name);
  for (const p of $$('.panel')) p.hidden = p.id !== 'p-' + name;
  if (name === 'temas') renderLibrary();
  if (name === 'sonidos') renderBanks();
  window.scrollTo({ top: 0 });
}

// ================= COVER =================
const song = { name: '', buf: null, an: null, vocals: null, vocalE: null, melody: null, stretched: {} };

async function loadSong(file) {
  audio();
  const st = $('#song-status');
  st.hidden = false; st.innerHTML = ''; st.append(h('div', { class: 'busy' }, h('span', { class: 'spin' }), ' Abriendo “' + file.name + '”…'));
  try {
    const ab = await file.arrayBuffer();
    const buf = await ctx.decodeAudioData(ab);
    Object.assign(song, { name: file.name.replace(/\.[^.]+$/, ''), buf, an: null, vocals: null, vocalE: null, melody: null, stretched: {} });
    st.firstChild.lastChild.textContent = ' Escuchando la canción: tempo, tonalidad y acordes…';
    const chs = [...Array(Math.min(2, buf.numberOfChannels))].map((_, i) => buf.getChannelData(i).slice());
    const an = await work('analyze', { channels: chs, sampleRate: buf.sampleRate }, p => setBusy(st, 'Escuchando la canción… ' + Math.round(p * 100) + '%'), chs.map(c => c.buffer));
    song.an = an;
    showSong();
  } catch (e) {
    console.error(e);
    st.innerHTML = ''; st.append(h('p', { class: 'err' }, 'No pude abrir ese archivo. Prueba con un MP3, WAV, M4A u OGG. (' + e.message + ')'));
  }
}
function setBusy(el, text) { const b = $('.busy', el); if (b) b.lastChild.textContent = ' ' + text; }

function drawWave(canvas, buf, an) {
  const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth * dpr, hgt = canvas.clientHeight * dpr;
  canvas.width = w; canvas.height = hgt;
  const g = canvas.getContext('2d'), d = buf.getChannelData(0), step = Math.max(1, Math.floor(d.length / w));
  g.clearRect(0, 0, w, hgt);
  if (an) { g.fillStyle = 'rgba(217,169,63,.08)'; for (let b = 0; b < an.nBars; b++) if (b % 8 < 4) { const x = (an.offset + b * an.barSec) / buf.duration * w; g.fillRect(x, 0, an.barSec / buf.duration * w, hgt); } }
  g.fillStyle = '#d9a93f';
  for (let x = 0; x < w; x++) { let mx = 0; const o = x * step; for (let i = 0; i < step; i += 4) { const v = Math.abs(d[o + i] || 0); if (v > mx) mx = v; } const y = mx * hgt * 0.48; g.fillRect(x, hgt / 2 - y, 1, Math.max(1, y * 2)); }
}

const chordName = (c) => NOTE_NAMES[c.root] + (c.q === 'min' ? 'm' : '');
function showSong() {
  const { an, buf } = song, st = $('#song-status');
  st.innerHTML = '';
  const cv = h('canvas', { class: 'wave', 'aria-label': 'Forma de onda de la canción' });
  const keySel = h('select', { id: 'an-key', 'aria-label': 'Tonalidad' }, ...NOTE_NAMES.flatMap((n, i) => ['maj', 'min'].map(m => h('option', { value: i + ':' + m, selected: an.key.root === i && an.key.mode === m }, n + (m === 'min' ? ' menor' : ' mayor')))));
  keySel.onchange = () => { const [r, m] = keySel.value.split(':'); an.key = { root: +r, mode: m }; };
  const bpmIn = h('input', { id: 'an-bpm', type: 'number', min: 40, max: 240, step: 0.1, value: an.bpm, inputmode: 'decimal', 'aria-label': 'Tempo en BPM' });
  bpmIn.onchange = () => { const v = +bpmIn.value; if (v >= 40 && v <= 240) { an.bpm = v; an.beatSec = 60 / v; an.barSec = 240 / v; an.nBars = Math.ceil((an.duration - an.offset) / an.barSec); song.stretched = {}; drawWave(cv, buf, an); } };
  const half = h('button', { type: 'button', class: 'mini', onclick: () => { bpmIn.value = Math.round(an.bpm / 2 * 10) / 10; bpmIn.onchange(); } }, '÷2');
  const dbl = h('button', { type: 'button', class: 'mini', onclick: () => { bpmIn.value = Math.round(an.bpm * 2 * 10) / 10; bpmIn.onchange(); } }, '×2');
  let taps = [];
  const tap = h('button', { type: 'button', class: 'mini', onclick: () => { const t = performance.now(); taps = taps.filter(x => t - x < 3000); taps.push(t); if (taps.length >= 4) { const d = (taps[taps.length - 1] - taps[0]) / (taps.length - 1); bpmIn.value = Math.round(60000 / d * 10) / 10; bpmIn.onchange(); } } }, 'Tap');
  const chordsLine = h('p', { class: 'chords' }, an.chords.slice(0, 16).map((c, i) => h('span', {}, chordName(c[0]) + (c[1].root !== c[0].root || c[1].q !== c[0].q ? ' · ' + chordName(c[1]) : ''))));
  st.append(
    h('div', { class: 'songhead' }, h('div', {}, h('strong', {}, song.name), h('small', {}, fmt(buf.duration) + ' · ' + (buf.numberOfChannels > 1 ? 'estéreo' : 'mono'))), playerEl(buf, 'original')),
    cv,
    h('div', { class: 'facts' },
      h('label', {}, h('span', {}, 'Tempo'), h('div', { class: 'row' }, bpmIn, half, dbl, tap)),
      h('label', {}, h('span', {}, 'Tonalidad'), keySel),
      h('div', {}, h('span', { class: 'lbl' }, 'Compases'), h('b', {}, String(an.nBars)))),
    h('div', {}, h('span', { class: 'lbl' }, 'Acordes detectados (primeros compases)'), chordsLine),
    ...(buf.numberOfChannels < 2 ? [h('p', { class: 'note' }, 'La canción es mono: la voz no se puede separar bien. Te recomiendo el modo “Sobre la original” o “Instrumental”.')] : []),
  );
  requestAnimationFrame(() => drawWave(cv, buf, an));
  $('#step2').classList.remove('off');
  $('#gen-btn').disabled = false;
}

// voz aislada (cache)
async function getVocals(onp) {
  if (song.vocals) return song.vocals;
  const L = song.buf.getChannelData(0).slice(), R = (song.buf.numberOfChannels > 1 ? song.buf.getChannelData(1) : song.buf.getChannelData(0)).slice();
  song.vocals = await work('isolate', { L, R, sampleRate: song.buf.sampleRate }, onp, [L.buffer, R.buffer]);
  // actividad vocal por compás
  const an = song.an, sr = song.buf.sampleRate, v = song.vocals, e = [];
  for (let b = 0; b < an.nBars; b++) { const a = Math.floor((an.offset + b * an.barSec) * sr), z = Math.min(v.length, Math.floor((an.offset + (b + 1) * an.barSec) * sr)); let s = 0; for (let i = a; i < z; i += 8) s += v[i] * v[i]; e.push(Math.sqrt(s / Math.max(1, (z - a) / 8))); }
  const srt = e.slice().sort((x, y) => x - y), ref = srt[Math.floor(srt.length * 0.9)] || 1;
  song.vocalE = e.map(x => Math.min(1, x / ref));
  return song.vocals;
}
async function getStretched(kind, tempo, semis, onp) {
  const key = kind + ':' + tempo.toFixed(3) + ':' + semis;
  if (song.stretched[key]) return song.stretched[key];
  const sr = song.buf.sampleRate;
  let chans;
  if (kind === 'voz') chans = [(await getVocals(p => onp(p * 0.6, 'Separando tu voz…'))).slice()];
  else chans = [...Array(Math.min(2, song.buf.numberOfChannels))].map((_, i) => song.buf.getChannelData(i).slice());
  let out = chans;
  if (Math.abs(tempo - 1) > 0.001 || semis) out = await work('stretch', { channels: chans, stretch: 1 / tempo, semis }, p => onp(0.6 + p * 0.4, 'Ajustando tempo y tono…'), chans.map(c => c.buffer));
  const b = new AudioBuffer({ numberOfChannels: out.length, length: out[0].length, sampleRate: sr });
  out.forEach((c, i) => b.copyToChannel(c, i));
  return (song.stretched[key] = b);
}

function coverPlan(prop, demo) {
  const an = song.an, tf = prop.tempo, semis = prop.semis;
  const bar = an.barSec / tf, t0 = an.offset / tf, full = an.duration / tf;
  let shift = 0;
  if (demo) { let sb = an.energy.findIndex(e => e > 0.55); sb = Math.max(0, sb - 1); shift = Math.min(sb * bar + t0, Math.max(0, full - 45)); }
  const duration = demo ? Math.min(45, full - shift) : full;
  const tr = (c) => ({ root: ((c.root + semis) % 12 + 12) % 12, q: c.q });
  const plan = {
    bar, t0: t0 - shift, nBars: an.nBars, duration, key: { root: ((an.key.root + semis) % 12 + 12) % 12, mode: an.key.mode },
    chordAt: (i, hh) => tr(an.chords[Math.min(i, an.chords.length - 1)][hh]),
    energy: prop.vocal === 'solo' ? an.energy.map(() => 0) : an.energy,
    vocalAt: song.vocalE ? (t) => song.vocalE[Math.max(0, Math.min(song.vocalE.length - 1, Math.floor((t - (t0 - shift)) / bar)))] : null,
    shift,
  };
  return plan;
}

async function renderCover(prop, card, demo) {
  const onp = (p, msg) => setProg(card, p, msg);
  const sources = [];
  const mixV = +$('#mix-voz').value, mixM = +$('#mix-mus').value;
  let melody = null;
  if (prop.vocal === 'voz' || prop.vocal === 'solo') {
    const b = await getStretched('voz', prop.tempo, prop.semis, (p, m) => onp(p * 0.5, m));
    sources.push({ buffer: b, vocal: true, gain: 1.6 * mixV });
  } else if (prop.vocal === 'original') {
    const b = await getStretched('mix', prop.tempo, prop.semis, (p, m) => onp(p * 0.5, m));
    sources.push({ buffer: b, gain: 0.55 * mixV });
  } else if (prop.vocal === 'ninguna' && prop.arr.melodyInst) {
    await getVocals(p => onp(p * 0.3, 'Separando la voz para seguir la melodía…'));
    if (!song.melody) { onp(0.32, 'Siguiendo la melodía…'); song.melody = await work('melody', { x: song.vocals.slice(), sampleRate: song.buf.sampleRate }, p => onp(0.32 + p * 0.15, 'Siguiendo la melodía…')); }
    melody = song.melody;
  }
  if (prop.vocal === 'ninguna' && !song.vocalE && song.buf.numberOfChannels > 1) await getVocals(p => onp(p * 0.4, 'Buscando los huecos sin voz…'));
  const plan = coverPlan(prop, demo);
  if (melody) {
    const tf = prop.tempo;
    plan.melody = melody.map(n => ({ t: n.t / tf - plan.shift, d: Math.max(0.08, n.d / tf), m: n.m + prop.semis, v: 0.8 })).filter(n => n.t >= 0 && n.t < plan.duration);
  }
  for (const s of sources) { s.offset = plan.shift; }
  const arr = { ...prop.arr, mix: { ...(prop.arr.mix || {}), comp: (prop.arr.mix?.comp ?? 1) * mixM, bass: mixM, drums: mixM, pad: mixM, brass: mixM, lead: mixM, melody: 1 }, bank: prop.arr.bank || $('#bank-pref').value };
  // fuentes: arrancan desplazadas en modo demo
  const srcs = sources.map(s => ({ ...s, at: 0 }));
  return render({ plan, arr, bank, sources: srcs.map(s => ({ ...s })), seed: 7 + prop.tag.length }, (p, m) => onp(0.5 + p * 0.5, m));
}

function setProg(card, p, msg) {
  const pr = $('.prog', card); if (!pr) return;
  pr.hidden = false; $('i', pr).style.width = Math.round(p * 100) + '%'; $('span', pr).textContent = msg || '';
}

let proposals = [];
async function generate(where, list, renderFn) {
  const box = $(where); box.innerHTML = '';
  const cards = list.map(p => { const c = proposalCard(p, renderFn, where); box.append(c); return c; });
  for (let i = 0; i < list.length; i++) await runCard(list[i], cards[i], renderFn);
}
async function runCard(prop, card, renderFn) {
  const btns = $$('button', card); btns.forEach(b => b.disabled = true);
  try {
    const t = performance.now();
    const buf = await renderFn(prop, card);
    prop.buffer = buf;
    $('.prog', card).hidden = true;
    const slot = $('.slot', card); slot.innerHTML = ''; slot.append(playerEl(buf, prop));
    $('.time', card).textContent = 'Creada en ' + Math.round((performance.now() - t) / 100) / 10 + ' s';
    card.classList.add('ready');
  } catch (e) {
    console.error(e); setProg(card, 1, 'Error: ' + e.message);
  }
  btns.forEach(b => b.disabled = false);
}
function proposalCard(prop, renderFn, where) {
  const refineIn = h('input', { type: 'text', placeholder: 'Ej.: más trompetas, más lento, sin batería…', 'aria-label': 'Cómo mejorar esta propuesta' });
  const doRefine = async (text) => {
    if (!text.trim()) { refineIn.focus(); return; }
    const np = refine(prop, text, renderFn === renderCreate ? null : song.an);
    if (renderFn === renderCreate && !np.arr.melodyInst) np.arr.melodyInst = prop.arr.melodyInst;
    const c = proposalCard(np, renderFn, where); card.after(c);
    refineIn.value = '';
    c.scrollIntoView({ behavior: 'smooth', block: 'center' });
    await runCard(np, c, renderFn);
  };
  const card = h('article', { class: 'card' },
    h('header', {}, h('span', { class: 'tag' }, prop.tag), h('div', {}, h('h3', {}, prop.title), h('p', { class: 'why' }, prop.why))),
    h('ul', { class: 'desc' }, prop.desc.map(d => h('li', {}, d))),
    h('div', { class: 'prog', hidden: true }, h('div', { class: 'pbar' }, h('i')), h('span', {}, 'En cola…')),
    h('div', { class: 'slot' }, h('p', { class: 'wait' }, 'En cola…')),
    h('div', { class: 'acts' },
      h('button', { type: 'button', onclick: async (e) => { if (!prop.buffer) return; const b = e.currentTarget; b.disabled = true; const o = b.textContent; try { const blob = await mp3Blob(prop.buffer, p => b.textContent = 'MP3 ' + Math.round(p * 100) + '%'); await saveBlob(blob, safeName((song.name || 'tema') + ' ' + prop.title) + '.mp3'); } finally { b.textContent = o; b.disabled = false; } } }, '⬇ MP3'),
      h('button', { type: 'button', onclick: async () => { if (prop.buffer) await saveBlob(wavBlob(prop.buffer), safeName((song.name || 'tema') + ' ' + prop.title) + '.wav'); } }, '⬇ WAV'),
      h('button', { type: 'button', onclick: async (e) => { if (!prop.buffer) return; const b = e.currentTarget; b.disabled = true; try { const blob = await mp3Blob(prop.buffer, p => b.textContent = 'Guardando ' + Math.round(p * 100) + '%'); await DB.put({ id: Date.now(), name: (song.name && renderFn !== renderCreate ? song.name + ' · ' : '') + prop.title, desc: prop.desc.join(' · '), date: new Date().toLocaleString('es'), blob }); toast('Guardado en “Mis temas”'); } finally { b.textContent = '★ Guardar'; b.disabled = false; } } }, '★ Guardar')),
    h('div', { class: 'refine' },
      h('label', {}, 'Mejorar esta propuesta'),
      h('div', { class: 'row' }, refineIn, h('button', { type: 'button', class: 'gold', onclick: () => doRefine(refineIn.value) }, 'Mejorar')),
      h('div', { class: 'chips small' }, ['más trompetas', 'más lento', 'más rápido', 'sin batería', 'sube un tono', 'más fuerte', 'más suave', 'ambiente de concierto', 'con congas', 'sonido vintage'].map(t => h('button', { type: 'button', class: 'chip', onclick: () => doRefine(t) }, t)))),
    h('small', { class: 'time' }));
  return card;
}

// ================= CREAR =================
async function renderCreate(prop, card) {
  const c = prop.create;
  const plan = makeCreatePlan({ genre: prop.genre, bpm: Math.round(c.bpm * prop.tempo), key: { root: (c.key.root + prop.semis + 12) % 12, mode: c.key.mode }, minutes: c.minutes, seed: c.seed + prop.tag.charCodeAt(0), melodyInst: prop.arr.melodyInst });
  const arr = { ...prop.arr, bank: prop.arr.bank || c.bank };
  return render({ plan, arr, bank, seed: c.seed }, (p, m) => setProg(card, p, m));
}

// ================= SONIDOS =================
let bankRendered = false, padKit = 'acoustic-kit', keyInst = 'piano';
function renderBanks() {
  if (bankRendered) return; bankRendered = true;
  const box = $('#banks');
  const groups = {};
  for (const [k, m] of Object.entries(INSTRUMENTS)) (groups[m.bank] = groups[m.bank] || []).push([k, m]);
  for (const [bk, title, sub] of [['real', 'Banco real', 'Muestras grabadas de instrumentos acústicos de verdad.'], ['original', 'Banco original', 'Sonidos propios de la app, sintetizados en tu teléfono.']]) {
    box.append(h('section', { class: 'bankgrp' }, h('h3', {}, title), h('p', { class: 'note' }, sub),
      h('div', { class: 'insts' }, groups[bk].map(([k, m]) => h('button', { type: 'button', class: 'inst' + (k === keyInst ? ' on' : ''), 'data-inst': k, onclick: (e) => { keyInst = k; $$('.inst').forEach(b => b.classList.toggle('on', b.dataset.inst === k)); $('#kb-name').textContent = m.label; demoInst(k, e.currentTarget); } }, h('b', {}, m.label), h('small', {}, m.cat))))));
  }
  // teclado
  const kb = $('#keyboard');
  for (let m = 48; m <= 72; m++) {
    const black = [1, 3, 6, 8, 10].includes(m % 12);
    const k = h('button', { type: 'button', class: 'key' + (black ? ' black' : ''), 'aria-label': NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1) });
    k.addEventListener('pointerdown', (e) => { e.preventDefault(); playNote(keyInst, m, 1.2); k.classList.add('down'); });
    for (const ev of ['pointerup', 'pointerleave']) k.addEventListener(ev, () => k.classList.remove('down'));
    kb.append(k);
  }
  // pads
  const ks = $('#pad-kit');
  ks.append(...Object.entries(KITS).filter(([k]) => k !== 'Bongos').map(([k, n]) => h('option', { value: k }, n)));
  ks.onchange = () => { padKit = ks.value; };
  const pads = $('#pads');
  const pv = ['kick', 'snare', 'hat', 'ohat', 'clap', 'crash', 'tom1', 'tom3', 'conga_h', 'conga_l', 'bongo_h', 'bongo_l', 'timbal', 'cowbell', 'clave', 'guiro', 'guira', 'maracas', 'shaker', 'tambora', 'kick808', 'rim', 'ride', 'snap'];
  for (const v of pv) {
    const p = h('button', { type: 'button', class: 'pad' }, PERC[v]);
    p.addEventListener('pointerdown', async (e) => { e.preventDefault(); p.classList.add('down'); audio(); const map = await bank.drumMap(padKit, $('#pad-bank').value); playBuf(map[v], 1, 0.9); });
    for (const ev of ['pointerup', 'pointerleave']) p.addEventListener(ev, () => p.classList.remove('down'));
    pads.append(p);
  }
}
function playBuf(buf, rate = 1, gain = 1, when = 0, dur = 0) {
  if (!buf) return; const s = ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate;
  const g = ctx.createGain(); g.gain.value = gain; s.connect(g); g.connect(ctx.destination);
  const t = ctx.currentTime + when; s.start(t);
  if (dur) { g.gain.setValueAtTime(gain, t + dur); g.gain.setTargetAtTime(0, t + dur, 0.08); s.stop(t + dur + 0.5); }
}
async function playNote(inst, m, dur, when = 0) {
  audio(); const list = await bank.loadInstrument(inst); const s = pickSample(list, m);
  playBuf(s.buffer, Math.pow(2, (m - s.midi) / 12), INSTRUMENTS[inst].gain, when, dur);
}
async function demoInst(inst, btn) {
  audio(); btn.classList.add('loading');
  await bank.loadInstrument(inst); btn.classList.remove('loading');
  const base = INSTRUMENTS[inst].cat === 'Bajos' ? 36 : (inst === 'violin' || inst === 'flute' || inst === 'trumpet' ? 67 : 60);
  [0, 4, 7, 12, 7, 4, 0].forEach((iv, i) => playNote(inst, base + iv, 0.35, i * 0.22));
}

// ================= MIS TEMAS =================
async function renderLibrary() {
  const box = $('#lib'); box.innerHTML = '';
  let items = [];
  try { items = (await DB.all()).sort((a, b) => b.id - a.id); } catch (e) { box.append(h('p', { class: 'err' }, 'No se pudo abrir el almacenamiento.')); return; }
  if (!items.length) { box.append(h('p', { class: 'empty' }, 'Aún no guardaste temas. Crea un cover o una canción y pulsa “★ Guardar”.')); return; }
  for (const it of items) {
    const url = URL.createObjectURL(it.blob);
    box.append(h('article', { class: 'card lib' }, h('h3', {}, it.name), h('p', { class: 'why' }, it.date + ' · ' + it.desc),
      h('audio', { controls: true, src: url, preload: 'none' }),
      h('div', { class: 'acts' },
        h('button', { type: 'button', onclick: () => saveBlob(it.blob, safeName(it.name) + '.mp3') }, isNative() ? '⤴ Compartir' : '⬇ Descargar'),
        h('button', { type: 'button', class: 'danger', onclick: async () => { if (confirm('¿Borrar “' + it.name + '”?')) { await DB.del(it.id); renderLibrary(); } } }, 'Borrar'))));
  }
}

// ================= INICIO =================
const COVER_CHIPS = ['Salsa con trompetas y piano montuno', 'Cumbia sonidera con acordeón y güira', 'Balada romántica con violines, suave', 'Bachata con requinto, más rápida', 'Bolero de trío con guitarra y maracas', 'Reggaetón, sube un tono', 'Versión acústica íntima, solo guitarra', 'Merengue bailable con saxo', 'Rock en vivo, potente', 'Lo-fi vintage para relajarse', 'Instrumental con la melodía en saxo', 'Pop moderno, ambiente de concierto'];
const CREATE_CHIPS = ['Cumbia alegre en La menor con acordeón', 'Salsa brava a 190 bpm con trompetas', 'Balada triste con piano y violines', 'Bachata romántica con requinto', 'Reggaetón oscuro con 808', 'Lo-fi relajante con piano eléctrico', 'Bolero con guitarra y flauta', 'Jazz suave con saxo', 'Electrónica bailable 124 bpm', 'Vallenato fiestero con acordeón'];

function init() {
  for (const b of $$('.tabs button')) b.onclick = () => showTab(b.dataset.tab);
  if (isNative()) $('#apk-link').remove();
  for (const b of $$('.subtabs button')) b.onclick = () => { for (const x of $$('.subtabs button')) x.setAttribute('aria-selected', x === b); for (const p of $$('.sub')) p.hidden = p.id !== 'sub-' + b.dataset.sub; };
  initVoz({ $, $$, h, fmt, audio, work, player, playerEl, saveBlob, wavBlob, mp3Blob, DB, toast, safeName, isNative });
  initNeural({ $, $$, h, fmt, audio, work, player, playerEl, saveBlob, wavBlob, mp3Blob, DB, toast, safeName, isNative });
  initSeparar({ $, $$, h, fmt, audio, work, player, playerEl, saveBlob, wavBlob, mp3Blob, DB, toast, safeName, isNative });
  // cargar canción
  const fileIn = $('#file');
  fileIn.onchange = () => fileIn.files[0] && loadSong(fileIn.files[0]);
  const drop = $('#drop');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) loadSong(f); });
  // chips
  const chipBox = (sel, list, input) => $(sel).append(...list.map(t => h('button', { type: 'button', class: 'chip', onclick: () => { input.value = t; input.dispatchEvent(new Event('input')); input.focus(); } }, t)));
  const prompt = $('#prompt'), cprompt = $('#cprompt');
  chipBox('#chips', COVER_CHIPS, prompt);
  chipBox('#cchips', CREATE_CHIPS, cprompt);
  // vista previa de lo que entendió el prompt
  const explain = (text, out, keyRoot) => { const p = parsePrompt(text, { keyRoot }); const bits = []; if (p.genre) bits.push(STYLES[p.genre].name); if (p.add.length) bits.push('+ ' + p.add.map(i => INSTRUMENTS[i].label.toLowerCase()).join(', ')); if (p.addPerc.length) bits.push('+ ' + p.addPerc.join(', ')); if (p.remove.length) bits.push('sin ' + p.remove.join(', ')); if (p.tempo !== 1 || p.bpm) bits.push(p.bpm ? p.bpm + ' BPM' : (p.tempo > 1 ? 'más rápido' : 'más lento') + ' (' + Math.round((p.tempo - 1) * 100) + '%)'); if (p.semis) bits.push((p.semis > 0 ? '+' : '') + p.semis + ' semitonos'); if (p.intensity) bits.push(p.intensity > 0 ? 'más energía' : 'más suave'); if (p.vocal) bits.push({ ninguna: 'instrumental', solo: 'solo voz', original: 'sobre la original', voz: 'con tu voz' }[p.vocal]); if (p.melodyInst) bits.push('melodía: ' + (p.melodyInst === 'auto' ? 'automática' : INSTRUMENTS[p.melodyInst].label.toLowerCase())); if (p.lofi) bits.push('vintage'); if (p.reverb != null) bits.push(p.reverb >= 0.5 ? 'mucho ambiente' : 'ambiente ' + Math.round(p.reverb * 100) + '%'); out.textContent = bits.length ? 'Entendí: ' + bits.join(' · ') : ''; };
  prompt.addEventListener('input', () => explain(prompt.value, $('#understood'), song.an && song.an.key.root));
  cprompt.addEventListener('input', () => { explain(cprompt.value, $('#cunderstood'), null); const p = parsePrompt(cprompt.value); if (p.genre) $('#c-genre').value = p.genre; if (p.bpm) { $('#c-bpm').value = p.bpm; $('#c-bpm-v').textContent = p.bpm; } const km = cprompt.value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').match(/ en (do|re|mi|fa|sol|la|si)( sostenido| bemol)?( mayor| menor)?/); if (km) { const pc = ({ do: 0, re: 2, mi: 4, fa: 5, sol: 7, la: 9, si: 11 }[km[1]] + (km[2] ? (km[2].includes('sost') ? 1 : -1) : 0) + 12) % 12; $('#c-key').value = pc + ':' + (km[3] && km[3].includes('menor') ? 'min' : 'maj'); } });
  // modo de voz
  for (const r of $$('input[name=vocal]')) r.onchange = () => { $('#mix-voz-l').hidden = r.value === 'ninguna' && r.checked; };
  // generar covers
  $('#gen-btn').onclick = async () => {
    if (!song.an) { toast('Primero carga una canción'); return; }
    audio();
    const vocal = $('input[name=vocal]:checked').value;
    proposals = makeProposals(prompt.value, song.an, { vocal });
    const demo = $('#len').value === 'demo';
    $('#results-h').hidden = false;
    $('#gen-btn').disabled = true;
    try { await generate('#results', proposals, (p, c) => renderCover(p, c, demo)); } finally { $('#gen-btn').disabled = false; }
  };
  // crear desde cero
  const gs = $('#c-genre'); gs.append(...Object.entries(STYLES).map(([k, s]) => h('option', { value: k }, s.name)));
  gs.value = 'cumbia';
  gs.onchange = () => { const s = STYLES[gs.value]; const b = Math.round((s.range[0] + s.range[1]) / 2 / (s.range[0] > 150 ? 1 : 1)); $('#c-bpm').value = b; $('#c-bpm-v').textContent = b; };
  const ck = $('#c-key'); ck.append(...NOTE_NAMES.flatMap((n, i) => ['maj', 'min'].map(m => h('option', { value: i + ':' + m }, n + (m === 'min' ? ' menor' : ' mayor')))));
  ck.value = '9:min';
  $('#c-bpm').oninput = () => { $('#c-bpm-v').textContent = $('#c-bpm').value; };
  const cl = $('#c-lead'); cl.append(h('option', { value: 'auto' }, 'Automático según el estilo'), h('option', { value: '' }, 'Sin melodía (solo base)'), ...Object.entries(INSTRUMENTS).filter(([, m]) => m.cat !== 'Bajos').map(([k, m]) => h('option', { value: k }, m.label)));
  $('#c-btn').onclick = async () => {
    audio();
    const [kr, km] = $('#c-key').value.split(':');
    const create = { bpm: +$('#c-bpm').value, key: { root: +kr, mode: km }, minutes: +$('#c-len').value, seed: Math.floor(Math.random() * 1e6), bank: $('#c-bank').value };
    const text = cprompt.value || STYLES[gs.value].name;
    const props = makeProposals(text, null, { defaultGenre: gs.value, vocal: 'ninguna' }).map(p => {
      const lead = $('#c-lead').value;
      p.arr.melodyInst = lead === 'auto' ? (p.arr.melodyInst || (p.arr.lead && p.arr.lead.inst) || 'piano') : (lead || null);
      p.create = create; p.bpm = Math.round(create.bpm * p.tempo);
      p.desc = p.desc.filter(d => !/BPM|instrumental/.test(d)); p.desc.splice(1, 0, p.bpm + ' BPM', NOTE_NAMES[(create.key.root + p.semis + 12) % 12] + (km === 'min' ? ' menor' : ' mayor'));
      if (p.arr.melodyInst) p.desc.push('melodía en ' + INSTRUMENTS[p.arr.melodyInst].label.toLowerCase());
      return p;
    });
    $('#c-btn').disabled = true;
    try { await generate('#cresults', props, renderCreate); } finally { $('#c-btn').disabled = false; }
  };
  window.addEventListener('resize', () => { const cv = $('.wave'); if (cv && song.buf) drawWave(cv, song.buf, song.an); });
  if ('serviceWorker' in navigator && !isNative() && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
  // depuración / pruebas automáticas
  window.__estudio = { song, loadSong, proposals: () => proposals, player };
}
init();
