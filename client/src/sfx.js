// Game-Show-Sounds, im Browser erzeugt (keine Audiodateien).
// Browser erlauben Ton erst nach einem Klick: unlock() im Klick-Handler aufrufen.
export const SFX = {
  ac: null, m: null, on: true,
  unlock() {
    try {
      if (!this.ac) {
        const A = window.AudioContext || window.webkitAudioContext;
        if (!A) return;
        this.ac = new A();
        this.m = this.ac.createGain();
        this.m.gain.value = 0.35;
        this.m.connect(this.ac.destination);
      }
      if (this.ac.state === 'suspended') this.ac.resume();
    } catch { /* kein Ton möglich */ }
  },
  get ready() { return !!this.ac && this.ac.state === 'running'; },
  tone(f, d, type, v, at, f2) {
    if (!this.on || !this.ac) return;
    const t = this.ac.currentTime + (at || 0), o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = type || 'triangle';
    o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + d);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v || 0.4, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g); g.connect(this.m); o.start(t); o.stop(t + d + 0.05);
  },
  noise(d, at, v, f1, f2) {
    if (!this.on || !this.ac) return;
    const t = this.ac.currentTime + (at || 0), n = Math.floor(this.ac.sampleRate * d);
    const b = this.ac.createBuffer(1, n, this.ac.sampleRate), c = b.getChannelData(0);
    for (let k = 0; k < n; k++) c[k] = Math.random() * 2 - 1;
    const src = this.ac.createBufferSource(), fl = this.ac.createBiquadFilter(), g = this.ac.createGain();
    src.buffer = b; fl.type = 'bandpass'; fl.Q.value = 1.2;
    fl.frequency.setValueAtTime(f1, t); fl.frequency.exponentialRampToValueAtTime(f2, t + d);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    src.connect(fl); fl.connect(g); g.connect(this.m); src.start(t); src.stop(t + d);
  },
  count(n) { n > 0 ? this.tone(660, 0.18, 'square', 0.22) : this.tone(990, 0.5, 'square', 0.28); },
  go() { this.noise(0.3, 0, 0.3, 300, 5000); this.tone(523, 0.12, 'sawtooth', 0.18, 0.05); this.tone(784, 0.3, 'sawtooth', 0.18, 0.15); },
  tick() { this.tone(1400, 0.05, 'square', 0.12); },
  pop() { this.tone(600, 0.1, 'sine', 0.35, 0, 1200); },
  pick() { this.tone(880, 0.08, 'triangle', 0.4); this.tone(1320, 0.12, 'triangle', 0.3, 0.06); },
  buzz() { this.tone(150, 0.55, 'sawtooth', 0.3, 0, 80); },
  reveal() {
    for (let k = 0; k < 7; k++) this.noise(0.05, k * 0.045, 0.25, 900, 1300);
    [523, 659, 784, 1047].forEach((f, k) => this.tone(f, 0.4, 'triangle', 0.4, 0.38 + k * 0.09));
  },
  board(n) {
    for (let k = 0; k < n; k++) this.noise(0.35, 0.4 + (n - 1 - k) * 0.18, 0.22, 3000, 300);
    this.tone(1568, 0.5, 'triangle', 0.3, 0.75 + (n - 1) * 0.18);
  },
  final() {
    [[392, 0.3], [523, 0.8], [659, 1.4]].forEach(([f, at]) => this.tone(f, 0.55, 'sawtooth', 0.12, at, f * 1.5));
    [[392, 0.15], [523, 0.15], [659, 0.15], [784, 0.7]].reduce((at, [f, d]) => {
      this.tone(f, d + 0.05, 'square', 0.18, at); this.tone(f * 2, d + 0.05, 'triangle', 0.15, at); return at + d;
    }, 2.0);
    for (let k = 0; k < 14; k++) this.noise(0.04, 2.8 + k * 0.11 + Math.random() * 0.05, 0.25, 2000, 6000);
  }
};
