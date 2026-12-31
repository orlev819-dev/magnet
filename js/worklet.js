import { EngineDSP } from './dsp.js';

class EngineProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.dsp = new EngineDSP(sampleRate);
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.profile) this.dsp.setProfile(m.profile);
      this.dsp.set(m);
    };
  }
  process(_inputs, outputs) {
    const out = outputs[0];
    this.dsp.process(out[0]);
    for (let c = 1; c < out.length; c++) out[c].set(out[0]);
    return true;
  }
}

registerProcessor('engine-processor', EngineProcessor);
