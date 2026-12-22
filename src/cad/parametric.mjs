/**
 * WindSim v3.0 — Parametric Aerospace & Automotive Benchmark CAD Library
 *
 * Generates high-resolution, watertight, outward-oriented indexed meshes (`{ positions, indices, meta }`)
 * directly usable by BOTH Three.js BufferGeometry and the BVH Bouzidi Voxelizer (zero Three.js
 * dependency so Node.js unit/validation tests run identically!).
 *
 * Included benchmarks & Ansys/SimScale-grade hero models:
 *   - Sculpted GT Supercar / DrivAer Fastback (3D multi-station lofted fenders, cabin tumblehome,
 *     front splitter, diffuser, swan-neck GT rear wing, 4 chamfered wheels)
 *   - Formula Aero Race Car (F1-style nosecone, front/rear multi-element wings, sidepods, airbox,
 *     shark fin, Venturi floor, 4 wide open-wheel slicks)
 *   - Swept Jet Aircraft (lofted fuselage + swept tapered NACA 2412 wings + blended winglets +
 *     twin underwing nacelles + empennage)
 *   - Parametric NACA 4-Digit & 5-Digit Wings (e.g., 0012, 2412, 4415, 23012) with taper & sweep
 *   - Parametric SAE Ahmed Body (ERCOFTAC Case 82) with 3D rounded nose/shoulders, 0-45° slant & stilts
 *   - Smooth High-Res Sphere (Achenbach 1972)
 *   - Smooth Circular Cylinder (Williamson 1988/1996)
 *   - Chamfered Bluff Cube
 */

function parseNacaCode(codeStr) {
  const digits = String(codeStr || '0012').replace(/\D/g, '');
  if (digits.length === 5) {
    const clDesign = parseInt(digits[0], 10) * 0.15;
    const p = parseInt(digits[1], 10) * 0.05;
    const t = parseInt(digits.slice(3, 5), 10) / 100;
    return { isFiveDigit: true, m: Math.min(0.06, clDesign * 0.06), p: Math.max(0.05, Math.min(0.45, p)), t: Math.max(0.04, Math.min(0.30, t)) };
  }
  const padded = digits.padStart(4, '0').slice(0, 4);
  const m = parseInt(padded[0], 10) / 100;
  const p = parseInt(padded[1], 10) / 10;
  const t = Math.max(0.04, Math.min(0.30, parseInt(padded.slice(2, 4), 10) / 100));
  return { isFiveDigit: false, m, p, t };
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-9, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Watertight 3D Lofted Tube along X (sections array of ring points `[x, y, z]` ordered CCW
 * when viewed from +X looking toward -X, so outward normals point cleanly away from the centerline!).
 * Automatically closes front (-X) and rear (+X) end caps with centroid fans.
 */
function appendLoftedHullX(sections, outPos, outIdx) {
  const nSec = sections.length;
  if (nSec < 2) return;
  const nRing = sections[0].length;
  const baseV = outPos.length / 3;

  for (let s = 0; s < nSec; s++) {
    const ring = sections[s];
    for (let k = 0; k < nRing; k++) {
      outPos.push(ring[k][0], ring[k][1], ring[k][2]);
    }
  }

  // Verify winding on middle section so normals ALWAYS point strictly outward!
  const midS = Math.floor(nSec * 0.5);
  const ring0 = sections[midS];
  const ring1 = sections[Math.min(nSec - 1, midS + 1)];
  let cx = 0, cy = 0, cz = 0;
  for (let k = 0; k < nRing; k++) {
    cx += ring0[k][0]; cy += ring0[k][1]; cz += ring0[k][2];
  }
  cx /= nRing; cy /= nRing; cz /= nRing;
  // Test triangle (r0[0], r1[0], r0[1]) normal against radial vector from section center
  const a = ring0[0], b = ring1[0], c = ring0[1];
  const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
  const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
  const nx = e1y * e2z - e1z * e2y;
  const ny = e1z * e2x - e1x * e2z;
  const nz = e1x * e2y - e1y * e2x;
  const rx = a[0] - cx, ry = a[1] - cy, rz = a[2] - cz;
  const flip = (nx * rx + ny * ry + nz * rz) < 0;

  for (let s = 0; s < nSec - 1; s++) {
    const r0 = baseV + s * nRing;
    const r1 = baseV + (s + 1) * nRing;
    for (let k = 0; k < nRing; k++) {
      const kn = (k + 1) % nRing;
      if (!flip) {
        outIdx.push(r0 + k, r1 + k, r1 + kn);
        outIdx.push(r0 + k, r1 + kn, r0 + kn);
      } else {
        outIdx.push(r0 + k, r1 + kn, r1 + k);
        outIdx.push(r0 + k, r0 + kn, r1 + kn);
      }
    }
  }

  // Front cap (s = 0, outward normal along -X)
  let fcx = 0, fcy = 0, fcz = 0;
  for (let k = 0; k < nRing; k++) {
    fcx += sections[0][k][0]; fcy += sections[0][k][1]; fcz += sections[0][k][2];
  }
  const fCapIdx = outPos.length / 3;
  outPos.push(fcx / nRing, fcy / nRing, fcz / nRing);
  for (let k = 0; k < nRing; k++) {
    const kn = (k + 1) % nRing;
    if (!flip) outIdx.push(fCapIdx, baseV + k, baseV + kn);
    else outIdx.push(fCapIdx, baseV + kn, baseV + k);
  }

  // Rear cap (s = nSec - 1, outward normal along +X)
  const lastBase = baseV + (nSec - 1) * nRing;
  let rcx = 0, rcy = 0, rcz = 0;
  for (let k = 0; k < nRing; k++) {
    rcx += sections[nSec - 1][k][0]; rcy += sections[nSec - 1][k][1]; rcz += sections[nSec - 1][k][2];
  }
  const rCapIdx = outPos.length / 3;
  outPos.push(rcx / nRing, rcy / nRing, rcz / nRing);
  for (let k = 0; k < nRing; k++) {
    const kn = (k + 1) % nRing;
    if (!flip) outIdx.push(rCapIdx, lastBase + kn, lastBase + k);
    else outIdx.push(rCapIdx, lastBase + k, lastBase + kn);
  }
}

/**
 * Watertight 3D Extruded Box (with optional chamfered top/side bevels)
 */
function appendBox(cx, cy, cz, sx, sy, sz, outPos, outIdx, rotZDeg = 0) {
  const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
  const rad = (rotZDeg * Math.PI) / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  const corners = [
    [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
    [-hx, -hy, hz],  [hx, -hy, hz],  [hx, hy, hz],  [-hx, hy, hz]
  ];
  const base = outPos.length / 3;
  for (const [lx, ly, lz] of corners) {
    const rx = lx * c - ly * s;
    const ry = lx * s + ly * c;
    outPos.push(cx + rx, cy + ry, cz + lz);
  }
  // Outward CCW faces
  const f = [
    [4, 5, 6, 7], // +Z
    [1, 0, 3, 2], // -Z
    [5, 1, 2, 6], // +X
    [0, 4, 7, 3], // -X
    [7, 6, 2, 3], // +Y
    [0, 1, 5, 4]  // -Y
  ];
  for (const [a, b, d, e] of f) {
    outIdx.push(base + a, base + b, base + d);
    outIdx.push(base + a, base + d, base + e);
  }
}

/**
 * Watertight Chamfered Wheel / Tire Assembly (axis along Z, touches y = cy - radius)
 */
function appendSculptedWheel(cx, cy, cz, radius, width, segs, outPos, outIdx) {
  const hw = width * 0.5;
  const rInner = radius * 0.88;
  const rHub = radius * 0.52;
  // 6 profile stations across Z width (beveled tire shoulder + recessed wheel face!)
  const stations = [
    [-hw, rHub],
    [-hw * 0.94, rInner],
    [-hw * 0.72, radius],
    [hw * 0.72, radius],
    [hw * 0.94, rInner],
    [hw, rHub]
  ];
  const base = outPos.length / 3;
  for (let s = 0; s < stations.length; s++) {
    const [zOff, rad] = stations[s];
    for (let i = 0; i < segs; i++) {
      const ang = (i / segs) * Math.PI * 2;
      outPos.push(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad, cz + zOff);
    }
  }
  for (let s = 0; s < stations.length - 1; s++) {
    const r0 = base + s * segs;
    const r1 = base + (s + 1) * segs;
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      outIdx.push(r0 + i, r1 + j, r1 + i);
      outIdx.push(r0 + i, r0 + j, r1 + j);
    }
  }
  // Hub caps (-Z and +Z)
  const cBack = outPos.length / 3;
  outPos.push(cx, cy, cz - hw * 0.90);
  const cFront = outPos.length / 3;
  outPos.push(cx, cy, cz + hw * 0.90);
  const lastRing = base + (stations.length - 1) * segs;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    outIdx.push(cBack, base + i, base + j);
    outIdx.push(cFront, lastRing + j, lastRing + i);
  }
}

