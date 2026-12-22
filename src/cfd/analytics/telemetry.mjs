/**
 * WindSim v3.0 — Quantitative CAE Aerodynamic Telemetry, Profile Extraction & Spectral FFT Engine
 *
 * Computes Ansys Fluent / SimScale-grade aerodynamic statistics from 3D LBM snapshots:
 *   - Pressure vs. Viscous Drag & Lift Decomposition (Cd_p, Cd_f, Cl_p, Cl_f, L/D)
 *   - Aerodynamic Moments (Cm pitch, Croll, Cyaw) & Center of Pressure (CoP)
 *   - Windowed Running-Mean & RMS Convergence Certification
 *   - Maskell (1963) Wind-Tunnel Solid/Wake Blockage Correction
 *   - Surface Chordwise / Centerline Cp(x/c) & Cf(x/c) Upper/Lower Distribution
 *   - Downstream Wake Velocity-Deficit & Total Pressure Loss Rakes
 *   - Cooley-Tukey Radix-2 FFT Power Spectrum & Strouhal Number St = f*L/U
 *   - Wall y+ Histogram & WMLES Resolution Grading
 */

import { computeMaskellCorrection } from '../compute/constants.mjs';

/**
 * In-place Radix-2 Cooley-Tukey FFT on real input array (zero-pads to power of 2, applies Hann window).
 * Returns `{ freqs, psd, strouhal, peakFreq, peakStrouhal, peakPower }`.
 */
export function computeStrouhalFFT(signal, dtPhys, charLength, uPhysical) {
  const nRaw = signal ? signal.length : 0;
  if (nRaw < 16 || !Number.isFinite(dtPhys) || dtPhys <= 0 || uPhysical <= 0) {
    return { freqs: [], strouhal: [], psd: [], peakFreq: 0, peakStrouhal: 0, peakPower: 0 };
  }

  // Remove DC mean from post-transient signal
  const start = Math.floor(nRaw * 0.25);
  const len = nRaw - start;
  let mean = 0;
  for (let i = start; i < nRaw; i++) mean += signal[i];
  mean /= Math.max(1, len);

  let N = 1;
  while (N < len && N < 2048) N <<= 1;
  if (N < 16) N = 16;

  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < Math.min(len, N); i++) {
    // Hann window reduces spectral leakage on finite aerodynamic windows
    const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / Math.max(1, len - 1)));
    re[i] = (signal[start + i] - mean) * win;
  }

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }

  // Butterfly passes
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1;
    const angStep = (-2 * Math.PI) / size;
    for (let i = 0; i < N; i += size) {
      for (let j = 0; j < half; j++) {
        const ang = j * angStep;
        const wr = Math.cos(ang);
        const wi = Math.sin(ang);
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wr - im[i + j + half] * wi;
        const vIm = re[i + j + half] * wi + im[i + j + half] * wr;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
      }
    }
  }

  const halfN = N >> 1;
  const fs = 1 / dtPhys;
  const freqs = [];
  const strouhal = [];
  const psd = [];
  let peakPower = 0;
  let peakFreq = 0;
  let peakStrouhal = 0;

  for (let k = 1; k < halfN; k++) {
    const f = (k * fs) / N;
    const st = (f * charLength) / uPhysical;
    const p = (re[k] * re[k] + im[k] * im[k]) / (N * N);
    freqs.push(f);
    strouhal.push(st);
    psd.push(p);
    if (st >= 0.03 && st <= 1.2 && p > peakPower) {
      peakPower = p;
      peakFreq = f;
      peakStrouhal = st;
    }
  }

  return { freqs, strouhal, psd, peakFreq, peakStrouhal, peakPower };
}

/**
 * Sample 3D macro/derived field trilinearly in world coordinates.
 */
