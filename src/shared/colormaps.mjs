/**
 * WindSim v3.0 — Perceptually Uniform Scientific Colormaps (Crameri, Nature Comms 2020)
 *
 * Provides full 256-entry colorblind-safe LUTs in both sRGB bytes and physically
 * accurate Linear RGB floats (fixing WindSim v2's sRGB-in-linear gamma washout bug).
 *
 * Sequential: batlow (default), viridis, turbo, inferno, grayscale
 * Diverging (zero-centered for Cp, uy, delta-Cp): vik, roma, coolwarm
 */

// Official high-precision anchor tables (normalized t in [0, 1], sRGB [0..255])
const ANCHOR_TABLES = {
  // Ansys Fluent / SimScale / COMSOL High-Contrast Rainbow Spectrum
  // Calibrated so slow wakes glow deep cobalt, freestream reads crisp cyan-emerald, and high-speed crests blaze yellow-red!
  ansys_rainbow: [
    [0.000, 12, 34, 185],
    [0.200, 0, 118, 255],
    [0.420, 0, 212, 224],
    [0.580, 18, 228, 122],
    [0.740, 245, 224, 24],
    [0.880, 255, 112, 14],
    [1.000, 232, 20, 24]
  ],
  // Crameri "Batlow" (perceptually uniform, print/colorblind safe, scientific gold standard)
  batlow: [
    [0.000, 1, 25, 89],
    [0.125, 16, 51, 95],
    [0.250, 29, 80, 96],
    [0.375, 59, 108, 92],
    [0.500, 103, 130, 81],
    [0.625, 156, 145, 76],
    [0.750, 210, 158, 96],
    [0.875, 245, 180, 145],
    [1.000, 250, 204, 250]
  ],
  // Crameri "Vik" (diverging: deep cobalt -> crisp neutral white -> WindSim terracotta-rust)
  vik: [
    [0.000, 0, 18, 96],
    [0.125, 3, 62, 125],
    [0.250, 38, 114, 156],
    [0.375, 128, 175, 198],
    [0.500, 236, 236, 235],
    [0.625, 217, 167, 130],
    [0.750, 188, 108, 60],
    [0.875, 142, 54, 20],
    [1.000, 89, 13, 8]
  ],
  // Crameri "Roma" (diverging: crimson -> warm amber -> pale teal -> deep ocean blue, reversed for Cp)
  roma: [
    [0.000, 26, 51, 153],
    [0.143, 44, 114, 178],
    [0.286, 86, 174, 180],
    [0.429, 174, 215, 182],
    [0.500, 224, 234, 190],
    [0.571, 232, 206, 137],
    [0.714, 216, 147, 74],
    [0.857, 178, 82, 39],
    [1.000, 126, 23, 0]
  ],
  // Viridis (Smith & van der Walt, Matplotlib)
  viridis: [
    [0.000, 68, 1, 84],
    [0.125, 72, 40, 120],
    [0.250, 62, 74, 137],
    [0.375, 49, 104, 142],
    [0.500, 38, 130, 142],
    [0.625, 31, 158, 137],
    [0.750, 53, 183, 121],
    [0.875, 144, 215, 67],
    [1.000, 253, 231, 37]
  ],
  // Turbo (Mikhailov, Google AI — smooth rainbow without Jet's luminance banding)
  turbo: [
    [0.000, 48, 18, 59],
    [0.125, 70, 98, 216],
    [0.250, 53, 171, 248],
    [0.375, 27, 229, 181],
    [0.500, 116, 254, 93],
    [0.625, 201, 239, 52],
    [0.750, 251, 185, 56],
    [0.875, 245, 105, 24],
    [1.000, 122, 4, 3]
  ],
  // Inferno (perceptual thermal scale)
  inferno: [
    [0.000, 0, 0, 4],
    [0.167, 40, 11, 84],
    [0.333, 101, 21, 110],
    [0.500, 159, 42, 99],
    [0.667, 212, 72, 66],
    [0.833, 245, 125, 21],
    [1.000, 252, 255, 164]
  ],
  // Moreland Coolwarm (ParaView default diverging)
  coolwarm: [
    [0.000, 59, 76, 192],
    [0.250, 141, 176, 254],
    [0.500, 221, 220, 220],
    [0.750, 244, 148, 119],
    [1.000, 180, 4, 38]
  ],
  grayscale: [
    [0.000, 22, 25, 31],
    [0.500, 134, 140, 149],
    [1.000, 246, 248, 251]
  ]
};

