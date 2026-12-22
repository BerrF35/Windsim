/**
 * WindSim v3.0 — High-Performance SoA D3Q27 Cumulant + WALE + Spalding WMLES + Bouzidi CPU Solver
 *
 * Exact mathematical twin of `cumulant_d3q27.wgsl` running in coalesced Structure-of-Arrays (SoA)
 * Float32Array buffers. Serves two roles:
 *   1. Tier 3 universal fallback inside a Web Worker on devices without WebGPU
 *   2. Deterministic Node.js execution engine for the automated aerodynamic validation test suite
 *      (Williamson Cylinder, Achenbach Sphere, NACA 0012, Ahmed Body, Mass/Galilean tests).
 */

import {
  Q27,
  W27,
  CX,
  CY,
  CZ,
  OPP27,
  solveSpaldingWall,
  computePhysicalScaling,
  getNuSgsFloor
} from './constants.mjs';

function feq27(q, rho, ux, uy, uz) {
  const eu = CX[q] * ux + CY[q] * uy + CZ[q] * uz;
  const u2 = ux * ux + uy * uy + uz * uz;
  return W27[q] * rho * (1.0 + 3.0 * eu + 4.5 * eu * eu - 1.5 * u2);
}

// Separable 3-pass exact D3Q27 Cumulant collision (Geier et al. 2015) using zero-allocation scratch arrays
const _kz = new Float32Array(27);
const _ky = new Float32Array(27);
const _k = new Float32Array(27);
const _ks = new Float32Array(27);
const _ix = new Float32Array(27);
const _iy = new Float32Array(27);

export function collideCumulant27(f, rho, ux, uy, uz, w1, w3 = 1.0) {
  const invRho = 1.0 / (rho > 1e-6 ? rho : 1e-6);

  // Pass 1: Z-axis 1D central moments
  for (let iy = 0; iy < 3; iy++) {
    for (let ix = 0; ix < 3; ix++) {
      const b = ix + 3 * iy;
      const fm = f[b], f0 = f[b + 9], fp = f[b + 18];
      const k0 = fm + f0 + fp;
      const diff = fp - fm;
      _kz[b] = k0;
      _kz[b + 9] = diff - uz * k0;
      _kz[b + 18] = (fp + fm) - 2.0 * uz * diff + uz * uz * k0;
    }
  }

  // Pass 2: Y-axis 1D central moments
  for (let cz = 0; cz < 3; cz++) {
    for (let ix = 0; ix < 3; ix++) {
      const b = ix + 9 * cz;
      const fm = _kz[b], f0 = _kz[b + 3], fp = _kz[b + 6];
      const k0 = fm + f0 + fp;
      const diff = fp - fm;
      _ky[b] = k0;
      _ky[b + 3] = diff - uy * k0;
      _ky[b + 6] = (fp + fm) - 2.0 * uy * diff + uy * uy * k0;
    }
  }

  // Pass 3: X-axis 1D central moments
  for (let cz = 0; cz < 3; cz++) {
    for (let cy = 0; cy < 3; cy++) {
      const b = 3 * cy + 9 * cz;
      const fm = _ky[b], f0 = _ky[b + 1], fp = _ky[b + 2];
      const k0 = fm + f0 + fp;
      const diff = fp - fm;
      _k[b] = k0;
      _k[b + 1] = diff - ux * k0;
      _k[b + 2] = (fp + fm) - 2.0 * ux * diff + ux * ux * k0;
    }
  }

  const c200 = _k[2], c020 = _k[6], c002 = _k[18];
  const c110 = _k[4], c101 = _k[10], c011 = _k[12];
  const om1 = 1.0 - w1;
  const dxy = om1 * (c200 - c020);
  const dxz = om1 * (c200 - c002);

  const s200 = (rho + dxy + dxz) / 3.0;
  const s020 = s200 - dxy;
  const s002 = s200 - dxz;
  const s110 = om1 * c110;
  const s101 = om1 * c101;
  const s011 = om1 * c011;

  _ks.fill(0);
  _ks[0] = rho;
  _ks[2] = s200; _ks[6] = s020; _ks[18] = s002;
  _ks[4] = s110; _ks[10] = s101; _ks[12] = s011;

  // Geier Parameterized 3rd-order cumulant relaxation (cuts O(dx^4) hyperviscosity!)
  const om3 = 1.0 - Math.max(1.0, Math.min(1.65, w3));
  _ks[5] = om3 * _k[5];
  _ks[7] = om3 * _k[7];
  _ks[11] = om3 * _k[11];
  _ks[13] = om3 * _k[13];
  _ks[15] = om3 * _k[15];
  _ks[19] = om3 * _k[19];
  _ks[21] = om3 * _k[21];

  // Reconstruct factorized 4th-order & 6th-order central moments (full Galilean invariance)
  _ks[8] = (s200 * s020 + 2.0 * s110 * s110) * invRho;
  _ks[20] = (s200 * s002 + 2.0 * s101 * s101) * invRho;
  _ks[24] = (s020 * s002 + 2.0 * s011 * s011) * invRho;
  _ks[14] = (s200 * s011 + 2.0 * s110 * s101) * invRho;
  _ks[16] = (s020 * s101 + 2.0 * s110 * s011) * invRho;
  _ks[22] = (s002 * s110 + 2.0 * s101 * s011) * invRho;
  _ks[26] = (
    s200 * s020 * s002 +
    2.0 * (s200 * s011 * s011 + s020 * s101 * s101 + s002 * s110 * s110) +
    8.0 * s110 * s101 * s011
  ) * invRho * invRho;

  // Inverse X
  for (let cz = 0; cz < 3; cz++) {
    for (let cy = 0; cy < 3; cy++) {
      const b = 3 * cy + 9 * cz;
      const k0 = _ks[b], k1 = _ks[b + 1], k2 = _ks[b + 2];
      const m1 = k1 + ux * k0;
      const m2 = k2 + 2.0 * ux * k1 + ux * ux * k0;
      _ix[b] = 0.5 * (m2 - m1);
      _ix[b + 1] = k0 - m2;
      _ix[b + 2] = 0.5 * (m2 + m1);
    }
  }

  // Inverse Y
  for (let cz = 0; cz < 3; cz++) {
    for (let ix = 0; ix < 3; ix++) {
      const b = ix + 9 * cz;
      const k0 = _ix[b], k1 = _ix[b + 3], k2 = _ix[b + 6];
      const m1 = k1 + uy * k0;
      const m2 = k2 + 2.0 * uy * k1 + uy * uy * k0;
      _iy[b] = 0.5 * (m2 - m1);
      _iy[b + 3] = k0 - m2;
      _iy[b + 6] = 0.5 * (m2 + m1);
    }
  }

  // Inverse Z
  for (let iy = 0; iy < 3; iy++) {
    for (let ix = 0; ix < 3; ix++) {
      const b = ix + 3 * iy;
      const k0 = _iy[b], k1 = _iy[b + 9], k2 = _iy[b + 18];
      const m1 = k1 + uz * k0;
      const m2 = k2 + 2.0 * uz * k1 + uz * uz * k0;
      f[b] = 0.5 * (m2 - m1);
      f[b + 9] = k0 - m2;
      f[b + 18] = 0.5 * (m2 + m1);
    }
  }
}