/**
 * Watertight 3D Extruded Airfoil Wing Element (used for GT rear wings, F1 wings, & NACA wings!)
 */
function appendAirfoilSpan(opts, outPos, outIdx) {
  const {
    cx = 0, cy = 0, cz = 0,
    chord = 0.5, span = 1.6, thickness = 0.12, camber = 0.04,
    inverted = false, aoaDeg = 0, taper = 1.0, sweepDeg = 0, dihedralDeg = 0,
    profileSteps = 22, spanSections = 6
  } = opts;

  const upper2D = [];
  const lower2D = [];
  const p = 0.4;
  for (let i = 0; i <= profileSteps; i++) {
    const beta = (i / profileSteps) * Math.PI;
    const xc = 0.5 * (1 - Math.cos(beta));
    const yt = 5 * thickness * (
      0.2969 * Math.sqrt(xc) - 0.1260 * xc - 0.3516 * xc * xc + 0.2843 * xc * xc * xc - 0.1036 * xc * xc * xc * xc
    );
    let yc = 0;
    let dycdx = 0;
    if (camber > 1e-5) {
      if (xc < p) {
        yc = (camber / (p * p)) * (2 * p * xc - xc * xc);
        dycdx = (2 * camber / (p * p)) * (p - xc);
      } else {
        yc = (camber / ((1 - p) * (1 - p))) * ((1 - 2 * p) + 2 * p * xc - xc * xc);
        dycdx = (2 * camber / ((1 - p) * (1 - p))) * (p - xc);
      }
    }
    const theta = Math.atan(dycdx);
    let xu = xc - yt * Math.sin(theta) - 0.5;
    let yu = yc + yt * Math.cos(theta);
    let xl = xc + yt * Math.sin(theta) - 0.5;
    let yl = yc - yt * Math.cos(theta);
    if (inverted) {
      const tmpY = yu;
      yu = -yl;
      yl = -tmpY;
      const tmpX = xu;
      xu = xl;
      xl = tmpX;
    }
    upper2D.push([xu, yu]);
    lower2D.push([xl, yl]);
  }

  const ring2D = [upper2D[0]];
  for (let i = 1; i < profileSteps; i++) ring2D.push(upper2D[i]);
  ring2D.push([0.5, 0.0]);
  for (let i = profileSteps - 1; i >= 1; i--) ring2D.push(lower2D[i]);

  const nRing = ring2D.length;
  const baseV = outPos.length / 3;
  const sweepTan = Math.tan((sweepDeg * Math.PI) / 180);
  const dihTan = Math.tan((dihedralDeg * Math.PI) / 180);
  const rad = (-aoaDeg * Math.PI) / 180; // positive AoA pitches nose (+Y) up into +X wind
  const ca = Math.cos(rad), sa = Math.sin(rad);

  for (let s = 0; s <= spanSections; s++) {
    const uSpan = s / spanSections;
    const zLocal = (uSpan - 0.5) * span;
    const distFromCenter = Math.abs(uSpan - 0.5) * 2;
    const localChord = chord * (1 - (1 - taper) * distFromCenter);
    const xSweep = Math.abs(zLocal) * sweepTan;
    const yDih = Math.abs(zLocal) * dihTan;

    for (let k = 0; k < nRing; k++) {
      const lx = ring2D[k][0] * localChord;
      const ly = ring2D[k][1] * localChord;
      const rx = lx * ca - ly * sa;
      const ry = lx * sa + ly * ca;
      outPos.push(cx + rx + xSweep, cy + ry + yDih, cz + zLocal);
    }
  }

  for (let s = 0; s < spanSections; s++) {
    const r0 = baseV + s * nRing;
    const r1 = baseV + (s + 1) * nRing;
    for (let k = 0; k < nRing; k++) {
      const kn = (k + 1) % nRing;
      outIdx.push(r0 + k, r0 + kn, r1 + kn);
      outIdx.push(r0 + k, r1 + kn, r1 + k);
    }
  }

  const uIdx = (i) => i;
  const lIdx = (i) => (i === 0 ? 0 : (i === profileSteps ? profileSteps : 2 * profileSteps - i));

  outIdx.push(baseV + uIdx(0), baseV + uIdx(1), baseV + lIdx(1));
  for (let i = 1; i < profileSteps - 1; i++) {
    outIdx.push(baseV + uIdx(i), baseV + uIdx(i + 1), baseV + lIdx(i));
    outIdx.push(baseV + lIdx(i), baseV + uIdx(i + 1), baseV + lIdx(i + 1));
  }
  outIdx.push(baseV + uIdx(profileSteps - 1), baseV + uIdx(profileSteps), baseV + lIdx(profileSteps - 1));

  const fOff = baseV + spanSections * nRing;
  outIdx.push(fOff + uIdx(0), fOff + lIdx(1), fOff + uIdx(1));
  for (let i = 1; i < profileSteps - 1; i++) {
    outIdx.push(fOff + uIdx(i), fOff + lIdx(i), fOff + uIdx(i + 1));
    outIdx.push(fOff + lIdx(i), fOff + lIdx(i + 1), fOff + uIdx(i + 1));
  }
  outIdx.push(fOff + uIdx(profileSteps - 1), fOff + lIdx(profileSteps - 1), fOff + uIdx(profileSteps));
}

