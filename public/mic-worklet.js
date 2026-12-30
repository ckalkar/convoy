class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.out = new Uint8Array(800); this.n = 0; this.acc = 0; this.cnt = 0; this.ph = 0; }
  process(inputs) {
    const x = inputs[0][0]; if (!x) return true;
    for (let i = 0; i < x.length; i++) {          // average down to 8 kHz
      this.acc += x[i]; this.cnt++; this.ph += 8000 / sampleRate;
      if (this.ph < 1) continue;
      this.ph -= 1; this.out[this.n++] = mu(this.acc / this.cnt); this.acc = this.cnt = 0;
      if (this.n === 800) { this.port.postMessage(this.out.slice().buffer); this.n = 0; }
    }
    return true;
  }
}
function mu(f) {
  let s = Math.max(-32635, Math.min(32635, Math.round(f * 32768))); const sign = s < 0 ? 128 : 0; if (sign) s = -s;
  s += 132; let e = 7; for (let m = 0x4000; e > 0 && !(s & m); m >>= 1) e--;
  return ~(sign | (e << 4) | ((s >> (e + 3)) & 15)) & 255;
}
registerProcessor('mic', Mic);
