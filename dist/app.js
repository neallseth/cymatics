"use strict";

const byId = (id) => document.getElementById(id);
const form = byId("controls");
const mode = byId("mode");
const fixedMode = byId("fixed-mode");
const settings = byId("settings");
const fixedSettings = byId("fixed-settings");
const fixedFrequency = byId("fixed-frequency");
const low = byId("low");
const high = byId("high");
const hold = byId("hold");
const step = byId("step");
const volume = byId("volume");
const play = byId("play");
const error = byId("error");
const chart = byId("chart");
const paint = chart.getContext("2d");
const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 });

let configuration;
let currentPoint = 0;
let context;
let moduleReady;
let playback;
let starting = false;
let frame;

function frequencyAt(point, config) {
  if (config.segments === 0) return config.frequency;
  const upwardPoint = Math.min(point, 2 * config.segments - point);
  return upwardPoint === config.segments
    ? config.high
    : config.low + upwardPoint * config.step;
}

function drawChart() {
  const bounds = chart.getBoundingClientRect();
  const density = window.devicePixelRatio || 1;
  const width = bounds.width;
  const height = bounds.height;
  if (!width || !height) return;

  const pixelWidth = Math.round(width * density);
  const pixelHeight = Math.round(height * density);
  if (chart.width !== pixelWidth || chart.height !== pixelHeight) {
    chart.width = pixelWidth;
    chart.height = pixelHeight;
  }
  paint.setTransform(density, 0, 0, density, 0, 0);
  paint.clearRect(0, 0, width, height);
  if (!configuration) return;

  const inset = 6;
  const bottom = height - inset;
  const right = width - inset;
  paint.beginPath();
  paint.strokeStyle = "#334735";
  paint.lineWidth = 1;
  paint.setLineDash([3, 5]);
  for (let row = 0; row < 5; row++) {
    const y = inset + row * (bottom - inset) / 4;
    paint.moveTo(inset, y);
    paint.lineTo(right, y);
  }
  paint.stroke();
  paint.setLineDash([]);

  const { segments, low, high } = configuration;
  if (segments === 0) {
    paint.beginPath();
    paint.moveTo(inset, height / 2);
    paint.lineTo(right, height / 2);
    paint.strokeStyle = "#90b66b";
    paint.lineWidth = 2;
    paint.stroke();
    return;
  }
  const last = 2 * segments;
  const xAt = (point) => inset + point / last * (right - inset);
  const yAt = (point) => bottom - (frequencyAt(point, configuration) - low) / (high - low) * (bottom - inset);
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
  paint.arc(xAt(currentPoint), yAt(currentPoint), 4, 0, Math.PI * 2);
  paint.fillStyle = "#c6f783";
  paint.fill();
}

function showPoint(point) {
  currentPoint = point;
  byId("frequency").textContent = format.format(frequencyAt(point, configuration));
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(drawChart);
}

function readSettings() {
  if (fixedMode.checked) {
    fixedFrequency.setCustomValidity(context && fixedFrequency.valueAsNumber >= context.sampleRate / 2
      ? "Choose a frequency below " + format.format(context.sampleRate / 2) + " Hz for this audio device."
      : "");
    if (!fixedFrequency.validity.valid) return null;
    return { frequency: fixedFrequency.valueAsNumber, segments: 0 };
  }

  high.setCustomValidity(high.valueAsNumber <= low.valueAsNumber
    ? "Enter a high frequency greater than the low frequency."
    : "");
  if (![low, high, hold, step].every((input) => input.validity.valid)) return null;

  const config = {
    low: low.valueAsNumber,
    high: high.valueAsNumber,
    hold: hold.valueAsNumber,
    step: step.valueAsNumber,
  };
  const intervals = (config.high - config.low) / config.step;
  config.segments = Math.max(1, Math.ceil(intervals - Number.EPSILON * intervals * 4));
  return config;
}

function updatePreview() {
  const next = readSettings();
  if (playback && !next) return;
  configuration = next;
  byId("chart-labels").hidden = !next || next.segments === 0;
  if (!next) {
    byId("frequency").textContent = "—";
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(drawChart);
    return;
  }
  if (next.segments > 0) {
    byId("chart-low").textContent = byId("chart-return").textContent = format.format(next.low) + " Hz";
    byId("chart-high").textContent = format.format(next.high) + " Hz";
  }
  showPoint(0);
}

function registerSweep() {
  class SweepProcessor extends AudioWorkletProcessor {
    constructor({ processorOptions }) {
      super();
      this.config = processorOptions;
      this.point = 0;
      this.phase = 0;
      this.framesPerStep = this.config.segments === 0 ? 0 : Math.max(1, Math.round(this.config.hold * sampleRate));
      this.remaining = this.framesPerStep;
      this.setFrequency();
      if (this.config.segments === 0) {
        this.port.onmessage = ({ data }) => {
          this.config.frequency = data;
          this.setFrequency();
        };
      }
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
        if (this.framesPerStep && --this.remaining === 0) {
          this.point = (this.point + 1) % (2 * this.config.segments);
          this.remaining = this.framesPerStep;
          this.setFrequency();
        }
      }
      return true;
    }
  }

  registerProcessor("frequency-sweep", SweepProcessor);
}

