"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import { frequencyAt, MAX_HZ, MIN_HZ, type SweepConfig } from "@/lib/sweep";
import { formatNumber } from "@/lib/format";

export function Segmented<T extends string>({ name, legend, value, options, disabled, onChange }: {
  name: string;
  legend: string;
  value: T;
  options: { value: T; label: string }[];
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="group" disabled={disabled}>
      <legend className="caption">{legend}</legend>
      <div className="segments">
        {options.map((option) => (
          <label key={option.value}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function NumberField({ label, unit, value, onChange, min, max }: {
  label: string;
  unit: string;
  value: string;
  onChange: (value: string) => void;
  min?: number;
  max?: number;
}) {
  return (
    <label>
      {label}
      <span className="input">
        <input type="number" step="any" min={min} max={max} value={value} onChange={(event) => onChange(event.target.value)} />
        <span>{unit}</span>
      </span>
    </label>
  );
}

const SLIDER_LOW = Math.log10(10);
const SLIDER_HIGH = Math.log10(10000);

function toSlider(frequency: number): number {
  const t = (Math.log10(frequency) - SLIDER_LOW) / (SLIDER_HIGH - SLIDER_LOW);
  return Math.round(Math.max(0, Math.min(1, t)) * 1000);
}

function fromSlider(position: number): number {
  const raw = 10 ** (SLIDER_LOW + position / 1000 * (SLIDER_HIGH - SLIDER_LOW));
  return raw < 100 ? Math.round(raw * 10) / 10 : Math.round(raw);
}

export function FrequencyControl({ text, frequency, onText, onFrequency }: {
  text: string;
  frequency: number;
  onText: (text: string) => void;
  onFrequency: (frequency: number) => void;
}) {
  const nudge = (amount: number) => {
    const next = Math.max(MIN_HZ, Math.min(MAX_HZ, frequency + amount));
    onFrequency(Math.round(next * 100) / 100);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    nudge((event.shiftKey ? 10 : 1) * (event.key === "ArrowUp" ? 1 : -1));
  };
  return (
    <fieldset className="group">
      <legend className="caption">Frequency</legend>
      <div className="frequency-control">
        <button type="button" className="step" aria-label="Decrease frequency by 1 Hz" onClick={() => nudge(-1)}>−</button>
        <span className="input big">
          <input
            type="number"
            step="any"
            min={MIN_HZ}
            max={MAX_HZ}
            value={text}
            aria-label="Frequency"
            aria-describedby="frequency-help"
            onChange={(event) => onText(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <span>Hz</span>
        </span>
        <button type="button" className="step" aria-label="Increase frequency by 1 Hz" onClick={() => nudge(1)}>+</button>
      </div>
      <input
        className="frequency-slider"
        type="range"
        min={0}
        max={1000}
        value={toSlider(frequency)}
        aria-label="Frequency (logarithmic)"
        onChange={(event) => onFrequency(fromSlider(Number(event.target.value)))}
      />
      <div className="slider-scale" aria-hidden="true"><span>10</span><span>100</span><span>1k</span><span>10k</span></div>
      <p id="frequency-help" className="help">Arrow keys step 1 Hz, Shift + arrow 10 Hz.</p>
    </fieldset>
  );
}

export function SweepChart({ config, point }: { config: SweepConfig | null; point: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const draw = () => drawSweep(element, config, point);
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [config, point]);

  return (
    <>
      <canvas ref={canvas} className="sweep-chart" aria-hidden="true" />
      {config && (
        <div className="chart-labels" aria-hidden="true">
          <span>{formatNumber(config.low)} Hz</span>
          <span>{formatNumber(config.high)} Hz</span>
          <span>{formatNumber(config.low)} Hz</span>
        </div>
      )}
    </>
  );
}

function drawSweep(chart: HTMLCanvasElement, config: SweepConfig | null, current: number) {
  const { width, height } = chart.getBoundingClientRect();
  if (!width || !height) return;
  const density = window.devicePixelRatio || 1;
  chart.width = Math.round(width * density);
  chart.height = Math.round(height * density);
  const paint = chart.getContext("2d")!;
  paint.setTransform(density, 0, 0, density, 0, 0);
  paint.clearRect(0, 0, width, height);
  if (!config) return;

  const inset = 6;
  const bottom = height - inset;
  const right = width - inset;
  paint.beginPath();
  paint.strokeStyle = "#2a372b";
  paint.lineWidth = 1;
  paint.setLineDash([3, 5]);
  for (let row = 0; row < 5; row++) {
    const y = inset + row * (bottom - inset) / 4;
    paint.moveTo(inset, y);
    paint.lineTo(right, y);
  }
  paint.stroke();
  paint.setLineDash([]);

  const { segments, low, high } = config;
  const last = 2 * segments;
  const xAt = (point: number) => inset + point / last * (right - inset);
  const yAt = (point: number) => bottom - (frequencyAt(point, config) - low) / (high - low) * (bottom - inset);
  const stride = Math.max(1, Math.ceil(segments / Math.max(1, width / 2)));
  paint.beginPath();
  paint.moveTo(xAt(0), yAt(0));
  for (let point = stride; point < segments; point += stride) {
    paint.lineTo(xAt(point), yAt(point - stride));
    paint.lineTo(xAt(point), yAt(point));
  }
  paint.lineTo(xAt(segments), yAt(Math.floor((segments - 1) / stride) * stride));
  paint.lineTo(xAt(segments), yAt(segments));
  for (let point = segments + stride; point < last; point += stride) {
    paint.lineTo(xAt(point), yAt(point - stride));
    paint.lineTo(xAt(point), yAt(point));
  }
  paint.lineTo(xAt(last), yAt(segments + Math.floor((segments - 1) / stride) * stride));
  paint.lineTo(xAt(last), yAt(last));
  paint.strokeStyle = "#90b66b";
  paint.lineWidth = 2;
  paint.lineJoin = "round";
  paint.stroke();

  paint.beginPath();
  paint.arc(xAt(current), yAt(current), 4, 0, Math.PI * 2);
  paint.fillStyle = "#c6f783";
  paint.fill();
}