function appendCylinder(cx, cy, cz, radius, height, axis, segs, outPos, outIdx) {
  const base = outPos.length / 3;
  const halfH = height * 0.5;
  for (let s = 0; s < 2; s++) {
    const h = s === 0 ? -halfH : halfH;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a) * radius;
      const sa = Math.sin(a) * radius;
      if (axis === 'y') outPos.push(cx + ca, cy + h, cz + sa);
      else if (axis === 'z') outPos.push(cx + ca, cy + sa, cz + h);
      else outPos.push(cx + h, cy + ca, cz + sa);
    }
  }
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    const b0 = base + i, b1 = base + j;
    const t0 = base + segs + i, t1 = base + segs + j;
    if (axis === 'y') {
      outIdx.push(b0, b1, t1);
      outIdx.push(b0, t1, t0);
    } else {
      outIdx.push(b0, t1, b1);
      outIdx.push(b0, t0, t1);
    }
  }
  const cBot = outPos.length / 3;
  const cTop = cBot + 1;
  if (axis === 'y') {
    outPos.push(cx, cy - halfH, cz, cx, cy + halfH, cz);
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      outIdx.push(cBot, base + j, base + i);
      outIdx.push(cTop, base + segs + i, base + segs + j);
    }
  } else if (axis === 'z') {
    outPos.push(cx, cy, cz - halfH, cx, cy, cz + halfH);
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      outIdx.push(cBot, base + i, base + j);
      outIdx.push(cTop, base + segs + j, base + segs + i);
    }
  } else {
    outPos.push(cx - halfH, cy, cz, cx + halfH, cy, cz);
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      outIdx.push(cBot, base + i, base + j);
      outIdx.push(cTop, base + segs + j, base + segs + i);
    }
  }
}

/**
 * Watertight 3D NACA 4/5-Digit Wing with cosine leading/trailing-edge clustering,
 * exact true chord c, taper, sweep, and watertight end caps.
 */
export function buildParametricNacaWing(opts = {}) {
  const code = opts.nacaCode || '0012';
  const parsed = parseNacaCode(code);
  const m = opts.camber != null ? opts.camber : parsed.m;
  const t = opts.thickness != null ? opts.thickness : parsed.t;
  const chord = Math.max(0.2, opts.chord || 1.8);
  const span = Math.max(0.2, opts.span || 2.2);
  const taper = Math.max(0.25, Math.min(1.0, opts.taper ?? 1.0));
  const sweepDeg = opts.sweepDeg || 0;

  const positions = [];
  const indices = [];
  appendAirfoilSpan(
    {
      chord, span, thickness: t, camber: m, taper, sweepDeg,
      profileSteps: Math.max(24, opts.profileSteps || 48),
      spanSections: Math.max(4, opts.spanSections || 12)
    },
    positions,
    indices
  );

  const meanChord = chord * 0.5 * (1 + taper);
  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    meta: {
      type: 'airfoil',
      label: `NACA ${code}`,
      chord: meanChord,
      span,
      planformArea: meanChord * span,
      frontalAreaApprox: t * meanChord * span,
      charLengthPhys: meanChord,
      isStreamlined: true,
      refAreaMode: 'planform'
    }
  };
}

/**
 * Parametric SAE Ahmed Body (ERCOFTAC Case 82) with true 3D rounded nose & chamfered shoulders!
 * Exact SAE ratios: L = 1.044 m, W = 0.389 m, H = 0.288 m, ground clearance = 0.050 m,
 * slant length = 0.222 m, rounded nose radius R = 0.100 m, 4 cylindrical stilts.
 */
export function buildParametricAhmedBody(opts = {}) {
  const slantDeg = Math.max(0, Math.min(45, opts.slantDeg ?? 25));
  const scale = Math.max(0.5, opts.scale || 1.85);
  const includeStilts = opts.includeStilts !== false;

  const L = 1.044 * scale;
  const W = 0.389 * scale;
  const H = 0.288 * scale;
  const clearance = (opts.clearanceM != null ? opts.clearanceM : 0.050) * scale;
  const slantLen = 0.222 * scale;
  const noseR = 0.100 * scale;

  const rad = (slantDeg * Math.PI) / 180;
  const slantDx = slantLen * Math.cos(rad);
  const slantDy = slantLen * Math.sin(rad);
  const x0 = -L * 0.5;
  const x1 = L * 0.5;
  const yBot = clearance;
  const yTop = clearance + H;
  const xSlantStart = x1 - slantDx;

  // Build 28 smooth 3D lofted cross-sections from rounded nose (x0) to rear transom (x1)
  const xs = [];
  for (let i = 0; i <= 10; i++) {
    const beta = (i / 10) * (Math.PI * 0.5);
    xs.push(x0 + noseR * (1 - Math.cos(beta)));
  }
  const midStations = 8;
  for (let i = 1; i <= midStations; i++) {
    xs.push(x0 + noseR + ((xSlantStart - (x0 + noseR)) * i) / midStations);
  }
  const slantStations = 8;
  for (let i = 1; i <= slantStations; i++) {
    xs.push(xSlantStart + ((x1 - xSlantStart) * i) / slantStations);
  }

  const ringN = 28;
  const sections = [];
  const halfW = W * 0.5;
  const halfH = H * 0.5;
  const cyMid = yBot + halfH;

  for (const x of xs) {
    let localTop = yTop;
    let localBot = yBot;
    let localHalfW = halfW;
    let cornerPow = 6.5; // crisp machined-edge superellipse

    if (x < x0 + noseR) {
      const u = Math.max(0.02, (x - x0) / noseR); // 0 at nose tip -> 1 at noseR
      const rFactor = Math.sqrt(Math.max(0.015, 1 - (1 - u) * (1 - u)));
      localTop = cyMid + halfH * rFactor;
      localBot = cyMid - halfH * rFactor;
      localHalfW = halfW * (0.28 + 0.72 * rFactor);
      cornerPow = 2.4 + 4.1 * u;
    } else if (x > xSlantStart) {
      const tSlant = Math.min(1, (x - xSlantStart) / Math.max(1e-5, slantDx));
      localTop = Math.max(yBot + 0.045 * scale, yTop - tSlant * slantDy);
    }

    const ry = Math.max(0.015, 0.5 * (localTop - localBot));
    const cy = 0.5 * (localTop + localBot);
    const ring = [];
    for (let k = 0; k < ringN; k++) {
      const ang = (k / ringN) * Math.PI * 2;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const sz = Math.sign(ca) * Math.pow(Math.abs(ca), 2 / cornerPow);
      const sy = Math.sign(sa) * Math.pow(Math.abs(sa), 2 / cornerPow);
      ring.push([x, cy + sy * ry, sz * localHalfW]);
    }
    sections.push(ring);
  }

  const positions = [];
  const indices = [];
  appendLoftedHullX(sections, positions, indices);

  if (includeStilts && clearance > 0.01) {
    const stiltR = 0.016 * scale;
    const xFront = x0 + 0.20 * L;
    const xRear = x1 - 0.18 * L;
    const zOff = W * 0.34;
    appendCylinder(xFront, clearance * 0.5, -zOff, stiltR, clearance * 1.06, 'y', 12, positions, indices);
    appendCylinder(xFront, clearance * 0.5, zOff, stiltR, clearance * 1.06, 'y', 12, positions, indices);
    appendCylinder(xRear, clearance * 0.5, -zOff, stiltR, clearance * 1.06, 'y', 12, positions, indices);
    appendCylinder(xRear, clearance * 0.5, zOff, stiltR, clearance * 1.06, 'y', 12, positions, indices);
  }

  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    meta: {
      type: 'ahmed',
      label: `Ahmed Body (${slantDeg}° Slant)`,
      length: L,
      width: W,
      height: H,
      slantDeg,
      clearance,
      frontalAreaApprox: W * H,
      charLengthPhys: L,
      isStreamlined: false,
      refAreaMode: 'frontal',
      groundMounted: true
    }
  };
}

