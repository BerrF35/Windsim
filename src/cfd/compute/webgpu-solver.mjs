/**
 * WindSim v3.0 — WebGPU D3Q27 Cumulant + WALE + Spalding WMLES + Bouzidi + 2:1 AMR Solver
 *
 * Executes directly on the client GPU via WebGPU compute shaders (`cumulant_d3q27.wgsl`,
 * `derived_fields.wgsl`, `amr_coupling.wgsl`).
 * - Dynamically probes and requests adapter.limits.maxStorageBufferBindingSize
 * - Uses coalesced SoA FP16C shifted-population packing (56 B/cell per ping-pong buffer)
 * - Performs asynchronous non-blocking staging readback of compact macroscopic & telemetry buffers
 * - Supports optional 2:1 Nested Grid Refinement (Lagrava 2012) around the body + near-wake
 */

import cumulantWgsl from './shaders/cumulant_d3q27.wgsl.mjs';
import derivedWgsl from './shaders/derived_fields.wgsl.mjs';
import amrWgsl from './shaders/amr_coupling.wgsl.mjs';
import { Q27, W27, CX, CY, CZ, computePhysicalScaling } from './constants.mjs';

function floatToHalfBits(val) {
  // IEEE 754 float32 -> float16 bit conversion (fast branchless approximation)
  const buf = floatToHalfBits._f32 || (floatToHalfBits._f32 = new Float32Array(1));
  const u32 = floatToHalfBits._u32 || (floatToHalfBits._u32 = new Uint32Array(buf.buffer));
  buf[0] = val;
  const x = u32[0];
  const sign = (x >> 16) & 0x8000;
  let exp = ((x >> 23) & 0xff) - 127 + 15;
  let mant = x & 0x7fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x800000) >> (1 - exp);
    return sign | ((mant + 0x1000) >> 13);
  }
  if (exp >= 31) return sign | 0x7c00;
  return sign | (exp << 10) | ((mant + 0x1000) >> 13);
}

function pack2Half(a, b) {
  return (floatToHalfBits(a) & 0xffff) | ((floatToHalfBits(b) & 0xffff) << 16);
}

export async function probeWebGPU() {
  if (typeof navigator === 'undefined' || !navigator.gpu) {
    return { supported: false, reason: 'navigator.gpu unavailable' };
  }
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
      return { supported: false, reason: 'No WebGPU adapter found' };
    }
    const limits = adapter.limits;
    const info = adapter.info || {};
    return {
      supported: true,
      adapter,
      adapterName: info.description || info.device || info.vendor || 'WebGPU Hardware GPU',
      maxStorageBufferBindingSize: limits.maxStorageBufferBindingSize,
      maxBufferSize: limits.maxBufferSize,
      hasF16: adapter.features.has('shader-f16')
    };
  } catch (err) {
    return { supported: false, reason: err && err.message ? err.message : String(err) };
  }
}

export class WebGPULBMSolver {
  constructor() {
    this.device = null;
    this.adapterName = 'WebGPU';
    this.pipelines = {};
    this.res = [64, 64, 64];
    this.cellCount = 0;
    this.stepCount = 0;
    this.ping = 0;
    this.config = null;
    this.scaling = null;
    this.buffers = {};
    this.amr = null;
    this.isInitialized = false;
    this.lastMlups = 0;
    this.boundaryCount = 0;
    this._readbackInFlight = false;
    this._hostMacro = null;
    this._hostDerived = null;
    this._prevMacroSnap = null;
    this._hasPrevMacro = false;
    this._hostTelem = null;
    this._hostYPlus = null;
    this._hostMask = null;
    this._lastFluidRhoInf = 1.0;
    this._uniformBufScratch = new ArrayBuffer(96);
    this._uniformU32 = new Uint32Array(this._uniformBufScratch);
    this._uniformF32 = new Float32Array(this._uniformBufScratch);
    this._derivedBufScratch = new ArrayBuffer(32);
    this._derivedU32 = new Uint32Array(this._derivedBufScratch);
    this._derivedF32 = new Float32Array(this._derivedBufScratch);
  }

