'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const G = require('../src/cfd/geometry.js');
const C = require('../src/cfd/coefficients.js');
const S = require('../src/cfd/solver.js');
const R = require('../src/cfd/regime.js');

function makeSphereArrays(radius, latBands = 16, lonBands = 24) {
  const positions = [];
  const indices = [];
  for (let lat = 0; lat <= latBands; lat++) {
    const theta = (lat * Math.PI) / latBands;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    for (let lon = 0; lon <= lonBands; lon++) {
      const phi = (lon * 2 * Math.PI) / lonBands;
      positions.push(
        radius * Math.cos(phi) * sinT,
        radius * cosT,
        radius * Math.sin(phi) * sinT
      );
    }
  }
  const stride = lonBands + 1;
  for (let lat = 0; lat < latBands; lat++) {
    for (let lon = 0; lon < lonBands; lon++) {
      const a = lat * stride + lon;
      const b = a + stride;
      indices.push(a, a + 1, b);
      indices.push(b, a + 1, b + 1);
    }
  }
  return { positions: new Float32Array(positions), indices: new Int32Array(indices) };
}

function makeNaca0012Arrays(aoaDeg = 10, chord = 2.0, span = 1.0, steps = 32) {
  // Build watertight NACA 0012 wing with chord along X, thickness along Y, span along Z
  const upper = [];
  const lower = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = chord * (t - 0.5);
    const yt = (0.12 / 0.2) * chord * (
      0.2969 * Math.sqrt(t) - 0.1260 * t - 0.3516 * t * t +
      0.2843 * t * t * t - 0.1036 * t * t * t * t
    );
    upper.push([x, yt]);
    lower.push([x, -yt]);
  }
  // Rotate around Z by -aoaDeg (leading edge -X lifts up +Y for positive lift in +X flow)
  const rad = (-aoaDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const rot = ([x, y]) => [x * c - y * s, x * s + y * c];

  const halfSpan = span * 0.5;
  const positions = [];
  const indices = [];

  // Ring per cross-section (Front z=+halfSpan, Back z=-halfSpan): [LE, upper[1..steps-1], TE, lower[steps-1..1]]
  const ring2D = [rot(upper[0])];
  for (let i = 1; i < steps; i++) ring2D.push(rot(upper[i]));
  ring2D.push(rot(upper[steps]));
  for (let i = steps - 1; i >= 1; i--) ring2D.push(rot(lower[i]));

  const nRing = ring2D.length;
  for (const z of [halfSpan, -halfSpan]) {
    for (const [x, y] of ring2D) {
      positions.push(x, y, z);
    }
  }

  // Side walls connecting front (0..nRing-1) and back (nRing..2*nRing-1)
  for (let i = 0; i < nRing; i++) {
    const next = (i + 1) % nRing;
    const f0 = i;
    const f1 = next;
    const b0 = nRing + i;
    const b1 = nRing + next;
    indices.push(f0, b0, b1);
    indices.push(f0, b1, f1);
  }

  // Front & back cap quads from upper[i]..lower[i]
  // Indexing into ring2D: LE=0, upper[i]=i (1..steps-1), TE=steps, lower[i]=2*steps-i (steps+1..2*steps-1)
  const uIdx = (i) => i;
  const lIdx = (i) => (i === 0 ? 0 : (i === steps ? steps : 2 * steps - i));

  // Front cap (+Z normal, CCW)
  indices.push(uIdx(0), lIdx(1), uIdx(1));
  for (let i = 1; i < steps - 1; i++) {
    indices.push(uIdx(i), lIdx(i), lIdx(i + 1));
    indices.push(uIdx(i), lIdx(i + 1), uIdx(i + 1));
  }
  indices.push(uIdx(steps - 1), lIdx(steps - 1), uIdx(steps));

  // Back cap (-Z normal, CW when viewed from +Z)
  indices.push(nRing + uIdx(0), nRing + uIdx(1), nRing + lIdx(1));
  for (let i = 1; i < steps - 1; i++) {
    indices.push(nRing + uIdx(i), nRing + lIdx(i + 1), nRing + lIdx(i));
    indices.push(nRing + uIdx(i), nRing + uIdx(i + 1), nRing + lIdx(i + 1));
  }
  indices.push(nRing + uIdx(steps - 1), nRing + uIdx(steps), nRing + lIdx(steps - 1));

  return { positions: new Float32Array(positions), indices: new Int32Array(indices) };
}

