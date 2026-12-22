'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const D = require('../src/sandbox/data.js');
const P = require('../src/sandbox/physics.js');
const Cam = require('../src/sandbox/camera.js');

test('WindSimCamera: critically damped spring (SmoothDamp) is framerate-independent without overshoot', () => {
  function runSim(fps, durationSec) {
    const dt = 1 / fps;
    const steps = Math.round(durationSec * fps);
    let val = 0;
    const vel = { v: 0 };
    let maxVal = -Infinity;
    for (let i = 0; i < steps; i++) {
      val = Cam.smoothDampScalar(val, 10.0, vel, 0.25, Infinity, dt);
      if (val > maxVal) maxVal = val;
    }
    return { val, maxVal };
  }

  const r60 = runSim(60, 0.5);
  const r144 = runSim(144, 0.5);
  const r240 = runSim(240, 0.5);

  // Zero overshoot past target 10.0
  assert.ok(r60.maxVal <= 10.0001, `60Hz overshot: ${r60.maxVal}`);
  assert.ok(r144.maxVal <= 10.0001, `144Hz overshot: ${r144.maxVal}`);
  assert.ok(r240.maxVal <= 10.0001, `240Hz overshot: ${r240.maxVal}`);

  // Framerate invariance within 1.5% across 60Hz -> 240Hz
  assert.ok(Math.abs(r60.val - r144.val) < 0.15, `60Hz (${r60.val}) vs 144Hz (${r144.val}) diverged`);
  assert.ok(Math.abs(r144.val - r240.val) < 0.08, `144Hz (${r144.val}) vs 240Hz (${r240.val}) diverged`);

  // Settles cleanly within 2.0 s
  const settled = runSim(60, 2.0);
  assert.ok(Math.abs(settled.val - 10.0) < 0.005, `Expected convergence to 10.0, got ${settled.val}`);
});

test('WindSimCamera: shortestAngleDelta and expDecayAngle wrap cleanly across +/-PI', () => {
  const nearPosPi = Math.PI - 0.05;
  const nearNegPi = -Math.PI + 0.05;
  const delta = Cam.shortestAngleDelta(nearPosPi, nearNegPi);
  assert.ok(Math.abs(delta - 0.10) < 1e-9, `Expected +0.10 rad shortest arc, got ${delta}`);

  // Stepping from +177 deg toward -177 deg should advance forward (+0.10 rad), NEVER whip backwards by -354 deg
  const next = Cam.expDecayAngle(nearPosPi, nearNegPi, 10, 0.05);
  assert.ok(next > nearPosPi && next < Math.PI + 0.06, `Unexpected angle step: ${next}`);
});

test('WindSimCamera: object-scale bounding-sphere framing and dynamic zoom bounds across 4cm..68cm objects', () => {
  const ping = D.OBJ_DEFS.pingpong;
  const soccer = D.OBJ_DEFS.soccer;
  const umbrella = D.OBJ_DEFS.umbrella;

  const bPing = Cam.computeZoomBounds(ping, D.DEFAULT_WORLD);
  const bSoccer = Cam.computeZoomBounds(soccer, D.DEFAULT_WORLD);
  const bUmbrella = Cam.computeZoomBounds(umbrella, D.DEFAULT_WORLD);

  // Small objects can zoom way closer than legacy 4.0 m floor
  assert.ok(bPing.min <= 0.12, `pingpong minDist expected <= 0.12 m, got ${bPing.min}`);
  assert.ok(bSoccer.min < 0.5 && bSoccer.min > bPing.min);
  assert.ok(bUmbrella.min > bSoccer.min);

  // Framing scales proportionally to real object size
  const dPing = Cam.computeIdealFramingDistance(ping, 50, 'inspect');
  const dSoccer = Cam.computeIdealFramingDistance(soccer, 50, 'inspect');
  const dUmbrella = Cam.computeIdealFramingDistance(umbrella, 50, 'inspect');
  assert.ok(dPing < 0.5, `pingpong inspect distance should be < 0.5 m, got ${dPing}`);
  assert.ok(dSoccer > dPing * 3 && dSoccer < 3.0);
  assert.ok(dUmbrella > dSoccer * 2);

  // Adaptive near plane never clips a 4 cm ball at close inspect distance
  const planesClose = Cam.computeAdaptivePlanes(bPing.min, D.DEFAULT_WORLD);
  assert.ok(planesClose.near < 0.015, `Near plane ${planesClose.near} too large for 4 cm ball`);
  assert.ok(planesClose.far >= 2200);
});

test('WindSimCamera: cross-browser normalized logarithmic wheel zoom and metric scale bar snapping', () => {
  // Chrome pixel tick (deltaY=100, mode=0) vs Firefox line tick (deltaY=5, mode=1) produce identical zoom
  const zChrome = Cam.applyLogZoom(4.0, 100, 0, 0.08, 140);
  const zFirefox = Cam.applyLogZoom(4.0, 5, 1, 0.08, 140);
  assert.ok(Math.abs(zChrome - zFirefox) < 1e-9, `Chrome (${zChrome}) vs Firefox (${zFirefox}) wheel mismatch`);
  assert.ok(zChrome > 4.0 && zChrome < 5.0, 'Single wheel notch should zoom smoothly by ~15%');

  // Scale bar snaps to crisp human-readable metric intervals
  const closeMpp = Cam.computeMetersPerPixel(0.4, 50, 800);
  const closeBar = Cam.computeScaleBarSpec(closeMpp, 88);
  assert.ok(closeBar.label.endsWith('cm'), `Expected cm scale bar up close, got ${closeBar.label}`);
  assert.ok(closeBar.widthPx >= 44 && closeBar.widthPx <= 152);

  const farMpp = Cam.computeMetersPerPixel(40, 50, 800);
  const farBar = Cam.computeScaleBarSpec(farMpp, 88);
  assert.ok(farBar.label.endsWith('m'), `Expected m scale bar far out, got ${farBar.label}`);
});

