/* Arreglista: convierte un "plan" (tiempo, acordes, energía) en notas tocadas por instrumentos reales/originales
   según el estilo musical, y lo mezcla en un OfflineAudioContext. */
import { INSTRUMENTS, pickSample } from './sounds.js';

export function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

const VEL = { X: 1, x: 0.8, o: 0.55, '.': 0.3 };
// [voz, patrón 16 ó 32 pasos, energía mínima, ganancia, energía máxima]
const L = (v, p, e = 0, g = 1, emax = 9) => ({ v, p, e, g, emax });

export const STYLES = {
  salsa: {
    name: 'Salsa', range: [165, 215], kit: 'acoustic-kit', reverb: 0.22, crash: true,
    drums: [L('clave', '----x---x-------x-----x-----x---', 0.2, 0.45), L('cowbell', 'X---x---X---x---', 0.6, 0.45), L('bongo_h', 'x-o-x-o-x-o-x-o-', 0.15, 0.5, 0.6), L('bongo_l', '------x-------x-', 0.15, 0.5, 0.6),
      L('conga_h', '----X-------.---', 0.15, 0.7), L('conga_l', '-.------.---x-x-', 0.15, 0.75), L('maracas', 'x.x.x.x.x.x.x.x.', 0.3, 0.3), L('timbal', 'x-x-x-xx-x-xx-x-', 0.8, 0.25)],
    comp: [{ inst: 'piano', pat: 'montuno', g: 0.75, e: 0.05 }], bass: { inst: 'bass-electric', pat: 'tumbao' },
    brass: { inst: ['trumpet', 'trombone'], pat: 'mambo', e: 0.62 }, lead: { inst: 'trumpet' }, pad: null,
  },
  cumbia: {
    name: 'Cumbia', range: [82, 112], kit: 'acoustic-kit', reverb: 0.2, crash: true,
    drums: [L('guira', 'X-xxX-xxX-xxX-xx', 0.08, 0.4), L('kick', 'x-------x-------', 0.3, 0.8), L('rim', '----x-------x---', 0.45, 0.4),
      L('conga_l', '------X-------X-', 0.2, 0.7), L('conga_h', 'x---x-.-x---x-.-', 0.2, 0.5), L('cowbell', '--x---x---x---x-', 0.72, 0.25)],
    comp: [{ inst: 'harmonium', pat: 'offbeat', g: 0.55, e: 0.05 }, { inst: 'guitar-nylon', pat: 'arpegio8', g: 0.4, e: 0.45 }], bass: { inst: 'bass-electric', pat: 'cumbia' },
    brass: null, lead: { inst: 'harmonium' }, pad: null,
  },
  balada: {
    name: 'Balada', range: [56, 92], kit: 'Kit8', reverb: 0.38, crash: true,
    drums: [L('kick', 'x---------x-----', 0.45, 0.8), L('rim', '----x-------x---', 0.4, 0.4, 0.62), L('snare', '----x-------x---', 0.62, 0.7), L('hat', 'x-x-x-x-x-x-x-x-', 0.55, 0.25)],
    comp: [{ inst: 'piano', pat: 'arpegio8', g: 0.75, e: 0 }], bass: { inst: 'bass-electric', pat: 'root13', e: 0.2 },
    pad: { inst: ['violin', 'cello'], e: 0.3 }, brass: null, lead: { inst: 'violin' },
  },
  bolero: {
    name: 'Bolero', range: [56, 92], kit: 'acoustic-kit', reverb: 0.3,
    drums: [L('bongo_h', 'x-o-x-o-x-o-x-o-', 0.1, 0.45), L('bongo_l', '------x-------x-', 0.1, 0.5), L('maracas', 'x-x-x-x-x-x-x-x-', 0.15, 0.3), L('clave', 'x--x--x---x-x---', 0.4, 0.25)],
    comp: [{ inst: 'guitar-nylon', pat: 'arpegio16', g: 0.75, e: 0 }], bass: { inst: 'contrabass', pat: 'bolero', e: 0.15 },
    pad: { inst: ['violin'], e: 0.5 }, brass: null, lead: { inst: 'guitar-nylon' },
  },
  bachata: {
    name: 'Bachata', range: [112, 142], kit: 'acoustic-kit', reverb: 0.2,
    drums: [L('guira', 'X-x-X-x-X-x-X-xx', 0.08, 0.4), L('bongo_h', 'x-oox-o-x-oox-o-', 0.15, 0.5, 0.7), L('bongo_l', '------x-------x-', 0.15, 0.5, 0.7), L('kick', 'x-------x-------', 0.7, 0.6), L('conga_l', '------x---x---x-', 0.7, 0.6)],
    comp: [{ inst: 'guitar-nylon', pat: 'requinto', g: 0.75, e: 0 }, { inst: 'guitar-acoustic', pat: 'offbeat', g: 0.45, e: 0.3 }], bass: { inst: 'bass-electric', pat: 'bachata' },
    pad: null, brass: null, lead: { inst: 'guitar-nylon' },
  },
  merengue: {
    name: 'Merengue', range: [118, 165], kit: 'acoustic-kit', reverb: 0.18, crash: true,
    drums: [L('tambora', 'X--xx-x-X--xx-x-', 0.1, 0.8), L('guira', 'X-xxX-xxX-xxX-xx', 0.08, 0.45), L('conga_h', '----x-------x---', 0.3, 0.6), L('kick', 'x---x---x---x---', 0.75, 0.5)],
    comp: [{ inst: 'piano', pat: 'offbeat8', g: 0.6, e: 0.05 }], bass: { inst: 'bass-electric', pat: 'merengue' },
    brass: { inst: ['saxophone', 'trumpet'], pat: 'mambo', e: 0.6 }, lead: { inst: 'saxophone' }, pad: null,
  },
  vallenato: {
    name: 'Vallenato', range: [88, 130], kit: 'acoustic-kit', reverb: 0.16,
    drums: [L('guira', 'X-xxX-xxX-xxX-xx', 0.05, 0.45), L('conga_h', 'X-x-X-xxX-x-X-xx', 0.15, 0.45), L('conga_l', '------x-------x-', 0.25, 0.6), L('kick', 'x-------x-------', 0.6, 0.6)],
    comp: [{ inst: 'harmonium', pat: 'offbeat', g: 0.55, e: 0 }, { inst: 'guitar-acoustic', pat: 'strumPop', g: 0.35, e: 0.4 }], bass: { inst: 'bass-electric', pat: 'vallenato' },
    pad: null, brass: null, lead: { inst: 'harmonium' },
  },
  reggaeton: {
    name: 'Reggaetón', range: [84, 106], kit: 'Techno', reverb: 0.15, bank: 'original',
    drums: [L('kick808', 'x---x---x---x---', 0.2, 0.9), L('snare', '---x--x----x--x-', 0.2, 0.7), L('clap', '---x--x----x--x-', 0.65, 0.35), L('hat', 'x-x-x-x-x-x-x-x-', 0.45, 0.2), L('shaker', 'x.x.x.x.x.x.x.x.', 0.7, 0.2)],
    comp: [{ inst: 'pluck', pat: 'reggaeton', g: 0.5, e: 0 }], bass: { inst: 'bass808', pat: 'dembow808' },
    pad: { inst: ['synth-pad'], e: 0.25 }, brass: null, lead: { inst: 'synth-lead' },
  },
  pop: {
    name: 'Pop', range: [88, 132], kit: 'Kit8', reverb: 0.25, crash: true,
    drums: [L('kick', 'x-------x-x-----', 0.3, 0.85), L('snare', '----x-------x---', 0.35, 0.75), L('hat', 'x-x-x-x-x-x-x-x-', 0.3, 0.28), L('clap', '----x-------x---', 0.8, 0.25), L('shaker', 'x.x.x.x.x.x.x.x.', 0.15, 0.2, 0.35)],
    comp: [{ inst: 'guitar-acoustic', pat: 'strumPop', g: 0.55, e: 0 }, { inst: 'piano', pat: 'block', g: 0.45, e: 0.55 }], bass: { inst: 'bass-electric', pat: 'pop', e: 0.2 },
    pad: { inst: ['synth-strings'], e: 0.7 }, brass: null, lead: { inst: 'synth-lead' },
  },
  rock: {
    name: 'Rock', range: [96, 156], kit: 'acoustic-kit', reverb: 0.2, crash: true,
    drums: [L('kick', 'x-----x-x-------', 0.2, 0.95), L('snare', '----x-------x---', 0.25, 0.85), L('hat', 'x-x-x-x-x-x-x-x-', 0.2, 0.3, 0.8), L('ride', 'x-x-x-x-x-x-x-x-', 0.8, 0.25)],
    comp: [{ inst: 'guitar-electric', pat: 'power8', g: 0.6, e: 0 }], bass: { inst: 'bass-electric', pat: 'eighths' },
    pad: { inst: ['organ'], e: 0.75 }, brass: null, lead: { inst: 'guitar-electric' },
  },
  acustico: {
    name: 'Acústico', range: [66, 124], kit: 'acoustic-kit', reverb: 0.25,
    drums: [L('kick', 'x-----x---x-----', 0.35, 0.55), L('snap', '----x-------x---', 0.35, 0.4), L('shaker', 'x.x.x.x.x.x.x.x.', 0.2, 0.25)],
    comp: [{ inst: 'guitar-acoustic', pat: 'fingerpick', g: 0.8, e: 0 }], bass: { inst: 'contrabass', pat: 'root13', e: 0.3 },
    pad: { inst: ['cello'], e: 0.6 }, brass: null, lead: { inst: 'flute' },
  },
  lofi: {
    name: 'Lo-fi', range: [68, 96], kit: 'breakbeat8', reverb: 0.3, swing16: 0.14, lofi: true,
    drums: [L('kick', 'x-----x---x-----', 0.1, 0.85), L('snare', '----x-------x---', 0.1, 0.7), L('hat', 'x-x-x-x-x-xxx-x-', 0.2, 0.3)],
    comp: [{ inst: 'epiano', pat: 'block7', g: 0.6, e: 0 }], bass: { inst: 'contrabass', pat: 'root13' },
    pad: null, brass: null, lead: { inst: 'flute' },
  },
  electronica: {
    name: 'Electrónica', range: [116, 132], kit: 'Techno', reverb: 0.25, bank: 'original', crash: true,
    drums: [L('kick', 'x---x---x---x---', 0.25, 0.95), L('clap', '----x-------x---', 0.3, 0.55), L('ohat', '--x---x---x---x-', 0.35, 0.3), L('hat', 'xxxxxxxxxxxxxxxx', 0.65, 0.12)],
    comp: [{ inst: 'pluck', pat: 'arp16', g: 0.4, e: 0.1 }], bass: { inst: 'synth-bass', pat: 'offbeat' },
    pad: { inst: ['synth-pad'], e: 0 }, brass: null, lead: { inst: 'synth-lead' },
  },
  jazz: {
    name: 'Jazz', range: [96, 190], kit: 'acoustic-kit', reverb: 0.25, swing8: 0.33,
    drums: [L('ride', 'x---x-x-x---x-x-', 0.05, 0.4), L('hat', '----x-------x---', 0.1, 0.35), L('kick', 'x---x---x---x---', 0.5, 0.15)],
    comp: [{ inst: 'piano', pat: 'charleston', g: 0.6, e: 0 }], bass: { inst: 'contrabass', pat: 'walking' },
    pad: null, brass: null, lead: { inst: 'saxophone' },
  },
};

