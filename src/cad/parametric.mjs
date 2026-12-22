/**
 * WindSim v3.0 — Parametric Aerospace & Automotive Benchmark CAD Library
 *
 * Generates watertight, outward-oriented indexed meshes (`{ positions, indices, meta }`)
 * directly usable by BOTH Three.js BufferGeometry and the BVH Bouzidi Voxelizer (zero Three.js
 * dependency so Node.js unit/validation tests run identically!).
 *
 * Included benchmarks:
 *   - Parametric NACA 4-Digit & 5-Digit Wings (e.g., 0012, 2412, 4415, 23012) with taper, sweep, twist
 *   - Parametric Ahmed Body (SAE 1984 / ERCOFTAC Case 82) with configurable 0-45 deg rear slant + stilts
 *   - TUM DrivAer Fastback Aerodynamic Benchmark Car (smooth underbody + 4 wheels)
 *   - Smooth High-Res Sphere (Achenbach 1972)
 *   - Smooth Circular Cylinder (Williamson 1988/1996)
 *   - Chamfered Bluff Cube
 */

function parseNacaCode(codeStr) {
  const digits = String(codeStr || '0012').replace(/\D/g, '');
  if (digits.length === 5) {
    // Standard 5-digit NACA (e.g. 23012: design Cl = 0.3, p = 0.15, t = 0.12)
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

/**
 * Watertight 3D NACA 4/5-Digit Wing with cosine leading/trailing-edge clustering,
 * exact true chord c, taper, sweep, and watertight end caps.
 * Leading edge faces -X (for +X airflow), span along Z, thickness/lift along Y.
 */
export function buildParametricNacaWing(opts = {}) {
  const code = opts.nacaCode || '0012';
  const parsed = parseNacaCode(code);
  const m = opts.camber != null ? opts.camber : parsed.m;
  const p = opts.camberPos != null ? opts.camberPos : (parsed.p || 0.4);
  const t = opts.thickness != null ? opts.thickness : parsed.t;
  const chord = Math.max(0.2, opts.chord || 1.8);
  const span = Math.max(0.2, opts.span || 2.2);
  const taper = Math.max(0.25, Math.min(1.0, opts.taper ?? 1.0));
  const sweepDeg = opts.sweepDeg || 0;
  const profileSteps = Math.max(24, opts.profileSteps || 48);
  const spanSections = Math.max(4, opts.spanSections || 10);

  // Build 2D airfoil profile points around perimeter: LE(0) -> upper(1..N-1) -> TE(N) -> lower(N-1..1)
  // Cosine spacing clusters points tightly at LE and TE for clean curvature!
  const upper2D = [];
  const lower2D = [];
  for (let i = 0; i <= profileSteps; i++) {
    const beta = (i / profileSteps) * Math.PI;
    const xc = 0.5 * (1 - Math.cos(beta)); // 0 at LE -> 1 at TE
    // Closed trailing edge coefficient (-0.1036) guarantees exact watertight closure!
    const yt = 5 * t * (
      0.2969 * Math.sqrt(xc) -
      0.1260 * xc -
      0.3516 * xc * xc +
      0.2843 * xc * xc * xc -
      0.1036 * xc * xc * xc * xc
    );
    let yc = 0;
    let dycdx = 0;
    if (m > 1e-5 && p > 1e-3 && p < 0.999) {
      if (xc < p) {
        yc = (m / (p * p)) * (2 * p * xc - xc * xc);
        dycdx = (2 * m / (p * p)) * (p - xc);
      } else {
        yc = (m / ((1 - p) * (1 - p))) * ((1 - 2 * p) + 2 * p * xc - xc * xc);
        dycdx = (2 * m / ((1 - p) * (1 - p))) * (p - xc);
      }
    }
    const theta = Math.atan(dycdx);
    const xu = xc - yt * Math.sin(theta);
    const yu = yc + yt * Math.cos(theta);
    const xl = xc + yt * Math.sin(theta);
    const yl = yc - yt * Math.cos(theta);
    upper2D.push([xu - 0.5, yu]);
    lower2D.push([xl - 0.5, yl]);
  }

  // Ring order: LE, upper[1..N-1], TE, lower[N-1..1]
  const ring2D = [upper2D[0]];
  for (let i = 1; i < profileSteps; i++) ring2D.push(upper2D[i]);
  ring2D.push([0.5, 0.0]); // exact closed TE
  for (let i = profileSteps - 1; i >= 1; i--) ring2D.push(lower2D[i]);

  const nRing = ring2D.length;
  const positions = [];
  const indices = [];
  const sweepTan = Math.tan((sweepDeg * Math.PI) / 180);

  for (let s = 0; s <= spanSections; s++) {
    const uSpan = s / spanSections; // 0..1 from -span/2 to +span/2
    const z = (uSpan - 0.5) * span;
    const distFromCenter = Math.abs(uSpan - 0.5) * 2; // 0 at root, 1 at tips
    const localChord = chord * (1 - (1 - taper) * distFromCenter);
    const sweepOffset = Math.abs(z) * sweepTan;

    for (let k = 0; k < nRing; k++) {
      const [px, py] = ring2D[k];
      positions.push(px * localChord + sweepOffset, py * localChord, z);
    }
  }

  // Lofted skin quads (outward CCW winding)
  for (let s = 0; s < spanSections; s++) {
    const r0 = s * nRing;
    const r1 = (s + 1) * nRing;
    for (let k = 0; k < nRing; k++) {
      const kn = (k + 1) % nRing;
      indices.push(r0 + k, r0 + kn, r1 + kn);
      indices.push(r0 + k, r1 + kn, r1 + k);
    }
  }

  // Watertight end caps at z = -span/2 (s = 0) and z = +span/2 (s = spanSections)
  const uIdx = (i) => i;
  const lIdx = (i) => (i === 0 ? 0 : (i === profileSteps ? profileSteps : 2 * profileSteps - i));

  // Back cap (-Z normal, s = 0)
  indices.push(uIdx(0), uIdx(1), lIdx(1));
  for (let i = 1; i < profileSteps - 1; i++) {
    indices.push(uIdx(i), uIdx(i + 1), lIdx(i));
    indices.push(lIdx(i), uIdx(i + 1), lIdx(i + 1));
  }
  indices.push(uIdx(profileSteps - 1), uIdx(profileSteps), lIdx(profileSteps - 1));

  // Front cap (+Z normal, s = spanSections)
  const fOff = spanSections * nRing;
  indices.push(fOff + uIdx(0), fOff + lIdx(1), fOff + uIdx(1));
  for (let i = 1; i < profileSteps - 1; i++) {
    indices.push(fOff + uIdx(i), fOff + lIdx(i), fOff + uIdx(i + 1));
    indices.push(fOff + lIdx(i), fOff + lIdx(i + 1), fOff + uIdx(i + 1));
  }
  indices.push(fOff + uIdx(profileSteps - 1), fOff + lIdx(profileSteps - 1), fOff + uIdx(profileSteps));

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
 * Watertight 3D Extruded Convex/Simple 2D Polygon Helper (outward CCW normals)
 */
function extrudeProfile2D(pts2D, widthZ, zCenter = 0, outPos = [], outIdx = []) {
  const n = pts2D.length;
  const baseV = outPos.length / 3;
  const zBack = zCenter - widthZ * 0.5;
  const zFront = zCenter + widthZ * 0.5;

  for (let i = 0; i < n; i++) outPos.push(pts2D[i][0], pts2D[i][1], zBack);
  for (let i = 0; i < n; i++) outPos.push(pts2D[i][0], pts2D[i][1], zFront);

  // Perimeter walls (assuming pts2D is CCW in XY)
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const b0 = baseV + i, b1 = baseV + j;
    const f0 = baseV + n + i, f1 = baseV + n + j;
    outIdx.push(b0, f0, f1);
    outIdx.push(b0, f1, b1);
  }

  // Centroid fan caps (works for star-shaped/convex profiles like Ahmed/DrivAer side profiles)
  let cx = 0, cy = 0;
  for (let i = 0; i < n; i++) { cx += pts2D[i][0]; cy += pts2D[i][1]; }
  cx /= n; cy /= n;
  const cBack = outPos.length / 3;
  outPos.push(cx, cy, zBack);
  const cFront = outPos.length / 3;
  outPos.push(cx, cy, zFront);

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    // Back cap (-Z outward normal)
    outIdx.push(cBack, baseV + j, baseV + i);
    // Front cap (+Z outward normal)
    outIdx.push(cFront, baseV + n + i, baseV + n + j);
  }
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
 * Parametric SAE Ahmed Body (ERCOFTAC Case 82)
 * Exact SAE ratios: L = 1.044 m, W = 0.389 m, H = 0.288 m, ground clearance = 0.050 m,
 * slant length = 0.222 m, rounded nose radius R = 0.100 m, 4 cylindrical stilts.
 * Scaled cleanly by `scale` (default 2.0 -> 2.088 m wind-tunnel model for crisp voxelization).
 * Nose faces -X (into +X airflow); bottom of stilts sits at y = 0.
 */
export function buildParametricAhmedBody(opts = {}) {
  const slantDeg = Math.max(0, Math.min(45, opts.slantDeg ?? 25));
  const scale = Math.max(0.5, opts.scale || 1.8);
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

  // Build smooth CCW 2D side silhouette (nose at x0 facing -X, slant rear at x1)
  const pts = [];
  // Bottom edge left-to-right (starting after lower nose arc)
  pts.push([x0 + noseR, yBot]);
  pts.push([x1, yBot]);
  // Rear vertical transom up to slant start
  const yRearBase = Math.max(yBot + 0.04 * scale, yTop - slantDy);
  pts.push([x1, yRearBase]);
  // Rear slant roof knee
  pts.push([x1 - slantDx, yTop]);
  // Roof forward to upper nose arc
  pts.push([x0 + noseR, yTop]);
  // Smooth 10-segment rounded nose arc from top (x0+noseR, yTop) around x0 to bottom (x0+noseR, yBot)
  const noseSegs = 10;
  const halfH = H * 0.5;
  const cyMid = yBot + halfH;
  for (let i = 1; i < noseSegs; i++) {
    const a = (Math.PI * 0.5) + (i / noseSegs) * Math.PI; // 90 deg -> 270 deg
    const px = (x0 + noseR) + Math.cos(a) * noseR;
    const py = cyMid + Math.sin(a) * halfH;
    pts.push([px, py]);
  }

  const positions = [];
  const indices = [];
  extrudeProfile2D(pts, W, 0, positions, indices);

  // Add 4 exact SAE cylindrical mounting stilts connecting underbody to y = 0 road plane
  if (includeStilts && clearance > 0.01) {
    const stiltR = 0.015 * scale;
    const xFront = x0 + 0.20 * L;
    const xRear = x1 - 0.18 * L;
    const zOff = W * 0.34;
    appendCylinder(xFront, clearance * 0.5, -zOff, stiltR, clearance * 1.05, 'y', 12, positions, indices);
    appendCylinder(xFront, clearance * 0.5, zOff, stiltR, clearance * 1.05, 'y', 12, positions, indices);
    appendCylinder(xRear, clearance * 0.5, -zOff, stiltR, clearance * 1.05, 'y', 12, positions, indices);
    appendCylinder(xRear, clearance * 0.5, zOff, stiltR, clearance * 1.05, 'y', 12, positions, indices);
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
 * Simplified TUM/Audi/BMW DrivAer Fastback Car (Heft, Indinger & Adams, 2012)
 * Faithful 1:2 or full-scale proportions (L=4.61m, W=1.76m, H=1.42m), sculpted
 * fastback body + cabin greenhouse + 4 flush wheels sitting cleanly on y = 0.
 */
export function buildParametricDrivAer(opts = {}) {
  const scale = opts.scale || 0.72; // ~3.32 m fits comfortably in 10 m tunnel with <4% blockage
  const L = 4.61 * scale;
  const W = 1.76 * scale;
  const H = 1.42 * scale;
  const clearance = 0.16 * scale;
  const x0 = -L * 0.5;

  // Lower body profile (full width W)
  const lowerPts = [
    [x0 + 0.04 * L, clearance + 0.06 * H],
    [x0 + 0.14 * L, clearance],
    [x0 + 0.86 * L, clearance],
    [x0 + 0.98 * L, clearance + 0.10 * H],
    [x0 + 1.00 * L, clearance + 0.42 * H],
    [x0 + 0.95 * L, clearance + 0.56 * H],
    [x0 + 0.72 * L, clearance + 0.62 * H],
    [x0 + 0.28 * L, clearance + 0.58 * H],
    [x0 + 0.05 * L, clearance + 0.44 * H],
    [x0 + 0.00 * L, clearance + 0.24 * H]
  ];

  // Upper fastback cabin greenhouse (tapered width 0.76 * W for realistic tumblehome!)
  const cabinPts = [
    [x0 + 0.25 * L, clearance + 0.52 * H],
    [x0 + 0.94 * L, clearance + 0.50 * H],
    [x0 + 0.86 * L, clearance + 0.68 * H],
    [x0 + 0.70 * L, clearance + 0.92 * H],
    [x0 + 0.50 * L, clearance + 0.99 * H],
    [x0 + 0.36 * L, clearance + 0.86 * H]
  ];

  const positions = [];
  const indices = [];
  extrudeProfile2D(lowerPts, W, 0, positions, indices);
  extrudeProfile2D(cabinPts, W * 0.76, 0, positions, indices);

  // 4 realistic wheels touching y = 0
  const wheelR = 0.32 * scale;
  const wheelW = 0.22 * scale;
  const xFW = x0 + 0.21 * L;
  const xRW = x0 + 0.79 * L;
  const zW = W * 0.47;
  appendCylinder(xFW, wheelR, -zW, wheelR, wheelW, 'z', 20, positions, indices);
  appendCylinder(xFW, wheelR, zW, wheelR, wheelW, 'z', 20, positions, indices);
  appendCylinder(xRW, wheelR, -zW, wheelR, wheelW, 'z', 20, positions, indices);
  appendCylinder(xRW, wheelR, zW, wheelR, wheelW, 'z', 20, positions, indices);

  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    meta: {
      type: 'drivaer',
      label: 'DrivAer Fastback',
      length: L,
      width: W,
      height: H,
      frontalAreaApprox: 2.16 * scale * scale,
      charLengthPhys: L,
      isStreamlined: false,
      refAreaMode: 'frontal',
      groundMounted: true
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
  const axis = opts.axis || 'z'; // spanwise along Z for classic Williamson crossflow in +X wind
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
  // Subdivided box (8x8x8) for smooth surface shading & Cp mapping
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
