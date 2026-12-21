/* global importScripts, self, WindSimGeometry, WindSimCoefficients, WindSimSolver */
(function (workerSelf) {
    'use strict';

    importScripts('./geometry.js', './coefficients.js', './solver.js', './regime.js');

    let solver = null;

    workerSelf.onmessage = async function (event) {
        const msg = event.data || {};
        const { id, type, payload } = msg;

        try {
            if (type === 'voxelize') {
                const start = performance.now();
                const { positions, indices, resolution, gridAABB, direction, meshType } = payload;
                const mesh = new WindSimGeometry.TriMesh(positions, indices);
                const report = mesh.validate();
                if (!report.success) {
                    workerSelf.postMessage({ id, ok: true, report, mask: null, voxelHash: '', meta: null, elapsedMs: 0 });
                    return;
                }

                const voxelizer = new WindSimGeometry.Voxelizer(mesh, resolution, gridAABB);
                const mask = await voxelizer.voxelize({ sync: true });
                const voxelHash = await voxelizer.generateHash(mask, { res: resolution, aabb: gridAABB });
                const meta = WindSimCoefficients.CoefficientCalculator.computeGeometryMetadata(
                    mask,
                    resolution,
                    [
                        gridAABB.max[0] - gridAABB.min[0],
                        gridAABB.max[1] - gridAABB.min[1],
                        gridAABB.max[2] - gridAABB.min[2]
                    ],
                    direction,
                    meshType
                );
                const elapsedMs = performance.now() - start;

                workerSelf.postMessage(
                    { id, ok: true, report, mask, voxelHash, meta, elapsedMs },
                    [mask.buffer]
                );
                return;
            }

            if (type === 'init') {
                const { domainSize, resolution, config, mask } = payload;
                solver = new WindSimSolver.LBMSolver();
                solver.init(domainSize, resolution, config, mask);
                solver.setBoundaryConditions([
                    { type: 'inlet', dir: config.inletDir, speed: config.inletSpeed }
                ]);
                workerSelf.postMessage({
                    id,
                    ok: true,
                    diagnostics: solver.getDiagnostics()
                });
                return;
            }

            if (type === 'loadSnapshot') {
                const { snapshot } = payload;
                solver = new WindSimSolver.LBMSolver();
                solver.loadStateSnapshot(snapshot);
                workerSelf.postMessage({
                    id,
                    ok: true,
                    diagnostics: solver.getDiagnostics()
                });
                return;
            }

            if (type === 'step') {
                if (!solver) {
                    workerSelf.postMessage({ id, ok: false, error: 'Solver not initialized in worker' });
                    return;
                }
                const { numSubSteps, includeFields } = payload;
                const stepResult = solver.step(numSubSteps || 1);
                const diagnostics = solver.getDiagnostics();
                let fields = null;
                const transfer = [];
                if (includeFields) {
                    fields = solver.getFieldBuffers();
                    transfer.push(fields.mass.buffer, fields.momentum.buffer, fields.pressure.buffer);
                }
                workerSelf.postMessage(
                    { id, ok: true, stepResult, diagnostics, fields },
                    transfer
                );
                return;
            }

            if (type === 'getFields') {
                if (!solver) {
                    workerSelf.postMessage({ id, ok: false, error: 'Solver not initialized' });
                    return;
                }
                const fields = solver.getFieldBuffers();
                workerSelf.postMessage(
                    { id, ok: true, fields },
                    [fields.mass.buffer, fields.momentum.buffer, fields.pressure.buffer]
                );
                return;
            }

            if (type === 'getSnapshot') {
                if (!solver) {
                    workerSelf.postMessage({ id, ok: true, snapshot: null });
                    return;
                }
                const snapshot = solver.getStateSnapshot();
                const transfer = [];
                if (snapshot.f && snapshot.f.buffer) transfer.push(snapshot.f.buffer);
                if (snapshot.mask && snapshot.mask.buffer) transfer.push(snapshot.mask.buffer);
                workerSelf.postMessage({ id, ok: true, snapshot }, transfer);
                return;
            }

            if (type === 'getBufferHash') {
                if (!solver) {
                    workerSelf.postMessage({ id, ok: true, hash: '' });
                    return;
                }
                const hash = await solver.getBufferHash();
                workerSelf.postMessage({ id, ok: true, hash });
                return;
            }

            if (type === 'reset') {
                if (solver) {
                    solver.reset();
                    solver = null;
                }
                workerSelf.postMessage({ id, ok: true });
                return;
            }

            workerSelf.postMessage({ id, ok: false, error: `Unknown worker message type: ${type}` });
        } catch (err) {
            workerSelf.postMessage({
                id,
                ok: false,
                error: err && err.message ? err.message : String(err)
            });
        }
    };
})(self);
