"use client";

import { formatHz, formatLength, formatNumber } from "@/lib/format";
import type { MediumInfo, SandInfo } from "@/lib/medium-view";

export function MediumReadout({ info, frequency, onResonance }: {
  info: MediumInfo | null;
  frequency: number;
  onResonance: (hz: number) => void;
}) {
  if (!info) return null;

  if (info.medium === "sand") {
    const offBy = frequency - info.nearest;
    const near = Math.abs(offBy) / info.nearest < 0.015;
    return (
      <>
        <Facts items={[
          ["Nearest resonance", formatHz(info.nearest)],
          ["Off by", `${offBy >= 0 ? "+" : "−"}${formatHz(Math.abs(offBy))}`],
          ["Peak plate shaking", `${formatNumber(Math.round(info.peakAcceleration * 10) / 10)} g`],
        ]} />
        <p className="note"><SandNote info={info} near={near} /></p>
        <div className="resonance-row">
          <span className="caption">Resonances</span>
          <div className="chips">
            {nearbyResonances(info.resonances, frequency).map((hz) => (
              <button
                key={hz}
                type="button"
                className={Math.abs(hz - frequency) / hz < 0.01 ? "near" : undefined}
                onClick={() => onResonance(Math.round(hz))}
              >
                {Math.round(hz)} Hz
              </button>
            ))}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <Facts items={[
        ["Surface ripples at", formatHz(info.response)],
        ["Wavelength", formatLength(info.wavelength)],
        ["Pattern", info.liquid.directions === 2 ? "Squares" : "Stripes"],
      ]} />
      <p className="note">
        {info.strongest < 0.35 && (
          <><strong>Weak response:</strong> no ripple mode of this dish lines up well with this frequency, so the surface barely moves. Nudge the frequency a few Hz. </>
        )}
        Shaking the dish at {formatHz(frequency)} makes the {info.liquid.name.toLowerCase()} ripple at half that rate (Faraday waves).
        Gravity and surface tension set the ripple size; the dish wall decides which patterns fit.
      </p>
    </>
  );
}

function SandNote({ info, near }: { info: SandInfo; near: boolean }) {
  if (info.beyondModel) {
    return <><strong>Above the range this plate model covers.</strong> Try a lower frequency or a thicker plate.</>;
  }
  if (info.moving < 0.08) {
    return <><strong>Off resonance:</strong> the plate barely moves here, so most of the sand stays put. Pick a resonance below or nudge the frequency.</>;
  }
  if (!near && info.peakAcceleration < 8) {
    return <><strong>Between resonances:</strong> the plate only shakes gently here, so the pattern is faint and mixed. Pick a resonance below for a crisp figure.</>;
  }
  return <>{near && "On resonance. "}Sand bounces wherever the plate shakes harder than gravity and comes to rest along the nodal lines that hardly move.</>;
}

function Facts({ items }: { items: [string, string][] }) {
  return (
    <dl className="facts">
      {items.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// Seven resonances centred on the current frequency.
function nearbyResonances(resonances: number[], frequency: number): number[] {
  const index = resonances.findIndex((hz) => hz >= frequency);
  const centre = index === -1 ? resonances.length - 1 : index;
  const start = Math.max(0, Math.min(resonances.length - 7, centre - 3));
  return resonances.slice(start, start + 7);
}