  async initDevice() {
    if (this.device) return true;
    const probe = await probeWebGPU();
    if (!probe.supported) {
      throw new Error(probe.reason || 'WebGPU unavailable');
    }
    this.adapterName = probe.adapterName;
    const reqLimits = {
      maxStorageBufferBindingSize: Math.min(probe.maxStorageBufferBindingSize, 1024 * 1024 * 1024),
      maxBufferSize: Math.min(probe.maxBufferSize, 1536 * 1024 * 1024)
    };
    this.device = await probe.adapter.requestDevice({ requiredLimits: reqLimits });
    this.device.addEventListener('uncapturederror', (ev) => {
      console.error('[WindSim WebGPU Uncaptured Error]', ev.error?.message || ev.error);
    });
    this.device.lost.then((info) => {
      console.warn('[WindSim WebGPU] Device lost:', info.message);
      this.isInitialized = false;
    });

    const compileChecked = async (label, code) => {
      const mod = this.device.createShaderModule({ code, label });
      if (typeof mod.getCompilationInfo === 'function') {
        const info = await mod.getCompilationInfo();
        const errs = info.messages.filter((m) => m.type === 'error');
        if (errs.length > 0) {
          const detail = errs.map((e) => `${label}:${e.lineNum}:${e.linePos} ${e.message}`).join('; ');
          throw new Error(`WGSL compilation failed: ${detail}`);
        }
      }
      return mod;
    };

    const [cumMod, derMod, amrMod] = await Promise.all([
      compileChecked('cumulant_d3q27', cumulantWgsl),
      compileChecked('derived_fields', derivedWgsl),
      compileChecked('amr_coupling', amrWgsl)
    ]);

    const [stepMain, stepBouzidi, derived, amrC2F, amrF2C] = await Promise.all([
      this.device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module: cumMod, entryPoint: 'stepMain' }
      }),
      this.device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module: cumMod, entryPoint: 'stepBouzidiWmles' }
      }),
      this.device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module: derMod, entryPoint: 'computeDerived' }
      }),
      this.device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module: amrMod, entryPoint: 'coarseToFineHalo' }
      }),
      this.device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module: amrMod, entryPoint: 'fineToCoarseRestrict' }
      })
    ]);

    this.pipelines = { stepMain, stepBouzidi, derived, amrC2F, amrF2C };
    return true;
  }

  _destroyBuffers() {
    Object.values(this.buffers).forEach((b) => {
      if (b && typeof b.destroy === 'function') b.destroy();
    });
    this.buffers = {};
    if (this.amr) {
      Object.values(this.amr.buffers || {}).forEach((b) => {
        if (b && typeof b.destroy === 'function') b.destroy();
      });
      this.amr = null;
    }
    this._hostMacro = null;
    this._hostDerived = null;
    this._prevMacroSnap = null;
    this._hasPrevMacro = false;
    this._hostTelem = null;
    this._hostYPlus = null;
    this._hostMask = null;
    this._lastFluidRhoInf = 1.0;
  }

  _buildInitialPopPacked(cellCount, ux, uy, uz) {
    const packed = new Uint32Array(14 * cellCount);
    const u2 = ux * ux + uy * uy + uz * uz;
    const df = new Float32Array(Q27);
    for (let q = 0; q < Q27; q++) {
      const eu = CX[q] * ux + CY[q] * uy + CZ[q] * uz;
      const feq = W27[q] * (1.0 + 3.0 * eu + 4.5 * eu * eu - 1.5 * u2);
      df[q] = feq - W27[q];
    }
    for (let p = 0; p < 13; p++) {
      const word = pack2Half(df[p * 2], df[p * 2 + 1]);
      packed.fill(word, p * cellCount, (p + 1) * cellCount);
    }
    const lastWord = pack2Half(df[26], 0.0);
    packed.fill(lastWord, 13 * cellCount, 14 * cellCount);
    return packed;
  }

  _createGridBuffers(gridSpec, maskU8, boundaryData, initU) {
    const device = this.device;
    const [nx, ny, nz] = gridSpec.res;
    const cellCount = nx * ny * nz;
    const popByteLength = 14 * cellCount * 4;

    if (popByteLength > device.limits.maxStorageBufferBindingSize) {
      throw new Error(
        `Grid ${nx}×${ny}×${nz} needs ${(popByteLength / 1048576).toFixed(0)} MiB per buffer, exceeding GPU limit ${(device.limits.maxStorageBufferBindingSize / 1048576).toFixed(0)} MiB.`
      );
    }

    const initPacked = this._buildInitialPopPacked(cellCount, initU[0], initU[1], initU[2]);
    const popA = device.createBuffer({
      size: popByteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
    });
    const popB = device.createBuffer({
      size: popByteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
    });
    device.queue.writeBuffer(popA, 0, initPacked);
    device.queue.writeBuffer(popB, 0, initPacked);

    const maskU32 = new Uint32Array(cellCount);
    for (let i = 0; i < cellCount; i++) maskU32[i] = maskU8 ? maskU8[i] : 0;
    const maskBuf = device.createBuffer({
      size: cellCount * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
    });
    device.queue.writeBuffer(maskBuf, 0, maskU32);

    const initMacro = new Float32Array(cellCount * 4);
    for (let i = 0; i < cellCount; i++) {
      const s = maskU32[i] > 0;
      initMacro[i * 4 + 0] = s ? 0 : initU[0];
      initMacro[i * 4 + 1] = s ? 0 : initU[1];
      initMacro[i * 4 + 2] = s ? 0 : initU[2];
      initMacro[i * 4 + 3] = 1.0;
    }
    const macroA = device.createBuffer({
      size: cellCount * 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
    });
    const macroB = device.createBuffer({
      size: cellCount * 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
    });
    device.queue.writeBuffer(macroA, 0, initMacro);
    device.queue.writeBuffer(macroB, 0, initMacro);

    const derivedBuf = device.createBuffer({
      size: cellCount * 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
    });

    // Sparse Bouzidi + WMLES boundary node buffer (struct BoundaryNode = 48 bytes = 12 u32/f32)
    const bCount = Math.max(0, boundaryData ? boundaryData.count : 0);
    const safeBCount = Math.max(1, bCount);
    const bBufData = new ArrayBuffer(safeBCount * 48);
    const bU32 = new Uint32Array(bBufData);
    const bF32 = new Float32Array(bBufData);
    if (bCount > 0 && boundaryData) {
      for (let i = 0; i < bCount; i++) {
        const w = i * 12;
        bU32[w + 0] = boundaryData.cellIdx[i];
        // vec4<f32> aligned to 16 bytes -> offset 16 bytes = word 4
        bF32[w + 4] = boundaryData.normals[i * 3 + 0];
        bF32[w + 5] = boundaryData.normals[i * 3 + 1];
        bF32[w + 6] = boundaryData.normals[i * 3 + 2];
        bF32[w + 7] = boundaryData.wallDist[i];
        bU32[w + 8] = boundaryData.solidLinkMask[i];
        bU32[w + 9] = boundaryData.wallType ? boundaryData.wallType[i] : 0;
        bU32[w + 10] = boundaryData.qOffset[i];
        bF32[w + 11] = boundaryData.areaWeight ? boundaryData.areaWeight[i] : 1.0;
      }
    }
    const bNodesBuf = device.createBuffer({
      size: bBufData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
    });
    device.queue.writeBuffer(bNodesBuf, 0, bBufData);

    const qArr = boundaryData && boundaryData.qValues && boundaryData.qValues.length > 0
      ? boundaryData.qValues
      : new Float32Array([0.5]);
    const qBuf = device.createBuffer({
      size: Math.max(4, qArr.byteLength),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
    });
    device.queue.writeBuffer(qBuf, 0, qArr);

    const bTelemBuf = device.createBuffer({
      size: safeBCount * 64, // 4 * vec4<f32> per boundary node
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
    });

    // Cell-to-BoundaryNode O(1) lookup table for two-way pre-collision Bouzidi & Spalding WMLES inside stepMain
    const cellToBoundary = new Uint32Array(cellCount);
    cellToBoundary.fill(0xffffffff);
    if (bCount > 0 && boundaryData) {
      for (let i = 0; i < bCount; i++) {
        const ci = boundaryData.cellIdx[i];
        if (ci < cellCount) cellToBoundary[ci] = i;
      }
    }
    const cellToBoundaryBuf = device.createBuffer({
      size: cellCount * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
    });
    device.queue.writeBuffer(cellToBoundaryBuf, 0, cellToBoundary);

    const uniformBuf = device.createBuffer({
      size: 96, // 24 * 4 bytes
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });
    const derivedUniformBuf = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });

    const makeBindGroups = (pIn, pOut, mPrev, mOut) => ({
      step: device.createBindGroup({
        layout: this.pipelines.stepMain.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuf } },
          { binding: 1, resource: { buffer: pIn } },
          { binding: 2, resource: { buffer: pOut } },
          { binding: 3, resource: { buffer: maskBuf } },
          { binding: 4, resource: { buffer: mOut } },
          { binding: 5, resource: { buffer: mPrev } },
          { binding: 6, resource: { buffer: bNodesBuf } },
          { binding: 7, resource: { buffer: qBuf } },
          { binding: 9, resource: { buffer: cellToBoundaryBuf } }
        ]
      }),
      bouzidi: device.createBindGroup({
        layout: this.pipelines.stepBouzidi.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuf } },
          { binding: 1, resource: { buffer: pIn } },
          { binding: 2, resource: { buffer: pOut } },
          { binding: 3, resource: { buffer: maskBuf } },
          { binding: 4, resource: { buffer: mOut } },
          { binding: 6, resource: { buffer: bNodesBuf } },
          { binding: 7, resource: { buffer: qBuf } },
          { binding: 8, resource: { buffer: bTelemBuf } }
        ]
      }),
      derived: device.createBindGroup({
        layout: this.pipelines.derived.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: derivedUniformBuf } },
          { binding: 1, resource: { buffer: mOut } },
          { binding: 2, resource: { buffer: maskBuf } },
          { binding: 3, resource: { buffer: derivedBuf } }
        ]
      })
    });

    return {
      res: [nx, ny, nz],
      cellCount,
      boundaryCount: bCount,
      boundaryNormals: boundaryData?.normals ? new Float32Array(boundaryData.normals) : null,
      buffers: { popA, popB, maskBuf, macroA, macroB, derivedBuf, bNodesBuf, qBuf, bTelemBuf, cellToBoundaryBuf, uniformBuf, derivedUniformBuf },
      bg0: makeBindGroups(popA, popB, macroA, macroB),
      bg1: makeBindGroups(popB, popA, macroB, macroA)
    };
  }

  async init(config, voxelResult, amrFineData = null) {
    await this.initDevice();
    this._destroyBuffers();

    this.config = { ...config };
    this.res = voxelResult.res.slice();
    this.cellCount = this.res[0] * this.res[1] * this.res[2];
    this.stepCount = 0;
    this.ping = 0;
    // Pre-allocate reusable host readback buffers ONCE per grid -> 0 B/step heap growth in Continuous Live Mode!
    this._hostMacro = new Float32Array(this.cellCount * 4);
    this._hostDerived = new Float32Array(this.cellCount * 4);
    this._prevMacroSnap = new Float32Array(this.cellCount * 4);
    this._hasPrevMacro = false;
    this._hostMask = voxelResult.mask ? new Uint8Array(voxelResult.mask) : new Uint8Array(this.cellCount);
    this._lastFluidRhoInf = 1.0;

    const model = config.turbulenceModel || 'cumulant_wale_wmles';
    this.scaling = computePhysicalScaling({
      uPhysical: config.uPhysical,
      rhoPhysical: config.rhoPhysical,
      nuPhysical: config.nuPhysical,
      cSound: config.cSound,
      tempC: config.tempC,
      roughnessM: config.roughnessM,
      turbIntensity: config.turbIntensity,
      charLengthPhys: voxelResult.charLengthPhys,
      dx: voxelResult.dx,
      uLattice: config.inletSpeed,
      coupleMach: config.coupleMach !== false,
      manualTau: config.manualTau || null,
      gridNx: this.res[0],
      useWale: model !== 'cumulant_laminar'
    });

    const uVec = this._getInletVelocityVec();
    // Initialize fluid directly at freestream equilibrium (u = uInlet, rho = 1.0) — zero startup acoustic piston shock!
    const initScale = 1.0;
    const coarse = this._createGridBuffers(
      { res: this.res },
      voxelResult.mask,
      voxelResult.boundary,
      [uVec[0] * initScale, uVec[1] * initScale, uVec[2] * initScale]
    );
    this.coarse = coarse;
    this.boundaryCount = coarse.boundaryCount;
    this.buffers = { ...coarse.buffers };
    this._hostTelem = new Float32Array(Math.max(1, this.boundaryCount) * 16);
    this._hostYPlus = new Float32Array(this.boundaryCount);

    // Staging buffers for async readback
    this.buffers.stageMacro = this.device.createBuffer({
      size: this.cellCount * 16,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
    });
    this.buffers.stageDerived = this.device.createBuffer({
      size: this.cellCount * 16,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
    });
    this.buffers.stageTelem = this.device.createBuffer({
      size: Math.max(1, this.boundaryCount) * 64,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
    });

    // Optional 2:1 Nested Grid Refinement (Lagrava 2012)
    if (amrFineData && amrFineData.res && amrFineData.mask) {
      const fine = this._createGridBuffers(
        { res: amrFineData.res },
        amrFineData.mask,
        amrFineData.boundary,
        [uVec[0] * initScale, uVec[1] * initScale, uVec[2] * initScale]
      );
      const amrUniformBuf = this.device.createBuffer({
        size: 64,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
      });
      const tauC = this.scaling.tau0;
      const tauF = 0.5 + 2.0 * (tauC - 0.5); // Convective scaling: nu_f = 2 * nu_c
      const uData = new ArrayBuffer(64);
      const u32 = new Uint32Array(uData);
      const f32 = new Float32Array(uData);
      u32[0] = this.res[0]; u32[1] = this.res[1]; u32[2] = this.res[2]; u32[3] = this.cellCount;
      u32[4] = fine.res[0]; u32[5] = fine.res[1]; u32[6] = fine.res[2]; u32[7] = fine.cellCount;
      u32[8] = amrFineData.originCoarse[0];
      u32[9] = amrFineData.originCoarse[1];
      u32[10] = amrFineData.originCoarse[2];
      u32[11] = 0;
      f32[12] = tauC / tauF; // fine -> coarse f_neq scale
      f32[13] = tauF / tauC; // coarse -> fine f_neq scale
      this.device.queue.writeBuffer(amrUniformBuf, 0, uData);

      this.amr = {
        fine,
        originCoarse: amrFineData.originCoarse,
        tauF,
        nuF: (tauF - 0.5) / 3.0,
        amrUniformBuf,
        ping: 0,
        bindGroups: new Map(),
        buffers: { ...fine.buffers, amrUniformBuf }
      };
    }

    this.isInitialized = true;
    return {
      backend: 'webgpu',
      adapterName: this.adapterName,
      res: this.res.slice(),
      cellCount: this.cellCount,
      boundaryCount: this.boundaryCount,
      amrEnabled: !!this.amr,
      amrFineRes: this.amr ? this.amr.fine.res.slice() : null,
      scaling: this.scaling
    };
  }

  _getInletVelocityVec() {
    const spd = this.scaling ? this.scaling.uLattice : (this.config.inletSpeed || 0.08);
    const dir = this.config.inletDir || '+x';
    const yawRad = ((this.config.inflowYawDeg || 0) * Math.PI) / 180;
    const pitchRad = ((this.config.inflowPitchDeg || 0) * Math.PI) / 180;
    const cp = Math.cos(pitchRad);
    const sp = Math.sin(pitchRad);
    const cy = Math.cos(yawRad);
    const sy = Math.sin(yawRad);

    if (dir === '-x') return [-spd * cp * cy, spd * sp, -spd * cp * sy];
    if (dir === '+z') return [spd * cp * sy, spd * sp, spd * cp * cy];
    if (dir === '-z') return [-spd * cp * sy, spd * sp, -spd * cp * cy];
    return [spd * cp * cy, spd * sp, spd * cp * sy];
  }

  _getInletFaceCode() {
    const d = this.config.inletDir || '+x';
    if (d === '-x') return 1;
    if (d === '+z') return 2;
    if (d === '-z') return 3;
    return 0;
  }

  _writeUniforms(grid, stepVal, nu0, spongeLen) {
    const uVec = this._getInletVelocityVec();
    const ramp = 1.0;

    const model = this.config.turbulenceModel || 'cumulant_wale_wmles';
    const stationaryFloor = !this.config.movingGround && !!(this.config.groundMounted || this.config.ablProfile);
    let flags = 0;
    if (model !== 'cumulant_laminar') flags |= 1; // WALE on
    if (model === 'cumulant_wale_wmles') flags |= 2; // WMLES on
    if (this.config.movingGround) flags |= 4;
    if (this.config.ablProfile) flags |= 8;
    if (model === 'rr_bgk_wale') flags |= 16;
    if (stationaryFloor) flags |= 32; // Stationary no-slip floor (y = 0)

    const u32 = this._uniformU32;
    const f32 = this._uniformF32;

    u32[0] = grid.res[0];
    u32[1] = grid.res[1];
    u32[2] = grid.res[2];
    u32[3] = grid.cellCount;

    f32[4] = uVec[0];
    f32[5] = uVec[1];
    f32[6] = uVec[2];
    f32[7] = nu0;

    u32[8] = flags;
    u32[9] = this._getInletFaceCode();
    u32[10] = spongeLen;
    u32[11] = stepVal;

    const gammaTurb = this.scaling ? this.scaling.gammaTurb : 1.0;
    f32[12] = ramp;
    f32[13] = this.scaling ? this.scaling.cwEff : 0.325; // Transition-modulated WALE Cw
    f32[14] = this.config.movingGround ? uVec[0] * ramp : 0.0;
    f32[15] = this.config.movingGround ? uVec[2] * ramp : 0.0;

    f32[16] = (this.config.refCenterLat && this.config.refCenterLat[0]) || grid.res[0] * 0.5;
    f32[17] = (this.config.refCenterLat && this.config.refCenterLat[1]) || grid.res[1] * 0.5;
    f32[18] = (this.config.refCenterLat && this.config.refCenterLat[2]) || grid.res[2] * 0.5;
    u32[19] = grid.boundaryCount;

    f32[20] = Math.max(0.0, Math.min(0.08, (this.config.turbIntensity ?? 0.0) * gammaTurb));
    f32[21] = Math.max(0.85, Math.min(1.0, this.config.w3Cumulant ?? 1.0));
    f32[22] = this.scaling ? this.scaling.nuMolecular : nu0;
    f32[23] = this.scaling ? this.scaling.roughnessKsLat : 0.0;

    this.device.queue.writeBuffer(grid.buffers.uniformBuf, 0, this._uniformBufScratch);
  }

  _encodeAmrPass(encoder, entry, cPingKey, fPingKey, coarsePopBuf, finePopBuf, coarseMacroBuf, fineMacroBuf) {
    const pipeline = entry === 'c2f' ? this.pipelines.amrC2F : this.pipelines.amrF2C;
    const bgKey = `${entry}_${cPingKey}_${fPingKey}`;
    let bg = this.amr.bindGroups.get(bgKey);
    if (!bg) {
      bg = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.amr.amrUniformBuf } },
          { binding: 1, resource: { buffer: coarsePopBuf } },
          { binding: 2, resource: { buffer: finePopBuf } },
          { binding: 3, resource: { buffer: coarseMacroBuf } },
          { binding: 4, resource: { buffer: fineMacroBuf } },
          { binding: 5, resource: { buffer: this.amr.fine.buffers.maskBuf } }
        ]
      });
      this.amr.bindGroups.set(bgKey, bg);
    }
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bg);
    if (entry === 'c2f') {
      pass.dispatchWorkgroups(Math.ceil(this.amr.fine.cellCount / 64));
    } else {
      const inner = Math.max(1, ((this.amr.fine.res[0] >> 1) - 2) * ((this.amr.fine.res[1] >> 1) - 2) * ((this.amr.fine.res[2] >> 1) - 2));
      pass.dispatchWorkgroups(Math.ceil(inner / 64));
    }
    pass.end();
  }

  async step(numSubSteps = 8) {
    if (!this.isInitialized || !this.device) return null;
    const t0 = performance.now();
    const wgCoarse = Math.ceil(this.cellCount / 64);
    const wgBound = Math.ceil(Math.max(1, this.boundaryCount) / 64);
    const spongeLen = Math.min(12, Math.max(4, Math.floor(Math.max(this.res[0], this.res[2]) * 0.1)));

    const encoder = this.device.createCommandEncoder();
    // Write uniforms once per batch using midpoint step for smooth ramp across substeps
    const midStep = this.stepCount + Math.floor(numSubSteps * 0.5);
    this._writeUniforms(this.coarse, midStep, this.scaling.nuLattice, spongeLen);
    if (this.amr) {
      this._writeUniforms(this.amr.fine, midStep * 2, this.amr.nuF, 0);
    }

    for (let s = 0; s < numSubSteps; s++) {
      const bg = this.ping === 0 ? this.coarse.bg0 : this.coarse.bg1;

      const p1 = encoder.beginComputePass();
      p1.setPipeline(this.pipelines.stepMain);
      p1.setBindGroup(0, bg.step);
      p1.dispatchWorkgroups(wgCoarse);
      p1.end();

      if (this.boundaryCount > 0) {
        const p2 = encoder.beginComputePass();
        p2.setPipeline(this.pipelines.stepBouzidi);
        p2.setBindGroup(0, bg.bouzidi);
        p2.dispatchWorkgroups(wgBound);
        p2.end();
      }

      // 2:1 Nested AMR fine grid executes 2 sub-steps per coarse step (Lagrava 2012)
      if (this.amr) {
        const fine = this.amr.fine;
        const cPopCurr = this.ping === 0 ? this.coarse.buffers.popB : this.coarse.buffers.popA;
        const cMacCurr = this.ping === 0 ? this.coarse.buffers.macroB : this.coarse.buffers.macroA;
        const wgFine = Math.ceil(fine.cellCount / 64);
        const wgFineB = Math.ceil(Math.max(1, fine.boundaryCount) / 64);

        for (let fs = 0; fs < 2; fs++) {
          const fPopIn = this.amr.ping === 0 ? fine.buffers.popA : fine.buffers.popB;
          const fMacPrev = this.amr.ping === 0 ? fine.buffers.macroA : fine.buffers.macroB;
          this._encodeAmrPass(encoder, 'c2f', this.ping, this.amr.ping, cPopCurr, fPopIn, cMacCurr, fMacPrev);
          const fBg = this.amr.ping === 0 ? fine.bg0 : fine.bg1;

          const fp1 = encoder.beginComputePass();
          fp1.setPipeline(this.pipelines.stepMain);
          fp1.setBindGroup(0, fBg.step);
          fp1.dispatchWorkgroups(wgFine);
          fp1.end();

          if (fine.boundaryCount > 0) {
            const fp2 = encoder.beginComputePass();
            fp2.setPipeline(this.pipelines.stepBouzidi);
            fp2.setBindGroup(0, fBg.bouzidi);
            fp2.dispatchWorkgroups(wgFineB);
            fp2.end();
          }
          this.amr.ping ^= 1;
        }
        const fPopCurr = this.amr.ping === 0 ? fine.buffers.popA : fine.buffers.popB;
        const fMacCurr = this.amr.ping === 0 ? fine.buffers.macroA : fine.buffers.macroB;
        this._encodeAmrPass(encoder, 'f2c', this.ping, this.amr.ping, cPopCurr, fPopCurr, cMacCurr, fMacCurr);
      }

      this.ping ^= 1;
      this.stepCount += 1;
    }

    // Compute derived fields (Vorticity, Q-criterion, Cp, speed ratio) on GPU
    const dU32 = this._derivedU32;
    const dF32 = this._derivedF32;
    dU32[0] = this.res[0];
    dU32[1] = this.res[1];
    dU32[2] = this.res[2];
    dU32[3] = this.cellCount;
    dF32[4] = this.scaling.qLat;
    dF32[5] = this._lastFluidRhoInf;
    dF32[6] = this.scaling.uLattice;
    this.device.queue.writeBuffer(this.coarse.buffers.derivedUniformBuf, 0, this._derivedBufScratch);

    const lastBg = this.ping === 0 ? this.coarse.bg1 : this.coarse.bg0;
    const pDer = encoder.beginComputePass();
    pDer.setPipeline(this.pipelines.derived);
    pDer.setBindGroup(0, lastBg.derived);
    pDer.dispatchWorkgroups(wgCoarse);
    pDer.end();

    this.device.queue.submit([encoder.finish()]);
    await this.device.queue.onSubmittedWorkDone();

    const elapsedMs = Math.max(0.05, performance.now() - t0);
    const totalLatticeUpdates = (this.cellCount + (this.amr ? this.amr.fine.cellCount * 2 : 0)) * numSubSteps;
    this.lastMlups = totalLatticeUpdates / (elapsedMs * 1000);

    return {
      iteration: this.stepCount,
      elapsedMs,
      mlups: this.lastMlups
    };
  }

  async readSnapshot(includeFullFields = true) {
    if (!this.isInitialized || !this.device || this._readbackInFlight) return null;
    this._readbackInFlight = true;
    try {
      const activeMacro = this.ping === 0 ? this.coarse.buffers.macroA : this.coarse.buffers.macroB;
      const encoder = this.device.createCommandEncoder();
      if (includeFullFields) {
        encoder.copyBufferToBuffer(activeMacro, 0, this.buffers.stageMacro, 0, this.cellCount * 16);
        encoder.copyBufferToBuffer(this.coarse.buffers.derivedBuf, 0, this.buffers.stageDerived, 0, this.cellCount * 16);
      }
      encoder.copyBufferToBuffer(
        this.coarse.buffers.bTelemBuf,
        0,
        this.buffers.stageTelem,
        0,
        Math.max(1, this.boundaryCount) * 64
      );
      this.device.queue.submit([encoder.finish()]);

      const mapPromises = [this.buffers.stageTelem.mapAsync(GPUMapMode.READ)];
      if (includeFullFields) {
        mapPromises.push(this.buffers.stageMacro.mapAsync(GPUMapMode.READ));
        mapPromises.push(this.buffers.stageDerived.mapAsync(GPUMapMode.READ));
      }
      await Promise.all(mapPromises);

      // Copy straight into pre-allocated reusable host TypedArrays (0 bytes allocated per snapshot!)
      const telemRaw = this._hostTelem;
      telemRaw.set(new Float32Array(this.buffers.stageTelem.getMappedRange()));
      this.buffers.stageTelem.unmap();

      let macro = null;
      let derived = null;
      if (includeFullFields) {
        macro = this._hostMacro;
        macro.set(new Float32Array(this.buffers.stageMacro.getMappedRange()));
        this.buffers.stageMacro.unmap();
        derived = this._hostDerived;
        derived.set(new Float32Array(this.buffers.stageDerived.getMappedRange()));
        this.buffers.stageDerived.unmap();
      }

      // Reduce boundary telemetry (Pressure Force, Viscous Force, Moments, y+, tauW)
      // Subtract mean surface gauge pressure pSurfMean for hydrostatic invariance on open/ground-mounted bodies
      let pWeightedSum = 0, areaSum = 0;
      for (let i = 0; i < this.boundaryCount; i++) {
        const b = i * 16;
        const aw = telemRaw[b + 15];
        pWeightedSum += telemRaw[b + 14] * aw;
        areaSum += aw;
      }
      const pSurfMean = areaSum > 1e-6 ? pWeightedSum / areaSum : 0;
      const bNorms = this.coarse?.boundaryNormals;

      let fpx = 0, fpy = 0, fpz = 0;
      let fvx = 0, fvy = 0, fvz = 0;
      let mx = 0, my = 0, mz = 0;
      let memX = 0, memY = 0, memZ = 0;
      let yPlusSum = 0, yPlusMax = 0, tauWSum = 0;
      const yPlusValues = this._hostYPlus;

      for (let i = 0; i < this.boundaryCount; i++) {
        const b = i * 16;
        const aw = telemRaw[b + 15];
        if (bNorms) {
          const dp = telemRaw[b + 14] - pSurfMean;
          fpx += -dp * bNorms[i * 3 + 0] * aw;
          fpy += -dp * bNorms[i * 3 + 1] * aw;
          fpz += -dp * bNorms[i * 3 + 2] * aw;
        } else {
          fpx += telemRaw[b + 0]; fpy += telemRaw[b + 1]; fpz += telemRaw[b + 2];
        }
        memX += telemRaw[b + 3];
        fvx += telemRaw[b + 4]; fvy += telemRaw[b + 5]; fvz += telemRaw[b + 6];
        memY += telemRaw[b + 7];
        mx += telemRaw[b + 8]; my += telemRaw[b + 9]; mz += telemRaw[b + 10];
        memZ += telemRaw[b + 11];
        const tw = telemRaw[b + 12];
        const yp = telemRaw[b + 13];
        tauWSum += tw;
        yPlusSum += yp;
        if (yp > yPlusMax) yPlusMax = yp;
        yPlusValues[i] = yp;
      }

      // Compute fluid-only multi-equation residuals, mass drift, and true undisturbed freestream rhoInf!
      // (Using undisturbed test-section ceiling/sidewall freestream fluid cells eliminates both global
      // mass-drift offset and streamwise outlet-sponge backpressure from Cp!)
      let resRho = 0, resUx = 0, resUy = 0, resUz = 0, maxVel = 0, totalMass = 0, fluidCells = 0;
      let refRhoSum = 0, refRhoCount = 0;
      if (macro) {
        const prev = this._hasPrevMacro ? this._prevMacroSnap : null;
        const mask = this._hostMask;
        const [nx, ny, nz] = this.res;
        const sy = nx, sz = nx * ny;
        const flowZ = (this.config?.inletDir === '+z' || this.config?.inletDir === '-z');
        const xLo = Math.floor(nx * 0.16), xHi = Math.floor(nx * 0.62);
        const zLo = Math.floor(nz * 0.16), zHi = Math.floor(nz * 0.62);
        const rimY = Math.max(2, ny - 5);
        const rimZ = 3, rimZHi = Math.max(3, nz - 4);
        const rimX = 3, rimXHi = Math.max(3, nx - 4);

        for (let z = 0; z < nz; z++) {
          for (let y = 0; y < ny; y++) {
            const rowOff = y * sy + z * sz;
            for (let x = 0; x < nx; x++) {
              const i = rowOff + x;
              if (mask && mask[i] > 0) continue;
              const k = i * 4;
              const ux = macro[k], uy = macro[k + 1], uz = macro[k + 2], rho = macro[k + 3];
              totalMass += rho;
              fluidCells++;
              const inTestSection = flowZ ? (z >= zLo && z <= zHi) : (x >= xLo && x <= xHi);
              const onOuterRim = flowZ
                ? (y >= rimY || x <= rimX || x >= rimXHi)
                : (y >= rimY || z <= rimZ || z >= rimZHi);
              if (inTestSection && onOuterRim) {
                refRhoSum += rho;
                refRhoCount++;
              }
              const spd = Math.hypot(ux, uy, uz);
              if (spd > maxVel) maxVel = spd;
              if (prev) {
                resUx += Math.abs(ux - prev[k]);
                resUy += Math.abs(uy - prev[k + 1]);
                resUz += Math.abs(uz - prev[k + 2]);
                resRho += Math.abs(rho - prev[k + 3]);
              }
            }
          }
        }
        const invN = 1 / Math.max(1, fluidCells);
        resRho *= invN;
        resUx *= invN;
        resUy *= invN;
        resUz *= invN;
        const meanFluidRho = fluidCells > 0 ? totalMass * invN : 1.0;
        const measuredRhoInf = refRhoCount >= 16 ? (refRhoSum / refRhoCount) : meanFluidRho;
        this._lastFluidRhoInf = Math.max(0.88, Math.min(1.12, measuredRhoInf));

        // Ensure Cp in the current snapshot is already calibrated to measuredRhoInf (zero 1-frame lag!)
        if (derived && this.scaling) {
          const invQ3 = 1.0 / (3.0 * Math.max(1e-6, this.scaling.qLat));
          for (let i = 0; i < this.cellCount; i++) {
            if (mask && mask[i] > 0) continue;
            const k = i * 4;
            const cpVal = (macro[k + 3] - this._lastFluidRhoInf) * invQ3;
            derived[k + 2] = cpVal < -6.0 ? -6.0 : (cpVal > 2.5 ? 2.5 : cpVal);
          }
        }

        this._prevMacroSnap.set(macro);
        this._hasPrevMacro = true;
      }

      return {
        iteration: this.stepCount,
        mlups: this.lastMlups,
        res: this.res.slice(),
        macro,
        derived,
        forces: {
          pressure: [fpx, fpy, fpz],
          viscous: [fvx, fvy, fvz],
          total: [fpx + fvx, fpy + fvy, fpz + fvz],
          mem: [memX, memY, memZ],
          moment: [mx, my, mz]
        },
        wallStats: {
          yPlusMean: this.boundaryCount > 0 ? yPlusSum / this.boundaryCount : 0,
          yPlusMax,
          tauWallMean: this.boundaryCount > 0 ? tauWSum / this.boundaryCount : 0,
          yPlusValues
        },
        residuals: {
          continuity: resRho,
          ux: resUx,
          uy: resUy,
          uz: resUz,
          maxVel,
          massDriftPct: fluidCells > 0 ? Math.abs(totalMass / fluidCells - 1.0) * 100 : 0
        }
      };
    } finally {
      this._readbackInFlight = false;
    }
  }

  dispose() {
    this._destroyBuffers();
    this.isInitialized = false;
  }
}