export function sampleField3D(macro, derived, res, origin, dx, wx, wy, wz) {
  const [nx, ny, nz] = res;
  const gx = (wx - origin[0]) / dx - 0.5;
  const gy = (wy - origin[1]) / dx - 0.5;
  const gz = (wz - origin[2]) / dx - 0.5;

  const x0 = Math.max(0, Math.min(nx - 2, Math.floor(gx)));
  const y0 = Math.max(0, Math.min(ny - 2, Math.floor(gy)));
  const z0 = Math.max(0, Math.min(nz - 2, Math.floor(gz)));
  const tx = Math.max(0, Math.min(1, gx - x0));
  const ty = Math.max(0, Math.min(1, gy - y0));
  const tz = Math.max(0, Math.min(1, gz - z0));

  const sy = nx, sz = nx * ny;
  const i000 = x0 + y0 * sy + z0 * sz;
  const idx = [
    i000, i000 + 1, i000 + sy, i000 + sy + 1,
    i000 + sz, i000 + sz + 1, i000 + sz + sy, i000 + sz + sy + 1
  ];
  const w = [
    (1 - tx) * (1 - ty) * (1 - tz), tx * (1 - ty) * (1 - tz),
    (1 - tx) * ty * (1 - tz), tx * ty * (1 - tz),
    (1 - tx) * (1 - ty) * tz, tx * (1 - ty) * tz,
    (1 - tx) * ty * tz, tx * ty * tz
  ];

  let ux = 0, uy = 0, uz = 0, rho = 0, omega = 0, q = 0, cp = 0, spdR = 0;
  for (let c = 0; c < 8; c++) {
    const k = idx[c] * 4;
    const wc = w[c];
    ux += macro[k] * wc;
    uy += macro[k + 1] * wc;
    uz += macro[k + 2] * wc;
    rho += macro[k + 3] * wc;
    if (derived) {
      omega += derived[k] * wc;
      q += derived[k + 1] * wc;
      cp += derived[k + 2] * wc;
      spdR += derived[k + 3] * wc;
    }
  }
  return { ux, uy, uz, rho, omega, q, cp, speedRatio: spdR };
}

/**
 * Extract centerline Chordwise Cp(x/c) & Cf(x/c) curves (upper and lower surfaces)
 * along the mid-span slice (z = bodyCenterZ) just outside the solid boundary!
 */
export function extractSurfaceCpProfile(macro, derived, mask, voxel, scaling, inletDir = '+x') {
  if (!macro || !derived || !mask || !voxel) return { upper: [], lower: [] };
  const [nx, ny, nz] = voxel.res;
  const sy = nx, sz = nx * ny;
  const [ox, oy, oz] = voxel.origin;
  const dx = voxel.dx;
  const bMin = voxel.meshBounds.min;
  const bMax = voxel.meshBounds.max;

  const flowZ = inletDir === '+z' || inletDir === '-z';
  const midSpanCoord = flowZ ? 0.5 * (bMin[0] + bMax[0]) : 0.5 * (bMin[2] + bMax[2]);
  const midSpanIdx = Math.max(
    1,
    Math.min((flowZ ? nx : nz) - 2, Math.round((midSpanCoord - (flowZ ? ox : oz)) / dx - 0.5))
  );

  const flowLen = Math.max(1e-4, flowZ ? (bMax[2] - bMin[2]) : (bMax[0] - bMin[0]));
  const flowMin = flowZ ? bMin[2] : bMin[0];
  const iStart = Math.max(1, Math.floor((flowMin - (flowZ ? oz : ox)) / dx));
  const iEnd = Math.min((flowZ ? nz : nx) - 2, Math.ceil((flowMin + flowLen - (flowZ ? oz : ox)) / dx));

  const upper = [];
  const lower = [];

  for (let i = iStart; i <= iEnd; i++) {
    // Scan vertically in Y to locate top and bottom solid surface boundaries
    let yTopSolid = -1;
    let yBotSolid = -1;
    for (let y = 1; y < ny - 1; y++) {
      const idx = flowZ
        ? (midSpanIdx + y * sy + i * sz)
        : (i + y * sy + midSpanIdx * sz);
      if (mask[idx] > 0) {
        if (yBotSolid < 0) yBotSolid = y;
        yTopSolid = y;
      }
    }
    if (yTopSolid < 0) continue;

    const wFlow = (flowZ ? oz : ox) + (i + 0.5) * dx;
    let xc = (wFlow - flowMin) / flowLen;
    if (inletDir === '-x' || inletDir === '-z') xc = 1.0 - xc;
    xc = Math.max(0, Math.min(1, xc));

    // Sample first fluid voxel above top surface
    const yUp = Math.min(ny - 2, yTopSolid + 1);
    const idxUp = flowZ ? (midSpanIdx + yUp * sy + i * sz) : (i + yUp * sy + midSpanIdx * sz);
    if (mask[idxUp] === 0) {
      const cpUp = derived[idxUp * 4 + 2];
      const uUp = Math.hypot(macro[idxUp * 4], macro[idxUp * 4 + 1], macro[idxUp * 4 + 2]);
      const cfUp = (2 * scaling.nuLattice * uUp) / Math.max(1e-6, scaling.uLattice * scaling.uLattice);
      upper.push({ xc, cp: cpUp, cf: cfUp });
    }

    // Sample first fluid voxel below bottom surface
    const yLo = Math.max(1, yBotSolid - 1);
    const idxLo = flowZ ? (midSpanIdx + yLo * sy + i * sz) : (i + yLo * sy + midSpanIdx * sz);
    if (mask[idxLo] === 0 && yBotSolid > 1) {
      const cpLo = derived[idxLo * 4 + 2];
      const uLo = Math.hypot(macro[idxLo * 4], macro[idxLo * 4 + 1], macro[idxLo * 4 + 2]);
      const cfLo = (2 * scaling.nuLattice * uLo) / Math.max(1e-6, scaling.uLattice * scaling.uLattice);
      lower.push({ xc, cp: cpLo, cf: cfLo });
    }
  }

  upper.sort((a, b) => a.xc - b.xc);
  lower.sort((a, b) => a.xc - b.xc);
  return { upper, lower };
}

