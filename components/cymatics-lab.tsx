"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FrequencyControl, NumberField, Segmented, SweepChart } from "./controls";
import { MediumReadout } from "./medium-readout";
import { formatHz, formatLength, formatNumber } from "@/lib/format";
import { MediumView, SLOW_RATE, type Medium, type MediumInfo, type Setup } from "@/lib/medium-view";
import type { PlateMaterial } from "@/lib/physics";
import { frequencyAt, parseFrequency, parseSweep, type SweepConfig, type SweepFields } from "@/lib/sweep";
import { ToneEngine } from "@/lib/tone-engine";

type Mode = "fixed" | "sweep";
type Status = "ready" | "starting" | "playing";

interface SetupFields {
  material: PlateMaterial;
  side: string; // cm
  thickness: string; // mm
  diameter: string; // cm
  depth: string; // mm
}

const DEFAULT_SWEEP: SweepFields = { low: "80", high: "120", hold: "1", step: "1" };
const DEFAULT_SETUP: SetupFields = { material: "steel", side: "24", thickness: "1", diameter: "10", depth: "6" };

function toSetup(fields: SetupFields): Setup {
  const number = (text: string, scale: number, fallback: number) => {
    const value = Number(text);
    return text.trim() !== "" && Number.isFinite(value) && value > 0 ? value * scale : fallback;
  };
  return {
    material: fields.material,
    side: number(fields.side, 0.01, 0.24),
    thickness: number(fields.thickness, 0.001, 0.001),
    diameter: number(fields.diameter, 0.01, 0.1),
    depth: number(fields.depth, 0.001, 0.006),
  };
}

