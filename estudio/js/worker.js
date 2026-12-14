/* Worker de cálculo pesado: análisis, aislamiento de voz, tempo/tono, melodía y MP3. */
importScripts('dsp.js');
let lameLoaded = false;

self.onmessage = (ev) => {
  const { id, cmd, data } = ev.data;
  const progress = (p) => self.postMessage({ id, progress: p });
  try {
    let result, transfer = [];
    if (cmd === 'analyze') {
      result = DSP.analyze(data.channels, data.sampleRate, progress);
    } else if (cmd === 'isolate') {
      const v = DSP.isolateVocals(data.L, data.R, data.sampleRate, data.opts, progress);
      result = v; transfer = [v.buffer];
    } else if (cmd === 'stretch') {
      const out = data.channels.map((c, i) => DSP.stretchPitch(c, data.stretch, data.semis, p => progress((i + p) / data.channels.length)));
      result = out; transfer = out.map(c => c.buffer);
    } else if (cmd === 'melody') {
      result = DSP.trackMelody(data.x, data.sampleRate, progress);
    } else if (cmd === 'pitch') {
      result = DSP.pitchTrack(data.x, data.sampleRate);
    } else if (cmd === 'tune') {
      const y = DSP.tuneVoice(data.x, data.sampleRate, data.opts, progress); result = y; transfer = [y.buffer];
    } else if (cmd === 'align') {
      result = DSP.alignOffset(data.ref, data.take, data.sampleRate, data.maxSec || 0.6);
    } else if (cmd === 'master') {
      result = DSP.master(data.channels, data.sampleRate, data.opts, progress); transfer = result.channels.map(c => c.buffer);
    } else if (cmd === 'alignTake') {
      result = DSP.alignTake(data.take, data.sampleRate, data.ref, data.refRate, progress); transfer = [result.x.buffer];
    } else if (cmd === 'profile') {
      result = DSP.voiceProfile(data.x, data.sampleRate);
    } else if (cmd === 'morph') {
      result = DSP.morphVoice(data.x, data.sampleRate, data.me, data.opts, progress); transfer = [result.x.buffer];
    } else if (cmd === 'sepSpec') {
      result = DSP.sepSpec(data.L, data.R, data.T); transfer = [result.buffer];
    } else if (cmd === 'sepApply') {
      result = DSP.sepApply(data.L, data.R, data.masks, data.nValid, data.T); transfer = result.flatMap(s => [s[0].buffer, s[1].buffer]);
    } else if (cmd === 'dataset') {
      result = DSP.datasetChunks(data.x, data.sampleRate, data.chunkSec); transfer = result.chunks.map(c => c.buffer);
    } else if (cmd === 'mp3') {
      if (!lameLoaded) { importScripts('vendor/lame.min.js'); lameLoaded = true; }
      const { L, R, sampleRate, kbps } = data;
      const enc = new lamejs.Mp3Encoder(2, sampleRate, kbps || 160);
      const toI16 = (f) => { const o = new Int16Array(f.length); for (let i = 0; i < f.length; i++) { const s = Math.max(-1, Math.min(1, f[i])); o[i] = s < 0 ? s * 32768 : s * 32767; } return o; };
      const l = toI16(L), r = toI16(R), chunks = [], B = 1152 * 20;
      for (let i = 0; i < l.length; i += B) {
        const buf = enc.encodeBuffer(l.subarray(i, i + B), r.subarray(i, i + B));
        if (buf.length) chunks.push(new Uint8Array(buf));
        if ((i / B & 15) === 0) progress(i / l.length);
      }
      const end = enc.flush(); if (end.length) chunks.push(new Uint8Array(end));
      result = new Blob(chunks, { type: 'audio/mpeg' });
    } else throw new Error('Comando desconocido ' + cmd);
    self.postMessage({ id, result }, transfer);
  } catch (e) {
    self.postMessage({ id, error: String(e && e.message || e) });
  }
};
