/* Bancos de sonido.
   REALES: muestras grabadas de instrumentos acústicos (carpeta sonidos/, ver CREDITOS.md).
   ORIGINALES: sonidos propios de la app, sintetizados aquí mismo (no dependen de nadie). */

export const NOTE_PC = { C: 0, Cs: 1, D: 2, Ds: 3, E: 4, F: 5, Fs: 6, G: 7, Gs: 8, A: 9, As: 10, B: 11 };
export const NOTE_NAMES = ['Do', 'Do#', 'Re', 'Mib', 'Mi', 'Fa', 'Fa#', 'Sol', 'Lab', 'La', 'Sib', 'Si'];
export const noteToMidi = (n) => { const m = n.match(/^([A-G]s?)(\d)$/); return NOTE_PC[m[1]] + 12 * (+m[2] + 1); };

// sus: 'decay' = la nota se apaga sola (cuerda pulsada, percutida); 'hold' = sostenida (arco, viento)
export const INSTRUMENTS = {
  piano: { label: 'Piano de cola', bank: 'real', cat: 'Teclados', sus: 'decay', gain: 0.9 },
  'guitar-acoustic': { label: 'Guitarra acústica', bank: 'real', cat: 'Guitarras', sus: 'decay', gain: 1 },
  'guitar-nylon': { label: 'Requinto / guitarra nylon', bank: 'real', cat: 'Guitarras', sus: 'decay', gain: 1 },
  'guitar-electric': { label: 'Guitarra eléctrica', bank: 'real', cat: 'Guitarras', sus: 'decay', gain: 0.8 },
  'bass-electric': { label: 'Bajo eléctrico', bank: 'real', cat: 'Bajos', sus: 'decay', gain: 1.1 },
  contrabass: { label: 'Contrabajo', bank: 'real', cat: 'Bajos', sus: 'decay', gain: 1.1 },
  violin: { label: 'Violines', bank: 'real', cat: 'Cuerdas', sus: 'hold', gain: 0.55 },
  cello: { label: 'Violonchelo', bank: 'real', cat: 'Cuerdas', sus: 'hold', gain: 0.6 },
  harp: { label: 'Arpa', bank: 'real', cat: 'Cuerdas', sus: 'decay', gain: 0.9 },
  trumpet: { label: 'Trompeta', bank: 'real', cat: 'Vientos', sus: 'hold', gain: 0.6 },
  trombone: { label: 'Trombón', bank: 'real', cat: 'Vientos', sus: 'hold', gain: 0.6 },
  saxophone: { label: 'Saxofón', bank: 'real', cat: 'Vientos', sus: 'hold', gain: 0.6 },
  flute: { label: 'Flauta', bank: 'real', cat: 'Vientos', sus: 'hold', gain: 0.6 },
  clarinet: { label: 'Clarinete', bank: 'real', cat: 'Vientos', sus: 'hold', gain: 0.6 },
  harmonium: { label: 'Acordeón (armonio)', bank: 'real', cat: 'Teclados', sus: 'hold', gain: 0.5 },
  organ: { label: 'Órgano', bank: 'real', cat: 'Teclados', sus: 'hold', gain: 0.45 },
  xylophone: { label: 'Marimba / xilófono', bank: 'real', cat: 'Percusión melódica', sus: 'decay', gain: 0.8 },
  // ORIGINALES (sintetizados)
  epiano: { label: 'Piano eléctrico', bank: 'original', cat: 'Teclados', sus: 'decay', gain: 0.8 },
  'synth-pad': { label: 'Colchón sintetizado', bank: 'original', cat: 'Sintes', sus: 'hold', gain: 0.35 },
  'synth-lead': { label: 'Sinte solista', bank: 'original', cat: 'Sintes', sus: 'hold', gain: 0.35 },
  pluck: { label: 'Pluck brillante', bank: 'original', cat: 'Sintes', sus: 'decay', gain: 0.5 },
  'synth-bass': { label: 'Bajo sintetizado', bank: 'original', cat: 'Bajos', sus: 'decay', gain: 0.7 },
  bass808: { label: 'Bajo 808', bank: 'original', cat: 'Bajos', sus: 'decay', gain: 0.9 },
  'synth-strings': { label: 'Cuerdas sintetizadas', bank: 'original', cat: 'Cuerdas', sus: 'hold', gain: 0.35 },
};

export const KITS = {
  'acoustic-kit': 'Batería acústica', LINN: 'Batería LinnDrum (80s)', CR78: 'Caja de ritmos CR-78 (vintage)',
  Kit8: 'Batería pop', breakbeat8: 'Breakbeat (lo-fi)', Techno: 'Electrónica', Bongos: 'Bongós y congas reales',
};