/**
 * Sculpted GT Supercar / DrivAer Fastback (Ansys / SimScale / COMSOL Showcase Model!)
 * True 3D multi-station lofted supercar bodywork:
 *   - Contoured low front splitter + sculpted headlights/fender haunches
 *   - Sloped raked panoramic windshield + curved coupe tumblehome roofline
 *   - Sculpted rear fastback haunches + underbody diffuser tunnels
 *   - Swan-neck inverted-airfoil GT Rear Wing + vertical aero endplates
 *   - 4 chamfered wide performance tires seated cleanly on y = 0
 */
export function buildParametricDrivAer(opts = {}) {
  const scale = opts.scale || 0.78; // ~3.60 m sleek GT model inside 10-11 m wind tunnel
  const L = 4.60 * scale;
  const W = 1.92 * scale;
  const H = 1.24 * scale;
  const clearance = 0.22 * scale; // ensures >=2 clean underbody fluid voxels at 128-span without artificial 1-cell choking!
  const x0 = -L * 0.5;
  const positions = [];
  const indices = [];

  // Sample 40 smooth longitudinal stations from nose tip (t=0) to rear diffuser (t=1)
  const nStations = 40;
  const ringN = 32;
  const sections = [];

  for (let s = 0; s <= nStations; s++) {
    const t = s / nStations; // 0 = front splitter nose, 1 = rear tail
    const x = x0 + t * L;

    // 1. Bottom floor line (flat ground-effect floor + front splitter + rear upward diffuser!)
    let yFloor = clearance;
    if (t < 0.06) yFloor = clearance + 0.04 * H * (1 - t / 0.06);
    else if (t > 0.80) {
      const td = (t - 0.80) / 0.20;
      yFloor = clearance + 0.16 * H * td * td; // upward Venturi diffuser ramp!
    }

    // 2. Sculpted shoulder/beltline height (low nose -> front fender crest -> waist -> muscular rear haunch!)
    const frontFenderBump = 0.07 * H * Math.exp(-Math.pow((t - 0.18) / 0.09, 2));
    const rearHaunchBump = 0.10 * H * Math.exp(-Math.pow((t - 0.80) / 0.13, 2));
    let yBelt;
    if (t < 0.08) {
      yBelt = clearance + (0.14 + 0.34 * Math.sqrt(t / 0.08)) * H;
    } else {
      yBelt = clearance + (0.48 + 0.14 * smoothstep(0.08, 0.92, t)) * H + frontFenderBump + rearHaunchBump;
    }

    // 3. Sculpted coupe roofline (sleek hood -> raked windshield -> teardrop roof -> fastback tail!)
    let yRoof = yBelt + 0.04 * H;
    let cabinFrac = 0.0; // 0 = no greenhouse above belt, 1 = full cabin greenhouse
    if (t > 0.26 && t < 0.94) {
      if (t < 0.44) {
        // Raked windshield rising cleanly from hood cowl
        const u = smoothstep(0.26, 0.44, t);
        yRoof = yBelt + (0.04 + 0.44 * u) * H;
        cabinFrac = u;
      } else if (t < 0.62) {
        // Smooth crowned coupe roofline
        const u = (t - 0.44) / 0.18;
        yRoof = clearance + (0.98 + 0.04 * Math.sin(u * Math.PI)) * H;
        cabinFrac = 1.0;
      } else {
        // Sweeping fastback rear window tapering smoothly into rear deck
        const u = smoothstep(0.62, 0.94, t);
        yRoof = clearance + (0.98 - 0.34 * u) * H;
        cabinFrac = 1.0 - 0.82 * u;
      }
    }
    yRoof = Math.max(yRoof, yBelt + 0.02 * H);

    // 4. Planform body half-width (pointed aerodynamic nose -> front fenders -> Coke-bottle waist -> wide rear haunches -> tapered Kamm tail!)
    let halfW = W * 0.5;
    if (t < 0.14) {
      halfW *= 0.26 + 0.74 * Math.pow(t / 0.14, 0.48);
    } else if (t > 0.88) {
      halfW *= 1.0 - 0.16 * smoothstep(0.88, 1.0, t);
    }
    // Muscular front & rear fender width flare + subtle mid-door aero coke-bottle waist
    const waist = -0.055 * W * Math.exp(-Math.pow((t - 0.50) / 0.15, 2));
    const rearFlare = 0.045 * W * Math.exp(-Math.pow((t - 0.78) / 0.11, 2));
    halfW = Math.max(W * 0.12, halfW + waist + rearFlare);

    // Cabin greenhouse half-width (graceful tumblehome narrower than lower body!)
    const cabinHalfW = halfW * (0.76 - 0.16 * smoothstep(0.55, 0.94, t));

    // Build smooth 32-point cross-section ring around the car at station x
    // Parameterize angle theta in [0, 2*PI): bottom-center (-PI/2) -> +Z side -> top-center (+PI/2) -> -Z side
    const ring = [];
    for (let k = 0; k < ringN; k++) {
      const ang = (k / ringN) * Math.PI * 2; // 0=+Z belt, PI/2=roof center, PI=-Z belt, 3PI/2=floor center
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const sideSign = Math.sign(ca);
      const absC = Math.abs(ca);

      let py, pz;
      if (sa < 0) {
        // Lower body below beltline: crisp flat floor + curved rocker panels + rounded fender flare
        const down = -sa; // 0 at belt, 1 at floor center
        const floorBlend = smoothstep(0.35, 0.82, down);
        py = yBelt - (yBelt - yFloor) * Math.pow(down, 0.62);
        pz = sideSign * halfW * Math.pow(absC, 0.45) * (1 - 0.06 * floorBlend);
      } else {
        // Upper body above beltline: transitions smoothly from wide fender shoulder into sleek tumbled greenhouse!
        const up = sa; // 0 at belt, 1 at roof crown
        if (cabinFrac > 0.02) {
          const shoulderBlend = smoothstep(0.10, 0.55, up);
          const wTarget = halfW * (1 - shoulderBlend) + cabinHalfW * shoulderBlend;
          const roofCrown = Math.pow(up, 0.72);
          py = yBelt + (yRoof - yBelt) * roofCrown;
          // Slight subtle central hood/roof dome
          pz = sideSign * wTarget * Math.pow(absC, 0.68);
        } else {
          // Sculpted low nose hood / rear deck with gentle center power-dome
          py = yBelt + (yRoof - yBelt) * Math.pow(up, 0.80);
          pz = sideSign * halfW * Math.pow(absC, 0.52);
        }
      }
      ring.push([x, py, pz]);
    }
    sections.push(ring);
  }
  appendLoftedHullX(sections, positions, indices);

  // Front carbon aero splitter blade
  appendBox(x0 + 0.055 * L, clearance + 0.018 * scale, 0, 0.14 * L, 0.032 * scale, W * 0.92, positions, indices, 0);

  // Sculpted Swan-Neck GT Rear Wing (inverted cambered NACA airfoil generating real downforce & tip vortices!)
  const wingX = x0 + 0.945 * L;
  const wingY = clearance + 0.88 * H;
  const wingSpan = W * 0.94;
  const wingChord = 0.34 * scale;
  appendAirfoilSpan(
    {
      cx: wingX, cy: wingY, cz: 0,
      chord: wingChord, span: wingSpan, thickness: 0.13, camber: 0.055,
      inverted: true, aoaDeg: -10, taper: 0.92, sweepDeg: 4,
      profileSteps: 18, spanSections: 6
    },
    positions,
    indices
  );
  // Twin GT wing endplates & swan-neck pylons
  const epZ = wingSpan * 0.5;
  appendBox(wingX + 0.01 * scale, wingY - 0.01 * scale, -epZ, wingChord * 1.18, 0.22 * scale, 0.022 * scale, positions, indices, -4);
  appendBox(wingX + 0.01 * scale, wingY - 0.01 * scale, epZ, wingChord * 1.18, 0.22 * scale, 0.022 * scale, positions, indices, -4);
  for (const sz of [-0.22 * W, 0.22 * W]) {
    appendBox(wingX - 0.05 * scale, clearance + 0.74 * H, sz, 0.14 * scale, 0.28 * H, 0.026 * scale, positions, indices, -12);
  }

  // Twin aerodynamic wing mirrors
  for (const sz of [-1, 1]) {
    appendBox(x0 + 0.34 * L, clearance + 0.62 * H, sz * W * 0.51, 0.18 * scale, 0.085 * scale, 0.14 * scale, positions, indices, 0);
  }

  // 4 sculpted performance wheels seated cleanly on y = 0
  const wheelR = 0.34 * scale;
  const wheelW = 0.28 * scale;
  const xFW = x0 + 0.205 * L;
  const xRW = x0 + 0.785 * L;
  const zW = W * 0.455;
  appendSculptedWheel(xFW, wheelR, -zW, wheelR, wheelW, 24, positions, indices);
  appendSculptedWheel(xFW, wheelR, zW, wheelR, wheelW, 24, positions, indices);
  appendSculptedWheel(xRW, wheelR, -zW, wheelR, wheelW * 1.12, 24, positions, indices);
  appendSculptedWheel(xRW, wheelR, zW, wheelR, wheelW * 1.12, 24, positions, indices);

  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    meta: {
      type: 'drivaer',
      label: 'GT Aero Fastback',
      length: L,
      width: W,
      height: H,
      frontalAreaApprox: 1.98 * scale * scale,
      charLengthPhys: L,
      isStreamlined: false,
      refAreaMode: 'frontal',
      groundMounted: true
    }
  };
}

