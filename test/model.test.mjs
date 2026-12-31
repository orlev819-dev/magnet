// node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENGINES, ENGINE_IDS, accelFromPedal, pedalFromAccel } from '../js/profiles.js';
import { Drivetrain } from '../js/drivetrain.js';
import { Estimator, DemoCar } from '../js/fusion.js';
import { EngineDSP } from '../js/dsp.js';
import { mapField, toGear, toNumber } from '../server/bridge.js';

function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('pedal <-> acceleration round trip', () => {
  for (const v of [0, 5, 15, 30, 45]) {
    for (const p of [0, 0.2, 0.5, 0.8, 1]) {
      const a = accelFromPedal(p, v);
      assert.ok(Math.abs(pedalFromAccel(a, v) - p) < 0.01, `v=${v} p=${p}`);
    }
  }
});

for (const id of ENGINE_IDS) {
  test(`${id}: gear steps are safe for the shift logic`, () => {
    const g = ENGINES[id].gears;
    for (let i = 1; i < g.length; i++) {
      const step = g[i - 1] / g[i];
      assert.ok(step > 1.1 && step < 1.62, `step ${i} = ${step.toFixed(2)}`);
    }
  });

  test(`${id}: full-throttle run shifts up through the gears without hunting`, () => {
    const d = new Drivetrain(ENGINES[id], seeded());
    const car = new DemoCar();
    const dt = 1 / 60;
    let shifts = 0;
    let downs = 0;
    let maxRpm = 0;
    let minRpm = Infinity;
    for (let i = 0; i < 60 * 30; i++) {
      const { v } = car.step(dt, 1, false);
      const s = d.step(dt, v, 1);
      assert.ok(Number.isFinite(s.rpm));
      if (s.shifted > 0) shifts++;
      if (s.shifted < 0) downs++;
      maxRpm = Math.max(maxRpm, s.rpm);
      minRpm = Math.min(minRpm, s.rpm);
    }
    assert.ok(shifts >= 3, `upshifts=${shifts}`);
    assert.equal(downs, 0);
    assert.ok(maxRpm <= ENGINES[id].redline + 1);
    assert.ok(minRpm >= ENGINES[id].idle - 1);
  });

  test(`${id}: steady cruise does not hunt between gears`, () => {
    const d = new Drivetrain(ENGINES[id], seeded());
    const dt = 1 / 60;
    for (const kmh of [30, 50, 80, 110, 130]) {
      const v = kmh / 3.6;
      const thr = pedalFromAccel(0, v);
      for (let i = 0; i < 60 * 6; i++) d.step(dt, v, thr);
      let changes = 0;
      for (let i = 0; i < 60 * 10; i++) if (d.step(dt, v, thr).shifted) changes++;
      assert.equal(changes, 0, `${kmh} km/h`);
    }
  });

  test(`${id}: kickdown then lift`, () => {
    const d = new Drivetrain(ENGINES[id], seeded());
    const dt = 1 / 60;
    const v = 80 / 3.6;
    for (let i = 0; i < 600; i++) d.step(dt, v, 0.12);
    const cruiseGear = d.gear;
    let downs = 0;
    for (let i = 0; i < 120; i++) if (d.step(dt, v, 1).shifted < 0) downs++;
    assert.ok(downs >= 1, 'kickdown');
    assert.ok(d.gear < cruiseGear);
    let pops = 0;
    for (let i = 0; i < 180; i++) if (d.step(dt, v, 0).pop > 0) pops++;
    if (ENGINES[id].pops >= 1) assert.ok(pops > 0, 'overrun pops');
  });
}

test('neutral free rev reaches the limiter and falls back to idle', () => {
  const p = ENGINES.v8;
  const d = new Drivetrain(p, seeded());
  let cuts = 0;
  for (let i = 0; i < 120; i++) {
    const s = d.step(1 / 60, 0, 1, true);
    if (s.cut) cuts++;
  }
  assert.equal(Math.round(d.rpm), p.redline);
  assert.ok(cuts > 0);
  for (let i = 0; i < 300; i++) d.step(1 / 60, 0, 0, true);
  assert.ok(Math.abs(d.rpm - p.idle) < 5);
});

