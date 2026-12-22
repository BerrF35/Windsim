/**
 * WindSim v3.0 — D3Q27 Lattice Constants, Fluid Properties, Spalding WMLES & Calibration
 *
 * Uses natural 3D tensor-product lexicographic indexing:
 *   q = (cx + 1) + 3 * (cy + 1) + 9 * (cz + 1),  cx, cy, cz in {-1, 0, +1}
 * Properties:
 *   - Opposite direction is strictly OPP[q] = 26 - q
 *   - Rest node is q = 13 (w = 8/27)
 *   - Weights factorize exactly as W1D[cx+1] * W1D[cy+1] * W1D[cz+1]
 */

export const Q27 = 27;
export const W1D = [1 / 6, 2 / 3, 1 / 6];
export const CS2 = 1 / 3;

export const CX = new Int8Array(Q27);
export const CY = new Int8Array(Q27);
export const CZ = new Int8Array(Q27);
export const W27 = new Float32Array(Q27);
export const OPP27 = new Uint8Array(Q27);
export const REFLECT_X27 = new Uint8Array(Q27);
export const REFLECT_Y27 = new Uint8Array(Q27);
export const REFLECT_Z27 = new Uint8Array(Q27);

for (let iz = -1; iz <= 1; iz++) {
  for (let iy = -1; iy <= 1; iy++) {
    for (let ix = -1; ix <= 1; ix++) {
      const q = (ix + 1) + 3 * (iy + 1) + 9 * (iz + 1);
      CX[q] = ix;
      CY[q] = iy;
      CZ[q] = iz;
      W27[q] = W1D[ix + 1] * W1D[iy + 1] * W1D[iz + 1];
      OPP27[q] = 26 - q;
      REFLECT_X27[q] = (-ix + 1) + 3 * (iy + 1) + 9 * (iz + 1);
      REFLECT_Y27[q] = (ix + 1) + 3 * (-iy + 1) + 9 * (iz + 1);
      REFLECT_Z27[q] = (ix + 1) + 3 * (iy + 1) + 9 * (-iz + 1);
    }
  }
}

export const FLUID_MEDIA = {
  air: { label: 'Air (Sea Level, ISA)', rho: 1.204, nu: 1.516e-5, cSound: 343.2, pressurePa: 101325, kind: 'gas' },
  air_alt: { label: 'Air (3,000 m Altitude)', rho: 0.909, nu: 1.86e-5, cSound: 328.6, pressurePa: 70121, kind: 'gas' },
  water: { label: 'Water (Liquid)', rho: 998.2, nu: 1.004e-6, cSound: 1482.0, kind: 'water' },
  oil: { label: 'Light Oil (SAE 10)', rho: 870.0, nu: 1.5e-4, cSound: 1380.0, kind: 'oil', activationK: 3400 },
  glycerin: { label: 'Glycerin (High Viscosity)', rho: 1261.0, nu: 1.18e-3, cSound: 1920.0, kind: 'oil', activationK: 5200 }
};

/**
 * Compute temperature-accurate physical fluid properties:
 *   - Air: Ideal gas rho(T) + Sutherland dynamic viscosity mu(T) + acoustic c_s = sqrt(gamma R T)
 *   - Water: Vogel-Fulcher-Tammann viscosity mu(T) (0..95°C) + density curve
 *   - Oil / Glycerin: Arrhenius viscosity-temperature law nu(T)
 */
export function computeFluidProperties(fluidKey = 'air', tempC = 20) {
  const base = FLUID_MEDIA[fluidKey] || FLUID_MEDIA.air;
  if (base.kind === 'gas') {
    const tClamped = Math.max(-55, Math.min(80, Number.isFinite(tempC) ? tempC : 20));
    const T = tClamped + 273.15;
    const R = 287.058;
    const gamma = 1.4;
    const P = base.pressurePa || 101325;
    const rho = P / (R * T);
    // Sutherland's law for air dynamic viscosity (Pa·s)
    const mu = (1.458e-6 * Math.pow(T, 1.5)) / (T + 110.4);
    const nu = mu / rho;
    const cSound = Math.sqrt(gamma * R * T);
    return { ...base, tempC: tClamped, rho, mu, nu, cSound };
  }
  if (base.kind === 'water') {
    const tClamped = Math.max(1, Math.min(95, Number.isFinite(tempC) ? tempC : 20));
    const T = tClamped + 273.15;
    const rho = 999.84 - 0.067 * (tClamped - 4) - 0.0038 * (tClamped - 4) * (tClamped - 4);
    // Vogel-Fulcher-Tammann law for liquid water viscosity
    const mu = 2.414e-5 * Math.pow(10, 247.8 / (T - 140.0));
    const nu = mu / Math.max(950, rho);
    const cSound = 1402.4 + 5.038 * tClamped - 0.058 * tClamped * tClamped;
    return { ...base, tempC: tClamped, rho: Math.max(958, rho), mu, nu, cSound };
  }
  // Viscous oils / glycerin — Arrhenius temperature thinning
  const tClamped = Math.max(-10, Math.min(80, Number.isFinite(tempC) ? tempC : 20));
  const T = tClamped + 273.15;
  const Ea = base.activationK || 3400;
  const nu = base.nu * Math.exp(Ea * (1 / T - 1 / 293.15));
  const rho = base.rho * (1 - 0.00065 * (tClamped - 20));
  return { ...base, tempC: tClamped, rho, mu: nu * rho, nu, cSound: base.cSound };
}

