// Physically informed engine model: every cylinder pushes pressure pulses
// (piston motion + combustion) through intake, exhaust and header waveguides
// into a collector, a straight pipe and a muffler. Pipe lengths are fixed in
// time, so their resonances stay put while the firing rate sweeps through them,
// which is what makes a real engine sound like an engine and not like a tone.
//
// The model is a JavaScript port of the generator in DasEtwas/enginesound
// (MIT License, Copyright (c) 2020 DasEtwas, https://github.com/DasEtwas/enginesound),
// which follows Baldan, Lachambre, Delle Monache, Boussard: "Physically informed
// car engine sound synthesis for virtual and augmented environments" (2015).
// Added here: engine load (throttle) and ignition cut as live inputs.

const PI2 = Math.PI * 2;
const PI4 = Math.PI * 4;
const MAX_AMP = 20; // waveguides are damped above this to stop feedback runaway

const fract = (x) => x - Math.floor(x);

function dampen(s) {
  const a = Math.abs(s);
  if (a <= MAX_AMP) return s;
  return Math.sign(s) * (-1 / (a - MAX_AMP + 1) + 1 + MAX_AMP);
}

class WaveGuide {
  constructor(delaySeconds, alpha, beta, sr) {
    const len = Math.max(2, Math.round(delaySeconds * sr));
    this.c0 = new Float32Array(len); // travels from side a to side b
    this.c1 = new Float32Array(len); // travels from side b to side a
    this.len = len;
    this.pos = 0;
    this.alpha = alpha;
    this.beta = beta;
    this.c0Out = 0;
    this.c1Out = 0;
    this.outA = 0;
    this.outB = 0;
  }
  pop() {
    const i = (this.pos + 1) % this.len;
    this.c1Out = dampen(this.c1[i]);
    this.c0Out = dampen(this.c0[i]);
    this.outA = this.c1Out * (1 - Math.abs(this.alpha));
    this.outB = this.c0Out * (1 - Math.abs(this.beta));
  }
  push(inA, inB) {
    this.c0[this.pos] = this.c1Out * this.alpha + inA;
    this.c1[this.pos] = this.c0Out * this.beta + inB;
    this.pos = (this.pos + 1) % this.len;
  }
}

class LowPass {
  constructor(freq, sr) {
    const k = (PI2 * freq) / sr;
    this.a = k / (k + 1);
    this.last = 0;
  }
  filter(x) {
    this.last += (x - this.last) * this.a;
    return this.last;
  }
}

const exhaustValve = (c) => (c > 0.75 && c < 1 ? -Math.sin(c * PI4) : 0);
const intakeValve = (c) => (c > 0 && c < 0.25 ? Math.sin(c * PI4) : 0);
const pistonMotion = (c) => Math.cos(c * PI4);
const fuelIgnition = (c, t) => (c > 0.5 && c < t / 2 + 0.5 ? Math.sin((PI2 * (c - 0.5)) / t) : 0);

