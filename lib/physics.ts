// Physical models behind the visualizations. Plain math in SI units, with no
// browser dependencies.

export const g = 9.81;

// ---------------------------------------------------------------------------
// Legendre polynomials, quadrature and a small symmetric eigen-solver

export function legendre(x: number, n: number): Float64Array {
  const p = new Float64Array(n + 1);
  p[0] = 1;
  if (n > 0) p[1] = x;
  for (let k = 2; k <= n; k++) p[k] = ((2 * k - 1) * x * p[k - 1] - (k - 1) * p[k - 2]) / k;
  return p;
}

export function gaussLegendre(n: number): { nodes: number[]; weights: number[] } {
  const nodes: number[] = [];
  const weights: number[] = [];
  for (let i = 0; i < n; i++) {
    let z = Math.cos(Math.PI * (i + 0.75) / (n + 0.5));
    for (let step = 0; step < 100; step++) {
      const p = legendre(z, n);
      const slope = n * (z * p[n] - p[n - 1]) / (z * z - 1);
      const dz = p[n] / slope;
      z -= dz;
      if (Math.abs(dz) < 1e-15) break;
    }
    const p = legendre(z, n);
    const slope = n * (z * p[n] - p[n - 1]) / (z * z - 1);
    nodes.push(z);
    weights.push(2 / ((1 - z * z) * slope * slope));
  }
  return { nodes, weights };
}

// Cyclic Jacobi eigen-solver for a dense symmetric matrix (row-major).
export function symmetricEigen(matrix: Float64Array, n: number): { values: number[]; vectors: Float64Array[] } {
  const a = Float64Array.from(matrix);
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    let scale = 0;
    for (let i = 0; i < n; i++) {
      scale += a[i * n + i] ** 2;
      for (let j = i + 1; j < n; j++) off += a[i * n + j] ** 2;
    }
    if (off <= 1e-22 * scale) break;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q];
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (a[q * n + q] - a[p * n + p]) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p];
          const akq = a[k * n + q];
          a[k * n + p] = c * akp - s * akq;
          a[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k];
          const aqk = a[q * n + k];
          a[p * n + k] = c * apk - s * aqk;
          a[q * n + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k * n + p];
          const vkq = v[k * n + q];
          v[k * n + p] = c * vkp - s * vkq;
          v[k * n + q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const order = Array.from({ length: n }, (_, i) => i).sort((i, j) => a[i * n + i] - a[j * n + j]);
  return {
    values: order.map((i) => a[i * n + i]),
    vectors: order.map((i) => Float64Array.from({ length: n }, (_, k) => v[k * n + i])),
  };
}

// ---------------------------------------------------------------------------
// Chladni plate: a free square Kirchhoff plate driven at its centre.
//
// Mode shapes come from a Rayleigh–Ritz solve on products of even Legendre
// polynomials (the centre drive only couples to modes that are even in x and
// y and symmetric under x ↔ y). Coordinates run over [-1, 1]², so physical
// angular frequency is ω = √λ · √(D / ρh) / a² with a the half-width.

export const PLATE_TERMS = 15; // P0, P2, … P28 in each direction

export interface PlateMode {
  lambda: number;
  root: number;
  coefficients: Float64Array; // B×B, on φi(x)φj(y)
  atCentre: number;
}

export interface Plate {
  terms: number;
  modes: PlateMode[];
  reliable: PlateMode[];
}

const basisNorm = (i: number) => Math.sqrt((4 * i + 1) / 2);