// percusiones disponibles y qué muestra real las representa (si existe)
export const PERC = {
  kick: 'Bombo', snare: 'Caja', hat: 'Hi-hat', ohat: 'Hi-hat abierto', clap: 'Palmas', rim: 'Aro', crash: 'Platillo',
  ride: 'Ride', tom1: 'Tom agudo', tom2: 'Tom medio', tom3: 'Tom grave', conga_h: 'Conga quinto', conga_l: 'Tumbadora',
  bongo_h: 'Bongó macho', bongo_l: 'Bongó hembra', timbal: 'Timbal', cowbell: 'Cencerro', clave: 'Claves',
  guiro: 'Güiro', guira: 'Güira / guacharaca', maracas: 'Maracas', shaker: 'Shaker', tambora: 'Tambora',
  kick808: 'Bombo 808', snap: 'Chasquido',
};
const REAL_LATIN = { bongo_h: 'Bongos/tom1', bongo_l: 'Bongos/snare', conga_h: 'Bongos/kick', conga_l: 'Bongos/tom3' };

export class SoundBank {
  constructor(ctx, base = 'sonidos/') {
    this.ctx = ctx; this.base = base; this.manifest = null;
    this.inst = {}; this.kits = {}; this.synthPerc = null; this.loading = {};
  }
  async init() {
    if (!this.manifest) this.manifest = await (await fetch(this.base + 'manifest.json')).json();
    return this;
  }
  async decode(url) {
    const buf = await (await fetch(url)).arrayBuffer();
    return await this.ctx.decodeAudioData(buf);
  }
  // devuelve [{midi, buffer}] ordenado
  async loadInstrument(name) {
    if (this.inst[name]) return this.inst[name];
    if (this.loading[name]) return this.loading[name];
    const meta = INSTRUMENTS[name];
    const p = (async () => {
      let list;
      if (meta.bank === 'real') {
        await this.init();
        const notes = this.manifest.instrumentos[name];
        list = await Promise.all(notes.map(async n => ({ midi: noteToMidi(n), buffer: await this.decode(`${this.base}${name}/${n}.mp3`) })));
      } else {
        list = [];
        for (const m of [36, 48, 60, 72, 84]) list.push({ midi: m, buffer: await renderSynthNote(name, m) });
      }
      list.sort((a, b) => a.midi - b.midi);
      this.inst[name] = list; return list;
    })();
    this.loading[name] = p;
    return p;
  }
  async loadKit(kit) {
    if (this.kits[kit]) return this.kits[kit];
    await this.init();
    const out = {};
    await Promise.all(this.manifest.kits[kit].map(async f => { out[f === 'hihat' ? 'hat' : f] = await this.decode(`${this.base}kits/${kit}/${f}.mp3`); }));
    this.kits[kit] = out; return out;
  }
  async loadSynthPerc() {
    if (this.synthPerc) return this.synthPerc;
    const out = {};
    for (const k of Object.keys(PERC)) out[k] = await renderSynthPerc(k);
    this.synthPerc = out; return out;
  }
  // mapa de percusión final según la batería y la preferencia de banco
  async drumMap(kit, bank) {
    const synth = await this.loadSynthPerc();
    const map = { ...synth };
    if (bank !== 'original') {
      const k = await this.loadKit(kit);
      for (const v of ['kick', 'snare', 'hat', 'tom1', 'tom2', 'tom3']) if (k[v]) map[v] = k[v];
      const b = await this.loadKit('Bongos');
      for (const [v, path] of Object.entries(REAL_LATIN)) map[v] = b[path.split('/')[1] === 'hihat' ? 'hat' : path.split('/')[1]];
    }
    return map;
  }
}

// elegir la muestra más cercana a la nota
export function pickSample(list, midi) {
  let best = list[0];
  for (const s of list) if (Math.abs(s.midi - midi) < Math.abs(best.midi - midi)) best = s;
  return best;
}

// ============ SÍNTESIS DE SONIDOS ORIGINALES ============
const SR = 44100;
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

