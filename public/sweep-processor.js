// Audio worklet: a sine that steps from low to high and back down, forever.
// Posts the current step index to the page each time it changes.

function frequencyAt(point, config) {
  const upwardPoint = Math.min(point, 2 * config.segments - point);
  return upwardPoint === config.segments ? config.high : config.low + upwardPoint * config.step;
}

class SweepProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.config = processorOptions;
    this.point = 0;
    this.phase = 0;
    this.framesPerStep = Math.max(1, Math.round(this.config.hold * sampleRate));
    this.remaining = this.framesPerStep;
    this.setFrequency();
  }

  setFrequency() {
    this.increment = 2 * Math.PI * frequencyAt(this.point, this.config) / sampleRate;
    this.port.postMessage(this.point);
  }

  process(_inputs, outputs) {
    const channel = outputs[0][0];
    for (let index = 0; index < channel.length; index++) {
      channel[index] = Math.sin(this.phase);
      this.phase += this.increment;
      if (this.phase >= 2 * Math.PI) this.phase -= 2 * Math.PI;
      if (--this.remaining === 0) {
        this.point = (this.point + 1) % (2 * this.config.segments);
        this.remaining = this.framesPerStep;
        this.setFrequency();
      }
    }
    return true;
  }
}

registerProcessor("frequency-sweep", SweepProcessor);