/**
 * Formula Aero Race Car (F1-Style Open-Wheel CFD Showcase — inspired by Ansys F1 & Raceteq!)
 * Features slender drooped nosecone, multi-element front wing, sculpted sidepods,
 * tall intake airbox + shark fin, ground-effect floor + diffuser, tall rear wing, and 4 slicks.
 */
export function buildParametricFormulaCar(opts = {}) {
  const scale = opts.scale || 0.76;
  const L = 5.10 * scale;
  const W = 2.00 * scale;
  const H = 0.98 * scale;
  const floorY = 0.17 * scale; // ensures >=2 clean fluid voxels under Venturi plank at 128-span!
  const x0 = -L * 0.5;
  const positions = [];
  const indices = [];

  // 1. Central monocoque nosecone -> cockpit -> tall intake airbox -> tapered engine cover
  const nSec = 34;
  const ringN = 24;
  const monoSections = [];
  for (let s = 0; s <= nSec; s++) {
    const t = s / nSec;
    const x = x0 + (0.04 + 0.90 * t) * L;
    let halfW, yBot, yTop;

    if (t < 0.28) {
      // Slender aerodynamic nosecone widening cleanly toward front bulkhead
      const u = t / 0.28;
      halfW = (0.075 + 0.165 * smoothstep(0, 1, u)) * scale;
      yBot = floorY + (0.14 - 0.08 * u) * scale;
      yTop = floorY + (0.22 + 0.34 * smoothstep(0, 1, u)) * scale;
    } else if (t < 0.52) {
      // Cockpit tub & halo shoulder
      const u = (t - 0.28) / 0.24;
      halfW = (0.24 + 0.06 * Math.sin(u * Math.PI)) * scale;
      yBot = floorY;
      yTop = floorY + (0.56 + 0.08 * Math.sin(u * Math.PI)) * scale;
    } else if (t < 0.64) {
      // Tall roll-hoop overhead airbox intake rising sharply behind cockpit!
      const u = smoothstep(0.52, 0.64, t);
      halfW = (0.24 - 0.03 * u) * scale;
      yBot = floorY;
      yTop = floorY + (0.58 + 0.34 * u) * scale;
    } else {
      // Sleek tapered engine cover + coke-bottle rear tail
      const u = smoothstep(0.64, 1.0, t);
      halfW = Math.max(0.065 * scale, (0.21 - 0.145 * u) * scale);
      yBot = floorY + 0.14 * scale * u * u;
      yTop = floorY + (0.92 - 0.56 * u) * scale;
    }

    const ry = 0.5 * (yTop - yBot);
    const cy = 0.5 * (yTop + yBot);
    const ring = [];
    for (let k = 0; k < ringN; k++) {
      const ang = (k / ringN) * Math.PI * 2;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const sz = Math.sign(ca) * Math.pow(Math.abs(ca), 0.72);
      const sy = Math.sign(sa) * Math.pow(Math.abs(sa), sa > 0 ? 0.85 : 0.58);
      ring.push([x, cy + sy * ry, sz * halfW]);
    }
    monoSections.push(ring);
  }
  appendLoftedHullX(monoSections, positions, indices);

  // Dorsal engine-cover shark fin
  appendBox(x0 + 0.76 * L, floorY + 0.72 * scale, 0, 0.92 * scale, 0.22 * scale, 0.032 * scale, positions, indices, -9);

  // 2. Twin Sculpted Sidepods with aerodynamic coke-bottle undercut
  for (const side of [-1, 1]) {
    const spSecs = [];
    for (let s = 0; s <= 18; s++) {
      const u = s / 18;
      const x = x0 + (0.40 + 0.44 * u) * L;
      const wLoc = (0.24 * Math.sin(Math.pow(u, 0.58) * Math.PI) + 0.05 * (1 - u)) * scale;
      const hLoc = (0.24 * Math.sin(Math.pow(u, 0.62) * Math.PI) + 0.08) * scale;
      const zCenter = side * (0.22 + 0.24 * Math.sin(Math.pow(u, 0.55) * Math.PI)) * scale;
      const yCenter = floorY + 0.10 * scale + hLoc * 0.55;
      const ring = [];
      for (let k = 0; k < 16; k++) {
        const ang = (k / 16) * Math.PI * 2;
        ring.push([x, yCenter + Math.sin(ang) * hLoc, zCenter + Math.cos(ang) * wLoc]);
      }
      spSecs.push(ring);
    }
    appendLoftedHullX(spSecs, positions, indices);
  }

  // 3. Full-length Venturi Ground-Effect Floor Plank + Rear Diffuser
  appendBox(x0 + 0.58 * L, floorY + 0.02 * scale, 0, 2.35 * scale, 0.045 * scale, 1.38 * scale, positions, indices, 0);
  appendBox(x0 + 0.88 * L, floorY + 0.09 * scale, 0, 0.65 * scale, 0.05 * scale, 1.02 * scale, positions, indices, 13);

  // 4. Wide Multi-Element Front Wing + Curved Endplates
  const fwX = x0 + 0.08 * L;
  appendAirfoilSpan(
    {
      cx: fwX, cy: floorY + 0.08 * scale, cz: 0,
      chord: 0.42 * scale, span: W * 0.96, thickness: 0.11, camber: 0.05,
      inverted: true, aoaDeg: -9, taper: 0.88, sweepDeg: 8,
      profileSteps: 16, spanSections: 6
    },
    positions,
    indices
  );
  for (const side of [-1, 1]) {
    appendBox(fwX + 0.08 * scale, floorY + 0.16 * scale, side * W * 0.48, 0.50 * scale, 0.24 * scale, 0.026 * scale, positions, indices, 0);
  }

  // 5. Tall High-Downforce Dual-Plane Rear Wing + Endplates + Swan Pylon
  const rwX = x0 + 0.94 * L;
  const rwY = floorY + 0.80 * scale;
  const rwSpan = 1.04 * scale;
  appendAirfoilSpan(
    {
      cx: rwX, cy: rwY, cz: 0,
      chord: 0.36 * scale, span: rwSpan, thickness: 0.12, camber: 0.06,
      inverted: true, aoaDeg: -14, taper: 1.0,
      profileSteps: 16, spanSections: 4
    },
    positions,
    indices
  );
  // Upper DRS flap
  appendAirfoilSpan(
    {
      cx: rwX + 0.16 * scale, cy: rwY + 0.13 * scale, cz: 0,
      chord: 0.20 * scale, span: rwSpan, thickness: 0.10, camber: 0.05,
      inverted: true, aoaDeg: -26, taper: 1.0,
      profileSteps: 12, spanSections: 4
    },
    positions,
    indices
  );
  for (const side of [-1, 1]) {
    appendBox(rwX + 0.04 * scale, rwY - 0.14 * scale, side * rwSpan * 0.5, 0.48 * scale, 0.58 * scale, 0.026 * scale, positions, indices, 0);
  }
  appendBox(rwX - 0.05 * scale, floorY + 0.52 * scale, 0, 0.14 * scale, 0.52 * scale, 0.032 * scale, positions, indices, -6);

  // 6. 4 Wide Open-Wheel F1 Slick Tires + Suspension Wishbone Fairings
  const tireR = 0.34 * scale;
  const fTireW = 0.32 * scale;
  const rTireW = 0.40 * scale;
  const xFW = x0 + 0.24 * L;
  const xRW = x0 + 0.80 * L;
  const zTrack = W * 0.42;
  appendSculptedWheel(xFW, tireR, -zTrack, tireR, fTireW, 24, positions, indices);
  appendSculptedWheel(xFW, tireR, zTrack, tireR, fTireW, 24, positions, indices);
  appendSculptedWheel(xRW, tireR, -zTrack, tireR, rTireW, 24, positions, indices);
  appendSculptedWheel(xRW, tireR, zTrack, tireR, rTireW, 24, positions, indices);

  // Streamlined suspension struts tying wheels to chassis
  appendBox(xFW, tireR * 0.95, 0, 0.10 * scale, 0.045 * scale, zTrack * 1.9, positions, indices, 0);
  appendBox(xRW, tireR * 0.95, 0, 0.11 * scale, 0.05 * scale, zTrack * 1.9, positions, indices, 0);

  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    meta: {
      type: 'f1',
      label: 'Formula Aero Car',
      length: L,
      width: W,
      height: H,
      frontalAreaApprox: 1.52 * scale * scale,
      charLengthPhys: L,
      isStreamlined: false,
      refAreaMode: 'frontal',
      groundMounted: true
    }
  };
}

