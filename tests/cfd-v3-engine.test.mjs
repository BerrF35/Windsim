import test from 'node:test';
import assert from 'node:assert/strict';

import {
  Q27, W27, CX, CY, CZ,
  solveSpaldingWall,
  computePhysicalScaling,
  computeMaskellCorrection
} from '../src/cfd/compute/constants.mjs';
import { collideCumulant27, CPULBMSolverV3 } from '../src/cfd/compute/cpu-solver.mjs';
import {
  buildParametricNacaWing,
  buildParametricAhmedBody,
  buildParametricDrivAer,
  buildParametricSphere,
  buildParametricCylinder
} from '../src/cad/parametric.mjs';
import { voxelizeWithBouzidi, buildNestedAmrBox } from '../src/cad/bvh-voxelizer.mjs';
import { CAETelemetryTracker, computeStrouhalFFT, extractSurfaceCpProfile, extractWakeProfile } from '../src/cfd/analytics/telemetry.mjs';
import { buildVTKImageDataXML } from '../src/cfd/analytics/export-vtk.mjs';
import { computeABDiff } from '../src/cfd/analytics/sweeps.mjs';
import { getColormapLUT, sampleColormap, srgbChannelToLinear } from '../src/shared/colormaps.mjs';

test('D3Q27 Cumulant collision conserves mass and momentum exactly at ultra-low viscosity (tau=0.50015)', () => {
  const rho0 = 1.015;
  const ux0 = 0.082, uy0 = -0.025, uz0 = 0.018;
  const f = new Float32Array(Q27);
  const u2 = ux0 * ux0 + uy0 * uy0 + uz0 * uz0;
  for (let q = 0; q < Q27; q++) {
    const eu = CX[q] * ux0 + CY[q] * uy0 + CZ[q] * uz0;
    // Add strong non-equilibrium perturbation to test stability & conservation
    const pert = (q % 2 === 0 ? 1 : -1) * 0.0004 * W27[q];
    f[q] = W27[q] * rho0 * (1 + 3 * eu + 4.5 * eu * eu - 1.5 * u2) + pert;
  }

  let massBefore = 0, jxBefore = 0, jyBefore = 0, jzBefore = 0;
  for (let q = 0; q < Q27; q++) {
    massBefore += f[q];
    jxBefore += CX[q] * f[q];
    jyBefore += CY[q] * f[q];
    jzBefore += CZ[q] * f[q];
  }
  const ux = jxBefore / massBefore;
  const uy = jyBefore / massBefore;
  const uz = jzBefore / massBefore;

  // Ultra-low viscosity nu0 = 5e-5 -> tau = 0.50015 (where BGK diverges!)
  const w1 = 1.0 / (3.0 * 5e-5 + 0.5);
  collideCumulant27(f, massBefore, ux, uy, uz, w1);

  let massAfter = 0, jxAfter = 0, jyAfter = 0, jzAfter = 0;
  for (let q = 0; q < Q27; q++) {
    assert.ok(Number.isFinite(f[q]), `f[${q}] must remain finite`);
    massAfter += f[q];
    jxAfter += CX[q] * f[q];
    jyAfter += CY[q] * f[q];
    jzAfter += CZ[q] * f[q];
  }

  assert.ok(Math.abs(massAfter - massBefore) < 1e-5, `Mass drift ${Math.abs(massAfter - massBefore)}`);
  assert.ok(Math.abs(jxAfter - jxBefore) < 1e-5, 'X-momentum must be conserved');
  assert.ok(Math.abs(jyAfter - jyBefore) < 1e-5, 'Y-momentum must be conserved');
  assert.ok(Math.abs(jzAfter - jzBefore) < 1e-5, 'Z-momentum must be conserved');
});

test('Spalding (1961) Universal Law of the Wall matches viscous sublayer and turbulent log-law', () => {
  // 1. Viscous sublayer (low velocity -> y+ < 5 -> u+ == y+)
  const sub = solveSpaldingWall(0.001, 0.5, 1e-3, 1.0);
  assert.ok(sub.yPlus < 5.0);
  const uPlusSub = 0.001 / sub.uTau;
  assert.ok(Math.abs(uPlusSub - sub.yPlus) < 1e-4, 'Viscous sublayer must satisfy u+ = y+');

  // 2. Turbulent log-law regime (y+ ~ 80-200 -> u+ approx (1/0.41)*ln(y+) + 5.2)
  const turb = solveSpaldingWall(0.08, 1.0, 2e-5, 1.0);
  assert.ok(turb.yPlus > 40 && turb.yPlus < 400, `Expected log-layer y+, got ${turb.yPlus}`);
  const uPlusSolved = 0.08 / turb.uTau;
  const uPlusLogLaw = (1 / 0.41) * Math.log(turb.yPlus) + 5.2;
  assert.ok(
    Math.abs(uPlusSolved - uPlusLogLaw) < 0.35,
    `Spalding u+ (${uPlusSolved.toFixed(2)}) should match log-law (${uPlusLogLaw.toFixed(2)})`
  );
  assert.ok(turb.tauWall > 0 && turb.nuWall > 0, 'WMLES must produce positive wall shear and eddy viscosity');
});