test('estimator: 1 Hz GPS ramp is tracked and extrapolated smoothly', () => {
  const e = new Estimator();
  let now = 0;
  let worst = 0;
  let maxStep = 0;
  let prev = 0;
  // true speed: accelerate at 3 m/s^2 for 8 s, then hold
  const truth = (t) => Math.min(24, 3 * t);
  for (let i = 0; i < 60 * 14; i++) {
    now += 1000 / 60;
    if (i % 60 === 0) e.speedSample(truth(now / 1000), now, 'gps');
    const s = e.update(1 / 60, now);
    if (now > 3000) worst = Math.max(worst, Math.abs(s.v - truth(now / 1000)));
    maxStep = Math.max(maxStep, Math.abs(s.v - prev));
    prev = s.v;
    assert.equal(s.pedalSource, 'est');
  }
  assert.ok(worst < 3.5, `worst error ${worst.toFixed(2)} m/s`);
  assert.ok(maxStep < 1.6, `max frame step ${maxStep.toFixed(2)}`);
});

test('estimator: a single GPS jump is ignored', () => {
  const e = new Estimator();
  e.speedSample(10, 0, 'gps');
  e.speedSample(10, 1000, 'gps');
  e.speedSample(60, 2000, 'gps');
  assert.ok(e.v < 11);
});

test('estimator: real pedal is used and leads the speed', () => {
  const e = new Estimator();
  let now = 0;
  e.speedSample(10, now, 'gps');
  e.pedalSample(0.1, now);
  for (let i = 0; i < 30; i++) e.update(1 / 60, (now += 1000 / 60));
  // floor it: no new speed sample yet
  e.pedalSample(1, now);
  let s;
  for (let i = 0; i < 20; i++) s = e.update(1 / 60, (now += 1000 / 60));
  assert.equal(s.pedalSource, 'real');
  assert.ok(s.throttle > 0.9, `throttle ${s.throttle}`);
  assert.ok(s.a > 1, `accel ${s.a}`);
  // pedal goes stale -> falls back to the estimate
  for (let i = 0; i < 60 * 2; i++) {
    now += 1000 / 60;
    if (i % 60 === 0) e.speedSample(e.v, now, 'gps');
    s = e.update(1 / 60, now);
  }
  assert.equal(s.pedalSource, 'est');
});

test('estimator: parked with real pedal = free rev', () => {
  const e = new Estimator();
  e.setGear('P');
  e.pedalSample(0.7, 0);
  const s = e.update(1 / 60, 16);
  assert.equal(s.neutral, true);
  assert.equal(s.v, 0);
});

test('estimator: stale data decays instead of running away', () => {
  const e = new Estimator();
  e.speedSample(20, 0, 'gps');
  e.speedSample(24, 1000, 'gps');
  let now = 1000;
  let s;
  for (let i = 0; i < 60 * 8; i++) s = e.update(1 / 60, (now += 1000 / 60));
  assert.ok(s.stale);
  assert.ok(s.v < 30, `v=${s.v}`);
  assert.ok(Math.abs(s.a) < 0.01);
});

for (const id of ENGINE_IDS) {
  test(`${id}: audio is finite, audible and not clipping`, () => {
    const dsp = new EngineDSP(48000);
    dsp.setProfile(ENGINES[id]);
    const buf = new Float32Array(128);
    for (const [rpm, load] of [[ENGINES[id].idle, 0], [3500, 0.5], [ENGINES[id].redline, 1]]) {
      dsp.set({ rpm, load, cut: false, pop: load === 0 ? 1 : 0 });
      let peak = 0;
      let sum = 0;
      let n = 0;
      for (let b = 0; b < 400; b++) {
        dsp.process(buf);
        if (b < 100) continue;
        for (const x of buf) {
          assert.ok(Number.isFinite(x));
          peak = Math.max(peak, Math.abs(x));
          sum += x * x;
          n++;
        }
      }
      const rms = Math.sqrt(sum / n);
      assert.ok(peak < 1, `${id} rpm=${rpm} peak ${peak.toFixed(2)}`);
      assert.ok(rms > 0.01, `${id} rpm=${rpm} rms ${rms.toFixed(3)}`);
    }
  });
}