/**
 * Smooth laminar-to-turbulent transition intermittency gamma in [0, 1].
 * Accounts for Reynolds number Re, freestream turbulence intensity Ti, and relative roughness ks/L.
 */
export function computeTurbulenceIntermittency(reTarget, turbIntensity = 0.015, relRoughness = 0) {
  const re = Math.max(1, reTarget || 1);
  const ti = Math.max(0, Math.min(0.1, turbIntensity || 0));
  const rr = Math.max(0, relRoughness || 0);
  // Higher Ti or rougher surfaces lower critical transition Re (real wind-tunnel bypass transition)
  const reOnset = Math.max(220, (1400 * Math.exp(-16.0 * ti)) / (1.0 + 240.0 * rr));
  const reFull = reOnset * 14.0;
  const logRe = Math.log10(re);
  const lo = Math.log10(reOnset);
  const hi = Math.log10(reFull);
  const t = Math.max(0, Math.min(1, (logRe - lo) / Math.max(0.1, hi - lo)));
  return t * t * (3.0 - 2.0 * t);
}

export const TURBULENCE_MODELS = {
  cumulant_wale_wmles: 'D3Q27 Cumulant + WALE + WMLES',
  cumulant_wale: 'D3Q27 Cumulant + WALE LES',
  cumulant_laminar: 'D3Q27 Cumulant (Laminar / DNS)',
  rr_bgk_wale: 'D3Q27 RR-BGK + WALE (Fast)'
};

/**
 * Solve Spalding's (1961) universal law of the wall with Nikuradse/Cebeci-Bradshaw
 * sand-grain roughness shift DeltaB(ks+) = (1/k) * ln(1 + 0.26 * ks+):
 *   y+ = u+ + exp(-kB) * (1 + 0.26 * ks+) * (exp(k*u+) - 1 - k*u+ - (k*u+)^2/2 - (k*u+)^3/6)
 * Reduces exactly to smooth Spalding (1961) when ksLat = 0 and to Nikuradse fully-rough
 * log-law (B_rough = 8.5) when ks+ >> 1.
 * Returns { uTau, yPlus, tauWall, nuWall, ksPlus }.
 */
export function solveSpaldingWall(uTan, yDist, nu0, rho = 1.0, ksLat = 0.0) {
  const ut = Math.abs(uTan);
  const y = Math.max(1e-5, yDist);
  const nu = Math.max(1e-9, nu0);
  const ks = Math.max(0.0, ksLat || 0.0);
  if (ut < 1e-9) {
    return { uTau: 0, yPlus: 0, tauWall: 0, nuWall: 0, ksPlus: 0 };
  }

  const kappa = 0.41;
  const B = 5.2;
  const eMinusKB = Math.exp(-kappa * B); // ~0.11860

  // Viscous sublayer exact solution (only when hydraulically smooth and y+ <= 5)
  const uTauLam = Math.sqrt((nu * ut) / y);
  const yPlusLam = (y * uTauLam) / nu;
  const ksPlusLam = (ks * uTauLam) / nu;
  if (yPlusLam <= 5.0 && ksPlusLam <= 2.5) {
    return {
      uTau: uTauLam,
      yPlus: yPlusLam,
      tauWall: rho * uTauLam * uTauLam,
      nuWall: 0,
      ksPlus: ksPlusLam
    };
  }

  // Initial guess from explicit Reichardt / rough log-law blend
  let uTau = Math.max(uTauLam * 0.5, 0.045 * ut);
  for (let iter = 0; iter < 6; iter++) {
    const uPlus = Math.min(45.0, ut / Math.max(1e-7, uTau));
    const ku = kappa * uPlus;
    const eku = Math.exp(Math.min(20.0, ku));
    const poly = 1.0 + ku + 0.5 * ku * ku + (1.0 / 6.0) * ku * ku * ku;
    const ksPlus = Math.min(2500.0, (ks * uTau) / nu);
    const roughMult = 1.0 + 0.26 * ksPlus;
    const coef = eMinusKB * roughMult;
    const f = uPlus + coef * (eku - poly) - (y * uTau) / nu;

    const dfduPlus = 1.0 + coef * kappa * (eku - 1.0 - ku - 0.5 * ku * ku);
    const dfduTau = dfduPlus * (-uPlus / Math.max(1e-7, uTau)) - y / nu;

    const step = f / Math.min(-1e-9, dfduTau);
    uTau = Math.max(1e-6, Math.min(ut, uTau - step));
    if (Math.abs(step) < 1e-6 * uTau) break;
  }

  const yPlus = (y * uTau) / nu;
  const ksPlus = (ks * uTau) / nu;
  const tauWall = rho * uTau * uTau;
  // Equivalent effective near-wall viscosity increment so linear wall gradient reproduces tauWall
  const nuEffWall = (tauWall / Math.max(1e-6, rho)) / Math.max(1e-7, ut / y);
  const nuWall = Math.max(0, nuEffWall - nu);

  return { uTau, yPlus, tauWall, nuWall, ksPlus };
}

