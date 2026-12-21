'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const U = require('../src/shared/utils.js');
const D = require('../src/sandbox/data.js');
const P = require('../src/sandbox/physics.js');
const S = require('../src/sandbox/solvers.js');

function loadRealNormalizeScenario() {
  const appCode = fs.readFileSync(path.resolve(__dirname, '../src/sandbox/app.js'), 'utf8');
  function V3(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; }
  V3.prototype.set = function (x, y, z) { this.x = x; this.y = y; this.z = z; return this; };
  V3.prototype.clone = function () { return new V3(this.x, this.y, this.z); };
  const dummyEl = {
    textContent: '',
    value: '',
    addEventListener() {},
    removeEventListener() {}
  };
  const noop = () => {};
  const ctx = {
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    JSON,
    Date,
    Float32Array,
    Error,
    parseFloat,
    parseInt,
    isNaN,
    isFinite,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: noop,
    addEventListener: noop,
    removeEventListener: noop,
    THREE: {
      Vector3: V3,
      MathUtils: {
        degToRad: (d) => (d * Math.PI) / 180,
        radToDeg: (r) => (r * 180) / Math.PI
      }
    },
    document: {
      hidden: true,
      getElementById: () => ({ ...dummyEl }),
      addEventListener: noop,
      removeEventListener: noop
    },
    WindSimData: D,
    WindSimPhysics: P,
    WindSimSolvers: S,
    WindSimUtils: U,
    WindSimUI: {
      install: noop,
      syncScenarioControls: noop,
      updateStaticPanels: noop,
      updateDynamicPanels: noop,
      syncStatus: noop,
      syncValidationUi: noop,
      drawGraph: noop,
      syncPlaybackControls: noop
    },
    WindSimWorkflows: {
      attach(app) {
        app.resetPlaybackState = noop;
        app.markExperimentDirty = noop;
        app.capturePlaybackFrame = noop;
      }
    },
    WindSimScene: {
      install(app) {
        app.render.renderer = { domElement: { ...dummyEl }, render: noop };
        app.resizeRenderer = noop;
        app.setObjectVisual = noop;
        app.refreshSurface = noop;
        app.updateChamber = noop;
        app.updateFov = noop;
        app.setParticleSize = noop;
        app.initParticles = noop;
        app.syncCameraInputs = noop;
        app.updateLighting = noop;
        app.refreshScene = noop;
        app.positionCamera = noop;
        app.refreshForceLabels = noop;
      }
    }
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(appCode, ctx, { filename: 'src/sandbox/app.js' });
  return ctx.WindSimApp.normalizeScenario;
}

test('WindSimSolvers: registry, profiles, capabilities, and solver contracts', () => {
  assert.equal(S.hasSolver('sandbox'), true);
  assert.equal(S.hasSolver('kinematic'), true);
  assert.equal(S.hasSolver('nonexistent'), false);

  const listed = S.listSolvers();
  assert.ok(listed.some((s) => s.key === 'sandbox'));
  assert.ok(listed.some((s) => s.key === 'kinematic'));

  for (const key of ['sandbox', 'kinematic']) {
    const solver = S.getSolver(key);
    assert.equal(solver.key, key);
    for (const req of S.REQUIRED_METHODS) {
      if (req === 'key') assert.equal(typeof solver.key, 'string');
      else assert.equal(typeof solver[req], 'function', `${key} missing ${req}`);
    }
    const profile = solver.getProfile();
    assert.ok(profile.label && profile.fieldModel && profile.couplingModel && profile.integrator);
  }

  assert.equal(S.getCapabilities('sandbox').sampleMountedLoads, true);
  assert.equal(S.getCapabilities('sandbox').startValidation, true);
  assert.equal(S.getCapabilities('kinematic').sampleMountedLoads, false);
  assert.equal(S.getCapabilities('kinematic').startValidation, false);

  // Unknown solver falls back to sandbox
  assert.equal(S.getSolver('unknown_solver_xyz').key, 'sandbox');

  // Invalid custom solver registration throws
  assert.throws(() => S.registerSolver({ key: 'broken' }), /missing required/);
});

test('WindSimSolvers: kinematic solver steps ballistically with zero aero drag/lift and bounces', () => {
  const kin = S.getSolver('kinematic');
  const cfg = kin.makeConfigFromPreset('baseline');
  cfg.solverKey = 'kinematic';
  cfg.launch.h0 = 2.0;
  cfg.launch.vx = 5.0;
  cfg.launch.vy = 0;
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
    }
  };
  kin.resetSimulationState(app);
  const w = kin.sampleWindAt(app, { x: 0, y: 2, z: 0 });
  assert.equal(w.x, 0);
  assert.equal(w.y, 0);
  assert.equal(w.z, 0);

  for (let i = 0; i < 60; i++) {
    kin.step(app, 1 / 60);
  }
  assert.equal(app.state.body.metrics.drag, 0);
  assert.equal(app.state.body.metrics.lift, 0);
  assert.ok(Math.abs(app.state.body.vel.x - 5.0) < 1e-9, 'Horizontal velocity conserved without aero drag');
  assert.ok(app.state.body.pos.y >= app.state.body.supportY);
  assert.ok(Number.isFinite(app.state.body.metrics.mu));
});