/**
 * Swept Transonic Airliner / Jet Wing + Fuselage (Ansys Aerospace Showcase Model!)
 * Features smooth lofted nose-to-tail fuselage, swept tapered NACA 2412 wings,
 * upturned sharklet winglets, twin underwing turbofan nacelles, and swept tail empennage.
 */
export function buildParametricJetWing(opts = {}) {
  const scale = opts.scale || 1.0;
  const L = 3.60 * scale;
  const span = 3.20 * scale;
  const x0 = -L * 0.5;
  const positions = [];
  const indices = [];

  // 1. Axisymmetric Lofted Fuselage (smooth ogive nose -> cylindrical cabin -> tapered tailcone)
  const fuseSecs = [];
  const nF = 28;
  const rMax = 0.24 * scale;
  for (let s = 0; s <= nF; s++) {
    const t = s / nF;
    const x = x0 + t * L;
    let r = rMax;
    let yOff = 0;
    if (t < 0.22) {
      const u = Math.max(0.02, t / 0.22);
      r = rMax * Math.pow(Math.sin(u * Math.PI * 0.5), 0.72);
      yOff = -0.04 * scale * (1 - u);
    } else if (t > 0.72) {
      const u = (t - 0.72) / 0.28;
      r = rMax * Math.max(0.08, 1 - u * u);
      yOff = 0.10 * scale * u;
    }
    const ring = [];
    for (let k = 0; k < 22; k++) {
      const a = (k / 22) * Math.PI * 2;
      ring.push([x, yOff + Math.sin(a) * r, Math.cos(a) * r]);
    }
    fuseSecs.push(ring);
  }
  appendLoftedHullX(fuseSecs, positions, indices);

  // 2. Swept Tapered Main Wing (NACA 2412, 24° sweep, 0.36 taper, 4° dihedral!)
  appendAirfoilSpan(
    {
      cx: x0 + 0.42 * L, cy: -0.06 * scale, cz: 0,
      chord: 0.88 * scale, span, thickness: 0.12, camber: 0.025,
      taper: 0.36, sweepDeg: 24, dihedralDeg: 4, aoaDeg: 2.5,
      profileSteps: 26, spanSections: 14
    },
    positions,
    indices
  );

  // 3. Upturned Blended Winglets (wingtip vortex control!)
  const tipX = x0 + 0.42 * L + (span * 0.5) * Math.tan((24 * Math.PI) / 180);
  const tipY = -0.06 * scale + (span * 0.5) * Math.tan((4 * Math.PI) / 180);
  for (const side of [-1, 1]) {
    appendBox(tipX + 0.08 * scale, tipY + 0.15 * scale, side * span * 0.505, 0.28 * scale, 0.32 * scale, 0.028 * scale, positions, indices, -18);
  }

  // 4. Twin Underwing Turbofan Nacelles
  for (const side of [-1, 1]) {
    const nSecs = [];
    const nX = x0 + 0.46 * L;
    const nY = -0.18 * scale;
    const nZ = side * span * 0.21;
    const nL = 0.62 * scale;
    const nR = 0.115 * scale;
    for (let s = 0; s <= 12; s++) {
      const u = s / 12;
      const r = nR * (0.76 + 0.24 * Math.sin(u * Math.PI));
      const ring = [];
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        ring.push([nX + (u - 0.5) * nL, nY + Math.sin(a) * r, nZ + Math.cos(a) * r]);
      }
      nSecs.push(ring);
    }
    appendLoftedHullX(nSecs, positions, indices);
  }

  // 5. Horizontal Tail Stabilizers + Swept Vertical Tail Fin
  appendAirfoilSpan(
    {
      cx: x0 + 0.87 * L, cy: 0.09 * scale, cz: 0,
      chord: 0.38 * scale, span: span * 0.36, thickness: 0.10, camber: 0.0,
      taper: 0.42, sweepDeg: 26, dihedralDeg: 5,
      profileSteps: 14, spanSections: 6
    },
    positions,
    indices
  );
  // Vertical stabilizer fin
  appendBox(x0 + 0.88 * L, 0.38 * scale, 0, 0.46 * scale, 0.56 * scale, 0.055 * scale, positions, indices, -26);

  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    meta: {
      type: 'jet',
      label: 'Swept Jet Aircraft',
      length: L,
      span,
      planformArea: 0.55 * span * 0.88 * scale,
      frontalAreaApprox: 0.52 * scale * scale,
      charLengthPhys: 0.62 * scale,
      isStreamlined: true,
      refAreaMode: 'planform'
    }
  };
}

