import type { SweepConfig } from "./sweep";

type Playback =
  | { kind: "fixed"; oscillator: OscillatorNode; gain: GainNode }
  | { kind: "sweep"; node: AudioWorkletNode; gain: GainNode };

// Plays either a steady sine or a stepped sweep (via an audio worklet).
export class ToneEngine {
  private context: AudioContext | null = null;
  private playback: Playback | null = null;
  private workletReady: Promise<void> | null = null;

  get nyquist(): number {
    return this.context ? this.context.sampleRate / 2 : Infinity;
  }

  get playing(): boolean {
    return this.playback !== null;
  }

  /** Creates/resumes the audio context and returns its Nyquist frequency. */
  async prepare(): Promise<number> {
    await this.ready();
    return this.nyquist;
  }

  private async ready(): Promise<AudioContext> {
    this.context ??= new AudioContext();
    await this.context.resume();
    return this.context;
  }

  private connectGain(context: AudioContext, volume: number): GainNode {
    const gain = new GainNode(context, { gain: 0 });
    gain.connect(context.destination);
    gain.gain.setValueAtTime(0, context.currentTime);
    gain.gain.linearRampToValueAtTime(level(volume), context.currentTime + 0.03);
    return gain;
  }

  async startFixed(frequency: number, volume: number) {
    const context = await this.ready();
    const oscillator = new OscillatorNode(context, { type: "sine", frequency });
    const gain = this.connectGain(context, volume);
    oscillator.connect(gain);
    oscillator.start();
    this.playback = { kind: "fixed", oscillator, gain };
  }

  async startSweep(config: SweepConfig, volume: number, onStep: (point: number) => void, onError: () => void) {
    const context = await this.ready();
    this.workletReady ??= context.audioWorklet.addModule("/sweep-processor.js");
    await this.workletReady;
    const node = new AudioWorkletNode(context, "frequency-sweep", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: config,
    });
    node.port.onmessage = ({ data }) => onStep(data as number);
    node.onprocessorerror = onError;
    const gain = this.connectGain(context, volume);
    node.connect(gain);
    this.playback = { kind: "sweep", node, gain };
  }

  setFrequency(frequency: number) {
    if (this.playback?.kind !== "fixed" || !this.context) return;
    this.playback.oscillator.frequency.setTargetAtTime(frequency, this.context.currentTime, 0.01);
  }

  setVolume(volume: number) {
    if (!this.playback || !this.context) return;
    this.playback.gain.gain.setTargetAtTime(level(volume), this.context.currentTime, 0.015);
  }

  stop() {
    const current = this.playback;
    const context = this.context;
    if (!current || !context) return;
    this.playback = null;
    const now = context.currentTime;
    const gain = current.gain.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(0, now + 0.03);
    if (current.kind === "fixed") {
      current.oscillator.stop(now + 0.05);
    } else {
      current.node.port.onmessage = null;
      setTimeout(() => {
        current.node.disconnect();
        current.gain.disconnect();
      }, 60);
    }
  }

  close() {
    this.stop();
    void this.context?.close();
    this.context = null;
    this.workletReady = null;
  }
}

// Volume slider (0–100) to a gentle, roughly perceptual gain.
function level(volume: number): number {
  return 0.5 * (volume / 100) ** 2;
}
