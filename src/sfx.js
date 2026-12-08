// Sound, all synthesized with WebAudio (no files): filtered noise for blasts and whooshes,
// oscillators for zaps, horns and chimes. Sounds fade with distance and pan with the view.
const rand = (a, b) => a + Math.random() * (b - a);

/** How loud a sound at distance `d` metres plays (1 near, fading out by ~90 m). */
export function falloff(d) {
  return Math.max(0, 1 / (1 + d / 14) - d / 900);
}

/** Left/right pan (-1..1) for a sound at dx, dz from a listener facing `yaw` (yaw 0 faces -z). */
export function panFor(dx, dz, yaw) {
  const d = Math.hypot(dx, dz);
  if (d < 0.5) return 0;
  // the listener's right is (cos yaw, -sin yaw)
  return Math.max(-1, Math.min(1, (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / d));
}

/** The charging hum's pitch: 110 Hz on arming, up two octaves by stage IV, then flat. */
export function humPitch(c) {
  return 110 * 2 ** (Math.min(Math.max(c, 0), 4) / 2);
}

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.volume = 0.8;
    this.listener = { x: 0, y: 0, z: 0, yaw: 0 };
    this.recent = new Map(); // name → last start time, so 30 crates don't all crack at once
    this.noise = null;
  }

  /** Browsers only allow audio after a user gesture: call from a click or key handler. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 6;
    this.master.connect(comp).connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 2;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.startWind();
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  setListener(pos, yaw) {
    Object.assign(this.listener, { x: pos.x, y: pos.y, z: pos.z, yaw });
  }

  /**
   * Play a named sound, optionally at a world position. `arg` goes to the sound (e.g. the stage of a
   * stage chime); `gain` makes it louder (bigger charged spells).
   */
  play(name, pos = null, arg = null, gain = 1) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const make = SOUNDS[name];
    if (!make) return;
    const t = this.ctx.currentTime;
    if (t - (this.recent.get(name) ?? -1) < 0.045) return;
    this.recent.set(name, t);
    let vol = 1;
    let pan = 0;
    if (pos) {
      const L = this.listener;
      const dx = pos.x - L.x;
      const dz = pos.z - L.z;
      vol = falloff(Math.hypot(dx, pos.y - L.y, dz));
      pan = panFor(dx, dz, L.yaw) * 0.8;
    }
    if (vol < 0.02) return;
    const out = this.ctx.createGain();
    out.gain.value = vol * gain;
    const p = this.ctx.createStereoPanner();
    p.pan.value = pan;
    out.connect(p).connect(this.master);
    make(this, out, t, arg);
  }

  /** The hum of a spell charging: on while charging, rising in pitch and loudness with charge c. */
  hum(on, c = 0) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    if (!this.humNodes) {
      if (!on) return;
      const c0 = this.ctx;
      const a = c0.createOscillator();
      a.type = 'sawtooth';
      const b = c0.createOscillator();
      b.type = 'sine';
      const lfo = c0.createOscillator();
      lfo.frequency.value = 7;
      const wob = c0.createGain();
      wob.gain.value = 4;
      lfo.connect(wob).connect(a.frequency);
      const f = c0.createBiquadFilter();
      f.type = 'lowpass';
      f.Q.value = 6;
      const g = c0.createGain();
      g.gain.value = 0.0001;
      a.connect(f);
      b.connect(f);
      f.connect(g).connect(this.master);
      a.start();
      b.start();
      lfo.start();
      this.humNodes = { a, b, f, g, lfo };
    }
    const n = this.humNodes;
    const hz = humPitch(c);
    n.a.frequency.setTargetAtTime(hz, t, 0.05);
    n.b.frequency.setTargetAtTime(hz * 1.5, t, 0.05);
    n.lfo.frequency.setTargetAtTime(6 + Math.min(c, 4) * 3, t, 0.1);
    n.f.frequency.setTargetAtTime(300 + Math.min(c, 4) * 450, t, 0.08);
    n.g.gain.setTargetAtTime(on ? 0.05 + Math.min(c, 4) * 0.025 : 0.0001, t, on ? 0.06 : 0.03);
  }

  // ------------------------------------------------------------ building blocks

  /** Filtered noise burst. */
  hiss(out, t, { dur, type = 'lowpass', f0, f1 = f0, q = 1, gain = 1, attack = 0.005 }) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = rand(0.9, 1.1);
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(out);
    src.start(t, rand(0, 1));
    src.stop(t + dur + 0.05);
  }

  /** Oscillator note with a pitch glide. */
  tone(out, t, { dur, type = 'sine', f0, f1 = f0, gain = 0.5, attack = 0.005, at = 0 }) {
    const c = this.ctx;
    t += at;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** Quiet wind that rises and falls, looping for as long as the game runs. */
  startWind() {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 420;
    const g = c.createGain();
    g.gain.value = 0.035;
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.07;
    const depth = c.createGain();
    depth.gain.value = 0.025;
    lfo.connect(depth).connect(g.gain);
    const lfo2 = c.createOscillator();
    lfo2.frequency.value = 0.11;
    const fd = c.createGain();
    fd.gain.value = 160;
    lfo2.connect(fd).connect(f.frequency);
    src.connect(f).connect(g).connect(this.master);
    src.start();
    lfo.start();
    lfo2.start();
  }
}