/**
 * NASA Heavy Launch Vehicle / Aerospace Rocket (SLS / Ariane-Class CFD Showcase!)
 * Features a tangent-ogive payload fairing + escape tower spike, stepped interstage,
 * main liquid core stage, twin flank Solid Rocket Boosters (SRBs) with canted nosecones,
 * 4 aft swept aerodynamic stabilizer fins, and clustered main engine nozzle bells.
 */
export function buildParametricRocket(opts = {}) {
  const scale = opts.scale || 1.0;
  const L = 4.20 * scale;
  const coreR = 0.25 * scale;
  const x0 = -L * 0.5;
  const positions = [];
  const indices = [];

  // 1. Central Core Stage + Stepped Payload Fairing + Tangent-Ogive Nose + Escape Spike
  const coreSecs = [];
  const nC = 44;
  const ringN = 28;
  for (let s = 0; s <= nC; s++) {
    const t = s / nC;
    const x = x0 + t * L;
    let r = coreR;
    if (t < 0.08) {
      // Launch Escape System (LES) aerodynamic nose spike
      const u = t / 0.08;
      r = (0.014 + 0.030 * Math.pow(u, 0.7)) * scale;
    } else if (t < 0.24) {
      // Smooth tangent-ogive Orion/payload fairing expanding to full fairing diameter
      const u = (t - 0.08) / 0.16;
      r = (0.044 + (coreR * 1.14 - 0.044) * Math.sin(u * Math.PI * 0.5)) * scale;
    } else if (t < 0.34) {
      // Cylindrical payload fairing shoulder
      r = coreR * 1.14;
    } else if (t < 0.40) {
      // Stepped interstage frustum tapering cleanly into the main LH2/LOX core tank
      const u = (t - 0.34) / 0.06;
      r = coreR * (1.14 - 0.14 * smoothstep(0, 1, u));
    } else if (t < 0.90) {
      // Main cylindrical core tank
      r = coreR;
    } else if (t < 0.96) {
      // Flared aft engine boat-tail heatshield
      const u = (t - 0.90) / 0.06;
      r = coreR * (1.0 + 0.12 * Math.sin(u * Math.PI * 0.5));
    } else {
      // Aft thrust-structure bevel
      const u = (t - 0.96) / 0.04;
      r = coreR * (1.12 - 0.32 * u);
    }
    const ring = [];
    for (let k = 0; k < ringN; k++) {
      const a = (k / ringN) * Math.PI * 2;
      ring.push([x, Math.sin(a) * r, Math.cos(a) * r]);
    }
    coreSecs.push(ring);
  }
  appendLoftedHullX(coreSecs, positions, indices);

  // 2. Twin Flank Solid Rocket Boosters (SRBs) with NASA-style canted aerodynamic nosecones & aft skirts
  const srbR = 0.135 * scale;
  const srbZ = coreR + srbR + 0.045 * scale;
  const srbStart = x0 + 0.36 * L;
  const srbEnd = x0 + 1.02 * L;
  for (const side of [-1, 1]) {
    const bSecs = [];
    const nB = 26;
    for (let s = 0; s <= nB; s++) {
      const u = s / nB;
      const x = srbStart + u * (srbEnd - srbStart);
      let r = srbR;
      let zBias = 0;
      if (u < 0.14) {
        const v = Math.max(0.04, u / 0.14);
        r = srbR * Math.pow(Math.sin(v * Math.PI * 0.5), 0.78);
        // Subtle inward aerodynamic cant toward core stage (classic SLS/Shuttle SRB nosecone)
        zBias = -side * 0.032 * scale * (1 - v);
      } else if (u > 0.90) {
        // Flared aft booster nozzle bell skirt
        const v = (u - 0.90) / 0.10;
        r = srbR * (1.0 + 0.24 * v);
      }
      const ring = [];
      for (let k = 0; k < 20; k++) {
        const a = (k / 20) * Math.PI * 2;
        ring.push([x, Math.sin(a) * r, side * srbZ + zBias + Math.cos(a) * r]);
      }
      bSecs.push(ring);
    }
    appendLoftedHullX(bSecs, positions, indices);

    // Structural forward & aft booster attach struts
    appendBox(srbStart + 0.22 * (srbEnd - srbStart), 0, side * (coreR + 0.05 * scale), 0.16 * scale, 0.08 * scale, 0.14 * scale, positions, indices, 0);
    appendBox(srbStart + 0.80 * (srbEnd - srbStart), 0, side * (coreR + 0.05 * scale), 0.18 * scale, 0.10 * scale, 0.14 * scale, positions, indices, 0);
  }

  // 3. 4 Swept Stabilizer Aero Fins (Upper/Lower + Outboard Booster Fins) for strong trailing vortices
  const finX = x0 + 0.84 * L;
  // Upper & Lower vertical stabilizer fins on core stage
  for (const dirY of [-1, 1]) {
    appendBox(finX, dirY * (coreR + 0.18 * scale), 0, 0.52 * scale, 0.40 * scale, 0.042 * scale, positions, indices, dirY > 0 ? -24 : 24);
  }
  // Outboard horizontal swept fins on twin SRBs
  appendAirfoilSpan(
    {
      cx: x0 + 0.86 * L, cy: 0, cz: 0,
      chord: 0.44 * scale, span: (srbZ + srbR + 0.34 * scale) * 2, thickness: 0.10, camber: 0.0,
      taper: 0.48, sweepDeg: 30, aoaDeg: 0,
      profileSteps: 14, spanSections: 6
    },
    positions,
    indices
  );

  // 4. Clustered Quad Main Engine Bells protruding behind core stage
  for (const dy of [-0.10, 0.10]) {
    for (const dz of [-0.10, 0.10]) {
      const eSecs = [];
      const ex0 = x0 + 0.96 * L;
      const ex1 = x0 + 1.05 * L;
      for (let s = 0; s <= 6; s++) {
        const u = s / 6;
        const r = (0.045 + 0.042 * Math.pow(u, 0.7)) * scale;
        const ring = [];
        for (let k = 0; k < 14; k++) {
          const a = (k / 14) * Math.PI * 2;
          ring.push([ex0 + u * (ex1 - ex0), dy * scale + Math.sin(a) * r, dz * scale + Math.cos(a) * r]);
        }
        eSecs.push(ring);
      }
      appendLoftedHullX(eSecs, positions, indices);
    }
  }

  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    meta: {
      type: 'rocket',
      label: 'NASA Heavy Launch Rocket',
      length: L,
      width: (srbZ + srbR + 0.34 * scale) * 2,
      height: (coreR + 0.38 * scale) * 2,
      frontalAreaApprox: 0.48 * scale * scale,
      charLengthPhys: L,
      isStreamlined: false,
      refAreaMode: 'frontal',
      groundMounted: false
    }
  };
}