function makeAhmedBodyArrays() {
  // Matches buildAhmedBody() in src/cfd/engine.js: L=2.0, H=0.56, W=0.78, 25 deg rear slant
  const L = 2.0, H = 0.56, slantLen = 0.42;
  const slantAngle = (25 * Math.PI) / 180;
  const dropY = slantLen * Math.sin(slantAngle);
  const slantX = slantLen * Math.cos(slantAngle);
  const x0 = -L / 2, x1 = L / 2, y0 = -H / 2, y1 = H / 2, noseR = 0.22;

  const profile = [];
  // Bottom edge -> rear -> slant -> roof -> rounded nose
  profile.push([x0 + noseR, y0]);
  profile.push([x1, y0]);
  profile.push([x1, y1 - dropY]);
  profile.push([x1 - slantX, y1]);
  profile.push([x0 + noseR, y1]);
  // Top-left quarter arc
  for (let i = 1; i <= 6; i++) {
    const a = (Math.PI / 2) + (i / 6) * (Math.PI / 2);
    profile.push([x0 + noseR + Math.cos(a) * noseR, (y1 - noseR) + Math.sin(a) * noseR]);
  }
  // Bottom-left quarter arc
  for (let i = 1; i < 6; i++) {
    const a = Math.PI + (i / 6) * (Math.PI / 2);
    profile.push([x0 + noseR + Math.cos(a) * noseR, (y0 + noseR) + Math.sin(a) * noseR]);
  }

  const halfW = 0.78 * 0.5;
  const n = profile.length;
  const positions = [];
  const indices = [];

  // Centroids at index 0 (front +Z) and n+1 (back -Z)
  positions.push(0, 0, halfW);
  for (const [px, py] of profile) positions.push(px, py, halfW);
  positions.push(0, 0, -halfW);
  for (const [px, py] of profile) positions.push(px, py, -halfW);

  const fCenter = 0;
  const bCenter = n + 1;
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    // Front cap (+Z)
    indices.push(fCenter, 1 + i, 1 + next);
    // Back cap (-Z)
    indices.push(bCenter, bCenter + 1 + next, bCenter + 1 + i);
    // Side quad
    const f0 = 1 + i, f1 = 1 + next;
    const b0 = bCenter + 1 + i, b1 = bCenter + 1 + next;
    indices.push(f0, b0, b1);
    indices.push(f0, b1, f1);
  }
  return { positions: new Float32Array(positions), indices: new Int32Array(indices) };
}

test('Migrated Case 1: bitwiseIdenticality across 3 runs (32^3 x 50 steps)', async () => {
  const res = [24, 24, 24];
  const cfg = { tau: 0.6, inletSpeed: 0.08, inletDir: '+x', solverMode: 'laminar' };
  const hashes = [];
  for (let r = 0; r < 3; r++) {
    const solver = new S.LBMSolver();
    solver.init([6, 6, 6], res, cfg, null);
    const out = solver.step(50);
    assert.equal(out.status, 'ok');
    hashes.push(await solver.getBufferHash());
  }
  assert.equal(hashes[0], hashes[1]);
  assert.equal(hashes[1], hashes[2]);
});

test('Migrated Case 2: pauseResumeEquivalence (50 + 50 vs 100 continuous steps)', async () => {
  const res = [24, 24, 24];
  const cfg = { tau: 0.6, inletSpeed: 0.08, inletDir: '+x', solverMode: 'laminar' };

  const continuous = new S.LBMSolver();
  continuous.init([6, 6, 6], res, cfg, null);
  continuous.step(100);
  const hashContinuous = await continuous.getBufferHash();

  const partA = new S.LBMSolver();
  partA.init([6, 6, 6], res, cfg, null);
  partA.step(50);
  const snap = partA.getStateSnapshot();

  const partB = new S.LBMSolver();
  partB.loadStateSnapshot(snap);
  partB.step(50);
  const hashResumed = await partB.getBufferHash();

  assert.equal(hashResumed, hashContinuous);
});

test('Migrated Case 2B: solverModes LES determinism and unsupported mode rejection', async () => {
  const res = [24, 24, 24];
  const lesA = new S.LBMSolver();
  lesA.init([6, 6, 6], res, { tau: 0.56, inletSpeed: 0.08, inletDir: '+x', solverMode: 'les' }, null);
  assert.equal(lesA.step(20).status, 'ok');
  assert.equal(lesA.getDiagnostics().mode, 'les');

  const lesB = new S.LBMSolver();
  lesB.init([6, 6, 6], res, { tau: 0.56, inletSpeed: 0.08, inletDir: '+x', solverMode: 'les' }, null);
  assert.equal(lesB.step(20).status, 'ok');

  assert.equal(await lesA.getBufferHash(), await lesB.getBufferHash());

  const bad = new S.LBMSolver();
  bad.init([6, 6, 6], res, { tau: 0.6, inletSpeed: 0.08, inletDir: '+x', solverMode: 'k_epsilon' }, null);
  assert.equal(bad.step(1).status, 'error');
});

