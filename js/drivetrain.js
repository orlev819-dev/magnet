// Virtual combustion drivetrain: turns road speed + throttle into RPM, gear,
// engine load, shift events, rev limiter and overrun pops. Pure math.

import { CAR } from './profiles.js';

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

export class Drivetrain {
  constructor(profile, rng = Math.random) {
    this.rng = rng;
    this.setProfile(profile);
  }

  setProfile(profile) {
    this.p = profile;
    this.totals = profile.gears.map((g) => g * profile.final);
    this.gear = 1; // 1-based
    this.rpm = profile.idle;
    this.load = 0;
    this.cooldown = 0;
    this.shiftT = 0; // seconds left in the current shift
    this.shiftDur = 0;
    this.shiftFrom = profile.idle;
    this.blipT = 0;
    this.limiterT = 0;
    this.liftT = 99; // seconds since throttle was lifted
    this.prevThrottle = 0;
    this.popAcc = 0;
  }

  rpmInGear(gear, v) {
    const wheelRpm = (v / (2 * Math.PI * CAR.wheelRadius)) * 60;
    return wheelRpm * this.totals[gear - 1];
  }

  /**
   * @param dt seconds
   * @param v road speed m/s
   * @param throttle 0..1
   * @param neutral free-rev (parked)
   */
  step(dt, v, throttle, neutral = false) {
    const p = this.p;
    throttle = clamp(throttle, 0, 1);
    let cut = false;
    let pop = 0;
    let shifted = 0;

    if (throttle < 0.03 && this.prevThrottle >= 0.03) this.liftT = 0;
    else this.liftT += dt;
    this.prevThrottle = throttle;

    if (neutral) {
      const target = p.idle + throttle * (p.redline * 1.04 - p.idle);
      const rate = target > this.rpm ? 9000 + 9000 * throttle : 4200;
      const d = clamp(target - this.rpm, -rate * dt, rate * dt);
      this.rpm += d;
      this.gear = 1;
      this.shiftT = 0;
    } else {
      this.cooldown -= dt;
      const n = this.totals.length;
      const up = lerp(0.38, 0.97, Math.pow(throttle, 0.8)) * p.redline;
      const down = lerp(p.idle * 1.6, 0.55 * p.redline, throttle);
      const coupled = this.rpmInGear(this.gear, v);

      if (this.shiftT <= 0 && this.cooldown <= 0) {
        if (this.gear < n && coupled > up) {
          this.startShift(this.gear + 1, throttle);
          shifted = 1;
        } else if (this.gear > 1 && coupled < down) {
          const lower = this.rpmInGear(this.gear - 1, v);
          if (lower < p.redline * 0.92 && lower < up * 0.95) {
            this.startShift(this.gear - 1, throttle);
            this.blipT = 0.14;
            shifted = -1;
          }
        }
      }

      let target = Math.max(this.rpmInGear(this.gear, v), p.idle);
      if (this.gear === 1) {
        // Launch: the clutch / converter slips so revs rise before the car moves.
        target = Math.max(target, p.idle + throttle * p.stall);
      }

      if (this.shiftT > 0) {
        this.shiftT -= dt;
        const k = 1 - clamp(this.shiftT / this.shiftDur, 0, 1);
        const eased = k * k * (3 - 2 * k);
        this.rpm = lerp(this.shiftFrom, target, eased);
        cut = this.blipT <= 0;
      } else {
        this.rpm += (target - this.rpm) * (1 - Math.exp(-dt / 0.06));
      }
    }

    // Rev limiter: hold at redline and chop the ignition.
    if (this.rpm >= p.redline) {
      this.rpm = p.redline;
      this.limiterT += dt;
      if (this.limiterT % 0.09 < 0.045) cut = true;
    } else {
      this.limiterT = 0;
    }

    // Engine load follows the throttle, drops out during a shift, blips on a downshift.
    let loadTarget = throttle;
    if (this.blipT > 0) {
      this.blipT -= dt;
      loadTarget = Math.max(loadTarget, 0.55);
    } else if (cut) {
      loadTarget = Math.min(loadTarget, 0.12);
    }
    this.load += (loadTarget - this.load) * (1 - Math.exp(-dt / 0.045));

    // Overrun pops and crackle after lifting off at high revs.
    const revFrac = (this.rpm - p.idle) / (p.redline - p.idle);
    if (throttle < 0.03 && revFrac > 0.35 && p.pops > 0) {
      const fresh = this.liftT < 1.3 ? 3 : 1;
      this.popAcc += dt * 3.5 * p.pops * fresh * revFrac;
      if (this.popAcc > this.rng()) {
        this.popAcc = 0;
        pop = 0.4 + 0.6 * this.rng();
      }
    } else {
      this.popAcc = 0;
    }

    return {
      rpm: this.rpm,
      gear: neutral ? 0 : this.gear,
      load: this.load,
      cut,
      pop,
      shifted,
      revFrac: clamp(revFrac, 0, 1),
    };
  }

  startShift(gear, throttle) {
    this.shiftFrom = this.rpm;
    this.gear = gear;
    this.shiftDur = lerp(0.3, 0.16, throttle);
    this.shiftT = this.shiftDur;
    this.cooldown = this.shiftDur + lerp(0.55, 0.25, throttle);
  }
}