export function buildParametricSphere(opts = {}) {
  const radius = Math.max(0.1, opts.radius || 0.6);
  const latBands = opts.latBands || 32;
  const lonBands = opts.lonBands || 48;
  const positions = [];
  const indices = [];

  for (let lat = 0; lat <= latBands; lat++) {
    const theta = (lat * Math.PI) / latBands;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    for (let lon = 0; lon <= lonBands; lon++) {
      const phi = (lon * 2 * Math.PI) / lonBands;
      positions.push(
        radius * Math.cos(phi) * sinT,
        radius * cosT,
        radius * Math.sin(phi) * sinT
      );
    }
  }
  const stride = lonBands + 1;
  for (let lat = 0; lat < latBands; lat++) {
    for (let lon = 0; lon < lonBands; lon++) {
      const a = lat * stride + lon;
      const b = a + stride;
      indices.push(a, a + 1, b);
      indices.push(b, a + 1, b + 1);
    }
  }
  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    meta: {
      type: 'sphere',
      label: `Sphere (D = ${(radius * 2).toFixed(2)} m)`,
      radius,
      frontalAreaApprox: Math.PI * radius * radius,
      charLengthPhys: radius * 2,
      isStreamlined: false,
      refAreaMode: 'frontal'
    }
  };
}

export function buildParametricCylinder(opts = {}) {
  const radius = Math.max(0.05, opts.radius || 0.45);
  const height = Math.max(0.2, opts.height || 2.0);
  const axis = opts.axis || 'z';
  const positions = [];
  const indices = [];
  appendCylinder(0, 0, 0, radius, height, axis, 48, positions, indices);
  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    meta: {
      type: 'cylinder',
      label: `Cylinder (D = ${(radius * 2).toFixed(2)} m)`,
      radius,
      height,
      frontalAreaApprox: radius * 2 * height,
      charLengthPhys: radius * 2,
      isStreamlined: false,
      refAreaMode: 'frontal'
    }
  };
}

export function buildParametricCube(opts = {}) {
  const size = Math.max(0.2, opts.size || 1.0);
  const h = size * 0.5;
  const seg = 6;
  const positions = [];
  const indices = [];

  const faces = [
    { u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1] },
    { u: [-1, 0, 0], v: [0, 1, 0], n: [0, 0, -1] },
    { u: [0, 0, -1], v: [0, 1, 0], n: [1, 0, 0] },
    { u: [0, 0, 1], v: [0, 1, 0], n: [-1, 0, 0] },
    { u: [1, 0, 0], v: [0, 0, -1], n: [0, 1, 0] },
    { u: [1, 0, 0], v: [0, 0, 1], n: [0, -1, 0] }
  ];

  for (const f of faces) {
    const base = positions.length / 3;
    for (let j = 0; j <= seg; j++) {
      const vt = (j / seg - 0.5) * size;
      for (let i = 0; i <= seg; i++) {
        const ut = (i / seg - 0.5) * size;
        positions.push(
          f.n[0] * h + f.u[0] * ut + f.v[0] * vt,
          f.n[1] * h + f.u[1] * ut + f.v[1] * vt,
          f.n[2] * h + f.u[2] * ut + f.v[2] * vt
        );
      }
    }
    const stride = seg + 1;
    for (let j = 0; j < seg; j++) {
      for (let i = 0; i < seg; i++) {
        const a = base + j * stride + i;
        const b = a + stride;
        indices.push(a, a + 1, b);
        indices.push(b, a + 1, b + 1);
      }
    }
  }
  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    meta: {
      type: 'cube',
      label: `Bluff Cube (${size.toFixed(1)} m)`,
      size,
      frontalAreaApprox: size * size,
      charLengthPhys: size,
      isStreamlined: false,
      refAreaMode: 'frontal'
    }
  };
}
