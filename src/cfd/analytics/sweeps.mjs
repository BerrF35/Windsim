/**
 * WindSim v3.0 — Parametric Polar Sweeps, A/B Design Comparison & Sandbox Aero-Polar Bridge
 */

export const SANDBOX_POLAR_STORAGE_KEY = 'windsim_cfd_aero_polar_v3';

/**
 * Compute A/B aerodynamic delta between a baseline saved run A and current run B,
 * including a 3D delta-Cp array when grid dimensions match.
 */
export function computeABDiff(runA, runB) {
  if (!runA || !runB) return null;
  const tA = runA.telemetry;
  const tB = runB.telemetry;
  const deltaCd = tB.cd - tA.cd;
  const deltaCdPct = Math.abs(tA.cd) > 1e-5 ? (deltaCd / Math.abs(tA.cd)) * 100 : 0;
  const deltaCl = tB.cl - tA.cl;
  const deltaLD = tB.ldRatio - tA.ldRatio;
  const deltaDragN = tB.dragN - tA.dragN;
  const deltaLiftN = tB.liftN - tA.liftN;

  let deltaCpField = null;
  if (
    runA.derived && runB.derived &&
    runA.derived.length === runB.derived.length
  ) {
    const N = runA.derived.length / 4;
    deltaCpField = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      deltaCpField[i] = runB.derived[i * 4 + 2] - runA.derived[i * 4 + 2];
    }
  }

  return {
    nameA: runA.label,
    nameB: runB.label,
    cdA: tA.cd,
    cdB: tB.cd,
    deltaCd,
    deltaCdPct,
    clA: tA.cl,
    clB: tB.cl,
    deltaCl,
    deltaLD,
    deltaDragN,
    deltaLiftN,
    deltaCpField
  };
}

/**
 * Publish a CFD-computed aerodynamic polar (or single operating point) into localStorage
 * so the 3D Aerodynamic Sandbox can launch an object driven by real CFD-solved CL(alpha)/CD(alpha)!
 */
export function publishAeroPolarToSandbox(payload) {
  try {
    const record = {
      version: 3,
      timestamp: Date.now(),
      label: payload.label || 'CFD Solved Model',
      meshType: payload.meshType || 'airfoil',
      refArea: payload.refArea || 0.5,
      charLength: payload.charLength || 1.0,
      reynolds: payload.reynolds || 1e5,
      cd0: payload.cd0 ?? 0.3,
      cl0: payload.cl0 ?? 0.0,
      polar: Array.isArray(payload.polar) ? payload.polar : []
    };
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SANDBOX_POLAR_STORAGE_KEY, JSON.stringify(record));
    }
    return record;
  } catch (_err) {
    return null;
  }
}

export function loadPublishedAeroPolar() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SANDBOX_POLAR_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_err) {
    return null;
  }
}