// percusiones que se pueden añadir por prompt
export const PERC_LINES = {
  congas: [L('conga_h', '----X-------.---', 0, 0.7), L('conga_l', '------x-x---x-x-', 0, 0.7)],
  bongos: [L('bongo_h', 'x-o-x-o-x-o-x-o-', 0, 0.45), L('bongo_l', '------x-------x-', 0, 0.5)],
  guiro: [L('guiro', 'x---x-x-x---x-x-', 0, 0.35)], guira: [L('guira', 'X-xxX-xxX-xxX-xx', 0, 0.4)],
  maracas: [L('maracas', 'x.x.x.x.x.x.x.x.', 0, 0.3)], cowbell: [L('cowbell', 'X---x---X---x---', 0, 0.4)],
  clave: [L('clave', '----x---x-------x-----x-----x---', 0, 0.45)], shaker: [L('shaker', 'x.x.x.x.x.x.x.x.', 0, 0.25)],
  timbal: [L('timbal', 'x-x-x-xx-x-xx-x-', 0, 0.3)], palmas: [L('clap', '----x-------x---', 0, 0.5)],
  cajon: [L('kick', 'x-----x---x-----', 0, 0.5), L('snap', '----x-------x---', 0, 0.45)],
  bateria: [L('kick', 'x-------x-x-----', 0, 0.85), L('snare', '----x-------x---', 0, 0.75), L('hat', 'x-x-x-x-x-x-x-x-', 0, 0.28)],
};