export function CymaticsLab() {
  const [medium, setMedium] = useState<Medium>("sand");
  const [mode, setMode] = useState<Mode>("fixed");
  const [status, setStatus] = useState<Status>("ready");
  const [error, setError] = useState("");

  // Fixed tone: the text being typed, plus the last valid frequency.
  const [frequencyText, setFrequencyText] = useState("268");
  const [frequency, setFrequency] = useState(268);

  // Sweep: the fields being typed, plus the last valid configuration.
  const [sweepFields, setSweepFields] = useState(DEFAULT_SWEEP);
  const [sweep, setSweep] = useState<SweepConfig | null>(() => {
    const parsed = parseSweep(DEFAULT_SWEEP);
    return "config" in parsed ? parsed.config : null;
  });
  const [sweepPoint, setSweepPoint] = useState(0);

  const [setupFields, setSetupFields] = useState(DEFAULT_SETUP);
  const [volume, setVolume] = useState(20);
  const [showVibration, setShowVibration] = useState(false);
  const [paused, setPaused] = useState(false);
  const [info, setInfo] = useState<MediumInfo | null>(null);

  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<MediumView | null>(null);
  const engine = useRef<ToneEngine | null>(null);

  const busy = status !== "ready";
  const current = mode === "sweep" && sweep ? frequencyAt(sweepPoint, sweep) : frequency;

  // --- Simulation ----------------------------------------------------------

  useEffect(() => {
    const instance = new MediumView(canvas.current!, setInfo);
    view.current = instance;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      instance.setPaused(true);
      setPaused(true);
    }
    return () => {
      instance.destroy();
      view.current = null;
    };
  }, []);

  useEffect(() => view.current?.setMedium(medium), [medium]);
  useEffect(() => view.current?.setFrequency(current), [current]);
  useEffect(() => view.current?.setSetup(toSetup(setupFields)), [setupFields]);
  useEffect(() => view.current?.setShowVibration(showVibration), [showVibration]);
  useEffect(() => view.current?.setPaused(paused), [paused]);

  // --- Audio ---------------------------------------------------------------

  useEffect(() => {
    engine.current = new ToneEngine();
    return () => {
      engine.current?.close();
      engine.current = null;
    };
  }, []);

  useEffect(() => engine.current?.setFrequency(frequency), [frequency]);
  useEffect(() => engine.current?.setVolume(volume), [volume]);

  const stop = useCallback(() => {
    engine.current?.stop();
    setStatus("ready");
    setSweepPoint(0);
  }, []);

  const start = useCallback(async (playMode: Mode, fixedFrequency: number) => {
    const tone = engine.current;
    if (!tone) return;
    setStatus("starting");
    setError("");
    try {
      const nyquist = await tone.prepare();
      if (playMode === "fixed") {
        const parsed = parseFrequency(String(fixedFrequency), nyquist);
        if ("error" in parsed) throw new UserError(parsed.error);
        await tone.startFixed(parsed.frequency, volume);
      } else {
        const parsed = parseSweep(sweepFields, nyquist);
        if ("error" in parsed) throw new UserError(parsed.error);
        setSweep(parsed.config);
        await tone.startSweep(parsed.config, volume, setSweepPoint, () => {
          stop();
          setError("Audio stopped unexpectedly. Press Play to retry.");
        });
      }
      setStatus("playing");
    } catch (failure) {
      tone.stop();
      setStatus("ready");
      setError(failure instanceof UserError ? failure.message : "Audio could not start. Try a browser with Web Audio support.");
    }
  }, [stop, sweepFields, volume]);

  // --- Inputs --------------------------------------------------------------

  const changeFrequencyText = (text: string) => {
    setFrequencyText(text);
    const parsed = parseFrequency(text, engine.current?.nyquist);
    if ("error" in parsed) return setError(parsed.error);
    setError("");
    setFrequency(parsed.frequency);
  };

  const changeFrequency = (value: number) => changeFrequencyText(String(value));

  const changeSweep = (key: keyof SweepFields, text: string) => {
    const fields = { ...sweepFields, [key]: text };
    setSweepFields(fields);
    const parsed = parseSweep(fields, engine.current?.nyquist);
    if ("error" in parsed) return setError(parsed.error);
    setError("");
    setSweep(parsed.config);
    setSweepPoint(0);
  };

  const changeSetup = <K extends keyof SetupFields>(key: K, value: SetupFields[K]) =>
    setSetupFields((fields) => ({ ...fields, [key]: value }));

  // Clicking a resonance plays it as a fixed tone, leaving a sweep if needed.
  const playResonance = (hz: number) => {
    changeFrequency(hz);
    if (mode === "fixed") return;
    const wasPlaying = status === "playing";
    if (wasPlaying) stop();
    setMode("fixed");
    if (wasPlaying) void start("fixed", hz);
  };

  const togglePlay = () => {
    if (status === "playing") stop();
    else if (status === "ready") void start(mode, frequency);
  };

  // --- View ----------------------------------------------------------------

  const what = mode === "sweep" ? "sweep" : "tone";
  const liquidInfo = info && info.medium !== "sand" ? info : null;
  const slowdown = liquidInfo ? liquidInfo.response / SLOW_RATE : 0;
  const slowFactor = slowdown >= 10 ? Math.round(slowdown / 5) * 5 : Math.round(slowdown);

  return (
    <main>
      <section className="viewer" aria-label="Medium simulation">
        <div className="stage-bar">
          <span className={`status${status === "playing" ? " playing" : ""}`} role="status">
            {status === "playing" ? "Playing" : status === "starting" ? "Starting" : "Ready"}
          </span>
          <span className="now-value"><span className="now-frequency">{formatNumber(current)}</span> Hz</span>
          <span className="spacer" />
          {liquidInfo && (
            <span
              className="stage-tag"
              title={`The surface really ripples at ${formatHz(liquidInfo.response)}; shown here at ${SLOW_RATE} cycles per second.`}
            >
              {liquidInfo.zoomed && `Centre ${formatLength(liquidInfo.view)} wide · `}Slow motion · {formatNumber(slowFactor)}× slower
            </span>
          )}
        </div>
        <div className="stage" data-medium={medium}>
          <canvas ref={canvas} className="medium-canvas" role="img" aria-label="Simulated medium" />
        </div>

        <MediumReadout info={info} frequency={current} onResonance={playResonance} />

        <div className="view-actions">
          {medium === "sand" && (
            <label className="check">
              <input type="checkbox" checked={showVibration} onChange={(event) => setShowVibration(event.target.checked)} />
              Show vibration
            </label>
          )}
          <span className="spacer" />
          {medium === "sand" && (
            <button type="button" className="ghost" onClick={() => view.current?.scatterSand()}>Scatter sand</button>
          )}
          <button type="button" className="ghost" onClick={() => setPaused((value) => !value)}>
            {paused ? "Resume motion" : "Pause motion"}
          </button>
        </div>
      </section>

      <form
        className="controls"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          togglePlay();
        }}
      >
        <Segmented
          name="medium"
          legend="Medium"
          value={medium}
          onChange={setMedium}
          options={[
            { value: "sand", label: "Sand" },
            { value: "water", label: "Water" },
            { value: "oil", label: "Oil" },
          ]}
        />
        <Segmented
          name="mode"
          legend="Playback"
          value={mode}
          disabled={busy}
          onChange={(next) => {
            setMode(next);
            setSweepPoint(0);
            setError("");
          }}
          options={[
            { value: "fixed", label: "Fixed tone" },
            { value: "sweep", label: "Sweep" },
          ]}
        />

        {mode === "fixed" ? (
          <FrequencyControl text={frequencyText} frequency={frequency} onText={changeFrequencyText} onFrequency={changeFrequency} />
        ) : (
          <fieldset className="group" disabled={busy}>
            <legend className="caption">Sweep</legend>
            <div className="fields two">
              <NumberField label="Low" unit="Hz" value={sweepFields.low} onChange={(text) => changeSweep("low", text)} />
              <NumberField label="High" unit="Hz" value={sweepFields.high} onChange={(text) => changeSweep("high", text)} />
              <NumberField label="Step size" unit="Hz" value={sweepFields.step} onChange={(text) => changeSweep("step", text)} />
              <NumberField label="Time per step" unit="s" value={sweepFields.hold} onChange={(text) => changeSweep("hold", text)} />
            </div>
            <SweepChart config={sweep} point={sweepPoint} />
          </fieldset>
        )}

        {error && <p className="error" role="alert">{error}</p>}

        <div className="transport">
          <button type="submit" className={`play${status === "playing" ? " playing" : ""}`} disabled={status === "starting"}>
            <span className="play-icon" aria-hidden="true" />
            {status === "playing" ? `Stop ${what}` : status === "starting" ? "Starting…" : `Play ${what}`}
          </button>
          <div className="volume">
            <label htmlFor="volume">Volume</label>
            <input id="volume" type="range" min={0} max={100} value={volume} onChange={(event) => setVolume(Number(event.target.value))} />
            <output htmlFor="volume">{volume}%</output>
          </div>
        </div>

        {medium === "sand" ? (
          <fieldset className="group setup">
            <legend className="caption">Plate</legend>
            <div className="fields three">
              <label>
                Material
                <select value={setupFields.material} onChange={(event) => changeSetup("material", event.target.value as PlateMaterial)}>
                  <option value="steel">Steel</option>
                  <option value="aluminum">Aluminum</option>
                  <option value="brass">Brass</option>
                </select>
              </label>
              <NumberField label="Side" unit="cm" min={5} max={100} value={setupFields.side} onChange={(text) => changeSetup("side", text)} />
              <NumberField label="Thickness" unit="mm" min={0.2} max={10} value={setupFields.thickness} onChange={(text) => changeSetup("thickness", text)} />
            </div>
            <p className="help">Square plate, free edges, driven at its centre.</p>
          </fieldset>
        ) : (
          <fieldset className="group setup">
            <legend className="caption">Dish</legend>
            <div className="fields two">
              <NumberField label="Diameter" unit="cm" min={2} max={60} value={setupFields.diameter} onChange={(text) => changeSetup("diameter", text)} />
              <NumberField label="Liquid depth" unit="mm" min={0.5} max={200} value={setupFields.depth} onChange={(text) => changeSetup("depth", text)} />
            </div>
            <p className="help">Round dish sitting on the speaker.</p>
          </fieldset>
        )}
      </form>
    </main>
  );
}

class UserError extends Error {}