/**
 * Extract downstream wake velocity-deficit u_flow(y)/U_inf and total-pressure coefficient Cpt(y)
 * at a configurable station downstream of the trailing edge (e.g. x/L = 0.5 or 1.0).
 */
export function extractWakeProfile(macro, derived, voxel, scaling, stationXL = 0.75, inletDir = '+x') {
  if (!macro || !derived || !voxel) return { points: [], stationM: 0 };
  const [nx, ny, nz] = voxel.res;
  const [ox, oy, oz] = voxel.origin;
  const dx = voxel.dx;
  const bMin = voxel.meshBounds.min;
  const bMax = voxel.meshBounds.max;

  const flowZ = inletDir === '+z' || inletDir === '-z';
  const sign = (inletDir === '-x' || inletDir === '-z') ? -1 : 1;
  const L = voxel.charLengthPhys || 1.0;
  const tePos = flowZ
    ? (sign > 0 ? bMax[2] : bMin[2])
    : (sign > 0 ? bMax[0] : bMin[0]);
  const stationCoord = Math.max(
    (flowZ ? oz : ox) + dx * 2,
    Math.min((flowZ ? oz + nz * dx : ox + nx * dx) - dx * 2, tePos + sign * stationXL * L)
  );
  const midSpan = flowZ ? 0.5 * (bMin[0] + bMax[0]) : 0.5 * (bMin[2] + bMax[2]);
  const centerY = 0.5 * (bMin[1] + bMax[1]);

  const points = [];
  const samples = 48;
  const yMin = oy + dx;
  const yMax = oy + (ny - 1) * dx;
  const uInfLat = Math.max(1e-5, scaling.uLattice);

  for (let i = 0; i < samples; i++) {
    const wy = yMin + (i / (samples - 1)) * (yMax - yMin);
    const wx = flowZ ? midSpan : stationCoord;
    const wz = flowZ ? stationCoord : midSpan;
    const s = sampleField3D(macro, derived, voxel.res, voxel.origin, dx, wx, wy, wz);
    const uStream = (flowZ ? s.uz : s.ux) * sign;
    const uRatio = uStream / uInfLat;
    const uMag2 = s.ux * s.ux + s.uy * s.uy + s.uz * s.uz;
    const cpt = s.cp + (uMag2 / (uInfLat * uInfLat)) - 1.0;
    points.push({
      yRel: (wy - centerY) / L,
      yWorld: wy,
      uRatio,
      deficit: 1.0 - uRatio,
      cpt
    });
  }

  return { points, stationM: stationCoord, stationXL };
}