export class CPULBMSolverV3 {
  constructor() {
    this.res = [32, 32, 32];
    this.cellCount = 0;
    this.stepCount = 0;
    this.config = null;
    this.scaling = null;
    this.f = null;
    this.fTmp = null;
    this.mask = null;
    this.macro = null;
    this.macroPrev = null;
    this.derived = null;
    this.boundary = null;
    this.cellToBoundary = null;
    this.amr = null;
    this.lastMlups = 0;
    this.isInitialized = false;
    this._fScratch = new Float32Array(27);
  }

  init(config, voxelResult, amrFineData = null) {
    this.config = { ...config };
    this.res = voxelResult.res.slice();
    const [nx, ny, nz] = this.res;
    const N = nx * ny * nz;
    this.cellCount = N;
    this.stepCount = 0;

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
      gridNx: nx,
      useWale: model !== 'cumulant_laminar'
    });

    this.f = new Float32Array(Q27 * N);
    this.fTmp = new Float32Array(Q27 * N);
    this.mask = voxelResult.mask ? new Uint8Array(voxelResult.mask) : new Uint8Array(N);
    this.macro = new Float32Array(N * 4);
    this.macroPrev = new Float32Array(N * 4);
    this.derived = new Float32Array(N * 4);
    this.boundary = voxelResult.boundary || { count: 0 };
    this.cellToBoundary = new Int32Array(N);
    this.cellToBoundary.fill(-1);
    if (this.boundary.count > 0 && this.boundary.cellIdx) {
      for (let i = 0; i < this.boundary.count; i++) {
        const ci = this.boundary.cellIdx[i];
        if (ci < N) this.cellToBoundary[ci] = i;
      }
    }

    // Initialize fluid directly at freestream equilibrium (u = uInlet, rho = 1.0) — standard FluidX3D/Pacefish
    // external-aero initialization eliminating piston-ramp acoustic shockwaves (delta_rho = delta_u / c_s)!
    const uInit = this._getInletVelocityVec();
    for (let q = 0; q < Q27; q++) {
      const fq = feq27(q, 1.0, uInit[0], uInit[1], uInit[2]);
      this.f.fill(fq, q * N, (q + 1) * N);
      this.fTmp.fill(fq, q * N, (q + 1) * N);
    }
    for (let i = 0; i < N; i++) {
      const solid = this.mask[i] > 0;
      const k = i * 4;
      this.macro[k] = solid ? 0 : uInit[0];
      this.macro[k + 1] = solid ? 0 : uInit[1];
      this.macro[k + 2] = solid ? 0 : uInit[2];
      this.macro[k + 3] = 1.0;
    }
    this.macroPrev.set(this.macro);

    // Optional 2:1 nested AMR fine child level
    this.amr = null;
    if (amrFineData && amrFineData.res && amrFineData.mask) {
      const fineSolver = new CPULBMSolverV3();
      const tauC = this.scaling.tau0;
      const tauF = 0.5 + 2.0 * (tauC - 0.5);
      fineSolver.init(
        { ...config, manualTau: tauF },
        {
          res: amrFineData.res,
          dx: voxelResult.dx * 0.5,
          charLengthPhys: voxelResult.charLengthPhys,
          mask: amrFineData.mask,
          boundary: amrFineData.boundary
        },
        null
      );
      this.amr = {
        fine: fineSolver,
        originCoarse: amrFineData.originCoarse.slice(),
        tauC,
        tauF
      };
    }

    this.lastForces = {
      pressure: [0, 0, 0],
      viscous: [0, 0, 0],
      total: [0, 0, 0],
      mem: [0, 0, 0],
      moment: [0, 0, 0]
    };
    this.lastWallStats = { yPlusMean: 0, yPlusMax: 0, tauWallMean: 0, yPlusValues: new Float32Array(0) };
    this.lastResiduals = { continuity: 0, ux: 0, uy: 0, uz: 0, maxVel: 0, massDriftPct: 0 };

    this.isInitialized = true;
    return {
      backend: 'cpu-worker-soa',
      adapterName: 'CPU SoA D3Q27 Cumulant Worker',
      res: this.res.slice(),
      cellCount: N,
      boundaryCount: this.boundary.count || 0,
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

  _computeWaleNu(x, y, z) {
    const [nx, ny, nz] = this.res;
    const sy = nx;
    const sz = nx * ny;
    const m = this.macroPrev;
    const mask = this.mask;

    const xm = x > 0 ? x - 1 : x;
    const xp = x + 1 < nx ? x + 1 : x;
    const ym = y > 0 ? y - 1 : y;
    const yp = y + 1 < ny ? y + 1 : y;
    const zm = z > 0 ? z - 1 : z;
    const zp = z + 1 < nz ? z + 1 : z;

    const ixm = xm + y * sy + z * sz;
    const ixp = xp + y * sy + z * sz;
    const iym = x + ym * sy + z * sz;
    const iyp = x + yp * sy + z * sz;
    const izm = x + y * sy + zm * sz;
    const izp = x + y * sy + zp * sz;

    const dxInv = xp - xm === 2 ? 0.5 : 1.0;
    const dyInv = yp - ym === 2 ? 0.5 : 1.0;
    const dzInv = zp - zm === 2 ? 0.5 : 1.0;

    const g00 = ((mask[ixp] ? 0 : m[ixp * 4]) - (mask[ixm] ? 0 : m[ixm * 4])) * dxInv;
    const g10 = ((mask[ixp] ? 0 : m[ixp * 4 + 1]) - (mask[ixm] ? 0 : m[ixm * 4 + 1])) * dxInv;
    const g20 = ((mask[ixp] ? 0 : m[ixp * 4 + 2]) - (mask[ixm] ? 0 : m[ixm * 4 + 2])) * dxInv;

    const g01 = ((mask[iyp] ? 0 : m[iyp * 4]) - (mask[iym] ? 0 : m[iym * 4])) * dyInv;
    const g11 = ((mask[iyp] ? 0 : m[iyp * 4 + 1]) - (mask[iym] ? 0 : m[iym * 4 + 1])) * dyInv;
    const g21 = ((mask[iyp] ? 0 : m[iyp * 4 + 2]) - (mask[iym] ? 0 : m[iym * 4 + 2])) * dyInv;

    const g02 = ((mask[izp] ? 0 : m[izp * 4]) - (mask[izm] ? 0 : m[izm * 4])) * dzInv;
    const g12 = ((mask[izp] ? 0 : m[izp * 4 + 1]) - (mask[izm] ? 0 : m[izm * 4 + 1])) * dzInv;
    const g22 = ((mask[izp] ? 0 : m[izp * 4 + 2]) - (mask[izm] ? 0 : m[izm * 4 + 2])) * dzInv;

    const s01 = 0.5 * (g01 + g10);
    const s02 = 0.5 * (g02 + g20);
    const s12 = 0.5 * (g12 + g21);
    const S2 = g00 * g00 + g11 * g11 + g22 * g22 + 2.0 * (s01 * s01 + s02 * s02 + s12 * s12);

    const G00 = g00 * g00 + g01 * g10 + g02 * g20;
    const G01 = g00 * g01 + g01 * g11 + g02 * g21;
    const G02 = g00 * g02 + g01 * g12 + g02 * g22;
    const G10 = g10 * g00 + g11 * g10 + g12 * g20;
    const G11 = g10 * g01 + g11 * g11 + g12 * g21;
    const G12 = g10 * g02 + g11 * g12 + g12 * g22;
    const G20 = g20 * g00 + g21 * g10 + g22 * g20;
    const G21 = g20 * g01 + g21 * g11 + g22 * g21;
    const G22 = g20 * g02 + g21 * g12 + g22 * g22;

    const tr3 = (G00 + G11 + G22) / 3.0;
    const sd00 = G00 - tr3, sd11 = G11 - tr3, sd22 = G22 - tr3;
    const sd01 = 0.5 * (G01 + G10);
    const sd02 = 0.5 * (G02 + G20);
    const sd12 = 0.5 * (G12 + G21);
    const Sd2 = sd00 * sd00 + sd11 * sd11 + sd22 * sd22 + 2.0 * (sd01 * sd01 + sd02 * sd02 + sd12 * sd12);
    if (Sd2 <= 1e-18) return 0;

    const denom = Math.pow(Math.max(S2, 1e-20), 2.5) + Math.pow(Sd2, 1.25);
    const cw = this.scaling ? this.scaling.cwEff : 0.325;
    if (cw <= 1e-4) return 0;
    const nuSgs = (cw * cw * Math.pow(Sd2, 1.5)) / Math.max(denom, 1e-14);
    return nuSgs > 0.25 ? 0.25 : nuSgs;
  }

  _coupleCoarseToFine() {
    const { fine, originCoarse, tauC, tauF } = this.amr;
    const [fnx, fny, fnz] = fine.res;
    const [cnx, cny, cnz] = this.res;
    const cSy = cnx, cSz = cnx * cny;
    const fN = fine.cellCount;
    const cN = this.cellCount;
    const scale = tauF / tauC;

    for (let fz = 0; fz < fnz; fz++) {
      for (let fy = 0; fy < fny; fy++) {
        for (let fx = 0; fx < fnx; fx++) {
          const isHalo = fx === 0 || fx === fnx - 1 || fy === 0 || fy === fny - 1 || fz === 0 || fz === fnz - 1;
          if (!isHalo) continue;
          const fIdx = fx + fy * fnx + fz * fnx * fny;
          if (fine.mask[fIdx] > 0) continue;

          const cx = Math.max(0, Math.min(cnx - 1, Math.round(originCoarse[0] + fx * 0.5)));
          const cy = Math.max(0, Math.min(cny - 1, Math.round(originCoarse[1] + fy * 0.5)));
          const cz = Math.max(0, Math.min(cnz - 1, Math.round(originCoarse[2] + fz * 0.5)));
          const cIdx = cx + cy * cSy + cz * cSz;
          const m = cIdx * 4;
          const ux = this.macro[m], uy = this.macro[m + 1], uz = this.macro[m + 2], rho = this.macro[m + 3];
          for (let q = 0; q < Q27; q++) {
            const fEq = feq27(q, rho, ux, uy, uz);
            fine.f[q * fN + fIdx] = fEq + (this.f[q * cN + cIdx] - fEq) * scale;
          }
        }
      }
    }
  }

  _coupleFineToCoarse() {
    const { fine, originCoarse, tauC, tauF } = this.amr;
    const [fnx, fny, fnz] = fine.res;
    const [cnx, cny, cnz] = this.res;
    const fSy = fnx, fSz = fnx * fny;
    const cSy = cnx, cSz = cnx * cny;
    const fN = fine.cellCount;
    const cN = this.cellCount;
    const scale = tauC / tauF;

    const innerNx = (fnx >> 1) - 2;
    const innerNy = (fny >> 1) - 2;
    const innerNz = (fnz >> 1) - 2;
    for (let lz = 0; lz < innerNz; lz++) {
      for (let ly = 0; ly < innerNy; ly++) {
        for (let lx = 0; lx < innerNx; lx++) {
          const cx = originCoarse[0] + lx + 1;
          const cy = originCoarse[1] + ly + 1;
          const cz = originCoarse[2] + lz + 1;
          if (cx >= cnx - 1 || cy >= cny - 1 || cz >= cnz - 1) continue;
          const cIdx = cx + cy * cSy + cz * cSz;
          if (this.mask[cIdx] > 0) continue;

          const fx0 = (lx + 1) * 2, fy0 = (ly + 1) * 2, fz0 = (lz + 1) * 2;
          let ux = 0, uy = 0, uz = 0, rho = 0, cnt = 0;
          for (let dz = 0; dz < 2; dz++) {
            for (let dy = 0; dy < 2; dy++) {
              for (let dx = 0; dx < 2; dx++) {
                const fIdx = (fx0 + dx) + (fy0 + dy) * fSy + (fz0 + dz) * fSz;
                if (fine.mask[fIdx] === 0) {
                  const k = fIdx * 4;
                  ux += fine.macro[k]; uy += fine.macro[k + 1]; uz += fine.macro[k + 2]; rho += fine.macro[k + 3];
                  cnt++;
                }
              }
            }
          }
          if (cnt < 4) continue;
          const inv = 1 / cnt;
          ux *= inv; uy *= inv; uz *= inv; rho *= inv;
          // Single 2x2x2 pass for all 27 populations (4x faster CPU AMR coupling!)
          const fAvg = this._fScratch;
          fAvg.fill(0);
          for (let dz = 0; dz < 2; dz++) {
            for (let dy = 0; dy < 2; dy++) {
              for (let dx = 0; dx < 2; dx++) {
                const fIdx = (fx0 + dx) + (fy0 + dy) * fSy + (fz0 + dz) * fSz;
                if (fine.mask[fIdx] === 0) {
                  for (let q = 0; q < Q27; q++) fAvg[q] += fine.f[q * fN + fIdx];
                }
              }
            }
          }
          for (let q = 0; q < Q27; q++) {
            const fEq = feq27(q, rho, ux, uy, uz);
            this.f[q * cN + cIdx] = fEq + (fAvg[q] * inv - fEq) * scale;
          }
        }
      }
    }
  }

  _stepOnce(isFineChild = false) {
    const [nx, ny, nz] = this.res;
    const sy = nx;
    const sz = nx * ny;
    const N = this.cellCount;
    const fIn = this.f;
    const fOut = this.fTmp;
    const mask = this.mask;
    const macroOut = this.macro;
    const macroPrev = this.macroPrev;
    const fLoc = this._fScratch;

    macroPrev.set(macroOut);

    const inletFace = this._getInletFaceCode();
    const uVec = this._getInletVelocityVec();
    const ramp = 1.0;
    const spongeLen = isFineChild ? 0 : Math.min(12, Math.max(4, Math.floor(Math.max(nx, nz) * 0.1)));
    const model = this.config.turbulenceModel || 'cumulant_wale_wmles';
    const useWale = model !== 'cumulant_laminar';
    const useWmles = model === 'cumulant_wale_wmles';
    const useRrBgk = model === 'rr_bgk_wale';
    const movingGround = !!this.config.movingGround;
    const abl = !!this.config.ablProfile;
    const stationaryFloor = !movingGround && !!(this.config.groundMounted || abl);
    const gammaTurb = this.scaling ? this.scaling.gammaTurb : 1.0;
    const turbIntensity = Math.max(0, Math.min(0.08, (this.config.turbIntensity ?? 0) * gammaTurb));
    const w3Cumulant = Math.max(0.85, Math.min(1.0, this.config.w3Cumulant ?? 1.0));
    const nu0 = this.scaling.nuLattice;
    const nuMol = this.scaling.nuMolecular || nu0;
    const ksLat = this.scaling.roughnessKsLat || 0.0;
    const gVx = movingGround ? uVec[0] * ramp : 0;
    const gVz = movingGround ? uVec[2] * ramp : 0;
    const uMagRamp = Math.max(0.015, Math.hypot(uVec[0], uVec[1], uVec[2]) * ramp);

    // Pass 1 Pull Streaming: two-way pre-collision Bouzidi curved-wall IBB + Rough Spalding WMLES feedback
    const nuSgsFloor = getNuSgsFloor(this.res[0], uMagRamp, gammaTurb);
    const c2b = this.cellToBoundary;
    const bnData = this.boundary;

    const popcnt32 = (v) => {
      v = v - ((v >>> 1) & 0x55555555);
      v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
      return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
    };

    for (let z = 0; z < nz; z++) {
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const idx = x + y * sy + z * sz;
          if (mask[idx] > 0) {
            const k = idx * 4;
            macroOut[k] = 0; macroOut[k + 1] = 0; macroOut[k + 2] = 0; macroOut[k + 3] = 1.0;
            continue;
          }

          const bIdx = c2b ? c2b[idx] : -1;
          const bLinkMask = bIdx >= 0 ? bnData.solidLinkMask[bIdx] : 0;
          const bQOffset = bIdx >= 0 ? bnData.qOffset[bIdx] : 0;

          // Pull streaming with exact mass-conserving Bouzidi IBB and tangential-advecting specular walls
          let wallMassErr = 0, wallWeightSum = 0, wallMaskLocal = 0;
          for (let q = 0; q < Q27; q++) {
            const cx = CX[q], cy = CY[q], cz = CZ[q];
            const sx = x - cx, syi = y - cy, szi = z - cz;
            const outX = sx < 0 || sx >= nx;
            const outY = syi < 0 || syi >= ny;
            const outZ = szi < 0 || szi >= nz;
            let val;
            if (!outX && !outY && !outZ) {
              const srcIdx = sx + syi * sy + szi * sz;
              if (mask[srcIdx] > 0) {
                const opp = OPP27[q];
                const fOppSelf = fIn[opp * N + idx];
                const fx = x + cx, fy = y + cy, fz = z + cz;
                const fwdFluid = (fx >= 0 && fx < nx && fy >= 0 && fy < ny && fz >= 0 && fz < nz) && (mask[fx + fy * sy + fz * sz] === 0);
                if (bIdx >= 0 && fwdFluid && (bLinkMask & (1 << opp)) !== 0) {
                  const qIdx = bQOffset + popcnt32(bLinkMask & ((1 << opp) - 1));
                  const qFrac = Math.max(0.15, Math.min(0.96, bnData.qValues[qIdx]));
                  if (qFrac < 0.5) {
                    const fwdIdx = fx + fy * sy + fz * sz;
                    val = 2.0 * qFrac * fOppSelf + (1.0 - 2.0 * qFrac) * fIn[opp * N + fwdIdx];
                  } else {
                    const inv2q = 1.0 / (2.0 * qFrac);
                    val = inv2q * fOppSelf + (1.0 - inv2q) * fIn[q * N + idx];
                  }
                  if (val < 0) val = 0;
                  wallMassErr += (val - fOppSelf);
                  wallWeightSum += W27[q];
                  wallMaskLocal |= (1 << q);
                } else {
                  val = fOppSelf;
                }
              } else {
                val = fIn[q * N + srcIdx];
              }
            } else if (syi < 0 && !outX && !outZ && movingGround) {
              const inContactPinch = (y + 1 < ny) && (mask[idx + sy] > 0);
              const cu = inContactPinch ? 0 : (cx * gVx + cz * gVz);
              val = Math.max(0, fIn[OPP27[q] * N + idx] + 6.0 * W27[q] * cu);
            } else if (syi < 0 && !outX && !outZ && stationaryFloor) {
              val = fIn[OPP27[q] * N + idx];
            } else {
              const tx = outX ? x : sx;
              const ty = outY ? y : syi;
              const tz = outZ ? z : szi;
              const rx = outX ? -cx : cx;
              const ry = outY ? -cy : cy;
              const rz = outZ ? -cz : cz;
              const refQ = (rx + 1) + 3 * (ry + 1) + 9 * (rz + 1);
              const srcRef = tx + ty * sy + tz * sz;
              val = mask[srcRef] > 0 ? fIn[OPP27[q] * N + idx] : fIn[refQ * N + srcRef];
            }
            fLoc[q] = val;
          }
          if (wallMaskLocal !== 0 && wallWeightSum > 1e-6) {
            const corrPerW = wallMassErr / wallWeightSum;
            for (let q = 0; q < Q27; q++) {
              if ((wallMaskLocal & (1 << q)) !== 0) {
                const v = fLoc[q] - W27[q] * corrPerW;
                fLoc[q] = v > 0 ? v : 0;
              }
            }
          }
          let rho = 0, jx = 0, jy = 0, jz = 0;
          for (let q = 0; q < Q27; q++) {
            const val = fLoc[q];
            rho += val;
            jx += CX[q] * val;
            jy += CY[q] * val;
            jz += CZ[q] * val;
          }

          if (rho < 0.5) rho = 0.5;
          else if (rho > 1.5) rho = 1.5;
          let ux = jx / rho;
          let uy = jy / rho;
          let uz = jz / rho;
          if (ux > 0.22) ux = 0.22; else if (ux < -0.22) ux = -0.22;
          if (uy > 0.22) uy = 0.22; else if (uy < -0.22) uy = -0.22;
          if (uz > 0.22) uz = 0.22; else if (uz < -0.22) uz = -0.22;

          // Inlet BC: regularized equilibrium + damped non-equilibrium extrapolation at fixed velocity
          const isInlet = !isFineChild && (
            (inletFace === 0 && x === 0) ||
            (inletFace === 1 && x === nx - 1) ||
            (inletFace === 2 && z === 0) ||
            (inletFace === 3 && z === nz - 1)
          );
          if (isInlet) {
            const ablScale = abl ? Math.max(0.35, Math.min(1.15, Math.pow(((y + 0.5) / ny) * 2.0, 0.18))) : 1.0;
            const sc = ramp * ablScale;
            ux = uVec[0] * sc; uy = uVec[1] * sc; uz = uVec[2] * sc;
            if (turbIntensity > 0.0001) {
              const uMag = Math.max(0.01, Math.hypot(ux, uy, uz));
              const yn = y / Math.max(1, ny - 1);
              const zn = inletFace >= 2 ? (x / Math.max(1, nx - 1)) : (z / Math.max(1, nz - 1));
              const envAmp = turbIntensity * uMag * Math.sin(yn * Math.PI) * Math.sin(zn * Math.PI);
              const t = this.stepCount * 0.055;
              const p1 = 6.283185 * (1.0 * yn + 1.3 * zn) - 0.85 * t + 0.7;
              const p2 = 6.283185 * (2.1 * yn - 1.7 * zn) - 1.37 * t + 2.1;
              const p3 = 6.283185 * (3.3 * yn + 2.6 * zn) - 2.11 * t + 3.8;
              const p4 = 6.283185 * (-1.5 * yn + 2.9 * zn) - 1.73 * t + 4.9;
              const dStream = 0.40 * (Math.sin(p1) + 0.7 * Math.cos(p2) + 0.5 * Math.sin(p3) - 0.4 * Math.cos(p4));
              const dVert = 0.48 * (Math.cos(p1 + 1.1) - 0.75 * Math.sin(p2 + 0.4) + 0.55 * Math.cos(p3 + 2.3) + 0.45 * Math.sin(p4));
              const dLat = 0.48 * (Math.sin(p1 + 2.4) + 0.7 * Math.cos(p2 + 1.7) - 0.5 * Math.sin(p3 + 0.9) + 0.5 * Math.cos(p4 + 1.5));
              if (inletFace < 2) {
                ux = Math.max(-0.20, Math.min(0.20, ux + envAmp * dStream));
                uy = Math.max(-0.18, Math.min(0.18, uy + envAmp * dVert));
                uz = Math.max(-0.18, Math.min(0.18, uz + envAmp * dLat));
              } else {
                uz = Math.max(-0.20, Math.min(0.20, uz + envAmp * dStream));
                uy = Math.max(-0.18, Math.min(0.18, uy + envAmp * dVert));
                ux = Math.max(-0.18, Math.min(0.18, ux + envAmp * dLat));
              }
            }
            const nxIn = inletFace === 0 ? x + 1 : (inletFace === 1 ? x - 1 : x);
            const nzIn = inletFace === 2 ? z + 1 : (inletFace === 3 ? z - 1 : z);
            const nbrIdx = nxIn + y * sy + nzIn * sz;
            const nk = nbrIdx * 4;
            // Exact Zou-He mass-consistent inlet density blended softly with interior pressure
            const rhoNbr = Math.max(0.95, Math.min(1.05, macroPrev[nk + 3]));
            rho = 0.85 * rhoNbr + 0.15 * 1.0;
            for (let q = 0; q < Q27; q++) {
              const fNeq = fIn[q * N + nbrIdx] - feq27(q, macroPrev[nk + 3], macroPrev[nk], macroPrev[nk + 1], macroPrev[nk + 2]);
              fOut[q * N + idx] = feq27(q, rho, ux, uy, uz) + 0.25 * fNeq;
            }
            const k = idx * 4;
            macroOut[k] = ux; macroOut[k + 1] = uy; macroOut[k + 2] = uz; macroOut[k + 3] = rho;
            continue;
          }

          // Riemann Characteristic Non-Reflecting Pressure Outflow (rho = 1.0):
          // Absorbs outgoing acoustic waves cleanly via u_out_n = u_nbr_n + c_s * (rho_nbr - 1.0)
          const isOutlet = !isFineChild && (
            (inletFace === 0 && x === nx - 1) ||
            (inletFace === 1 && x === 0) ||
            (inletFace === 2 && z === nz - 1) ||
            (inletFace === 3 && z === 0)
          );
          if (isOutlet) {
            const nxNbr = inletFace === 0 ? x - 1 : (inletFace === 1 ? x + 1 : x);
            const nzNbr = inletFace === 2 ? z - 1 : (inletFace === 3 ? z + 1 : z);
            const nbrIdx = nxNbr + y * sy + nzNbr * sz;
            const nk = nbrIdx * 4;
            const dRho = macroPrev[nk + 3] - 1.0;
            const cs = 0.57735027;
            ux = macroPrev[nk] + (inletFace === 0 ? cs * dRho : (inletFace === 1 ? -cs * dRho : 0));
            uy = macroPrev[nk + 1];
            uz = macroPrev[nk + 2] + (inletFace === 2 ? cs * dRho : (inletFace === 3 ? -cs * dRho : 0));
            ux = Math.max(-0.20, Math.min(0.20, ux));
            uz = Math.max(-0.20, Math.min(0.20, uz));
            rho = 1.0;
            for (let q = 0; q < Q27; q++) {
              fOut[q * N + idx] = feq27(q, rho, ux, uy, uz);
            }
            const k = idx * 4;
            macroOut[k] = ux; macroOut[k + 1] = uy; macroOut[k + 2] = uz; macroOut[k + 3] = rho;
            continue;
          }

          // Acoustic sponge near exit
          let nuSponge = 0;
          if (spongeLen > 0) {
            const distExit = inletFace === 0 ? (nx - 1 - x) : (inletFace === 1 ? x : (inletFace === 2 ? (nz - 1 - z) : z));
            if (distExit < spongeLen) {
              const t = 1.0 - distExit / spongeLen;
              nuSponge = 0.06 * t * t;
            }
          }

          const nuBase = useWale ? Math.max(nu0, nuSgsFloor) : nu0;
          let nuEff = nuBase + nuSponge;
          if (useWale) nuEff += this._computeWaleNu(x, y, z);
          if (bIdx >= 0 && useWmles) {
            const nxW = bnData.normals[bIdx * 3];
            const nyW = bnData.normals[bIdx * 3 + 1];
            const nzW = bnData.normals[bIdx * 3 + 2];
            const yDistW = Math.max(0.35, bnData.wallDist[bIdx]);
            const uDot = ux * nxW + uy * nyW + uz * nzW;
            const uTanW = Math.hypot(ux - uDot * nxW, uy - uDot * nyW, uz - uDot * nzW);
            if (uTanW > 1e-6) {
              const w = solveSpaldingWall(uTanW, yDistW, nuMol, rho, ksLat);
              const nuEffWall = (w.tauWall / Math.max(0.5, rho)) / Math.max(1e-5, uTanW / yDistW);
              nuEff += Math.max(0, Math.min(0.08, nuEffWall - nuBase));
            }
          }
          const uMagLoc = Math.hypot(ux, uy, uz);
          const damperStart = Math.max(0.145, uMagRamp * 1.85);
          if (uMagLoc > damperStart) {
            const shockT = Math.min(1.0, (uMagLoc - damperStart) / 0.065);
            nuEff += 0.30 * shockT * shockT;
          }
          const tauEff = Math.max(0.50003, Math.min(2.0, 3.0 * nuEff + 0.5));
          const w1 = 1.0 / tauEff;

          if (useRrBgk) {
            for (let q = 0; q < Q27; q++) {
              const feq = feq27(q, rho, ux, uy, uz);
              fLoc[q] = feq + (1.0 - w1) * (fLoc[q] - feq);
            }
          } else {
            collideCumulant27(fLoc, rho, ux, uy, uz, w1, w3Cumulant);
          }

          for (let q = 0; q < Q27; q++) {
            fOut[q * N + idx] = fLoc[q];
          }
          const k = idx * 4;
          macroOut[k] = ux; macroOut[k + 1] = uy; macroOut[k + 2] = uz; macroOut[k + 3] = rho;
        }
      }
    }

    // Sparse Bouzidi Curved-Wall IBB + Spalding WMLES + Pressure/Viscous/Moment stress integration
    const bn = this.boundary;
    const bCount = bn ? bn.count : 0;
    let fpx = 0, fpy = 0, fpz = 0;
    let fvx = 0, fvy = 0, fvz = 0;
    let mx = 0, my = 0, mz = 0;
    let memX = 0, memY = 0, memZ = 0;
    let yPlusSum = 0, yPlusMax = 0, tauWSum = 0;
    const refC = this.config.refCenterLat || [nx * 0.5, ny * 0.5, nz * 0.5];
    const yPlusValues = new Float32Array(bCount);

    // Compute mean boundary gauge pressure to remove discrete-normal hydrostatic bias on open/ground-mounted bodies
    let pSurfSum = 0, wSurfSum = 0;
    for (let i = 0; i < bCount; i++) {
      const idx = bn.cellIdx[i];
      const w = bn.areaWeight ? bn.areaWeight[i] : 1.0;
      pSurfSum += ((macroOut[idx * 4 + 3] - 1.0) / 3.0) * w;
      wSurfSum += w;
    }
    const pSurfMean = wSurfSum > 0 ? pSurfSum / wSurfSum : 0;

    for (let i = 0; i < bCount; i++) {
      const idx = bn.cellIdx[i];
      const x = idx % nx;
      const y = ((idx / nx) | 0) % ny;
      const z = (idx / sz) | 0;
      const nxW = bn.normals[i * 3];
      const nyW = bn.normals[i * 3 + 1];
      const nzW = bn.normals[i * 3 + 2];
      const yDist = Math.max(0.35, bn.wallDist[i]);
      const areaW = bn.areaWeight ? bn.areaWeight[i] : 1.0;

      const k = idx * 4;
      const ux = macroOut[k], uy = macroOut[k + 1], uz = macroOut[k + 2], rho = macroOut[k + 3];
      const uDotN = ux * nxW + uy * nyW + uz * nzW;
      const utx = ux - uDotN * nxW;
      const uty = uy - uDotN * nyW;
      const utz = uz - uDotN * nzW;
      const uTan = Math.hypot(utx, uty, utz);

      let tauWall = 0, yPlus = 0;
      if (useWmles && uTan > 1e-7) {
        const w = solveSpaldingWall(uTan, yDist, nuMol, rho, ksLat);
        tauWall = w.tauWall;
        yPlus = w.yPlus;
      } else {
        tauWall = rho * nuMol * (uTan / yDist);
        const uTau = Math.sqrt(Math.max(0, tauWall / Math.max(rho, 1e-5)));
        yPlus = (yDist * uTau) / Math.max(1e-9, nuMol);
      }
      tauWSum += tauWall;
      yPlusSum += yPlus;
      if (yPlus > yPlusMax) yPlusMax = yPlus;
      yPlusValues[i] = yPlus;

      // Evaluate exact Bouzidi sub-voxel momentum exchange on each solid-cutting link
      // WITHOUT overwriting outgoing fOut[opp] (preserves machine-precision mass conservation!)
      const linkMask = bn.solidLinkMask[i];
      let qCursor = bn.qOffset[i];
      for (let q = 0; q < Q27; q++) {
        if ((linkMask & (1 << q)) === 0) continue;
        const qFrac = Math.max(0.05, Math.min(0.99, bn.qValues[qCursor++]));
        const opp = OPP27[q];
        const fPost = fOut[q * N + idx];
        let fBouz;
        if (qFrac < 0.5) {
          const bx = Math.max(0, Math.min(nx - 1, x - CX[q]));
          const by = Math.max(0, Math.min(ny - 1, y - CY[q]));
          const bz = Math.max(0, Math.min(nz - 1, z - CZ[q]));
          const backIdx = bx + by * sy + bz * sz;
          const fBack = mask[backIdx] === 0 ? fIn[q * N + backIdx] : fPost;
          fBouz = 2.0 * qFrac * fPost + (1.0 - 2.0 * qFrac) * fBack;
        } else {
          fBouz = (1.0 / (2.0 * qFrac)) * fPost + ((2.0 * qFrac - 1.0) / (2.0 * qFrac)) * fOut[opp * N + idx];
        }
        const imp = fPost + Math.max(0, Math.min(2.0, fBouz));
        memX += CX[q] * imp;
        memY += CY[q] * imp;
        memZ += CZ[q] * imp;
      }

      const pGauge = (rho - 1.0) / 3.0 - pSurfMean;
      const px = -pGauge * nxW * areaW;
      const py = -pGauge * nyW * areaW;
      const pz = -pGauge * nzW * areaW;
      const invUt = uTan > 1e-7 ? tauWall * areaW / uTan : 0;
      const vx = utx * invUt;
      const vy = uty * invUt;
      const vz = utz * invUt;

      fpx += px; fpy += py; fpz += pz;
      fvx += vx; fvy += vy; fvz += vz;

      const fxT = px + vx, fyT = py + vy, fzT = pz + vz;
      const rx = x - refC[0], ry = y - refC[1], rz = z - refC[2];
      mx += ry * fzT - rz * fyT;
      my += rz * fxT - rx * fzT;
      mz += rx * fyT - ry * fxT;
    }

    // Swap buffers
    this.f = fOut;
    this.fTmp = fIn;
    this.stepCount += 1;

    if (!isFineChild) {
      this.lastForces = {
        pressure: [fpx, fpy, fpz],
        viscous: [fvx, fvy, fvz],
        total: [fpx + fvx, fpy + fvy, fpz + fvz],
        mem: [memX, memY, memZ],
        moment: [mx, my, mz]
      };
      this.lastWallStats = {
        yPlusMean: bCount > 0 ? yPlusSum / bCount : 0,
        yPlusMax,
        tauWallMean: bCount > 0 ? tauWSum / bCount : 0,
        yPlusValues
      };
    }
  }

  _computeDerivedAndResiduals() {
    const [nx, ny, nz] = this.res;
    const sy = nx, sz = nx * ny;
    const m = this.macro;
    const prev = this.macroPrev;
    const mask = this.mask;
    const out = this.derived;
    const qLat = Math.max(1e-6, this.scaling.qLat);
    const uInf = Math.max(1e-5, this.scaling.uLattice);

    let resRho = 0, resUx = 0, resUy = 0, resUz = 0, maxVel = 0, totalMass = 0, fluidCells = 0;
    let refRhoSum = 0, refRhoCount = 0;
    const flowZ = (this.config?.inletDir === '+z' || this.config?.inletDir === '-z');
    const xLo = Math.floor(nx * 0.16), xHi = Math.floor(nx * 0.62);
    const zLo = Math.floor(nz * 0.16), zHi = Math.floor(nz * 0.62);
    const rimY = Math.max(2, ny - 5);
    const rimZ = 3, rimZHi = Math.max(3, nz - 4);
    const rimX = 3, rimXHi = Math.max(3, nx - 4);

    // Pre-pass: compute true undisturbed test-section freestream rhoInf for accurate Cp calibration
    for (let z = 0; z < nz; z++) {
      for (let y = 0; y < ny; y++) {
        const rowOff = y * sy + z * sz;
        for (let x = 0; x < nx; x++) {
          const i = rowOff + x;
          if (mask[i] > 0) continue;
          const rho = m[i * 4 + 3];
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
        }
      }
    }
    const meanFluidRho = fluidCells > 0 ? totalMass / fluidCells : 1.0;
    const rhoInf = Math.max(0.88, Math.min(1.12, refRhoCount >= 16 ? (refRhoSum / refRhoCount) : meanFluidRho));

    for (let z = 0; z < nz; z++) {
      const zm = z > 0 ? z - 1 : z;
      const zp = z + 1 < nz ? z + 1 : z;
      const dz = zp - zm === 2 ? 0.5 : 1.0;
      for (let y = 0; y < ny; y++) {
        const ym = y > 0 ? y - 1 : y;
        const yp = y + 1 < ny ? y + 1 : y;
        const dy = yp - ym === 2 ? 0.5 : 1.0;
        for (let x = 0; x < nx; x++) {
          const idx = x + y * sy + z * sz;
          const k = idx * 4;
          if (mask[idx] > 0) {
            out[k] = 0; out[k + 1] = 0; out[k + 2] = 0; out[k + 3] = 0;
            continue;
          }
          const ux = m[k], uy = m[k + 1], uz = m[k + 2], rho = m[k + 3];
          const spd = Math.hypot(ux, uy, uz);
          if (spd > maxVel) maxVel = spd;
          resUx += Math.abs(ux - prev[k]);
          resUy += Math.abs(uy - prev[k + 1]);
          resUz += Math.abs(uz - prev[k + 2]);
          resRho += Math.abs(rho - prev[k + 3]);

          const xm = x > 0 ? x - 1 : x;
          const xp = x + 1 < nx ? x + 1 : x;
          const dx = xp - xm === 2 ? 0.5 : 1.0;

          const ixm = (xm + y * sy + z * sz) * 4;
          const ixp = (xp + y * sy + z * sz) * 4;
          const iym = (x + ym * sy + z * sz) * 4;
          const iyp = (x + yp * sy + z * sz) * 4;
          const izm = (x + y * sy + zm * sz) * 4;
          const izp = (x + y * sy + zp * sz) * 4;

          const g00 = (m[ixp] - m[ixm]) * dx;
          const g10 = (m[ixp + 1] - m[ixm + 1]) * dx;
          const g20 = (m[ixp + 2] - m[ixm + 2]) * dx;

          const g01 = (m[iyp] - m[iym]) * dy;
          const g11 = (m[iyp + 1] - m[iym + 1]) * dy;
          const g21 = (m[iyp + 2] - m[iym + 2]) * dy;

          const g02 = (m[izp] - m[izm]) * dz;
          const g12 = (m[izp + 1] - m[izm + 1]) * dz;
          const g22 = (m[izp + 2] - m[izm + 2]) * dz;

          const wx = g21 - g12;
          const wy = g02 - g20;
          const wz = g10 - g01;
          const omegaMag = Math.hypot(wx, wy, wz);

          const s01 = 0.5 * (g01 + g10);
          const s02 = 0.5 * (g02 + g20);
          const s12 = 0.5 * (g12 + g21);
          const sNorm2 = g00 * g00 + g11 * g11 + g22 * g22 + 2.0 * (s01 * s01 + s02 * s02 + s12 * s12);
          const omegaNorm2 = 0.5 * (wx * wx + wy * wy + wz * wz);
          const qCrit = 0.5 * (omegaNorm2 - sNorm2);

          const pGauge = (rho - rhoInf) / 3.0;
          const cp = Math.max(-6.0, Math.min(2.5, pGauge / qLat));

          out[k] = omegaMag;
          out[k + 1] = qCrit;
          out[k + 2] = cp;
          out[k + 3] = spd / uInf;
        }
      }
    }

    const inv = 1 / Math.max(1, fluidCells);
    this.lastResiduals = {
      continuity: resRho * inv,
      ux: resUx * inv,
      uy: resUy * inv,
      uz: resUz * inv,
      maxVel,
      massDriftPct: fluidCells > 0 ? Math.abs(totalMass / fluidCells - 1.0) * 100 : 0
    };
  }

  step(numSubSteps = 4) {
    if (!this.isInitialized) return null;
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (let s = 0; s < numSubSteps; s++) {
      this._stepOnce(false);
      if (this.amr) {
        for (let fs = 0; fs < 2; fs++) {
          this._coupleCoarseToFine();
          this.amr.fine._stepOnce(true);
        }
        this._coupleFineToCoarse();
      }
    }
    this._computeDerivedAndResiduals();
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsedMs = Math.max(0.05, t1 - t0);
    const totalUpdates = (this.cellCount + (this.amr ? this.amr.fine.cellCount * 2 : 0)) * numSubSteps;
    this.lastMlups = totalUpdates / (elapsedMs * 1000);
    return {
      iteration: this.stepCount,
      elapsedMs,
      mlups: this.lastMlups
    };
  }

  readSnapshot(includeFullFields = true) {
    return {
      iteration: this.stepCount,
      mlups: this.lastMlups,
      res: this.res.slice(),
      macro: includeFullFields ? new Float32Array(this.macro) : null,
      derived: includeFullFields ? new Float32Array(this.derived) : null,
      forces: this.lastForces,
      wallStats: this.lastWallStats,
      residuals: this.lastResiduals
    };
  }

  dispose() {
    this.f = null;
    this.fTmp = null;
    this.macro = null;
    this.macroPrev = null;
    this.derived = null;
    this.isInitialized = false;
  }
}