const SOUNDS = {
  explosion(s, o, t) {
    s.hiss(o, t, { dur: 1.6, f0: 1400, f1: 120, gain: 1.2, attack: 0.004 });
    s.hiss(o, t, { dur: 0.25, type: 'bandpass', f0: 2500, f1: 600, q: 0.7, gain: 0.6 });
    s.tone(o, t, { dur: 0.9, f0: 90, f1: 32, gain: 0.9, attack: 0.003 });
  },
  fireball(s, o, t) {
    s.hiss(o, t, { dur: 0.45, type: 'bandpass', f0: 300, f1: 1600, q: 1.2, gain: 0.5, attack: 0.04 });
    s.tone(o, t, { dur: 0.3, type: 'triangle', f0: 180, f1: 90, gain: 0.15 });
  },
  lightning(s, o, t) {
    s.hiss(o, t, { dur: 0.12, type: 'highpass', f0: 3000, f1: 1500, gain: 1, attack: 0.001 });
    s.tone(o, t, { dur: 0.35, type: 'sawtooth', f0: rand(70, 110), f1: 40, gain: 0.35, attack: 0.002 });
    s.hiss(o, t + 0.05, { dur: 1.1, f0: 900, f1: 80, gain: 0.55, attack: 0.02 }); // rolling thunder
  },
  spikes(s, o, t) {
    s.hiss(o, t, { dur: 0.7, f0: 600, f1: 90, gain: 0.9, attack: 0.01 });
    for (let i = 0; i < 4; i++) s.hiss(o, t + i * 0.04, { dur: 0.08, type: 'bandpass', f0: rand(900, 1600), q: 2, gain: 0.4 });
    s.tone(o, t, { dur: 0.5, f0: 70, f1: 40, gain: 0.5 });
  },
  push(s, o, t) {
    s.hiss(o, t, { dur: 0.45, type: 'bandpass', f0: 180, f1: 700, q: 0.9, gain: 0.8, attack: 0.02 });
    s.tone(o, t, { dur: 0.35, f0: 220, f1: 330, gain: 0.12 });
  },
  arrow(s, o, t) {
    s.tone(o, t, { dur: 0.16, f0: 1500, f1: 700, gain: 0.12 });
    s.hiss(o, t, { dur: 0.12, type: 'bandpass', f0: 1800, f1: 900, q: 3, gain: 0.25 });
  },
  thud(s, o, t) {
    s.tone(o, t, { dur: 0.22, type: 'triangle', f0: 120, f1: 50, gain: 0.7, attack: 0.002 });
    s.hiss(o, t, { dur: 0.2, f0: 700, f1: 150, gain: 0.4 });
  },
  thunk(s, o, t) {
    s.tone(o, t, { dur: 0.12, type: 'triangle', f0: 260, f1: 140, gain: 0.35 });
  },
  frost(s, o, t) {
    s.tone(o, t, { dur: 0.5, f0: 1800, f1: 2400, gain: 0.08, attack: 0.05 });
    s.tone(o, t, { dur: 0.5, f0: 2700, f1: 1900, gain: 0.05, attack: 0.05 });
    s.hiss(o, t, { dur: 0.4, type: 'highpass', f0: 4000, gain: 0.15, attack: 0.05 });
  },
  water(s, o, t) {
    // a rushing roll of water with a bright splash on top
    s.hiss(o, t, { dur: 1.3, type: 'lowpass', f0: 260, f1: 1100, gain: 0.95, attack: 0.08 });
    s.hiss(o, t, { dur: 0.7, type: 'bandpass', f0: 2600, f1: 900, q: 1.2, gain: 0.3, attack: 0.12 });
    s.tone(o, t, { dur: 0.25, f0: 320, f1: 560, gain: 0.05 });
  },
  wind(s, o, t) {
    // a howling gust that rises and swirls
    s.hiss(o, t, { dur: 1.8, type: 'bandpass', f0: 300, f1: 900, q: 2.5, gain: 0.8, attack: 0.25 });
    s.hiss(o, t, { dur: 1.4, type: 'bandpass', f0: 1200, f1: 600, q: 4, gain: 0.35, attack: 0.3 });
  },
  dark(s, o, t) {
    // a deep falling drone and a hollow suck of air
    s.tone(o, t, { dur: 1.4, type: 'sawtooth', f0: 110, f1: 45, gain: 0.18, attack: 0.1 });
    s.tone(o, t, { dur: 1.2, f0: 160, f1: 70, gain: 0.12, attack: 0.15 });
    s.hiss(o, t, { dur: 1, type: 'lowpass', f0: 900, f1: 150, gain: 0.5, attack: 0.2 });
  },
  nuke(s, o, t) {
    // a long, deep roar under the explosion
    s.hiss(o, t, { dur: 4, type: 'lowpass', f0: 600, f1: 60, gain: 1.6, attack: 0.02 });
    s.tone(o, t, { dur: 3, type: 'triangle', f0: 60, f1: 28, gain: 0.6, attack: 0.02 });
    s.hiss(o, t, { dur: 0.5, type: 'bandpass', f0: 3000, f1: 800, q: 0.7, gain: 0.7 });
  },
  void(s, o, t) {
    // two notes meeting, then a bright tearing whoosh
    s.tone(o, t, { dur: 0.25, f0: 520, f1: 760, gain: 0.1 });
    s.tone(o, t, { dur: 0.25, f0: 900, f1: 760, gain: 0.1 });
    s.hiss(o, t, { dur: 0.7, type: 'bandpass', f0: 600, f1: 3200, q: 1.5, gain: 0.7, attack: 0.12 });
    s.tone(o, t, { dur: 0.8, type: 'sawtooth', f0: 220, f1: 90, gain: 0.08, at: 0.15 });
  },
  steam(s, o, t) {
    s.hiss(o, t, { dur: 0.6, type: 'highpass', f0: 2500, f1: 4000, gain: 0.25, attack: 0.02 });
  },
  ignite(s, o, t) {
    s.hiss(o, t, { dur: 0.8, f0: 400, f1: 2200, gain: 0.4, attack: 0.08 });
  },
  screech(s, o, t) {
    s.tone(o, t, { dur: 0.25, type: 'sawtooth', f0: 1100, f1: 1700, gain: 0.08 });
    s.tone(o, t, { dur: 0.2, type: 'square', f0: 1400, f1: 900, gain: 0.04, at: 0.06 });
  },
  slam(s, o, t) {
    s.tone(o, t, { dur: 0.6, f0: 70, f1: 30, gain: 1, attack: 0.003 });
    s.hiss(o, t, { dur: 0.5, f0: 500, f1: 60, gain: 0.7 });
  },
  ward(s, o, t) {
    s.tone(o, t, { dur: 0.7, f0: 523, gain: 0.12, attack: 0.04 });
    s.tone(o, t, { dur: 0.7, f0: 784, gain: 0.08, attack: 0.04, at: 0.06 });
    s.tone(o, t, { dur: 0.8, f0: 1046, gain: 0.05, attack: 0.04, at: 0.12 });
  },
  swing(s, o, t) {
    s.hiss(o, t, { dur: 0.2, type: 'bandpass', f0: 500, f1: 1400, q: 1.5, gain: 0.35, attack: 0.03 });
  },
  hit(s, o, t) {
    s.tone(o, t, { dur: 0.15, type: 'triangle', f0: 160, f1: 70, gain: 0.5 });
    s.hiss(o, t, { dur: 0.1, f0: 1500, f1: 400, gain: 0.3 });
  },
  hurt(s, o, t) {
    s.tone(o, t, { dur: 0.25, type: 'sine', f0: 120, f1: 55, gain: 0.7 });
    s.hiss(o, t, { dur: 0.15, f0: 900, f1: 200, gain: 0.35 });
  },
  crack(s, o, t) {
    s.hiss(o, t, { dur: 0.18, type: 'bandpass', f0: rand(600, 900), f1: 300, q: 1.4, gain: 0.7, attack: 0.002 });
    s.tone(o, t, { dur: 0.1, type: 'triangle', f0: 200, f1: 90, gain: 0.3 });
  },
  pot(s, o, t) {
    s.hiss(o, t, { dur: 0.14, type: 'bandpass', f0: 2200, f1: 1200, q: 2, gain: 0.6, attack: 0.001 });
    s.tone(o, t, { dur: 0.12, f0: 1500, f1: 1100, gain: 0.12 });
  },
  rumble(s, o, t) {
    s.hiss(o, t, { dur: 1.4, f0: 300, f1: 60, gain: 0.8, attack: 0.05 });
  },
  horn(s, o, t) {
    for (const [f, g] of [[110, 0.25], [165, 0.15], [220, 0.07]]) {
      s.tone(o, t, { dur: 1.8, type: 'sawtooth', f0: f * 0.97, f1: f, gain: g, attack: 0.25 });
    }
  },
  stage(s, o, t, stage = 2) {
    const f = 440 * 2 ** ((stage - 1) * 4 / 12);
    s.tone(o, t, { dur: 0.5, type: 'triangle', f0: f, f1: f * 1.02, gain: 0.16, attack: 0.005 });
    s.tone(o, t, { dur: 0.7, f0: f * 2, gain: 0.07, attack: 0.005, at: 0.05 });
    s.hiss(o, t, { dur: 0.3, type: 'highpass', f0: 3000, gain: 0.12 });
  },
  overload(s, o, t) {
    s.hiss(o, t, { dur: 0.5, type: 'bandpass', f0: 2400, f1: 300, q: 3, gain: 0.6 });
    s.tone(o, t, { dur: 0.6, type: 'square', f0: 880, f1: 60, gain: 0.12 });
  },
  boom(s, o, t, size = 2.2) {
    const k = Math.min(1, (size - 2.2) / 2);
    s.tone(o, t, { dur: 1.2 + k, f0: 70, f1: 24, gain: 0.7 + 0.3 * k, attack: 0.004 });
    s.hiss(o, t, { dur: 1 + k, type: 'lowpass', f0: 900, f1: 80, gain: 0.8, attack: 0.004 });
  },
  chime(s, o, t) {
    s.tone(o, t, { dur: 0.9, f0: 660, gain: 0.12, attack: 0.01 });
    s.tone(o, t, { dur: 1.1, f0: 990, gain: 0.08, attack: 0.01, at: 0.12 });
  },
  death(s, o, t) {
    s.tone(o, t, { dur: 1.6, type: 'triangle', f0: 220, f1: 55, gain: 0.4, attack: 0.02 });
    s.hiss(o, t, { dur: 1.2, f0: 700, f1: 100, gain: 0.3 });
  },
  scream(s, o, t) {
    s.tone(o, t, { dur: 0.4, type: 'sawtooth', f0: rand(500, 700), f1: rand(300, 400), gain: 0.06, attack: 0.03 });
  },
};
