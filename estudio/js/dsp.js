/* Estudio Cover · motor DSP (corre dentro de un Web Worker, también se puede usar en Node para pruebas).
   - FFT radix-2
   - Análisis: tempo (BPM), compás, tonalidad, acordes por medio compás, energía por compás
   - Aislamiento aproximado de voz (extracción del centro estéreo + filtro armónico)
   - Vocoder de fase con bloqueo de fase: cambio de tempo y de tono sin "efecto ardilla" */
'use strict';

const DSP = (() => {
  const cache = {};
  function tables(n) {
    if (cache[n]) return cache[n];
    const lv = Math.log2(n) | 0, rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) { let r = 0, x = i; for (let j = 0; j < lv; j++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
    const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
    const win = new Float64Array(n);
    for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n);
    return (cache[n] = { rev, cos, sin, win });
  }
  // FFT compleja in-place. inverse=true divide entre n.
  function fft(re, im, inverse) {
    const n = re.length, { rev, cos, sin } = tables(n);
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half, c = cos[k], s = inverse ? sin[k] : -sin[k];
          const tr = re[b] * c - im[b] * s, ti = re[b] * s + im[b] * c;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }

  // ---------- utilidades ----------
  function toMono(chs) {
    if (chs.length === 1) return chs[0];
    const n = chs[0].length, out = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0; for (const c of chs) s += c[i]; out[i] = s / chs.length; }
    return out;
  }
  function resample(x, from, to) {
    if (from === to) return x;
    const ratio = from / to, n = Math.floor(x.length / ratio), out = new Float32Array(n);
    // filtro de caja simple antes de diezmar
    const k = Math.max(1, Math.round(ratio));
    let src = x;
    if (k > 1) { src = new Float32Array(x.length); let acc = 0; for (let i = 0; i < x.length; i++) { acc += x[i]; if (i >= k) acc -= x[i - k]; src[i] = acc / k; } }
    for (let i = 0; i < n; i++) { const p = i * ratio, i0 = p | 0, f = p - i0; out[i] = (src[i0] || 0) * (1 - f) + (src[i0 + 1] || 0) * f; }
    return out;
  }

  // ---------- ANÁLISIS ----------
  const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  function corr(a, b) {
    const n = a.length; let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n;
    let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
    return num / (Math.sqrt(da * db) || 1);
  }

  function analyze(channels, sampleRate, progress) {
    progress = progress || (() => {});
    const SR = 22050;
    const x = resample(toMono(channels), sampleRate, SR);
    const N = 4096, H = 512, nb = N / 2 + 1;
    const nF = Math.max(1, Math.floor((x.length - N) / H) + 1);
    const fps = SR / H;
    const { win } = tables(N);
    const re = new Float64Array(N), im = new Float64Array(N);
    const onset = new Float32Array(nF), bassOn = new Float32Array(nF), rms = new Float32Array(nF);
    const chroma = new Float32Array(nF * 12), bassChroma = new Float32Array(nF * 12);
    // mapa bin -> clase de altura
    const pcOf = new Int8Array(nb).fill(-1), bandOf = new Uint8Array(nb);
    for (let k = 1; k < nb; k++) {
      const f = k * SR / N;
      if (f >= 55 && f <= 2100) { const p = 69 + 12 * Math.log2(f / 440); pcOf[k] = ((Math.round(p) % 12) + 12) % 12; }
      bandOf[k] = f < 250 ? 1 : (f < 8000 ? 2 : 0);
    }
    let prev = new Float32Array(nb), cur = new Float32Array(nb);
    for (let t = 0; t < nF; t++) {
      const o = t * H; let e = 0;
      for (let i = 0; i < N; i++) { const v = x[o + i] || 0; re[i] = v * win[i]; im[i] = 0; e += v * v; }
      rms[t] = Math.sqrt(e / N);
      fft(re, im, false);
      let fl = 0, bf = 0;
      for (let k = 1; k < nb; k++) {
        const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
        const lm = Math.log(1 + 100 * m); cur[k] = lm;
        const d = lm - prev[k];
        if (d > 0) { if (bandOf[k] === 1) bf += d; if (bandOf[k]) fl += d; }
        const pc = pcOf[k];
        if (pc >= 0) { chroma[t * 12 + pc] += m; if (k * SR / N < 300) bassChroma[t * 12 + pc] += m; }
      }
      onset[t] = fl; bassOn[t] = bf;
      const tmp = prev; prev = cur; cur = tmp;
      if ((t & 255) === 0) progress(t / nF * 0.7);
    }
    // --- tempo ---
    const env = new Float32Array(nF);
    const w = Math.round(fps * 0.5);
    { let acc = 0; for (let i = 0; i < nF; i++) { acc += onset[i]; if (i >= w) acc -= onset[i - w]; const mean = acc / Math.min(i + 1, w); env[i] = Math.max(0, onset[i] - mean); } }
    const acAt = (lag) => { const l0 = Math.floor(lag), f = lag - l0; let s0 = 0, s1 = 0; for (let i = 0; i + l0 + 1 < nF; i++) { s0 += env[i] * env[i + l0]; s1 += env[i] * env[i + l0 + 1]; } return s0 * (1 - f) + s1 * f; };
    let best = { bpm: 100, score: -1 };
    const cand = [];
    for (let bpm = 60; bpm <= 200; bpm += 0.5) {
      const lag = fps * 60 / bpm;
      let s = 0; for (let m = 1; m <= 4; m++) s += acAt(lag * m) / m;
      const wgt = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 110) / 0.8, 2));
      cand.push([bpm, s * wgt]);
      if (s * wgt > best.score) best = { bpm, score: s * wgt };
    }
    // refinamiento fino
    for (let bpm = best.bpm - 0.5; bpm <= best.bpm + 0.5; bpm += 0.05) {
      const lag = fps * 60 / bpm; let s = 0; for (let m = 1; m <= 8; m++) s += acAt(lag * m);
      const wgt = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 110) / 0.8, 2));
      if (!best.fine || s * wgt > best.fine) { best.fine = s * wgt; best.bpmF = bpm; }
    }
    const bpm = Math.round((best.bpmF || best.bpm) * 10) / 10;
    progress(0.75);
    // --- fase del pulso ---
    const period = fps * 60 / bpm;
    let bestPh = 0, bestPs = -1;
    for (let ph = 0; ph < period; ph += 0.25) {
      let s = 0; for (let p = ph; p < nF; p += period) { const i = Math.round(p); s += env[i] + 0.5 * ((env[i - 1] || 0) + (env[i + 1] || 0)); }
      if (s > bestPs) { bestPs = s; bestPh = ph; }
    }
    // --- primer tiempo del compás (downbeat): bajo y cambios armónicos ---
    const nBeats = Math.floor((nF - bestPh) / period);
    const beatChroma = [];
    for (let b = 0; b < nBeats; b++) {
      const a = Math.round(bestPh + b * period), z = Math.round(bestPh + (b + 1) * period), v = new Float32Array(12);
      for (let t = a; t < z && t < nF; t++) for (let c = 0; c < 12; c++) v[c] += chroma[t * 12 + c];
      let s = 0; for (let c = 0; c < 12; c++) s += v[c]; if (s > 0) for (let c = 0; c < 12; c++) v[c] /= s;
      beatChroma.push(v);
    }
    let bestDb = 0, bestDs = -1;
    for (let d = 0; d < 4; d++) {
      let s = 0;
      for (let b = d; b < nBeats; b += 4) {
        const i = Math.round(bestPh + b * period);
        s += (bassOn[i] || 0) * 1.0;
        if (b > 0) { let nov = 0; for (let c = 0; c < 12; c++) nov += Math.abs(beatChroma[b][c] - beatChroma[b - 1][c]); s += nov * 40; }
      }
      if (s > bestDs) { bestDs = s; bestDb = d; }
    }
    const beatSec = 60 / bpm, barSec = beatSec * 4;
    let offset = (bestPh + bestDb * period) / fps;
    while (offset - barSec >= -0.02) offset -= barSec; // el primer compás completo (puede ser ~0)
    if (offset < 0) offset += barSec;
    // --- tonalidad ---
    const gch = new Float64Array(12);
    for (let t = 0; t < nF; t++) for (let c = 0; c < 12; c++) gch[c] += chroma[t * 12 + c];
    let key = { root: 0, mode: 'maj', score: -2 };
    for (let r = 0; r < 12; r++) {
      const rot = Array.from({ length: 12 }, (_, i) => gch[(i + r) % 12]);
      const sM = corr(rot, MAJ), sm = corr(rot, MIN);
      if (sM > key.score) key = { root: r, mode: 'maj', score: sM };
      if (sm > key.score) key = { root: r, mode: 'min', score: sm };
    }
    progress(0.85);
    // --- acordes por medio compás (Viterbi) ---
    const duration = x.length / SR;
    const nBars = Math.max(1, Math.ceil((duration - offset) / barSec));
    const segs = nBars * 2, segSec = barSec / 2;
    const templ = [];
    for (let r = 0; r < 12; r++) for (const q of ['maj', 'min']) {
      const v = new Float32Array(12); v[r] = 1; v[(r + (q === 'maj' ? 4 : 3)) % 12] = 0.9; v[(r + 7) % 12] = 0.8; templ.push({ root: r, q, v });
    }
    const diat = new Set();
    const sc = key.mode === 'maj' ? [[0, 'maj'], [2, 'min'], [4, 'min'], [5, 'maj'], [7, 'maj'], [9, 'min']] : [[0, 'min'], [3, 'maj'], [5, 'min'], [7, 'min'], [7, 'maj'], [8, 'maj'], [10, 'maj']];
    for (const [i, q] of sc) diat.add(((key.root + i) % 12) + q);
    const em = [], segE = new Float32Array(segs);
    for (let s = 0; s < segs; s++) {
      const a = Math.floor((offset + s * segSec) * fps), z = Math.floor((offset + (s + 1) * segSec) * fps);
      const v = new Float32Array(12), bv = new Float32Array(12); let e = 0, cnt = 0;
      for (let t = Math.max(0, a); t < z && t < nF; t++) { for (let c = 0; c < 12; c++) { v[c] += chroma[t * 12 + c]; bv[c] += bassChroma[t * 12 + c]; } e += rms[t]; cnt++; }
      segE[s] = cnt ? e / cnt : 0;
      let mx = 0; for (let c = 0; c < 12; c++) mx = Math.max(mx, v[c]); if (mx > 0) for (let c = 0; c < 12; c++) v[c] /= mx;
      let bmx = 0; for (let c = 0; c < 12; c++) bmx = Math.max(bmx, bv[c]); if (bmx > 0) for (let c = 0; c < 12; c++) bv[c] /= bmx;
      em.push(templ.map(T => { let s2 = corr(v, T.v); s2 += 0.15 * bv[T.root]; if (diat.has(T.root + T.q)) s2 += 0.12; return s2; }));
    }
    // Viterbi con penalización por cambio
    const K = templ.length, pen = 0.18;
    let score = em[0].slice(), back = [];
    for (let s = 1; s < segs; s++) {
      let bi = 0; for (let k = 1; k < K; k++) if (score[k] > score[bi]) bi = k;
      const ns = new Array(K), bk = new Int16Array(K);
      // penaliza más los cambios en medio compás (s impar)
      const p = (s % 2) ? pen * 2 : pen;
      for (let k = 0; k < K; k++) {
        const stay = score[k], move = score[bi] - p;
        if (stay >= move) { ns[k] = stay + em[s][k]; bk[k] = k; } else { ns[k] = move + em[s][k]; bk[k] = bi; }
      }
      score = ns; back.push(bk);
    }
    let k = 0; for (let i = 1; i < K; i++) if (score[i] > score[k]) k = i;
    const path = new Array(segs); path[segs - 1] = k;
    for (let s = segs - 1; s > 0; s--) { k = back[s - 1][k]; path[s - 1] = k; }
    // corregir ambigüedad mayor / relativo menor según los acordes encontrados
    {
      const cnt = {}; for (const k2 of path) { const T = templ[k2]; cnt[T.root + T.q] = (cnt[T.root + T.q] || 0) + 1; }
      if (key.mode === 'maj') { const rel = (key.root + 9) % 12; if ((cnt[rel + 'min'] || 0) > 1.15 * (cnt[key.root + 'maj'] || 0)) key = { root: rel, mode: 'min' }; }
      else { const rel = (key.root + 3) % 12; if ((cnt[rel + 'maj'] || 0) > 1.15 * (cnt[key.root + 'min'] || 0)) key = { root: rel, mode: 'maj' }; }
    }
    // energía por compás (0..1)
    const barE = new Float32Array(nBars);
    for (let b = 0; b < nBars; b++) barE[b] = ((segE[2 * b] || 0) + (segE[2 * b + 1] || 0)) / 2;
    const sorted = Array.from(barE).sort((a, b) => a - b);
    const lo = sorted[Math.floor(sorted.length * 0.1)] || 0, hi = sorted[Math.floor(sorted.length * 0.95)] || 1e-9;
    const energy = Array.from(barE, v => v < hi * 0.06 ? 0 : Math.max(0.05, Math.min(1, (v - lo) / ((hi - lo) || 1))));
    const chords = [];
    for (let b = 0; b < nBars; b++) {
      const c1 = templ[path[2 * b]], c2 = templ[path[2 * b + 1]];
      chords.push([{ root: c1.root, q: c1.q }, { root: c2.root, q: c2.q }]);
    }
    progress(1);
    return { bpm, offset, beatSec, barSec, nBars, duration, key: { root: key.root, mode: key.mode }, chords, energy };
  }

  // ---------- AISLAR VOZ (aprox.) ----------
  // Extrae la parte central del estéreo, limita a la banda vocal y atenúa golpes percusivos.
  function isolateVocals(L, R, sr, opts, progress) {
    opts = opts || {}; progress = progress || (() => {});
    const N = 2048, H = 512, nb = N / 2 + 1, { win } = tables(N);
    const n = L.length, out = new Float32Array(n + N), norm = new Float32Array(n + N);
    const D = 8, RING = 2 * D + 1; // filtro mediana temporal de 17 cuadros
    const ringMag = Array.from({ length: RING }, () => new Float32Array(nb));
    const ringRe = Array.from({ length: RING }, () => new Float32Array(nb));
    const ringIm = Array.from({ length: RING }, () => new Float32Array(nb));
    const ringW = Array.from({ length: RING }, () => new Float32Array(nb));
    const re = new Float64Array(N), im = new Float64Array(N), med = new Float32Array(RING), col = new Float32Array(17);
    const nF = Math.floor(n / H) + 1;
    const lowHz = opts.low || 140, highHz = opts.high || 9000;
    const stereo = R && R !== L;
    for (let t = 0; t < nF + D; t++) {
      const slot = t % RING;
      if (t < nF) {
        const o = t * H - N / 2;
        for (let i = 0; i < N; i++) { const j = o + i; re[i] = ((j >= 0 && j < n) ? L[j] : 0) * win[i]; im[i] = ((j >= 0 && j < n) ? (stereo ? R[j] : L[j]) : 0) * win[i]; }
        fft(re, im, false);
        const mg = ringMag[slot], cr = ringRe[slot], ci = ringIm[slot], cw = ringW[slot];
        for (let k = 0; k < nb; k++) {
          const nk = (N - k) % N;
          const lr = (re[k] + re[nk]) / 2, li = (im[k] - im[nk]) / 2;       // L_k
          const rr = (im[k] + im[nk]) / 2, ri = -(re[k] - re[nk]) / 2;      // R_k
          const mr = (lr + rr) / 2, mi = (li + ri) / 2, sr2 = (lr - rr) / 2, si = (li - ri) / 2;
          const mm = Math.hypot(mr, mi), sm = Math.hypot(sr2, si);
          // máscara de centro: 1 cuando L≈R
          let c = stereo ? Math.max(0, 1 - (sm / (mm + 1e-9))) : 1;
          c = c * c * c;
          const f = k * sr / N;
          let band = 1;
          if (f < lowHz) band = Math.pow(f / lowHz, 3); else if (f > highHz) band = Math.max(0, 1 - (f - highHz) / 3000);
          cw[k] = c * band; mg[k] = mm; cr[k] = mr; ci[k] = mi;
        }
      } else { ringMag[slot].fill(0); ringRe[slot].fill(0); ringIm[slot].fill(0); ringW[slot].fill(0); }
      const tc = t - D; if (tc < 0) continue;
      const cs = tc % RING, mg = ringMag[cs];
      const kMax = Math.min(nb, Math.ceil((highHz + 3000) * N / sr) + 1);
      // armónico (mediana temporal) vs percusivo (mediana espectral)
      for (let k = kMax; k < nb; k++) { re[k] = 0; im[k] = 0; if (k < N / 2) { re[N - k] = 0; im[N - k] = 0; } }
      for (let k = 0; k < kMax; k++) {
        for (let r = 0; r < RING; r++) med[r] = ringMag[r][k];
        const hm = quickMedian(med, RING);
        let m = 0; for (let d = -8; d <= 8; d++) { const kk = k + d; col[m++] = (kk >= 0 && kk < nb) ? mg[kk] : 0; }
        const pm = quickMedian(col, 17);
        const hmask = (hm * hm) / (hm * hm + pm * pm + 1e-12);
        const g = ringW[cs][k] * (0.25 + 0.75 * hmask);
        re[k] = ringRe[cs][k] * g; im[k] = ringIm[cs][k] * g;
        if (k > 0 && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; }
      }
      fft(re, im, true);
      const o = tc * H - N / 2;
      for (let i = 0; i < N; i++) { const j = o + i; if (j >= 0 && j < n) { out[j] += re[i] * win[i]; norm[j] += win[i] * win[i]; } }
      if ((tc & 127) === 0) progress(tc / nF);
    }
    const res = new Float32Array(n);
    for (let i = 0; i < n; i++) res[i] = norm[i] > 1e-6 ? out[i] / norm[i] : 0;
    progress(1);
    return res;
  }
  function quickMedian(a, len) {
    // copia pequeña + ordenación por inserción (len <= 17)
    const b = quickMedian.buf || (quickMedian.buf = new Float32Array(32));
    for (let i = 0; i < len; i++) { const v = a[i]; let j = i - 1; while (j >= 0 && b[j] > v) { b[j + 1] = b[j]; j--; } b[j + 1] = v; }
    return b[len >> 1];
  }

  // ---------- VOCODER DE FASE (tempo + tono) ----------
  // stretch > 1 alarga (más lento). semis cambia el tono.
  function stretchPitch(x, stretch, semis, progress) {
    progress = progress || (() => {});
    const ratio = Math.pow(2, (semis || 0) / 12);
    const total = stretch * ratio;
    if (Math.abs(total - 1) < 1e-4 && Math.abs(ratio - 1) < 1e-4) return x.slice();
    const N = 2048, Hs = 512, Ha = Hs / total, nb = N / 2 + 1, { win } = tables(N);
    const nF = Math.floor(x.length / Ha) + 1, outLen = Math.ceil(nF * Hs + N);
    const y = new Float32Array(outLen), norm = new Float32Array(outLen);
    const re = new Float64Array(N), im = new Float64Array(N);
    const prevPh = new Float64Array(nb), sumPh = new Float64Array(nb), mag = new Float64Array(nb), ph = new Float64Array(nb);
    const omega = new Float64Array(nb); for (let k = 0; k < nb; k++) omega[k] = 2 * Math.PI * k * Ha / N;
    const isPeak = new Uint8Array(nb), peakOf = new Int32Array(nb);
    const scale = Hs / Ha;
    for (let t = 0; t < nF; t++) {
      const pos = t * Ha, p0 = Math.floor(pos), fr = pos - p0;
      for (let i = 0; i < N; i++) { const j = p0 + i - N / 2; const a = x[j] || 0, b = x[j + 1] || 0; re[i] = (a + (b - a) * fr) * win[i]; im[i] = 0; }
      fft(re, im, false);
      for (let k = 0; k < nb; k++) { mag[k] = Math.hypot(re[k], im[k]); ph[k] = Math.atan2(im[k], re[k]); }
      if (t === 0) { for (let k = 0; k < nb; k++) { sumPh[k] = ph[k]; prevPh[k] = ph[k]; } }
      else {
        // picos
        isPeak.fill(0);
        let lastPeak = -1;
        for (let k = 2; k < nb - 2; k++) if (mag[k] > mag[k - 1] && mag[k] > mag[k - 2] && mag[k] >= mag[k + 1] && mag[k] >= mag[k + 2]) isPeak[k] = 1;
        for (let k = 0; k < nb; k++) {
          if (isPeak[k]) {
            let d = ph[k] - prevPh[k] - omega[k]; d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
            sumPh[k] += (omega[k] + d) * scale; lastPeak = k;
          }
        }
        // asignar cada bin al pico más cercano (bloqueo de fase)
        let pk = -1;
        for (let k = 0; k < nb; k++) { if (isPeak[k]) pk = k; peakOf[k] = pk; }
        pk = -1;
        for (let k = nb - 1; k >= 0; k--) { if (isPeak[k]) pk = k; if (pk >= 0 && (peakOf[k] < 0 || (pk - k) < (k - peakOf[k]))) peakOf[k] = pk; }
        for (let k = 0; k < nb; k++) {
          if (isPeak[k]) continue;
          const p = peakOf[k];
          if (p < 0) { let d = ph[k] - prevPh[k] - omega[k]; d -= 2 * Math.PI * Math.round(d / (2 * Math.PI)); sumPh[k] += (omega[k] + d) * scale; }
          else sumPh[k] = sumPh[p] + (ph[k] - ph[p]);
        }
        for (let k = 0; k < nb; k++) prevPh[k] = ph[k];
        if (lastPeak < 0) { /* silencio */ }
      }
      for (let k = 0; k < nb; k++) { re[k] = mag[k] * Math.cos(sumPh[k]); im[k] = mag[k] * Math.sin(sumPh[k]); if (k > 0 && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; } }
      im[0] = 0; im[N / 2] = 0;
      fft(re, im, true);
      const o = t * Hs;
      for (let i = 0; i < N; i++) { y[o + i] += re[i] * win[i]; norm[o + i] += win[i] * win[i]; }
      if ((t & 127) === 0) progress(t / nF);
    }
    for (let i = 0; i < outLen; i++) y[i] = norm[i] > 0.1 ? y[i] / norm[i] : y[i] / 0.1;
    // quitar latencia de N/2 y re-muestrear para el cambio de tono
    const off = N / 2, len = Math.round(x.length * stretch), out = new Float32Array(len);
    for (let i = 0; i < len; i++) { const p = off + i * ratio, i0 = p | 0, f = p - i0; out[i] = (y[i0] || 0) * (1 - f) + (y[i0 + 1] || 0) * f; }
    progress(1);
    return out;
  }

  // ---------- MELODÍA (YIN) ----------
  // Sigue la melodía de una voz aislada y devuelve notas {t, d, m}.
  function trackMelody(x, sr, progress) {
    progress = progress || (() => {});
    const SR = 22050, y = resample(x, sr, SR), W = 400, H = 512;
    const tMin = Math.floor(SR / 1000), tMax = Math.ceil(SR / 75);
    const nF = Math.max(0, Math.floor((y.length - W - tMax) / H));
    const d = new Float32Array(tMax + 1), pitch = new Float32Array(nF), en = new Float32Array(nF);
    let maxE = 0;
    for (let f = 0; f < nF; f++) { const o = f * H; let e = 0; for (let i = 0; i < W; i++) e += y[o + i] * y[o + i]; en[f] = Math.sqrt(e / W); if (en[f] > maxE) maxE = en[f]; }
    for (let f = 0; f < nF; f++) {
      if (en[f] < maxE * 0.06) { pitch[f] = 0; continue; }
      const o = f * H;
      d[0] = 1; let run = 0, found = -1;
      for (let tau = 1; tau <= tMax; tau++) {
        let s = 0; for (let i = 0; i < W; i++) { const v = y[o + i] - y[o + i + tau]; s += v * v; }
        run += s; d[tau] = run > 0 ? s * tau / run : 1;
        if (found < 0 && tau > tMin && d[tau] < 0.3) {
          // avanzar hasta el mínimo local
          while (tau + 1 <= tMax) { let s2 = 0; for (let i = 0; i < W; i++) { const v = y[o + i] - y[o + i + tau + 1]; s2 += v * v; } const run2 = run + s2, dn = s2 * (tau + 1) / run2; if (dn < d[tau]) { tau++; run = run2; d[tau] = dn; } else break; }
          found = tau; break;
        }
      }
      if (found < 0) { pitch[f] = 0; continue; }
      if (SR / found < 82 || SR / found > 1100) { pitch[f] = 0; continue; }
      const a = d[found - 1] || d[found], b = d[found], c = d[found + 1] || d[found];
      const den = a - 2 * b + c;
      const sh = den > 1e-9 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0;
      const hz = SR / (found + sh);
      if (!(hz > 0 && isFinite(hz))) { pitch[f] = 0; continue; }
      pitch[f] = 69 + 12 * Math.log2(hz / 440);
      if ((f & 255) === 0) progress(f / nF);
    }
    // rellenar huecos cortos, corregir saltos de octava, mediana de 7
    for (let f = 1; f < nF - 2; f++) if (pitch[f] === 0 && pitch[f - 1] > 0) { const nx = pitch[f + 1] > 0 ? f + 1 : (pitch[f + 2] > 0 ? f + 2 : -1); if (nx > 0 && Math.abs(pitch[nx] - pitch[f - 1]) < 1.5) for (let g = f; g < nx; g++) pitch[g] = pitch[f - 1]; }
    const sm = new Float32Array(nF), tmp = [];
    for (let f = 0; f < nF; f++) {
      tmp.length = 0; for (let k = -6; k <= 6; k++) { const v = pitch[f + k]; if (v > 0) tmp.push(v); }
      if (pitch[f] > 0 && tmp.length >= 4) {
        const med = tmp.sort((p, q) => p - q)[tmp.length >> 1];
        let v = pitch[f]; while (v - med > 9) v -= 12; while (med - v > 9) v += 12; pitch[f] = v;
      }
    }
    for (let f = 0; f < nF; f++) {
      tmp.length = 0; for (let k = -3; k <= 3; k++) { const v = pitch[f + k]; if (v > 0) tmp.push(v); }
      sm[f] = (pitch[f] > 0 && tmp.length >= 4) ? tmp.sort((p, q) => p - q)[tmp.length >> 1] : 0;
    }
    const notes = [], fs = H / SR;
    let start = -1, acc = 0, cnt = 0;
    const close = (end) => {
      if (start >= 0 && cnt > 0) { const m = Math.round(acc / cnt), dur = (end - start) * fs; if (dur >= 0.09 && m > 30 && m < 96) notes.push({ t: start * fs + W / 2 / SR, d: dur, m }); }
      start = -1; acc = 0; cnt = 0;
    };
    for (let f = 0; f < nF; f++) {
      const v = sm[f];
      if (v <= 0) { close(f); continue; }
      if (start < 0) { start = f; acc = v; cnt = 1; continue; }
      if (Math.abs(v - acc / cnt) > 0.9) { close(f); start = f; acc = v; cnt = 1; } else { acc += v; cnt++; }
    }
    close(nF);
    // unir notas iguales separadas por huecos muy cortos
    const out = [];
    for (const n of notes) { const p = out[out.length - 1]; if (p && p.m === n.m && n.t - (p.t + p.d) < 0.12) p.d = n.t + n.d - p.t; else out.push(n); }
    progress(1);
    return out;
  }


  // ---------- SEGUIMIENTO DE TONO cuadro a cuadro (YIN) ----------
  // Devuelve f0 en Hz por cuadro (0 = sin voz). hopSec = segundos por cuadro.
  function pitchTrack(x, sr, opts) {
    opts = opts || {};
    const SR = 22050, y = resample(x, sr, SR), W = opts.win || 512, H = opts.hop || 256;
    const fMin = opts.fMin || 70, fMax = opts.fMax || 1000;
    const tMin = Math.floor(SR / fMax), tMax = Math.ceil(SR / fMin);
    const nF = Math.max(0, Math.floor((y.length - W - tMax) / H));
    const hz = new Float32Array(nF), en = new Float32Array(nF), d = new Float32Array(tMax + 2);
    let maxE = 0;
    for (let f = 0; f < nF; f++) { const o = f * H; let e = 0; for (let i = 0; i < W; i++) e += y[o + i] * y[o + i]; en[f] = Math.sqrt(e / W); if (en[f] > maxE) maxE = en[f]; }
    const gate = maxE * (opts.gate || 0.04);
    for (let f = 0; f < nF; f++) {
      if (en[f] < gate) continue;
      const o = f * H; let run = 0, found = -1;
      d[0] = 1;
      for (let tau = 1; tau <= tMax; tau++) {
        let s = 0; for (let i = 0; i < W; i++) { const v = y[o + i] - y[o + i + tau]; s += v * v; }
        run += s; d[tau] = run > 0 ? s * tau / run : 1;
      }
      for (let tau = tMin; tau < tMax; tau++) if (d[tau] < 0.25) { while (tau + 1 < tMax && d[tau + 1] < d[tau]) tau++; found = tau; break; }
      if (found < 0) continue;
      const a = d[found - 1], b = d[found], c = d[found + 1];
      const den = a - 2 * b + c;
      const sh = den > 1e-9 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0;
      const v = SR / (found + sh); if (v > 0 && isFinite(v)) hz[f] = v;
    }
    // mediana 5 para quitar saltos de octava sueltos
    const out = new Float32Array(nF), tmp = [];
    for (let f = 0; f < nF; f++) {
      if (!hz[f]) continue; tmp.length = 0;
      for (let k = -2; k <= 2; k++) if (hz[f + k] > 0) tmp.push(hz[f + k]);
      tmp.sort((p, q) => p - q); const med = tmp[tmp.length >> 1];
      let v = hz[f]; for (let g = 0; g < 4 && v > med * 1.6; g++) v /= 2; for (let g = 0; g < 4 && v < med / 1.6; g++) v *= 2; out[f] = v;
    }
    return { hz: out, hopSec: H / SR, en };
  }

  // ---------- AFINACIÓN AUTOMÁTICA (TD-PSOLA) ----------
  // Lleva cada nota de la toma hacia la melodía guía (voz de Suno) o hacia la escala.
  // opts: { guide: {hz, hopSec} | null, scale: [pcs] | null, strength 0..1, speed (s de reacción) }
  function tuneVoice(x, sr, opts, progress) {
    progress = progress || (() => {});
    const strength = opts.strength == null ? 0.8 : opts.strength, speed = opts.speed == null ? 0.04 : opts.speed;
    const pt = pitchTrack(x, sr); progress(0.25);
    const n = pt.hz.length, ratio = new Float32Array(n).fill(1);
    const midi = (f) => 69 + 12 * Math.log2(f / 440);
    const g = opts.guide;
    let prev = 1; const alpha = Math.min(1, pt.hopSec / Math.max(0.001, speed));
    for (let f = 0; f < n; f++) {
      const f0 = pt.hz[f];
      if (!f0) { ratio[f] = 1; prev = 1; continue; }
      const s = midi(f0);
      let target = null;
      if (g) {
        const gi = Math.round(f * pt.hopSec / g.hopSec);
        // buscar la guía con voz más cercana (±60 ms)
        for (let k = 0; k <= 5 && target == null; k++) for (const j of [gi - k, gi + k]) { const gf = g.hz[j]; if (gf > 0) { const gm = midi(gf); target = gm + 12 * Math.round((s - gm) / 12); break; } }
      }
      if (target == null && opts.scale && opts.scale.length) {
        let best = Math.round(s), bd = 99;
        for (let m = Math.floor(s) - 2; m <= Math.ceil(s) + 2; m++) if (opts.scale.includes(((m % 12) + 12) % 12) && Math.abs(m - s) < bd) { bd = Math.abs(m - s); best = m; }
        target = best;
      }
      if (target == null) target = Math.round(s);
      const want = Math.pow(2, (target - s) * strength / 12);
      prev = prev + (want - prev) * alpha; ratio[f] = Math.max(0.5, Math.min(2, prev));
    }
    // marcas de periodo en la señal original
    const N = x.length, hopS = pt.hopSec * sr;
    const f0At = (i) => { const f = Math.min(n - 1, Math.max(0, Math.round(i / hopS))); return pt.hz[f]; };
    const rAt = (i) => { const f = Math.min(n - 1, Math.max(0, Math.round(i / hopS))); return ratio[f]; };
    const marks = [], unv = Math.round(sr * 0.008);
    let i = 0;
    while (i < N) {
      const f0 = f0At(i);
      if (f0 > 0) {
        const P = sr / f0;
        // ajustar al pico local para que las marcas caigan en el mismo punto del ciclo
        let best = i, bv = -1; const a = Math.max(0, Math.round(i - P / 4)), z = Math.min(N - 1, Math.round(i + P / 4));
        for (let k = a; k <= z; k++) if (x[k] > bv) { bv = x[k]; best = k; }
        if (marks.length && best <= marks[marks.length - 1].t + P * 0.5) best = Math.round(marks[marks.length - 1].t + P);
        marks.push({ t: best, P, v: true }); i = Math.round(best + P);
      } else { marks.push({ t: i, P: unv, v: false }); i += unv; }
    }
    progress(0.5);
    const y = new Float32Array(N), wsum = new Float32Array(N);
    let ts = 0, mi = 0;
    while (ts < N) {
      while (mi + 1 < marks.length && Math.abs(marks[mi + 1].t - ts) <= Math.abs(marks[mi].t - ts)) mi++;
      const m = marks[mi], P = m.P, r = m.v ? rAt(m.t) : 1;
      const L = Math.max(4, Math.round(P)), sh = Math.round(ts) - m.t;
      for (let k = -L; k < L; k++) {
        const a = m.t + k, b = a + sh; if (a < 0 || a >= N || b < 0 || b >= N) continue;
        const w = 0.5 + 0.5 * Math.cos(Math.PI * k / L);
        y[b] += x[a] * w; wsum[b] += w;
      }
      ts += P / r;
      if ((mi & 1023) === 0) progress(0.5 + 0.5 * ts / N);
    }
    for (let k = 0; k < N; k++) y[k] = wsum[k] > 0.15 ? y[k] / wsum[k] : y[k] / 0.15;
    progress(1);
    return y;
  }

  // ---------- ALINEAR una toma con la guía (correlación de envolventes) ----------
  function alignOffset(ref, take, sr, maxSec) {
    const hop = Math.round(sr * 0.005), env = (x) => { const n = Math.floor(x.length / hop), e = new Float32Array(n); for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < hop; k++) { const v = x[i * hop + k]; s += v * v; } e[i] = Math.sqrt(s / hop); } let p = 0; for (let i = 1; i < n; i++) { const d = e[i] - p; p = e[i]; e[i] = Math.max(0, d) + e[i] * 0.3; } return e; };
    const A = env(ref), B = env(take), M = Math.round(maxSec * sr / hop);
    let best = 0, bv = -Infinity;
    for (let lag = -M; lag <= M; lag++) {
      let s = 0; for (let i = 0; i < B.length; i++) { const j = i + lag; if (j >= 0 && j < A.length) s += A[j] * B[i]; }
      if (s > bv) { bv = s; best = lag; }
    }
    return best * hop / sr; // segundos que hay que ADELANTAR la toma (positivo = la toma va después)
  }

  // ---------- MASTER: sonoridad LUFS + limitador ----------
  function biquad(x, b0, b1, b2, a1, a2) { const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < x.length; i++) { const v = x[i], o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o; } return y; }
  function kWeight(x, sr) {
    // pre-filtro de alto estante + paso alto (ITU-R BS.1770), coeficientes para cualquier sr
    let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196, K = Math.tan(Math.PI * f0 / sr);
    const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416), a0 = 1 + K / Q + K * K;
    let y = biquad(x, (Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0);
    f0 = 38.13547087602444; Q = 0.5003270373238773; K = Math.tan(Math.PI * f0 / sr);
    const d = 1 + K / Q + K * K;
    return biquad(y, 1, -2, 1, 2 * (K * K - 1) / d, (1 - K / Q + K * K) / d);
  }
  function loudness(chs, sr) {
    const kw = chs.map(c => kWeight(c, sr)), B = Math.round(sr * 0.4), S = Math.round(sr * 0.1), n = kw[0].length, blocks = [];
    for (let o = 0; o + B <= n; o += S) { let z = 0; for (const c of kw) { let s = 0; for (let i = o; i < o + B; i++) s += c[i] * c[i]; z += s / B; } blocks.push(z); }
    const L = (z) => -0.691 + 10 * Math.log10(z + 1e-12);
    let g = blocks.filter(z => L(z) > -70); if (!g.length) return -70;
    const rel = L(g.reduce((a, b) => a + b, 0) / g.length) - 10;
    g = g.filter(z => L(z) > rel); if (!g.length) return -70;
    return L(g.reduce((a, b) => a + b, 0) / g.length);
  }
  function master(chs, sr, opts, progress) {
    opts = opts || {}; progress = progress || (() => {});
    const target = opts.lufs == null ? -14 : opts.lufs, ceil = Math.pow(10, (opts.ceiling == null ? -1 : opts.ceiling) / 20);
    const before = loudness(chs, sr); progress(0.3);
    const gain = Math.pow(10, (target - before) / 20);
    const n = chs[0].length, look = Math.round(sr * 0.005), rel = Math.exp(-1 / (sr * 0.08));
    // envolvente de pico con anticipación
    const need = new Float32Array(n);
    for (let i = 0; i < n; i++) { let p = 0; for (const c of chs) { const a = Math.abs(c[i] * gain); if (a > p) p = a; } need[i] = p > ceil ? ceil / p : 1; }
    const gr = new Float32Array(n); let cur = 1;
    // mínimo en ventana de anticipación (deque simple)
    const q = []; 
    for (let i = 0; i < n + look; i++) {
      if (i < n) { while (q.length && need[q[q.length - 1]] >= need[i]) q.pop(); q.push(i); }
      const j = i - look; if (j < 0) continue;
      while (q.length && q[0] < j) q.shift();
      const m = q.length ? need[q[0]] : 1;
      cur = m < cur ? m : 1 - (1 - cur) * rel; if (cur > 1) cur = 1; if (m < cur) cur = m;
      gr[j] = cur;
      if ((j & 262143) === 0) progress(0.3 + 0.6 * j / n);
    }
    const out = chs.map(c => { const o = new Float32Array(n); for (let i = 0; i < n; i++) { let v = c[i] * gain * gr[i]; if (v > ceil) v = ceil; else if (v < -ceil) v = -ceil; o[i] = v; } return o; });
    progress(1);
    return { channels: out, before, after: loudness(out, sr) };
  }

  // ---------- preparar grabaciones para entrenar un modelo de voz ----------
  // Quita silencios y corta en trozos de ~10 s.
  function datasetChunks(x, sr, chunkSec) {
    chunkSec = chunkSec || 10;
    const hop = Math.round(sr * 0.02), n = Math.floor(x.length / hop), e = new Float32Array(n); let mx = 0;
    for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < hop; k++) { const v = x[i * hop + k]; s += v * v; } e[i] = Math.sqrt(s / hop); if (e[i] > mx) mx = e[i]; }
    const keep = []; const thr = mx * 0.03;
    for (let i = 0; i < n; i++) { let on = false; for (let k = -10; k <= 10; k++) if (e[i + k] > thr) { on = true; break; } if (on) keep.push(i); }
    const cleaned = new Float32Array(keep.length * hop); keep.forEach((i, j) => cleaned.set(x.subarray(i * hop, i * hop + hop), j * hop));
    const L = Math.round(chunkSec * sr), chunks = [];
    for (let o = 0; o + sr * 2 < cleaned.length; o += L) chunks.push(cleaned.slice(o, Math.min(cleaned.length, o + L)));
    let peak = 0, clip = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > peak) peak = a; if (a > 0.985) clip++; }
    const sorted = Array.from(e).sort((a, b) => a - b), noise = sorted[Math.floor(sorted.length * 0.1)] || 0;
    return { chunks, seconds: cleaned.length / sr, peak, clipPct: clip / x.length * 100, snrDb: 20 * Math.log10((mx + 1e-9) / (noise + 1e-9)) };
  }


  // ---------- DOBLAJE GUIADO SIN IA (alineación sílaba por sílaba, estilo VocAlign) ----------
  // Rasgos tipo MFCC cada 10 ms
  function dtwFeatures(x, sr) {
    const SR = 16000, y = resample(x, sr, SR), N = 512, H = 160, nb = 26, nc = 13;
    const nF = Math.max(1, Math.floor((y.length - N) / H) + 1), { win } = tables(N);
    const mel = (f) => 2595 * Math.log10(1 + f / 700), imel = (m) => 700 * (Math.pow(10, m / 2595) - 1);
    const lo = mel(90), hi = mel(7000), edges = [];
    for (let b = 0; b < nb + 2; b++) edges.push(Math.round(imel(lo + (hi - lo) * b / (nb + 1)) / SR * N));
    const re = new Float32Array(N), im = new Float32Array(N), band = new Float32Array(nb);
    const F = new Float32Array(nF * nc), E = new Float32Array(nF);
    for (let f = 0; f < nF; f++) {
      const o = f * H; for (let i = 0; i < N; i++) { re[i] = (y[o + i] || 0) * win[i]; im[i] = 0; }
      fft(re, im, false);
      let tot = 0;
      for (let b = 0; b < nb; b++) {
        const a = edges[b], c = edges[b + 1], z = edges[b + 2]; let s = 0;
        for (let k = a; k <= z; k++) { const w = k <= c ? (k - a) / Math.max(1, c - a) : (z - k) / Math.max(1, z - c); s += w * (re[k] * re[k] + im[k] * im[k]); }
        band[b] = Math.log(s + 1e-9); tot += s;
      }
      E[f] = Math.log(tot + 1e-9);
      for (let c = 1; c < nc; c++) { let s = 0; for (let b = 0; b < nb; b++) s += band[b] * Math.cos(Math.PI * c * (b + 0.5) / nb); F[f * nc + c] = s / nb; }
    }
    // energía normalizada como rasgo 0 (marca silencios y ataques)
    let mx = -Infinity; for (let f = 0; f < nF; f++) mx = Math.max(mx, E[f]);
    for (let f = 0; f < nF; f++) F[f * nc] = Math.max(-6, E[f] - mx) * 0.35;
    return { F, nF, nc, hop: H / SR, E, mx };
  }
  // DTW con banda: devuelve, para cada fotograma de la guía, el tiempo (s) correspondiente en la toma
  function dtwMap(A, B, bandSec) {
    const nA = A.nF, nB = B.nF, nc = A.nc, W = Math.max(5, Math.round(bandSec / A.hop)), BW = 2 * W + 1;
    const D = new Float32Array(nA * BW).fill(Infinity), P = new Uint8Array(nA * BW);
    const dist = (i, j) => { let s = 0; const a = i * nc, b = j * nc; for (let c = 0; c < nc; c++) { const v = A.F[a + c] - B.F[b + c]; s += v * v; } return Math.sqrt(s); };
    const pen = 0.15;
    for (let i = 0; i < nA; i++) {
      for (let k = 0; k < BW; k++) {
        const j = i + k - W; if (j < 0 || j >= nB) continue;
        const d = dist(i, j); let best = Infinity, dir = 0;
        if (i === 0 && j === 0) { best = 0; }
        else {
          if (i > 0) { const v = D[(i - 1) * BW + k]; if (v < best) { best = v; dir = 1; } }        // (i-1, j-1)
          if (i > 0 && k + 1 < BW) { const v = D[(i - 1) * BW + k + 1] + pen; if (v < best) { best = v; dir = 2; } } // (i-1, j)
          if (k > 0) { const v = D[i * BW + k - 1] + pen; if (v < best) { best = v; dir = 3; } }     // (i, j-1)
        }
        D[i * BW + k] = best + d; P[i * BW + k] = dir;
      }
    }
    // fin: mejor j en la última fila
    let i = nA - 1, k = W, bv = Infinity; for (let kk = 0; kk < BW; kk++) { const j = i + kk - W; if (j < 0 || j >= nB) continue; if (D[i * BW + kk] < bv) { bv = D[i * BW + kk]; k = kk; } }
    const sum = new Float32Array(nA), cnt = new Float32Array(nA);
    while (i >= 0 && k >= 0 && k < BW) {
      const j = i + k - W; sum[i] += j; cnt[i]++;
      const dir = P[i * BW + k]; if (i === 0 && j <= 0) break;
      if (dir === 1) i--; else if (dir === 2) { i--; k++; } else if (dir === 3) k--; else break;
    }
    const map = new Float32Array(nA);
    for (let t = 0; t < nA; t++) map[t] = cnt[t] ? sum[t] / cnt[t] : (t ? map[t - 1] + 1 : 0);
    // suavizar (60 ms) y limitar la velocidad de deformación entre 0.5x y 2x
    const sm = new Float32Array(nA), R = 3;
    for (let t = 0; t < nA; t++) { let s = 0, n = 0; for (let q = -R; q <= R; q++) { const v = map[t + q]; if (v !== undefined) { s += v; n++; } } sm[t] = s / n; }
    for (let t = 1; t < nA; t++) sm[t] = Math.min(sm[t - 1] + 2, Math.max(sm[t - 1] + 0.5, sm[t]));
    for (let t = 0; t < nA; t++) sm[t] *= B.hop;
    return { map: sm, hop: A.hop };
  }
  // WSOLA con mapa de tiempo variable (no cambia el tono ni el timbre)
  function wsolaMap(x, sr, mapAt, outLen) {
    const N = Math.round(sr * 0.04) & ~1, Ho = N >> 1, tol = Math.round(sr * 0.012), w = new Float32Array(N);
    for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    const y = new Float32Array(outLen + N), ws = new Float32Array(outLen + N), maxS = x.length - N;
    let prev = -1;
    for (let o = 0; o < outLen; o += Ho) {
      let want = Math.round(mapAt(o / sr) * sr), best = Math.max(0, Math.min(maxS, want));
      const nat = prev + Ho;
      if (prev >= 0 && nat >= 0 && nat <= maxS) {
        let bv = -Infinity, cb = best;
        for (let d = -tol; d <= tol; d += 4) { const s = want + d; if (s < 0 || s > maxS) continue; let c = 0; for (let k = 0; k < N; k += 8) c += x[s + k] * x[nat + k]; if (c > bv) { bv = c; cb = s; } }
        bv = -Infinity; best = cb;
        for (let d = -4; d <= 4; d++) { const s = cb + d; if (s < 0 || s > maxS) continue; let c = 0; for (let k = 0; k < N; k += 2) c += x[s + k] * x[nat + k]; if (c > bv) { bv = c; best = s; } }
      }
      if (best < 0 || best > maxS) { prev = -1; continue; }
      for (let k = 0; k < N; k++) { y[o + k] += x[best + k] * w[k]; ws[o + k] += w[k]; }
      prev = best;
    }
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) out[i] = ws[i] > 0.05 ? y[i] / ws[i] : y[i];
    return out;
  }
  // Alinea una toma con la voz guía (mismo tramo). Devuelve la toma deformada, ya en el tiempo de la guía.
  function alignTake(take, sr, ref, refSr, progress) {
    progress = progress || (() => {});
    const A = dtwFeatures(ref, refSr); progress(0.2);
    const B = dtwFeatures(take, sr); progress(0.4);
    const { map, hop } = dtwMap(A, B, 0.45); progress(0.7);
    const n = map.length, mapAt = (t) => { const p = t / hop, i = Math.floor(p); if (i >= n - 1) return map[n - 1] + (t - (n - 1) * hop); if (i < 0) return t; return map[i] + (map[i + 1] - map[i]) * (p - i); };
    const outLen = Math.round(ref.length / refSr * sr);
    const y = wsolaMap(take, sr, mapAt, outLen); progress(1);
    // cuánto se movió (para informar)
    let dev = 0; for (let t = 0; t < n; t++) dev = Math.max(dev, Math.abs(map[t] - t * hop));
    return { x: y, maxShift: dev };
  }

  // ---------- TRANSFORMAR TIMBRE SIN IA (formantes + color de voz) ----------
  // Envolvente espectral promedio (cepstro suavizado) de los fotogramas con voz
  function voiceProfile(x, sr) {
    const N = 2048, H = 1024, nb = N / 2 + 1, { win } = tables(N), L = Math.round(sr * 0.0011);
    const re = new Float32Array(N), im = new Float32Array(N), acc = new Float64Array(nb);
    let nF = Math.floor((x.length - N) / H), used = 0, mx = 0;
    const en = new Float32Array(Math.max(0, nF));
    for (let f = 0; f < nF; f++) { let s = 0; for (let i = 0; i < N; i += 4) s += x[f * H + i] * x[f * H + i]; en[f] = s; mx = Math.max(mx, s); }
    for (let f = 0; f < nF; f++) {
      if (en[f] < mx * 0.02) continue;
      for (let i = 0; i < N; i++) { re[i] = x[f * H + i] * win[i]; im[i] = 0; }
      fft(re, im, false);
      const env = cepEnv(re, im, N, L);
      for (let k = 0; k < nb; k++) acc[k] += env[k];
      used++;
    }
    const prof = new Float32Array(nb); for (let k = 0; k < nb; k++) prof[k] = used ? acc[k] / used : 0;
    const p = pitchTrack(x, sr), v = [...p.hz].filter(h => h > 0).sort((a, b) => a - b);
    return { env: prof, f0: v.length ? v[v.length >> 1] : 0, N, sr, frames: used };
  }
  // log-envolvente por cepstro (re, im = espectro); devuelve Float32Array(nb) en log natural
  function cepEnv(re, im, N, L) {
    const nb = N / 2 + 1, cr = new Float32Array(N), ci = new Float32Array(N);
    for (let k = 0; k < N; k++) { const kk = k < nb ? k : N - k; cr[k] = Math.log(Math.hypot(re[kk], im[kk]) + 1e-7); ci[k] = 0; }
    fft(cr, ci, true);
    for (let q = 0; q < N; q++) { const qq = q < N / 2 ? q : N - q; const w = qq === 0 ? 1 : (qq < L ? 1 : (qq < L + 6 ? 0.5 + 0.5 * Math.cos(Math.PI * (qq - L) / 6) : 0)); cr[q] *= w; ci[q] *= w; }
    fft(cr, ci, false);
    const s = cr[0] !== cr[0] ? 1 : 1, out = new Float32Array(nb);
    // fft(true) puede o no escalar: normalizar por la media del log original
    for (let k = 0; k < nb; k++) out[k] = cr[k];
    return out;
  }
  // factor de formantes que mejor lleva la envolvente "a" hacia "b"
  function bestWarp(a, b, sr, N) {
    const nb = a.length, lo = Math.round(250 / sr * N), hi = Math.round(5000 / sr * N);
    const norm = (v) => { let m = 0; for (let k = lo; k < hi; k++) m += v[k]; m /= (hi - lo); return (k) => v[k] - m; };
    const B = norm(b);
    let best = 1, bv = Infinity;
    for (let al = 0.8; al <= 1.25001; al += 0.01) {
      const wa = warpEnv(a, al), A = norm(wa); let s = 0;
      for (let k = lo; k < hi; k++) { const d = A(k) - B(k); s += d * d; }
      if (s < bv) { bv = s; best = al; }
    }
    return best;
  }
  function warpEnv(env, al) { const nb = env.length, o = new Float32Array(nb); for (let k = 0; k < nb; k++) { const p = k / al, i = Math.floor(p); o[k] = i >= nb - 1 ? env[nb - 1] : env[i] + (env[i + 1] - env[i]) * (p - i); } return o; }
  // Transforma la voz x (guía de Suno) hacia el perfil "me" (tu voz). opts: { octave: -1|0|1, amount 0..1 }
  function morphVoice(x, sr, me, opts, progress) {
    progress = progress || (() => {});
    const amount = opts.amount == null ? 0.8 : opts.amount;
    let src = x, r = 1;
    if (opts.octave) { r = Math.pow(2, opts.octave); src = stretchPitch(x, 1, 12 * opts.octave, p => progress(p * 0.3)); }
    if (src.length > x.length) src = src.subarray(0, x.length);
    progress(0.3);
    const prof = voiceProfile(x, sr); progress(0.4);
    const N = 2048, H = 512, nb = N / 2 + 1, { win } = tables(N), L = Math.round(sr * 0.0011);
    // perfil de tu voz llevado a esta frecuencia de muestreo/tamaño
    const meEnv = me.N === N && me.sr === sr ? me.env : (() => { const o = new Float32Array(nb); for (let k = 0; k < nb; k++) { const f = k * sr / N, p = f / me.sr * me.N, i = Math.floor(p); o[k] = i >= me.env.length - 1 ? me.env[me.env.length - 1] : me.env[i] + (me.env[i + 1] - me.env[i]) * (p - i); } return o; })();
    const alpha = bestWarp(prof.env, meEnv, sr, N);
    const alEff = 1 + (alpha - 1) * amount;            // formantes deseados
    const alApply = alEff / r;                         // el cambio de octava ya movió los formantes por r
    // EQ de color: tu envolvente / la de Suno ya deformada (suave, limitada a ±12 dB)
    const warped = warpEnv(prof.env, alEff), eq = new Float32Array(nb);
    for (let k = 0; k < nb; k++) eq[k] = Math.max(-1.4, Math.min(1.4, (meEnv[k] - warped[k]))) * amount;
    const eqS = new Float32Array(nb); for (let k = 0; k < nb; k++) { let s = 0, n = 0; for (let q = -8; q <= 8; q++) { const v = eq[k + q]; if (v !== undefined) { s += v; n++; } } eqS[k] = s / n; }
    let eqMean = 0; for (let k = 0; k < nb; k++) eqMean += eqS[k]; eqMean /= nb; for (let k = 0; k < nb; k++) eqS[k] -= eqMean;
    const nF = Math.floor((src.length - N) / H) + 1, y = new Float32Array(src.length + N), ws = new Float32Array(src.length + N);
    const re = new Float32Array(N), im = new Float32Array(N);
    let pk = 0; for (let i = 0; i < src.length; i += 64) pk = Math.max(pk, Math.abs(src[i]));
    const silence = pk * pk * N * 0.375 * 1e-5; // ~ -50 dB respecto al pico
    for (let f = 0; f < nF; f++) {
      const o = f * H; let fe = 0; for (let i = 0; i < N; i++) { re[i] = (src[o + i] || 0) * win[i]; im[i] = 0; fe += re[i] * re[i]; }
      if (fe < silence) { for (let i = 0; i < N; i++) { y[o + i] += re[i] * win[i]; ws[o + i] += win[i] * win[i]; } continue; }
      fft(re, im, false);
      const env = cepEnv(re, im, N, L), envW = warpEnv(env, alApply);
      for (let k = 0; k < nb; k++) {
        const g = Math.exp(Math.max(-4, Math.min(4, envW[k] - env[k] + eqS[k])));
        re[k] *= g; im[k] *= g; if (k > 0 && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; }
      }
      fft(re, im, true);
      for (let i = 0; i < N; i++) { y[o + i] += re[i] * win[i]; ws[o + i] += win[i] * win[i]; }
      if ((f & 127) === 0) progress(0.4 + 0.6 * f / nF);
    }
    const out = new Float32Array(src.length);
    // igualar nivel RMS con el original
    let e0 = 0, e1 = 0;
    for (let i = 0; i < out.length; i++) { out[i] = ws[i] > 1e-3 ? y[i] / ws[i] : 0; e1 += out[i] * out[i]; e0 += (src[i] || 0) * (src[i] || 0); }
    const gn = e1 > 0 ? Math.sqrt(e0 / e1) : 1; for (let i = 0; i < out.length; i++) out[i] *= gn;
    progress(1);
    return { x: out, alpha: alEff, myF0: me.f0, sunoF0: prof.f0 };
  }


  // ---------- SEPARACIÓN NEURONAL POR INSTRUMENTOS (Spleeter 4 stems): espectros y reconstrucción ----------
  // Tramos de 512 cuadros (≈11.9 s) con ventana Hann de 4096 y salto de 1024, como el modelo original.
  const SP = { N: 4096, H: 1024, T: 512, F: 1024 };
  function sepWin() { const w = new Float32Array(SP.N); for (let i = 0; i < SP.N; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / SP.N); return w; }
  // L, R: muestras del tramo empezando 2048 antes del primer cuadro. Devuelve |STFT| [T][F][2] (para la red)
  function sepSpec(L, R, T = SP.T) {
    const { N, H, F } = SP, w = sepWin(), out = new Float32Array(T * F * 2), re = new Float32Array(N), im = new Float32Array(N);
    for (let t = 0; t < T; t++) {
      const o = t * H; if (o >= L.length) break;
      for (let c = 0; c < 2; c++) {
        const x = c ? R : L;
        for (let i = 0; i < N; i++) { re[i] = (x[o + i] || 0) * w[i]; im[i] = 0; }
        fft(re, im, false);
        const b = t * F * 2 + c;
        for (let k = 0; k < F; k++) out[b + k * 2] = Math.hypot(re[k], im[k]);
      }
    }
    return out;
  }
  // Aplica las 4 máscaras (Uint8: 255·√sigmoide) y reconstruye cada instrumento en el tramo
  function sepApply(L, R, masks, nValid, T = SP.T) {
    const { N, H, F } = SP, w = sepWin(), K = masks.length, nb = N / 2 + 1, len = L.length;
    const outs = []; for (let i = 0; i < K; i++) outs.push([new Float32Array(len), new Float32Array(len)]);
    const re = new Float32Array(N), im = new Float32Array(N), yr = new Float32Array(N), yi = new Float32Array(N);
    const s2 = new Float32Array(K * F), ratio = new Float32Array(K * nb);
    for (let t = 0; t < Math.min(T, nValid); t++) {
      const o = t * H; if (o >= len) break;
      for (let c = 0; c < 2; c++) {
        const x = c ? R : L;
        for (let i = 0; i < N; i++) { re[i] = (x[o + i] || 0) * w[i]; im[i] = 0; }
        fft(re, im, false);
        const b = t * F * 2 + c;
        for (let i = 0; i < K; i++) for (let k = 0; k < F; k++) { const q = masks[i][b + k * 2] / 255, s = q * q; s2[i * F + k] = s * s; }
        const avg = new Float32Array(K);
        for (let k = 0; k < F; k++) {
          let d = 1e-12; for (let i = 0; i < K; i++) d += s2[i * F + k];
          for (let i = 0; i < K; i++) { const r = (s2[i * F + k] + 0.25e-12) / d; ratio[i * nb + k] = r; avg[i] += r / F; }
        }
        for (let i = 0; i < K; i++) for (let k = F; k < nb; k++) ratio[i * nb + k] = avg[i]; // extensión "promedio" sobre 11 kHz
        for (let i = 0; i < K; i++) {
          for (let k = 0; k < nb; k++) { const g = ratio[i * nb + k]; yr[k] = re[k] * g; yi[k] = im[k] * g; }
          for (let k = 1; k < N / 2; k++) { yr[N - k] = yr[k]; yi[N - k] = -yi[k]; }
          fft(yr, yi, true);
          const y = outs[i][c];
          for (let n = 0; n < N; n++) { const j = o + n; if (j < len) y[j] += yr[n] * w[n] / 1.5; }
        }
      }
    }
    return outs;
  }

  return { fft, analyze, isolateVocals, stretchPitch, trackMelody, pitchTrack, tuneVoice, alignOffset, loudness, master, datasetChunks, alignTake, voiceProfile, morphVoice, sepSpec, sepApply, resample, toMono };
})();

if (typeof module !== 'undefined') module.exports = DSP;