test('WindSimSolvers: kinematic solver records telemetry and forceHistory during step()', () => {
  const kin = S.getSolver('kinematic');
  const cfg = kin.makeConfigFromPreset('baseline');
  cfg.solverKey = 'kinematic';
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
    }
  };
  kin.resetSimulationState(app);

  for (let i = 0; i < 60; i++) {
    kin.step(app, 1 / 60);
  }

  assert.ok(app.state.telemetry.length > 0, 'Kinematic solver must record telemetry entries');
  assert.ok(app.state.forceHistory.length > 0, 'Kinematic solver must record forceHistory entries');

  for (const row of app.state.telemetry) {
    assert.equal(row.solver_key, 'kinematic');
    for (const field of [
      'time_s', 'x_m', 'y_m', 'z_m', 'vx_ms', 'vy_ms', 'vz_ms',
      'speed_ms', 'accel_ms2', 'drag_N', 'lift_N', 'net_force_N',
      'rho_kgm3', 'ke_trans_J', 'pe_J'
    ]) {
      assert.ok(Number.isFinite(row[field]), `telemetry.${field} must be finite, got ${row[field]}`);
    }
  }

  for (const entry of app.state.forceHistory) {
    for (const field of ['time', 'drag', 'lift', 'net', 'aoa']) {
      assert.ok(Number.isFinite(entry[field]), `forceHistory.${field} must be finite, got ${entry[field]}`);
    }
  }
});