function setRunning(running) {
  const status = byId("status");
  const locked = running || starting;
  const fixed = fixedMode.checked;
  const tone = fixed ? "tone" : "sweep";
  mode.disabled = locked;
  settings.hidden = fixed;
  fixedSettings.hidden = !fixed;
  settings.disabled = locked || fixed;
  fixedSettings.disabled = starting || !fixed;
  play.classList.toggle("playing", running);
  status.classList.toggle("playing", running);
  status.textContent = running ? "Playing" : starting ? "Starting" : "Ready";
  byId("play-label").textContent = running ? "Stop " + tone : starting ? "Starting…" : "Play " + tone;
}

function gainLevel() {
  return 0.5 * (Number(volume.value) / 100) ** 2;
}

function stop() {
  const { node, gain } = playback;
  playback = null;
  node.port.close();
  const now = context.currentTime;
  gain.gain.cancelAndHoldAtTime(now);
  gain.gain.linearRampToValueAtTime(0, now + 0.02);
  setTimeout(() => {
    node.disconnect();
    gain.disconnect();
  }, 40);
  updatePreview();
  setRunning(false);
}

async function start() {
  updatePreview();
  if (!form.reportValidity() || !configuration) return;

  starting = true;
  error.hidden = true;
  setRunning(false);
  try {
    context ??= new AudioContext();
    await context.resume();
    if (frequencyAt(configuration.segments, configuration) >= context.sampleRate / 2) {
      throw new Error("Choose a frequency below " + format.format(context.sampleRate / 2) + " Hz for this audio device.");
    }
    if (!moduleReady) {
      const source = frequencyAt.toString() + "\n(" + registerSweep.toString() + ")();";
      const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
      try {
        await context.audioWorklet.addModule(url);
        moduleReady = true;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    const node = new AudioWorkletNode(context, "frequency-sweep", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: configuration,
    });
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, context.currentTime);
    gain.gain.linearRampToValueAtTime(gainLevel(), context.currentTime + 0.02);
    playback = { node, gain };
    node.port.onmessage = ({ data }) => {
      if (playback?.node === node) showPoint(data);
    };
    node.onprocessorerror = () => {
      if (playback?.node !== node) return;
      stop();
      error.textContent = "Audio stopped unexpectedly. Press Play to retry.";
      error.hidden = false;
    };
    node.connect(gain).connect(context.destination);
  } catch (failure) {
    if (playback) stop();
    error.textContent = failure.message.startsWith("Choose a frequency")
      ? failure.message
      : "Audio could not start. Try opening this page in a browser with Web Audio support.";
    error.hidden = false;
  } finally {
    starting = false;
    setRunning(Boolean(playback));
    if (playback && fixedMode.checked && document.activeElement === play) fixedFrequency.focus();
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (playback) stop();
  else if (!starting) void start();
});

form.addEventListener("input", (event) => {
  if (event.target === volume) return;
  if (mode.contains(event.target)) setRunning(false);
  error.hidden = true;
  updatePreview();
  if (event.target === fixedFrequency && playback && fixedFrequency.validity.valid) {
    playback.node.port.postMessage(configuration.frequency);
  }
});

function adjustFrequency(direction) {
  const entered = fixedFrequency.valueAsNumber;
  const frequency = Number.isFinite(entered) ? entered : configuration?.frequency ?? Number(fixedFrequency.defaultValue);
  fixedFrequency.valueAsNumber = Math.max(Number(fixedFrequency.min), Math.min(Number(fixedFrequency.max), frequency + direction));
  fixedFrequency.dispatchEvent(new Event("input", { bubbles: true }));
}

fixedFrequency.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && playback) {
    event.preventDefault();
    fixedFrequency.reportValidity();
  }
  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    event.preventDefault();
    adjustFrequency(event.key === "ArrowUp" ? 1 : -1);
  }
});

byId("frequency-down").addEventListener("click", () => adjustFrequency(-1));
byId("frequency-up").addEventListener("click", () => adjustFrequency(1));

volume.addEventListener("input", () => {
  byId("volume-value").value = volume.value + "%";
  if (playback) {
    const level = playback.gain.gain;
    level.cancelAndHoldAtTime(context.currentTime);
    level.setTargetAtTime(gainLevel(), context.currentTime, 0.015);
  }
});

new ResizeObserver(drawChart).observe(chart);
setRunning(false);
updatePreview();
