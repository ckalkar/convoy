// Walkie-talkie. Voice is cut into 100 ms slices of 8 kHz mu-law (64 kbit/s, phone quality),
// which every phone browser can both record and play, and relayed by the server.
class Radio {
  constructor(onslice) { this.onslice = onslice; this.at = 0; this.muted = false; }
  unlock() {                      // must run inside a tap, or phones refuse to play sound
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    this.ctx ??= new C(); this.ctx.resume?.();
  }
  async start() {
    this.unlock(); this.want = true;
    if (!navigator.mediaDevices?.getUserMedia) throw Error('unsupported');
    const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (!this.want) { s.getTracks().forEach(t => t.stop()); return false; }
    this.stream = s;
    if (!this.loaded) { await this.ctx.audioWorklet.addModule('/mic-worklet.js'); this.loaded = true; }
    if (!this.want) { this.stop(); return false; }
    this.src = this.ctx.createMediaStreamSource(s); this.node = new AudioWorkletNode(this.ctx, 'mic', { numberOfOutputs: 1 });
    this.node.port.onmessage = e => this.onslice(e.data);
    this.src.connect(this.node); this.node.connect(this.ctx.destination);   // the node outputs silence; this keeps it running
    return true;
  }
  stop() {
    this.want = false; this.src?.disconnect(); this.node?.disconnect(); if (this.node) this.node.port.onmessage = null;
    this.stream?.getTracks().forEach(t => t.stop()); this.src = this.node = this.stream = null;
  }
  play(buf) {
    const c = this.ctx; if (!c || this.muted) return; if (c.state !== 'running') { c.resume?.(); return; }
    const u = new Uint8Array(buf), up = c.sampleRate / 8000, n = Math.floor(u.length * up); if (!n) return;
    const pcm = new Float32Array(u.length + 1); pcm[0] = this.last || 0;
    for (let i = 0; i < u.length; i++) pcm[i + 1] = unmu(u[i]);
    this.last = pcm[u.length];
    const b = c.createBuffer(1, n, c.sampleRate), o = b.getChannelData(0);
    for (let i = 0; i < n; i++) { const x = i / up, k = Math.floor(x); o[i] = pcm[k] + (pcm[k + 1] - pcm[k]) * (x - k); }
    if (this.at < c.currentTime || this.at > c.currentTime + 1.5) this.at = c.currentTime + .18;   // small cushion against network jitter
    const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(this.at); this.at += b.duration;
  }
  beep(notes) {                   // [[hz, seconds], ...]
    const c = this.ctx; if (!c) return; let t = c.currentTime + .02;
    for (const [f, d] of notes) {
      if (f) { const o = c.createOscillator(), g = c.createGain(); o.type = 'square'; o.frequency.value = f; g.gain.setValueAtTime(.18, t); g.gain.linearRampToValueAtTime(0, t + d);
        o.connect(g).connect(c.destination); o.start(t); o.stop(t + d); }
      t += d;
    }
  }
}
function unmu(b) { b = ~b & 255; const e = (b >> 4) & 7, v = (((b & 15) << 3) + 132 << e) - 132; return (b & 128 ? -v : v) / 32768; }
