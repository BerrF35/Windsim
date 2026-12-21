'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const D = require('../src/sandbox/data.js');
const P = require('../src/sandbox/physics.js');

function createHarnessApp(presetOrConfig) {
  const cfg = presetOrConfig && presetOrConfig.wind
    ? P.makeConfigFromPreset(presetOrConfig)
    : P.makeConfigFromPreset(presetOrConfig || 'baseline');

  const app = {
    cfg,
    state: {
      paused: false,
      time: 0,
      telemetry: [],
      lastTelemetry: -1,
      impacts: [],
      forceHistory: [],
      currentTrail: [],
      comparisonTrail: [],
      validation: null,
      body: null,
      energy: { aeroWork: 0, contactLoss: 0 }
    },
    applyScenario(preset) {
      app.cfg = P.makeConfigFromPreset(preset);
      app.state.paused = false;
      P.resetSimulationState(app);
    }
  };
  P.resetSimulationState(app);
  return app;
}

test('WindSimData: hollow-sphere inertias (2/3 m r^2) on hollow sports balls', () => {
  const hollowKeys = ['soccer', 'tennis', 'basketball', 'pingpong', 'volleyball'];
  for (const key of hollowKeys) {
    const def = D.OBJ_DEFS[key];
    assert.ok(def, `Missing OBJ_DEFS.${key}`);
    const expected = (2 / 3) * def.mass * def.r * def.r;
    for (let i = 0; i < 3; i++) {
      assert.ok(
        Math.abs(def.inertia[i] - expected) <= 1e-12,
        `${key} inertia[${i}] expected ${expected}, got ${def.inertia[i]}`
      );
    }
  }
});

test('WindSimData: tennis fuzzy drag curve, pingpong bounce <= 1.0, crate area, helmet dims', () => {
  // Rough tennis drag branch does not drop to smooth-sphere 0.10 crisis minimum
  for (const re of [2e4, 8e4, 2e5, 4e5]) {
    const cd = P.sphereCd('tennis', re);
    assert.ok(cd > 0.45 && cd < 0.70, `tennis Cd at Re=${re} was ${cd}`);
  }
  const smoothSupercritical = P.sphereCd('sphere', 4e5);
  assert.ok(smoothSupercritical < 0.25, `smooth sphere drag crisis expected < 0.25, got ${smoothSupercritical}`);

  assert.ok(D.OBJ_DEFS.pingpong.ground.bounce <= 1.0, 'pingpong bounce must be <= 1.0');
  assert.ok(D.OBJ_DEFS.pingpong.ground.bounce > 0.5);

  const crate = D.OBJ_DEFS.crate;
  assert.ok(Math.abs(crate.area - crate.dims[0] * crate.dims[2]) < 1e-9);

  const helmet = D.OBJ_DEFS.helmet;
  assert.equal(helmet.shape, 'gltf');
  assert.equal(helmet.modelFile, 'DamagedHelmet.glb');
  assert.deepEqual(helmet.dims, [0.30, 0.32, 0.34]);
});

test('WindSimData: SOLVER_PROFILES metadata completeness', () => {
  for (const key of ['sandbox', 'kinematic']) {
    const profile = D.SOLVER_PROFILES[key];
    assert.ok(profile, `Missing SOLVER_PROFILES.${key}`);
    assert.equal(typeof profile.label, 'string');
    assert.ok(profile.label.length > 0);
    assert.equal(typeof profile.classification, 'string');
    assert.ok(profile.classification.length > 0);
    assert.equal(typeof profile.fieldModel, 'string');
    assert.ok(profile.fieldModel.length > 0);
    assert.equal(typeof profile.couplingModel, 'string');
    assert.ok(profile.couplingModel.length > 0);
    assert.equal(typeof profile.integrator, 'string');
    assert.ok(profile.integrator.length > 0);
    assert.ok(Array.isArray(profile.capabilities) && profile.capabilities.length > 0);
  }
});