test('WindSimCamera: vertical follow accurately tracks y=0.02m ground and y=180m high altitude without drift', () => {
  const ctrl = Cam.createController({ mode: 'orbit', distance: 1.0, yaw: 0, pitch: 0.35, fov: 50 });
  const ping = D.OBJ_DEFS.pingpong;

  // Grounded ping pong ball (y = 0.02 m)
  const lowBody = { pos: { x: 2, y: 0.02, z: -1 }, vel: { x: 0, y: 0, z: 0 }, launchPos: { x: 0, y: 0.02, z: 0 } };
  ctrl.snap({ body: lowBody, def: ping, world: D.DEFAULT_WORLD });
  for (let i = 0; i < 60; i++) {
    ctrl.update(1 / 60, { body: lowBody, def: ping, world: D.DEFAULT_WORLD, camCfg: { fov: 50, lag: 0.08 } });
  }
  assert.ok(Math.abs(ctrl.focus.y - 0.02) < 0.02, `Grounded focus.y expected ~0.02, got ${ctrl.focus.y}`);
  assert.ok(ctrl.camPos.y >= 0.05, 'Camera must maintain safe clearance above y=0 floor');

  // High altitude launch (y = 180 m)
  const highBody = { pos: { x: 40, y: 180, z: 12 }, vel: { x: 5, y: 0, z: 0 }, launchPos: { x: 0, y: 3, z: 0 } };
  for (let i = 0; i < 240; i++) {
    ctrl.update(1 / 60, { body: highBody, def: ping, world: D.DEFAULT_WORLD, camCfg: { fov: 50, lag: 0.08 } });
  }
  assert.ok(Math.abs(ctrl.focus.y - 180) < 0.25, `High-altitude focus.y expected ~180, got ${ctrl.focus.y}`);
});

test('WindSimCamera: all 5 modes (orbit, chase, track, arc, free) transition smoothly with zero teleport', () => {
  const ctrl = Cam.createController({ mode: 'orbit', distance: 4.0, yaw: -0.5, pitch: 0.38, fov: 50 });
  const soccer = D.OBJ_DEFS.soccer;
  const body = { pos: { x: 65, y: 12, z: -18 }, vel: { x: 18, y: 4, z: 3 }, launchPos: { x: 0, y: 2, z: 0 } };
  const ctx = { body, def: soccer, world: D.DEFAULT_WORLD, wind: { speed: 20, azim: 90 }, camCfg: { fov: 50, lag: 0.08 } };

  ctrl.snap(ctx);
  assert.ok(Math.abs(ctrl.focus.x - 65) < 1e-6);

  // Switching to Free at x=65 must preserve exact focus (zero whip-back to origin!)
  ctrl.setMode('free', ctx);
  ctrl.update(1 / 60, ctx);
  assert.ok(Math.abs(ctrl.focus.x - 65) < 0.1, `Free mode whipped focus from 65 to ${ctrl.focus.x}`);

  // Chase mode aligns behind velocity vector and respects manual orbit override cooldown
  ctrl.setMode('chase', ctx);
  ctrl.orbit(120, 0); // user manually orbits
  assert.ok(ctrl.manualOverrideTimer > 1.5, 'Manual orbit must trigger recenter cooldown');

  // Dual-Anchor Arc mode frames between body (y=12) and ground (y=0)
  ctrl.setMode('arc', ctx);
  for (let i = 0; i < 120; i++) ctrl.update(1 / 60, ctx);
  assert.ok(ctrl.focus.y > 4.5 && ctrl.focus.y < 8.0, `Arc focus.y should bracket body & ground, got ${ctrl.focus.y}`);
  assert.ok(ctrl.distance > 12, `Arc mode should pull back to frame both ball and ground, got ${ctrl.distance}`);

  // Track mode aims stationary tripod cleanly at body
  ctrl.setMode('track', ctx);
  const resTrack = ctrl.update(1 / 60, ctx);
  assert.ok(Number.isFinite(resTrack.camPos.x) && Number.isFinite(resTrack.fov));
});

test('WindSimPhysics: Glenn Fiedler render interpolation produces smooth sub-step renderPos at slow-mo', () => {
  const cfg = P.makeConfigFromPreset('crosswind');
  cfg.simRate = 0.10; // slow motion where 1 render frame < 1 fixed 600 Hz step on high-refresh monitors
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
  P.resetSimulationState(app);
  // Step 2 frames at 144 Hz (dt = 0.00694s -> 0.000694s sim time < 0.001667s FIXED_DT)
  P.step(app, 1 / 144);
  const b = app.state.body;
  assert.ok(b.prevPos && b.renderPos && b.renderQ, 'Body must expose prevPos, renderPos, and renderQ');
  P.step(app, 1 / 144);
  P.step(app, 1 / 144);
  // After 3 frames (2.08 ms sim time), 1 physics step ran + fractional remainder -> renderPos lies strictly between prevPos and pos
  assert.ok(b.renderPos.x >= b.prevPos.x && b.renderPos.x <= b.pos.x + 1e-9);
});
