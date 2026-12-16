// All sound is synthesised with WebAudio: no asset files.
import { isSafe } from './safe.js';
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

const STATIONS = [
  {
    name: 'PULSE 101.4', bpm: 118,
    kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    hat: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1],
    bass: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0],
    roots: [45, 41, 48, 43], chord: [0, 3, 7], swing: 0,
  },
  {
    name: 'LOW END FM', bpm: 88,
    kick: [1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    hat: [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1],
    bass: [1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0],
    roots: [38, 41, 36, 43], chord: [0, 3, 7, 10], swing: 0.12,
  },
  {
    name: 'NEON DRIVE', bpm: 104,
    kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1],
    hat: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    bass: [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0],
    roots: [40, 36, 43, 38], chord: [0, 4, 7, 11], swing: 0, arp: true,
  },
];

export class AudioSys {
  constructor() {
    this.ctx = null;
    this.station = -1;
    this.radioOn = false;
  }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = (this.ctx = new AC());
    this.master = c.createGain(); this.master.gain.value = 0.6; this.master.connect(c.destination);
    this.sfx = c.createGain(); this.sfx.gain.value = 0.9; this.sfx.connect(this.master);
    const len = c.sampleRate;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // engine
    this.eng1 = c.createOscillator(); this.eng1.type = 'sawtooth';
    this.eng2 = c.createOscillator(); this.eng2.type = 'square';
    this.engF = c.createBiquadFilter(); this.engF.type = 'lowpass'; this.engF.frequency.value = 500;
    this.engG = c.createGain(); this.engG.gain.value = 0;
    this.eng1.connect(this.engF); this.eng2.connect(this.engF); this.engF.connect(this.engG); this.engG.connect(this.sfx);
    this.eng1.start(); this.eng2.start();

    // siren
    this.sir = c.createOscillator(); this.sir.type = 'sine'; this.sir.frequency.value = 900;
    this.sirL = c.createOscillator(); this.sirL.frequency.value = 0.45;
    this.sirLG = c.createGain(); this.sirLG.gain.value = 330;
    this.sirL.connect(this.sirLG); this.sirLG.connect(this.sir.frequency);
    this.sirG = c.createGain(); this.sirG.gain.value = 0;
    this.sir.connect(this.sirG); this.sirG.connect(this.sfx);
    this.sir.start(); this.sirL.start();