test('WindSimPhysics: ISA/Sutherland computeMu(altitude) and Mach metric', () => {
  const mu0 = P.computeMu(0);
  const mu5000 = P.computeMu(5000);
  const mu11000 = P.computeMu(11000);
  const mu15000 = P.computeMu(15000);

  assert.ok(Math.abs(mu0 - D.MU_AIR) < 1e-6, `Sea level mu=${mu0}`);
  assert.ok(mu5000 < mu0 && mu11000 < mu5000, 'Viscosity must decrease with tropospheric temperature drop');
  assert.ok(Math.abs(mu11000 - mu15000) < 1e-12, 'Isothermal stratosphere above 11 km keeps constant viscosity');

  const app = createHarnessApp({
    obj: 'golf',
    surf: 'concrete',
    wind: { speed: 34, azim: 90, elev: 0, turb: 0, gust: 0, mode: 'uniform', modeStrength: 0 },
    launch: { h0: 5, vx: 0, vy: 0, vz: 0, omx: 0, omy: 0, omz: 0 },
    altitude: 0
  });
  P.step(app, 1 / 60);
  const mach = app.state.body.metrics.mach;
  assert.ok(Number.isFinite(mach) && mach > 0.08 && mach < 0.12, `Expected Mach ~0.10 at 34 m/s, got ${mach}`);
});

test('WindSimPhysics: zero Cm floor at alpha -> 0 and no cpOffset double-counting', () => {
  const models = ['disc', 'shuttlecock', 'umbrella', 'flat', 'ellipsoid', 'box'];
  for (const key of Object.keys(D.OBJ_DEFS)) {
    const def = D.OBJ_DEFS[key];
    if (!models.includes(def.aero.model)) continue;
    const cZero = P.aerodynamicCoefficients(def, 0, 1, 0, 1e5, true, 1);
    assert.ok(Math.abs(cZero.Cm) < 1e-9, `${key} (${def.aero.model}) Cm at alpha=0 should be 0, got ${cZero.Cm}`);
    const cTiny = P.aerodynamicCoefficients(def, 1e-6, 1, 0, 1e5, true, Math.cos(1e-6));
    assert.ok(Math.abs(cTiny.Cm) < 1e-4, `${key} Cm near alpha=0 should approach 0 smoothly, got ${cTiny.Cm}`);
  }

  // Verify no double-counting between Cm pitching moment and cpOffset x F_aero on shuttlecock
  const app = createHarnessApp({
    obj: 'shuttlecock',
    surf: 'hardwood',
    wind: { speed: 0, azim: 90, elev: 0, turb: 0, gust: 0, mode: 'uniform', modeStrength: 0 },
    launch: { h0: 5, vx: 10, vy: 10, vz: 0, omx: 0, omy: 0, omz: 0 },
    altitude: 0
  });
  P.step(app, P.FIXED_DT || 1 / 600);
  const b = app.state.body;
  const def = D.OBJ_DEFS.shuttlecock;
  const qdyn = 0.5 * b.metrics.rho * (b.vel.lengthSq());
  const expectedCmMag = qdyn * b.metrics.areaEff * def.aero.chord * Math.abs(b.metrics.Cm);
  assert.ok(b.torques.aero.length() <= expectedCmMag * 1.05 + 1e-7, 'Torque must not double-count Cm + cpOffset');
});

