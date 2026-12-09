export const MIN_HZ = 10;
export const MAX_HZ = 20000;

export interface SweepConfig {
  low: number;
  high: number;
  hold: number; // seconds per step
  step: number; // Hz per step
  segments: number; // steps from low to high
}

// Steps up from low to high, then back down. Mirrors public/sweep-processor.js.
export function frequencyAt(point: number, config: SweepConfig): number {
  const upwardPoint = Math.min(point, 2 * config.segments - point);
  return upwardPoint === config.segments ? config.high : config.low + upwardPoint * config.step;
}

export interface SweepFields {
  low: string;
  high: string;
  hold: string;
  step: string;
}

export function parseSweep(fields: SweepFields, nyquist = Infinity): { config: SweepConfig } | { error: string } {
  const [low, high, hold, step] = [fields.low, fields.high, fields.hold, fields.step].map((text) => text.trim() === "" ? NaN : Number(text));
  if (![low, high, hold, step].every(Number.isFinite)) return { error: "Fill in every sweep setting." };
  if (low < MIN_HZ || high > MAX_HZ) return { error: `Keep the sweep between ${MIN_HZ} and ${MAX_HZ.toLocaleString()} Hz.` };
  if (high <= low) return { error: "Enter a high frequency greater than the low frequency." };
  if (hold < 0.01) return { error: "Use a time per step of at least 0.01 s." };
  if (step <= 0) return { error: "Use a step size greater than 0 Hz." };
  if (high >= nyquist) return { error: `Choose a high frequency below ${Math.floor(nyquist).toLocaleString()} Hz for this audio device.` };
  const intervals = (high - low) / step;
  const segments = Math.max(1, Math.ceil(intervals - Number.EPSILON * intervals * 4));
  return { config: { low, high, hold, step, segments } };
}

export function parseFrequency(text: string, nyquist = Infinity): { frequency: number } | { error: string } {
  const value = text.trim() === "" ? NaN : Number(text);
  if (!Number.isFinite(value) || value < MIN_HZ || value > MAX_HZ) {
    return { error: `Enter a frequency between ${MIN_HZ} and ${MAX_HZ.toLocaleString()} Hz.` };
  }
  if (value >= nyquist) return { error: `Choose a frequency below ${Math.floor(nyquist).toLocaleString()} Hz for this audio device.` };
  return { frequency: value };
}
