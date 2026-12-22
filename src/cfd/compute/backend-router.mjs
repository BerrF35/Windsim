/**
 * WindSim v3.0 — Hardware Compute Backend Router (Tier 1 WebGPU -> Tier 3 CPU SoA Worker)
 *
 * Exposes a single uniform async interface to the CFD Lab UI & sweep runner:
 *   init(config, voxelResult, amrFineData)
 *   step(subSteps)
 *   readSnapshot(includeFullFields)
 *   dispose()
 */

import { WebGPULBMSolver, probeWebGPU } from './webgpu-solver.mjs';

class WorkerClient {
  constructor() {
    this.worker = new Worker(new URL('./worker-v3.mjs', import.meta.url), { type: 'module' });
    this._nextId = 1;
    this._pending = new Map();
    this.worker.onmessage = (e) => {
      const msg = e.data || {};
      const slot = this._pending.get(msg.id);
      if (!slot) return;
      this._pending.delete(msg.id);
      if (msg.ok) slot.resolve(msg);
      else slot.reject(new Error(msg.error || 'CPU Worker solver error'));
    };
    this.worker.onerror = (err) => {
      this._pending.forEach((slot) => slot.reject(new Error(err.message || 'Worker crashed')));
      this._pending.clear();
    };
  }

  _call(type, payload = {}) {
    const id = this._nextId++;
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, type, payload });
    });
  }

  async init(config, voxelResult, amrFineData) {
    const res = await this._call('init', { config, voxelResult, amrFineData });
    return res.info;
  }

  async step(subSteps) {
    const res = await this._call('step', { subSteps });
    return res.result;
  }

  async readSnapshot(includeFullFields = true) {
    const res = await this._call('readSnapshot', { includeFullFields });
    return res.snapshot;
  }

  dispose() {
    this.worker.terminate();
    this._pending.clear();
  }
}

export class SolverBackendRouter {
  constructor() {
    this.activeTier = 'uninitialized';
    this.adapterName = '';
    this.impl = null;
    this.webgpuProbe = null;
  }

  async detectHardware() {
    this.webgpuProbe = await probeWebGPU();
    return {
      webgpuSupported: this.webgpuProbe.supported,
      adapterName: this.webgpuProbe.supported
        ? this.webgpuProbe.adapterName
        : `CPU Worker (${(typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4} cores)`,
      maxGridTier: this.webgpuProbe.supported ? 256 : 96,
      recommendedGrid: this.webgpuProbe.supported ? 128 : 48,
      reason: this.webgpuProbe.reason || ''
    };
  }

  async init(config, voxelResult, amrFineData = null) {
    this.dispose();
    const forceCpu = config && config.forceBackend === 'cpu';
    if (!this.webgpuProbe) {
      await this.detectHardware();
    }

    if (!forceCpu && this.webgpuProbe && this.webgpuProbe.supported) {
      try {
        const gpuSolver = new WebGPULBMSolver();
        const info = await gpuSolver.init(config, voxelResult, amrFineData);
        this.impl = gpuSolver;
        this.activeTier = 'webgpu';
        this.adapterName = info.adapterName;
        return info;
      } catch (err) {
        console.warn('[WindSim Compute] WebGPU init fell back to CPU SoA Worker:', err);
      }
    }

    const cpuWorker = new WorkerClient();
    const info = await cpuWorker.init(config, voxelResult, amrFineData);
    this.impl = cpuWorker;
    this.activeTier = 'cpu-worker-soa';
    this.adapterName = info.adapterName;
    return info;
  }

  async step(subSteps = 8) {
    if (!this.impl) return null;
    return this.impl.step(subSteps);
  }

  async readSnapshot(includeFullFields = true) {
    if (!this.impl) return null;
    return this.impl.readSnapshot(includeFullFields);
  }

  dispose() {
    if (this.impl && typeof this.impl.dispose === 'function') {
      this.impl.dispose();
    }
    this.impl = null;
  }
}
