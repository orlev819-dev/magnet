// Engine voice: the physical waveguide model (physical.js) plus the extras that
// sit on top of it: turbo whistle, overrun pops and output levelling.
// Shared by the AudioWorklet and the ScriptProcessor fallback.

import { PhysicalEngine, measureLevel } from './physical.js';

const TWO_PI = Math.PI * 2;
const TARGET_RMS = 0.3;
const IDLE_RMS = 0.075;
const IDLE_LOAD = 0.14; // an idling engine still burns a little fuel

export class EngineDSP {
  constructor(sampleRate) {
    this.sr = sampleRate;
    this.rpm = 800;
    this.load = 0;
    this.tRpm = 800;
    this.tLoad = 0;
    this.cut = 0;
    this.tCut = 0;
    this.popEnv = 0;
    this.popLp = 0;
    this.turboPhase = 0;
    this.seed = 22222;
    this.engine = null;
    this.gIdle = 1;
    this.gMid = 1;
    this.gRed = 1;
    this.p = null;
  }

  rand() {
    let s = this.seed;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s;
    return (s >>> 0) / 2147483648 - 1;
  }

  setProfile(p) {
    this.p = p;
    this.engine = new PhysicalEngine(this.sr, p.cylinders, p.phys);
    // Pipe resonances make raw loudness vary a lot with RPM and between engines.
    // Measure three operating points and level them: an audible idle, and the
    // same loudness when driven hard in the mid range and at the redline.
    const g = (rpm, load, target) => {
      const level = measureLevel(this.sr, p.cylinders, p.phys, rpm, load);
      return level > 1e-6 ? target / level : 1;
    };
    this.gMid = g(p.redline * 0.6, 1, TARGET_RMS);
    this.gIdle = Math.min(g(p.idle, IDLE_LOAD, IDLE_RMS), this.gMid * 5);
    this.gRed = Math.min(Math.max(g(p.redline, 1, TARGET_RMS * 1.1), this.gMid * 0.5), this.gMid * 2);
    this.rpm = this.tRpm = Math.max(this.tRpm, p.idle);
  }

  set(msg) {
    if (msg.rpm !== undefined) this.tRpm = msg.rpm;
    if (msg.load !== undefined) this.tLoad = msg.load;
    if (msg.cut !== undefined) this.tCut = msg.cut ? 1 : 0;
    if (msg.pop) this.popEnv = Math.max(this.popEnv, msg.pop);
  }

  /** Fill a mono Float32Array. */
  process(out) {
    const n = out.length;
    if (!this.engine) {
      out.fill(0);
      return;
    }
    const p = this.p;
    const sr = this.sr;
    const rpm0 = this.rpm;
    const load0 = this.load;
    const cut0 = this.cut;
    this.rpm += (this.tRpm - this.rpm) * (1 - Math.exp(-n / (sr * 0.03)));
    this.load += (this.tLoad - this.load) * (1 - Math.exp(-n / (sr * 0.035)));
    this.cut += (this.tCut - this.cut) * (1 - Math.exp(-n / (sr * 0.008)));

    const popDecay = Math.exp(-1 / (sr * 0.022));
    const turbo = p.turbo || 0;
    const inv = 1 / n;
    const engine = this.engine;
    // Gain follows RPM through the three measured points (interpolated in dB).
    const mid = p.redline * 0.6;
    const r = this.rpm;
    let gain;
    if (r <= mid) {
      const k = Math.min(1, Math.max(0, (r - p.idle) / (mid - p.idle)));
      gain = this.gIdle * Math.pow(this.gMid / this.gIdle, k);
    } else {
      const k = Math.min(1, (r - mid) / (p.redline - mid));
      gain = this.gMid * Math.pow(this.gRed / this.gMid, k);
    }
    const idleSpan = p.idle * 0.6;

    for (let i = 0; i < n; i++) {
      const t = i * inv;
      const rpm = rpm0 + (this.rpm - rpm0) * t;
      let load = load0 + (this.load - load0) * t;
      // Near idle the engine keeps itself running; higher up, zero throttle is fuel cut.
      const floor = IDLE_LOAD * Math.min(1, Math.max(0, 1 - (rpm - p.idle) / idleSpan));
      if (load < floor) load = floor;
      const fire = 1 - (cut0 + (this.cut - cut0) * t);

      let y = Math.tanh(engine.tick(rpm, load, fire) * gain * 1.3);

      if (turbo > 0) {
        this.turboPhase += (rpm * 0.9 + 2500 * load) / sr;
        if (this.turboPhase >= 1) this.turboPhase -= 1;
        y += Math.sin(TWO_PI * this.turboPhase) * turbo * 0.04 * load * load;
      }

      if (this.popEnv > 0.0005) {
        this.popLp += (this.rand() - this.popLp) * 0.22;
        y += this.popLp * this.popEnv * 1.4;
        this.popEnv *= popDecay;
      }

      out[i] = y * 0.6;
    }
  }
}