export function solvePlate(poisson = 0.3): Plate {
  const B = PLATE_TERMS;
  const { nodes, weights } = gaussLegendre(48);
  const value: number[][] = [];
  const first: number[][] = [];
  const second: number[][] = [];
  for (const x of nodes) {
    const p = legendre(x, 2 * B);
    const v: number[] = [];
    const d1: number[] = [];
    const d2: number[] = [];
    for (let i = 0; i < B; i++) {
      const n = 2 * i;
      const norm = basisNorm(i);
      const pn = p[n];
      const dp = n === 0 ? 0 : n * (x * pn - p[n - 1]) / (x * x - 1);
      const ddp = (2 * x * dp - n * (n + 1) * pn) / (1 - x * x);
      v.push(norm * pn);
      d1.push(norm * dp);
      d2.push(norm * ddp);
    }
    value.push(v);
    first.push(d1);
    second.push(d2);
  }
  const integral = (f: number[][], h: number[][]) => {
    const out = new Float64Array(B * B);
    for (let i = 0; i < B; i++) {
      for (let k = 0; k < B; k++) {
        let sum = 0;
        for (let q = 0; q < nodes.length; q++) sum += weights[q] * f[q][i] * h[q][k];
        out[i * B + k] = sum;
      }
    }
    return out;
  };
  const A = integral(value, value); // identity, since the basis is orthonormal
  const Bm = integral(second, second);
  const C = integral(value, second); // C[i,k] = ∫ φi φk''
  const E = integral(first, first);

  // Bilinear strain energy between φi(x)φj(y) and φk(x)φl(y).
  const energy = (i: number, j: number, k: number, l: number) =>
    Bm[i * B + k] * A[j * B + l] + A[i * B + k] * Bm[j * B + l] +
    poisson * (C[k * B + i] * C[j * B + l] + C[i * B + k] * C[l * B + j]) +
    2 * (1 - poisson) * E[i * B + k] * E[j * B + l];

  // x ↔ y symmetric basis: (φiφj + φjφi) / norm for i ≤ j.
  const pairs: [number, number][] = [];
  for (let i = 0; i < B; i++) for (let j = i; j < B; j++) pairs.push([i, j]);
  const N = pairs.length;
  const terms = pairs.map(([i, j]): [number, number, number][] =>
    i === j ? [[i, j, 1]] : [[i, j, Math.SQRT1_2], [j, i, Math.SQRT1_2]]);
  const K = new Float64Array(N * N);
  for (let p = 0; p < N; p++) {
    for (let q = p; q < N; q++) {
      let sum = 0;
      for (const [i, j, a] of terms[p]) for (const [k, l, b] of terms[q]) sum += a * b * energy(i, j, k, l);
      K[p * N + q] = K[q * N + p] = sum;
    }
  }
  const { values, vectors } = symmetricEigen(K, N);

  const centreP = legendre(0, 2 * B);
  const centre = Array.from({ length: B }, (_, i) => centreP[2 * i] * basisNorm(i));
  const modes = values.map((lambda, m): PlateMode => {
    const coefficients = new Float64Array(B * B);
    pairs.forEach(([i, j], p) => {
      const c = vectors[m][p] * (i === j ? 1 : Math.SQRT1_2);
      coefficients[i * B + j] += c;
      if (i !== j) coefficients[j * B + i] += c;
    });
    let atCentre = 0;
    for (let i = 0; i < B; i++) for (let j = 0; j < B; j++) atCentre += coefficients[i * B + j] * centre[i] * centre[j];
    return { lambda: Math.max(0, lambda), root: Math.sqrt(Math.max(0, lambda)), coefficients, atCentre };
  });
  // Only the lower part of a Ritz spectrum is accurate.
  return { terms: B, modes, reliable: modes.slice(0, Math.floor(N * 0.4)) };
}

// Values of the even, normalised Legendre basis at `count` evenly spaced
// points across [-1, 1].
export function plateBasisGrid(count: number, B = PLATE_TERMS): Float64Array {
  const out = new Float64Array(count * B);
  for (let s = 0; s < count; s++) {
    const x = -1 + 2 * (s + 0.5) / count;
    const p = legendre(x, 2 * B);
    for (let i = 0; i < B; i++) out[s * B + i] = p[2 * i] * basisNorm(i);
  }
  return out;
}

export const plateMaterials = {
  steel: { name: "Steel", modulus: 200e9, density: 7850, poisson: 0.29 },
  aluminum: { name: "Aluminum", modulus: 69e9, density: 2700, poisson: 0.33 },
  brass: { name: "Brass", modulus: 100e9, density: 8500, poisson: 0.34 },
} as const;

export type PlateMaterial = keyof typeof plateMaterials;

