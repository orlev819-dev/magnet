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
};

export const ENGINE_IDS = Object.keys(ENGINES);