async function renderSynthNote(name, midi) {
  const dur = name === 'bass808' ? 2.2 : 3.2;
  const c = new OfflineAudioContext(1, Math.ceil(SR * dur), SR);
  const f = mtof(midi), out = c.createGain(); out.connect(c.destination);
  const env = (g, a, peak, d, s, rel) => { const p = g.gain; p.setValueAtTime(0, 0); p.linearRampToValueAtTime(peak, a); p.setTargetAtTime(peak * s, a, d); p.setTargetAtTime(0, dur - rel, rel / 4); };
  const osc = (type, freq, det = 0) => { const o = c.createOscillator(); o.type = type; o.frequency.value = freq; o.detune.value = det; o.start(0); o.stop(dur); return o; };
  if (name === 'epiano') {
    const car = osc('sine', f), mod = osc('sine', f), mg = c.createGain();
    mg.gain.setValueAtTime(f * 2.2, 0); mg.gain.setTargetAtTime(f * 0.3, 0, 0.25);
    mod.connect(mg); mg.connect(car.frequency);
    const bell = osc('sine', f * 14), bg = c.createGain(); bg.gain.setValueAtTime(0.06, 0); bg.gain.setTargetAtTime(0, 0, 0.05); bell.connect(bg); bg.connect(out);
    const g = c.createGain(); env(g, 0.005, 0.7, 0.9, 0.25, 0.5); car.connect(g); g.connect(out);
  } else if (name === 'synth-pad' || name === 'synth-strings') {
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = name === 'synth-pad' ? 1800 : 3200; lp.Q.value = 0.5;
    const g = c.createGain(); env(g, name === 'synth-pad' ? 0.35 : 0.18, 0.3, 1.5, 0.85, 0.6);
    for (const d of [-12, -4, 5, 11]) osc('sawtooth', f, d).connect(lp);
    if (name === 'synth-pad') { osc('triangle', f / 2).connect(lp); }
    lp.connect(g); g.connect(out);
  } else if (name === 'synth-lead') {
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = Math.min(8000, f * 8);
    const g = c.createGain(); env(g, 0.02, 0.35, 0.6, 0.7, 0.3);
    const o1 = osc('square', f), o2 = osc('sawtooth', f, 7);
    const lfo = osc('sine', 5.5), lg = c.createGain(); lg.gain.setValueAtTime(0, 0); lg.gain.linearRampToValueAtTime(f * 0.006, 0.8); lfo.connect(lg); lg.connect(o1.frequency); lg.connect(o2.frequency);
    o1.connect(lp); o2.connect(lp); lp.connect(g); g.connect(out);
  } else if (name === 'pluck') {
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 4;
    lp.frequency.setValueAtTime(Math.min(12000, f * 16), 0); lp.frequency.setTargetAtTime(f * 1.5, 0, 0.12);
    const g = c.createGain(); env(g, 0.003, 0.5, 0.35, 0.0, 0.2);
    osc('sawtooth', f).connect(lp); osc('square', f, 9).connect(lp); lp.connect(g); g.connect(out);
  } else if (name === 'synth-bass') {
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 6;
    lp.frequency.setValueAtTime(f * 10, 0); lp.frequency.setTargetAtTime(f * 2.5, 0, 0.09);
    const g = c.createGain(); env(g, 0.004, 0.7, 0.5, 0.5, 0.15);
    osc('sawtooth', f).connect(lp); osc('square', f / 2).connect(lp); lp.connect(g); g.connect(out);
  } else if (name === 'bass808') {
    const o = osc('sine', f); o.frequency.setValueAtTime(f * 2.2, 0); o.frequency.exponentialRampToValueAtTime(f, 0.06);
    const sh = c.createWaveShaper(); const cur = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; cur[i] = Math.tanh(2.2 * x); } sh.curve = cur;
    const g = c.createGain(); g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(0.8, 0.004); g.gain.setTargetAtTime(0, 0.1, 0.6);
    o.connect(sh); sh.connect(g); g.connect(out);
  }
  return await c.startRendering();
}