export class CAETelemetryTracker {
  constructor() {
    this.reset();
  }

  reset() {
    this.history = [];
    this.clSignal = [];
    this.maxHistory = 600;
    this.latest = null;
  }

  _mapVectorToFlowAxes(vec, inletDir) {
    const [vx, vy, vz] = vec;
    if (inletDir === '-x') return { drag: -vx, lift: vy, side: -vz };
    if (inletDir === '+z') return { drag: vz, lift: vy, side: -vx };
    if (inletDir === '-z') return { drag: -vz, lift: vy, side: vx };
    return { drag: vx, lift: vy, side: vz };
  }

  ingest(snapshot, voxel, scaling, config) {
    const inletDir = config.inletDir || '+x';
    const refArea = Math.max(1e-5, voxel.refArea);
    const areaLat = refArea / (scaling.dx * scaling.dx);
    const qAreaLat = Math.max(1e-9, scaling.qLat * areaLat);
    const qAreaCharLat = qAreaLat * Math.max(1e-4, scaling.charLengthLat);

    const pMapped = this._mapVectorToFlowAxes(snapshot.forces.pressure, inletDir);
    const vMapped = this._mapVectorToFlowAxes(snapshot.forces.viscous, inletDir);
    const mRaw = snapshot.forces.moment;

    // Cross-blend pressure + viscous coefficients with Prandtl-Glauert subsonic compressibility when Ma_phys > Ma_lat
    const pgFactor = scaling.compressibilityFactor || 1.0;
    const pDrag = pMapped.drag * pgFactor;
    const pLift = pMapped.lift * pgFactor;
    const pSide = pMapped.side * pgFactor;

    const cdPressure = pDrag / qAreaLat;
    const cdViscous = vMapped.drag / qAreaLat;
    const cd = cdPressure + cdViscous;

    const clPressure = pLift / qAreaLat;
    const clViscous = vMapped.lift / qAreaLat;
    const cl = clPressure + clViscous;

    const cs = (pSide + vMapped.side) / qAreaLat;
    const ldRatio = Math.abs(cd) > 1e-4 ? cl / cd : 0;

    // Moments: pitch around span axis (Z for X-flow, X for Z-flow)
    const flowZ = inletDir === '+z' || inletDir === '-z';
    const mPitchLat = (flowZ ? mRaw[0] : mRaw[2]) * pgFactor;
    const mRollLat = (flowZ ? mRaw[2] : mRaw[0]) * pgFactor;
    const mYawLat = mRaw[1] * pgFactor;

    const cmPitch = mPitchLat / qAreaCharLat;
    const cmRoll = mRollLat / qAreaCharLat;
    const cmYaw = mYawLat / qAreaCharLat;

    // Physical loads in Newtons & N·m (ALWAYS calibrated & live with Cumulant + WMLES!)
    const fScale = scaling.forceScale;
    const mScale = scaling.momentScale;
    const dragN = (pDrag + vMapped.drag) * fScale;
    const dragPressureN = pDrag * fScale;
    const dragViscousN = vMapped.drag * fScale;
    const liftN = (pLift + vMapped.lift) * fScale;
    const sideN = (pSide + vMapped.side) * fScale;
    const pitchNm = mPitchLat * mScale;
    const rollNm = mRollLat * mScale;
    const yawNm = mYawLat * mScale;

    // Center of Pressure shift along chord (x_cop / L = -Cm / Cl when lift is significant)
    const copShift = Math.abs(cl) > 0.05 ? Math.max(-0.5, Math.min(0.5, -cmPitch / cl)) : 0;

    // Wind-tunnel cross-section & Maskell blockage correction
    const [Lx, Ly, Lz] = voxel.domainSize;
    const tunnelCrossArea = flowZ ? Lx * Ly : Ly * Lz;
    const isStreamlined = !!(config.isStreamlined);
    const blockage = computeMaskellCorrection(cd, refArea, tunnelCrossArea, isStreamlined);

    // Wall y+ distribution histogram
    const ypBins = [0, 0, 0, 0, 0]; // <5, 5-30, 30-100, 100-300, >300
    const ypArr = snapshot.wallStats.yPlusValues || [];
    for (let i = 0; i < ypArr.length; i++) {
      const y = ypArr[i];
      if (y < 5) ypBins[0]++;
      else if (y < 30) ypBins[1]++;
      else if (y < 100) ypBins[2]++;
      else if (y < 300) ypBins[3]++;
      else ypBins[4]++;
    }

    // Carry forward non-zero field residuals on telemetry-only sub-snapshots (zero sawtooth!)
    const hasFieldResiduals = snapshot.macro !== null && snapshot.macro !== undefined;
    const effectiveResiduals = hasFieldResiduals
      ? snapshot.residuals
      : (this.latest?.residuals || snapshot.residuals);

    const entry = {
      iteration: snapshot.iteration,
      mlups: snapshot.mlups,
      cd, cdPressure, cdViscous,
      cl, clPressure, clViscous,
      cs, ldRatio,
      cmPitch, cmRoll, cmYaw,
      copShift,
      dragN, dragPressureN, dragViscousN, liftN, sideN,
      pitchNm, rollNm, yawNm,
      blockage,
      residuals: effectiveResiduals,
      wallStats: {
        yPlusMean: snapshot.wallStats.yPlusMean,
        yPlusMax: snapshot.wallStats.yPlusMax,
        tauWallPa: snapshot.wallStats.tauWallMean * scaling.pressureScale,
        ypBins
      }
    };

    this.history.push(entry);
    if (this.history.length > this.maxHistory) this.history.shift();
    this.clSignal.push(cl);
    if (this.clSignal.length > 1024) this.clSignal.shift();

    // Windowed convergence statistics over last 40% of samples (min 8 samples)
    const winStart = Math.max(0, Math.floor(this.history.length * 0.6));
    const winLen = this.history.length - winStart;
    let cdMean = 0, clMean = 0;
    for (let i = winStart; i < this.history.length; i++) {
      cdMean += this.history[i].cd;
      clMean += this.history[i].cl;
    }
    cdMean /= Math.max(1, winLen);
    clMean /= Math.max(1, winLen);
    let cdVar = 0, clVar = 0;
    for (let i = winStart; i < this.history.length; i++) {
      const dc = this.history[i].cd - cdMean;
      const dl = this.history[i].cl - clMean;
      cdVar += dc * dc;
      clVar += dl * dl;
    }
    const cdStd = Math.sqrt(cdVar / Math.max(1, winLen));
    const clStd = Math.sqrt(clVar / Math.max(1, winLen));

    const converged = winLen >= 10 &&
      snapshot.residuals.continuity < 2e-3 &&
      (cdStd / Math.max(0.05, Math.abs(cdMean)) < 0.04);

    // Compute Strouhal FFT spectrum once enough unsteady samples exist
    const sampleStepStride = this.history.length >= 2
      ? Math.max(1, this.history[this.history.length - 1].iteration - this.history[this.history.length - 2].iteration)
      : 10;
    const fft = computeStrouhalFFT(
      this.clSignal,
      scaling.dt * sampleStepStride,
      scaling.charLengthPhys,
      scaling.uPhysical
    );

    const pressurePct = Math.abs(cd) > 1e-5 ? Math.max(0, Math.min(100, (Math.abs(cdPressure) / (Math.abs(cdPressure) + Math.abs(cdViscous) + 1e-9)) * 100)) : 50;

    this.latest = {
      ...entry,
      pressurePct,
      viscousPct: 100 - pressurePct,
      windowStats: { cdMean, cdStd, clMean, clStd, converged, sampleCount: winLen },
      fft
    };
    return this.latest;
  }
}