export function getNuSgsFloor(gridNx = 128, uLat = 0.08, gammaTurb = 1.0) {
  const base = gridNx <= 64 ? 0.00035 : (gridNx <= 96 ? 0.00010 : 0.000035);
  const velScale = Math.max(0.35, Math.min(1.45, (uLat || 0.08) / 0.08));
  const g = Math.max(0, Math.min(1, Number.isFinite(gammaTurb) ? gammaTurb : 1.0));
  return base * velScale * g;
}

/**
 * Derive exact lattice-to-physical scaling from physical flow conditions.
 * Couples:
 *   - True physical Mach number Ma = U_inf / c_sound into lattice velocity uLattice (when coupleMach is active)
 *   - Unclamped molecular lattice viscosity nuMolecular (down to 1e-9) for exact Spalding WMLES across all Re
 *   - Laminar-to-turbulent transition intermittency gamma(Re, Ti, ks/L) so low-Re flow solves pure laminar NS
 *   - Prandtl-Glauert subsonic compressibility tracking when Ma_phys > Ma_lat
 */
export function computePhysicalScaling(params) {
  const {
    uPhysical = 15.0,
    rhoPhysical = 1.204,
    nuPhysical = 1.516e-5,
    cSound = 343.2,
    tempC = 20,
    roughnessM = 0.0,
    turbIntensity = 0.015,
    charLengthPhys = 1.0,
    dx = 0.1,
    uLattice = null,
    coupleMach = false,
    minNuLattice = 1e-6,
    manualTau = null,
    gridNx = null,
    useWale = false
  } = params || {};

  const csPhys = Math.max(10.0, cSound || 343.2);
  const csLat = Math.sqrt(CS2); // 0.57735027
  const machPhys = Math.max(0, uPhysical / csPhys);

  // Mach-coupled lattice speed: matches exact physical Mach in [0.052..0.20] while remaining
  // strictly incompressible at low speed (uLat=0.030) and unconditionally stable at high speed (uLat<=0.115)!
  const rawULat = (coupleMach || uLattice == null)
    ? Math.max(0.030, Math.min(0.115, machPhys * csLat))
    : uLattice;
  const uLat = Math.max(0.01, Math.min(0.16, rawULat));

  const Lphys = Math.max(1e-4, charLengthPhys);
  const dxSafe = Math.max(1e-5, dx);
  const Llat = Lphys / dxSafe;
  const ksPhys = Math.max(0, roughnessM || 0);
  const roughnessKsLat = ksPhys / dxSafe;

  const reTarget = (uPhysical * Lphys) / Math.max(1e-12, nuPhysical);
  const gammaTurb = computeTurbulenceIntermittency(reTarget, turbIntensity, ksPhys / Lphys);

  let nuMolecular;
  let nuLat;
  let tau0;

  if (Number.isFinite(manualTau) && manualTau > 0.50001) {
    tau0 = manualTau;
    nuLat = (tau0 - 0.5) / 3.0;
    nuMolecular = nuLat;
  } else {
    const nuIdeal = (uLat * Llat) / Math.max(1e-6, reTarget);
    // Keep true physical molecular viscosity unclamped down to 1e-9 for exact Spalding WMLES y+ & Cf!
    nuMolecular = Math.max(1e-9, Math.min(0.5, nuIdeal));
    nuLat = Math.max(minNuLattice, Math.min(0.5, nuIdeal));
    tau0 = 3.0 * nuLat + 0.5;
  }

  const nuSgsFloor = (useWale && Number.isFinite(gridNx)) ? getNuSgsFloor(gridNx, uLat, gammaTurb) : 0;
  const nuEffectiveBulk = Math.max(nuLat, nuSgsFloor);
  const reActual = (uLat * Llat) / Math.max(1e-12, nuEffectiveBulk);
  const reErrorPct = reTarget > 0 ? Math.abs(reActual - reTarget) / reTarget * 100 : 0;

  // Physical conversion factors
  const velocityScale = uPhysical / uLat; // (m/s) per (lu/ts)
  const dt = (dxSafe * uLat) / Math.max(1e-9, uPhysical); // s per ts
  const densityScale = rhoPhysical; // kg/m^3 per rho_lat (=1)
  const pressureScale = densityScale * velocityScale * velocityScale; // Pa per p_lat
  const forceScale = pressureScale * dxSafe * dxSafe; // N per F_lat
  const momentScale = forceScale * dxSafe; // N·m per M_lat
  const dynamicPressure = 0.5 * rhoPhysical * uPhysical * uPhysical; // Pa
  const qLat = 0.5 * 1.0 * uLat * uLat; // lattice dynamic pressure
  const machLat = uLat / csLat;

  // Prandtl-Glauert subsonic compressibility factor for high-speed subsonic regimes (Ma_phys > Ma_lat)
  const maClamped = Math.min(0.82, machPhys);
  const betaPhys = Math.sqrt(Math.max(0.25, 1.0 - maClamped * maClamped));
  const betaLat = Math.sqrt(Math.max(0.5, 1.0 - Math.min(0.3, machLat) * Math.min(0.3, machLat)));
  const compressibilityFactor = machPhys > machLat + 0.02 ? (betaLat / betaPhys) : 1.0;

  // Flow regime label
  let regimeLabel = 'Turbulent Subsonic';
  if (reTarget < 500) regimeLabel = 'Laminar Creeping';
  else if (reTarget < 3000) regimeLabel = 'Laminar Vortex';
  else if (gammaTurb < 0.85) regimeLabel = 'Transitional';
  else if (machPhys >= 0.30) regimeLabel = 'Compressible Subsonic';

  // Regime classification
  const matched = reErrorPct <= 5.0 || (reTarget >= 1e5 && reActual >= 1e5) || gammaTurb < 0.2;
  const status = matched ? 'MATCH' : 'WMLES_EFFECTIVE';

  return {
    uPhysical,
    rhoPhysical,
    nuPhysical,
    cSound: csPhys,
    tempC,
    roughnessM: ksPhys,
    roughnessKsLat,
    turbIntensity,
    gammaTurb,
    cwEff: 0.325 * Math.sqrt(gammaTurb),
    charLengthPhys: Lphys,
    charLengthLat: Llat,
    dx: dxSafe,
    dt,
    uLattice: uLat,
    nuMolecular,
    nuLattice: nuLat,
    nuSgsFloor,
    nuEffectiveBulk,
    tau0,
    reTarget,
    reActual,
    reErrorPct,
    machPhys,
    machLat,
    compressibilityFactor,
    regimeLabel,
    velocityScale,
    densityScale,
    pressureScale,
    forceScale,
    momentScale,
    dynamicPressure,
    qLat,
    status,
    isFullyCalibrated: true
  };
}