test('WindSimPhysics: disc supportExtentAlong() and leaf/feather/disc projectedArea()', () => {
  const frisbee = D.OBJ_DEFS.frisbee;
  const r = frisbee.dims[0] * 0.5;
  const hy = frisbee.dims[1] * 0.5;

  // Tilt 45 deg around Z
  const app = createHarnessApp('spinlab');
  const q = app.state.body.q.clone().setFromAxisAngle({ x: 0, y: 0, z: 1 }, Math.PI / 4);
  const ext = P.supportExtentAlong(frisbee, q, { x: 0, y: 1, z: 0, normalize() { return this; }, copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }, applyQuaternion(qq) { const x = this.x, y = this.y, z = this.z; const qx = qq.x, qy = qq.y, qz = qq.z, qw = qq.w; const ix = qw * x + qy * z - qz * y; const iy = qw * y + qz * x - qx * z; const iz = qw * z + qx * y - qy * x; const iw = -qx * x - qy * y - qz * z; this.x = ix * qw + iw * -qx + iy * -qz - iz * -qy; this.y = iy * qw + iw * -qy + iz * -qx - ix * -qz; this.z = iz * qw + iw * -qz + ix * -qy - iy * -qx; return this; } });
  const expectedDiscExt = (hy + r) * Math.SQRT1_2;
  assert.ok(Math.abs(ext - expectedDiscExt) < 1e-6, `disc support extent at 45 deg expected ${expectedDiscExt}, got ${ext}`);

  // Leaf & feather face-on projectedArea uses def.area (not dims[0]*dims[1])
  for (const key of ['leaf', 'feather']) {
    const def = D.OBJ_DEFS[key];
    const body = P.createBody(def, app.cfg);
    // restEuler is [-PI/2, 0, 0], so local +Z points along world +Y. Flow along +Y hits face-on.
    const areaFace = P.projectedArea(def, body, { x: 0, y: 1, z: 0 });
    assert.ok(Math.abs(areaFace - def.area) < 1e-7, `${key} face area expected ${def.area}, got ${areaFace}`);
  }

  // Disc projectedArea at 60 deg from face normal uses sqrt(1 - fy^2)
  const bodyDisc = P.createBody(frisbee, app.cfg);
  const cos60 = 0.5;
  const sin60 = Math.sqrt(1 - cos60 * cos60);
  const flow60 = { x: sin60, y: cos60, z: 0 };
  const areaDisc60 = P.projectedArea(frisbee, bodyDisc, flow60);
  const face = Math.PI * (frisbee.dims[0] * 0.5) * (frisbee.dims[2] * 0.5);
  const edge = Math.max(0.0015, frisbee.dims[0] * frisbee.dims[1]);
  assert.ok(Math.abs(areaDisc60 - (face * cos60 + edge * sin60)) < 1e-7);
});

test('WindSimPhysics: createBody() initializes omegaWorld and omegaBody at t=0', () => {
  const cfg = P.makeConfigFromPreset('spinlab'); // leaf has restEuler, frisbee has identity; test both
  const frisbeeBody = P.createBody(D.OBJ_DEFS.frisbee, cfg);
  assert.ok(Math.abs(frisbeeBody.omegaWorld.x - cfg.launch.omx * D.TAU) < 1e-9);
  assert.ok(Math.abs(frisbeeBody.omegaWorld.y - cfg.launch.omy * D.TAU) < 1e-9);
  assert.ok(Math.abs(frisbeeBody.omegaWorld.z - cfg.launch.omz * D.TAU) < 1e-9);

  const leafCfg = P.makeConfigFromPreset('vortexlab');
  leafCfg.launch.omx = 1;
  leafCfg.launch.omy = 2;
  leafCfg.launch.omz = 3;
  const leafBody = P.createBody(D.OBJ_DEFS.leaf, leafCfg);
  assert.ok(Math.abs(leafBody.omegaWorld.x - 1 * D.TAU) < 1e-9);
  assert.ok(Math.abs(leafBody.omegaWorld.y - 2 * D.TAU) < 1e-9);
  assert.ok(Math.abs(leafBody.omegaWorld.z - 3 * D.TAU) < 1e-9);
  // Rotate omegaBody back to world and verify match
  const backToWorld = leafBody.omegaBody.clone().applyQuaternion(leafBody.q);
  assert.ok(Math.abs(backToWorld.x - leafBody.omegaWorld.x) < 1e-6);
  assert.ok(Math.abs(backToWorld.y - leafBody.omegaWorld.y) < 1e-6);
  assert.ok(Math.abs(backToWorld.z - leafBody.omegaWorld.z) < 1e-6);
});