// ---------- armonía ----------
const chordPcs = (ch, ext) => { const pcs = [0, ch.q === 'min' ? 3 : 4, 7]; if (ext) pcs.push(ch.q === 'min' ? 10 : 11); return pcs.map(x => (ch.root + x) % 12); };
export function voicing(ch, center, ext) { return chordPcs(ch, ext).map(pc => (center - 6) + ((pc - (center - 6)) % 12 + 12) % 12).sort((a, b) => a - b); }
const inRange = (pc, low) => low + ((pc - low) % 12 + 12) % 12;
const bassOf = (ch, low = 36) => inRange(ch.root, low);
const fifthOf = (ch, low = 36) => inRange((ch.root + 7) % 12, low);
export function scaleOf(key) { const iv = key.mode === 'min' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]; return iv.map(i => (key.root + i) % 12); }

// ---------- generadores por rol ----------
const COMP = {
  montuno(c) { const pat = [[0, 'L'], [3, 'H'], [6, 'L'], [8, 'H'], [10, 'L'], [11, 'H'], [14, 'H']];
    for (const [s, w] of pat) { const ch = c.chord(s), v = voicing(ch, 67); const notes = w === 'L' ? [v[0], v[0] + 12] : [v[1], v[2], v[1] + 12]; c.notes(notes, s, 1.6, w === 'H' ? 0.75 : 0.65); } },
  arpegio8(c) { for (let s = 0; s < 16; s += 2) { const ch = c.chord(s), v = voicing(ch, 62), order = [0, 1, 2, 3, 2, 1, 0, 1]; const i = order[s / 2]; const m = i === 3 ? v[0] + 12 : v[i]; c.note(m, s, 4, s % 8 === 0 ? 0.75 : 0.55); if (s % 8 === 0) c.note(bassOf(ch, 43), s, 8, 0.5); } },
  arpegio16(c) { const seq = [0, 2, 1, 2, 3, 2, 1, 2]; for (let s = 0; s < 16; s++) { if (s % 2 && c.e < 0.5) continue; const ch = c.chord(s), v = voicing(ch, 64); const i = seq[s % 8]; c.note(i === 3 ? v[0] + 12 : v[i], s, 3, s % 4 === 0 ? 0.7 : 0.45); if (s % 8 === 0) c.note(bassOf(ch, 40), s, 8, 0.55); } },
  requinto(c) { const seq = [[0, 0], [2, 2], [3, 1], [4, 2], [6, 3], [7, 2], [8, 0], [10, 2], [11, 1], [12, 2], [14, 3], [15, 1]]; for (const [s, i] of seq) { const ch = c.chord(s), v = voicing(ch, 69); c.note(i === 3 ? v[0] + 12 : v[i], s, 2, s % 4 === 0 ? 0.7 : 0.5); } },
  fingerpick(c) { for (let s = 0; s < 16; s += 2) { const ch = c.chord(s), v = voicing(ch, 62); if (s % 8 === 0) c.note(bassOf(ch, 40), s, 6, 0.7); else if (s % 8 === 4) c.note(fifthOf(ch, 43), s, 4, 0.55); c.note(v[(s / 2) % 3], s + (s % 4 ? 0 : 0.0), 3, 0.45 + 0.1 * (s % 4 === 0)); } },
  offbeat(c) { for (const s of [2, 6, 10, 14]) c.notes(voicing(c.chord(s), 66), s, 1.4, 0.6); if (c.e > 0.5) for (const s of [0, 8]) c.note(voicing(c.chord(s), 66)[2] + 12, s, 1, 0.35); },
  offbeat8(c) { for (const s of [2, 6, 10, 14]) c.notes(voicing(c.chord(s), 67), s, 1, 0.6); for (const s of [3, 11]) if (c.e > 0.5) c.notes(voicing(c.chord(s), 67), s, 1, 0.4); },
  strumPop(c) { const pat = [[0, 1, 'd'], [4, 0.6, 'd'], [6, 0.55, 'u'], [10, 0.6, 'u'], [12, 0.75, 'd'], [14, 0.55, 'u']]; for (const [s, v, dir] of pat) c.strum(voicing(c.chord(s), 60).concat([bassOf(c.chord(s), 40)]), s, s === 14 ? 2 : (s === 0 ? 4 : 2), v, dir); },
  power8(c) { for (let s = 0; s < 16; s += 2) { const ch = c.chord(s), r = bassOf(ch, 40); c.notes([r, r + 7, r + 12], s, c.e > 0.7 ? 2 : 1.2, s % 8 === 0 ? 0.85 : 0.6); } },
  block(c) { for (const s of [0, 8]) c.notes(voicing(c.chord(s), 64), s, 7.5, 0.6); },
  block7(c) { for (const s of [0, 8]) c.notes(voicing(c.chord(s), 62, 7), s + (c.r() < 0.5 ? 0 : 0.5), 7, 0.55); if (c.e > 0.5) c.notes(voicing(c.chord(6), 62, 7), 6, 1.5, 0.35); },
  charleston(c) { c.notes(voicing(c.chord(0), 62, 7), 0, 2, 0.6); c.notes(voicing(c.chord(6), 62, 7), 6, 2, 0.5); if (c.e > 0.5) c.notes(voicing(c.chord(12), 62, 7), 12, 1, 0.4); },
  reggaeton(c) { for (const s of [0, 3, 6, 8, 11, 14]) c.notes(voicing(c.chord(s), 69), s, 1.5, s % 8 === 0 ? 0.7 : 0.5); },
  arp16(c) { for (let s = 0; s < 16; s++) { const v = voicing(c.chord(s), 72); c.note(v[s % 3] + (s % 6 > 2 ? 12 : 0), s, 1, s % 4 === 0 ? 0.6 : 0.4); } },
  pad(c) { const half = c.stepDur * 8 > 2.4; for (const s of half ? [0, 8] : [0]) c.notes(voicing(c.chord(s), 64), s, half ? 8 : 16, 0.5); },
};
const BASS = {
  root13(c) { c.note(bassOf(c.chord(0)), 0, 7.5, 0.8); c.note(c.e > 0.5 ? fifthOf(c.chord(8)) : bassOf(c.chord(8)), 8, 7.5, 0.7); },
  tumbao(c) { const now = c.chord(6), next = c.chord(16); c.note(fifthOf(now), 6, 5.5, 0.8); c.note(bassOf(next), 12, 6, 0.85); },
  cumbia(c) { c.note(bassOf(c.chord(0)), 0, 3.5, 0.85); c.note(fifthOf(c.chord(8)), 8, 3.5, 0.75); if (c.e > 0.45) { c.note(bassOf(c.chord(4)) + 12, 6, 1.5, 0.5); c.note(bassOf(c.chord(12)), 12, 1.5, 0.6); } },
  bolero(c) { c.note(bassOf(c.chord(0)), 0, 5.5, 0.8); c.note(fifthOf(c.chord(6)), 6, 2, 0.55); c.note(bassOf(c.chord(8)), 8, 6, 0.7); },
  bachata(c) { const a = c.chord(0), b = c.chord(8); c.note(bassOf(a), 0, 3, 0.85); c.note(fifthOf(a), 6, 1.5, 0.6); c.note(bassOf(b), 8, 3, 0.8); c.note(fifthOf(b), 14, 1.5, 0.6); },
  merengue(c) { for (const s of [0, 4, 8, 12]) c.note(s % 8 ? fifthOf(c.chord(s)) : bassOf(c.chord(s)), s, 3, 0.8); },
  vallenato(c) { const a = c.chord(0), b = c.chord(8); c.note(bassOf(a), 0, 2, 0.85); c.note(fifthOf(a), 6, 2, 0.6); c.note(bassOf(b), 8, 2, 0.8); c.note(fifthOf(b), 14, 2, 0.6); },
  dembow808(c) { c.note(bassOf(c.chord(0), 31), 0, 6, 0.9); c.note(bassOf(c.chord(8), 31), 8, 5, 0.85); if (c.e > 0.5) c.note(bassOf(c.chord(14), 31), 14, 2, 0.6); },
  pop(c) { const a = c.chord(0), b = c.chord(8); c.note(bassOf(a), 0, 5.5, 0.85); c.note(bassOf(a), 6, 1.5, 0.6); c.note(bassOf(b), 8, 5.5, 0.8); if (c.e > 0.6) c.note(bassOf(b), 14, 1.5, 0.6); },
  eighths(c) { for (let s = 0; s < 16; s += 2) c.note(bassOf(c.chord(s)), s, 1.8, s % 8 === 0 ? 0.9 : 0.7); },
  offbeat(c) { for (const s of [2, 6, 10, 14]) c.note(bassOf(c.chord(s)), s, 1.6, 0.85); },
  walking(c) { const ch = c.chord(0), nx = c.chord(16), r = bassOf(ch, 33); const sc = [r, r + (ch.q === 'min' ? 3 : 4), r + 7]; const target = bassOf(nx, 33);
    const line = [r, c.r() < 0.5 ? sc[1] : r + 2, sc[2], target + (c.r() < 0.5 ? -1 : 1)]; line.forEach((m, i) => c.note(m, i * 4, 3.6, 0.75)); },
};

