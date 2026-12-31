// Web Audio graph around the engine voice:
// voice -> highpass -> exhaust formants -> load-tracking lowpass -> compressor -> volume -> soft limiter -> out

import { EngineDSP } from './dsp.js';

// Level of 100% volume going into the limiter. Leaves headroom for the boost range.
const TRIM = 0.36;

export class EngineAudio {
  constructor() {
    this.ctx = null;
    this.node = null;
    this.fallbackDsp = null;
    this.profile = null;
    this.volume = 1;
    this.mode = 'off';
  }

  get running() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  async start(profile) {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      const ctx = this.ctx;

      this.hp = ctx.createBiquadFilter();
      this.hp.type = 'highpass';
      this.hp.frequency.value = 32;
      this.f1 = ctx.createBiquadFilter();
      this.f1.type = 'peaking';
      this.f2 = ctx.createBiquadFilter();
      this.f2.type = 'peaking';
      this.lp = ctx.createBiquadFilter();
      this.lp.type = 'lowpass';
      this.lp.Q.value = 0.6;
      this.gain = ctx.createGain();
      this.gain.gain.value = 0;
      this.comp = ctx.createDynamicsCompressor();
      this.comp.threshold.value = -14;
      this.comp.ratio.value = 4;
      this.comp.attack.value = 0.004;
      this.comp.release.value = 0.12;
      // Soft limiter: lifts the normal level a little and rounds off peaks, so the
      // boost range of the volume slider gets louder and denser instead of crackling.
      this.limit = ctx.createWaveShaper();
      const curve = new Float32Array(2049);
      for (let i = 0; i < curve.length; i++) {
        const x = (i / (curve.length - 1)) * 2 - 1;
        curve[i] = (Math.tanh(1.6 * x) / Math.tanh(1.6)) * 0.97;
      }
      this.limit.curve = curve;
      this.limit.oversample = '2x';

      try {
        if (!ctx.audioWorklet) throw new Error('no AudioWorklet');
        await ctx.audioWorklet.addModule(new URL('./worklet.js', import.meta.url));
        this.node = new AudioWorkletNode(ctx, 'engine-processor', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        });
        this.mode = 'worklet';
      } catch (err) {
        // Older browsers: run the same DSP on the main thread.
        this.fallbackDsp = new EngineDSP(ctx.sampleRate);
        this.node = ctx.createScriptProcessor(1024, 0, 1);
        this.node.onaudioprocess = (e) => this.fallbackDsp.process(e.outputBuffer.getChannelData(0));
        this.mode = 'script';
      }

      this.node.connect(this.hp);
      this.hp.connect(this.f1);
      this.f1.connect(this.f2);
      this.f2.connect(this.lp);
      // The compressor evens out the voice first; volume comes after it so the
      // slider stays linear until the limiter starts rounding off the peaks.
      this.lp.connect(this.comp);
      this.comp.connect(this.gain);
      this.gain.connect(this.limit);
      this.limit.connect(ctx.destination);
    }
    this.setProfile(profile);
    await this.ctx.resume();
    this.fade(this.volume * TRIM, 0.25);
  }

  async stop() {
    if (!this.ctx) return;
    this.fade(0, 0.12);
    await new Promise((r) => setTimeout(r, 160));
    if (this.ctx.state === 'running') await this.ctx.suspend();
  }

  fade(to, time) {
    const g = this.gain.gain;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(to, now + time);
  }

  setVolume(v) {
    this.volume = v;
    if (this.running) this.gain.gain.setTargetAtTime(v * TRIM, this.ctx.currentTime, 0.05);
  }

  post(msg) {
    if (this.mode === 'worklet') this.node.port.postMessage(msg);
    else if (this.fallbackDsp) {
      if (msg.profile) this.fallbackDsp.setProfile(msg.profile);
      this.fallbackDsp.set(msg);
    }
  }

  setProfile(profile) {
    this.profile = profile;
    if (!this.ctx) return;
    const [a, b] = profile.formants;
    this.f1.frequency.value = a.f;
    this.f1.Q.value = a.q;
    this.f1.gain.value = a.gain;
    this.f2.frequency.value = b.f;
    this.f2.Q.value = b.q;
    this.f2.gain.value = b.gain;
    this.post({ profile });
  }

  /** Called at ~60 Hz with the drivetrain state. */
  update(state) {
    if (!this.running) return;
    this.post({ rpm: state.rpm, load: state.load, cut: state.cut, pop: state.pop });
    const [lo, hi] = this.profile.lowpass;
    const cutoff = lo + (hi - lo) * Math.min(1, state.load * 0.8 + state.revFrac * 0.35);
    this.lp.frequency.setTargetAtTime(cutoff, this.ctx.currentTime, 0.04);
  }
}
