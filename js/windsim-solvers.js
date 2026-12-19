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
 *   sampleWindAt(app, pos)        : Vector3  — wind velocity at world position (may mutate internal buffer)
 *   resetSimulationState(app)     : void     — reset body, time, telemetry, trails
 *   step(app, dt)                 : void     — advance simulation by dt seconds
 *
 * OPTIONAL methods (checked via capabilities):
 *   startValidation(app, caseId)  : boolean  — initiate a validation case
 *   sampleMountedLoads(cfg)       : object   — compute steady-state loads for mounted mode
 */
(function () {
  'use strict';

  var D = window.WindSimData;
  var P = window.WindSimPhysics;

  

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
      sampleWindAt: function (app, pos) { return P.sampleWindAt(app, pos); },
      resetSimulationState: function (app) { return P.resetSimulationState(app); },
      startValidation: function (app, caseId) { return P.startValidation(app, caseId); },
      step: function (app, dt) { return P.step(app, dt); },
      sampleMountedLoads: function (cfg) { return P.sampleMountedLoads(cfg); }
    });
  }

  

  function createKinematicSolver() {
    var profile = Object.freeze(Object.assign({ key: 'kinematic' }, D.SOLVER_PROFILES.kinematic || {}));
    var tmpStart = new THREE.Vector3();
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
      sampleWindAt: function (app, pos) { return new THREE.Vector3(); },
      resetSimulationState: function (app) {
        P.resetSimulationState(app);
      },
      step: function (app, dt) {
        var body = app.state.body;
        var def = P.resolveObjectDef(app.cfg.objKey, app.cfg);
        var stepDt = dt * app.cfg.simRate;
        var gravity = app.cfg.env.grav ? -9.81 : 0;
        body.forces.drag.set(0, 0, 0);
        body.forces.lift.set(0, 0, 0);
        body.forces.magnus.set(0, 0, 0);
        body.forces.gravity.set(0, def.mass * gravity, 0);
        body.forces.net.copy(body.forces.gravity);
        body.acc.set(0, gravity, 0);
        body.vel.addScaledVector(body.acc, stepDt);
        body.pos.addScaledVector(body.vel, stepDt);
        if (body.pos.y < body.supportY) {
          body.pos.y = body.supportY;
          if (app.cfg.env.bounce && body.vel.y < 0) body.vel.y = -body.vel.y * def.crO;
          else body.vel.y = 0;
        }
        body.metrics.drag = 0;
        body.metrics.lift = 0;
        body.metrics.net = body.forces.net.length();
        app.state.time += stepDt;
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

  

  window.WindSimSolvers = {
    hasSolver: hasSolver,
    getSolver: getSolver,
    listSolvers: listSolvers,
    registerSolver: registerSolver,
    getCapabilities: getCapabilities,
    REQUIRED_METHODS: REQUIRED_METHODS,
    OPTIONAL_METHODS: OPTIONAL_METHODS
  };
}());
