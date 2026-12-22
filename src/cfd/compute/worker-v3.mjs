/**
 * WindSim v3.0 — Tier 3 CPU Web Worker Wrapper (ESM Worker)
 * Runs the SoA D3Q27 Cumulant + WALE + Spalding WMLES + Bouzidi + 2:1 AMR solver off-thread
 * whenever WebGPU is unavailable or disabled.
 */

import { CPULBMSolverV3 } from './cpu-solver.mjs';

const solver = new CPULBMSolverV3();

self.onmessage = (event) => {
  const { id, type, payload } = event.data || {};
  try {
    if (type === 'init') {
      const info = solver.init(payload.config, payload.voxelResult, payload.amrFineData || null);
      self.postMessage({ id, ok: true, info });
      return;
    }
    if (type === 'step') {
      const res = solver.step(payload.subSteps || 4);
      self.postMessage({ id, ok: true, result: res });
      return;
    }
    if (type === 'readSnapshot') {
      const snap = solver.readSnapshot(payload.includeFullFields !== false);
      const transfers = [];
      if (snap.macro) transfers.push(snap.macro.buffer);
      if (snap.derived) transfers.push(snap.derived.buffer);
      self.postMessage({ id, ok: true, snapshot: snap }, transfers);
      return;
    }
    if (type === 'dispose') {
      solver.dispose();
      self.postMessage({ id, ok: true });
      return;
    }
    self.postMessage({ id, ok: false, error: `Unknown message type: ${type}` });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