    // radio bus
    this.radio = c.createGain(); this.radio.gain.value = 0; this.radio.connect(this.master);
    this.step = 0; this.nextT = c.currentTime + 0.1;
    setInterval(() => this.schedule(), 25);
  }

  vol(dist) { return 1 / (1 + dist * dist * 0.0012); }

  noiseHit({ dur = 0.2, vol = 1, f = 2000, type = 'lowpass', q = 0.7, when = 0, dest = this.sfx }) {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime + when;
    const s = c.createBufferSource(); s.buffer = this.noise;
    s.playbackRate.value = 0.8 + Math.random() * 0.4;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(fl); fl.connect(g); g.connect(dest);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  }

  tone({ f0 = 200, f1 = f0, dur = 0.2, vol = 0.5, type = 'sine', when = 0, dest = this.sfx, attack = 0.003 }) {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime + when;
    const o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest);
    o.start(t); o.stop(t + dur + 0.05);
  }

  shot(kind, dist) {
    const v = this.vol(dist);
    if (!this.ctx || v < 0.02) return;
    if (isSafe()) { // foam darts go "thwip", the confetti cannon goes "fwump" with a little sparkle
      if (kind === 'shotgun') {
        this.noiseHit({ dur: 0.22, vol: v * 0.5, f: 700, type: 'bandpass', q: 0.9 });
        this.tone({ f0: 180, f1: 90, dur: 0.18, vol: v * 0.35, type: 'triangle' });
        this.tone({ f0: 1760, f1: 2400, dur: 0.12, vol: v * 0.08, type: 'triangle', when: 0.06 });
      } else {
        this.noiseHit({ dur: 0.05, vol: v * (kind === 'smg' ? 0.2 : 0.3), f: 1800, type: 'bandpass', q: 1.2 });
        this.tone({ f0: 620, f1: 300, dur: 0.07, vol: v * (kind === 'smg' ? 0.12 : 0.18), type: 'triangle' });
      }
      return;
    }
    if (kind === 'shotgun') { this.noiseHit({ dur: 0.45, vol: v * 1.2, f: 1400 }); this.tone({ f0: 110, f1: 35, dur: 0.3, vol: v * 0.9 }); }
    else if (kind === 'smg') { this.noiseHit({ dur: 0.09, vol: v * 0.7, f: 3200 }); this.tone({ f0: 160, f1: 60, dur: 0.07, vol: v * 0.4 }); }
    else { this.noiseHit({ dur: 0.2, vol: v * 0.9, f: 2600 }); this.tone({ f0: 140, f1: 45, dur: 0.15, vol: v * 0.6 }); }
  }
  explosion(dist) {
    const v = this.vol(dist * 0.6);
    this.noiseHit({ dur: 1.8, vol: v * 1.4, f: 500 });
    this.tone({ f0: 70, f1: 25, dur: 1.2, vol: v });
  }
  crash(imp, dist) {
    const v = Math.min(1, imp / 18) * this.vol(dist);
    if (v < 0.03) return;
    this.noiseHit({ dur: 0.3, vol: v, f: 900, type: 'bandpass', q: 0.8 });
    this.tone({ f0: 90, f1: 40, dur: 0.2, vol: v * 0.6, type: 'triangle' });
  }
  thud(dist) { const v = this.vol(dist); this.noiseHit({ dur: 0.15, vol: v * 0.7, f: 300 }); this.tone({ f0: 120, f1: 50, dur: 0.15, vol: v * 0.5 }); }
  hit(dist) { this.thud(dist); }
  punch() { this.noiseHit({ dur: 0.08, vol: 0.5, f: 600 }); }
  click() { this.tone({ f0: 1800, dur: 0.03, vol: 0.15, type: 'square' }); }
  door() { this.noiseHit({ dur: 0.12, vol: 0.4, f: 500 }); this.tone({ f0: 220, f1: 120, dur: 0.1, vol: 0.2, type: 'triangle', when: 0.02 }); }
  pickup() { this.tone({ f0: 880, dur: 0.1, vol: 0.25, type: 'triangle' }); this.tone({ f0: 1320, dur: 0.18, vol: 0.25, type: 'triangle', when: 0.08 }); }
  cash() { this.tone({ f0: 1568, dur: 0.08, vol: 0.2, type: 'square' }); this.tone({ f0: 2093, dur: 0.16, vol: 0.2, type: 'square', when: 0.07 }); }
  checkpoint() { this.tone({ f0: 660, dur: 0.12, vol: 0.3, type: 'triangle' }); this.tone({ f0: 990, dur: 0.2, vol: 0.3, type: 'triangle', when: 0.1 }); }
  fanfare(good = true) {
    const notes = good ? [60, 64, 67, 72] : [64, 60, 55, 52];
    notes.forEach((n, i) => this.tone({ f0: mtof(n), dur: 0.35, vol: 0.25, type: 'triangle', when: i * 0.12 }));
  }
  horn(dist) {
    const v = this.vol(dist) * 0.35;
    if (!this.ctx || v < 0.02) return;
    this.tone({ f0: 392, dur: 0.4, vol: v, type: 'square', attack: 0.01 });
    this.tone({ f0: 494, dur: 0.4, vol: v, type: 'square', attack: 0.01 });
  }

  setEngine(on, speed, throttle, pitch = 1) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const gears = [0, 9, 17, 26, 36, 48, 80];
    const s = Math.abs(speed);
    let gi = 0;
    while (gi < gears.length - 2 && s > gears[gi + 1]) gi++;
    const rpm = (s - gears[gi]) / (gears[gi + 1] - gears[gi]);
    const f = (38 + rpm * 85 + gi * 6 + Math.max(0, throttle) * 12) * pitch;   // scooters buzz, trucks rumble
    this.eng1.frequency.setTargetAtTime(f, t, 0.05);
    this.eng2.frequency.setTargetAtTime(f * 0.5, t, 0.05);
    this.engF.frequency.setTargetAtTime(300 + rpm * 700 + Math.max(0, throttle) * 400, t, 0.05);
    this.engG.gain.setTargetAtTime(on ? 0.07 + Math.abs(throttle) * 0.06 : 0, t, 0.08);
  }

  setSiren(v) {
    if (!this.ctx) return;
    this.sirG.gain.setTargetAtTime(v * 0.07, this.ctx.currentTime, 0.1);
  }

  // ---- radio ----
  cycleStation() {
    this.station = this.station + 1 >= STATIONS.length ? -1 : this.station + 1;
    return this.station >= 0 ? STATIONS[this.station].name : 'RADIO OFF';
  }
  setRadioActive(on) {
    if (!this.ctx) return;
    this.radioOn = on && this.station >= 0;
    this.radio.gain.setTargetAtTime(this.radioOn ? 0.32 : 0, this.ctx.currentTime, 0.15);
  }
  schedule() {
    const c = this.ctx;
    if (!c) return;
    if (!this.radioOn) { this.nextT = c.currentTime + 0.05; return; }
    const st = STATIONS[this.station];
    const stepDur = 60 / st.bpm / 4;
    while (this.nextT < c.currentTime + 0.12) {
      const i = this.step % 16, bar = Math.floor(this.step / 16) % 4;
      const when = this.nextT - c.currentTime + (i % 2 ? st.swing * stepDur : 0);
      const root = st.roots[bar];
      const R = this.radio;
      if (st.kick[i]) this.tone({ f0: 150, f1: 42, dur: 0.28, vol: 0.9, when, dest: R });
      if (st.snare[i]) { this.noiseHit({ dur: 0.16, vol: 0.45, f: 1800, type: 'highpass', when, dest: R }); this.tone({ f0: 190, f1: 140, dur: 0.1, vol: 0.25, type: 'triangle', when, dest: R }); }
      if (st.hat[i]) this.noiseHit({ dur: 0.035, vol: i % 4 === 2 ? 0.22 : 0.12, f: 7500, type: 'highpass', when, dest: R });
      if (st.bass[i]) this.tone({ f0: mtof(root - 12 + (i === 14 ? 7 : 0)), dur: stepDur * 1.8, vol: 0.32, type: 'sawtooth', when, dest: R });
      if (i === 0) for (const n of st.chord) this.tone({ f0: mtof(root + 12 + n), dur: stepDur * 14, vol: 0.05, type: 'triangle', when, dest: R, attack: 0.08 });
      if (st.arp && i % 2 === 0) this.tone({ f0: mtof(root + 24 + st.chord[(i / 2) % st.chord.length]), dur: stepDur * 1.2, vol: 0.06, type: 'square', when, dest: R });
      this.nextT += stepDur;
      this.step++;
    }
  }
}