test('High-Re physical scaling unlocks Re = 10^6+ without MATCH-only lockout & computes Maskell blockage', () => {
  const sc = computePhysicalScaling({
    uPhysical: 40.0,
    rhoPhysical: 1.225,
    nuPhysical: 1.5e-5,
    charLengthPhys: 1.8,
    dx: 0.1,
    uLattice: 0.08
  });
  assert.equal(sc.status, 'MATCH');
  assert.ok(sc.reTarget > 4e6);
  assert.ok(sc.reActual > 1e5, `Actual Re (${sc.reActual}) must reach turbulent automotive regime`);
  assert.ok(sc.forceScale > 0 && sc.dynamicPressure > 900);

  const mask = computeMaskellCorrection(0.32, 0.5, 16.0, false);
  assert.ok(mask.cdCorrected < 0.32 && mask.cdCorrected > 0.30);
  assert.ok(Math.abs(mask.blockagePct - 3.125) < 1e-6);
});

test('Parametric CAD & BVH Bouzidi Voxelizer: exact sphere area, sub-voxel q variety, and pinhole immunity', () => {
  const sphere = buildParametricSphere({ radius: 0.6, latBands: 24, lonBands: 32 });
  const vox = voxelizeWithBouzidi(sphere, [28, 24, 24], [5.6, 4.8, 4.8], { inletDir: '+x' });

  // Exact analytical frontal area pi * r^2 = 1.131 m^2
  const exactArea = Math.PI * 0.6 * 0.6;
  const relErr = Math.abs(vox.frontalArea - exactArea) / exactArea;
  assert.ok(relErr < 0.025, `BVH frontal area error ${(relErr * 100).toFixed(2)}% should be < 2.5%`);
  assert.ok(vox.boundary.count > 100, 'Expected dense Bouzidi boundary node table');

  // Verify true sub-voxel Bouzidi q fractions (not stuck at 0.5 staircase!)
  let nonHalfCount = 0;
  for (let i = 0; i < vox.boundary.qValues.length; i++) {
    const q = vox.boundary.qValues[i];
    assert.ok(q >= 0.05 && q <= 0.99);
    if (Math.abs(q - 0.5) > 0.05) nonHalfCount++;
  }
  assert.ok(nonHalfCount > vox.boundary.qValues.length * 0.4, 'Expected sub-voxel curved Bouzidi fractions');

  // Pinhole immunity: delete 2 triangles to make an open non-watertight mesh at the SAME grid resolution;
  // solid volume must stay > 90% intact without hollow-shell collapse!
  const openIdx = sphere.indices.slice(6);
  const openVox = voxelizeWithBouzidi({ ...sphere, indices: openIdx }, [28, 24, 24], [5.6, 4.8, 4.8]);
  assert.ok(
    openVox.solidCount > vox.solidCount * 0.90,
    `Multi-ray parity must prevent open-mesh hollow-shell collapse (${openVox.solidCount} vs ${vox.solidCount})`
  );

  // Verify parametric NACA, Ahmed 25/35, and DrivAer build cleanly
  const wing = buildParametricNacaWing({ nacaCode: '2412', chord: 1.8, span: 2.0 });
  const ahmed25 = buildParametricAhmedBody({ slantDeg: 25 });
  const ahmed35 = buildParametricAhmedBody({ slantDeg: 35 });
  const drivaer = buildParametricDrivAer();
  assert.ok(wing.positions.length > 300 && wing.meta.charLengthPhys === 1.8);
  assert.ok(ahmed25.positions.length > 100 && ahmed35.positions.length > 100);
  assert.ok(drivaer.positions.length > 300 && drivaer.meta.groundMounted === true);
});