test('WindSimPhysics: sampleWindAt Rankine vortex core, modeStrength=0 identity, and wake deficit <= 0.85', () => {
  const app = createHarnessApp({
    obj: 'soccer',
    surf: 'grass',
    wind: { speed: 20, azim: 90, elev: 0, turb: 0, gust: 0, mode: 'vortex', modeStrength: 80 }
  });

  // Origin: zero singularity
  const wOrigin = P.sampleWindAt(app, { x: 0, y: 5, z: 0 });
  assert.ok(Number.isFinite(wOrigin.x) && Number.isFinite(wOrigin.y) && Number.isFinite(wOrigin.z));
  assert.ok(Math.abs(wOrigin.x - 20) < 1e-6 && Math.abs(wOrigin.z) < 1e-6);

  // Near core r=4: finite swirl
  const wCore = P.sampleWindAt(app, { x: 4, y: 5, z: 0 });
  assert.ok(Number.isFinite(wCore.x) && Number.isFinite(wCore.z) && Math.abs(wCore.z) > 1);

  // modeStrength = 0 identity across all modes
  for (const mode of Object.keys(D.WIND_MODES)) {
    app.cfg.wind.mode = mode;
    app.cfg.wind.modeStrength = 0;
    const w = P.sampleWindAt(app, { x: 15, y: 12, z: 8 });
    assert.ok(Math.abs(w.x - 20) < 1e-6 && Math.abs(w.y) < 1e-6 && Math.abs(w.z) < 1e-6, `mode=${mode} at modeStrength=0 altered wind`);
  }

  // Wake deficit <= 0.85 (no primary-axis flow reversal)
  app.cfg.wind.mode = 'wake';
  app.cfg.wind.modeStrength = 100;
  const wWake = P.sampleWindAt(app, { x: 2, y: 2, z: 0 });
  assert.ok(wWake.x >= 20 * (1 - 0.85) - 1e-6, `wake x=${wWake.x} reversed or exceeded 85% deficit`);
});

test('WindSimPhysics: applyGroundContact() yaw preservation, zero resting acc.y, and !env.grav zero pe_J', () => {
  // Yaw preservation for flat/skid object rotated 60 deg around Y
  const app = createHarnessApp({
    obj: 'brick',
    surf: 'concrete',
    wind: { speed: 0, azim: 90, elev: 0, turb: 0, gust: 0, mode: 'uniform', modeStrength: 0 },
    launch: { h0: 0.05, vx: 0, vy: 0, vz: 0, omx: 0, omy: 0, omz: 0 }
  });
  const yawRad = Math.PI / 3;
  app.state.body.q.setFromAxisAngle({ x: 0, y: 1, z: 0 }, yawRad);
  app.state.body.pos.y = app.state.body.supportY;

  for (let i = 0; i < 60; i++) {
    P.step(app, 1 / 60);
  }
  // Forward vector (+X local) should still point ~60 deg yaw
  const fwd = app.state.body.q ? { x: 1, y: 0, z: 0 } : null;
  const v = app.state.body.pos.clone().set(1, 0, 0).applyQuaternion(app.state.body.q);
  const measuredYaw = Math.atan2(-v.z, v.x);
  assert.ok(Math.abs(measuredYaw - yawRad) < 0.05, `Resting yaw drifted from ${yawRad} to ${measuredYaw}`);
  assert.ok(Math.abs(app.state.body.acc.y) < 1e-6, `Resting acc.y expected ~0, got ${app.state.body.acc.y}`);

  // !env.grav zero pe_J in telemetry
  const noGravApp = createHarnessApp('baseline');
  noGravApp.cfg.env.grav = false;
  P.resetSimulationState(noGravApp);
  for (let i = 0; i < 12; i++) {
    P.step(noGravApp, 1 / 60);
  }
  assert.ok(noGravApp.state.telemetry.length > 0, 'Expected telemetry points');
  for (const row of noGravApp.state.telemetry) {
    assert.equal(row.pe_J, 0, 'pe_J must be 0 when gravity is disabled');
  }
});

test('WindSimPhysics: all 6 VALIDATION_CASES pass honestly', () => {
  const caseIds = Object.keys(D.VALIDATION_CASES);
  assert.equal(caseIds.length, 6, 'Expected 6 validation cases');

  for (const id of caseIds) {
    const app = createHarnessApp('baseline');
    const v = P.startValidation(app, id);
    assert.ok(v, `startValidation failed for ${id}`);
    const maxFrames = Math.ceil((v.endTime + 1.0) * 60);
    for (let i = 0; i < maxFrames && !v.result; i++) {
      P.step(app, 1 / 60);
    }
    assert.ok(v.result, `Validation case ${id} did not finish within ${maxFrames} frames`);
    assert.equal(
      v.result.passed,
      v.result.total,
      `Validation case ${id} failed checks:\n${v.result.text}`
    );
  }
});
