(function (root) {
    'use strict';

    const VALID_DIRECTIONS = ['+x', '-x', '+z', '-z'];

    const FLUID_PRESETS = {
        air: { label: 'Air (20°C)', rho: 1.225, nu: 1.5e-5 },
        water: { label: 'Water (20°C)', rho: 998.2, nu: 1.004e-6 },
        oil: { label: 'Light Oil', rho: 870.0, nu: 1.5e-4 },
        glycerin: { label: 'Glycerin', rho: 1261.0, nu: 1.18e-3 }
    };

    class WindSimCalibration {
        /**
         * Derives lattice-to-physical mapping scales and computes Reynolds consistency.
         */
        static deriveScales(config) {
            const {
                tau,
                uPhysical = 10.0, rhoPhysical = 1.225, nuPhysical = 1.5e-5,
                charLengthPhys, charLengthLat, inletDir, meshType
            } = config || {};
            const uLattice = config && Number.isFinite(config.uLattice) ? config.uLattice : (config ? config.inletSpeed : undefined);

            const invalidScales = !Number.isFinite(uLattice) || uLattice <= 0 ||
                !Number.isFinite(tau) || tau <= 0.5 ||
                !Number.isFinite(uPhysical) || uPhysical <= 0 ||
                !Number.isFinite(rhoPhysical) || rhoPhysical <= 0 ||
                !Number.isFinite(nuPhysical) || nuPhysical <= 0;

            if (invalidScales) {
                return {
                    isFullyCalibrated: false,
                    status: 'UNAVAILABLE',
                    reason: 'Invalid or non-positive physical scale inputs',
                    forceScale: 0, velocityScale: 0, densityScale: 0,
                    dx: 0, dt: 0, nu_lattice: 0,
                    Re_target: 0, Re_actual: 0,
                    rhoPhysical: 0, uPhysical: 0, uLattice: 0
                };
            }

            if (!Number.isFinite(charLengthPhys) || charLengthPhys <= 0 ||
                !Number.isFinite(charLengthLat) || charLengthLat <= 0) {
                return {
                    isFullyCalibrated: false,
                    status: 'UNAVAILABLE',
                    reason: 'Incomplete geometry metadata (missing characteristic length)',
                    forceScale: 0, velocityScale: 0, densityScale: 0,
                    dx: 0, dt: 0, nu_lattice: (tau - 0.5) / 3.0,
                    Re_target: 0, Re_actual: 0,
                    rhoPhysical, uPhysical, uLattice
                };
            }

            const Re_target = (uPhysical * charLengthPhys) / nuPhysical;
            const nu_lattice = (tau - 0.5) / 3.0;
            const Re_actual = (uLattice * charLengthLat) / nu_lattice;

            let status = 'LOW-RE LATTICE';
            let reason = `Lattice Re = ${Re_actual.toFixed(1)} vs target Re = ${Re_target.toExponential(2)}; dimensionless Cd/Cl/Cs valid at Re_actual.`;
            let isFullyCalibrated = false;

            const reRatio = Re_actual / Re_target;
            const diffPercent = Math.abs(Re_actual - Re_target) / Re_target;

            if (diffPercent <= 0.05) {
                status = 'MATCH';
                reason = 'Reynolds consistent (within 5%); physical Newton forces calibrated.';
                isFullyCalibrated = true;
            } else if (reRatio >= 0.1 && reRatio <= 10.0) {
                status = 'NEAR';
                reason = 'Reynolds same-order (partial match); dimensionless Cd/Cl/Cs valid at Re_actual.';
            }

            const dx = charLengthPhys / charLengthLat;
            const cu = uPhysical / uLattice;
            const dt = dx / cu;
            const crho = rhoPhysical / 1.0;
            const cf = crho * (cu * cu) * (dx * dx);

            return {
                strategy: 'Object-based Reynolds Matching',
                status,
                reason,
                isFullyCalibrated,
                Re_target,
                Re_actual,
                nu_lattice,
                nuPhysical,
                uLattice,
                uPhysical,
                rhoPhysical,
                rhoLattice: 1.0,
                dx,
                dt,
                forceScale: cf,
                velocityScale: cu,
                densityScale: crho,
                charLengthPhys,
                charLengthLat,
                inletDir,
                meshType,
                worldAxes: { lift: 'Y', vertical: 'Y' }
            };
        }
    }

    class CoefficientCalculator {
        /**
         * Derives isotropic cubic-voxel grid resolution [nx, ny, nz] from domain dimensions
         * and a base tier cap (32, 64, 128), guaranteeing dx = dy = dz.
         */
        static computeIsotropicGrid(domainSize, baseTier = 64) {
            const sx = Array.isArray(domainSize) ? domainSize[0] : (domainSize?.x || 6);
            const sy = Array.isArray(domainSize) ? domainSize[1] : (domainSize?.y || 6);
            const sz = Array.isArray(domainSize) ? domainSize[2] : (domainSize?.z || 6);
            const tier = Math.max(16, Math.min(128, Math.round(Number(baseTier) || 64)));
            const maxSpan = Math.max(sx, sy, sz, 1e-6);
            let h = maxSpan / tier;

            let nx = Math.max(8, Math.round(sx / h));
            let ny = Math.max(8, Math.round(sy / h));
            let nz = Math.max(8, Math.round(sz / h));

            const maxCells = tier * tier * tier;
            while (nx * ny * nz > maxCells && Math.max(nx, ny, nz) > 8) {
                h *= 1.02;
                nx = Math.max(8, Math.round(sx / h));
                ny = Math.max(8, Math.round(sy / h));
                nz = Math.max(8, Math.round(sz / h));
            }
            return [nx, ny, nz];
        }

        /**
         * Computes geometric metadata (reference area and characteristic length) in cache-friendly order.
         */
        static computeGeometryMetadata(mask, resolution, domainSize, direction, meshType = 'other') {
            if (!VALID_DIRECTIONS.includes(direction)) {
                throw new Error(`Invalid inlet direction: ${direction}`);
            }
            const [nx, ny, nz] = resolution;
            const [sx, sy, sz] = domainSize;
            const dx = sx / nx;
            const dy = sy / ny;
            const dz = sz / nz;

            let minI = nx, maxI = -1, minJ = ny, maxJ = -1, minK = nz, maxK = -1;
            let found = false;
            let hasInterior = false;

            for (let k = 0; k < nz; k++) {
                const kOff = ny * k;
                for (let j = 0; j < ny; j++) {
                    const rowOff = nx * (j + kOff);
                    for (let i = 0; i < nx; i++) {
                        const v = mask[i + rowOff];
                        if (v > 0) {
                            if (v === 2) hasInterior = true;
                            if (i < minI) minI = i;
                            if (i > maxI) maxI = i;
                            if (j < minJ) minJ = j;
                            if (j > maxJ) maxJ = j;
                            if (k < minK) minK = k;
                            if (k > maxK) maxK = k;
                            found = true;
                        }
                    }
                }
            }

            if (!found) {
                return {
                    area: 0,
                    charLengthPhys: 0,
                    charLengthLat: 0,
                    rule: 'none',
                    areaMethod: 'none',
                    dx,
                    dy,
                    dz
                };
            }

            const dimLat = {
                x: maxI - minI + 1,
                y: maxJ - minJ + 1,
                z: maxK - minK + 1
            };
            const dimPhys = {
                x: dimLat.x * dx,
                y: dimLat.y * dy,
                z: dimLat.z * dz
            };

            let charLengthLat = 0;
            let charLengthPhys = 0;
            let rule = 'main_body';
            const hIso = Math.cbrt(dx * dy * dz);

            if (meshType === 'sphere') {
                charLengthLat = (dimLat.x + dimLat.y + dimLat.z) / 3.0;
                charLengthPhys = (dimPhys.x + dimPhys.y + dimPhys.z) / 3.0;
                rule = 'diameter';
            } else if (meshType === 'airfoil') {
                // NACA 0012 chord runs along X, span along Z
                charLengthLat = dimLat.x;
                charLengthPhys = dimPhys.x;
                rule = 'chord';
            } else {
                charLengthLat = Math.max(dimLat.x, dimLat.y, dimLat.z);
                charLengthPhys = Math.max(dimPhys.x, dimPhys.y, dimPhys.z);
                rule = 'main_body';
            }

            let area = 0;
            let areaMethod = 'Projected Frontal';
            const surfWeight = hasInterior ? 0.5 : 1.0;

            if (meshType === 'airfoil') {
                // Planform area (chord * span projected on X-Z plane)
                let weightedCount = 0;
                for (let k = minK; k <= maxK; k++) {
                    for (let i = minI; i <= maxI; i++) {
                        let maxVal = 0;
                        for (let j = minJ; j <= maxJ; j++) {
                            const v = mask[i + nx * (j + ny * k)];
                            if (v > maxVal) maxVal = v;
                            if (maxVal === 2) break;
                        }
                        if (maxVal === 2) weightedCount += 1.0;
                        else if (maxVal === 1) weightedCount += surfWeight;
                    }
                }
                area = weightedCount * dx * dz;
                areaMethod = 'Planform (c × b)';
            } else if (direction === '+x' || direction === '-x') {
                let weightedCount = 0;
                for (let k = minK; k <= maxK; k++) {
                    for (let j = minJ; j <= maxJ; j++) {
                        let maxVal = 0;
                        const rowOff = nx * (j + ny * k);
                        for (let i = minI; i <= maxI; i++) {
                            const v = mask[i + rowOff];
                            if (v > maxVal) maxVal = v;
                            if (maxVal === 2) break;
                        }
                        if (maxVal === 2) weightedCount += 1.0;
                        else if (maxVal === 1) weightedCount += surfWeight;
                    }
                }
                area = weightedCount * dy * dz;
            } else {
                // '+z' or '-z'
                let weightedCount = 0;
                for (let j = minJ; j <= maxJ; j++) {
                    for (let i = minI; i <= maxI; i++) {
                        let maxVal = 0;
                        for (let k = minK; k <= maxK; k++) {
                            const v = mask[i + nx * (j + ny * k)];
                            if (v > maxVal) maxVal = v;
                            if (maxVal === 2) break;
                        }
                        if (maxVal === 2) weightedCount += 1.0;
                        else if (maxVal === 1) weightedCount += surfWeight;
                    }
                }
                area = weightedCount * dx * dy;
            }

            return {
                area,
                charLengthPhys,
                charLengthLat,
                rule,
                areaMethod,
                dx: hIso,
                dy,
                dz
            };
        }

        /**
         * Maps raw force vectors to Drag, Lift, and Side components.
         */
        static mapForces(rawForces, direction) {
            if (!VALID_DIRECTIONS.includes(direction)) {
                throw new Error(`Invalid inlet direction: ${direction}`);
            }
            const { x, y, z } = rawForces;
            let drag = 0;
            const lift = y;
            let side = 0;
            const mapping = { drag: '', lift: 'Fy', side: '' };

            switch (direction) {
                case '+x':
                    drag = x; side = z;
                    mapping.drag = 'Fx'; mapping.side = 'Fz';
                    break;
                case '-x':
                    drag = -x; side = -z;
                    mapping.drag = '-Fx'; mapping.side = '-Fz';
                    break;
                case '+z':
                    drag = z; side = -x;
                    mapping.drag = 'Fz'; mapping.side = '-Fx';
                    break;
                case '-z':
                    drag = -z; side = x;
                    mapping.drag = '-Fz'; mapping.side = 'Fx';
                    break;
            }

            return { drag, lift, side, mapping };
        }

        /**
         * Computes dimensionless lattice coefficients (always valid once refArea > 0 & uLattice > 0)
         * and physical forces (strictly gated on Reynolds MATCH).
         */
        static calculate(rawForces, config) {
            const { inletDir, refArea } = config;
            const cal = WindSimCalibration.deriveScales(config);
            const latticeMapped = this.mapForces(rawForces, inletDir);

            const physicalForces = cal.status === 'MATCH'
                ? {
                    drag: latticeMapped.drag * cal.forceScale,
                    lift: latticeMapped.lift * cal.forceScale,
                    side: latticeMapped.side * cal.forceScale
                }
                : { drag: null, lift: null, side: null };

            const dynPressure = 0.5 * cal.rhoPhysical * (cal.uPhysical * cal.uPhysical);
            const qLat = 0.5 * 1.0 * (cal.uLattice * cal.uLattice);
            const dx = cal.dx > 0 ? cal.dx : 1.0;
            const areaLat = refArea > 0 ? (refArea / (dx * dx)) : 0;

            let cd = null, cl = null, cs = null;
            if (refArea > 0 && areaLat > 0 && qLat > 0 && Number.isFinite(latticeMapped.drag)) {
                const denom = qLat * areaLat;
                cd = latticeMapped.drag / denom;
                cl = latticeMapped.lift / denom;
                cs = latticeMapped.side / denom;
            }

            return {
                dragForce: physicalForces.drag,
                liftForce: physicalForces.lift,
                sideForce: physicalForces.side,

                rawDrag: latticeMapped.drag,
                rawLift: latticeMapped.lift,
                rawSide: latticeMapped.side,

                cd,
                cl,
                cs,

                dynamicPressure: dynPressure,
                latticeDynamicPressure: qLat,
                latticeArea: areaLat,
                refArea,
                mapping: latticeMapped.mapping,
                calibration: cal
            };
        }
    }

    const api = {
        CoefficientCalculator,
        WindSimCalibration,
        FLUID_PRESETS,
        VALID_DIRECTIONS
    };

    root.WindSimCoefficients = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self));