test('Migrated Case 3/4: massDrift < 0.05 on open boundaries and residual tracking', async () => {
  const { positions, indices } = makeSphereArrays(0.6);
  const mesh = new G.TriMesh(positions, indices);
  const res = [24, 24, 24];
  const voxelizer = new G.Voxelizer(mesh, res, { min: [-3, -3, -3], max: [3, 3, 3] });
  const mask = await voxelizer.voxelize({ sync: true });

  const solver = new S.LBMSolver();
  solver.init([6, 6, 6], res, { tau: 0.6, inletSpeed: 0.08, inletDir: '+x', solverMode: 'laminar' }, mask);

  let maxDrift = 0;
  for (let i = 0; i < 100; i++) {
    const stepOut = solver.step(1);
    assert.equal(stepOut.status, 'ok');
    const diag = solver.getDiagnostics();
    maxDrift = Math.max(maxDrift, diag.massDrift);
    assert.ok(Number.isFinite(diag.maxResidual));
  }
  assert.ok(maxDrift < 0.05, `Open-boundary massDrift ${maxDrift} must remain < 0.05`);
});

test('Migrated Case 5: symmetryError across +x/-x/+z/-z and directional drag sign consistency', async () => {
  const res = [20, 20, 20];
  const [nx, ny, nz] = res;

  for (const dir of ['+x', '-x', '+z', '-z']) {
    const solver = new S.LBMSolver();
    solver.init([5, 5, 5], res, { tau: 0.65, inletSpeed: 0.06, inletDir: dir, solverMode: 'laminar' }, null);
    solver.step(40);
    const buf = solver.getFieldBuffers();

    // Check Y-plane symmetry (y vs ny-1-y) and transverse plane symmetry
    let maxSymErr = 0;
    for (let z = 0; z < nz; z++) {
      for (let y = 0; y < ny / 2; y++) {
        const yMir = ny - 1 - y;
        for (let x = 0; x < nx; x++) {
          const i1 = x + nx * (y + ny * z);
          const i2 = x + nx * (yMir + ny * z);
          maxSymErr = Math.max(maxSymErr, Math.abs(buf.mass[i1] - buf.mass[i2]));
          const zMir = nz - 1 - z;
          if (dir === '+x' || dir === '-x') {
            const iz2 = x + nx * (y + ny * zMir);
            maxSymErr = Math.max(maxSymErr, Math.abs(buf.mass[i1] - buf.mass[iz2]));
          } else {
            const xMir = nx - 1 - x;
            const ix2 = xMir + nx * (y + ny * z);
            maxSymErr = Math.max(maxSymErr, Math.abs(buf.mass[i1] - buf.mass[ix2]));
          }
        }
      }
    }
    assert.ok(maxSymErr < 1e-5, `Symmetry error for ${dir} was ${maxSymErr}`);
  }

  // Verify sphere produces positive rawDrag opposing flow in all 4 directions
  const { positions, indices } = makeSphereArrays(0.5);
  const mesh = new G.TriMesh(positions, indices);
  const voxelizer = new G.Voxelizer(mesh, res, { min: [-2.5, -2.5, -2.5], max: [2.5, 2.5, 2.5] });
  const mask = await voxelizer.voxelize({ sync: true });
  const meta = C.CoefficientCalculator.computeGeometryMetadata(mask, res, [5, 5, 5], '+x', 'sphere');

  for (const dir of ['+x', '-x', '+z', '-z']) {
    const solver = new S.LBMSolver();
    solver.init([5, 5, 5], res, {
      tau: 0.65,
      inletSpeed: 0.08,
      inletDir: dir,
      refArea: meta.area,
      charLengthPhys: meta.charLengthPhys,
      charLengthLat: meta.charLengthLat
    }, mask);
    solver.step(80);
    const diag = solver.getDiagnostics();
    assert.ok(diag.coefficients.rawDrag > 0, `Expected positive mapped drag for ${dir}, got ${diag.coefficients.rawDrag}`);
    assert.ok(
      Math.abs(diag.coefficients.rawLift) < 0.01 * diag.coefficients.rawDrag,
      `Expected near-zero sphere lift (<1% of drag) for ${dir}, got ${diag.coefficients.rawLift}`
    );
  }
});

