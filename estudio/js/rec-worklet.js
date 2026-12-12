/* Graba el micrófono con la hora exacta del reloj de audio (para que tu voz quede en tiempo con la pista). */
class Rec extends AudioWorkletProcessor {
  constructor() {
    super(); this.on = true; this.buf = new Float32Array(4096); this.n = 0; this.start = -1;
    this.port.onmessage = (e) => { if (e.data === 'stop') { this.flush(); this.on = false; } };
  }
  flush() { if (this.n) { this.port.postMessage({ frame: this.start, data: this.buf.slice(0, this.n) }); this.n = 0; this.start = -1; } }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        if (this.start < 0) this.start = currentFrame + i;
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) this.flush();
      }
    }
    return this.on;
  }
}
registerProcessor('rec', Rec);