// Deterministic 0..1 value per (seed, index): gives every cylinder slightly
// different pipe lengths, the same on every start.
function jitter(seed, i) {
  const x = Math.sin((seed + 1) * 12.9898 + (i + 1) * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export const PHYS_DEFAULTS = {
  offsets: null, // crank offsets per cylinder (fraction of the 4-stroke cycle); null = even firing
  exhaust: [0.0006, 0.5], // cylinder->header waveguide: [seconds, relative spread between cylinders]
  intake: [0.00025, 0.4],
  header: [0.0012, 0.6], // header ("extractor") into the collector
  headerGroups: null, // optional per-cylinder header length multipliers (bank layout)
  exhaustClosed: 0.72,
  exhaustOpen: -0.001,
  exhaustBeta: 0.06,
  intakeClosed: 1,
  intakeOpen: 0.006,
  intakeBeta: -0.6,
  headerBeta: -0.001,
  piston: 2.4,
  ignition: 5,
  ignitionTime: 0.1,
  pipe: [0.004, 0.06, 0.02], // straight pipe: [seconds, alpha, beta]
  muffler: [0.00015, 0.00019, 0.00021, 0.00025],
  mufflerBeta: -0.14,
  volumes: [0.3, 0.05, 0.65], // intake, block vibration, exhaust
  intakeNoise: 0.2,
  intakeNoiseHz: 6000,
  vibrationHz: 120,
  valveShift: [-0.03, 0.02],
  fluctuation: 0.2,
  fluctuationHz: 50,
  seed: 1,
};

export class PhysicalEngine {
  constructor(sampleRate, cylinders, spec = {}) {
    const p = { ...PHYS_DEFAULTS, ...spec };
    this.p = p;
    this.sr = sampleRate;
    this.n = cylinders;
    this.crank = 0;
    this.exCollector = 0;
    this.seed = 0x9e3779b9 ^ (p.seed * 2654435761);

    this.cyl = [];
    for (let i = 0; i < cylinders; i++) {
      const j = (k) => 1 + (jitter(p.seed * 7 + k, i) - 0.5) * 2;
      const group = p.headerGroups ? p.headerGroups[i % p.headerGroups.length] : 1;
      this.cyl.push({
        offset: p.offsets ? p.offsets[i] : i / cylinders,
        ex: new WaveGuide(p.exhaust[0] * (1 + (j(1) - 1) * p.exhaust[1]), p.exhaustClosed, p.exhaustBeta, sampleRate),
        inn: new WaveGuide(p.intake[0] * (1 + (j(2) - 1) * p.intake[1]), p.intakeClosed, p.intakeBeta, sampleRate),
        hd: new WaveGuide(p.header[0] * group * (1 + (j(3) - 1) * p.header[1]), 0, p.headerBeta, sampleRate),
        sound: 0,
        headerOut: 0,
      });
    }
    this.pipe = new WaveGuide(p.pipe[0], p.pipe[1], p.pipe[2], sampleRate);
    this.muffler = p.muffler.map((d) => new WaveGuide(d, 0, p.mufflerBeta, sampleRate));
    this.intakeLp = new LowPass(p.intakeNoiseHz, sampleRate);
    this.vibLp = new LowPass(p.vibrationHz, sampleRate);
    this.fluctLp = new LowPass(p.fluctuationHz, sampleRate);
    this.dcLp = new LowPass(18, sampleRate);
  }

  noise() {
    let s = this.seed;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s;
    return (s >>> 0) / 2147483648 - 1;
  }

  /**
   * One sample. rpm: engine speed. load: 0..1 throttle opening.
   * fire: 0..1 combustion strength (0 during an ignition cut).
   */
  tick(rpm, load, fire) {
    const p = this.p;
    const n = this.n;
    this.crank = fract(this.crank + rpm / (this.sr * 120));

    // An open throttle lets intake roar through; a closed one chokes it.
    const intakeNoise = this.intakeLp.filter(this.noise()) * p.intakeNoise * (0.15 + 0.85 * load);
    const breath = Math.pow(load, 0.7); // part throttle already fills the cylinders fairly well
    const ignition = p.ignition * fire * (0.06 + 0.94 * breath);
    // A closed throttle means manifold vacuum: less air to pump, weaker pulses.
    const piston = p.piston * (0.25 + 0.75 * breath);
    const wobble = p.fluctuation * this.fluctLp.filter(this.noise());
    const lastCollector = this.exCollector / n;

    let inCollector = 0;
    let exCollector = 0;
    let vibration = 0;

    for (let i = 0; i < n; i++) {
      const c = this.cyl[i];
      const crank = fract(this.crank + wobble + c.offset);
      c.sound = pistonMotion(crank) * piston + fuelIgnition(crank, p.ignitionTime) * ignition;

      const exV = exhaustValve(fract(crank + p.valveShift[1]));
      const inV = intakeValve(fract(crank + p.valveShift[0]));
      c.ex.alpha = p.exhaustClosed + (p.exhaustOpen - p.exhaustClosed) * exV;
      c.inn.alpha = p.intakeClosed + (p.intakeOpen - p.intakeClosed) * inV;

      c.ex.pop();
      c.inn.pop();
      c.hd.pop();
      c.headerOut = c.hd.outA;
      c.hd.push(c.ex.outB, lastCollector);

      inCollector += c.inn.outB;
      exCollector += c.hd.outB;
      vibration += c.sound;
    }

    this.pipe.pop();
    let mufA = 0;
    let mufB = 0;
    for (let m = 0; m < this.muffler.length; m++) {
      const w = this.muffler[m];
      w.pop();
      mufA += w.outA;
      mufB += w.outB;
    }

    const inShare = inCollector / n;
    for (let i = 0; i < n; i++) {
      const c = this.cyl[i];
      c.ex.push((1 - Math.abs(c.ex.alpha)) * c.sound * 0.5, c.headerOut);
      c.inn.push(
        (1 - Math.abs(c.inn.alpha)) * c.sound * 0.5,
        inShare + intakeNoise * intakeValve(fract(this.crank + c.offset)),
      );
    }

    this.pipe.push(exCollector, mufA);
    this.exCollector = exCollector + this.pipe.outA;
    const share = this.pipe.outB / this.muffler.length;
    for (let m = 0; m < this.muffler.length; m++) this.muffler[m].push(share, 0);

    const mixed =
      inCollector * p.volumes[0] * (0.4 + 0.6 * load) +
      this.vibLp.filter(vibration) * p.volumes[1] +
      mufB * p.volumes[2];
    return mixed - this.dcLp.filter(mixed);
  }
}

/** RMS of the model at one operating point; used to level engines against each other. */
export function measureLevel(sampleRate, cylinders, spec, rpm, load) {
  const e = new PhysicalEngine(sampleRate, cylinders, spec);
  const warm = Math.round(sampleRate * 0.15);
  const run = Math.round(sampleRate * 0.25);
  for (let i = 0; i < warm; i++) e.tick(rpm, load, 1);
  let sum = 0;
  for (let i = 0; i < run; i++) {
    const x = e.tick(rpm, load, 1);
    sum += x * x;
  }
  return Math.sqrt(sum / run);
}