test('Migrated Case 6: divergenceHalt without silent clamping', () => {
  const res = [12, 12, 12];
  const solver = new S.LBMSolver();
  solver.init([3, 3, 3], res, { tau: 0.6, inletSpeed: 0.08, inletDir: '+x' }, null);

  // Inject an over-Mach perturbation (u > 0.25 lu/ts) at interior cell (6,6,6)
  const cell = 6 + 12 * (6 + 12 * 6);
  solver.setEquilibrium(cell, 1.0, [0.35, 0, 0]);
  const resStep = solver.step(1);
  assert.equal(resStep.status, 'diverged');
  assert.equal(solver.getDiagnostics().isDiverged, true);

  // Inject NaN density
  const solver2 = new S.LBMSolver();
  solver2.init([3, 3, 3], res, { tau: 0.6, inletSpeed: 0.08, inletDir: '+x' }, null);
  solver2.f[cell * S.Q] = NaN;
  const resStep2 = solver2.step(1);
  assert.equal(resStep2.status, 'diverged');
  assert.equal(solver2.getDiagnostics().isDiverged, true);
});

test('WindSimCoefficients: computeIsotropicGrid() yields cubic voxels and respects tier cell cap', () => {
  const grid64 = C.CoefficientCalculator.computeIsotropicGrid([8, 6, 4], 64);
  const [nx, ny, nz] = grid64;
  assert.ok(nx * ny * nz <= 64 * 64 * 64);
  const dx = 8 / nx;
  const dy = 6 / ny;
  const dz = 4 / nz;
  assert.ok(Math.abs(dx - dy) < 0.02 && Math.abs(dy - dz) < 0.02, `Expected isotropic voxels, got dx=${dx}, dy=${dy}, dz=${dz}`);

  const grid32 = C.CoefficientCalculator.computeIsotropicGrid([12, 6, 6], 32);
  assert.ok(grid32[0] * grid32[1] * grid32[2] <= 32 * 32 * 32);
  assert.ok(grid32[0] > grid32[1]);
});

test('NACA 0012 positive Cl at positive 10 deg AoA', async () => {
  const { positions, indices } = makeNaca0012Arrays(10, 2.0, 1.0, 32);
  const mesh = new G.TriMesh(positions, indices);
  const report = mesh.validate();
  assert.equal(report.success, true, `NACA 0012 validation failed: ${report.errors.join(', ')}`);

  const domain = [6, 4, 2.5];
  const res = C.CoefficientCalculator.computeIsotropicGrid(domain, 32);
  const gridAABB = { min: [-3, -2, -1.25], max: [3, 2, 1.25] };
  const voxelizer = new G.Voxelizer(mesh, res, gridAABB);
  const mask = await voxelizer.voxelize({ sync: true });
  const meta = C.CoefficientCalculator.computeGeometryMetadata(mask, res, domain, '+x', 'airfoil');
  assert.equal(meta.areaMethod, 'Planform (c × b)');
  assert.ok(meta.area > 0.5);

  const solver = new S.LBMSolver();
  solver.init(domain, res, {
    tau: 0.62,
    inletSpeed: 0.08,
    inletDir: '+x',
    refArea: meta.area,
    charLengthPhys: meta.charLengthPhys,
    charLengthLat: meta.charLengthLat,
    uPhysical: 12.0,
    meshType: 'airfoil'
  }, mask);
  const out = solver.step(140);
  assert.equal(out.status, 'ok');
  const diag = solver.getDiagnostics();
  assert.ok(diag.coefficients.cl > 0, `Expected positive Cl for 10° NACA 0012, got Cl=${diag.coefficients.cl}`);
  assert.ok(diag.coefficients.cd > 0, `Expected positive Cd for NACA 0012, got Cd=${diag.coefficients.cd}`);
});

test('Ahmed Body (car) geometry validity and stable LBM run', async () => {
  const { positions, indices } = makeAhmedBodyArrays();
  const mesh = new G.TriMesh(positions, indices);
  const report = mesh.validate();
  assert.equal(report.success, true, `Ahmed Body validation failed: ${report.errors.join(', ')}`);
  assert.equal(report.openEdges, 0, 'Ahmed Body must be watertight');

  const domain = [6, 3, 3];
  const res = C.CoefficientCalculator.computeIsotropicGrid(domain, 32);
  const voxelizer = new G.Voxelizer(mesh, res, { min: [-3, -1.5, -1.5], max: [3, 1.5, 1.5] });
  const mask = await voxelizer.voxelize({ sync: true });
  const meta = C.CoefficientCalculator.computeGeometryMetadata(mask, res, domain, '+x', 'car');
  assert.ok(meta.area > 0.1, `Expected positive Ahmed Body area, got ${meta.area}`);

  const solver = new S.LBMSolver();
  solver.init(domain, res, {
    tau: 0.6,
    inletSpeed: 0.08,
    inletDir: '+x',
    solverMode: 'les',
    refArea: meta.area,
    charLengthPhys: meta.charLengthPhys,
    charLengthLat: meta.charLengthLat
  }, mask);
  const out = solver.step(40);
  assert.equal(out.status, 'ok');
  const diag = solver.getDiagnostics();
  assert.equal(diag.isDiverged, false);
  assert.ok(Number.isFinite(diag.coefficients.cd) && diag.coefficients.cd > 0);
});