export const COLORMAP_METADATA = {
  ansys_rainbow: { label: 'Ansys Rainbow (Fluent / SimScale)', diverging: false },
  turbo: { label: 'Turbo (High-Contrast Flow)', diverging: false },
  batlow: { label: 'Batlow (Crameri Sequential)', diverging: false },
  viridis: { label: 'Viridis (Perceptual)', diverging: false },
  inferno: { label: 'Inferno (Thermal Vorticity)', diverging: false },
  vik: { label: 'Vik (Crameri Diverging Cp)', diverging: true },
  roma: { label: 'Roma (Crameri Diverging)', diverging: true },
  coolwarm: { label: 'Coolwarm (ParaView Diverging)', diverging: true },
  grayscale: { label: 'Grayscale (Publication)', diverging: false }
};

export function srgbChannelToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function buildLUT256(stops) {
  const srgbBytes = new Uint8Array(256 * 4);
  const linearFloats = new Float32Array(256 * 3);

  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let idx = 0;
    while (idx < stops.length - 2 && t > stops[idx + 1][0]) {
      idx++;
    }
    const s0 = stops[idx];
    const s1 = stops[idx + 1];
    const span = Math.max(1e-9, s1[0] - s0[0]);
    const a = (t - s0[0]) / span;
    const r = s0[1] + (s1[1] - s0[1]) * a;
    const g = s0[2] + (s1[2] - s0[2]) * a;
    const b = s0[3] + (s1[3] - s0[3]) * a;

    const b4 = i * 4;
    srgbBytes[b4] = Math.round(r);
    srgbBytes[b4 + 1] = Math.round(g);
    srgbBytes[b4 + 2] = Math.round(b);
    srgbBytes[b4 + 3] = 255;

    const f3 = i * 3;
    linearFloats[f3] = srgbChannelToLinear(r / 255);
    linearFloats[f3 + 1] = srgbChannelToLinear(g / 255);
    linearFloats[f3 + 2] = srgbChannelToLinear(b / 255);
  }
  return { srgbBytes, linearFloats };
}

const LUT_CACHE = new Map();

export function getColormapLUT(name = 'batlow') {
  const key = ANCHOR_TABLES[name] ? name : 'batlow';
  if (!LUT_CACHE.has(key)) {
    LUT_CACHE.set(key, buildLUT256(ANCHOR_TABLES[key]));
  }
  return LUT_CACHE.get(key);
}

/**
 * Sample colormap as physically linear RGB [0..1] (for Three.js vertex colors / lighting)
 * or sRGB bytes [0..255] (for 2D Canvas UI / legends).
 */
export function sampleColormap(name, t, out = [0, 0, 0], linear = true) {
  const lut = getColormapLUT(name);
  const u = Number.isFinite(t) ? (t < 0 ? 0 : (t > 1 ? 1 : t)) : 0;
  const f = u * 255;
  const i0 = Math.min(254, Math.floor(f));
  const i1 = i0 + 1;
  const frac = f - i0;

  if (linear) {
    const arr = lut.linearFloats;
    const o0 = i0 * 3;
    const o1 = i1 * 3;
    out[0] = arr[o0] + (arr[o1] - arr[o0]) * frac;
    out[1] = arr[o0 + 1] + (arr[o1 + 1] - arr[o0 + 1]) * frac;
    out[2] = arr[o0 + 2] + (arr[o1 + 2] - arr[o0 + 2]) * frac;
  } else {
    const arr = lut.srgbBytes;
    const o0 = i0 * 4;
    const o1 = i1 * 4;
    out[0] = Math.round(arr[o0] + (arr[o1] - arr[o0]) * frac);
    out[1] = Math.round(arr[o0 + 1] + (arr[o1 + 1] - arr[o0 + 1]) * frac);
    out[2] = Math.round(arr[o0 + 2] + (arr[o1 + 2] - arr[o0 + 2]) * frac);
  }
  return out;
}

/**
 * Create a 256×1 GPU DataTexture properly tagged with SRGBColorSpace so GPU
 * shaders receive exact linear RGB on sample (eliminating v2 gamma washout).
 */
export function createColormapTexture(THREE, name = 'batlow') {
  const lut = getColormapLUT(name);
  const tex = new THREE.DataTexture(new Uint8Array(lut.srgbBytes), 256, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export function getColormapCssGradient(name = 'batlow') {
  const stops = ANCHOR_TABLES[name] || ANCHOR_TABLES.batlow;
  const css = stops.map(([p, r, g, b]) => `rgb(${r}, ${g}, ${b}) ${(p * 100).toFixed(1)}%`).join(', ');
  return `linear-gradient(90deg, ${css})`;
}