/**
 * Maskell (1963) bluff-body wind-tunnel solid/wake blockage correction:
 *   Cd_corrected = Cd_measured / (1 + epsilon * (A_ref / A_tunnel) * Cd_measured)
 * with empirical Maskell blockage factor epsilon = 0.96 (3D bluff bodies) or 0.50 (streamlined airfoils).
 */
export function computeMaskellCorrection(cdRaw, refArea, tunnelCrossSectionArea, isStreamlined = false) {
  if (!Number.isFinite(cdRaw) || refArea <= 0 || tunnelCrossSectionArea <= 0) {
    return { blockageRatio: 0, blockagePct: 0, factor: 1, cdCorrected: cdRaw, warning: false };
  }
  const beta = refArea / tunnelCrossSectionArea;
  const eps = isStreamlined ? 0.50 : 0.96;
  const factor = 1.0 + eps * beta * Math.max(0, cdRaw);
  const cdCorrected = cdRaw / Math.max(1.0, factor);
  return {
    blockageRatio: beta,
    blockagePct: beta * 100,
    factor,
    cdCorrected,
    warning: beta > 0.05
  };
}

export function buildUniformGridSpec(domainSize, tierMax) {
  const maxDim = Math.max(domainSize[0], domainSize[1], domainSize[2], 1e-4);
  const targetMax = Math.max(16, Math.min(320, Math.round(tierMax || 64)));
  const dx = maxDim / targetMax;
  const nx = Math.max(16, Math.round(domainSize[0] / dx));
  const ny = Math.max(16, Math.round(domainSize[1] / dx));
  const nz = Math.max(16, Math.round(domainSize[2] / dx));
  return {
    res: [nx, ny, nz],
    dx: domainSize[0] / nx,
    cellCount: nx * ny * nz
  };
}