test('Quadratic LES non-zero eddy viscosity (tau >= 0.51) around obstacle', async () => {
  const { positions, indices } = makeSphereArrays(0.6);
  const mesh = new G.TriMesh(positions, indices);
  const res = [24, 24, 24];
  const voxelizer = new G.Voxelizer(mesh, res, { min: [-3, -3, -3], max: [3, 3, 3] });
  const mask = await voxelizer.voxelize({ sync: true });

  const solver = new S.LBMSolver();
  solver.init([6, 6, 6], res, { tau: 0.51, inletSpeed: 0.09, inletDir: '+x', solverMode: 'les' }, mask);
  solver.step(80);

  const ev = solver.getDiagnostics().effectiveViscosity;
  assert.equal(ev.mode, 'les');
  assert.ok(ev.tauMin >= 0.51, `LES tauMin ${ev.tauMin} must be >= 0.51`);
  assert.ok(ev.tauMax > 0.51, `LES eddy viscosity should raise tauMax > 0.51 under shear, got ${ev.tauMax}`);
  assert.ok(ev.nuMean > solver.baseLatticeViscosity(), 'Mean effective viscosity must exceed base molecular viscosity');
});

test('RegimeManager.evaluate() allows finite Cd/Cl/Cs at Re_actual while gating physicalForcesAvailable on MATCH', () => {
  const baseCoeffs = {
    cd: 0.48,
    cl: 0.01,
    cs: 0.0,
    calibration: {
      status: 'LOW-RE LATTICE',
      Re_target: 8.0e5,
      Re_actual: 45.0,
      forceScale: 1.5,
      charLengthPhys: 1.2,
      charLengthLat: 12.8,
      uLattice: 0.08,
      inletDir: '+x'
    }
  };

  // Settling gate before convective pass
  const settling = R.RegimeManager.evaluate({
    solverMode: 'laminar',
    diagnostics: { iteration: 20, massDrift: 0.001, maxVelocity: 0.09, forceX: 0.5, forceY: 0, forceZ: 0, isDiverged: false },
    coefficients: baseCoeffs,
    solverConfig: { grid: [32, 32, 32], inletDir: '+x', inletSpeed: 0.08 }
  });
  assert.equal(settling.coefficientAvailability.available, false);
  assert.equal(settling.coefficientAvailability.status, 'settling');

  // Settled LOW-RE LATTICE: dimensionless Cd/Cl/Cs allowed, physicalForcesAvailable = false
  const lowRe = R.RegimeManager.evaluate({
    solverMode: 'laminar',
    diagnostics: { iteration: 700, massDrift: 0.001, maxVelocity: 0.09, forceX: 0.5, forceY: 0, forceZ: 0, isDiverged: false },
    coefficients: baseCoeffs,
    solverConfig: { grid: [32, 32, 32], inletDir: '+x', inletSpeed: 0.08 }
  });
  assert.equal(lowRe.coefficientAvailability.available, true);
  assert.equal(lowRe.coefficientAvailability.status, 'lattice');
  assert.equal(lowRe.physicalForcesAvailable, false);

  // MATCH: both dimensionless and physicalForcesAvailable = true
  const matched = R.RegimeManager.evaluate({
    solverMode: 'laminar',
    diagnostics: { iteration: 700, massDrift: 0.001, maxVelocity: 0.09, forceX: 0.5, forceY: 0, forceZ: 0, isDiverged: false },
    coefficients: {
      ...baseCoeffs,
      calibration: { ...baseCoeffs.calibration, status: 'MATCH', Re_target: 45.0 }
    },
    solverConfig: { grid: [32, 32, 32], inletDir: '+x', inletSpeed: 0.08 }
  });
  assert.equal(matched.coefficientAvailability.available, true);
  assert.equal(matched.coefficientAvailability.status, 'available');
  assert.equal(matched.physicalForcesAvailable, true);
});
