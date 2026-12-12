/* Intérprete de prompts en español (y algo de inglés).
   Convierte un texto como "salsa más rápida con trompetas y congas, sube un tono" en parámetros de arreglo. */
import { STYLES, PERC_LINES } from './arranger.js';
import { INSTRUMENTS, NOTE_NAMES } from './sounds.js';

const norm = (s) => ' ' + s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9#+\-% ]/g, ' ').replace(/\s+/g, ' ') + ' ';

const GENRES = [
  ['salsa', ['salsa', 'salsero', 'son cubano', 'timba', 'mambo', 'guaguanco']],
  ['cumbia', ['cumbia', 'sonidera', 'chicha', 'cumbion', 'tropical']],
  ['bachata', ['bachata']], ['merengue', ['merengue']], ['vallenato', ['vallenato']],
  ['bolero', ['bolero', 'trio', 'serenata', 'mariachi', 'ranchera']],
  ['reggaeton', ['reggaeton', 'regueton', 'reguetón', 'dembow', 'urbano', 'perreo', 'trap']],
  ['rock', ['rock', 'rockero', 'metal', 'punk']],
  ['lofi', ['lofi', 'lo fi', 'chill', 'para estudiar']],
  ['electronica', ['electronica', 'electronic', 'edm', 'house', 'techno', 'dance', 'club', 'remix']],
  ['jazz', ['jazz', 'swing', 'bossa', 'blues']],
  ['acustico', ['acustic', 'unplugged', 'desenchufad', 'guitarra y voz', 'fogata']],
  ['balada', ['balada', 'ballad', 'baladita']],
  ['pop', [' pop', 'comercial', 'radio actual']],
];
const INST_WORDS = [
  ['guitar-electric', ['guitarra electrica', 'guitarras electricas', 'electric guitar', 'distorsion']],
  ['guitar-nylon', ['requinto', 'guitarra espanola', 'guitarra clasica', 'nylon', 'guitarra de nylon', 'flamenc']],
  ['guitar-acoustic', ['guitarra acustica', 'guitarras acusticas', 'guitarra', 'guitarras']],
  ['epiano', ['piano electrico', 'rhodes', 'wurlitzer']],
  ['piano', ['piano', 'teclado']],
  ['contrabass', ['contrabajo', 'upright']],
  ['bass808', [' 808']],
  ['synth-bass', ['bajo sintetizado', 'synth bass']],
  ['bass-electric', ['bajo electrico', ' bajo ', ' bajos ', 'bass ']],
  ['violin', ['violin', 'violines', 'cuerdas', 'orquesta', 'strings']],
  ['cello', ['chelo', 'cello', 'violonchelo']],
  ['harp', ['arpa']],
  ['trumpet', ['trompeta', 'trompetas', 'metales', 'brass', 'mariachi']],
  ['trombone', ['trombon']],
  ['saxophone', ['saxo', 'saxofon', 'sax ']],
  ['flute', ['flauta', 'quena', 'zampona']],
  ['clarinet', ['clarinete']],
  ['harmonium', ['acordeon', 'acordion', 'bandoneon', 'armonio']],
  ['organ', ['organo', 'hammond']],
  ['xylophone', ['marimba', 'xilofono', 'vibrafono']],
  ['synth-pad', ['sintetizador', 'sinte ', 'synth', 'atmosfer', 'colchon']],
  ['synth-lead', ['sinte solista', 'lead']],
  ['pluck', ['pluck']],
];
const PERC_WORDS = [
  ['congas', ['conga', 'tumbadora']], ['bongos', ['bongo']], ['guiro', ['guiro']], ['guira', ['guira', 'guacharaca']],
  ['maracas', ['maraca']], ['cowbell', ['cencerro', 'campana', 'cowbell']], ['clave', ['clave']], ['shaker', ['shaker']],
  ['timbal', ['timbal', 'paila']], ['palmas', ['palmas', 'aplausos', 'clap']], ['cajon', ['cajon']], ['bateria', ['bateria', 'drums']],
];
const KIT_WORDS = [['LINN', ['ochentera', 'anos 80', '80s', 'linn']], ['CR78', ['vintage', 'retro', 'caja de ritmos', 'cr78']], ['Techno', ['electronica', '808', 'urbano']], ['breakbeat8', ['breakbeat', 'lofi', 'lo fi', 'hip hop']], ['acoustic-kit', ['bateria acustica', 'real']]];
const NOTE_ES = { do: 0, re: 2, mi: 4, fa: 5, sol: 7, la: 9, si: 11 };

