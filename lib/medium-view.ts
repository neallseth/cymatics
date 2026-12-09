// Canvas renderer for the selected medium at a given drive frequency.
//   sand  – Chladni figure on a free square plate driven at its centre
//   water – Faraday waves in a round dish shaken vertically (squares)
//   oil   – the same in a viscous oil (stripes)

import {
  evaluatePlateField,
  liquidPattern,
  liquids,
  plateBasisGrid,
  plateHertzPerRoot,
  plateResponse,
  radialTable,
  solvePlate,
  type Liquid,
  type LiquidKind,
  type Plate,
  type PlateMaterial,
} from "./physics";

export type Medium = "sand" | LiquidKind;

export interface Setup {
  material: PlateMaterial;
  side: number; // m
  thickness: number; // m
  diameter: number; // m
  depth: number; // m
}

export interface SandInfo {
  medium: "sand";
  resonances: number[];
  nearest: number;
  peakAcceleration: number;
  moving: number;
  beyondModel: boolean;
}

export interface LiquidInfo {
  medium: LiquidKind;
  liquid: Liquid;
  wavelength: number;
  response: number;
  strongest: number;
  zoomed: boolean;
  view: number;
}

export type MediumInfo = SandInfo | LiquidInfo;

interface Surface {
  height: Float32Array;
  gx: Float32Array;
  gy: Float32Array;
  inside: Uint8Array;
  view: number;
  radius: number;
}

// Shared across views: the plate eigen-solve takes ~100 ms.
let plateCache: Plate | null = null;

export const SLOW_RATE = 0.6; // displayed ripple cycles per second

export class MediumView {
  private readonly paint: CanvasRenderingContext2D;
  private readonly texture = document.createElement("canvas");
  private readonly texturePaint: CanvasRenderingContext2D;
  private readonly resizeObserver: ResizeObserver;

  private medium: Medium = "sand";
  private frequency = 100;
  private setup: Setup = { material: "steel", side: 0.24, thickness: 0.001, diameter: 0.1, depth: 0.006 };
  private showVibration = false;
  private paused = false;
  private frame: number | null = null;
  private lastTime: number | null = null;
  private dirty = true;

  // Sand
  private readonly plateSize = 180;
  private plateBasis: Float64Array | null = null;
  private readonly grainCount = 9000;
  private readonly grainX = new Float32Array(this.grainCount);
  private readonly grainY = new Float32Array(this.grainCount);
  private readonly grainShade = new Float32Array(this.grainCount);
  private readonly driveAcceleration = 0.25; // force / plate mass, in g
  private readonly maxAcceleration = 16; // g
  private readonly damping = 0.012;
  private amplitude = new Float32Array(0);
  private gamma = new Float32Array(0);
  private driftX = new Float32Array(0);
  private driftY = new Float32Array(0);
  private peakAmplitude = 1;
  private textureDirty = true;

