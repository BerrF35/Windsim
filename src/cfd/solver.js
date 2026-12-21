(function (root) {
    'use strict';

    const Q = 19;
    const E = [
        [0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
        [1, 1, 0], [-1, -1, 0], [1, -1, 0], [-1, 1, 0], [1, 0, 1], [-1, 0, -1], [1, 0, -1], [-1, 0, 1],
        [0, 1, 1], [0, -1, -1], [0, 1, -1], [0, -1, 1]
    ];
    const W = [
        1 / 3, 1 / 18, 1 / 18, 1 / 18, 1 / 18, 1 / 18, 1 / 18,
        1 / 36, 1 / 36, 1 / 36, 1 / 36, 1 / 36, 1 / 36, 1 / 36, 1 / 36,
        1 / 36, 1 / 36, 1 / 36, 1 / 36
    ];
    const OPP = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17];

    function findDir(ex, ey, ez) {
        for (let q = 0; q < Q; q++) {
            if (E[q][0] === ex && E[q][1] === ey && E[q][2] === ez) return q;
        }
        return 0;
    }

    const REFLECT_X = E.map(([ex, ey, ez]) => findDir(-ex, ey, ez));
    const REFLECT_Y = E.map(([ex, ey, ez]) => findDir(ex, -ey, ez));
    const REFLECT_Z = E.map(([ex, ey, ez]) => findDir(ex, ey, -ez));

    const SOLVER_MODES = {
        LAMINAR: 'laminar',
        LES: 'les',
        UNSUPPORTED: 'unsupported'
    };

    const LES_DEFAULTS = {
        smagorinskyCs: 0.12,
        delta: 1.0,
        tauMin: 0.51,
        tauMax: 2.0
    };

    const CLAMP_WINDOW_SIZE = 20;

    function computeFeq(q, rho, ux, uy, uz, u2) {
        const eu = E[q][0] * ux + E[q][1] * uy + E[q][2] * uz;
        return W[q] * rho * (1.0 + 3.0 * eu + 4.5 * eu * eu - 1.5 * u2);
    }

    function fnv1aHex(bytes) {
        let h1 = 0x811c9dc5;
        let h2 = 0x01000193;
        for (let i = 0; i < bytes.length; i++) {
            h1 ^= bytes[i];
            h1 = Math.imul(h1, 0x01000193) >>> 0;
            h2 ^= bytes[i] ^ (i & 0xff);
            h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
        }
        return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
    }

    class LBMSolver {
        constructor() {
            this.res = [0, 0, 0];
            this.config = null;
            this.domainSize = [0, 0, 0];
            this.mode = SOLVER_MODES.LAMINAR;
            this.lesSettings = { ...LES_DEFAULTS };
            this.f = null;
            this.f_tmp = null;
            this.mask = null;
            this.bc = [];
            this.rhoPrev = null;
            this.hasRhoPrev = false;
            this.clampHistory = [];
            this._feqScratch = new Float64Array(Q);
            this._stepForces = { x: 0, y: 0, z: 0 };
            this.stats = this._createEmptyStats(SOLVER_MODES.LAMINAR, 0.0, 0.5);
            this.isInitialized = false;
        }

        _createEmptyStats(mode, nu, tau) {
            return {
                iteration: 0,
                mass: 0,
                maxVel: 0,
                maxResidual: 0,
                initialMass: 0,
                forceX: 0,
                forceY: 0,
                forceZ: 0,
                diverged: false,
                divergenceReason: '',
                effectiveViscosity: this.createViscosityStats(mode, nu, tau)
            };
        }

        createViscosityStats(mode, nu, tau) {
            return {
                mode,
                nuMin: nu,
                nuMax: nu,
                nuMean: nu,
                tauMin: tau,
                tauMax: tau,
                tauMean: tau,
                rawTauMax: tau,
                tauClampCount: 0,
                totalTauClampCount: 0,
                lastStepClampCount: 0,
                recentClampCount: 0,
                cellCount: 0,
                smagorinskyCs: this.lesSettings ? this.lesSettings.smagorinskyCs : LES_DEFAULTS.smagorinskyCs,
                delta: this.lesSettings ? this.lesSettings.delta : LES_DEFAULTS.delta
            };
        }

        normalizeMode(mode) {
            if (mode === SOLVER_MODES.LES) return SOLVER_MODES.LES;
            if (!mode || mode === SOLVER_MODES.LAMINAR) return SOLVER_MODES.LAMINAR;
            return SOLVER_MODES.UNSUPPORTED;
        }

        configureMode(config) {
            this.mode = this.normalizeMode(config.solverMode || config.mode);
            this.config.solverMode = this.mode;
            const minAllowedTau = Math.max(config.tau || 0.51, LES_DEFAULTS.tauMin);
            const rawMin = Number.isFinite(config.lesTauMin) ? config.lesTauMin : minAllowedTau;
            this.lesSettings = {
                smagorinskyCs: Number.isFinite(config.smagorinskyCs) ? config.smagorinskyCs : LES_DEFAULTS.smagorinskyCs,
                delta: Number.isFinite(config.lesDelta) && config.lesDelta > 0 ? config.lesDelta : LES_DEFAULTS.delta,
                tauMin: Math.max(LES_DEFAULTS.tauMin, rawMin),
                tauMax: Number.isFinite(config.lesTauMax) ? config.lesTauMax : LES_DEFAULTS.tauMax
            };
        }

        init(domainSize, resolution, config, voxelMask) {
            if (!Array.isArray(resolution) || resolution.length !== 3 ||
                resolution.some((value) => !Number.isInteger(value) || value < 2)) {
                throw new Error('Resolution must contain three integer dimensions of at least 2');
            }
            const [nx, ny, nz] = resolution;
            const cellCount = nx * ny * nz;
            if (!Number.isSafeInteger(cellCount) || cellCount <= 0 || !config ||
                !Number.isFinite(config.tau) || config.tau < 0.501 ||
                !Number.isFinite(config.inletSpeed) || config.inletSpeed < 0 || config.inletSpeed > 0.2 ||
                !['+x', '-x', '+z', '-z'].includes(config.inletDir)) {
                throw new Error('Invalid LBM configuration');
            }
            if (voxelMask && voxelMask.length !== cellCount) {
                throw new Error('Obstacle mask length must match the domain resolution');
            }

            this.res = resolution.slice();
            this.config = { ...config };
            if (!Number.isFinite(this.config.uLattice)) {
                this.config.uLattice = this.config.inletSpeed;
            }
            this.domainSize = domainSize ? domainSize.slice() : [nx, ny, nz];
            this.configureMode(this.config);
            this.mask = voxelMask ? (voxelMask instanceof Uint8Array ? voxelMask.slice() : new Uint8Array(voxelMask)) : null;

            const size = cellCount * Q;
            this.f = new Float32Array(size);
            this.f_tmp = new Float32Array(size);
            this.rhoPrev = new Float32Array(cellCount);
            this.hasRhoPrev = false;
            this.clampHistory = [];

            const u0 = [0, 0, 0];
            const rho0 = 1.0;

            // z -> y -> x loop order, skipping solid cells completely
            for (let z = 0; z < nz; z++) {
                for (let y = 0; y < ny; y++) {
                    const rowOff = nx * (y + ny * z);
                    for (let x = 0; x < nx; x++) {
                        const idx = x + rowOff;
                        if (this.mask && this.mask[idx] > 0) continue;
                        this.setEquilibrium(idx, rho0, u0);
                    }
                }
            }

            const nu = this.baseLatticeViscosity();
            this.stats = this._createEmptyStats(this.mode, nu, this.config.tau);
            this.stats.initialMass = this.calculateTotalMass();
            this.stats.mass = this.stats.initialMass;
            this.bc = [{ type: 'inlet', dir: this.config.inletDir, speed: this.config.inletSpeed }];
            this.isInitialized = true;
        }

        setBoundaryConditions(bcArray) {
            this.bc = Array.isArray(bcArray) ? bcArray.slice() : [];
        }

        _getActiveInlet() {
            let dir = this.config.inletDir;
            let speed = this.config.inletSpeed;
            if (Array.isArray(this.bc)) {
                for (let i = 0; i < this.bc.length; i++) {
                    const entry = this.bc[i];
                    if (entry && entry.type === 'inlet') {
                        if (['+x', '-x', '+z', '-z'].includes(entry.dir)) dir = entry.dir;
                        if (Number.isFinite(entry.speed) && entry.speed >= 0 && entry.speed <= 0.2) speed = entry.speed;
                    }
                }
            }
            return { dir, speed };
        }

        setEquilibrium(cellIdx, rho, u) {
            const base = cellIdx * Q;
            const u2 = u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
            for (let q = 0; q < Q; q++) {
                const eu = E[q][0] * u[0] + E[q][1] * u[1] + E[q][2] * u[2];
                this.f[base + q] = W[q] * rho * (1.0 + 3.0 * eu + 4.5 * eu * eu - 1.5 * u2);
            }
        }

        step(numSubSteps = 1) {
            if (!this.isInitialized) return { status: 'error', message: 'Not initialized' };
            if (this.mode === SOLVER_MODES.UNSUPPORTED) {
                return {
                    status: 'error',
                    message: 'Unsupported solver mode',
                    mode: this.mode,
                    computeTimeMs: 0
                };
            }
            if (this.stats.diverged) {
                return {
                    status: 'diverged',
                    message: this.stats.divergenceReason || 'Solver diverged',
                    computeTimeMs: 0
                };
            }

            const steps = Math.max(1, Math.floor(numSubSteps));
            const start = performance.now();
            let fxSum = 0;
            let fySum = 0;
            let fzSum = 0;
            let completed = 0;

            for (let s = 0; s < steps; s++) {
                if (s === steps - 1) {
                    this._captureRhoPrev();
                }
                const ok = this.collisionAndStreaming();
                if (!ok) {
                    break;
                }
                fxSum += this._stepForces.x;
                fySum += this._stepForces.y;
                fzSum += this._stepForces.z;
                completed++;
                this.stats.iteration++;
            }

            const time = performance.now() - start;

            if (completed > 0) {
                // Time-averaged MEM forces across the substeps
                this.stats.forceX = fxSum / completed;
                this.stats.forceY = fySum / completed;
                this.stats.forceZ = fzSum / completed;
            }

            this.updateTelemetry();

            if (this.stats.diverged) {
                return {
                    status: 'diverged',
                    message: this.stats.divergenceReason || 'Physical stability limit exceeded',
                    iterations: completed,
                    computeTimeMs: time
                };
            }

            return {
                status: 'ok',
                iterations: completed,
                computeTimeMs: time
            };
        }

        _captureRhoPrev() {
            const [nx, ny, nz] = this.res;
            const count = nx * ny * nz;
            if (!this.rhoPrev || this.rhoPrev.length !== count) {
                this.rhoPrev = new Float32Array(count);
            }
            const f = this.f;
            const mask = this.mask;
            for (let i = 0; i < count; i++) {
                if (mask && mask[i] > 0) {
                    this.rhoPrev[i] = 0;
                    continue;
                }
                const base = i * Q;
                let rho = 0;
                for (let q = 0; q < Q; q++) {
                    rho += f[base + q];
                }
                this.rhoPrev[i] = rho;
            }
            this.hasRhoPrev = true;
        }

        collisionAndStreaming() {
            const [nx, ny, nz] = this.res;
            const tau0 = this.config.tau;
            const baseNu = this.baseLatticeViscosity();
            const f = this.f;
            const f_tmp = this.f_tmp;
            const mask = this.mask;
            const feq = this._feqScratch;
            const isLes = this.mode === SOLVER_MODES.LES;
            const csDelta = this.lesSettings.smagorinskyCs * this.lesSettings.delta;
            const csDeltaSq = csDelta * csDelta;
            const lesTauMin = Math.max(tau0, this.lesSettings.tauMin);
            const lesTauMax = this.lesSettings.tauMax;

            let fx = 0, fy = 0, fz = 0;
            let nuMin = Infinity, nuMax = -Infinity, nuSum = 0;
            let tauMin = Infinity, tauMax = -Infinity, tauSum = 0;
            let rawTauMax = -Infinity;
            let clampCount = 0;
            let fluidCellCount = 0;

            // 1. Collide + Non-Wrapping Stream to f_tmp (z -> y -> x cache-friendly order)
            for (let z = 0; z < nz; z++) {
                for (let y = 0; y < ny; y++) {
                    const rowOff = nx * (y + ny * z);
                    for (let x = 0; x < nx; x++) {
                        const idx = x + rowOff;
                        if (mask && mask[idx] > 0) continue;

                        const base = idx * Q;
                        const f0 = f[base], f1 = f[base + 1], f2 = f[base + 2], f3 = f[base + 3];
                        const f4 = f[base + 4], f5 = f[base + 5], f6 = f[base + 6], f7 = f[base + 7];
                        const f8 = f[base + 8], f9 = f[base + 9], f10 = f[base + 10], f11 = f[base + 11];
                        const f12 = f[base + 12], f13 = f[base + 13], f14 = f[base + 14], f15 = f[base + 15];
                        const f16 = f[base + 16], f17 = f[base + 17], f18 = f[base + 18];

                        const rho = f0 + f1 + f2 + f3 + f4 + f5 + f6 + f7 + f8 + f9 + f10 + f11 + f12 + f13 + f14 + f15 + f16 + f17 + f18;
                        let ux = f1 - f2 + f7 - f8 + f9 - f10 + f11 - f12 + f13 - f14;
                        let uy = f3 - f4 + f7 - f8 - f9 + f10 + f15 - f16 + f17 - f18;
                        let uz = f5 - f6 + f11 - f12 - f13 + f14 + f15 - f16 - f17 + f18;

                        if (!Number.isFinite(rho) || rho <= 0 || !Number.isFinite(ux) || !Number.isFinite(uy) || !Number.isFinite(uz)) {
                            this.stats.diverged = true;
                            this.stats.divergenceReason = `Non-finite or non-positive density (${rho}) at (${x},${y},${z})`;
                            return false;
                        }

                        ux /= rho;
                        uy /= rho;
                        uz /= rho;
                        const u2 = ux * ux + uy * uy + uz * uz;
                        if (u2 > 0.0625) { // speed > 0.25 lu/ts
                            this.stats.diverged = true;
                            this.stats.divergenceReason = `Velocity exceeded Mach stability bound (${Math.sqrt(u2).toFixed(4)} > 0.25) at (${x},${y},${z})`;
                            return false;
                        }

                        // Compute equilibrium populations
                        const c1 = 1.0 - 1.5 * u2;
                        feq[0] = (1 / 3) * rho * c1;
                        for (let q = 1; q < Q; q++) {
                            const eu = E[q][0] * ux + E[q][1] * uy + E[q][2] * uz;
                            feq[q] = W[q] * rho * (c1 + 3.0 * eu + 4.5 * eu * eu);
                        }

                        let tauEff = tau0;
                        let nuEff = baseNu;

                        if (isLes) {
                            // O(1) local non-equilibrium stress tensor Pi^(1) with zero neighbor reads
                            let pxx = 0, pyy = 0, pzz = 0, pxy = 0, pxz = 0, pyz = 0;
                            for (let q = 1; q < Q; q++) {
                                const fneq = f[base + q] - feq[q];
                                const ex = E[q][0], ey = E[q][1], ez = E[q][2];
                                pxx += ex * ex * fneq;
                                pyy += ey * ey * fneq;
                                pzz += ez * ez * fneq;
                                pxy += ex * ey * fneq;
                                pxz += ex * ez * fneq;
                                pyz += ey * ez * fneq;
                            }
                            const piNorm = Math.sqrt(
                                pxx * pxx + pyy * pyy + pzz * pzz +
                                2.0 * (pxy * pxy + pxz * pxz + pyz * pyz)
                            );
                            const disc = tau0 * tau0 + 18.0 * Math.SQRT2 * csDeltaSq * piNorm / rho;
                            const rawTauEff = 0.5 * (tau0 + Math.sqrt(disc));
                            rawTauMax = Math.max(rawTauMax, rawTauEff);
                            tauEff = rawTauEff;

                            if (tauEff < lesTauMin) {
                                tauEff = lesTauMin;
                                clampCount++;
                            } else if (tauEff > lesTauMax) {
                                tauEff = lesTauMax;
                                clampCount++;
                            }
                            nuEff = Math.max(0.0, (tauEff - 0.5) / 3.0);
                        }

                        fluidCellCount++;
                        if (nuEff < nuMin) nuMin = nuEff;
                        if (nuEff > nuMax) nuMax = nuEff;
                        nuSum += nuEff;
                        if (tauEff < tauMin) tauMin = tauEff;
                        if (tauEff > tauMax) tauMax = tauEff;
                        tauSum += tauEff;
                        const omega = 1.0 / tauEff;

                        // Direction 0 stays in place
                        f_tmp[base] = f0 + omega * (feq[0] - f0);

                        // Directions 1..18: non-wrapping stream + solid half-way bounce-back
                        for (let q = 1; q < Q; q++) {
                            const fq = f[base + q];
                            const fPost = fq + omega * (feq[q] - fq);
                            const ex = E[q][0], ey = E[q][1], ez = E[q][2];
                            const tx = x + ex;
                            const ty = y + ey;
                            const tz = z + ez;

                            if (tx < 0 || tx >= nx || ty < 0 || ty >= ny || tz < 0 || tz >= nz) {
                                // Open domain boundary: handled post-stream on f_tmp
                                continue;
                            }

                            const targetIdx = tx + nx * (ty + ny * tz);
                            if (mask && mask[targetIdx] > 0) {
                                f_tmp[base + OPP[q]] = fPost;
                                fx += 2.0 * ex * fPost;
                                fy += 2.0 * ey * fPost;
                                fz += 2.0 * ez * fPost;
                            } else {
                                f_tmp[targetIdx * Q + q] = fPost;
                            }
                        }
                    }
                }
            }

            // 2. Post-Stream Open Boundary Conditions on f_tmp
            this.applyPostStreamBCs();

            this._stepForces.x = fx;
            this._stepForces.y = fy;
            this._stepForces.z = fz;

            this.updateViscosityStats({
                nuMin,
                nuMax,
                nuMean: fluidCellCount > 0 ? nuSum / fluidCellCount : baseNu,
                tauMin,
                tauMax,
                tauMean: fluidCellCount > 0 ? tauSum / fluidCellCount : tau0,
                rawTauMax,
                clampCount,
                fluidCellCount
            });

            // Swap buffers
            this.f = f_tmp;
            this.f_tmp = f;
            return true;
        }

        /**
         * Applies non-periodic post-stream BCs on f_tmp:
         * 1. Free-slip specular reflection on the 4 lateral tunnel walls
         * 2. Fixed-pressure (rho = 1.0) convective non-equilibrium outflow on outlet face
         * 3. Regularized velocity inlet on configured inlet face
         */
        applyPostStreamBCs() {
            const [nx, ny, nz] = this.res;
            const f_tmp = this.f_tmp;
            const mask = this.mask;
            const { dir, speed } = this._getActiveInlet();
            const nFlow = (dir === '+z' || dir === '-z') ? nz : nx;
            const rampSteps = Math.max(180, Math.ceil(6.0 * nFlow));
            const phase = Math.min(1.0, (this.stats.iteration + 1) / rampSteps);
            const ramp = 0.5 * (1.0 - Math.cos(Math.PI * phase));
            const iSpeed = speed * ramp;
            const strideY = nx;
            const strideZ = nx * ny;

            if (dir === '+x' || dir === '-x') {
                // Step A: Free-slip lateral walls (Z=0, Z=nz-1, Y=0, Y=ny-1)
                for (let y = 0; y < ny; y++) {
                    for (let x = 0; x < nx; x++) {
                        // Z = 0 (incoming ez > 0)
                        const idx0 = x + strideY * y;
                        if (!mask || mask[idx0] === 0) {
                            const b0 = idx0 * Q;
                            for (let q = 1; q < Q; q++) {
                                if (E[q][2] > 0) f_tmp[b0 + q] = f_tmp[b0 + REFLECT_Z[q]];
                            }
                        }
                        // Z = nz - 1 (incoming ez < 0)
                        const idx1 = x + strideY * y + strideZ * (nz - 1);
                        if (!mask || mask[idx1] === 0) {
                            const b1 = idx1 * Q;
                            for (let q = 1; q < Q; q++) {
                                if (E[q][2] < 0) f_tmp[b1 + q] = f_tmp[b1 + REFLECT_Z[q]];
                            }
                        }
                    }
                }
                for (let z = 0; z < nz; z++) {
                    for (let x = 0; x < nx; x++) {
                        // Y = 0 (incoming ey > 0)
                        const idx0 = x + strideZ * z;
                        if (!mask || mask[idx0] === 0) {
                            const b0 = idx0 * Q;
                            for (let q = 1; q < Q; q++) {
                                if (E[q][1] > 0) f_tmp[b0 + q] = f_tmp[b0 + REFLECT_Y[q]];
                            }
                        }
                        // Y = ny - 1 (incoming ey < 0)
                        const idx1 = x + strideY * (ny - 1) + strideZ * z;
                        if (!mask || mask[idx1] === 0) {
                            const b1 = idx1 * Q;
                            for (let q = 1; q < Q; q++) {
                                if (E[q][1] < 0) f_tmp[b1 + q] = f_tmp[b1 + REFLECT_Y[q]];
                            }
                        }
                    }
                }

                // Step B: Fixed-pressure (rho = 1.0) non-equilibrium extrapolation outlet
                const xOut = dir === '+x' ? nx - 1 : 0;
                const xNbr = dir === '+x' ? nx - 2 : 1;
                const outSign = dir === '+x' ? -1 : 1; // incoming directions have ex === outSign
                for (let z = 0; z < nz; z++) {
                    for (let y = 0; y < ny; y++) {
                        const idx = xOut + strideY * y + strideZ * z;
                        if (mask && mask[idx] > 0) continue;
                        const nbrIdx = xNbr + strideY * y + strideZ * z;
                        const b = idx * Q;
                        const nb = nbrIdx * Q;
                        if (mask && mask[nbrIdx] > 0) {
                            for (let q = 1; q < Q; q++) {
                                if (E[q][0] === outSign) f_tmp[b + q] = W[q];
                            }
                            continue;
                        }
                        let rhoN = 0, uxN = 0, uyN = 0, uzN = 0;
                        for (let q = 0; q < Q; q++) {
                            const v = f_tmp[nb + q];
                            rhoN += v;
                            uxN += v * E[q][0];
                            uyN += v * E[q][1];
                            uzN += v * E[q][2];
                        }
                        if (rhoN > 1e-12 && Number.isFinite(rhoN)) {
                            uxN /= rhoN; uyN /= rhoN; uzN /= rhoN;
                        } else {
                            rhoN = 1.0; uxN = 0; uyN = 0; uzN = 0;
                        }
                        const u2N = uxN * uxN + uyN * uyN + uzN * uzN;
                        const uOutFlow = dir === '+x' ? uxN : -uxN;
                        const rhoChar = Math.max(0.85, Math.min(1.15, 1.0 + 0.5 * ((rhoN - 1.0) + Math.sqrt(3.0) * (uOutFlow - iSpeed))));
                        const rhoTarget = 0.92 * rhoChar + 0.08 * 1.0;
                        for (let q = 1; q < Q; q++) {
                            if (E[q][0] === outSign) {
                                const feqOut = computeFeq(q, rhoTarget, uxN, uyN, uzN, u2N);
                                const feqNbr = computeFeq(q, rhoN, uxN, uyN, uzN, u2N);
                                f_tmp[b + q] = feqOut + (f_tmp[nb + q] - feqNbr);
                            }
                        }
                    }
                }

                // Step C: Regularized velocity inlet
                const xIn = dir === '+x' ? 0 : nx - 1;
                const uxIn = dir === '+x' ? iSpeed : -iSpeed;
                const inSign = dir === '+x' ? 1 : -1;
                const u2In = uxIn * uxIn;
                for (let z = 0; z < nz; z++) {
                    for (let y = 0; y < ny; y++) {
                        const idx = xIn + strideY * y + strideZ * z;
                        if (mask && mask[idx] > 0) continue;
                        const b = idx * Q;
                        let rho0 = 0;
                        let rhoBack = 0;
                        for (let q = 0; q < Q; q++) {
                            if (E[q][0] === 0) rho0 += f_tmp[b + q];
                            else if (E[q][0] === -inSign) rhoBack += f_tmp[b + q];
                        }
                        const rhoIn = (rho0 + 2.0 * rhoBack) / Math.max(0.5, 1.0 - iSpeed);

                        // Regularized non-equilibrium stress projection using bounced-back known populations
                        let pxx = 0, pyy = 0, pzz = 0, pxy = 0, pxz = 0, pyz = 0;
                        for (let q = 1; q < Q; q++) {
                            let fneq;
                            if (E[q][0] === inSign) {
                                const qb = OPP[q];
                                fneq = f_tmp[b + qb] - computeFeq(qb, rhoIn, uxIn, 0, 0, u2In);
                            } else {
                                fneq = f_tmp[b + q] - computeFeq(q, rhoIn, uxIn, 0, 0, u2In);
                            }
                            const ex = E[q][0], ey = E[q][1], ez = E[q][2];
                            pxx += ex * ex * fneq;
                            pyy += ey * ey * fneq;
                            pzz += ez * ez * fneq;
                            pxy += ex * ey * fneq;
                            pxz += ex * ez * fneq;
                            pyz += ey * ez * fneq;
                        }
                        const trace = (pxx + pyy + pzz) / 3.0;
                        for (let q = 1; q < Q; q++) {
                            if (E[q][0] === inSign) {
                                const ex = E[q][0], ey = E[q][1], ez = E[q][2];
                                const qPi = (ex * ex - 1 / 3) * pxx + (ey * ey - 1 / 3) * pyy + (ez * ez - 1 / 3) * pzz +
                                    2.0 * (ex * ey * pxy + ex * ez * pxz + ey * ez * pyz) -
                                    ((ex * ex + ey * ey + ez * ez) - 1.0) * trace;
                                f_tmp[b + q] = computeFeq(q, rhoIn, uxIn, 0, 0, u2In) + 4.5 * W[q] * qPi;
                            }
                        }
                    }
                }
            } else {
                // Flow along +Z or -Z; lateral walls are X=0, X=nx-1, Y=0, Y=ny-1
                for (let z = 0; z < nz; z++) {
                    for (let y = 0; y < ny; y++) {
                        // X = 0
                        const idx0 = strideY * y + strideZ * z;
                        if (!mask || mask[idx0] === 0) {
                            const b0 = idx0 * Q;
                            for (let q = 1; q < Q; q++) {
                                if (E[q][0] > 0) f_tmp[b0 + q] = f_tmp[b0 + REFLECT_X[q]];
                            }
                        }
                        // X = nx - 1
                        const idx1 = (nx - 1) + strideY * y + strideZ * z;
                        if (!mask || mask[idx1] === 0) {
                            const b1 = idx1 * Q;
                            for (let q = 1; q < Q; q++) {
                                if (E[q][0] < 0) f_tmp[b1 + q] = f_tmp[b1 + REFLECT_X[q]];
                            }
                        }
                    }
                }
                for (let z = 0; z < nz; z++) {
                    for (let x = 0; x < nx; x++) {
                        // Y = 0
                        const idx0 = x + strideZ * z;
                        if (!mask || mask[idx0] === 0) {
                            const b0 = idx0 * Q;
                            for (let q = 1; q < Q; q++) {
                                if (E[q][1] > 0) f_tmp[b0 + q] = f_tmp[b0 + REFLECT_Y[q]];
                            }
                        }
                        // Y = ny - 1
                        const idx1 = x + strideY * (ny - 1) + strideZ * z;
                        if (!mask || mask[idx1] === 0) {
                            const b1 = idx1 * Q;
                            for (let q = 1; q < Q; q++) {
                                if (E[q][1] < 0) f_tmp[b1 + q] = f_tmp[b1 + REFLECT_Y[q]];
                            }
                        }
                    }
                }

                // Outlet face (Z = nz - 1 for +z, Z = 0 for -z)
                const zOut = dir === '+z' ? nz - 1 : 0;
                const zNbr = dir === '+z' ? nz - 2 : 1;
                const outSign = dir === '+z' ? -1 : 1;
                for (let y = 0; y < ny; y++) {
                    for (let x = 0; x < nx; x++) {
                        const idx = x + strideY * y + strideZ * zOut;
                        if (mask && mask[idx] > 0) continue;
                        const nbrIdx = x + strideY * y + strideZ * zNbr;
                        const b = idx * Q;
                        const nb = nbrIdx * Q;
                        if (mask && mask[nbrIdx] > 0) {
                            for (let q = 1; q < Q; q++) {
                                if (E[q][2] === outSign) f_tmp[b + q] = W[q];
                            }
                            continue;
                        }
                        let rhoN = 0, uxN = 0, uyN = 0, uzN = 0;
                        for (let q = 0; q < Q; q++) {
                            const v = f_tmp[nb + q];
                            rhoN += v;
                            uxN += v * E[q][0];
                            uyN += v * E[q][1];
                            uzN += v * E[q][2];
                        }
                        if (rhoN > 1e-12 && Number.isFinite(rhoN)) {
                            uxN /= rhoN; uyN /= rhoN; uzN /= rhoN;
                        } else {
                            rhoN = 1.0; uxN = 0; uyN = 0; uzN = 0;
                        }
                        const u2N = uxN * uxN + uyN * uyN + uzN * uzN;
                        const uOutFlow = dir === '+z' ? uzN : -uzN;
                        const rhoChar = Math.max(0.85, Math.min(1.15, 1.0 + 0.5 * ((rhoN - 1.0) + Math.sqrt(3.0) * (uOutFlow - iSpeed))));
                        const rhoTarget = 0.92 * rhoChar + 0.08 * 1.0;
                        for (let q = 1; q < Q; q++) {
                            if (E[q][2] === outSign) {
                                const feqOut = computeFeq(q, rhoTarget, uxN, uyN, uzN, u2N);
                                const feqNbr = computeFeq(q, rhoN, uxN, uyN, uzN, u2N);
                                f_tmp[b + q] = feqOut + (f_tmp[nb + q] - feqNbr);
                            }
                        }
                    }
                }

                // Inlet face
                const zIn = dir === '+z' ? 0 : nz - 1;
                const uzIn = dir === '+z' ? iSpeed : -iSpeed;
                const inSign = dir === '+z' ? 1 : -1;
                const u2In = uzIn * uzIn;
                for (let y = 0; y < ny; y++) {
                    for (let x = 0; x < nx; x++) {
                        const idx = x + strideY * y + strideZ * zIn;
                        if (mask && mask[idx] > 0) continue;
                        const b = idx * Q;
                        let rho0 = 0;
                        let rhoBack = 0;
                        for (let q = 0; q < Q; q++) {
                            if (E[q][2] === 0) rho0 += f_tmp[b + q];
                            else if (E[q][2] === -inSign) rhoBack += f_tmp[b + q];
                        }
                        const rhoIn = (rho0 + 2.0 * rhoBack) / Math.max(0.5, 1.0 - iSpeed);

                        let pxx = 0, pyy = 0, pzz = 0, pxy = 0, pxz = 0, pyz = 0;
                        for (let q = 1; q < Q; q++) {
                            let fneq;
                            if (E[q][2] === inSign) {
                                const qb = OPP[q];
                                fneq = f_tmp[b + qb] - computeFeq(qb, rhoIn, 0, 0, uzIn, u2In);
                            } else {
                                fneq = f_tmp[b + q] - computeFeq(q, rhoIn, 0, 0, uzIn, u2In);
                            }
                            const ex = E[q][0], ey = E[q][1], ez = E[q][2];
                            pxx += ex * ex * fneq;
                            pyy += ey * ey * fneq;
                            pzz += ez * ez * fneq;
                            pxy += ex * ey * fneq;
                            pxz += ex * ez * fneq;
                            pyz += ey * ez * fneq;
                        }
                        const trace = (pxx + pyy + pzz) / 3.0;
                        for (let q = 1; q < Q; q++) {
                            if (E[q][2] === inSign) {
                                const ex = E[q][0], ey = E[q][1], ez = E[q][2];
                                const qPi = (ex * ex - 1 / 3) * pxx + (ey * ey - 1 / 3) * pyy + (ez * ez - 1 / 3) * pzz +
                                    2.0 * (ex * ey * pxy + ex * ez * pxz + ey * ez * pyz) -
                                    ((ex * ex + ey * ey + ez * ez) - 1.0) * trace;
                                f_tmp[b + q] = computeFeq(q, rhoIn, 0, 0, uzIn, u2In) + 4.5 * W[q] * qPi;
                            }
                        }
                    }
                }
            }
        }

        baseLatticeViscosity() {
            return Math.max(0.0, ((this.config && this.config.tau ? this.config.tau : 0.5) - 0.5) / 3.0);
        }

        updateViscosityStats(stepStats) {
            const prevTotal = this.stats.effectiveViscosity ? this.stats.effectiveViscosity.totalTauClampCount : 0;
            const nu = this.baseLatticeViscosity();
            const fallbackTau = this.config ? this.config.tau : 0.5;
            const cellCount = stepStats.fluidCellCount || 0;
            const stepClamps = stepStats.clampCount || 0;

            this.clampHistory.push(stepClamps);
            if (this.clampHistory.length > CLAMP_WINDOW_SIZE) {
                this.clampHistory.shift();
            }
            let recentClampCount = 0;
            for (let i = 0; i < this.clampHistory.length; i++) {
                recentClampCount += this.clampHistory[i];
            }

            this.stats.effectiveViscosity = {
                mode: this.mode,
                nuMin: Number.isFinite(stepStats.nuMin) ? stepStats.nuMin : nu,
                nuMax: Number.isFinite(stepStats.nuMax) ? stepStats.nuMax : nu,
                nuMean: Number.isFinite(stepStats.nuMean) ? stepStats.nuMean : nu,
                tauMin: Number.isFinite(stepStats.tauMin) ? stepStats.tauMin : fallbackTau,
                tauMax: Number.isFinite(stepStats.tauMax) ? stepStats.tauMax : fallbackTau,
                tauMean: Number.isFinite(stepStats.tauMean) ? stepStats.tauMean : fallbackTau,
                rawTauMax: Number.isFinite(stepStats.rawTauMax) ? stepStats.rawTauMax : fallbackTau,
                tauClampCount: stepClamps,
                totalTauClampCount: prevTotal + stepClamps,
                lastStepClampCount: stepClamps,
                recentClampCount,
                cellCount,
                smagorinskyCs: this.lesSettings.smagorinskyCs,
                delta: this.lesSettings.delta
            };
        }

        updateTelemetry() {
            const [nx, ny, nz] = this.res;
            const f = this.f;
            const mask = this.mask;
            const rhoPrev = this.rhoPrev;
            const usePrev = this.hasRhoPrev && rhoPrev && rhoPrev.length === nx * ny * nz;

            let totalMass = 0;
            let maxU2 = 0;
            let totalDensityDiff = 0;
            let fluidCount = 0;

            for (let z = 0; z < nz; z++) {
                for (let y = 0; y < ny; y++) {
                    const rowOff = nx * (y + ny * z);
                    for (let x = 0; x < nx; x++) {
                        const i = x + rowOff;
                        if (mask && mask[i] > 0) continue;
                        fluidCount++;

                        const base = i * Q;
                        let rho = 0, ux = 0, uy = 0, uz = 0;
                        for (let q = 0; q < Q; q++) {
                            const v = f[base + q];
                            rho += v;
                            ux += v * E[q][0];
                            uy += v * E[q][1];
                            uz += v * E[q][2];
                        }

                        if (!Number.isFinite(rho) || rho <= 0) {
                            this.stats.diverged = true;
                            this.stats.divergenceReason = `Non-finite or non-positive density during telemetry at cell ${i}`;
                        } else {
                            totalMass += rho;
                            const u2 = (ux * ux + uy * uy + uz * uz) / (rho * rho);
                            if (u2 > maxU2) maxU2 = u2;
                            if (usePrev) {
                                totalDensityDiff += Math.abs(rho - rhoPrev[i]);
                            }
                            rhoPrev[i] = rho;
                        }
                    }
                }
            }

            this.hasRhoPrev = true;
            this.stats.mass = totalMass;
            this.stats.maxVel = Math.sqrt(maxU2);
            this.stats.maxResidual = (fluidCount > 0 && usePrev) ? totalDensityDiff / fluidCount : 0;
            if (this.stats.maxVel > 0.25) {
                this.stats.diverged = true;
                this.stats.divergenceReason = `Max velocity ${this.stats.maxVel.toFixed(4)} exceeded 0.25 lu/ts`;
            }
        }

        async getBufferHash() {
            const bytes = new Uint8Array(this.f.buffer, this.f.byteOffset, this.f.byteLength);
            if (root.crypto && root.crypto.subtle && typeof root.crypto.subtle.digest === 'function') {
                try {
                    const hashBuffer = await root.crypto.subtle.digest('SHA-256', bytes);
                    const hashArray = Array.from(new Uint8Array(hashBuffer));
                    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
                } catch (_err) {
                    return fnv1aHex(bytes);
                }
            }
            return fnv1aHex(bytes);
        }

        calculateTotalMass() {
            const [nx, ny, nz] = this.res;
            const mask = this.mask;
            const f = this.f;
            let m = 0;
            for (let z = 0; z < nz; z++) {
                for (let y = 0; y < ny; y++) {
                    const rowOff = nx * (y + ny * z);
                    for (let x = 0; x < nx; x++) {
                        const cell = x + rowOff;
                        if (mask && mask[cell] > 0) continue;
                        const base = cell * Q;
                        for (let q = 0; q < Q; q++) m += f[base + q];
                    }
                }
            }
            return m;
        }

        getDiagnostics() {
            const massDrift = this.stats.initialMass > 0
                ? Math.abs(this.stats.mass - this.stats.initialMass) / this.stats.initialMass
                : 0;

            const rawForces = { x: this.stats.forceX, y: this.stats.forceY, z: this.stats.forceZ };
            const coeffApi = root.WindSimCoefficients;
            const coeffs = (coeffApi && this.config && this.config.refArea > 0)
                ? coeffApi.CoefficientCalculator.calculate(rawForces, this.config)
                : null;

            const invalid = !Number.isFinite(this.stats.mass) ||
                !Number.isFinite(this.stats.maxVel) ||
                !Number.isFinite(this.stats.maxResidual) ||
                !Number.isFinite(this.stats.forceX) ||
                !Number.isFinite(this.stats.forceY) ||
                !Number.isFinite(this.stats.forceZ);

            const isDiverged = this.stats.diverged || invalid || this.stats.maxVel > 0.25 || massDrift > 0.05;

            return {
                iteration: this.stats.iteration,
                massConservation: 1.0 - massDrift,
                massDrift,
                maxVelocity: this.stats.maxVel,
                maxResidual: this.stats.maxResidual,
                forceX: this.stats.forceX,
                forceY: this.stats.forceY,
                forceZ: this.stats.forceZ,
                mode: this.mode,
                solverMode: this.mode,
                effectiveViscosity: { ...this.stats.effectiveViscosity },
                coefficients: coeffs,
                isDiverged,
                divergenceReason: this.stats.divergenceReason || (isDiverged ? 'Stability threshold exceeded' : '')
            };
        }

        getFieldBuffers() {
            const [nx, ny, nz] = this.res;
            const count = nx * ny * nz;
            const rhoArr = new Float32Array(count);
            const velArr = new Float32Array(count * 3);
            const presArr = new Float32Array(count);
            const f = this.f;
            const mask = this.mask;

            for (let z = 0; z < nz; z++) {
                for (let y = 0; y < ny; y++) {
                    const rowOff = nx * (y + ny * z);
                    for (let x = 0; x < nx; x++) {
                        const i = x + rowOff;
                        if (mask && mask[i] > 0) {
                            rhoArr[i] = 1.0;
                            presArr[i] = 0;
                            velArr[i * 3] = 0;
                            velArr[i * 3 + 1] = 0;
                            velArr[i * 3 + 2] = 0;
                            continue;
                        }
                        const base = i * Q;
                        let rho = 0, ux = 0, uy = 0, uz = 0;
                        for (let q = 0; q < Q; q++) {
                            const v = f[base + q];
                            rho += v;
                            ux += v * E[q][0];
                            uy += v * E[q][1];
                            uz += v * E[q][2];
                        }
                        rhoArr[i] = rho;
                        presArr[i] = (rho - 1.0) / 3.0;
                        if (rho > 0) {
                            velArr[i * 3] = ux / rho;
                            velArr[i * 3 + 1] = uy / rho;
                            velArr[i * 3 + 2] = uz / rho;
                        }
                    }
                }
            }
            return { mass: rhoArr, momentum: velArr, pressure: presArr };
        }

        getMask() {
            return this.mask;
        }

        reset() {
            this.isInitialized = false;
            this.hasRhoPrev = false;
            this.clampHistory = [];
            this.stats = this._createEmptyStats(this.mode, 0.0, 0.5);
        }

        /** Persist the populations and mask required to resume the same LBM state. */
        getStateSnapshot() {
            return {
                res: this.res.slice(),
                domainSize: this.domainSize ? this.domainSize.slice() : null,
                config: { ...this.config },
                iteration: this.stats.iteration,
                initialMass: this.stats.initialMass,
                forceX: this.stats.forceX,
                forceY: this.stats.forceY,
                forceZ: this.stats.forceZ,
                f: this.f ? this.f.slice() : null,
                mask: this.mask ? this.mask.slice() : null
            };
        }

        loadStateSnapshot(snapshot) {
            if (!snapshot || !Array.isArray(snapshot.res) || snapshot.res.length !== 3 ||
                snapshot.res.some((value) => !Number.isInteger(value) || value < 2)) {
                throw new Error('Invalid LBM snapshot resolution');
            }
            const [nx, ny, nz] = snapshot.res;
            const cellCount = nx * ny * nz;
            const size = cellCount * Q;
            if (!Number.isSafeInteger(size) || size <= 0 || !snapshot.f || snapshot.f.length !== size) {
                throw new Error('Invalid LBM snapshot population buffer');
            }
            if (!snapshot.config || !Number.isFinite(snapshot.config.tau) || snapshot.config.tau < 0.501 ||
                !Number.isFinite(snapshot.config.inletSpeed) || snapshot.config.inletSpeed < 0 || snapshot.config.inletSpeed > 0.2 ||
                !['+x', '-x', '+z', '-z'].includes(snapshot.config.inletDir)) {
                throw new Error('Invalid LBM snapshot configuration');
            }
            for (let i = 0; i < snapshot.f.length; i++) {
                if (!Number.isFinite(snapshot.f[i])) throw new Error('Invalid LBM snapshot population value');
            }
            if (snapshot.mask && snapshot.mask.length !== cellCount) {
                throw new Error('Invalid LBM snapshot obstacle mask');
            }
            if (snapshot.domainSize && (snapshot.domainSize.length !== 3 || snapshot.domainSize.some((value) => !Number.isFinite(value) || value <= 0))) {
                throw new Error('Invalid LBM snapshot domain size');
            }

            this.res = snapshot.res.slice();
            this.config = { ...snapshot.config };
            this.domainSize = snapshot.domainSize ? snapshot.domainSize.slice() : (this.config.domainSize || this.res.slice());
            this.configureMode(this.config);
            this.f = snapshot.f instanceof Float32Array ? snapshot.f.slice() : new Float32Array(snapshot.f);
            this.mask = snapshot.mask ? (snapshot.mask instanceof Uint8Array ? snapshot.mask.slice() : new Uint8Array(snapshot.mask)) : null;
            this.f_tmp = new Float32Array(size);
            this.rhoPrev = new Float32Array(cellCount);
            this.hasRhoPrev = false;
            this.clampHistory = [];

            const nu = this.baseLatticeViscosity();
            this.stats = this._createEmptyStats(this.mode, nu, this.config.tau);
            this.stats.iteration = Number.isInteger(snapshot.iteration) && snapshot.iteration >= 0 ? snapshot.iteration : 0;
            this.stats.initialMass = Number.isFinite(snapshot.initialMass) && snapshot.initialMass > 0 ? snapshot.initialMass : this.calculateTotalMass();
            this.stats.forceX = Number.isFinite(snapshot.forceX) ? snapshot.forceX : 0;
            this.stats.forceY = Number.isFinite(snapshot.forceY) ? snapshot.forceY : 0;
            this.stats.forceZ = Number.isFinite(snapshot.forceZ) ? snapshot.forceZ : 0;
            this.bc = [{ type: 'inlet', dir: this.config.inletDir, speed: this.config.inletSpeed }];
            this.isInitialized = true;
            this.updateTelemetry();
        }
    }

    const api = {
        LBMSolver,
        SOLVER_MODES,
        LES_DEFAULTS,
        Q,
        E,
        W,
        OPP
    };

    root.WindSimSolver = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self));
