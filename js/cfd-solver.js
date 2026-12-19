
(function () {
    'use strict';


    const Q = 19;
    const E = [
        [0,0,0], [1,0,0], [-1,0,0], [0,1,0], [0,-1,0], [0,0,1], [0,0,-1],
        [1,1,0], [-1,-1,0], [1,-1,0], [-1,1,0], [1,0,1], [-1,0,-1], [1,0,-1], [-1,0,1],
        [0,1,1], [0,-1,-1], [0,1,-1], [0,-1,1]
    ];
    const W = [
        1/3, 1/18, 1/18, 1/18, 1/18, 1/18, 1/18,
        1/36, 1/36, 1/36, 1/36, 1/36, 1/36, 1/36, 1/36,
        1/36, 1/36, 1/36, 1/36
    ];
    const OPP = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17];
    const SOLVER_MODES = {
        LAMINAR: 'laminar',
        LES: 'les',
        UNSUPPORTED: 'unsupported'
    };
    const LES_DEFAULTS = {
        // Smagorinsky constant in the common engineering range 0.1-0.2.
        smagorinskyCs: 0.12,

        delta: 1.0,
        tauMin: 0.500001,
        tauMax: 2.0
    };

    class LBMSolver {
        constructor() {
            this.res = [0, 0, 0];
            this.config = null;
            this.domainSize = [0, 0, 0];
            this.mode = SOLVER_MODES.LAMINAR;
            this.lesSettings = { ...LES_DEFAULTS };
            this._lesSamples = {
                xp: new Float64Array(3), xm: new Float64Array(3),
                yp: new Float64Array(3), ym: new Float64Array(3),
                zp: new Float64Array(3), zm: new Float64Array(3)
            };
            this.f = null;     
            this.f_tmp = null; 
            this.mask = null;
            this.bc = []; // Boundary conditions array
            this.stats = {
                iteration: 0,
                mass: 0,
                maxVel: 0,
                maxResidual: 0,
                initialMass: 0,
                forceX: 0,
                forceY: 0,
                forceZ: 0,
                rho_prev: null,
                effectiveViscosity: this.createViscosityStats(SOLVER_MODES.LAMINAR, 0.0, 0.5)
            };
            this.isInitialized = false;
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
                tauClampCount: 0,
                totalTauClampCount: 0,
                lastStepClampCount: 0,
                cellCount: 0,
                smagorinskyCs: LES_DEFAULTS.smagorinskyCs,
                delta: LES_DEFAULTS.delta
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
            this.lesSettings = {
                smagorinskyCs: Number.isFinite(config.smagorinskyCs) ? config.smagorinskyCs : LES_DEFAULTS.smagorinskyCs,
                delta: Number.isFinite(config.lesDelta) && config.lesDelta > 0 ? config.lesDelta : LES_DEFAULTS.delta,
                tauMin: Number.isFinite(config.lesTauMin) ? config.lesTauMin : LES_DEFAULTS.tauMin,
                tauMax: Number.isFinite(config.lesTauMax) ? config.lesTauMax : LES_DEFAULTS.tauMax
            };
        }

        
        init(domainSize, resolution, config, voxelMask) {
            if (!Array.isArray(resolution) || resolution.length !== 3 ||
                resolution.some(value => !Number.isInteger(value) || value < 2)) {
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
            this.res = resolution;
            this.config = { ...config }; // Store full config for calibration anchors
            this.domainSize = domainSize || [nx, ny, nz];
            this.configureMode(this.config);
            this.mask = voxelMask ? (voxelMask instanceof Uint8Array ? voxelMask : new Uint8Array(voxelMask)) : null;

            const size = nx * ny * nz * Q;
            this.f = new Float32Array(size);
            this.f_tmp = new Float32Array(size);

            // Default State: Equilibrium with density 1.0 and zero velocity
            const u0 = [0, 0, 0];
            const rho0 = 1.0;
            
            for (let i = 0; i < nx * ny * nz; i++) {
                this.setEquilibrium(i, rho0, u0);
            }

            this.stats.iteration = 0;
            this.stats.rho_prev = null;
            this.stats.maxVel = 0;
            this.stats.maxResidual = 0;
            this.stats.forceX = 0;
            this.stats.forceY = 0;
            this.stats.forceZ = 0;
            this.stats.initialMass = this.calculateTotalMass();
            this.stats.mass = this.stats.initialMass;
            const nu = this.baseLatticeViscosity();
            this.stats.effectiveViscosity = this.createViscosityStats(this.mode, nu, this.config.tau);
            this.stats.effectiveViscosity.smagorinskyCs = this.lesSettings.smagorinskyCs;
            this.stats.effectiveViscosity.delta = this.lesSettings.delta;
            this.isInitialized = true;
        }

        setBoundaryConditions(bcArray) {
            this.bc = bcArray || [];
        }

        setEquilibrium(cellIdx, rho, u) {
            const base = cellIdx * Q;
            const u2 = u[0]*u[0] + u[1]*u[1] + u[2]*u[2];
            for (let q = 0; q < Q; q++) {
                const eu = E[q][0]*u[0] + E[q][1]*u[1] + E[q][2]*u[2];
                this.f[base + q] = W[q] * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
            }
        }

        step(numSubSteps) {
            if (!this.isInitialized) return { status: 'error', message: 'Not initialized' };
            if (this.mode === SOLVER_MODES.UNSUPPORTED) {
                return {
                    status: 'error',
                    message: 'Unsupported solver mode',
                    mode: this.mode,
                    computeTimeMs: 0
                };
            }
            
            const start = performance.now();
            for (let s = 0; s < numSubSteps; s++) {
                this.collisionAndStreaming();
                this.stats.iteration++;
            }
            const time = performance.now() - start;

            this.updateTelemetry();

            return {
                status: 'ok',
                iterations: numSubSteps,
                computeTimeMs: time
            };
        }

        collisionAndStreaming() {
            const [nx, ny, nz] = this.res;
            const tau = this.config.tau;
            const baseNu = this.baseLatticeViscosity();
            
            let fx = 0, fy = 0, fz = 0;
            let nuMin = Infinity, nuMax = -Infinity, nuSum = 0;
            let tauMin = Infinity, tauMax = -Infinity, tauSum = 0;
            let rawTauMax = -Infinity;
            let clampCount = 0;
            let fluidCellCount = 0;
            
            // 1. Collision + Streaming to f_tmp
            for (let x = 0; x < nx; x++) {
                for (let y = 0; y < ny; y++) {
                    for (let z = 0; z < nz; z++) {
                        const idx = x + nx * (y + ny * z);
                        
                        // Solid nodes do not participate in fluid collision/streaming
                        if (this.mask && this.mask[idx] > 0) continue;

                        const base = idx * Q;
                        
                        // Calculate macroscopic (at source)
                        let f0 = this.f[base]; let f1 = this.f[base+1]; let f2 = this.f[base+2]; let f3 = this.f[base+3];
                        let f4 = this.f[base+4]; let f5 = this.f[base+5]; let f6 = this.f[base+6]; let f7 = this.f[base+7];
                        let f8 = this.f[base+8]; let f9 = this.f[base+9]; let f10 = this.f[base+10]; let f11 = this.f[base+11];
                        let f12 = this.f[base+12]; let f13 = this.f[base+13]; let f14 = this.f[base+14]; let f15 = this.f[base+15];
                        let f16 = this.f[base+16]; let f17 = this.f[base+17]; let f18 = this.f[base+18];

                        let rho = f0+f1+f2+f3+f4+f5+f6+f7+f8+f9+f10+f11+f12+f13+f14+f15+f16+f17+f18;
                        let ux = f1 - f2 + f7 - f8 + f9 - f10 + f11 - f12 + f13 - f14;
                        let uy = f3 - f4 + f7 - f8 - f9 + f10 + f15 - f16 + f17 - f18;
                        let uz = f5 - f6 + f11 - f12 - f13 + f14 + f15 - f16 - f17 + f18;
                        
                        if (rho > 0) {
                            ux /= rho; uy /= rho; uz /= rho;
                        }

                        // Apply Boundary Conditions with Gradual Ramp for Stability
                        const ramp = Math.min(1.0, this.stats.iteration / 100.0);
                        const iSpeed = this.config.inletSpeed * ramp;
                        if (this.config.inletDir === '+x' && x === 0) {
                            ux = iSpeed; uy = 0; uz = 0; rho = 1.0; 
                        } else if (this.config.inletDir === '-x' && x === nx - 1) {
                            ux = -iSpeed; uy = 0; uz = 0; rho = 1.0;
                        } else if (this.config.inletDir === '+z' && z === 0) {
                            ux = 0; uy = 0; uz = iSpeed; rho = 1.0;
                        } else if (this.config.inletDir === '-z' && z === nz - 1) {
                            ux = 0; uy = 0; uz = -iSpeed; rho = 1.0;
                        }

                        // Physical Stability Clamping
                        rho = Math.max(0.7, Math.min(1.3, rho));
                        const speed = Math.sqrt(ux*ux + uy*uy + uz*uz);
                        if (speed > 0.2) {
                            const factor = 0.2 / speed;
                            ux *= factor; uy *= factor; uz *= factor;
                        }

                        const u2 = ux*ux + uy*uy + uz*uz;
                        let tauEff = tau;
                        let nuEff = baseNu;

                        if (this.mode === SOLVER_MODES.LES) {
                            const strainMag = this.computeStrainMagnitude(x, y, z, ux, uy, uz);
                            const csDelta = this.lesSettings.smagorinskyCs * this.lesSettings.delta;
                            const eddyNu = csDelta * csDelta * strainMag;
                            const rawNuEff = baseNu + eddyNu;
                            const rawTauEff = 3.0 * rawNuEff + 0.5;
                            rawTauMax = Math.max(rawTauMax, rawTauEff);
                            tauEff = rawTauEff;

                            if (tauEff < this.lesSettings.tauMin) {
                                tauEff = this.lesSettings.tauMin;
                                clampCount++;
                            } else if (tauEff > this.lesSettings.tauMax) {
                                tauEff = this.lesSettings.tauMax;
                                clampCount++;
                            }
                            nuEff = Math.max(0.0, (tauEff - 0.5) / 3.0);
                        }

                        fluidCellCount++;
                        nuMin = Math.min(nuMin, nuEff);
                        nuMax = Math.max(nuMax, nuEff);
                        nuSum += nuEff;
                        tauMin = Math.min(tauMin, tauEff);
                        tauMax = Math.max(tauMax, tauEff);
                        tauSum += tauEff;
                        const omega = 1.0 / tauEff;

                        // Direction 0: [0, 0, 0]
                        {
                            const feq = 0.3333333333333333 * rho * (1 - 1.5*u2);
                            const f_post = f0 + omega * (feq - f0);
                            this.f_tmp[base] = f_post;
                        }
                        // Direction 1: [1, 0, 0]
                        {
                            const eu = ux;
                            const feq = 0.05555555555555555 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f1 + omega * (feq - f1);
                            let nx_ = x + 1;
                            let ny_ = y;
                            let nz_ = z;
                            if (nx_ < 0) nx_ = nx - 1; else if (nx_ >= nx) nx_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 2] = f_post;
                                fx += 2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 1] = f_post;
                            }
                        }
                        // Direction 2: [-1, 0, 0]
                        {
                            const eu = -ux;
                            const feq = 0.05555555555555555 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f2 + omega * (feq - f2);
                            let nx_ = x - 1;
                            let ny_ = y;
                            let nz_ = z;
                            if (nx_ < 0) nx_ = nx - 1; else if (nx_ >= nx) nx_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 1] = f_post;
                                fx += -2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 2] = f_post;
                            }
                        }
                        // Direction 3: [0, 1, 0]
                        {
                            const eu = uy;
                            const feq = 0.05555555555555555 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f3 + omega * (feq - f3);
                            let nx_ = x;
                            let ny_ = y + 1;
                            let nz_ = z;
                            if (ny_ < 0) ny_ = ny - 1; else if (ny_ >= ny) ny_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 4] = f_post;
                                fy += 2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 3] = f_post;
                            }
                        }
                        // Direction 4: [0, -1, 0]
                        {
                            const eu = -uy;
                            const feq = 0.05555555555555555 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f4 + omega * (feq - f4);
                            let nx_ = x;
                            let ny_ = y - 1;
                            let nz_ = z;
                            if (ny_ < 0) ny_ = ny - 1; else if (ny_ >= ny) ny_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 3] = f_post;
                                fy += -2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 4] = f_post;
                            }
                        }
                        // Direction 5: [0, 0, 1]
                        {
                            const eu = uz;
                            const feq = 0.05555555555555555 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f5 + omega * (feq - f5);
                            let nx_ = x;
                            let ny_ = y;
                            let nz_ = z + 1;
                            if (nz_ < 0) nz_ = nz - 1; else if (nz_ >= nz) nz_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 6] = f_post;
                                fz += 2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 5] = f_post;
                            }
                        }
                        // Direction 6: [0, 0, -1]
                        {
                            const eu = -uz;
                            const feq = 0.05555555555555555 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f6 + omega * (feq - f6);
                            let nx_ = x;
                            let ny_ = y;
                            let nz_ = z - 1;
                            if (nz_ < 0) nz_ = nz - 1; else if (nz_ >= nz) nz_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 5] = f_post;
                                fz += -2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 6] = f_post;
                            }
                        }
                        // Direction 7: [1, 1, 0]
                        {
                            const eu = ux + uy;
                            const feq = 0.027777777777777776 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f7 + omega * (feq - f7);
                            let nx_ = x + 1;
                            let ny_ = y + 1;
                            let nz_ = z;
                            if (nx_ < 0) nx_ = nx - 1; else if (nx_ >= nx) nx_ = 0;
                            if (ny_ < 0) ny_ = ny - 1; else if (ny_ >= ny) ny_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 8] = f_post;
                                fx += 2 * f_post;
                                fy += 2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 7] = f_post;
                            }
                        }
                        // Direction 8: [-1, -1, 0]
                        {
                            const eu = -ux - uy;
                            const feq = 0.027777777777777776 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f8 + omega * (feq - f8);
                            let nx_ = x - 1;
                            let ny_ = y - 1;
                            let nz_ = z;
                            if (nx_ < 0) nx_ = nx - 1; else if (nx_ >= nx) nx_ = 0;
                            if (ny_ < 0) ny_ = ny - 1; else if (ny_ >= ny) ny_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 7] = f_post;
                                fx += -2 * f_post;
                                fy += -2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 8] = f_post;
                            }
                        }
                        // Direction 9: [1, -1, 0]
                        {
                            const eu = ux - uy;
                            const feq = 0.027777777777777776 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f9 + omega * (feq - f9);
                            let nx_ = x + 1;
                            let ny_ = y - 1;
                            let nz_ = z;
                            if (nx_ < 0) nx_ = nx - 1; else if (nx_ >= nx) nx_ = 0;
                            if (ny_ < 0) ny_ = ny - 1; else if (ny_ >= ny) ny_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 10] = f_post;
                                fx += 2 * f_post;
                                fy += -2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 9] = f_post;
                            }
                        }
                        // Direction 10: [-1, 1, 0]
                        {
                            const eu = -ux + uy;
                            const feq = 0.027777777777777776 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f10 + omega * (feq - f10);
                            let nx_ = x - 1;
                            let ny_ = y + 1;
                            let nz_ = z;
                            if (nx_ < 0) nx_ = nx - 1; else if (nx_ >= nx) nx_ = 0;
                            if (ny_ < 0) ny_ = ny - 1; else if (ny_ >= ny) ny_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 9] = f_post;
                                fx += -2 * f_post;
                                fy += 2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 10] = f_post;
                            }
                        }
                        // Direction 11: [1, 0, 1]
                        {
                            const eu = ux + uz;
                            const feq = 0.027777777777777776 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f11 + omega * (feq - f11);
                            let nx_ = x + 1;
                            let ny_ = y;
                            let nz_ = z + 1;
                            if (nx_ < 0) nx_ = nx - 1; else if (nx_ >= nx) nx_ = 0;
                            if (nz_ < 0) nz_ = nz - 1; else if (nz_ >= nz) nz_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 12] = f_post;
                                fx += 2 * f_post;
                                fz += 2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 11] = f_post;
                            }
                        }
                        // Direction 12: [-1, 0, -1]
                        {
                            const eu = -ux - uz;
                            const feq = 0.027777777777777776 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f12 + omega * (feq - f12);
                            let nx_ = x - 1;
                            let ny_ = y;
                            let nz_ = z - 1;
                            if (nx_ < 0) nx_ = nx - 1; else if (nx_ >= nx) nx_ = 0;
                            if (nz_ < 0) nz_ = nz - 1; else if (nz_ >= nz) nz_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 11] = f_post;
                                fx += -2 * f_post;
                                fz += -2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 12] = f_post;
                            }
                        }
                        // Direction 13: [1, 0, -1]
                        {
                            const eu = ux - uz;
                            const feq = 0.027777777777777776 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f13 + omega * (feq - f13);
                            let nx_ = x + 1;
                            let ny_ = y;
                            let nz_ = z - 1;
                            if (nx_ < 0) nx_ = nx - 1; else if (nx_ >= nx) nx_ = 0;
                            if (nz_ < 0) nz_ = nz - 1; else if (nz_ >= nz) nz_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 14] = f_post;
                                fx += 2 * f_post;
                                fz += -2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 13] = f_post;
                            }
                        }
                        // Direction 14: [-1, 0, 1]
                        {
                            const eu = -ux + uz;
                            const feq = 0.027777777777777776 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f14 + omega * (feq - f14);
                            let nx_ = x - 1;
                            let ny_ = y;
                            let nz_ = z + 1;
                            if (nx_ < 0) nx_ = nx - 1; else if (nx_ >= nx) nx_ = 0;
                            if (nz_ < 0) nz_ = nz - 1; else if (nz_ >= nz) nz_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 13] = f_post;
                                fx += -2 * f_post;
                                fz += 2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 14] = f_post;
                            }
                        }
                        // Direction 15: [0, 1, 1]
                        {
                            const eu = uy + uz;
                            const feq = 0.027777777777777776 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f15 + omega * (feq - f15);
                            let nx_ = x;
                            let ny_ = y + 1;
                            let nz_ = z + 1;
                            if (ny_ < 0) ny_ = ny - 1; else if (ny_ >= ny) ny_ = 0;
                            if (nz_ < 0) nz_ = nz - 1; else if (nz_ >= nz) nz_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 16] = f_post;
                                fy += 2 * f_post;
                                fz += 2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 15] = f_post;
                            }
                        }
                        // Direction 16: [0, -1, -1]
                        {
                            const eu = -uy - uz;
                            const feq = 0.027777777777777776 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f16 + omega * (feq - f16);
                            let nx_ = x;
                            let ny_ = y - 1;
                            let nz_ = z - 1;
                            if (ny_ < 0) ny_ = ny - 1; else if (ny_ >= ny) ny_ = 0;
                            if (nz_ < 0) nz_ = nz - 1; else if (nz_ >= nz) nz_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 15] = f_post;
                                fy += -2 * f_post;
                                fz += -2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 16] = f_post;
                            }
                        }
                        // Direction 17: [0, 1, -1]
                        {
                            const eu = uy - uz;
                            const feq = 0.027777777777777776 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f17 + omega * (feq - f17);
                            let nx_ = x;
                            let ny_ = y + 1;
                            let nz_ = z - 1;
                            if (ny_ < 0) ny_ = ny - 1; else if (ny_ >= ny) ny_ = 0;
                            if (nz_ < 0) nz_ = nz - 1; else if (nz_ >= nz) nz_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 18] = f_post;
                                fy += 2 * f_post;
                                fz += -2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 17] = f_post;
                            }
                        }
                        // Direction 18: [0, -1, 1]
                        {
                            const eu = -uy + uz;
                            const feq = 0.027777777777777776 * rho * (1 + 3*eu + 4.5*eu*eu - 1.5*u2);
                            const f_post = f18 + omega * (feq - f18);
                            let nx_ = x;
                            let ny_ = y - 1;
                            let nz_ = z + 1;
                            if (ny_ < 0) ny_ = ny - 1; else if (ny_ >= ny) ny_ = 0;
                            if (nz_ < 0) nz_ = nz - 1; else if (nz_ >= nz) nz_ = 0;
                            const targetIdx = nx_ + nx * (ny_ + ny * nz_);
                            if (this.mask && this.mask[targetIdx] > 0) {
                                this.f_tmp[base + 17] = f_post;
                                fy += -2 * f_post;
                                fz += 2 * f_post;
                            } else {
                                this.f_tmp[targetIdx * 19 + 18] = f_post;
                            }
                        }
                    }
                }
            }

            this.stats.forceX = fx;
            this.stats.forceY = fy;
            this.stats.forceZ = fz;
            this.updateViscosityStats({
                nuMin,
                nuMax,
                nuMean: fluidCellCount > 0 ? nuSum / fluidCellCount : baseNu,
                tauMin,
                tauMax,
                tauMean: fluidCellCount > 0 ? tauSum / fluidCellCount : tau,
                rawTauMax,
                clampCount,
                fluidCellCount
            });


            const t = this.f;
            this.f = this.f_tmp;
            this.f_tmp = t;
        }

        baseLatticeViscosity() {
            return Math.max(0.0, ((this.config && this.config.tau ? this.config.tau : 0.5) - 0.5) / 3.0);
        }

        updateViscosityStats(stepStats) {
            const prevTotal = this.stats.effectiveViscosity ? this.stats.effectiveViscosity.totalTauClampCount : 0;
            const nu = this.baseLatticeViscosity();
            const fallbackTau = this.config ? this.config.tau : 0.5;
            const cellCount = stepStats.fluidCellCount || 0;
            this.stats.effectiveViscosity = {
                mode: this.mode,
                nuMin: Number.isFinite(stepStats.nuMin) ? stepStats.nuMin : nu,
                nuMax: Number.isFinite(stepStats.nuMax) ? stepStats.nuMax : nu,
                nuMean: Number.isFinite(stepStats.nuMean) ? stepStats.nuMean : nu,
                tauMin: Number.isFinite(stepStats.tauMin) ? stepStats.tauMin : fallbackTau,
                tauMax: Number.isFinite(stepStats.tauMax) ? stepStats.tauMax : fallbackTau,
                tauMean: Number.isFinite(stepStats.tauMean) ? stepStats.tauMean : fallbackTau,
                rawTauMax: Number.isFinite(stepStats.rawTauMax) ? stepStats.rawTauMax : fallbackTau,
                tauClampCount: stepStats.clampCount || 0,
                totalTauClampCount: prevTotal + (stepStats.clampCount || 0),
                lastStepClampCount: stepStats.clampCount || 0,
                cellCount,
                smagorinskyCs: this.lesSettings.smagorinskyCs,
                delta: this.lesSettings.delta
            };
        }

        computeStrainMagnitude(x, y, z, ux, uy, uz) {
            const s = this._lesSamples;
            const xp = this.sampleVelocityInto(x + 1, y, z, ux, uy, uz, s.xp);
            const xm = this.sampleVelocityInto(x - 1, y, z, ux, uy, uz, s.xm);
            const yp = this.sampleVelocityInto(x, y + 1, z, ux, uy, uz, s.yp);
            const ym = this.sampleVelocityInto(x, y - 1, z, ux, uy, uz, s.ym);
            const zp = this.sampleVelocityInto(x, y, z + 1, ux, uy, uz, s.zp);
            const zm = this.sampleVelocityInto(x, y, z - 1, ux, uy, uz, s.zm);
            const inv2d = 1.0 / (2.0 * this.lesSettings.delta);

            const dudx = (xp[0] - xm[0]) * inv2d;
            const dudy = (yp[0] - ym[0]) * inv2d;
            const dudz = (zp[0] - zm[0]) * inv2d;
            const dvdx = (xp[1] - xm[1]) * inv2d;
            const dvdy = (yp[1] - ym[1]) * inv2d;
            const dvdz = (zp[1] - zm[1]) * inv2d;
            const dwdx = (xp[2] - xm[2]) * inv2d;
            const dwdy = (yp[2] - ym[2]) * inv2d;
            const dwdz = (zp[2] - zm[2]) * inv2d;

            const sxx = dudx;
            const syy = dvdy;
            const szz = dwdz;
            const sxy = 0.5 * (dudy + dvdx);
            const sxz = 0.5 * (dudz + dwdx);
            const syz = 0.5 * (dvdz + dwdy);
            const s2 = sxx*sxx + syy*syy + szz*szz + 2.0 * (sxy*sxy + sxz*sxz + syz*syz);
            return Math.sqrt(Math.max(0.0, 2.0 * s2));
        }

        sampleVelocityInto(x, y, z, fallbackUx, fallbackUy, fallbackUz, out) {
            const [nx, ny, nz] = this.res;
            if (x < 0) x = nx - 1; else if (x >= nx) x = 0;
            if (y < 0) y = ny - 1; else if (y >= ny) y = 0;
            if (z < 0) z = nz - 1; else if (z >= nz) z = 0;

            const idx = x + nx * (y + ny * z);
            if (this.mask && this.mask[idx] > 0) {
                out[0] = 0; out[1] = 0; out[2] = 0;
                return out;
            }

            const base = idx * Q;
            let rho = 0, ux = 0, uy = 0, uz = 0;
            for (let q = 0; q < Q; q++) {
                const val = this.f[base + q];
                rho += val;
                ux += val * E[q][0];
                uy += val * E[q][1];
                uz += val * E[q][2];
            }
            if (rho <= 1e-12 || !Number.isFinite(rho)) {
                out[0] = fallbackUx; out[1] = fallbackUy; out[2] = fallbackUz;
                return out;
            }
            out[0] = ux / rho; out[1] = uy / rho; out[2] = uz / rho;
            return out;
        }

        updateTelemetry() {
            const [nx, ny, nz] = this.res;
            const count = nx * ny * nz;
            let totalMass = 0;
            let maxU2 = 0;
            let totalDensityDiff = 0;
            let fluidCount = 0;

            const currentRho = new Float32Array(count);

            for (let i = 0; i < count; i++) {
                if (this.mask && this.mask[i] > 0) continue;
                fluidCount++;
                const base = i * Q;
                let rho = 0, ux = 0, uy = 0, uz = 0;
                for (let q = 0; q < Q; q++) {
                    const v = this.f[base + q];
                    rho += v;
                    ux += v * E[q][0]; uy += v * E[q][1]; uz += v * E[q][2];
                }
                
                currentRho[i] = rho;
                totalMass += rho;
                if (rho > 0) {
                    const u2 = (ux*ux + uy*uy + uz*uz) / (rho*rho);
                    maxU2 = Math.max(maxU2, u2);
                }

                if (this.stats.rho_prev) {
                    totalDensityDiff += Math.abs(rho - this.stats.rho_prev[i]);
                }
            }

            this.stats.mass = totalMass;
            this.stats.maxVel = Math.sqrt(maxU2);
            this.stats.maxResidual = fluidCount ? totalDensityDiff / fluidCount : 0; // MADD over fluid cells
            this.stats.rho_prev = currentRho;
        }

        async getBufferHash() {
            const hashBuffer = await crypto.subtle.digest('SHA-256', this.f.buffer);
            const hashArray = Array.from(new Uint8Array(hashBuffer));
            return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
        }

        calculateTotalMass() {
            let m = 0;
            const count = this.res[0] * this.res[1] * this.res[2];
            for (let cell = 0; cell < count; cell++) {
                if (this.mask && this.mask[cell] > 0) continue;
                const base = cell * Q;
                for (let q = 0; q < Q; q++) m += this.f[base + q];
            }
            return m; 
        }

        getDiagnostics() {
            const massDrift = this.stats.initialMass > 0 ? 
                Math.abs(this.stats.mass - this.stats.initialMass) / this.stats.initialMass : 0;
            
            const rawForces = { x: this.stats.forceX, y: this.stats.forceY, z: this.stats.forceZ };
            const coeffs = (window.WindSimCoefficients && this.config.refArea > 0) 
                ? WindSimCoefficients.CoefficientCalculator.calculate(rawForces, this.config)
                : null;

            const invalid = !Number.isFinite(this.stats.mass) || !Number.isFinite(this.stats.maxVel) ||
                !Number.isFinite(this.stats.maxResidual) || !Number.isFinite(this.stats.forceX) ||
                !Number.isFinite(this.stats.forceY) || !Number.isFinite(this.stats.forceZ);
            return {
                iteration: this.stats.iteration,
                massConservation: 1.0 - massDrift,
                massDrift: massDrift,
                maxVelocity: this.stats.maxVel,
                maxResidual: this.stats.maxResidual,
                forceX: this.stats.forceX,
                forceY: this.stats.forceY,
                forceZ: this.stats.forceZ,
                mode: this.mode,
                solverMode: this.mode,
                effectiveViscosity: { ...this.stats.effectiveViscosity },
                coefficients: coeffs,
                isDiverged: invalid || this.stats.maxVel > 0.25 || massDrift > 0.05
            };
        }

        getFieldBuffers() {
            const [nx, ny, nz] = this.res;
            const count = nx * ny * nz;
            const rhoArr = new Float32Array(count);
            const velArr = new Float32Array(count * 3);
            const presArr = new Float32Array(count);

            for (let i = 0; i < count; i++) {
                const base = i * Q;
                let rho = 0, ux = 0, uy = 0, uz = 0;
                for (let q = 0; q < Q; q++) {
                    const v = this.f[base + q];
                    rho += v;
                    ux += v * E[q][0]; uy += v * E[q][1]; uz += v * E[q][2];
                }
                rhoArr[i] = rho;
                presArr[i] = (rho - 1.0) / 3.0;

                // Solid cells: zero velocity and pressure (bounce-back artifacts)
                if (this.mask && this.mask[i] > 0) {
                    velArr[i*3] = 0; velArr[i*3+1] = 0; velArr[i*3+2] = 0;
                    presArr[i] = 0;
                } else if (rho > 0) {
                    velArr[i*3] = ux/rho; velArr[i*3+1] = uy/rho; velArr[i*3+2] = uz/rho;
                }
            }
            return { mass: rhoArr, momentum: velArr, pressure: presArr };
        }

        getMask() {
            return this.mask;
        }

        pause() {}
        resume() {}
        reset() {
            this.isInitialized = false;
            this.stats = {
                iteration: 0,
                mass: 0,
                maxVel: 0,
                maxResidual: 0,
                initialMass: 0,
                forceX: 0,
                forceY: 0,
                forceZ: 0,
                rho_prev: null,
                effectiveViscosity: this.createViscosityStats(this.mode, 0.0, 0.5)
            };
        }

        /** Persist the populations and mask required to resume the same LBM state. */
        getStateSnapshot() {
            return {
                res: this.res.slice(),
                domainSize: this.domainSize ? this.domainSize.slice() : null,
                config: { ...this.config },
                iteration: this.stats.iteration,
                initialMass: this.stats.initialMass,
                f: this.f ? this.f.slice() : null,
                mask: this.mask ? this.mask.slice() : null
            };
        }

        loadStateSnapshot(snapshot) {
            if (!snapshot || !Array.isArray(snapshot.res) || snapshot.res.length !== 3 ||
                snapshot.res.some(value => !Number.isInteger(value) || value < 2)) {
                throw new Error('Invalid LBM snapshot resolution');
            }
            const [nx, ny, nz] = snapshot.res;
            const size = nx * ny * nz * Q;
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
            if (snapshot.mask && snapshot.mask.length !== nx * ny * nz) {
                throw new Error('Invalid LBM snapshot obstacle mask');
            }
            if (snapshot.domainSize && (snapshot.domainSize.length !== 3 || snapshot.domainSize.some(value => !Number.isFinite(value) || value <= 0))) {
                throw new Error('Invalid LBM snapshot domain size');
            }
            this.res = snapshot.res.slice();
            this.config = snapshot.config && typeof snapshot.config === 'object' ? { ...snapshot.config } : { tau: 0.8 };
            this.domainSize = snapshot.domainSize ? snapshot.domainSize.slice() : (this.config.domainSize || this.res.slice());
            this.configureMode(this.config);
            this.stats.iteration = Number.isInteger(snapshot.iteration) && snapshot.iteration >= 0 ? snapshot.iteration : 0;
            this.f = snapshot.f instanceof Float32Array ? snapshot.f.slice() : new Float32Array(snapshot.f);
            this.mask = snapshot.mask ? (snapshot.mask instanceof Uint8Array ? snapshot.mask.slice() : new Uint8Array(snapshot.mask)) : null;
            this.f_tmp = new Float32Array(size);
            this.stats.initialMass = Number.isFinite(snapshot.initialMass) && snapshot.initialMass > 0 ? snapshot.initialMass : this.calculateTotalMass();
            this.stats.mass = this.calculateTotalMass();
            this.stats.rho_prev = null;
            const nu = this.baseLatticeViscosity();
            this.stats.effectiveViscosity = this.createViscosityStats(this.mode, nu, this.config.tau);
            this.stats.effectiveViscosity.smagorinskyCs = this.lesSettings.smagorinskyCs;
            this.stats.effectiveViscosity.delta = this.lesSettings.delta;
            this.isInitialized = true;
        }
    }

    window.WindSimSolver = {
        LBMSolver: LBMSolver,
        SOLVER_MODES: SOLVER_MODES
    };

})();