  // Liquids
  private readonly waterSize = 320;
  private phase = 0;
  private blend = 1;
  private surface: Surface | null = null;
  private previousSurface: Surface | null = null;
  private image: ImageData | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onInfo: (info: MediumInfo) => void,
  ) {
    this.paint = canvas.getContext("2d")!;
    this.texturePaint = this.texture.getContext("2d")!;
    this.scatterSand();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
  }

  destroy() {
    this.resizeObserver.disconnect();
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  setMedium(medium: Medium) {
    if (medium === this.medium) return;
    this.previousSurface = null;
    this.surface = null;
    this.medium = medium;
    this.update();
  }

  setFrequency(frequency: number) {
    if (frequency === this.frequency) return;
    this.frequency = frequency;
    this.update();
  }

  setSetup(setup: Setup) {
    this.setup = setup;
    this.update();
  }

  setShowVibration(show: boolean) {
    this.showVibration = show;
    this.textureDirty = true;
    this.requestDraw();
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    this.lastTime = null;
    this.requestDraw();
  }

  scatterSand() {
    for (let i = 0; i < this.grainCount; i++) {
      this.grainX[i] = Math.random() * 1.96 - 0.98;
      this.grainY[i] = Math.random() * 1.96 - 0.98;
      this.grainShade[i] = Math.random();
    }
    this.requestDraw();
  }

  private update() {
    this.dirty = true;
    this.requestDraw();
  }

  private resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const density = Math.min(2, window.devicePixelRatio || 1);
    const size = Math.max(1, Math.round(bounds.width * density));
    if (this.canvas.width !== size) this.canvas.width = this.canvas.height = size;
    this.requestDraw();
  }

  private requestDraw() {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame((time) => this.draw(time));
  }

  private draw(time: number) {
    this.frame = null;
    const seconds = this.lastTime === null ? 1 / 60 : Math.min(0.05, (time - this.lastTime) / 1000);
    this.lastTime = time;
    if (this.dirty) {
      this.dirty = false;
      this.onInfo(this.medium === "sand" ? this.rebuildPlate() : this.rebuildLiquid(this.medium));
    }
    if (this.medium === "sand") this.drawSand(seconds);
    else this.drawLiquid(seconds);
    if (!this.paused) this.requestDraw();
    else this.lastTime = null;
  }

  // ---------------------------------------------------------------------------
  // Sand on a plate

  private rebuildPlate(): SandInfo {
    plateCache ??= solvePlate(0.3);
    const plate = plateCache;
    const n = this.plateSize;
    this.plateBasis ??= plateBasisGrid(n);
    const { material, side, thickness } = this.setup;
    const hzPerRoot = plateHertzPerRoot(material, side, thickness);
    const root = this.frequency / hzPerRoot;
    const response = plateResponse(plate, root, this.damping);
    const real = evaluatePlateField(response.real, this.plateBasis, n);
    const imag = evaluatePlateField(response.imag, this.plateBasis, n);

    // The driver pushes on the centre with a steady force. Measure the
    // plate's acceleration against what the same force would give a rigid
    // block of the same mass (Ω²·|G| / 0.25 in these units): far from a
    // resonance that ratio is about 1, at a resonance it is tens of times.
    const amplitude = new Float32Array(n * n);
    const toRatio = root * root / 0.25;
    let peak = 1e-12;
    for (let i = 0; i < n * n; i++) {
      amplitude[i] = Math.hypot(real[i], imag[i]) * toRatio;
      peak = Math.max(peak, amplitude[i]);
    }
    // Near a resonance you'd turn the volume down until the sand behaves;
    // model that as a driver that never lets the plate exceed ~16 g.
    const drive = Math.min(this.driveAcceleration, this.maxAcceleration / peak);
    const gamma = amplitude.map((a) => a * drive);

    // Grains bouncing on a tilted, flexing surface also creep downhill in
    // vibration amplitude, toward the nodal lines.
    const driftX = new Float32Array(n * n);
    const driftY = new Float32Array(n * n);
    const cell = 2 / n;
    for (let y = 1; y < n - 1; y++) {
      for (let x = 1; x < n - 1; x++) {
        const i = y * n + x;
        driftX[i] = -(amplitude[i + 1] - amplitude[i - 1]) / (2 * cell * peak);
        driftY[i] = -(amplitude[i + n] - amplitude[i - n]) / (2 * cell * peak);
      }
    }
    this.amplitude = amplitude;
    this.peakAmplitude = peak;
    this.gamma = gamma;
    this.driftX = driftX;
    this.driftY = driftY;
    this.textureDirty = true;

    const resonances = plate.reliable
      .filter((mode) => mode.root > 0 && Math.abs(mode.atCentre) > 0.05)
      .map((mode) => mode.root * hzPerRoot);
    let nearest = resonances[0];
    for (const hz of resonances) if (Math.abs(hz - this.frequency) < Math.abs(nearest - this.frequency)) nearest = hz;
    let moving = 0;
    for (const value of gamma) if (value > 1) moving++;

    return {
      medium: "sand",
      resonances,
      nearest,
      peakAcceleration: peak * drive,
      moving: moving / gamma.length,
      beyondModel: this.frequency > resonances[resonances.length - 1],
    };
  }

  private paintPlateTexture() {
    const n = this.plateSize;
    this.texture.width = this.texture.height = n;
    const image = this.texturePaint.createImageData(n, n);
    const data = image.data;
    const peak = this.peakAmplitude;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        // Brushed metal: faint horizontal streaks plus a soft sheen.
        const streak = Math.sin(y * 1.7 + Math.sin(y * 0.37) * 3) * 0.5 + Math.sin(y * 4.1) * 0.25;
        const u = x / n - 0.35;
        const v = y / n - 0.3;
        const sheen = Math.exp(-(u * u + v * v) * 3.2);
        let r = 52 + 20 * sheen + 3 * streak;
        let gr = 56 + 21 * sheen + 3 * streak;
        let b = 60 + 22 * sheen + 3 * streak;
        if (this.showVibration) {
          const a = Math.sqrt(this.amplitude[i] / peak);
          r = r * (1 - 0.65 * a) + 40 * a;
          gr = gr * (1 - 0.65 * a) + 120 * a;
          b = b * (1 - 0.65 * a) + 190 * a;
        }
        data[4 * i] = r;
        data[4 * i + 1] = gr;
        data[4 * i + 2] = b;
        data[4 * i + 3] = 255;
      }
    }
    this.texturePaint.putImageData(image, 0, 0);
    this.textureDirty = false;
  }

  private moveSand(seconds: number) {
    const n = this.plateSize;
    const gamma = this.gamma;
    const reach = Math.sqrt(seconds);
    for (let i = 0; i < this.grainCount; i++) {
      const cx = Math.min(n - 1, Math.max(0, Math.floor((this.grainX[i] + 1) / 2 * n)));
      const cy = Math.min(n - 1, Math.max(0, Math.floor((this.grainY[i] + 1) / 2 * n)));
      const cellIndex = cy * n + cx;
      const excess = gamma[cellIndex] - 1;
      if (!(excess > 0)) continue; // the plate never lifts this grain off
      // A grain is tossed up whenever the plate accelerates faster than g,
      // landing somewhere random nearby. Harder shaking means longer hops,
      // so grains wander out of lively regions and get stuck in quiet ones.
      const hop = 0.16 * Math.sqrt(Math.min(excess, 12)) * reach;
      let x = this.grainX[i] + hop * gaussian() + 0.3 * this.driftX[cellIndex] * seconds;
      let y = this.grainY[i] + hop * gaussian() + 0.3 * this.driftY[cellIndex] * seconds;
      if (x < -0.995) x = -1.99 - x;
      if (x > 0.995) x = 1.99 - x;
      if (y < -0.995) y = -1.99 - y;
      if (y > 0.995) y = 1.99 - y;
      this.grainX[i] = x;
      this.grainY[i] = y;
    }
  }

  private drawSand(seconds: number) {
    if (!this.paused) this.moveSand(seconds);
    if (this.textureDirty) this.paintPlateTexture();
    const { width } = this.canvas;
    const paint = this.paint;
    const margin = Math.round(width * 0.06);
    const plate = width - 2 * margin;
    paint.clearRect(0, 0, width, width);
    paint.save();
    paint.shadowColor = "#000a";
    paint.shadowBlur = width * 0.03;
    paint.shadowOffsetY = width * 0.012;
    paint.fillStyle = "#3a3e42";
    paint.fillRect(margin, margin, plate, plate);
    paint.restore();
    paint.imageSmoothingEnabled = true;
    paint.drawImage(this.texture, margin, margin, plate, plate);
    paint.strokeStyle = "#8a9196";
    paint.lineWidth = Math.max(1, width / 400);
    paint.strokeRect(margin + 0.5, margin + 0.5, plate - 1, plate - 1);

    const dot = Math.max(1, width / 380);
    const half = plate / 2;
    const cx = margin + half;
    for (const [color, light] of [["#e9d3a4", true], ["#c4a874", false]] as const) {
      paint.fillStyle = color;
      for (let i = 0; i < this.grainCount; i++) {
        if ((this.grainShade[i] <= 0.7) !== light) continue;
        paint.fillRect(cx + this.grainX[i] * half - dot / 2, cx + this.grainY[i] * half - dot / 2, dot, dot);
      }
    }

    // Driver bolt at the centre.
    paint.beginPath();
    paint.arc(cx, cx, plate * 0.018, 0, 2 * Math.PI);
    paint.fillStyle = "#9aa1a6";
    paint.fill();
    paint.strokeStyle = "#2a2d30";
    paint.stroke();

    this.drawScale(this.setup.side, plate, margin);
  }

  // ---------------------------------------------------------------------------
  // Liquids in a dish

  private rebuildLiquid(kind: LiquidKind): LiquidInfo {
    const liquid = liquids[kind];
    const { diameter, depth } = this.setup;
    const pattern = liquidPattern(liquid, this.frequency, diameter, depth);
    const radius = diameter / 2;
    // Keep at least ~9 pixels per wavelength by zooming into the centre.
    const view = Math.min(diameter * 1.08, 36 * pattern.wavelength);
    const n = this.waterSize;
    const samples = 1200;
    const tables = pattern.terms.map((term) => radialTable(term, samples));
    const stepM = 2 * liquid.directions;
    const maxIndex = pattern.terms.reduce((max, term) => Math.max(max, term.m / stepM), 0);
    const height = new Float32Array(n * n);
    const inside = new Uint8Array(n * n);
    const chebyshev = new Float64Array(maxIndex + 2);
    for (let py = 0; py < n; py++) {
      for (let px = 0; px < n; px++) {
        const x = ((px + 0.5) / n - 0.5) * view;
        const y = ((py + 0.5) / n - 0.5) * view;
        const r = Math.hypot(x, y);
        const i = py * n + px;
        if (r > radius) continue;
        inside[i] = 1;
        const base = Math.cos(stepM * Math.atan2(y, x));
        chebyshev[0] = 1;
        chebyshev[1] = base;
        for (let k = 2; k <= maxIndex; k++) chebyshev[k] = 2 * base * chebyshev[k - 1] - chebyshev[k - 2];
        const position = r / radius * (samples - 1);
        const s0 = Math.min(samples - 2, Math.floor(position));
        const t = position - s0;
        let sum = 0;
        for (let index = 0; index < pattern.terms.length; index++) {
          const term = pattern.terms[index];
          const table = tables[index];
          const radial = table[s0] + (table[s0 + 1] - table[s0]) * t;
          sum += term.coefficient * radial * chebyshev[term.m / stepM];
        }
        height[i] = sum;
      }
    }

    // Slopes, normalised so the steepest point tilts by a fixed visual angle.
    const gx = new Float32Array(n * n);
    const gy = new Float32Array(n * n);
    let steepest = 1e-9;
    for (let y = 1; y < n - 1; y++) {
      for (let x = 1; x < n - 1; x++) {
        const i = y * n + x;
        if (!inside[i]) continue;
        const left = inside[i - 1] ? height[i - 1] : height[i];
        const right = inside[i + 1] ? height[i + 1] : height[i];
        const up = inside[i - n] ? height[i - n] : height[i];
        const down = inside[i + n] ? height[i + n] : height[i];
        gx[i] = (right - left) / 2;
        gy[i] = (down - up) / 2;
        steepest = Math.max(steepest, Math.hypot(gx[i], gy[i]));
      }
    }
    // Weak resonance → visibly smaller ripples.
    const strength = Math.min(1, 0.2 + 1.5 * pattern.strongest);
    const slope = 0.55 * strength / steepest;
    let tallest = 1e-9;
    for (let i = 0; i < n * n; i++) {
      gx[i] *= slope;
      gy[i] *= slope;
      tallest = Math.max(tallest, Math.abs(height[i]));
    }
    for (let i = 0; i < n * n; i++) height[i] *= strength / tallest;

    this.previousSurface = this.surface;
    this.blend = this.previousSurface ? 0 : 1;
    this.surface = { height, gx, gy, inside, view, radius };
    this.texture.width = this.texture.height = n;
    this.image = this.texturePaint.createImageData(n, n);
    return {
      medium: kind,
      liquid,
      wavelength: pattern.wavelength,
      response: pattern.response,
      strongest: pattern.strongest,
      zoomed: view < diameter,
      view,
    };
  }

  private paintLiquid(surface: Surface, image: ImageData) {
    const n = this.waterSize;
    const { height, gx, gy, inside } = surface;
    const previous = this.previousSurface;
    const mix = this.blend * this.blend * (3 - 2 * this.blend);
    // Spend less of each slow-motion cycle near the flat moment.
    const cosine = Math.cos(this.phase);
    const wave = Math.sign(cosine) * Math.sqrt(Math.abs(cosine));
    const data = image.data;
    const oil = this.medium === "oil";
    const tint = oil ? [30, 22, 6] : [4, 15, 22];
    const glow = oil ? [110, 80, 24] : [26, 84, 104];
    const ring = oil ? [255, 214, 130] : [200, 240, 250];
    // Key light from the upper left.
    const lx = -0.45;
    const ly = -0.55;
    const lz = 0.7;
    const hz = lz + 1;
    const hl = Math.hypot(lx, ly, hz);
    for (let i = 0; i < n * n; i++) {
      const p = 4 * i;
      if (!inside[i]) {
        data[p + 3] = 0;
        continue;
      }
      let sx = gx[i];
      let sy = gy[i];
      let h = height[i];
      if (previous && mix < 1) {
        sx = sx * mix + previous.gx[i] * (1 - mix);
        sy = sy * mix + previous.gy[i] * (1 - mix);
        h = h * mix + previous.height[i] * (1 - mix);
      }
      sx *= wave;
      sy *= wave;
      h *= wave;
      const length = Math.hypot(sx, sy, 1);
      const nx = -sx / length;
      const ny = -sy / length;
      const nz = 1 / length;
      const diffuse = Math.max(0, nx * lx + ny * ly + nz * lz);
      const spec = Math.max(0, (nx * lx + ny * ly + nz * hz) / hl) ** 80;
      // A ring light around the camera reflects wherever the surface tilts
      // by a particular angle, outlining every crest and trough.
      const tilt = Math.hypot(sx, sy);
      const halo = Math.exp(-(((tilt - 0.22) / 0.05) ** 2));
      const shade = diffuse * diffuse * (0.5 + 0.5 * h);
      data[p] = tint[0] + glow[0] * shade + ring[0] * 0.8 * halo + 255 * spec;
      data[p + 1] = tint[1] + glow[1] * shade + ring[1] * 0.8 * halo + 255 * spec;
      data[p + 2] = tint[2] + glow[2] * shade + ring[2] * 0.8 * halo + 255 * spec;
      data[p + 3] = 255;
    }
    this.texturePaint.putImageData(image, 0, 0);
  }

  private drawLiquid(seconds: number) {
    const surface = this.surface;
    if (!surface || !this.image) return;
    if (!this.paused) {
      this.phase = (this.phase + 2 * Math.PI * SLOW_RATE * seconds) % (2 * Math.PI);
      if (this.blend < 1) this.blend = Math.min(1, this.blend + seconds / 0.45);
    } else if (this.blend < 1) {
      this.blend = 1;
    }
    this.paintLiquid(surface, this.image);
    const { width } = this.canvas;
    const paint = this.paint;
    const { view, radius } = surface;
    const margin = Math.round(width * 0.04);
    const area = width - 2 * margin;
    const cx = width / 2;
    paint.clearRect(0, 0, width, width);

    // Dish rim.
    const rimRadius = radius * area / view;
    const rimWidth = Math.max(4, width * 0.03);
    paint.save();
    paint.beginPath();
    paint.arc(cx, cx, rimRadius + rimWidth, 0, 2 * Math.PI);
    const rim = paint.createLinearGradient(0, 0, width, width);
    rim.addColorStop(0, "#5c666a");
    rim.addColorStop(0.5, "#2a3033");
    rim.addColorStop(1, "#1a1e20");
    paint.fillStyle = rim;
    paint.shadowColor = "#000b";
    paint.shadowBlur = width * 0.03;
    paint.fill();
    paint.restore();

    paint.save();
    paint.beginPath();
    paint.arc(cx, cx, rimRadius, 0, 2 * Math.PI);
    paint.clip();
    paint.imageSmoothingEnabled = true;
    paint.drawImage(this.texture, margin, margin, area, area);
    // Wall shadow inside the rim.
    const wall = paint.createRadialGradient(cx, cx, rimRadius * 0.9, cx, cx, rimRadius);
    wall.addColorStop(0, "#0000");
    wall.addColorStop(1, "#0008");
    paint.fillStyle = wall;
    paint.fillRect(0, 0, width, width);
    paint.restore();

    this.drawScale(view, area, margin);
  }

  // ---------------------------------------------------------------------------

  private drawScale(span: number, pixels: number, margin: number) {
    const paint = this.paint;
    const { width } = this.canvas;
    const target = span * 0.22;
    const choices = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1];
    const length = choices.reduce((best, c) => Math.abs(Math.log(c / target)) < Math.abs(Math.log(best / target)) ? c : best);
    const bar = length / span * pixels;
    const x = margin + pixels * 0.04;
    const y = width - margin * 0.45 - pixels * 0.02;
    const label = length >= 0.01 ? `${Math.round(length * 100)} cm` : `${Math.round(length * 1000)} mm`;
    paint.save();
    paint.font = `${Math.round(width * 0.028)}px ui-monospace, monospace`;
    const textWidth = paint.measureText(label).width;
    paint.fillStyle = "#0b0f0cc0";
    paint.fillRect(x - width * 0.012, y - width * 0.05, Math.max(bar, textWidth) + width * 0.024, width * 0.065);
    paint.fillStyle = "#e8efe6";
    paint.fillRect(x, y - 2, bar, Math.max(2, width / 300));
    paint.fillText(label, x, y - width * 0.014);
    paint.restore();
  }
}

function gaussian() {
  let u = 0;
  while (u === 0) u = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
}
