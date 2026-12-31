// Fuses GPS speed, telemetry speed and the real accelerator pedal into one smooth
// speed + throttle estimate that can be sampled at 60 Hz.
//
// Speed runs through an alpha-beta filter and is dead-reckoned between samples.
// When a real pedal value is fresh it is used directly as throttle, and it also
// pulls the acceleration state toward what the car is about to do, so the sound
// reacts before the speed signal has moved.

import { accelFromPedal, pedalFromAccel } from './profiles.js';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

export const PEDAL_FRESH_MS = 1500;
export const SPEED_FRESH_MS = 2500;
export const STALE_MS = 4000;

export class Estimator {
  constructor() {
    this.reset();
  }

  reset() {
    this.v = 0; // m/s
    this.a = 0; // m/s^2
    this.vErr = 0; // speed correction still to be blended in (avoids audible steps)
    this.throttle = 0; // 0..1 output
    this.pedal = null; // last real pedal 0..1
    this.pedalAt = -Infinity;
    this.brake = false;
    this.gear = null; // 'P' | 'R' | 'N' | 'D' | null
    this.speedAt = -Infinity;
    this.lastBySource = { gps: -Infinity, tele: -Infinity };
    this.pendingJump = 0;
    this.initialised = false;
  }

  /** speed in m/s, t in ms (same clock as update()). source: 'gps' | 'tele' */
  speedSample(speed, t, source = 'gps') {
    if (!Number.isFinite(speed) || speed < 0) return;
    if (speed < 0.3) speed = 0;
    const last = this.lastBySource[source];
    const period = clamp((t - last) / 1000, 0.2, 2);
    this.lastBySource[source] = t;
    // GPS is read locally and is fresher than telemetry, which has crossed the
    // network twice. Telemetry speed is only a fallback (tunnels, no GPS).
    if (source === 'tele' && t - this.lastBySource.gps < SPEED_FRESH_MS) return;
    this.speedAt = t;

    if (!this.initialised) {
      this.v = speed;
      this.a = 0;
      this.vErr = 0;
      this.initialised = true;
      return;
    }

    const r = speed - (this.v + this.vErr);
    // A single wild sample (GPS jump) is ignored; two in a row are believed.
    if (Math.abs(r) > 12) {
      this.pendingJump += 1;
      if (this.pendingJump < 2) return;
      this.v = speed;
      this.a = 0;
      this.vErr = 0;
      this.pendingJump = 0;
      return;
    }
    this.pendingJump = 0;

    // Near critically damped (beta = alpha^2 / (2 - alpha)): converges in about
    // two samples without ringing. Vehicle speed signals are already low-noise.
    const alpha = 0.8;
    const beta = 0.53;
    this.vErr += alpha * r;
    this.a = clamp(this.a + (beta * r) / period, -11, 9);
    if (speed === 0 && this.v + this.vErr < 1) {
      this.v = 0;
      this.vErr = 0;
      this.a = Math.max(this.a, 0);
    }
  }

  /** pedal 0..1 from the car, t in ms */
  pedalSample(pedal, t) {
    if (!Number.isFinite(pedal)) return;
    this.pedal = clamp(pedal, 0, 1);
    this.pedalAt = t;
  }

  setBrake(on) {
    this.brake = !!on;
  }

  setGear(g) {
    this.gear = g || null;
  }

  hasRealPedal(now) {
    return now - this.pedalAt < PEDAL_FRESH_MS;
  }

  /** Advance the model by dt seconds. now in ms. Returns the live state. */
  update(dt, now) {
    const speedAge = now - this.speedAt;
    const realPedal = this.hasRealPedal(now);
    const parked = this.gear === 'P' || this.gear === 'N';

    if (realPedal && !parked && this.initialised) {
      // The pedal leads the speed: lean the acceleration toward the car model.
      const aModel = this.brake ? Math.min(this.a, -1.5) : accelFromPedal(this.pedal, this.v);
      this.a += (aModel - this.a) * (1 - Math.exp(-dt / 0.3)) * 0.6;
    }
    if (speedAge > 1200) {
      // No fresh speed: stop extrapolating, coast.
      this.a *= Math.exp(-dt / 0.8);
    }
    if (parked) {
      this.v = 0;
      this.a = 0;
      this.vErr = 0;
    }

    const blend = this.vErr * (1 - Math.exp(-dt / 0.12));
    this.vErr -= blend;
    this.v = Math.max(0, this.v + this.a * dt + blend);
    if (this.v === 0 && this.a < 0) this.a = 0;

    let target;
    let pedalSource;
    if (realPedal) {
      target = this.pedal;
      pedalSource = 'real';
    } else if (speedAge < STALE_MS && this.initialised) {
      target = this.v < 0.3 && this.a <= 0.05 ? 0 : pedalFromAccel(this.a, this.v);
      pedalSource = 'est';
    } else {
      target = 0;
      pedalSource = 'none';
    }
    const tau = realPedal ? 0.05 : 0.14;
    this.throttle += (target - this.throttle) * (1 - Math.exp(-dt / tau));
    this.throttle = clamp(this.throttle, 0, 1);

    return {
      v: this.v,
      a: this.a,
      throttle: this.throttle,
      pedalSource,
      neutral: parked && realPedal,
      speedFresh: speedAge < SPEED_FRESH_MS,
      stale: speedAge >= STALE_MS && !realPedal,
    };
  }
}

/** Simple car simulation for demo mode (on-screen pedals). */
export class DemoCar {
  constructor() {
    this.v = 0;
  }
  step(dt, pedal, brake) {
    let a = accelFromPedal(pedal, this.v);
    if (brake) a = -7;
    this.v = Math.max(0, Math.min(this.v + a * dt, 75));
    return { v: this.v, a };
  }
}