test('audio gets louder and brighter with load', () => {
  const run = (load) => {
    const dsp = new EngineDSP(48000);
    dsp.setProfile(ENGINES.v8);
    dsp.set({ rpm: 4000, load });
    const buf = new Float32Array(128);
    let sum = 0;
    let diff = 0;
    let prev = 0;
    for (let b = 0; b < 300; b++) {
      dsp.process(buf);
      if (b < 100) continue;
      for (const x of buf) {
        sum += x * x;
        diff += (x - prev) ** 2;
        prev = x;
      }
    }
    return { energy: sum, brightness: diff / sum };
  };
  const lo = run(0.05);
  const hi = run(1);
  assert.ok(hi.energy > lo.energy * 3);
  assert.ok(hi.brightness > lo.brightness);
});

test('bridge field mapping', () => {
  assert.equal(toNumber('12.5'), 12.5);
  assert.equal(toNumber({ doubleValue: 3 }), 3);
  assert.equal(toNumber('abc'), null);
  assert.equal(toGear('ShiftStateD'), 'D');
  assert.equal(toGear('P'), 'P');
  assert.equal(toGear('ShiftStateSNA'), null);
  assert.ok(Math.abs(mapField('VehicleSpeed', 60).speed - 26.8224) < 1e-6);
  assert.deepEqual(mapField('PedalPosition', '42.5'), { pedal: 0.425 });
  assert.deepEqual(mapField('BrakePedal', true), { brake: true });
  assert.deepEqual(mapField('Gear', 'ShiftStateR'), { gear: 'R' });
  assert.equal(mapField('Odometer', 5), null);
});

test('estimator: telemetry speed is only used when GPS is not fresh', () => {
  const e = new Estimator();
  e.speedSample(20, 0, 'gps');
  e.speedSample(20, 1000, 'gps');
  e.speedSample(10, 1100, 'tele'); // late, lower: ignored
  for (let i = 0; i < 12; i++) e.update(1 / 60, 1100 + i * 16);
  assert.ok(Math.abs(e.v - 20) < 0.5, `v=${e.v}`);
  // GPS gone (tunnel): telemetry takes over
  let now = 5000;
  for (let k = 0; k < 6; k++) {
    e.speedSample(10, now, 'tele');
    for (let i = 0; i < 30; i++) e.update(1 / 60, (now += 1000 / 60));
  }
  assert.ok(Math.abs(e.v - 10) < 1, `v=${e.v}`);
});

for (const id of ENGINE_IDS) {
  test(`${id}: physical model stays stable through a full rev sweep and an ignition cut`, () => {
    const p = ENGINES[id];
    const dsp = new EngineDSP(48000);
    dsp.setProfile(p);
    const buf = new Float32Array(128);
    let peak = 0;
    for (let b = 0; b < 1500; b++) {
      const k = b / 1500;
      const up = k < 0.6 ? k / 0.6 : 1 - (k - 0.6) / 0.4;
      dsp.set({ rpm: p.idle + (p.redline - p.idle) * up, load: k < 0.6 ? 1 : 0, cut: b % 200 > 180, pop: b === 950 ? 1 : 0 });
      dsp.process(buf);
      for (const x of buf) {
        assert.ok(Number.isFinite(x));
        peak = Math.max(peak, Math.abs(x));
      }
    }
    assert.ok(peak < 1, `peak ${peak.toFixed(2)}`);
  });
}