function noiseBuffer(c, dur) {
  const b = c.createBuffer(1, Math.ceil(SR * dur), SR), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
async function renderSynthPerc(k) {
  const dur = ({ crash: 2.5, ride: 1.6, ohat: 0.6, tambora: 0.5, kick808: 1.4, conga_l: 0.6, conga_h: 0.5 })[k] || 0.4;
  const c = new OfflineAudioContext(1, Math.ceil(SR * dur), SR);
  const out = c.createGain(); out.connect(c.destination);
  const noise = (hp, lp, a, decay, peak = 0.8, q = 0.7, type) => {
    const s = c.createBufferSource(); s.buffer = noiseBuffer(c, dur);
    const f1 = c.createBiquadFilter(); f1.type = type || 'highpass'; f1.frequency.value = hp; f1.Q.value = q;
    const f2 = c.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = lp;
    const g = c.createGain(); g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(peak, a); g.gain.setTargetAtTime(0, a, decay);
    s.connect(f1); f1.connect(f2); f2.connect(g); g.connect(out); s.start(0); return g;
  };
  const tone = (type, f0, f1, tDrop, decay, peak = 0.8, start = 0) => {
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, start); o.frequency.exponentialRampToValueAtTime(f1, start + tDrop);
    const g = c.createGain(); g.gain.setValueAtTime(0, start); g.gain.linearRampToValueAtTime(peak, start + 0.002); g.gain.setTargetAtTime(0, start + 0.002, decay);
    o.connect(g); g.connect(out); o.start(start); o.stop(dur); return o;
  };
  switch (k) {
    case 'kick': tone('sine', 150, 48, 0.08, 0.12, 1); noise(1500, 6000, 0.001, 0.005, 0.25); break;
    case 'kick808': tone('sine', 120, 42, 0.12, 0.45, 1); break;
    case 'snare': tone('triangle', 220, 160, 0.05, 0.05, 0.5); noise(1200, 9000, 0.001, 0.07, 0.6); break;
    case 'hat': noise(7000, 14000, 0.001, 0.025, 0.5); break;
    case 'ohat': noise(6500, 14000, 0.001, 0.18, 0.4); break;
    case 'clap': for (const t of [0, 0.011, 0.022]) { const s = c.createBufferSource(); s.buffer = noiseBuffer(c, 0.3); const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1300; f.Q.value = 1.2; const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.9, t + 0.001); g.gain.setTargetAtTime(0, t + 0.001, t === 0.022 ? 0.09 : 0.008); s.connect(f); f.connect(g); g.connect(out); s.start(t); } break;
    case 'snap': noise(2000, 6000, 0.001, 0.02, 0.8, 2, 'bandpass'); break;
    case 'rim': tone('square', 1700, 1600, 0.01, 0.01, 0.4); noise(3000, 8000, 0.001, 0.008, 0.4); break;
    case 'crash': noise(4000, 15000, 0.002, 0.7, 0.35); break;
    case 'ride': noise(6000, 12000, 0.001, 0.4, 0.15); tone('square', 3200, 3150, 0.3, 0.3, 0.05); tone('square', 4580, 4500, 0.3, 0.25, 0.04); break;
    case 'tom1': tone('sine', 300, 200, 0.12, 0.12, 0.9); break;
    case 'tom2': tone('sine', 210, 140, 0.14, 0.15, 0.9); break;
    case 'tom3': tone('sine', 150, 95, 0.16, 0.18, 0.9); break;
    case 'conga_h': tone('sine', 360, 330, 0.03, 0.09, 0.9); noise(800, 4000, 0.001, 0.01, 0.2); break;
    case 'conga_l': tone('sine', 240, 215, 0.04, 0.13, 0.9); noise(600, 3000, 0.001, 0.01, 0.15); break;
    case 'bongo_h': tone('sine', 560, 520, 0.02, 0.05, 0.8); noise(1500, 6000, 0.001, 0.006, 0.25); break;
    case 'bongo_l': tone('sine', 410, 380, 0.02, 0.07, 0.8); noise(1200, 5000, 0.001, 0.006, 0.2); break;
    case 'timbal': tone('triangle', 520, 480, 0.03, 0.08, 0.6); noise(2000, 9000, 0.001, 0.05, 0.35); break;
    case 'cowbell': { const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 800; bp.Q.value = 1.5; const g = c.createGain(); g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(0.7, 0.001); g.gain.setTargetAtTime(0, 0.001, 0.06); for (const f of [562, 845]) { const o = c.createOscillator(); o.type = 'square'; o.frequency.value = f; o.connect(bp); o.start(0); o.stop(dur); } bp.connect(g); g.connect(out); break; }
    case 'clave': tone('sine', 2500, 2450, 0.01, 0.025, 0.8); break;
    case 'guiro': for (let i = 0; i < 9; i++) { const t = i * 0.016; const s = c.createBufferSource(); s.buffer = noiseBuffer(c, 0.05); const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 3500; f.Q.value = 3; const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5, t + 0.002); g.gain.setTargetAtTime(0, t + 0.002, 0.006); s.connect(f); f.connect(g); g.connect(out); s.start(t); } break;
    case 'guira': noise(5000, 12000, 0.004, 0.035, 0.45, 1, 'bandpass'); noise(8000, 14000, 0.002, 0.02, 0.2); break;
    case 'maracas': noise(5000, 11000, 0.006, 0.018, 0.4); break;
    case 'shaker': noise(4500, 10000, 0.012, 0.03, 0.35); break;
    case 'tambora': tone('sine', 180, 110, 0.05, 0.12, 0.9); noise(400, 2500, 0.001, 0.02, 0.3); break;
  }
  return await c.startRendering();
}
