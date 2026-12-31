// Procedural engine voice. Additive synthesis over half engine orders (one
// 4-stroke cycle = two crank turns), firing-synchronous noise, soft clipping
// and overrun pops. No samples, so nothing to download or license.
// Shared by the AudioWorklet and the ScriptProcessor fallback.

const TWO_PI = Math.PI * 2;
const PARTIALS = 40; // half orders 0.5 .. 20

export class EngineDSP {
  constructor(sampleRate) {
    this.sr = sampleRate;
    this.phase = 0;
    this.rpm = 800;
    this.load = 0;
    this.tRpm = 800;
    this.tLoad = 0;
    this.cut = 0;
    this.tCut = 0;
    this.amp = new Float32Array(PARTIALS + 1);
    this.gain = new Float32Array(PARTIALS + 1);
    this.off = new Float32Array(PARTIALS + 1);
    this.popEnv = 0;
    this.popLp = 0;
    this.noiseLp = 0;
    this.jitter = 0;
    this.jitterT = 0;
    this.turboPhase = 0;
    this.seed = 22222;
    this.setProfile({ cylinders: 8, rolloff: 6, fireBoost: 2.5, orders: {}, rough: 0.1, noise: 0.15, drive: 2.5, redline: 7000 });
  }

  rand() {
    // xorshift, -1..1
    let s = this.seed;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s;
    return (s >>> 0) / 2147483648 - 1;
  }

  setProfile(p) {
    this.p = p;
    const fire = p.cylinders / 2;
    let sum = 0;
    for (let k = 1; k <= PARTIALS; k++) {
      const order = k / 2;
      let a = 1 / (1 + Math.pow(order / p.rolloff, 2));
      const isHalf = k % 2 === 1;
      a *= isHalf ? 0.1 + p.rough : 0.3;
      const ratio = order / fire;
      if (Math.abs(ratio - Math.round(ratio)) < 1e-6 && ratio >= 1) a = p.fireBoost / Math.sqrt(ratio);
      const extra = p.orders[order];
      if (extra !== undefined) a = Math.max(a, extra);
      this.amp[k] = a;
      sum += a;
      this.off[k] = ((k * 2654435761) % 1000) / 1000 * TWO_PI;
    }
    for (let k = 1; k <= PARTIALS; k++) this.amp[k] /= sum * 0.3;
  }

  set(msg) {
    if (msg.rpm !== undefined) this.tRpm = msg.rpm;
    if (msg.load !== undefined) this.tLoad = msg.load;
    if (msg.cut !== undefined) this.tCut = msg.cut ? 1 : 0;
    if (msg.pop) this.popEnv = Math.max(this.popEnv, msg.pop);
  }

  /** Fill a mono Float32Array. */
  process(out) {
    const p = this.p;
    const sr = this.sr;
    const n = out.length;
    const kRpm = 1 - Math.exp(-n / (sr * 0.03));
    const kLoad = 1 - Math.exp(-n / (sr * 0.035));
    const rpm0 = this.rpm;
    this.rpm += (this.tRpm - this.rpm) * kRpm;
    this.load += (this.tLoad - this.load) * kLoad;
    this.cut += (this.tCut - this.cut) * (1 - Math.exp(-n / (sr * 0.008)));
    const load = this.load;

    // Per-block spectral tilt: closed throttle is dull, open throttle is bright.
    const tilt = 0.34 - 0.26 * load;
    const nyq = sr * 0.45;
    const cycleHz = this.rpm / 120;
    let active = 0;
    for (let k = 1; k <= PARTIALS; k++) {
      const f = cycleHz * k;
      this.gain[k] = f < nyq ? this.amp[k] * Math.exp(-(k / 2) * tilt) : 0;
      if (this.gain[k] > 0) active = k;
    }

    const fireK = p.cylinders; // firing frequency as a multiple of the cycle
    const drive = 1 + p.drive * (0.25 + 0.75 * load);
    const level = (0.22 + 0.78 * load) * (0.7 + 0.3 * Math.min(1, this.rpm / p.redline)) * (1 - 0.8 * this.cut);
    const noiseAmt = p.noise * (0.15 + 0.85 * load) * (1 - 0.7 * this.cut);
    const rough = p.rough;
    const popDecay = Math.exp(-1 / (sr * 0.022));
    const turbo = p.turbo || 0;
    const inv = 1 / n;

    for (let i = 0; i < n; i++) {
      const t = i * inv;
      const rpm = rpm0 + (this.rpm - rpm0) * t;
      this.phase += rpm / 120 / sr;
      if (this.phase >= 1) {
        this.phase -= 1;
        this.jitterT = this.rand();
      }
      this.jitter += (this.jitterT - this.jitter) * 0.002;

      const w = TWO_PI * this.phase;
      let s = 0;
      for (let k = 1; k <= active; k++) {
        const g = this.gain[k];
        if (g !== 0) s += g * Math.sin(k * w + this.off[k]);
      }
      s *= 1 + rough * 1.5 * this.jitter;

      // Exhaust / intake hiss, pulsing with each cylinder firing.
      const white = this.rand();
      this.noiseLp += (white - this.noiseLp) * 0.35;
      const pulse = 0.5 + 0.5 * Math.sin(fireK * w);
      s += this.noiseLp * noiseAmt * (0.35 + pulse * pulse * 1.3);

      let y = Math.tanh(s * drive) * level;

      if (turbo > 0) {
        this.turboPhase += (rpm * 0.9 + 2500 * load) / sr;
        if (this.turboPhase >= 1) this.turboPhase -= 1;
        y += Math.sin(TWO_PI * this.turboPhase) * turbo * 0.05 * load * load;
      }

      if (this.popEnv > 0.0005) {
        this.popLp += (white - this.popLp) * 0.22;
        y += this.popLp * this.popEnv * 1.6;
        this.popEnv *= popDecay;
      }

      out[i] = y * 0.55;
    }
  }
}
