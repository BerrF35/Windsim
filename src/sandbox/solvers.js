/**
 * WindSim Solver Registry
 *
 * Defines the solver interface contract, validates implementations,
 * and provides registration/lookup for pluggable solver backends.
 *
 * SOLVER CONTRACT — every solver MUST implement:
 *   key                           : string   — unique solver identifier
 *   getProfile()                  : object   — { label, classification, fieldModel, couplingModel, integrator }
 *   makeConfigFromPreset(name)    : object   — returns a full config object from a preset name
 *   defaultScenarioSnapshot(app)  : object   — serialisable snapshot of current scenario state
 *   resolveObjectDef(objKey, cfg) : object   — returns the definition for the given object key
 *   supportExtentAlong(def,q,ax)  : number   — half-extent of object along axis in current orientation
 *   sampleWindAt(app, pos, out)   : Vector3  — wind velocity at world position
 *   resetSimulationState(app)     : void     — reset body, time, telemetry, trails
 *   step(app, dt)                 : void     — advance simulation by dt seconds
 *
 * OPTIONAL methods (checked via capabilities):
 *   startValidation(app, caseId)  : boolean  — initiate a validation case
 *   sampleMountedLoads(cfg)       : object   — compute steady-state loads for mounted mode
 */
(function (root) {
  'use strict';

  var D = root.WindSimData;
  var P = root.WindSimPhysics;
  if ((!D || !P) && typeof require === 'function') {
    if (!D) D = require('./data.js');
    if (!P) P = require('./physics.js');
  }

  var REQUIRED_METHODS = [
    'key', 'getProfile', 'makeConfigFromPreset', 'defaultScenarioSnapshot',
    'resolveObjectDef', 'supportExtentAlong', 'sampleWindAt',
    'resetSimulationState', 'step'
  ];

  var OPTIONAL_METHODS = ['startValidation', 'sampleMountedLoads'];

  function validateSolver(solver) {
    var missing = [];
    for (var i = 0; i < REQUIRED_METHODS.length; i++) {
      var m = REQUIRED_METHODS[i];
      if (m === 'key') {
        if (typeof solver.key !== 'string' || !solver.key) missing.push('key (string)');
      } else if (typeof solver[m] !== 'function') {
        missing.push(m + '()');
      }
    }
    if (missing.length) {
      throw new Error('WindSimSolvers: solver "' + (solver.key || '?') + '" missing required: ' + missing.join(', '));
    }
    return true;
  }

  function solverCapabilities(solver) {
    var caps = {};
    for (var i = 0; i < OPTIONAL_METHODS.length; i++) {
      caps[OPTIONAL_METHODS[i]] = typeof solver[OPTIONAL_METHODS[i]] === 'function';
    }
    return caps;
  }

  function createSandboxSolver() {
    var profile = Object.freeze(Object.assign({ key: 'sandbox' }, D.SOLVER_PROFILES.sandbox || {}));
    return Object.freeze({
      key: 'sandbox',
      getProfile: function () { return profile; },
      makeConfigFromPreset: function (presetLike) { return P.makeConfigFromPreset(presetLike); },
      defaultScenarioSnapshot: function (app) { return P.defaultScenarioSnapshot(app); },
      resolveObjectDef: function (objKey, cfg) { return P.resolveObjectDef(objKey, cfg); },
      supportExtentAlong: function (def, quat, axis) { return P.supportExtentAlong(def, quat, axis); },
      sampleWindAt: function (app, pos, out) { return P.sampleWindAt(app, pos, out); },
      resetSimulationState: function (app) { return P.resetSimulationState(app); },
      startValidation: function (app, caseId) { return P.startValidation(app, caseId); },
      step: function (app, dt) { return P.step(app, dt); },
      sampleMountedLoads: function (cfg) { return P.sampleMountedLoads(cfg); }
    });
  }

  function createKinematicSolver() {
    var profile = Object.freeze(Object.assign({ key: 'kinematic' }, D.SOLVER_PROFILES.kinematic || {}));
    return Object.freeze({
      key: 'kinematic',
      getProfile: function () { return profile; },
      makeConfigFromPreset: function (presetLike) { return P.makeConfigFromPreset(presetLike); },
      defaultScenarioSnapshot: function (app) {
        var s = P.defaultScenarioSnapshot(app);
        s.solver = 'kinematic';
        return s;
      },
      resolveObjectDef: function (objKey, cfg) { return P.resolveObjectDef(objKey, cfg); },
      supportExtentAlong: function (def, quat, axis) { return P.supportExtentAlong(def, quat, axis); },
      sampleWindAt: function (_app, _pos, out) {
        if (out) return out.set(0, 0, 0);
        return typeof root.THREE !== 'undefined' ? new root.THREE.Vector3() : { x: 0, y: 0, z: 0 };
      },
      resetSimulationState: function (app) {
        P.resetSimulationState(app);
      },
      step: function (app, dt) {
        if (app.state.paused) return;
        var body = app.state.body;
        var def = P.resolveObjectDef(app.cfg.objKey, app.cfg);
        var stepDt = Math.min(Number.isFinite(dt) ? dt : 0, 0.05) * app.cfg.simRate;
        if (stepDt <= 0) return;

        var gravity = app.cfg.env.grav ? -D.GRAV : 0;
        var vyBefore = body.vel.y;
        if (body.prevPos) body.prevPos.copy(body.pos);
        if (body.prevQ) body.prevQ.copy(body.q);
        body.forces.drag.set(0, 0, 0);
        body.forces.lift.set(0, 0, 0);
        body.forces.magnus.set(0, 0, 0);
        body.forces.gravity.set(0, def.mass * gravity, 0);
        body.forces.net.copy(body.forces.gravity);
        body.vel.y += gravity * stepDt;
        body.pos.x += body.vel.x * stepDt;
        body.pos.y += body.vel.y * stepDt;
        body.pos.z += body.vel.z * stepDt;
        if (body.pos.y <= body.supportY) {
          body.pos.y = body.supportY;
          if (app.cfg.env.bounce && body.vel.y < -0.06) {
            body.vel.y = -body.vel.y * def.crO;
          } else {
            body.vel.y = 0;
          }
        }
        if (body.renderPos) body.renderPos.copy(body.pos);
        if (body.renderQ) body.renderQ.copy(body.q);
        body.acc.set(0, (body.vel.y - vyBefore) / stepDt, 0);
        body.metrics.rho = P.computeRho(app.cfg.altitude);
        body.metrics.mu = P.computeMu(app.cfg.altitude);
        body.metrics.mach = 0;
        body.metrics.drag = 0;
        body.metrics.lift = 0;
        body.metrics.net = body.forces.net.length();
        app.state.time += stepDt;
        if (app.state.currentTrail) {
          app.state.currentTrail.push(body.pos.clone());
          if (app.state.currentTrail.length > app.cfg.visuals.trailMax + 200) {
            app.state.currentTrail = app.state.currentTrail.slice(-app.cfg.visuals.trailMax);
          }
        }
        P.recordTelemetry(app);
      }
    });
  }

  var SOLVERS = {};
  var CAPABILITIES = {};

  function registerSolver(solver) {
    validateSolver(solver);
    SOLVERS[solver.key] = solver;
    CAPABILITIES[solver.key] = solverCapabilities(solver);
    return solver;
  }

  function hasSolver(key) {
    return !!SOLVERS[key];
  }

  function getSolver(key) {
    if (!SOLVERS[key] && key && typeof console !== 'undefined' && console.warn) {
      console.warn('WindSimSolvers: unknown solver "' + key + '", falling back to sandbox.');
    }
    return SOLVERS[key] || SOLVERS.sandbox;
  }

  function listSolvers() {
    return Object.keys(SOLVERS).map(function (key) {
      var s = SOLVERS[key];
      var p = s.getProfile();
      return {
        key: key,
        label: p.label || key,
        classification: p.classification || 'unknown',
        capabilities: CAPABILITIES[key]
      };
    });
  }

  function getCapabilities(key) {
    return CAPABILITIES[key] || {};
  }

  registerSolver(createSandboxSolver());
  registerSolver(createKinematicSolver());

  var api = {
    hasSolver: hasSolver,
    getSolver: getSolver,
    listSolvers: listSolvers,
    registerSolver: registerSolver,
    getCapabilities: getCapabilities,
    REQUIRED_METHODS: REQUIRED_METHODS,
    OPTIONAL_METHODS: OPTIONAL_METHODS
  };

  root.WindSimSolvers = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
}(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self)));