test('WindSimUtils: csvCell formula-injection neutralization and RFC 4180 quoting', () => {
  assert.equal(U.csvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(U.csvCell('+cmd|calc'), "'+cmd|calc");
  assert.equal(U.csvCell('-1+1'), "'-1+1");
  assert.equal(U.csvCell('@evil'), "'@evil");
  assert.equal(U.csvCell('\t1+1'), "'\t1+1");
  assert.equal(U.csvCell('\r1+1'), '"\'\r1+1"');
  assert.equal(U.csvCell('hello, "world"'), '"hello, ""world"""');
  assert.equal(U.csvCell(-12.5), '-12.5'); // numeric negatives remain unquoted numbers
  assert.equal(U.csvCell(NaN), '');
  assert.equal(U.csvCell(null), '');
});

test('WindSimUtils: assetUrl route resolution and override', () => {
  const origLoc = globalThis.location;
  const origBase = globalThis.WINDSIM_ASSETS_BASE;
  try {
    delete globalThis.WINDSIM_ASSETS_BASE;
    globalThis.location = { pathname: '/index.html' };
    assert.equal(U.assetUrl('DamagedHelmet.glb'), './assets/DamagedHelmet.glb');

    globalThis.location = { pathname: '/pages/sandbox.html' };
    assert.equal(U.assetUrl('/studio_small_09_1k.hdr'), '../assets/studio_small_09_1k.hdr');

    globalThis.WINDSIM_ASSETS_BASE = 'https://cdn.example.com/windsim';
    assert.equal(U.assetUrl('DamagedHelmet.glb'), 'https://cdn.example.com/windsim/DamagedHelmet.glb');
  } finally {
    if (origLoc === undefined) delete globalThis.location;
    else globalThis.location = origLoc;
    if (origBase === undefined) delete globalThis.WINDSIM_ASSETS_BASE;
    else globalThis.WINDSIM_ASSETS_BASE = origBase;
  }
});

test('WindSimUtils: deepClone isolates nested objects, arrays, Dates, and TypedArrays', () => {
  const original = {
    arr: [1, { nested: 'a' }],
    date: new Date('2026-01-01T00:00:00Z'),
    buf: new Float32Array([1.5, 2.5])
  };
  const copy = U.deepClone(original);
  copy.arr[1].nested = 'b';
  copy.date.setUTCFullYear(2030);
  copy.buf[0] = 99;

  assert.equal(original.arr[1].nested, 'a');
  assert.equal(original.date.getUTCFullYear(), 2026);
  assert.equal(original.buf[0], 1.5);
});

test('CONTROL_LIMITS and scenario normalization clamp out-of-range and invalid inputs', () => {
  const normalizeScenario = loadRealNormalizeScenario();
  const limits = D.CONTROL_LIMITS;
  assert.ok(limits && limits.speed && limits.objScale && limits.ceiling);

  // Reject non-object scenarios
  assert.throws(() => normalizeScenario(null), /JSON object/);
  assert.throws(() => normalizeScenario([]), /JSON object/);

  const normalized = normalizeScenario({
    solver: 'bogus_solver',
    obj: 'unknown_obj',
    surf: 'lava',
    altitude: 999999,
    simRate: 99,
    seed: -42,
    wind: { speed: 9999, azim: 725, elev: -200, turb: 500, gust: -10, mode: 'tornado', modeStrength: 500 },
    launch: { h0: 5000, vx: 99999, vy: -99999, vz: NaN, omx: 5000, omy: -5000, omz: 0 },
    world: { halfWidth: 1, halfDepth: 9999, ceiling: 2 },
    objectScale: { x: 0.01, y: 100, z: NaN },
    cam: { distance: 999, yaw: 45, pitch: 1, fov: 180, lag: 5 }
  });

  assert.equal(normalized.solverKey, 'sandbox');
  assert.equal(normalized.objKey, 'soccer');
  assert.equal(normalized.surfKey, 'grass');
  assert.equal(normalized.wind.mode, 'uniform');
  assert.equal(normalized.altitude, 20000);
  assert.equal(normalized.simRate, 3.0);
  assert.equal(normalized.seed, 0);
  assert.equal(normalized.wind.speed, 150);
  assert.equal(normalized.wind.azim, 5);
  assert.equal(normalized.wind.elev, -90);
  assert.equal(normalized.wind.turb, 100);
  assert.equal(normalized.wind.gust, 0);
  assert.equal(normalized.wind.modeStrength, 100);
  assert.equal(normalized.world.halfWidth, 4);
  assert.equal(normalized.world.halfDepth, 320);
  assert.equal(normalized.world.ceiling, 6);
  assert.equal(normalized.launch.h0, 6);
  assert.equal(normalized.launch.vx, 2000);
  assert.equal(normalized.launch.vy, -2000);
  assert.equal(normalized.objectScale.x, limits.objScale.min);
  assert.equal(normalized.objectScale.y, limits.objScale.max);
  assert.equal(normalized.objectScale.z, 1);
  assert.equal(normalized.camera.distance, 140);
  assert.equal(normalized.camera.fov, 100);
  assert.equal(normalized.camera.lag, 0.4);
});