const BRASS = {
  mambo(c) { if (c.phrase % 4 === 3) { for (const s of [0, 3, 6, 10]) c.notes(voicing(c.chord(s), 70).slice(-2), s, 1.3, 0.75); }
    else if (c.phrase % 4 === 1 && c.e > 0.75) { for (const s of [6, 14]) c.notes(voicing(c.chord(s), 70).slice(-2), s, 1.5, 0.7); } },
};

// ---------- motor ----------
export function buildEvents(plan, arr, seed = 1) {
  const r = rng(seed), ev = [];
  const style = STYLES[arr.genre] || STYLES.pop;
  const planBpm = 240 / plan.bar;
  // ajustar la rejilla del estilo (doble o mitad de tiempo) a su rango natural
  let k = 1; const mid = (style.range[0] + style.range[1]) / 2;
  if (planBpm * 2 <= style.range[1] + 10 && Math.abs(planBpm * 2 - mid) < Math.abs(planBpm - mid)) k = 2;
  else if (planBpm / 2 >= style.range[0] - 10 && Math.abs(planBpm / 2 - mid) < Math.abs(planBpm - mid)) k = 0.5;
  const pb = plan.bar / k, stepDur = pb / 16;
  const nPB = Math.ceil(plan.nBars * k);
  const intensity = arr.intensity || 0;
  const chordAtTime = (t) => {
    const x = (t - plan.t0) / plan.bar; let i = Math.floor(x + 1e-6); i = Math.max(0, Math.min(plan.nBars - 1, i));
    const h = (x - i) >= 0.5 - 1e-6 ? 1 : 0; return plan.chordAt(i, h);
  };
  const energyAt = (t) => { const i = Math.max(0, Math.min(plan.nBars - 1, Math.floor((t - plan.t0) / plan.bar + 1e-6))); return plan.energy[i]; };
  const swing = (s) => {
    let d = 0;
    if (style.swing16 && (Math.round(s) % 2 === 1)) d += style.swing16 * stepDur;
    if (style.swing8 && (Math.round(s) % 4 === 2)) d += style.swing8 * stepDur * 2;
    return d;
  };
  const removed = new Set(arr.remove || []);
  const mixOf = (role) => (arr.mix && arr.mix[role] != null ? arr.mix[role] : 1);

  for (let p = 0; p < nPB; p++) {
    const t = plan.t0 + p * pb;
    if (t >= plan.duration) break;
    const e0 = energyAt(t + 0.01);
    if (e0 <= 0) continue; // silencio en la original → silencio en el arreglo
    const e = Math.max(0.02, Math.min(1, e0 + intensity));
    const T = (s) => t + s * stepDur + swing(s);
    const mk = (role, inst) => {
      const c = {
        e, r, phrase: p, stepDur,
        chord: (s) => chordAtTime(t + s * stepDur + 0.005),
        note: (m, s, len, v) => ev.push({ role, inst, m, t: T(s) + (r() - 0.5) * 0.008, d: len * stepDur, v: v * (0.92 + r() * 0.16) }),
        notes: (ms, s, len, v) => ms.forEach(m => c.note(m, s, len, v * 0.85)),
        strum: (ms, s, len, v, dir) => { const arr2 = ms.slice().sort((a, b) => dir === 'u' ? b - a : a - b); arr2.forEach((m, i) => ev.push({ role, inst, m, t: T(s) + i * 0.012, d: len * stepDur, v: v * 0.7 })); },
      };
      return c;
    };
    // percusión
    const lines = (style.drums || []).concat(arr.addPerc || []);
    if (!removed.has('drums')) for (const ln of lines) {
      if (e < ln.e || e > ln.emax) continue;
      if (removed.has(ln.v)) continue;
      const len = ln.p.length, off = len === 32 ? (p % 2) * 16 : 0;
      for (let s = 0; s < 16; s++) {
        const ch = ln.p[off + s], v = VEL[ch]; if (!v) continue;
        ev.push({ role: 'drums', drum: ln.v, t: T(s) + (r() - 0.5) * 0.006, v: v * ln.g * (0.9 + r() * 0.2) });
      }
    }
    // remates y platillo cada 8 compases
    if (!removed.has('drums') && !removed.has('crash') && style.crash && e > 0.55 && p % 8 === 0 && p > 0) ev.push({ role: 'drums', drum: 'crash', t: T(0), v: 0.5 });
    if (!removed.has('drums') && e > 0.45 && p % 8 === 7) {
      const fill = arr.genre === 'salsa' || arr.genre === 'merengue' ? 'timbal' : (['cumbia', 'vallenato', 'bachata', 'bolero'].includes(arr.genre) ? 'conga_h' : 'tom2');
      for (const s of [12, 13, 14, 15]) if (!removed.has(fill)) ev.push({ role: 'drums', drum: s < 14 ? fill : (fill === 'tom2' ? 'tom3' : 'conga_l'), t: T(s), v: 0.6 + 0.1 * (s - 12) });
    }
    // armonía
    for (const cp of (arr.comp || style.comp)) {
      if (removed.has(cp.inst) || e < (cp.e || 0)) continue;
      const fn = COMP[cp.pat] || COMP.block; fn(mk('comp:' + cp.inst, cp.inst));
    }
    // bajo
    const bs = arr.bass || style.bass;
    if (bs && !removed.has('bass') && !removed.has(bs.inst) && e >= (bs.e || 0)) (BASS[bs.pat] || BASS.root13)(mk('bass', bs.inst));
    // colchón
    const pad = arr.pad !== undefined ? arr.pad : style.pad;
    if (pad && e >= (pad.e || 0)) for (const inst of pad.inst) if (!removed.has(inst) && !removed.has('pad')) COMP.pad(mk('pad:' + inst, inst));
    // metales
    const br = arr.brass !== undefined ? arr.brass : style.brass;
    if (br && e >= (br.e || 0)) for (const inst of br.inst) if (!removed.has(inst) && !removed.has('brass')) (BRASS[br.pat] || BRASS.mambo)(mk('brass', inst));
    // adornos del solista en los huecos sin voz y finales de frase
    const lead = arr.lead !== undefined ? arr.lead : style.lead;
    if (lead && lead.inst && !removed.has(lead.inst) && !removed.has('lead') && arr.fills !== false && e > 0.15) {
      const vb = plan.vocalAt ? plan.vocalAt(t + pb / 2) : 1;
      const c = mk('lead', lead.inst);
      if (!plan.melody && vb < 0.25 && p % 2 === 0) phraseMelody(c, plan.key, 0, 32, r);
      else if (p % 4 === 3 && vb < 0.5) phraseMelody(c, plan.key, 10, 6, r);
    }
  }
  // melodía (seguida de la voz o compuesta)
  if (plan.melody && arr.melodyInst && !removed.has('melody')) {
    for (const n of plan.melody) ev.push({ role: 'melody', inst: arr.melodyInst, m: n.m, t: n.t, d: n.d, v: n.v || 0.8 });
  }
  return { events: ev, k, pb };
}