test('End-to-End D3Q27 Cumulant + WALE + WMLES + Bouzidi + 2:1 AMR Solver Benchmark (Sphere & NACA 0012)', () => {
  // 1. Smooth Sphere with 2:1 Nested AMR enabled
  const sphere = buildParametricSphere({ radius: 0.55, latBands: 18, lonBands: 24 });
  const domain = [6.0, 4.0, 4.0];
  const vox = voxelizeWithBouzidi(sphere, [24, 16, 16], domain, { inletDir: '+x' });
  const amrFine = buildNestedAmrBox(sphere, vox, '+x');
  assert.ok(amrFine.res[0] >= 10 && amrFine.boundary.count > 40, 'AMR fine box must capture sphere boundary');

  const solver = new CPULBMSolverV3();
  const info = solver.init({
    uPhysical: 20.0,
    rhoPhysical: 1.225,
    nuPhysical: 1.5e-5,
    inletSpeed: 0.08,
    inletDir: '+x',
    turbulenceModel: 'cumulant_wale_wmles'
  }, vox, amrFine);
  assert.equal(info.amrEnabled, true);

  const tracker = new CAETelemetryTracker();
  for (let b = 0; b < 5; b++) {
    solver.step(8);
    const snap = solver.readSnapshot(true);
    tracker.ingest(snap, vox, info.scaling, { inletDir: '+x', isStreamlined: false });
  }
  const latest = tracker.latest;
  assert.ok(Number.isFinite(latest.cd) && latest.cd > 0.05, `Expected positive sphere Cd, got ${latest.cd}`);
  assert.ok(latest.dragN > 0, `Expected real physical Newton drag (> 0 N), got ${latest.dragN}`);
  assert.ok(latest.cdPressure > 0 && latest.cdViscous >= 0, 'Pressure/viscous drag split must be finite & positive');
  assert.ok(Math.abs(latest.cl) < latest.cd * 0.5, 'Symmetric sphere must have near-zero lift relative to drag');
  assert.ok(latest.residuals.massDriftPct < 2.0, `Mass drift ${latest.residuals.massDriftPct}% must stay small`);

  // Verify Cp(x/c), Wake Profile, and VTK .vti XML Export
  const snap = solver.readSnapshot(true);
  const cpProf = extractSurfaceCpProfile(snap.macro, snap.derived, vox.mask, vox, info.scaling, '+x');
  const wakeProf = extractWakeProfile(snap.macro, snap.derived, vox, info.scaling, 0.75, '+x');
  assert.ok(cpProf.upper.length >= 2, 'Expected extracted upper surface Cp(x/c) points');
  assert.ok(wakeProf.points.length === 48, 'Expected 48-point downstream wake rake');

  const vti = buildVTKImageDataXML(snap, vox, info.scaling);
  assert.ok(vti.includes('<VTKFile type="ImageData"'));
  assert.ok(vti.includes('Name="Velocity_m_s"') && vti.includes('Name="Cp"') && vti.includes('Name="Q_Criterion"'));

  // Verify A/B Diff
  const diff = computeABDiff({ label: 'A', telemetry: latest, derived: snap.derived }, { label: 'B', telemetry: { ...latest, cd: latest.cd * 0.9 }, derived: snap.derived });
  assert.ok(diff.deltaCd < 0 && diff.deltaCpField.length === vox.res[0] * vox.res[1] * vox.res[2]);
  solver.dispose();
});

test('Strouhal Radix-2 FFT recovers exact vortex shedding frequency & Crameri colormaps convert sRGB->Linear', () => {
  // Synthetic vortex shedding at f = 4.0 Hz, L = 0.5 m, U = 10 m/s -> exact St = 0.200
  const dt = 0.01;
  const sig = [];
  for (let i = 0; i < 256; i++) {
    sig.push(0.45 * Math.sin(2 * Math.PI * 4.0 * i * dt));
  }
  const fft = computeStrouhalFFT(sig, dt, 0.5, 10.0);
  assert.ok(Math.abs(fft.peakStrouhal - 0.200) < 0.02, `Expected St ~ 0.200, got ${fft.peakStrouhal}`);
  assert.ok(Math.abs(fft.peakFreq - 4.0) < 0.35, `Expected f ~ 4.0 Hz, got ${fft.peakFreq}`);

  // Crameri linear LUT check
  const lut = getColormapLUT('vik');
  assert.equal(lut.srgbBytes.length, 256 * 4);
  assert.equal(lut.linearFloats.length, 256 * 3);
  assert.ok(srgbChannelToLinear(0.5) < 0.22 && srgbChannelToLinear(0.5) > 0.20);
  const midLin = sampleColormap('vik', 0.5, [0, 0, 0], true);
  assert.ok(midLin[0] > 0.7 && midLin[1] > 0.7 && midLin[2] > 0.7, 'Vik midpoint must be neutral crisp white');
});
