// Fully procedural audio via the Web Audio API — an ambient wind/drone bed
// plus synthesized one-shot effects. No external sound files required.
// Must be started from a user gesture (browser autoplay policy).

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.started = false;
    this.muted = false;
    this._noiseBuffer = null;
    this._lastStep = 0;
  }

  start() {
    if (this.started) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.0001;
    this.master.connect(this.ctx.destination);
    this.master.gain.exponentialRampToValueAtTime(0.85, this.ctx.currentTime + 2.5);

    this._noiseBuffer = this._makeNoise(2.2);
    this._startAmbient();
    this.started = true;
  }

  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }

  _makeNoise(seconds) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  _noiseSource(loop = false) {
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    src.loop = loop;
    return src;
  }

  // ---- Ambient bed: low drone + breathing filtered wind ----
  _startAmbient() {
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Low detuned drone
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.10;
    const droneLP = ctx.createBiquadFilter();
    droneLP.type = 'lowpass';
    droneLP.frequency.value = 220;
    droneLP.connect(droneGain).connect(this.master);
    [55, 55.4, 82.5].forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = i === 2 ? 'sine' : 'triangle';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = i === 2 ? 0.4 : 1;
      o.connect(g).connect(droneLP);
      o.start(now);
    });

    // Wind: looping noise through a slowly sweeping bandpass
    const wind = this._noiseSource(true);
    const windBP = ctx.createBiquadFilter();
    windBP.type = 'bandpass';
    windBP.frequency.value = 480;
    windBP.Q.value = 0.7;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.05;
    wind.connect(windBP).connect(windGain).connect(this.master);
    wind.start(now);

    // LFOs that make the wind "breathe"
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.08;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 260;
    lfo.connect(lfoGain).connect(windBP.frequency);
    lfo.start(now);

    const lfo2 = ctx.createOscillator();
    lfo2.frequency.value = 0.05;
    const lfo2Gain = ctx.createGain();
    lfo2Gain.gain.value = 0.045;
    lfo2.connect(lfo2Gain).connect(windGain.gain);
    lfo2.start(now);

    this._ambient = { droneGain, windGain };
  }

  _now() { return this.ctx.currentTime; }

  // Short envelope helper
  _blip({ type = 'sine', freq = 220, freqTo = null, dur = 0.18, peak = 0.3, attack = 0.005, dest = null }) {
    if (!this.started || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (freqTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqTo), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(dest || this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  _noiseBurst({ dur = 0.12, peak = 0.3, type = 'bandpass', freq = 1000, q = 1, freqTo = null }) {
    if (!this.started || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = this._noiseSource(false);
    const filt = ctx.createBiquadFilter();
    filt.type = type;
    filt.frequency.setValueAtTime(freq, t);
    if (freqTo) filt.frequency.exponentialRampToValueAtTime(Math.max(40, freqTo), t + dur);
    filt.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filt).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  // ---- One-shot effects ----
  footstep() {
    if (!this.started) return;
    const t = this._now();
    if (t - this._lastStep < 0.18) return;
    this._lastStep = t;
    const f = 280 + Math.random() * 120;
    this._noiseBurst({ dur: 0.08, peak: 0.10, type: 'lowpass', freq: f, q: 1.2 });
  }

  jump() {
    this._noiseBurst({ dur: 0.20, peak: 0.10, type: 'bandpass', freq: 600, freqTo: 1700, q: 0.8 });
    this._blip({ type: 'sine', freq: 240, freqTo: 360, dur: 0.16, peak: 0.12 });
  }

  land(strength = 1) {
    const p = Math.min(0.32, 0.10 + strength * 0.16);
    this._blip({ type: 'sine', freq: 150, freqTo: 70, dur: 0.18, peak: p });
    this._noiseBurst({ dur: 0.12, peak: p * 0.6, type: 'lowpass', freq: 500, q: 1 });
  }

  splash() {
    this._noiseBurst({ dur: 0.4, peak: 0.28, type: 'highpass', freq: 1400, freqTo: 600, q: 0.6 });
    this._noiseBurst({ dur: 0.25, peak: 0.16, type: 'bandpass', freq: 900, q: 0.8 });
  }

  die() {
    // A heavy descending boom with a noisy tail
    this._blip({ type: 'sine', freq: 160, freqTo: 38, dur: 1.1, peak: 0.4 });
    this._blip({ type: 'triangle', freq: 90, freqTo: 30, dur: 1.3, peak: 0.22 });
    this._noiseBurst({ dur: 0.7, peak: 0.18, type: 'lowpass', freq: 900, freqTo: 120, q: 0.7 });
  }

  checkpoint() {
    this._blip({ type: 'sine', freq: 523, dur: 0.5, peak: 0.10 });
    setTimeout(() => this._blip({ type: 'sine', freq: 784, dur: 0.7, peak: 0.10 }), 110);
  }

  win() {
    if (!this.started) return;
    const chord = [330, 415, 494, 659];
    chord.forEach((f, i) => {
      setTimeout(() => {
        this._blip({ type: 'sine', freq: f, dur: 2.6, peak: 0.13, attack: 0.25 });
      }, i * 180);
    });
    // gentle swell of the wind
    if (this._ambient) {
      const t = this._now();
      this._ambient.windGain.gain.cancelScheduledValues(t);
      this._ambient.windGain.gain.setValueAtTime(this._ambient.windGain.gain.value, t);
      this._ambient.windGain.gain.linearRampToValueAtTime(0.12, t + 2);
    }
  }
}