// pequeña frase melódica sobre la escala
function phraseMelody(c, key, startStep, nSteps, r) {
  const sc = scaleOf(key);
  let m = 72 + ((sc[0] - 0) % 12); if (m > 79) m -= 12;
  const pool = []; for (let o = 60; o < 88; o++) if (sc.includes(o % 12)) pool.push(o);
  let idx = pool.indexOf(pool.reduce((a, b) => Math.abs(b - m) < Math.abs(a - m) ? b : a));
  for (let s = startStep; s < startStep + nSteps; s += (r() < 0.6 ? 2 : 4)) {
    const ch = c.chord(s), tones = voicing(ch, 72).map(x => x % 12);
    idx = Math.max(0, Math.min(pool.length - 1, idx + Math.round((r() - 0.5) * 4)));
    if (s % 4 === 0) { // tiempo fuerte → nota del acorde
      let best = idx; for (let d = 0; d < 3; d++) { if (tones.includes(pool[idx + d] % 12)) { best = idx + d; break; } if (idx - d >= 0 && tones.includes(pool[idx - d] % 12)) { best = idx - d; break; } } idx = Math.min(best, pool.length - 1);
    }
    if (r() < 0.15) continue;
    c.note(pool[idx], s, 1.8, 0.65);
  }
}

// ---------- render ----------
function reverbIR(ctx, seconds, decay) {
  const len = Math.floor(ctx.sampleRate * seconds), b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay); }
  return b;
}
const PAN = { bass: 0, drums: 0, lead: 0.15, melody: 0, brass: 0.25 };
const ROLE_GAIN = { drums: 0.8, bass: 0.95, comp: 0.62, pad: 0.42, brass: 0.5, lead: 0.5, melody: 0.62 };