// Converts the non-dimensional √λ into Hz for a plate of side `side` (m)
// and thickness `thickness` (m).
export function plateHertzPerRoot(material: PlateMaterial, side: number, thickness: number): number {
  const { modulus, density, poisson } = plateMaterials[material];
  const halfWidth = side / 2;
  const bending = thickness * Math.sqrt(modulus / (12 * density * (1 - poisson ** 2)));
  return bending / halfWidth ** 2 / (2 * Math.PI);
}

// Complex modal amplitudes of the centre-driven plate at non-dimensional
// angular frequency `root` (= √λ of the drive), with modal damping ratio ζ.
export function plateResponse(plate: Plate, root: number, damping: number) {
  const B = plate.terms;
  const real = new Float64Array(B * B);
  const imag = new Float64Array(B * B);
  const omega2 = root * root;
  for (const mode of plate.modes) {
    const dr = mode.lambda - omega2;
    const di = 2 * damping * mode.root * root;
    const mag = dr * dr + di * di || 1e-12;
    const gr = mode.atCentre * dr / mag;
    const gi = -mode.atCentre * di / mag;
    for (let k = 0; k < B * B; k++) {
      real[k] += gr * mode.coefficients[k];
      imag[k] += gi * mode.coefficients[k];
    }
  }
  return { real, imag };
}

// Evaluates Σ c[i,j] φi(x) φj(y) on a count×count grid.
export function evaluatePlateField(coefficients: Float64Array, basis: Float64Array, count: number, B = PLATE_TERMS): Float32Array {
  const rows = new Float64Array(count * B); // rows[y, i] = Σj c[i,j] φj(y)
  for (let y = 0; y < count; y++) {
    for (let i = 0; i < B; i++) {
      let sum = 0;
      for (let j = 0; j < B; j++) sum += coefficients[i * B + j] * basis[y * B + j];
      rows[y * B + i] = sum;
    }
  }
  const field = new Float32Array(count * count);
  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) {
      let sum = 0;
      for (let i = 0; i < B; i++) sum += basis[x * B + i] * rows[y * B + i];
      field[y * count + x] = sum;
    }
  }
  return field;
}

// ---------------------------------------------------------------------------
// Liquids: Faraday waves in a round dish shaken vertically.

export interface Liquid {
  name: string;
  density: number;
  tension: number;
  viscosity: number;
  /** Plane standing waves in the ideal pattern: 2 = squares, 1 = stripes. */
  directions: number;
}

export const liquids = {
  water: { name: "Water", density: 1000, tension: 0.0728, viscosity: 1.0e-6, directions: 2 },
  oil: { name: "Vegetable oil", density: 920, tension: 0.032, viscosity: 6.0e-5, directions: 1 },
} satisfies Record<string, Liquid>;

export type LiquidKind = keyof typeof liquids;

// Capillary–gravity dispersion: ω² = (g k + σ k³ / ρ) tanh(k h).
export function angularFrequency(k: number, liquid: Liquid, depth: number): number {
  return Math.sqrt((g * k + liquid.tension / liquid.density * k ** 3) * Math.tanh(k * depth));
}

