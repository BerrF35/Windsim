/**
 * WindSim CFD - Regime Manager & Capability Advisor
 *
 * Pure decision layer. Reads solver diagnostics, calibration metadata, and
 * hardware profile, then returns structured truth about what the current case
 * can support without mutating solver buffers or UI state.
 */
(function (root) {
    'use strict';

    const VALID_MODES = ['laminar', 'les'];
    const CALIBRATION_REGIMES = {
        FULL: 'fully_calibrated',
        PARTIAL: 'partially_calibrated',
        LOW_RE: 'low_re_lattice',
        MISMATCH: 'calibration_mismatch',
        MISSING: 'calibration_missing'
    };

    function finiteNumber(v) {
        return typeof v === 'number' && Number.isFinite(v);
    }

    function normalizeMode(mode) {
        return VALID_MODES.includes(mode) ? mode : 'unsupported';
    }

    function getGridMax(grid) {
        if (!grid) return 0;
        if (Array.isArray(grid)) return Math.max(grid[0] || 0, grid[1] || 0, grid[2] || 0);
        return Math.max(grid.x || grid.gridX || 0, grid.y || grid.gridY || 0, grid.z || grid.gridZ || 0);
    }

    function getGridCellCount(grid) {
        if (!grid) return 0;
        if (Array.isArray(grid)) return (grid[0] || 0) * (grid[1] || 0) * (grid[2] || 0);
        return (grid.x || grid.gridX || 0) * (grid.y || grid.gridY || 0) * (grid.z || grid.gridZ || 0);
    }

    function getFlowLength(grid, inletDir) {
        if (!grid) return 0;
        const nx = Array.isArray(grid) ? (grid[0] || 0) : (grid.x || grid.gridX || 0);
        const nz = Array.isArray(grid) ? (grid[2] || 0) : (grid.z || grid.gridZ || 0);
        if (inletDir === '+z' || inletDir === '-z') return nz;
        return nx;
    }

    function estimateMemoryMB(grid) {
        const n = typeof grid === 'number' ? grid * grid * grid : getGridCellCount(grid);
        if (n <= 0) return 0;
        // f (19) + f_tmp (19) + rhoPrev/mass/pressure/momentum(3) (6) = 44 Float32 values per cell
        return (44 * n * 4) / (1024 * 1024);
    }

    function classifyCalibration(calibration) {
        if (!calibration) {
            return {
                status: 'MISSING',
                regime: CALIBRATION_REGIMES.MISSING,
                reason: 'No calibration metadata available.'
            };
        }
        if (calibration.status === 'MATCH') {
            return {
                status: 'MATCH',
                regime: CALIBRATION_REGIMES.FULL,
                reason: calibration.reason || 'Reynolds calibration is within the 5% match band.'
            };
        }
        if (calibration.status === 'NEAR') {
            return {
                status: 'NEAR',
                regime: CALIBRATION_REGIMES.PARTIAL,
                reason: calibration.reason || 'Reynolds calibration is same-order; dimensionless Cd/Cl/Cs valid at Re_actual.'
            };
        }
        if (calibration.status === 'LOW-RE LATTICE') {
            return {
                status: 'LOW-RE LATTICE',
                regime: CALIBRATION_REGIMES.LOW_RE,
                reason: calibration.reason || 'Low-Re lattice flow; dimensionless Cd/Cl/Cs valid at Re_actual.'
            };
        }
        return {
            status: calibration.status || 'MISMATCH',
            regime: CALIBRATION_REGIMES.MISMATCH,
            reason: calibration.reason || 'Calibration inputs unavailable.'
        };
    }

    function classifyReynolds(calibration) {
        const target = calibration && calibration.Re_target;
        const actual = calibration && calibration.Re_actual;
        if (!finiteNumber(target) || !finiteNumber(actual) || target <= 0 || actual <= 0) {
            return { class: 'unknown', ratio: null, isLowRe: false };
        }
        const ratio = actual / target;
        let reClass = 'transitional_or_higher';
        if (actual < 100) reClass = 'low_re_laminar';
        else if (actual < 1000) reClass = 'moderate_re';
        return { class: reClass, ratio, isLowRe: actual < 100 };
    }

    class RegimeManager {
        static evaluate(input = {}) {
            const diagnostics = input.diagnostics || {};
            const coefficients = input.coefficients || diagnostics.coefficients || null;
            const calibration = input.calibration || (coefficients && coefficients.calibration) || null;
            const effectiveViscosity = input.effectiveViscosity || diagnostics.effectiveViscosity || null;
            const solverConfig = input.solverConfig || {};
            const mode = normalizeMode(input.solverMode || diagnostics.mode || diagnostics.solverMode || solverConfig.mode);
            const calibrationInfo = classifyCalibration(calibration);
            const re = classifyReynolds(calibration);

            const cellCount = effectiveViscosity && effectiveViscosity.cellCount ? effectiveViscosity.cellCount : getGridCellCount(solverConfig.grid);
            const lastClampCount = effectiveViscosity ? (effectiveViscosity.lastStepClampCount || 0) : 0;
            const recentClampCount = effectiveViscosity && finiteNumber(effectiveViscosity.recentClampCount)
                ? effectiveViscosity.recentClampCount
                : lastClampCount;
            const totalClampCount = effectiveViscosity ? (effectiveViscosity.totalTauClampCount || effectiveViscosity.tauClampCount || 0) : 0;
            const clampBudget = Math.max(20, Math.floor(Math.max(1, cellCount) * 0.01));
            const excessiveRecentClamps = recentClampCount > clampBudget * 20 || lastClampCount > clampBudget;

            const stable = diagnostics.isDiverged === true ? false : !(
                (finiteNumber(diagnostics.massDrift) && diagnostics.massDrift > 0.05) ||
                (finiteNumber(diagnostics.maxVelocity) && diagnostics.maxVelocity > 0.25) ||
                excessiveRecentClamps
            );

            const iteration = diagnostics.iteration || 0;
            const inletDir = solverConfig.inletDir || (calibration && calibration.inletDir) || '+x';
            const uInlet = solverConfig.inletSpeed || (calibration && calibration.uLattice) || 0;
            const nFlow = getFlowLength(solverConfig.grid || diagnostics.grid, inletDir);
            const settleThreshold = (nFlow > 0 && uInlet > 0)
                ? Math.max(100, Math.ceil((1.5 * nFlow) / uInlet))
                : 100;

            const hasValidCoeffs = !!(
                coefficients &&
                finiteNumber(coefficients.cd) &&
                finiteNumber(coefficients.cl) &&
                finiteNumber(coefficients.cs)
            );

            let coefficientAvailable = false;
            let coefficientStatus = 'unavailable';
            let coefficientReason = calibrationInfo.reason;

            if (mode === 'unsupported') {
                coefficientReason = 'Unsupported solver mode.';
            } else if (!stable) {
                coefficientReason = excessiveRecentClamps
                    ? 'Sustained LES tau clamping exceeded stability budget; coefficients held unavailable.'
                    : 'Solver stability gate failed; coefficients are not defensible.';
            } else if (calibrationInfo.status === 'MISSING' || calibrationInfo.status === 'UNAVAILABLE') {
                coefficientReason = calibrationInfo.reason;
            } else if (iteration < settleThreshold) {
                coefficientStatus = 'settling';
                coefficientReason = `Convective settling (${iteration}/${settleThreshold} iterations); raw MEM forces active.`;
            } else if (hasValidCoeffs) {
                coefficientAvailable = true;
                if (calibrationInfo.status === 'MATCH') {
                    coefficientStatus = 'available';
                    coefficientReason = 'Reynolds MATCH and stability gates passed (Cd/Cl/Cs and Newtons calibrated).';
                } else {
                    coefficientStatus = 'lattice';
                    coefficientReason = `Dimensionless lattice Cd/Cl/Cs available at Re_actual = ${calibration.Re_actual.toFixed(1)}; physical Newtons require Reynolds MATCH.`;
                }
            }

            const physicalForcesAvailable = !!(
                stable &&
                coefficients &&
                calibration &&
                calibration.status === 'MATCH' &&
                finiteNumber(calibration.forceScale) &&
                calibration.forceScale > 0
            );

            return {
                version: 1,
                solverRegime: mode,
                calibrationRegime: calibrationInfo.regime,
                calibrationStatus: calibrationInfo.status,
                classification: mode === 'unsupported' ? 'unsupported' : `${mode}_${calibrationInfo.regime}`,
                stable,
                settleThreshold,
                stability: {
                    isDiverged: diagnostics.isDiverged === true,
                    massDrift: finiteNumber(diagnostics.massDrift) ? diagnostics.massDrift : null,
                    maxVelocity: finiteNumber(diagnostics.maxVelocity) ? diagnostics.maxVelocity : null,
                    clampCount: recentClampCount,
                    totalClampCount,
                    lastClampCount
                },
                reynolds: {
                    target: calibration && finiteNumber(calibration.Re_target) ? calibration.Re_target : null,
                    actual: calibration && finiteNumber(calibration.Re_actual) ? calibration.Re_actual : null,
                    ratio: re.ratio,
                    class: re.class,
                    isLowRe: re.isLowRe
                },
                characteristicLength: {
                    physical: calibration && finiteNumber(calibration.charLengthPhys) ? calibration.charLengthPhys : null,
                    lattice: calibration && finiteNumber(calibration.charLengthLat) ? calibration.charLengthLat : null
                },
                effectiveViscosity: effectiveViscosity ? { ...effectiveViscosity } : null,
                rawForcesAvailable: ['forceX', 'forceY', 'forceZ'].every((k) => finiteNumber(diagnostics[k])),
                physicalForcesAvailable,
                coefficientAvailability: {
                    available: coefficientAvailable,
                    status: coefficientStatus,
                    reason: coefficientReason
                },
                calibration: calibration ? { ...calibration } : null
            };
        }
    }

    class CapabilityAdvisor {
        static hardwareProfile(hardware = {}) {
            const cpuCores = hardware.cpuCores || hardware.cores || 0;
            const memoryGB = hardware.memoryGB || hardware.mem || 0;
            let computeTier = 'demo';
            if (cpuCores >= 8 && memoryGB >= 8) computeTier = 'full';
            else if (cpuCores >= 4 && memoryGB >= 4) computeTier = 'reduced';
            else if (hardware.executionTier === 'full' || hardware.executionTier === 'reduced') computeTier = hardware.executionTier;

            const rendererTier = hardware.rendererTier || hardware.executionTier || (hardware.gpuReady ? 'full' : 'demo');
            const maxGrid = computeTier === 'full' ? 128 : (computeTier === 'reduced' ? 64 : 32);
            const supportedModes = computeTier === 'demo' ? ['laminar'] : ['laminar', 'les'];

            return {
                computeTier,
                rendererTier,
                cpuCores,
                memoryGB,
                maxGrid,
                supportedModes,
                estimatedMaxMB: estimateMemoryMB(maxGrid),
                notes: [
                    `CPU solver tier is ${computeTier} (max ${maxGrid}³).`,
                    `WebGL viewport tier is ${rendererTier}.`
                ]
            };
        }

        static evaluate(input = {}) {
            const hardware = this.hardwareProfile(input.hardware || {});
            const solverConfig = input.solverConfig || {};
            const regime = input.regime || RegimeManager.evaluate(input);
            const gridMax = getGridMax(solverConfig.grid || solverConfig);
            const gridCells = getGridCellCount(solverConfig.grid || solverConfig);
            const maxCells = hardware.maxGrid * hardware.maxGrid * hardware.maxGrid;
            const requestedMode = normalizeMode(solverConfig.mode || solverConfig.solverMode || regime.solverRegime);
            const blocks = [];

            if (requestedMode === 'unsupported' || !hardware.supportedModes.includes(requestedMode)) {
                blocks.push({
                    code: 'MODE_UNSUPPORTED_ON_PROFILE',
                    reason: `${requestedMode} mode is not supported on ${hardware.computeTier} compute tier.`
                });
            }
            if (gridCells > maxCells || gridMax > hardware.maxGrid) {
                blocks.push({
                    code: 'GRID_EXCEEDS_COMPUTE_TIER',
                    reason: `Requested grid (${gridMax}) exceeds ${hardware.maxGrid}³ cap for ${hardware.computeTier} compute tier.`
                });
            }
            if (regime.solverRegime === 'unsupported') {
                blocks.push({ code: 'REGIME_UNSUPPORTED', reason: 'Current solver regime is unsupported.' });
            }
            if (regime.stability && regime.stability.isDiverged) {
                blocks.push({ code: 'SOLVER_DIVERGED', reason: 'Current solver state has diverged and cannot continue safely.' });
            }

            const coeff = regime.coefficientAvailability || { available: false, reason: 'No regime decision available.' };
            return {
                version: 1,
                hardware,
                recommendedGrid: `${hardware.maxGrid}³`,
                recommendedModes: hardware.supportedModes.slice(),
                estimatedRamMB: estimateMemoryMB(solverConfig.grid || hardware.maxGrid),
                requested: {
                    gridMax,
                    mode: requestedMode
                },
                actions: {
                    run: {
                        supported: blocks.length === 0,
                        reason: blocks.length ? blocks.map((b) => b.reason).join(' ') : 'Safe to run within current capability profile.'
                    },
                    coefficients: {
                        rawMEM: regime.rawForcesAvailable,
                        physicalForces: regime.physicalForcesAvailable,
                        engineeringCoefficients: coeff.available,
                        reason: coeff.reason
                    }
                },
                blocks,
                summary: blocks.length
                    ? blocks[0].reason
                    : `Safe profile: ${hardware.computeTier} compute, up to ${hardware.maxGrid}³, ${hardware.supportedModes.join('/')} modes.`
            };
        }
    }

    function assess(input = {}) {
        const regime = RegimeManager.evaluate(input);
        const capability = CapabilityAdvisor.evaluate({ ...input, regime });
        return { regime, capability };
    }

    const api = {
        RegimeManager,
        CapabilityAdvisor,
        assess,
        estimateMemoryMB,
        CALIBRATION_REGIMES
    };

    root.WindSimRegime = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self));