export async function render(opts, onProgress) {
  const { plan, arr, bank, sources = [], sampleRate = 44100, seed = 1 } = opts;
  const style = STYLES[arr.genre] || STYLES.pop;
  const { events } = buildEvents(plan, arr, seed);
  onProgress && onProgress(0.05, 'Cargando instrumentos…');
  const insts = new Set(events.filter(e => e.inst).map(e => e.inst));
  const lib = {};
  await Promise.all([...insts].map(async i => { lib[i] = await bank.loadInstrument(i); }));
  const drums = await bank.drumMap(arr.kit || style.kit, arr.bank || style.bank || 'mixto');
  const len = Math.ceil((plan.duration + 2.5) * sampleRate);
  const ctx = new OfflineAudioContext(2, len, sampleRate);
  // cadena maestra
  const master = ctx.createGain();
  const low = ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 110; low.gain.value = arr.bassBoost || 0;
  const high = ctx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 6000; high.gain.value = arr.bright || 0;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.2; comp.knee.value = 8;
  master.connect(low); low.connect(high);
  let tail = high;
  if (arr.lofi || style.lofi) {
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 4200; lp.Q.value = 0.3;
    const sat = ctx.createWaveShaper(); const cv = new Float32Array(2048); for (let i = 0; i < 2048; i++) { const x = i / 1024 - 1; cv[i] = Math.tanh(1.6 * x) / Math.tanh(1.6); } sat.curve = cv;
    tail.connect(lp); lp.connect(sat); tail = sat;
    // crujido de vinilo
    const nb = ctx.createBuffer(1, sampleRate * 2, sampleRate), d = nb.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() < 0.0009 ? (Math.random() - 0.5) * 0.6 : 0) + (Math.random() - 0.5) * 0.004;
    const ns = ctx.createBufferSource(); ns.buffer = nb; ns.loop = true; const ng = ctx.createGain(); ng.gain.value = 0.5; ns.connect(ng); ng.connect(comp); ns.start(0);
  }
  tail.connect(comp);
  const out = ctx.createGain(); comp.connect(out); out.connect(ctx.destination);
  // fundidos
  const fadeIn = arr.fadeIn || 0, endT = plan.duration;
  out.gain.setValueAtTime(fadeIn ? 0 : 1, 0); if (fadeIn) out.gain.linearRampToValueAtTime(1, fadeIn);
  if (arr.fadeOut) { out.gain.setValueAtTime(1, Math.max(0, endT - arr.fadeOut)); out.gain.linearRampToValueAtTime(0, endT); }
  const verb = ctx.createConvolver(); verb.buffer = reverbIR(ctx, 1.5 + (arr.reverb ?? style.reverb) * 3.5, 2.5);
  const verbG = ctx.createGain(); verbG.gain.value = 0.9; verb.connect(verbG); verbG.connect(master);
  const buses = {};
  const bus = (role) => {
    if (buses[role]) return buses[role];
    const base = role.split(':')[0];
    const g = ctx.createGain(); g.gain.value = (ROLE_GAIN[base] ?? 0.6) * (arr.mix?.[base] ?? 1) * (arr.mix?.[role.split(':')[1]] ?? 1);
    const pan = ctx.createStereoPanner();
    let pv = PAN[base]; if (pv === undefined) pv = ((Object.keys(buses).length % 2) ? 1 : -1) * 0.3;
    pan.pan.value = pv; g.connect(pan); pan.connect(master);
    const send = ctx.createGain(); send.gain.value = (arr.reverb ?? style.reverb) * (base === 'drums' ? 0.4 : (base === 'bass' ? 0.05 : 0.8)); g.connect(send); send.connect(verb);
    return (buses[role] = g);
  };
  // fuentes de audio (voz aislada / mezcla original)
  for (const src of sources) {
    const s = ctx.createBufferSource(); s.buffer = src.buffer;
    const g = ctx.createGain(); g.gain.value = src.gain ?? 1;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = src.vocal ? 90 : 20;
    const pres = ctx.createBiquadFilter(); pres.type = 'peaking'; pres.frequency.value = 3000; pres.gain.value = src.vocal ? 2 : 0;
    s.connect(hp); hp.connect(pres); pres.connect(g); g.connect(master);
    if (src.vocal) { const send = ctx.createGain(); send.gain.value = 0.35 * ((arr.reverb ?? style.reverb) + 0.2); g.connect(send); send.connect(verb); }
    s.start(src.at || 0, src.offset || 0);
  }
  // notas
  onProgress && onProgress(0.15, 'Tocando ' + events.length + ' notas…');
  for (const e of events) {
    if (e.t < 0 || e.t > endT + 0.5) continue;
    let buf, rate = 1, gain = e.v, meta = null;
    if (e.drum) { buf = drums[e.drum]; if (!buf) continue; }
    else {
      const list = lib[e.inst]; if (!list) continue; meta = INSTRUMENTS[e.inst];
      const s = pickSample(list, e.m); buf = s.buffer; rate = Math.pow(2, (e.m - s.midi) / 12); gain *= meta.gain;
    }
    const src = ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate;
    const g = ctx.createGain();
    src.connect(g); g.connect(bus(e.role));
    const t = Math.max(0, e.t);
    if (meta) {
      const rel = meta.sus === 'hold' ? 0.12 : 0.25;
      const end = Math.min(t + Math.max(0.05, e.d), t + buf.duration / rate);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + (meta.sus === 'hold' ? 0.03 : 0.004));
      g.gain.setValueAtTime(gain, end); g.gain.setTargetAtTime(0, end, rel / 3);
      src.start(t); src.stop(Math.min(end + rel * 2, t + buf.duration / rate));
    } else { g.gain.value = gain; src.start(t); }
  }
  onProgress && onProgress(0.3, 'Mezclando…');
  const rendered = await ctx.startRendering();
  // normalizar a -1 dBFS
  let peak = 0; for (let ch = 0; ch < 2; ch++) { const d = rendered.getChannelData(ch); for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; } }
  const gn = peak > 0 ? 0.89 / peak : 1;
  for (let ch = 0; ch < 2; ch++) { const d = rendered.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] *= gn; }
  onProgress && onProgress(1, 'Listo');
  return rendered;
}

