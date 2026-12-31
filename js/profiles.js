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

// Each engine: virtual gearbox data plus `phys`, the pipe layout for the
// physical model in physical.js (see PHYS_DEFAULTS there for every field).
export const ENGINES = {
  v8: {
    name: 'V8 MUSCLE', cylinders: 8, idle: 780, redline: 6800, final: 3.7,
    gears: [3.6, 2.35, 1.62, 1.2, 0.92, 0.72], stall: 1900,
    formants: [{ f: 190, q: 1.2, gain: 4 }, { f: 620, q: 1, gain: 2 }],
    lowpass: [1700, 6000], pops: 1,
    phys: {
      // cross-plane: the two banks reach the collector through different lengths -> burble
      headerGroups: [1, 2.1, 2.1, 1, 2.1, 1, 1, 2.1],
      exhaust: [0.0007, 0.4], header: [0.0011, 0.25], pipe: [0.0065, 0.06, 0.03],
      ignitionTime: 0.09, fluctuation: 0.3, volumes: [0.25, 0.06, 0.69], seed: 11,
    },
  },
  bigblock: {
    name: 'BIG BLOCK', cylinders: 8, idle: 650, redline: 5800, final: 3.4,
    gears: [3.1, 2.0, 1.4, 1.0, 0.74], stall: 1700,
    formants: [{ f: 130, q: 1.3, gain: 5 }, { f: 480, q: 1, gain: 2 }],
    lowpass: [1300, 4600], pops: 1.2,
    phys: {
      headerGroups: [1, 2.4, 2.4, 1, 2.4, 1, 1, 2.4],
      exhaust: [0.001, 0.4], intake: [0.0004, 0.4], header: [0.0016, 0.3], pipe: [0.009, 0.05, 0.03],
      piston: 3, ignitionTime: 0.12, fluctuation: 0.45, fluctuationHz: 30,
      volumes: [0.22, 0.1, 0.68], seed: 23,
    },
  },
  v8flat: {
    name: 'V8 FLAT-PLANE', cylinders: 8, idle: 950, redline: 9000, final: 3.9,
    gears: [3.3, 2.25, 1.66, 1.3, 1.05, 0.86, 0.71], stall: 2600,
    formants: [{ f: 480, q: 1.2, gain: 3 }, { f: 1700, q: 1.5, gain: 4 }],
    lowpass: [2600, 10000], pops: 0.9,
    phys: {
      exhaust: [0.0003, 0.3], header: [0.0007, 0.15], exhaustClosed: 0.5,
      pipe: [0.002, 0.12, -0.2], muffler: [0.00006, 0.00008, 0.00012, 0.00016], mufflerBeta: -0.2,
      ignitionTime: 0.14, fluctuation: 0.1, volumes: [0.3, 0.07, 0.63], seed: 31,
    },
  },
  v10: {
    name: 'V10 SCREAMER', cylinders: 10, idle: 1000, redline: 8800, final: 3.9,
    gears: [3.4, 2.3, 1.7, 1.32, 1.06, 0.87, 0.72], stall: 2600,
    formants: [{ f: 420, q: 1.1, gain: 2 }, { f: 1500, q: 1.4, gain: 4 }],
    lowpass: [2600, 10000], pops: 0.5,
    phys: {
      exhaust: [0.00035, 0.5], intake: [0.0004, 0.6], header: [0.001, 0.8],
      exhaustClosed: 0.22, exhaustOpen: 0.05, intakeClosed: 0.85, intakeOpen: -0.11,
      intakeBeta: -0.3, headerBeta: 0.24, piston: 2.8, ignition: 4.3, ignitionTime: 0.145,
      pipe: [0.00073, 0.125, 0.13], muffler: [0.00004, 0.00004, 0.00006, 0.00008], mufflerBeta: -0.22,
      volumes: [0.32, 0.09, 0.59], intakeNoise: 0.25, intakeNoiseHz: 760, vibrationHz: 4400,
      valveShift: [-0.066, 0.035], fluctuation: 0.2, fluctuationHz: 10, seed: 41,
    },
  },
  v12: {
    name: 'V12 GT', cylinders: 12, idle: 900, redline: 8500, final: 3.8,
    gears: [3.3, 2.25, 1.66, 1.3, 1.05, 0.86, 0.71], stall: 2200,
    formants: [{ f: 380, q: 1, gain: 2 }, { f: 1250, q: 1.2, gain: 3 }],
    lowpass: [2600, 10000], pops: 0.3,
    phys: {
      exhaust: [0.0004, 0.3], intake: [0.00035, 0.4], header: [0.0008, 0.4],
      exhaustClosed: 0.35, exhaustOpen: 0.03, intakeClosed: 0.9, intakeBeta: -0.35,
      piston: 2.6, ignition: 4.5, ignitionTime: 0.12,
      pipe: [0.0012, 0.1, 0.05], muffler: [0.00006, 0.00008, 0.0001, 0.00014], mufflerBeta: -0.18,
      volumes: [0.3, 0.06, 0.64], vibrationHz: 2000, fluctuation: 0.08, seed: 53,
    },
  },
  flat6: {
    name: 'FLAT-6', cylinders: 6, idle: 900, redline: 8400, final: 3.9,
    gears: [3.3, 2.2, 1.62, 1.26, 1.02, 0.84, 0.7], stall: 2400,
    formants: [{ f: 330, q: 1.2, gain: 3 }, { f: 1150, q: 1.5, gain: 3 }],
    lowpass: [2200, 8500], pops: 0.7,
    phys: {
      exhaust: [0.0005, 0.5], header: [0.0013, 0.9], pipe: [0.0035, 0.08, -0.1], mufflerBeta: -0.1,
      ignitionTime: 0.13, fluctuation: 0.18, volumes: [0.4, 0.08, 0.52], intakeNoise: 0.26, seed: 61,
    },
  },
  i6: {
    name: 'INLINE 6', cylinders: 6, idle: 800, redline: 7600, final: 3.7,
    gears: [3.5, 2.3, 1.62, 1.22, 0.96, 0.78], stall: 2100,
    formants: [{ f: 300, q: 1.1, gain: 3 }, { f: 980, q: 1.3, gain: 3 }],
    lowpass: [2200, 8500], pops: 0.6,
    phys: {
      exhaust: [0.0005, 0.2], header: [0.0012, 0.3], pipe: [0.005, 0.06, 0.02],
      ignitionTime: 0.1, fluctuation: 0.08, volumes: [0.3, 0.05, 0.65], seed: 71,
    },
  },
  v6tt: {
    name: 'V6 TWIN TURBO', cylinders: 6, idle: 850, redline: 7400, final: 3.8,
    gears: [3.4, 2.25, 1.6, 1.2, 0.95, 0.77, 0.64], stall: 2400,
    formants: [{ f: 240, q: 1.3, gain: 4 }, { f: 760, q: 1.2, gain: 2 }],
    lowpass: [1900, 7200], pops: 1.2, turbo: 0.8,
    phys: {
      offsets: [0, 0.18, 0.333, 0.513, 0.667, 0.847], headerGroups: [1, 1.6],
      exhaust: [0.0004, 0.3], header: [0.0014, 0.4], pipe: [0.0045, 0.05, 0],
      muffler: [0.0003, 0.00036, 0.00042, 0.0005], mufflerBeta: -0.05,
      ignitionTime: 0.13, fluctuation: 0.2, intakeNoise: 0.3, volumes: [0.32, 0.06, 0.62], seed: 83,
    },
  },
  i5: {
    name: 'RALLY 5', cylinders: 5, idle: 900, redline: 7800, final: 4.0,
    gears: [3.4, 2.2, 1.56, 1.18, 0.94, 0.77], stall: 2500,
    formants: [{ f: 350, q: 1.3, gain: 3 }, { f: 1300, q: 1.6, gain: 3 }],
    lowpass: [2200, 8600], pops: 1.4, turbo: 0.6,
    phys: {
      exhaust: [0.0003, 0.8], intake: [0.0004, 0.7], header: [0.0017, 1.0],
      exhaustClosed: 0.9, exhaustOpen: 0.011, intakeOpen: 0, intakeBeta: -0.28, headerBeta: -0.09,
      piston: 4.6, ignition: 4.3, ignitionTime: 0.105,
      pipe: [0.0066, 0.06, 0.227], muffler: [0.00023, 0.00025, 0.00029, 0.00033], mufflerBeta: -0.13,
      volumes: [0.24, 0.12, 0.64], intakeNoiseHz: 5400, vibrationHz: 60,
      valveShift: [-0.06, 0.062], fluctuation: 0.14, fluctuationHz: 13, seed: 97,
    },
  },
  i4: {
    name: 'TURBO 4', cylinders: 4, idle: 850, redline: 7200, final: 4.1,
    gears: [3.4, 2.2, 1.55, 1.16, 0.92, 0.75], stall: 2200,
    formants: [{ f: 260, q: 1.3, gain: 3 }, { f: 880, q: 1.2, gain: 3 }],
    lowpass: [2000, 7400], pops: 1.3, turbo: 0.5,
    phys: {
      exhaust: [0.00017, 0.2], intake: [0.00015, 0.5], header: [0.0028, 1.2],
      exhaustClosed: 0.73, intakeClosed: 0.75, intakeOpen: 0.01, intakeBeta: 0.02, headerBeta: 0.005,
      piston: 1.4, ignitionTime: 0.16,
      pipe: [0.0007, 0.058, -0.018], muffler: [0.00035, 0.00042, 0.00046, 0.0005], mufflerBeta: -0.04,
      volumes: [0.3, 0.06, 0.64], valveShift: [-0.02, 0.2], seed: 101,
    },
  },
  rotary: {
    name: 'ROTARY', cylinders: 4, idle: 1100, redline: 9200, final: 4.1,
    gears: [3.4, 2.2, 1.55, 1.18, 0.95, 0.78], stall: 3000,
    formants: [{ f: 520, q: 1.4, gain: 3 }, { f: 2100, q: 1.8, gain: 4 }],
    lowpass: [2800, 10500], pops: 1.5,
    phys: {
      exhaust: [0.00012, 0.1], intake: [0.0002, 0.2], header: [0.0005, 0.1],
      exhaustClosed: 0.3, exhaustOpen: 0.1, ignitionTime: 0.22,
      pipe: [0.0011, 0.2, 0.2], muffler: [0.00004, 0.00006, 0.00008, 0.0001], mufflerBeta: -0.25,
      volumes: [0.35, 0.05, 0.6], intakeNoise: 0.35, fluctuation: 0.4, fluctuationHz: 25, seed: 113,
    },
  },
};

export const ENGINE_IDS = Object.keys(ENGINES);
