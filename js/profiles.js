// Car model + virtual engine profiles. Pure data and math, no browser APIs.

// Rough longitudinal model of a Model 3 Long Range. Used to turn pedal into an
// expected acceleration (so the sound can lead the speed signal) and to turn a
// measured acceleration back into an estimated pedal when no real pedal exists.
export const CAR = {
  wheelRadius: 0.335, // m
  aPeak: 6.2, // m/s^2, traction-limited
  vKnee: 17, // m/s, above this acceleration is power-limited
  regenPeak: 2.2, // m/s^2 at zero pedal
};

export function maxAccel(v) {
  return v <= CAR.vKnee ? CAR.aPeak : (CAR.aPeak * CAR.vKnee) / v;
}

export function dragDecel(v) {
  return v < 0.3 ? 0 : 0.12 + 0.00042 * v * v;
}

export function regenDecel(v) {
  // Regen fades out at walking pace.
  return CAR.regenPeak * Math.min(1, v / 4);
}

/** Acceleration (m/s^2) the car would produce at this pedal (0..1) and speed (m/s). */
export function accelFromPedal(pedal, v) {
  const lift = 1 - pedal;
  return pedal * maxAccel(v) - lift * lift * regenDecel(v) - dragDecel(v);
}

/** Inverse of accelFromPedal: the pedal (0..1) that best explains acceleration a at speed v. */
export function pedalFromAccel(a, v) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (accelFromPedal(mid, v) < a) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// orders: extra gain for specific engine orders (multiples of crank speed).
// The firing order (cylinders / 2) and its multiples are boosted automatically.
export const ENGINES = {
  v8: {
    name: 'V8 MUSCLE',
    cylinders: 8,
    idle: 780,
    redline: 6800,
    final: 3.7,
    gears: [3.6, 2.35, 1.62, 1.2, 0.92, 0.72],
    stall: 1900,
    rolloff: 5.5,
    fireBoost: 2.6,
    orders: { 0.5: 0.55, 1: 0.5, 1.5: 0.7, 2: 0.9, 2.5: 0.75, 3: 0.4, 6: 0.5 },
    rough: 0.22,
    noise: 0.16,
    drive: 2.6,
    formants: [
      { f: 190, q: 1.4, gain: 7 },
      { f: 620, q: 1.1, gain: 4 },
    ],
    lowpass: [1500, 5200],
    pops: 1,
  },
  v10: {
    name: 'V10 SCREAMER',
    cylinders: 10,
    idle: 1000,
    redline: 8800,
    final: 3.9,
    gears: [3.4, 2.3, 1.7, 1.32, 1.06, 0.87, 0.72],
    stall: 2600,
    rolloff: 9,
    fireBoost: 2.4,
    orders: { 2.5: 0.9, 7.5: 0.8, 10: 0.9, 12.5: 0.5, 15: 0.45 },
    rough: 0.08,
    noise: 0.12,
    drive: 2.2,
    formants: [
      { f: 420, q: 1.2, gain: 4 },
      { f: 1500, q: 1.6, gain: 7 },
    ],
    lowpass: [2400, 9000],
    pops: 0.5,
  },
  flat6: {
    name: 'FLAT-6',
    cylinders: 6,
    idle: 900,
    redline: 8400,
    final: 3.9,
    gears: [3.3, 2.2, 1.62, 1.26, 1.02, 0.84, 0.7],
    stall: 2400,
    rolloff: 7,
    fireBoost: 2.3,
    orders: { 1.5: 0.85, 4.5: 0.9, 6: 0.7, 7.5: 0.45, 9: 0.5 },
    rough: 0.14,
    noise: 0.2,
    drive: 2.8,
    formants: [
      { f: 330, q: 1.3, gain: 5 },
      { f: 1150, q: 1.8, gain: 6 },
    ],
    lowpass: [2000, 8000],
    pops: 0.7,
  },
  i4: {
    name: 'TURBO 4',
    cylinders: 4,
    idle: 850,
    redline: 7200,
    final: 4.1,
    gears: [3.4, 2.2, 1.55, 1.16, 0.92, 0.75],
    stall: 2200,
    rolloff: 6.5,
    fireBoost: 2.8,
    orders: { 1: 0.35, 4: 0.9, 6: 0.6, 8: 0.45 },
    rough: 0.12,
    noise: 0.24,
    drive: 3.2,
    formants: [
      { f: 260, q: 1.5, gain: 6 },
      { f: 880, q: 1.4, gain: 5 },
    ],
    lowpass: [1800, 7000],
    pops: 1.3,
    turbo: 0.5,
  },
  v12: {
    name: 'V12 GT',
    cylinders: 12,
    idle: 900,
    redline: 8500,
    final: 3.8,
    gears: [3.3, 2.25, 1.66, 1.3, 1.05, 0.86, 0.71],
    stall: 2200,
    rolloff: 10,
    fireBoost: 2.2,
    orders: { 3: 0.8, 9: 0.6, 12: 0.75, 18: 0.4 },
    rough: 0.05,
    noise: 0.1,
    drive: 1.9,
    formants: [
      { f: 380, q: 1.1, gain: 4 },
      { f: 1250, q: 1.3, gain: 5 },
    ],
    lowpass: [2400, 9500],
    pops: 0.3,
  },
  v8flat: {
    name: 'V8 FLAT-PLANE',
    cylinders: 8,
    idle: 950,
    redline: 9000,
    final: 3.9,
    gears: [3.3, 2.25, 1.66, 1.3, 1.05, 0.86, 0.71],
    stall: 2600,
    rolloff: 9,
    fireBoost: 2.7,
    orders: { 2: 0.75, 6: 0.6, 8: 0.9, 12: 0.55, 16: 0.4 },
    rough: 0.07,
    noise: 0.18,
    drive: 3,
    formants: [
      { f: 480, q: 1.3, gain: 5 },
      { f: 1700, q: 1.7, gain: 8 },
    ],
    lowpass: [2400, 9500],
    pops: 0.9,
  },
  i6: {
    name: 'INLINE 6',
    cylinders: 6,
    idle: 800,
    redline: 7600,
    final: 3.7,
    gears: [3.5, 2.3, 1.62, 1.22, 0.96, 0.78],
    stall: 2100,
    rolloff: 8,
    fireBoost: 2.6,
    orders: { 3: 1, 6: 0.8, 9: 0.6, 12: 0.4 },
    rough: 0.04,
    noise: 0.13,
    drive: 2.4,
    formants: [
      { f: 300, q: 1.2, gain: 5 },
      { f: 980, q: 1.5, gain: 6 },
    ],
    lowpass: [2000, 8000],
    pops: 0.6,
  },
  v6tt: {
    name: 'V6 TWIN TURBO',
    cylinders: 6,
    idle: 850,
    redline: 7400,
    final: 3.8,
    gears: [3.4, 2.25, 1.6, 1.2, 0.95, 0.77, 0.64],
    stall: 2400,
    rolloff: 6,
    fireBoost: 2.5,
    orders: { 1.5: 0.6, 3: 0.9, 4.5: 0.5, 6: 0.6 },
    rough: 0.16,
    noise: 0.26,
    drive: 3.1,
    formants: [
      { f: 240, q: 1.4, gain: 6 },
      { f: 760, q: 1.3, gain: 5 },
    ],
    lowpass: [1700, 6800],
    pops: 1.2,
    turbo: 0.8,
  },
  i5: {
    name: 'RALLY 5',
    cylinders: 5,
    idle: 900,
    redline: 7800,
    final: 4.0,
    gears: [3.4, 2.2, 1.56, 1.18, 0.94, 0.77],
    stall: 2500,
    rolloff: 7,
    fireBoost: 2.6,
    orders: { 0.5: 0.4, 1.5: 0.45, 5: 0.85, 7.5: 0.7, 10: 0.5 },
    rough: 0.2,
    noise: 0.22,
    drive: 3,
    formants: [
      { f: 350, q: 1.5, gain: 6 },
      { f: 1300, q: 1.8, gain: 7 },
    ],
    lowpass: [2000, 8200],
    pops: 1.4,
    turbo: 0.6,
  },
  rotary: {
    name: 'ROTARY',
    cylinders: 4,
    idle: 1100,
    redline: 9200,
    final: 4.1,
    gears: [3.4, 2.2, 1.55, 1.18, 0.95, 0.78],
    stall: 3000,
    rolloff: 11,
    fireBoost: 3,
    orders: { 0.5: 0.5, 1: 0.6, 4: 0.9, 6: 0.8, 8: 0.7, 10: 0.5 },
    rough: 0.3,
    noise: 0.3,
    drive: 3.6,
    formants: [
      { f: 520, q: 1.6, gain: 6 },
      { f: 2100, q: 2, gain: 8 },
    ],
    lowpass: [2600, 10000],
    pops: 1.5,
  },
  bigblock: {
    name: 'BIG BLOCK',
    cylinders: 8,
    idle: 650,
    redline: 5800,
    final: 3.4,
    gears: [3.1, 2.0, 1.4, 1.0, 0.74],
    stall: 1700,
    rolloff: 4,
    fireBoost: 2.8,
    orders: { 0.5: 0.8, 1: 0.7, 1.5: 0.85, 2: 1, 2.5: 0.8, 3: 0.5 },
    rough: 0.34,
    noise: 0.2,
    drive: 3.2,
    formants: [
      { f: 130, q: 1.5, gain: 9 },
      { f: 480, q: 1.1, gain: 4 },
    ],
    lowpass: [1200, 4200],
    pops: 1.2,
  },
};

export const ENGINE_IDS = Object.keys(ENGINES);
