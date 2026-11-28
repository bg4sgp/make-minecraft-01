// Synthesized sound for Tidebound Isles — no audio files.
// Short WebAudio blips and noise bursts give mining, placing, splashing and
// pearl-finding their feedback; a soft filtered-noise wash loops as surf.
// The context is created on the first user gesture, as browsers require.

export class Sounds {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.surfGain = null;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    this.startSurf();
    return true;
  }

  startSurf() {
    const ctx = this.ctx;
    const len = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    this.surfGain = ctx.createGain();
    this.surfGain.gain.value = 0.05;
    src.connect(filter).connect(this.surfGain).connect(this.master);
    src.start();
    // Slow swell so the surf breathes with the tide.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.025;
    lfo.connect(lfoGain).connect(this.surfGain.gain);
    lfo.start();
  }

  tone(freq, dur, type, gain, slideTo) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + dur);
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    osc.connect(g).connect(this.master);
    osc.start();
    osc.stop(ctx.currentTime + dur + 0.02);
  }

  noise(dur, gain, filterFreq, type) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * dur);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type || 'bandpass';
    filter.frequency.value = filterFreq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    src.connect(filter).connect(g).connect(this.master);
    src.start();
  }

  mineTick() {
    this.noise(0.06, 0.18, 900 + Math.random() * 500);
  }

  breakBlock(isPearl) {
    if (isPearl) {
      this.pearl();
      return;
    }
    this.noise(0.16, 0.3, 500, 'lowpass');
    this.tone(120, 0.12, 'triangle', 0.15, 60);
  }

  place() {
    this.tone(340, 0.07, 'square', 0.08, 240);
    this.noise(0.05, 0.1, 1600);
  }

  step() {
    this.noise(0.05, 0.05, 700);
  }

  jump() {
    this.tone(260, 0.09, 'sine', 0.05, 380);
  }

  splash() {
    this.noise(0.35, 0.22, 900, 'lowpass');
  }

  hurt() {
    this.tone(180, 0.18, 'sawtooth', 0.12, 90);
  }

  pearl() {
    // A bright three-note chime, the sound of treasure.
    this.tone(880, 0.22, 'sine', 0.16);
    setTimeout(() => this.tone(1174, 0.26, 'sine', 0.16), 90);
    setTimeout(() => this.tone(1568, 0.4, 'sine', 0.18), 180);
  }

  win() {
    const notes = [523, 659, 784, 1046, 1318];
    notes.forEach((f, i) => {
      setTimeout(() => this.tone(f, 0.5, 'triangle', 0.16), i * 140);
    });
  }

  lose() {
    const notes = [392, 330, 262, 196];
    notes.forEach((f, i) => {
      setTimeout(() => this.tone(f, 0.45, 'triangle', 0.14), i * 170);
    });
  }
}