// ---------- plan para crear música desde cero ----------
const PROG = {
  maj: { pop: [[0, 'maj'], [7, 'maj'], [9, 'min'], [5, 'maj']], balada: [[0, 'maj'], [9, 'min'], [5, 'maj'], [7, 'maj']], salsa: [[0, 'maj'], [5, 'maj'], [7, 'maj'], [5, 'maj']],
    cumbia: [[0, 'maj'], [7, 'maj'], [7, 'maj'], [0, 'maj']], bolero: [[0, 'maj'], [9, 'min'], [2, 'min'], [7, 'maj']], jazz: [[2, 'min'], [7, 'maj'], [0, 'maj'], [9, 'min']],
    rock: [[0, 'maj'], [10, 'maj'], [5, 'maj'], [0, 'maj']], reggaeton: [[9, 'min'], [5, 'maj'], [0, 'maj'], [7, 'maj']], bachata: [[0, 'maj'], [5, 'maj'], [7, 'maj'], [5, 'maj']] },
  min: { pop: [[0, 'min'], [8, 'maj'], [3, 'maj'], [10, 'maj']], balada: [[0, 'min'], [8, 'maj'], [3, 'maj'], [10, 'maj']], salsa: [[0, 'min'], [5, 'min'], [7, 'maj'], [0, 'min']],
    cumbia: [[0, 'min'], [10, 'maj'], [3, 'maj'], [7, 'maj']], bolero: [[0, 'min'], [5, 'min'], [7, 'maj'], [0, 'min']], jazz: [[2, 'min'], [7, 'maj'], [0, 'min'], [8, 'maj']],
    rock: [[0, 'min'], [8, 'maj'], [10, 'maj'], [0, 'min']], reggaeton: [[0, 'min'], [8, 'maj'], [3, 'maj'], [10, 'maj']], bachata: [[0, 'min'], [5, 'min'], [7, 'maj'], [0, 'min']] },
};
const PROG_ALIAS = { merengue: 'salsa', vallenato: 'cumbia', acustico: 'balada', lofi: 'jazz', electronica: 'reggaeton' };
export function makeCreatePlan({ genre, bpm, key, minutes = 1.5, seed = 1, melodyInst }) {
  const r = rng(seed * 7 + 3);
  const style = STYLES[genre] || STYLES.pop;
  const bar = 240 / bpm;
  const g = PROG_ALIAS[genre] || genre;
  const progA = (PROG[key.mode][g] || PROG[key.mode].pop).map(([i, q]) => ({ root: (key.root + i) % 12, q }));
  // estribillo: misma progresión empezando por el IV/VI para contraste
  const progB = progA.slice(2).concat(progA.slice(0, 2));
  const sections = [['Intro', 4, 0.3, progA], ['Verso', 8, 0.5, progA], ['Coro', 8, 0.85, progB], ['Verso', 8, 0.55, progA], ['Coro', 8, 0.9, progB], ['Puente', 4, 0.4, progA], ['Coro', 8, 1, progB], ['Final', 4, 0.35, progA]];
  const want = Math.max(8, Math.round(minutes * 60 / bar));
  const bars = []; const secs = [];
  let si = 0;
  while (bars.length < want) {
    const [name, n, en, prog] = sections[Math.min(si, sections.length - 1)];
    if (si >= sections.length) { si = 1; continue; }
    secs.push({ name, start: bars.length, n });
    for (let i = 0; i < n && bars.length < want + 4; i++) bars.push({ chord: prog[i % prog.length], e: en, sec: name });
    si++;
  }
  const t0 = 0.1, nBars = bars.length;
  const plan = {
    bar, t0, nBars, duration: t0 + nBars * bar, key,
    chordAt: (i, h) => bars[Math.min(i, nBars - 1)].chord,
    energy: bars.map((b, i) => i === nBars - 1 ? 0.3 : b.e), sections: secs,
  };
  // melodía compuesta para el solista
  const sc = scaleOf(key), pool = []; for (let m = 57; m < 86; m++) if (sc.includes(m % 12)) pool.push(m);
  const motif = (len) => { const rh = []; let s = 0; while (s < len) { const d = [2, 2, 4, 4, 6, 1, 3][Math.floor(r() * 7)]; rh.push([s, Math.min(d, len - s)]); s += d; } return rh; };
  const melody = [];
  let motA = motif(32), motB = motif(32);
  for (const sec of secs) {
    if (sec.name === 'Intro' || sec.name === 'Final') continue;
    const mot = sec.name === 'Coro' ? motB : motA, base = sec.name === 'Coro' ? 74 : 67;
    for (let b = 0; b < sec.n; b += 2) {
      let idx = pool.findIndex(m => m >= base);
      for (const [s, d] of mot) {
        const bi = sec.start + b + Math.floor(s / 16); if (bi >= nBars) break;
        const ch = bars[bi].chord, tones = [0, ch.q === 'min' ? 3 : 4, 7].map(x => (ch.root + x) % 12);
        idx = Math.max(0, Math.min(pool.length - 1, idx + Math.round((r() - 0.5) * 3.2)));
        if (s % 8 === 0) for (let k = 0; k < 4; k++) { if (tones.includes(pool[idx + k] % 12)) { idx += k; break; } if (idx - k >= 0 && tones.includes(pool[idx - k] % 12)) { idx -= k; break; } }
        if (r() < 0.1) continue;
        melody.push({ t: t0 + (sec.start + b) * bar + s * bar / 16, d: d * bar / 16 * 0.95, m: pool[Math.min(idx, pool.length - 1)], v: s % 8 === 0 ? 0.85 : 0.7 });
      }
      // final de frase sobre la tónica
      const last = melody[melody.length - 1]; if (last && (b % 4 === 2)) last.m = pool.reduce((a, m) => (m % 12 === key.root && Math.abs(m - last.m) < Math.abs(a - last.m)) ? m : a, last.m);
    }
  }
  plan.melody = melodyInst ? melody : null;
  plan.vocalAt = () => 1;
  return plan;
}