const has = (t, words) => words.some(w => t.includes(w.startsWith(' ') ? w : ' ' + w) || t.includes(w));
function findInst(t, word) { for (const [k, ws] of INST_WORDS) if (ws.some(w => w.trim() === word.trim() || word.includes(w.trim()))) return k; return null; }

export function parsePrompt(text, ctx = {}) {
  const t = norm(text || '');
  const p = { genre: null, tempo: 1, bpm: null, semis: 0, vocal: null, melodyInst: null, intensity: 0, reverb: null, lofi: false, bright: 0, bassBoost: 0,
    add: [], remove: [], more: [], addPerc: [], kit: null, bank: null, fadeIn: 0, fadeOut: 0, notes: [] };
  for (const [g, ws] of GENRES) if (has(t, ws)) { p.genre = g; break; }
  // --- quitar instrumentos: "sin X", "quita la X", "elimina X"
  const removeRe = /(?:sin|quita(?:r|le)?|elimina(?:r)?|saca(?:r)?|no quiero)\s+(?:el |la |los |las |nada de )?([a-z ]+?)(?= y | con | pero |,|$| mas | menos )/g;
  let m;
  while ((m = removeRe.exec(t))) {
    const w = ' ' + m[1].trim() + ' ';
    if (/ voz | cantante | vocal /.test(w)) continue;
    if (/percusion|ritmo/.test(w)) p.remove.push('drums');
    else if (/bateria|drums/.test(w)) p.remove.push('kick', 'snare', 'hat', 'ohat', 'crash', 'ride', 'tom1', 'tom2', 'tom3', 'rim', 'clap', 'kick808', 'snap');
    else if (/ bajo /.test(w)) p.remove.push('bass');
    else if (/metales|vientos/.test(w)) p.remove.push('brass');
    else if (/adornos|solos|fills/.test(w)) p.remove.push('lead');
    else { const k = findInst(t, w); if (k) p.remove.push(k); for (const [pk, ws] of PERC_WORDS) if (has(w, ws)) p.remove.push(...PERC_LINES[pk].map(l => l.v)); }
  }
  const cleaned = t.replace(removeRe, ' ').replace(/(mas|con mas|bajo potente|mucho) bajos?|bass boost/g, ' ');
  // --- añadir instrumentos mencionados
  for (const [k, ws] of INST_WORDS) {
    if (has(cleaned, ws) && !p.remove.includes(k)) {
      if (k === 'guitar-acoustic' && (p.add.includes('guitar-electric') || p.add.includes('guitar-nylon'))) continue;
      if (k === 'piano' && p.add.includes('epiano')) continue;
      if (k === 'bass-electric' && (p.add.includes('contrabass') || p.add.includes('bass808') || p.add.includes('synth-bass'))) continue;
      if (k === 'synth-pad' && p.add.includes('synth-lead')) continue;
      p.add.push(k);
      if (new RegExp('mas (' + ws.map(w => w.trim()).join('|') + ')').test(cleaned)) p.more.push(k);
    }
  }
  for (const [k, ws] of PERC_WORDS) if (has(cleaned, ws)) p.addPerc.push(k);
  // --- melodía instrumental: "la melodía en saxo", "que el violín cante"
  const mel = t.match(/melodia (?:en|con|del?|de la|por) (?:el |la |un |una )?([a-z ]+?)(?= y | con |,|$)/) || t.match(/(?:que|el|la) ([a-z ]+?) (?:cante|toque la melodia|haga la voz|lleve la melodia)/);
  if (mel) { const k = findInst(t, ' ' + mel[1] + ' '); if (k) p.melodyInst = k; }
  // --- voz
  if (/ (sin voz|instrumental|karaoke|pista|sin cantante|sin letra) /.test(t)) p.vocal = 'ninguna';
  if (/ (solo voz|solo la voz|a capella|acapella|a cappella|voz sola) /.test(t)) p.vocal = 'solo';
  if (/ (mezcla original|cancion original de fondo|con la original|sobre la original|encima de la original) /.test(t)) p.vocal = 'original';
  if (/ (mi voz|voz original|mantener la voz|con voz|con la voz) /.test(t) && !p.vocal) p.vocal = 'voz';
  if (p.vocal === 'ninguna' && !p.melodyInst && !/karaoke|pista/.test(t) && /instrumental|melodia/.test(t)) p.melodyInst = 'auto';
  // --- tempo
  const bpm = t.match(/(\d{2,3}) ?bpm/); if (bpm) p.bpm = +bpm[1];
  const pct = t.match(/(\d{1,2}) ?% (mas )?(rapid|lent)/); if (pct) p.tempo = 1 + (pct[3] === 'rapid' ? 1 : -1) * (+pct[1]) / 100;
  else if (/mucho mas rapid|muy rapid|acelerad[ao] /.test(t)) p.tempo = 1.18;
  else if (/(mas rapid|rapida|rapido|mas movid|con mas ritmo|faster|mas veloz)/.test(t)) p.tempo = 1.08;
  else if (/(mucho mas lent|muy lent)/.test(t)) p.tempo = 0.82;
  else if (/(mas lent|lenta |lento |pausad|slower|mas calmad)/.test(t)) p.tempo = 0.92;
  // --- tono
  const st = t.match(/([+-]\d{1,2}) ?(semitono|st)/) || t.match(/(sube|subir|baja|bajar)(?:le)? (\d|un|una|medio|dos|tres) (semitono|tono)/);
  if (st) {
    if (st[0].startsWith('+') || st[0].startsWith('-')) p.semis = parseInt(st[1], 10);
    else { const n = { un: 1, una: 1, medio: 0.5, dos: 2, tres: 3 }[st[2]] ?? +st[2]; const mult = st[3] === 'tono' ? 2 : 1; p.semis = Math.round(n * mult) * (st[1].startsWith('sub') ? 1 : -1); }
  } else if (/(sube|subir|subirle) (el |de )?tono|mas agud/.test(t)) p.semis = 2;
  else if (/(baja|bajar|bajarle) (el |de )?tono|mas grave/.test(t)) p.semis = -2;
  if (/voz femenina|para mujer|tono de mujer/.test(t)) p.semis = p.semis || 5;
  if (/voz masculina|para hombre|tono de hombre/.test(t)) p.semis = p.semis || -5;
  const key = t.match(/ en (do|re|mi|fa|sol|la|si)( sostenido| #| bemol| b)?( mayor| menor)? /);
  if (key && ctx.keyRoot != null) {
    let pc = NOTE_ES[key[1]] + (key[2] ? (/sost|#/.test(key[2]) ? 1 : -1) : 0); pc = (pc + 12) % 12;
    let d = ((pc - ctx.keyRoot) % 12 + 12) % 12; if (d > 6) d -= 12; p.semis = d;
  }
  p.semis = Math.max(-7, Math.min(7, p.semis));
  // --- carácter
  if (/(suave|intim|tranquil|delicad|minimal|sencill|relajad|dulce|calmad|soft)/.test(t)) p.intensity -= 0.3;
  if (/(fuerte|potente|energ|epic|explosiv|bailable|fiesta|alegre|power|intens|prendid|con todo)/.test(t)) p.intensity += 0.3;
  if (/(romantic|nostalgi|melancol|triste|emotiv)/.test(t)) { p.reverb = 0.4; if (!p.genre) p.genre = 'balada'; if (!p.add.length) p.add.push('violin'); }
  // --- espacio
  if (/(en vivo|concierto|estadio|show|directo|live)/.test(t)) p.reverb = 0.5;
  if (/(catedral|iglesia|eco|cueva|espacial|celestial)/.test(t)) p.reverb = 0.8;
  if (/(seco|cercan|estudio|sin eco)/.test(t)) p.reverb = 0.08;
  if (/(lofi|lo fi|vintage|retro|radio antigua|vinilo|antigu|old school|casete)/.test(t)) p.lofi = true;
  if (/(brillante|clar[oa]|nitid|crisp)/.test(t)) p.bright += 3;
  if (/(calid|oscur|warm|cálid)/.test(t)) p.bright -= 3;
  if (/(mas bajo|mas graves|bass boost|retumbe|con mas bajo|bajo potente|mas bajos)/.test(t)) p.bassBoost += 5;
  // --- estructura
  if (/(intro|introduccion)/.test(t)) p.fadeIn = 2;
  if (/(final suave|desvanec|fade|que termine suave)/.test(t)) p.fadeOut = 6;
  // --- bancos y batería
  for (const [k, ws] of KIT_WORDS) if (has(t, ws)) { p.kit = k; break; }
  if (/(sonidos reales|instrumentos reales|acusticos reales|organico)/.test(t)) p.bank = 'real';
  if (/(sonidos originales|sinteticos|sintetizad|electronicos)/.test(t)) p.bank = 'original';
  return p;
}

// instrumentos → rol en el arreglo
function roleOf(inst) {
  const c = INSTRUMENTS[inst].cat;
  if (c === 'Bajos') return 'bass';
  if (inst === 'violin' || inst === 'cello' || inst === 'synth-strings' || inst === 'synth-pad' || inst === 'organ') return 'pad';
  if (c === 'Vientos' || inst === 'harmonium' || inst === 'synth-lead') return 'wind';
  return 'comp';
}
const COMP_FOR = { 'guitar-acoustic': { balada: 'fingerpick', bolero: 'arpegio16', bachata: 'offbeat', _: 'strumPop' }, 'guitar-nylon': { bachata: 'requinto', bolero: 'arpegio16', salsa: 'arpegio8', _: 'arpegio16' },
  'guitar-electric': { rock: 'power8', reggaeton: 'reggaeton', _: 'offbeat' }, piano: { salsa: 'montuno', merengue: 'offbeat8', jazz: 'charleston', balada: 'arpegio8', _: 'block' },
  epiano: { _: 'block7' }, harp: { _: 'arpegio16' }, xylophone: { _: 'arp16' }, pluck: { _: 'arp16' } };
const BASS_FOR = { salsa: 'tumbao', cumbia: 'cumbia', bolero: 'bolero', bachata: 'bachata', merengue: 'merengue', vallenato: 'vallenato', reggaeton: 'dembow808', pop: 'pop', rock: 'eighths', jazz: 'walking', electronica: 'offbeat' };

// construir arreglo final a partir de estilo + parámetros del prompt
export function makeArrangement(genre, p, variant = 0) {
  const st = STYLES[genre];
  const arr = { genre, intensity: p.intensity || 0, reverb: p.reverb ?? undefined, lofi: p.lofi, bright: p.bright, bassBoost: p.bassBoost,
    remove: p.remove.slice(), kit: p.kit, bank: p.bank, fadeIn: p.fadeIn, fadeOut: p.fadeOut, mix: {}, melodyInst: null };
  let comp = st.comp.map(c => ({ ...c })), bass = st.bass ? { ...st.bass } : null, pad = st.pad ? { ...st.pad, inst: st.pad.inst.slice() } : null;
  let brass = st.brass ? { ...st.brass, inst: st.brass.inst.slice() } : null, lead = st.lead ? { ...st.lead } : null;
  // variaciones automáticas para las propuestas B y C
  if (variant === 1) {
    if (comp[1]) comp = [comp[1], comp[0]].map((c, i) => ({ ...c, e: i ? 0.5 : 0 }));
    else if (comp[0].inst === 'piano') comp.push({ inst: 'guitar-nylon', pat: COMP_FOR['guitar-nylon'][genre] || 'arpegio16', g: 0.45, e: 0.35 });
    else comp.push({ inst: 'piano', pat: COMP_FOR.piano[genre] || 'block', g: 0.45, e: 0.4 });
    if (!pad) pad = { inst: ['violin'], e: 0.6 };
    arr.intensity += 0.12;
  }
  for (const inst of p.add) {
    const role = roleOf(inst);
    if (role === 'bass') bass = { inst, pat: (bass && bass.pat) || BASS_FOR[genre] || 'root13' };
    else if (role === 'pad') { pad = pad && !p.more.includes(inst) && variant !== 0 ? pad : { inst: [], e: 0.15 }; if (!pad.inst.includes(inst)) pad.inst.push(inst); if (inst === 'violin' && !pad.inst.includes('cello') && genre === 'balada') pad.inst.push('cello'); }
    else if (role === 'wind') {
      if (brass) { if (!brass.inst.includes(inst)) brass.inst = [inst].concat(brass.inst).slice(0, 3); }
      else brass = { inst: [inst], pat: 'mambo', e: 0.5 };
      lead = { inst };
      if (inst === 'harmonium') comp.unshift({ inst, pat: 'offbeat', g: 0.5, e: 0 });
    } else {
      const pat = (COMP_FOR[inst] && (COMP_FOR[inst][genre] || COMP_FOR[inst]._)) || 'block';
      if (!comp.some(c => c.inst === inst)) comp.unshift({ inst, pat, g: 0.65, e: 0 });
      comp = comp.slice(0, 3);
    }
  }
  for (const inst of p.more) arr.mix[inst] = 1.4;
  arr.comp = comp; arr.bass = bass; arr.pad = pad; arr.brass = brass; arr.lead = lead;
  arr.addPerc = [].concat(...p.addPerc.map(k => PERC_LINES[k]));
  if (p.melodyInst) arr.melodyInst = p.melodyInst === 'auto' ? (lead && lead.inst) || 'saxophone' : p.melodyInst;
  return arr;
}

// elegir géneros para 3 propuestas
const NEIGHBOR = { salsa: ['merengue', 'cumbia'], cumbia: ['vallenato', 'salsa'], balada: ['bolero', 'pop'], bolero: ['balada', 'acustico'], bachata: ['bolero', 'cumbia'],
  merengue: ['salsa', 'cumbia'], vallenato: ['cumbia', 'merengue'], reggaeton: ['pop', 'electronica'], pop: ['balada', 'reggaeton'], rock: ['pop', 'balada'],
  acustico: ['balada', 'bolero'], lofi: ['jazz', 'acustico'], electronica: ['reggaeton', 'pop'], jazz: ['lofi', 'bolero'] };
export function guessGenre(an) {
  const b = an.bpm;
  if (b < 80) return 'balada';
  if (b < 100) return an.key.mode === 'min' ? 'cumbia' : 'balada';
  if (b < 112) return 'cumbia';
  if (b < 140) return 'bachata';
  return 'salsa';
}

const keyName = (root, mode) => NOTE_NAMES[((root % 12) + 12) % 12] + (mode === 'min' ? ' menor' : ' mayor');

export function makeProposals(text, an, opts = {}) {
  const p = parsePrompt(text, { keyRoot: an ? an.key.root : null });
  const g0 = p.genre || opts.defaultGenre || (an ? guessGenre(an) : 'pop');
  const [n1, n2] = NEIGHBOR[g0];
  const baseBpm = an ? an.bpm : 100;
  const tempo = p.bpm ? p.bpm / baseBpm : p.tempo;
  const vocal = p.vocal || opts.vocal || 'voz';
  const list = [
    { tag: 'A', title: STYLES[g0].name + (p.add.length ? ' con ' + p.add.slice(0, 2).map(i => INSTRUMENTS[i].label.toLowerCase()).join(' y ') : ''), genre: g0, variant: 0, tempo, semis: p.semis, why: 'Lo que pediste, tal cual.' },
    { tag: 'B', title: STYLES[g0].name + ' · versión alternativa', genre: g0, variant: 1, tempo, semis: p.semis, why: 'Mismo estilo, otra instrumentación y un poco más de energía.' },
    { tag: 'C', title: STYLES[g0].name + ' → ' + STYLES[p.genre ? n1 : n2].name, genre: p.genre ? n1 : n2, variant: 0, tempo: tempo * (p.genre ? 1 : 1), semis: p.semis, why: 'Propuesta atrevida: tu idea llevada a un género vecino.' },
  ];
  return list.map(x => {
    const arr = makeArrangement(x.genre, p, x.variant);
    const finalBpm = Math.round(baseBpm * x.tempo);
    const desc = [STYLES[x.genre].name, finalBpm + ' BPM'];
    if (an) desc.push(keyName(an.key.root + x.semis, an.key.mode));
    const insts = [...new Set([...arr.comp.map(c => c.inst), arr.bass && arr.bass.inst, ...(arr.pad ? arr.pad.inst : []), ...(arr.brass ? arr.brass.inst : [])].filter(Boolean))].filter(i => !arr.remove.includes(i));
    desc.push(insts.map(i => INSTRUMENTS[i].label).join(', '));
    if (arr.melodyInst) desc.push('melodía en ' + INSTRUMENTS[arr.melodyInst].label.toLowerCase());
    desc.push({ voz: 'tu voz original', original: 'sobre la mezcla original', ninguna: 'instrumental', solo: 'solo voz' }[vocal]);
    if (p.lofi) desc.push('sonido vintage');
    if (p.reverb != null && p.reverb >= 0.5) desc.push('ambiente de concierto');
    return { ...x, arr, vocal, bpm: finalBpm, desc, parsed: p };
  });
}

// "Mejorar" una propuesta existente con un prompt nuevo
export function refine(prop, text, an) {
  const p = parsePrompt(text, { keyRoot: an ? (an.key.root + prop.semis) % 12 : null });
  const genre = p.genre || prop.genre;
  const old = prop.parsed;
  const merged = { ...old, genre, intensity: (old.intensity || 0) + p.intensity, bright: old.bright + p.bright, bassBoost: old.bassBoost + p.bassBoost,
    reverb: p.reverb ?? old.reverb, lofi: old.lofi || p.lofi, kit: p.kit || old.kit, bank: p.bank || old.bank,
    add: [...new Set(old.add.filter(i => !p.remove.includes(i)).concat(p.add))], more: [...new Set(old.more.concat(p.more))],
    remove: [...new Set(old.remove.filter(i => !p.add.includes(i)).concat(p.remove))], addPerc: [...new Set(old.addPerc.concat(p.addPerc))],
    fadeIn: p.fadeIn || old.fadeIn, fadeOut: p.fadeOut || old.fadeOut, melodyInst: p.melodyInst || old.melodyInst };
  if (/ (menos|quita) (eco|reverb)/.test(norm(text))) merged.reverb = 0.08;
  const arr = makeArrangement(genre, merged, genre === prop.genre ? prop.variant : 0);
  const tempo = p.bpm && an ? p.bpm / an.bpm : prop.tempo * p.tempo;
  const semis = Math.max(-7, Math.min(7, prop.semis + p.semis));
  const vocal = p.vocal || prop.vocal;
  const next = { ...prop, tag: prop.tag + '+', genre, arr, tempo, semis, vocal, parsed: merged, title: prop.title.replace(/ · mejorada.*/, '') + ' · mejorada', why: '“' + text.trim() + '”' };
  next.bpm = Math.round((an ? an.bpm : 100) * tempo);
  next.desc = [STYLES[genre].name, next.bpm + ' BPM'].concat(an ? [keyName(an.key.root + semis, an.key.mode)] : [])
    .concat([[...new Set([...arr.comp.map(c => c.inst), arr.bass && arr.bass.inst, ...(arr.pad ? arr.pad.inst : []), ...(arr.brass ? arr.brass.inst : [])].filter(Boolean))].filter(i => !arr.remove.includes(i)).map(i => INSTRUMENTS[i].label).join(', ')])
    .concat([{ voz: 'tu voz original', original: 'sobre la mezcla original', ninguna: 'instrumental', solo: 'solo voz' }[vocal]]);
  return next;
}