export function wavenumber(omega: number, liquid: Liquid, depth: number): number {
  let low = 1e-6;
  let high = 1;
  while (angularFrequency(high, liquid, depth) < omega) high *= 2;
  for (let step = 0; step < 100; step++) {
    const mid = (low + high) / 2;
    if (angularFrequency(mid, liquid, depth) < omega) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

// J0(x)…J_order+1(x) by Miller's backward recurrence.
export function besselJ(x: number, order: number): Float64Array {
  const out = new Float64Array(order + 2);
  if (x === 0) {
    out[0] = 1;
    return out;
  }
  const top = Math.max(order + 1, Math.ceil(x));
  let n = 2 * Math.ceil((top + 16 + Math.sqrt(40 * top)) / 2);
  let next = 0;
  let current = 1e-30;
  let even = 0;
  for (; n > 0; n--) {
    const previous = (2 * n / x) * current - next;
    next = current;
    current = previous;
    const index = n - 1;
    if (index <= order + 1) out[index] = current;
    if (index > 0 && index % 2 === 0) even += current;
    if (Math.abs(current) > 1e200) {
      current *= 1e-200;
      next *= 1e-200;
      even *= 1e-200;
      for (let i = index; i <= order + 1; i++) out[i] *= 1e-200;
    }
  }
  const norm = current + 2 * even;
  for (let i = 0; i <= order + 1; i++) out[i] /= norm;
  return out;
}

// Derivative J'_m(x) for every m ≤ order.
function besselJPrime(x: number, order: number): Float64Array {
  const j = besselJ(x, order + 1);
  const out = new Float64Array(order + 1);
  out[0] = -j[1];
  for (let m = 1; m <= order; m++) out[m] = (j[m - 1] - j[m + 1]) / 2;
  return out;
}

// Roots of J'_m(x) = 0 (no-flux wall) for x in [from, to], per order.
export function neumannRoots(orders: number[], from: number, to: number): Map<number, number[]> {
  const maxOrder = Math.max(...orders);
  const step = 0.02;
  const roots = new Map(orders.map((m) => [m, [] as number[]]));
  const x0 = Math.max(step, from);
  let previous = besselJPrime(x0, maxOrder);
  for (let x = x0 + step; x <= to; x += step) {
    const current = besselJPrime(x, maxOrder);
    for (const m of orders) {
      if (previous[m] === 0 || Math.sign(previous[m]) === Math.sign(current[m])) continue;
      let a = x - step;
      let b = x;
      let fa = previous[m];
      for (let i = 0; i < 40; i++) {
        const mid = (a + b) / 2;
        const fm = besselJPrime(mid, m)[m];
        if (Math.sign(fm) === Math.sign(fa)) {
          a = mid;
          fa = fm;
        } else {
          b = mid;
        }
      }
      roots.get(m)!.push((a + b) / 2);
    }
    previous = current;
  }
  return roots;
}

export interface PatternTerm {
  m: number;
  root: number;
  coefficient: number;
  weight: number;
}

export interface LiquidPattern {
  k: number;
  wavelength: number;
  response: number;
  kr: number;
  terms: PatternTerm[];
  strongest: number;
}

// Builds the standing-wave pattern of the dish at drive frequency `drive`.
//
// The response is subharmonic (ω = π·drive). The ideal pattern for the
// liquid is a sum of `directions` plane standing waves of wavenumber k
// (squares for water, stripes for viscous oil). We expand it in the dish's
// own modes Jm(kr)cos(mθ) and move each term onto the nearest real dish
// mode, weighting it by how close that mode sits to resonance. Small dishes
// therefore lock onto a few round modes; large dishes approach the lattice.
export function liquidPattern(liquid: Liquid, drive: number, diameter: number, depth: number): LiquidPattern {
  const omega = Math.PI * drive;
  const radius = diameter / 2;
  const k = wavenumber(omega, liquid, depth);
  const kr = k * radius;
  const stepM = 2 * liquid.directions;
  const width = 0.45 + 0.05 * kr; // tolerated detuning, in units of kR
  const orders: number[] = [];
  for (let m = 0; m <= kr + 6; m += stepM) orders.push(m);
  const roots = neumannRoots(orders, Math.max(0.5, kr - 8), kr + 8);
  const terms: PatternTerm[] = [];
  let strongest = 0;
  for (const m of orders) {
    const candidates = roots.get(m)!;
    if (!candidates.length) continue;
    const root = candidates.reduce((best, x) => Math.abs(x - kr) < Math.abs(best - kr) ? x : best);
    const detune = (root - kr) / width;
    const weight = 1 / (1 + detune * detune);
    if (weight < 0.02) continue;
    const sign = (m / 2) % 2 === 0 ? 1 : -1; // (−1)^(m/2) from the plane-wave expansion
    strongest = Math.max(strongest, weight);
    terms.push({ m, root, coefficient: (m === 0 ? 1 : 2) * sign * weight, weight });
  }
  return { k, wavelength: 2 * Math.PI / k, response: drive / 2, kr, terms, strongest };
}

// Tabulates Jm(root · ρ) for ρ = r/R in [0, 1].
export function radialTable(term: PatternTerm, samples: number): Float32Array {
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = term.root * i / (samples - 1);
    out[i] = besselJ(x, term.m)[term.m];
  }
  return out;
}
