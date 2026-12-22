(function (root) {
  'use strict';

  var D = root.WindSimData;
  var P = root.WindSimPhysics;
  var S = root.WindSimSolvers;
  var UI = root.WindSimUI;
  var W = root.WindSimWorkflows;
  var Scene = root.WindSimScene;
  var U = root.WindSimUtils;
  var V3 = THREE.Vector3;

  function $(id) {
    return document.getElementById(id);
  }

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
  }

  function num(value, fallback) {
    return Number.isFinite(value) ? value : fallback;
  }

  function deepClone(value) {
    if (U && typeof U.deepClone === 'function') return U.deepClone(value);
    return JSON.parse(JSON.stringify(value));
  }

  function csvCell(value) {
    if (U && typeof U.csvCell === 'function') return U.csvCell(value);
    var s = value == null ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toast(msg, kind) {
    if (U && typeof U.showToast === 'function') U.showToast(msg, kind || 'info');
  }

  var PLAYBACK_MAX_FRAMES = 6000;
  var LIMITS = D.CONTROL_LIMITS || {};
  var SWEEP_FIELDS = {
    wind_speed: {
      label: 'Wind Speed',
      unit: 'm/s',
      min: 0,
      max: 150,
      read: function (cfg) { return cfg.wind.speed; },
      write: function (cfg, value) { cfg.wind.speed = value; }
    },
    wind_heading: {
      label: 'Wind Heading',
      unit: 'deg',
      min: 0,
      max: 359,
      read: function (cfg) { return cfg.wind.azim; },
      write: function (cfg, value) { cfg.wind.azim = P.wrap360(value); }
    },
    wind_elevation: {
      label: 'Wind Elevation',
      unit: 'deg',
      min: -90,
      max: 90,
      read: function (cfg) { return cfg.wind.elev; },
      write: function (cfg, value) { cfg.wind.elev = value; }
    },
    altitude: {
      label: 'Altitude',
      unit: 'm',
      min: 0,
      max: 20000,
      read: function (cfg) { return cfg.altitude; },
      write: function (cfg, value) { cfg.altitude = value; }
    },
    mode_strength: {
      label: 'Mode Strength',
      unit: '%',
      min: 0,
      max: 100,
      read: function (cfg) { return cfg.wind.modeStrength; },
      write: function (cfg, value) { cfg.wind.modeStrength = value; }
    }
  };

  function normalizeScenario(source) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) {
      throw new Error('Scenario must be a JSON object');
    }
    var cfg = S.getSolver('sandbox').makeConfigFromPreset('baseline');
    var src = source || {};

    function mergeKnown(target, incoming) {
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return;
      Object.keys(target).forEach(function (key) {
        if (!Object.prototype.hasOwnProperty.call(incoming, key)) return;
        var value = incoming[key];
        var expected = target[key];
        if (typeof expected === 'number' && Number.isFinite(value)) target[key] = value;
        else if (typeof expected === 'boolean' && typeof value === 'boolean') target[key] = value;
        else if (typeof expected === 'string' && typeof value === 'string') target[key] = value;
      });
    }

    cfg.solverKey = src.solverKey || src.solver || cfg.solverKey;
    if (src.testMode === 'mounted' || src.testMode === 'free') cfg.testMode = src.testMode;
    cfg.objKey = src.objKey || src.obj || cfg.objKey;
    cfg.surfKey = src.surfKey || src.surf || cfg.surfKey;
    cfg.altitude = num(src.altitude, cfg.altitude);
    cfg.seed = num(src.seed, cfg.seed);
    cfg.simRate = clamp(num(src.simRate, cfg.simRate), 0.05, 3.0);

    mergeKnown(cfg.wind, src.wind);
    mergeKnown(cfg.launch, src.launch);
    mergeKnown(cfg.world, src.world);
    mergeKnown(cfg.analysis, src.analysis);
    mergeKnown(cfg.env, src.env);
    if (src.objectScale && typeof src.objectScale === 'object' && !Array.isArray(src.objectScale)) {
      cfg.objectScale = { x: num(src.objectScale.x, 1), y: num(src.objectScale.y, 1), z: num(src.objectScale.z, 1) };
    }

    if (src.visuals && typeof src.visuals === 'object') {
      if (Number.isFinite(src.visuals.pCount)) cfg.visuals.particleCount = src.visuals.pCount;
      if (Number.isFinite(src.visuals.particleCount)) cfg.visuals.particleCount = src.visuals.particleCount;
      if (Number.isFinite(src.visuals.pSize)) cfg.visuals.particleSize = src.visuals.pSize;
      if (Number.isFinite(src.visuals.particleSize)) cfg.visuals.particleSize = src.visuals.particleSize;
      if (Number.isFinite(src.visuals.trailLen)) cfg.visuals.trailMax = src.visuals.trailLen;
      if (Number.isFinite(src.visuals.trailMax)) cfg.visuals.trailMax = src.visuals.trailMax;
    }

    // Explicit angle representations: src.cam uses degrees, src.camera uses internal radians
    var VALID_MODES = ['orbit', 'chase', 'track', 'arc', 'free'];
    if (src.cam && typeof src.cam === 'object') {
      cfg.camera.follow = src.cam.follow != null ? !!src.cam.follow : cfg.camera.follow;
      cfg.camera.mode = VALID_MODES.indexOf(src.cam.mode) >= 0 ? src.cam.mode : (cfg.camera.follow ? 'orbit' : 'free');
      cfg.camera.distance = num(src.cam.distance, cfg.camera.distance);
      cfg.camera.yaw = THREE.MathUtils.degToRad(num(src.cam.yaw, THREE.MathUtils.radToDeg(cfg.camera.yaw)));
      cfg.camera.pitch = THREE.MathUtils.degToRad(num(src.cam.pitch, THREE.MathUtils.radToDeg(cfg.camera.pitch)));
      cfg.camera.fov = num(src.cam.fov, cfg.camera.fov);
      cfg.camera.lag = num(src.cam.lag, cfg.camera.lag);
    } else if (src.camera && typeof src.camera === 'object') {
      cfg.camera.follow = src.camera.follow != null ? !!src.camera.follow : cfg.camera.follow;
      cfg.camera.mode = VALID_MODES.indexOf(src.camera.mode) >= 0 ? src.camera.mode : (cfg.camera.follow ? 'orbit' : 'free');
      cfg.camera.distance = num(src.camera.distance, cfg.camera.distance);
      cfg.camera.yaw = num(src.camera.yaw, cfg.camera.yaw);
      cfg.camera.pitch = num(src.camera.pitch, cfg.camera.pitch);
      cfg.camera.fov = num(src.camera.fov, cfg.camera.fov);
      cfg.camera.lag = num(src.camera.lag, cfg.camera.lag);
    }
    cfg.camera.follow = cfg.camera.mode !== 'free';

    if (!Object.prototype.hasOwnProperty.call(D.WIND_MODES, cfg.wind.mode)) cfg.wind.mode = 'uniform';
    if (!Object.prototype.hasOwnProperty.call(D.OBJ_DEFS, cfg.objKey)) cfg.objKey = 'soccer';
    if (!Object.prototype.hasOwnProperty.call(D.SURFACES, cfg.surfKey)) cfg.surfKey = 'grass';
    cfg.altitude = clamp(cfg.altitude, -500, 20000);
    cfg.seed = Math.floor(clamp(cfg.seed, 0, 0x7fffffff));
    cfg.wind.speed = clamp(cfg.wind.speed, 0, 150);
    cfg.wind.elev = clamp(cfg.wind.elev, -90, 90);
    cfg.wind.turb = clamp(cfg.wind.turb, 0, 100);
    cfg.wind.gust = clamp(cfg.wind.gust, 0, 100);
    cfg.wind.azim = P.wrap360(cfg.wind.azim);
    cfg.wind.modeStrength = clamp(cfg.wind.modeStrength, 0, 100);
    cfg.world.halfWidth = clamp(cfg.world.halfWidth, 4, 320);
    cfg.world.halfDepth = clamp(cfg.world.halfDepth, 4, 320);
    cfg.world.ceiling = clamp(cfg.world.ceiling, 6, 600);
    cfg.launch.h0 = clamp(cfg.launch.h0, 0, cfg.world.ceiling);
    ['vx', 'vy', 'vz', 'omx', 'omy', 'omz'].forEach(function (key) {
      cfg.launch[key] = clamp(cfg.launch[key], -2000, 2000);
    });
    cfg.visuals.particleCount = Math.round(clamp(cfg.visuals.particleCount, 0, D.PART_MAX));
    cfg.visuals.particleSize = clamp(cfg.visuals.particleSize, 0.03, 1.0);
    cfg.visuals.trailMax = Math.round(clamp(cfg.visuals.trailMax, 20, D.TRAIL_MAX));
    cfg.analysis.flowSlice = !!cfg.analysis.flowSlice;
    cfg.analysis.rangeGuides = cfg.analysis.rangeGuides !== false;
    if (!Object.prototype.hasOwnProperty.call(D.FLOW_SLICE_PLANES, cfg.analysis.flowSlicePlane)) cfg.analysis.flowSlicePlane = 'horizontal';
    cfg.analysis.flowSliceHeight = clamp(num(cfg.analysis.flowSliceHeight, 8), 0.5, cfg.world.ceiling);
    cfg.analysis.flowSliceSpan = clamp(num(cfg.analysis.flowSliceSpan, 36), 12, Math.max(20, Math.min(cfg.world.halfWidth * 2, cfg.world.halfDepth * 2)));
    cfg.camera.distance = clamp(cfg.camera.distance, 0.08, 140);
    cfg.camera.pitch = clamp(cfg.camera.pitch, THREE.MathUtils.degToRad(2), THREE.MathUtils.degToRad(88));
    cfg.camera.fov = clamp(cfg.camera.fov, 25, 100);
    cfg.camera.lag = clamp(cfg.camera.lag, 0.01, 0.4);
    if (!S.hasSolver(cfg.solverKey)) cfg.solverKey = 'sandbox';
    if (!cfg.objectScale) cfg.objectScale = { x: 1, y: 1, z: 1 };
    var minScale = LIMITS.objScale ? LIMITS.objScale.min : 0.35;
    var maxScale = LIMITS.objScale ? LIMITS.objScale.max : 3.5;
    cfg.objectScale.x = clamp(num(cfg.objectScale.x, 1), minScale, maxScale);
    cfg.objectScale.y = clamp(num(cfg.objectScale.y, 1), minScale, maxScale);
    cfg.objectScale.z = clamp(num(cfg.objectScale.z, 1), minScale, maxScale);
    return cfg;
  }

  var tmpA = new V3();
  var tmpB = new V3();
  var tmpC = new V3();
  var defaultSolver = S.getSolver('sandbox');

  var app = {
    solver: defaultSolver,
    cfg: defaultSolver.makeConfigFromPreset('baseline'),
    currentPresetName: 'baseline',
    savedScenarios: [],
    normalizeScenario: normalizeScenario,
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
      experiment: {
        variable: 'wind_speed',
        start: 0,
        end: 40,
        steps: 9,
        rows: [],
        baseScenario: null,
        objectKey: '',
        objectLabel: '',
        surfaceKey: '',
        windMode: '',
        savedRuns: [],
        selectedSavedId: '',
        comparison: null,
        dirty: false
      },
      playback: {
        frames: [],
        count: 0,
        active: false,
        playing: false,
        frameIndex: -1,
        cursorTime: 0,
        lastCaptureTime: -1
      }
    },
    render: {
      mainEl: $('main'),
      scene: null,
      camera: null,
      renderer: null,
      lights: {},
      objectPivot: null,
      activeModel: null,
      groundGroup: null,
      groundMat: null,
      groundOverlayMat: null,
      chamberGroup: null,
      chamberLines: null,
      trailGeo: null,
      trailLine: null,
      trailPos: null,
      trailCol: null,
      compareGeo: null,
      compareLine: null,
      comparePos: null,
      particleGeo: null,
      particleMat: null,
      particlePoints: null,
      particlePositions: null,
      particles: [],
      arrows: {},
      arrowState: {
        drag: { tip: new V3(), visible: false },
        lift: { tip: new V3(), visible: false },
        grav: { tip: new V3(), visible: false },
        vel: { tip: new V3(), visible: false },
        magnus: { tip: new V3(), visible: false },
        spin: { tip: new V3(), visible: false }
      },
      rulerGeo: null,
      rulerLine: null,
      rulerPositions: new Float32Array(6),
      heightGeo: null,
      heightLine: null,
      heightPositions: new Float32Array(6),
      impactGroup: null,
      flowProbeGeo: null,
      flowProbeLine: null,
      flowProbePositions: new Float32Array(49 * 6),
      flowProbeColors: new Float32Array(49 * 6),
      flowProbeTipGeo: null,
      flowProbeTips: null,
      flowProbeTipPositions: new Float32Array(49 * 3),
      flowProbeTipColors: new Float32Array(49 * 3),
      flowProbeStats: {
        active: false,
        sampleCount: 0,
        planeKey: 'horizontal',
        planeLabel: D.FLOW_SLICE_PLANES.horizontal.label,
        projected: false,
        fixedAxis: 'y',
        fixedValue: 0,
        height: 0,
        span: 0,
        sectionHeight: 0,
        meanSpeed: 0,
        peakSpeed: 0,
        sampledMeanSpeed: 0,
        sampledPeakSpeed: 0,
        anchorX: 0,
        anchorZ: 0
      },
      lastImpactStamp: '',
      bodyWind: new V3(),
      focus: new V3(0, 2, 0),
      target: new V3(0, 2, 0),
      pan: new V3(0, 2, 0),
      forward: new V3(),
      right: new V3(),
      viewDir: new V3(),
      anchor: new V3(),
      dragMode: null,
      activePointerId: null,
      dragPos: { x: 0, y: 0 },
      keysDown: new Set(),
      lastTs: 0,
      lastDt: 1 / 60,
      dirty: true,
      contextLost: false,
      disposed: false,
      rafId: null
    },
    ui: null
  };

  function bindSolver(solverKey) {
    var solver = S.getSolver(solverKey);
    app.solver = solver;
    if (app.cfg) app.cfg.solverKey = solver.key;
    return solver;
  }

  function setSolver(solverKey) {
    bindSolver(solverKey);
    resetObject();
  }

  function displayBody() {
    var frame = app.getDisplayFrame ? app.getDisplayFrame() : null;
    return frame ? frame.body : app.state.body;
  }

  function displayTime() {
    var frame = app.getDisplayFrame ? app.getDisplayFrame() : null;
    return frame ? frame.time : app.state.time;
  }

  function displayImpacts() {
    return app.getDisplayImpacts ? app.getDisplayImpacts() : app.state.impacts;
  }

  function currentDef() {
    return app.solver.resolveObjectDef(app.cfg.objKey, app.cfg);
  }

  W.attach(app, {
    clamp: clamp,
    deepClone: deepClone,
    sweepFields: SWEEP_FIELDS,
    currentDef: currentDef,
    applyScenario: function (s) { applyScenario(s); },
    playbackMaxFrames: PLAYBACK_MAX_FRAMES,
    syncExperimentPanel: function () {
      if (UI.syncExperimentPanel) UI.syncExperimentPanel(app);
    }
  });

  app.ui = {
    graphCanvas: $('graphCanvas'),
    graphPanel: $('graphPanel'),
    validationReport: $('validationReport'),
    validationPill: $('validationPill'),
    rulerLabel: $('rulerLabel'),
    forceLabels: {
      drag: $('forceLabelDrag'),
      lift: $('forceLabelLift'),
      grav: $('forceLabelGrav'),
      vel: $('forceLabelVel'),
      magnus: $('forceLabelMagnus'),
      spin: $('forceLabelSpin')
    }
  };

  Scene.install(app, {
    displayBody: displayBody,
    displayImpacts: displayImpacts,
    currentDef: currentDef
  });

  function applyScenario(source) {
    app.cfg = normalizeScenario(source);
    bindSolver(app.cfg.solverKey);
    app.state.paused = false;
    app.render.pan.set(0, 0, 0);
    app.markExperimentDirty();
    app.resetPlaybackState();
    app.setObjectVisual();
    app.refreshSurface();
    app.updateChamber();
    app.updateFov();
    app.solver.resetSimulationState(app);
    if (app.resetEnvironmentRipples) app.resetEnvironmentRipples();
    app.capturePlaybackFrame(true);
    if (app.syncCameraFromConfig) app.syncCameraFromConfig(true);
    app.setParticleSize();
    app.initParticles();
    app.syncCameraInputs();
    UI.syncScenarioControls(app);
    UI.updateStaticPanels(app);
    UI.updateDynamicPanels(app);
    UI.syncStatus(app);
    app.render.dirty = true;
  }

  function applyPreset(name) {
    if (!D.PRESETS[name]) return;
    app.currentPresetName = name;
    applyScenario(D.PRESETS[name]);
  }

  function resetObject(autoFrameKind) {
    app.markExperimentDirty();
    app.resetPlaybackState();
    app.solver.resetSimulationState(app);
    if (app.resetEnvironmentRipples) app.resetEnvironmentRipples();
    app.capturePlaybackFrame(true);
    app.setObjectVisual();
    if (autoFrameKind && app.frameCamera) {
      app.frameCamera(autoFrameKind, false);
    } else if (app.syncCameraFromConfig) {
      app.syncCameraFromConfig(false);
    }
    UI.updateStaticPanels(app);
    UI.updateDynamicPanels(app);
    UI.syncStatus(app);
    app.render.dirty = true;
  }

  function updateObjectScale() {
    if (app.state.playback.active) app.exitPlayback();
    app.markExperimentDirty();
    var body = app.state.body;
    var def = currentDef();
    app.setObjectVisual();
    if (body) {
      body.supportY = app.solver.supportExtentAlong(def, body.q, tmpA.set(0, 1, 0));
      if (body.pos.y < body.supportY) body.pos.y = body.supportY;
      if (app.cfg.world.collision) {
        var ex = app.solver.supportExtentAlong(def, body.q, tmpB.set(1, 0, 0));
        var ez = app.solver.supportExtentAlong(def, body.q, tmpC.set(0, 0, 1));
        body.pos.x = clamp(body.pos.x, -app.cfg.world.halfWidth + ex, app.cfg.world.halfWidth - ex);
        body.pos.z = clamp(body.pos.z, -app.cfg.world.halfDepth + ez, app.cfg.world.halfDepth - ez);
        body.pos.y = Math.min(body.pos.y, app.cfg.world.ceiling - body.supportY);
      }
    }
    UI.syncGeometryControls(app);
    UI.updateStaticPanels(app);
    UI.updateDynamicPanels(app);
    app.render.dirty = true;
  }

  function startValidation(caseId) {
    if (!app.solver || typeof app.solver.startValidation !== 'function') return false;
    app.currentPresetName = '';
    if (!app.solver.startValidation(app, caseId)) return false;
    app.markExperimentDirty();
    UI.syncScenarioControls(app);
    UI.updateStaticPanels(app);
    UI.updateDynamicPanels(app);
    UI.syncStatus(app);
    UI.syncValidationUi(app, displayTime());
    app.render.dirty = true;
    return true;
  }

  function togglePause() {
    if (app.state.playback.active) {
      app.exitPlayback();
      app.state.paused = false;
      UI.syncStatus(app);
      app.render.dirty = true;
      return;
    }
    app.state.paused = !app.state.paused;
    UI.syncStatus(app);
    app.render.dirty = true;
  }

  function toggleCamFollow() {
    var nextMode = app.cfg.camera.follow ? 'free' : 'orbit';
    if (app.setCameraMode) {
      app.setCameraMode(nextMode);
    } else {
      app.cfg.camera.follow = !app.cfg.camera.follow;
      app.cfg.camera.mode = nextMode;
      UI.setToggle($('tCamFollow'), app.cfg.camera.follow);
      app.syncCameraInputs();
    }
  }

  function toggleEnv(key) {
    if (!(key in app.cfg.env)) return;
    app.cfg.env[key] = !app.cfg.env[key];
    app.markExperimentDirty();
    var idMap = { grav: 'tGrav', part: 'tPart', trail: 'tTrail', bounce: 'tBounce', force: 'tForce', magnus: 'tMagnus', rotation: 'tRotation', reCd: 'tReCd', spinViz: 'tSpinViz' };
    UI.setToggle($(idMap[key]), app.cfg.env[key]);
    if (key === 'trail' && !app.cfg.env.trail) {
      app.state.currentTrail = [];
      app.render.trailGeo.setDrawRange(0, 0);
    }
    app.render.dirty = true;
  }

  function clearTelemetry() {
    app.state.telemetry = [];
    app.state.lastTelemetry = -1;
    app.state.forceHistory = [];
    app.resetPlaybackState();
    $('tcount').textContent = '0 data points recorded';
    app.render.dirty = true;
  }

  function downloadCSV() {
    if (!app.state.telemetry.length) {
      toast('Run the simulation first to record telemetry.', 'warn');
      return;
    }
    var keys = Object.keys(app.state.telemetry[0]);
    var header = keys.map(csvCell).join(',');
    var rows = app.state.telemetry.map(function (row) {
      return keys.map(function (k) { return csvCell(row[k]); }).join(',');
    });
    var blob = new Blob([
      '# WindSim 3D Telemetry Export\n# ' + new Date().toISOString() + '\n# Units: SI\n' + header + '\n' + rows.join('\n')
    ], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'windsim3d_' + app.cfg.objKey + '_' + Date.now() + '.csv';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('Exported telemetry CSV.', 'ok');
  }

  var lastFrameKind = 'flight';

  function resetCamera(fullReset) {
    if (fullReset) {
      app.cfg.camera.mode = 'orbit';
      app.cfg.camera.follow = true;
      app.cfg.camera.yaw = THREE.MathUtils.degToRad(-32);
      app.cfg.camera.pitch = THREE.MathUtils.degToRad(22);
      app.cfg.camera.fov = 50;
      app.cfg.camera.lag = 0.08;
      if (app.setCameraMode) app.setCameraMode('orbit');
      if (app.syncCameraFromConfig) app.syncCameraFromConfig(false);
      if (app.frameCamera) app.frameCamera('flight', false);
    } else {
      if (app.syncCameraFromConfig) app.syncCameraFromConfig(true);
    }
    app.updateFov();
    app.syncCameraInputs();
    app.render.dirty = true;
  }

  var cleanupFns = [];
  function listen(target, eventName, handler, opts) {
    if (!target) return;
    target.addEventListener(eventName, handler, opts);
    cleanupFns.push(function () { target.removeEventListener(eventName, handler, opts); });
  }

  var CAMERA_FLY_KEYS = {
    KeyW: true, KeyA: true, KeyS: true, KeyD: true,
    KeyQ: true, KeyE: true, ShiftLeft: true, ShiftRight: true,
    Equal: true, Minus: true, NumpadAdd: true, NumpadSubtract: true
  };

  function installInput() {
    var canvas = app.render.renderer.domElement;
    var pointers = new Map();
    var pinchState = { dist: 0, midX: 0, midY: 0 };

    function setDraggingFlag(active) {
      if (app.render.camCtrl) app.render.camCtrl.isDragging = !!active;
    }

    function updatePinchRef() {
      if (pointers.size < 2) return;
      var it = pointers.values();
      var p1 = it.next().value;
      var p2 = it.next().value;
      pinchState.dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      pinchState.midX = (p1.x + p2.x) * 0.5;
      pinchState.midY = (p1.y + p2.y) * 0.5;
    }

    function stopDrag(ev) {
      if (ev) pointers.delete(ev.pointerId);
      else pointers.clear();
      if (pointers.size === 0) {
        app.render.dragMode = null;
        app.render.activePointerId = null;
        setDraggingFlag(false);
      } else if (pointers.size === 1) {
        var remaining = pointers.entries().next().value;
        app.render.activePointerId = remaining[0];
        app.render.dragMode = 'orbit';
        app.render.dragPos.x = remaining[1].x;
        app.render.dragPos.y = remaining[1].y;
      }
    }

    listen(canvas, 'contextmenu', function (event) { event.preventDefault(); });

    listen(canvas, 'mousedown', function (event) {
      // Suppress middle-click autoscroll icon on Windows/Linux
      if (event.button === 1) event.preventDefault();
    });

    listen(canvas, 'dblclick', function () {
      lastFrameKind = lastFrameKind === 'inspect' ? 'flight' : 'inspect';
      if (app.frameCamera) app.frameCamera(lastFrameKind, false);
    });

    listen(canvas, 'pointerdown', function (event) {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (canvas.setPointerCapture) {
        try { canvas.setPointerCapture(event.pointerId); } catch (_e) {}
      }
      setDraggingFlag(true);
      if (pointers.size === 1) {
        app.render.activePointerId = event.pointerId;
        app.render.dragMode = (event.shiftKey || event.button === 2 || event.button === 1) ? 'pan' : 'orbit';
        app.render.dragPos.x = event.clientX;
        app.render.dragPos.y = event.clientY;
      } else if (pointers.size === 2) {
        app.render.dragMode = 'pinch';
        updatePinchRef();
      }
    });

    listen(canvas, 'pointermove', function (event) {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (pointers.size >= 2) {
        var it = pointers.values();
        var p1 = it.next().value;
        var p2 = it.next().value;
        var newDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        var newMidX = (p1.x + p2.x) * 0.5;
        var newMidY = (p1.y + p2.y) * 0.5;
        if (pinchState.dist > 4 && newDist > 4) {
          var ratio = pinchState.dist / newDist;
          if (app.zoomCamera) app.zoomCamera(Math.log(ratio) * 680, 0);
        }
        var mdx = newMidX - pinchState.midX;
        var mdy = newMidY - pinchState.midY;
        if (Math.abs(mdx) + Math.abs(mdy) > 0.2 && app.panCamera) {
          app.panCamera(mdx, mdy);
        }
        pinchState.dist = newDist;
        pinchState.midX = newMidX;
        pinchState.midY = newMidY;
        app.render.dirty = true;
        return;
      }

      if (!app.render.dragMode || event.pointerId !== app.render.activePointerId) return;
      var dx = event.clientX - app.render.dragPos.x;
      var dy = event.clientY - app.render.dragPos.y;
      app.render.dragPos.x = event.clientX;
      app.render.dragPos.y = event.clientY;
      if (app.render.dragMode === 'orbit') {
        if (app.orbitCamera) app.orbitCamera(dx, dy);
      } else if (app.render.dragMode === 'pan') {
        app.panCamera(dx, dy);
      }
      app.render.dirty = true;
    });

    listen(canvas, 'pointerup', stopDrag);
    listen(canvas, 'pointercancel', stopDrag);
    listen(window, 'blur', function () {
      pointers.clear();
      app.render.dragMode = null;
      app.render.activePointerId = null;
      setDraggingFlag(false);
      app.render.keysDown.clear();
    });

    listen(canvas, 'wheel', function (event) {
      if (app.zoomCamera) {
        app.zoomCamera(event.deltaY, event.deltaMode);
      }
      app.render.dirty = true;
      event.preventDefault();
    }, { passive: false });

    listen(window, 'resize', app.resizeRenderer);
    if (window.ResizeObserver) {
      app.render.mainResizeObserver = new window.ResizeObserver(app.resizeRenderer);
      app.render.mainResizeObserver.observe(app.render.mainEl);
    }

    var MODE_HOTKEYS = {
      Digit1: 'orbit',
      Digit2: 'chase',
      Digit3: 'track',
      Digit4: 'arc',
      Digit5: 'free'
    };

    listen(document, 'keydown', function (event) {
      var target = event.target;
      var tag = target && target.tagName;
      if (event.ctrlKey || event.metaKey || event.altKey ||
        (target && (target.isContentEditable || /^(INPUT|SELECT|TEXTAREA|BUTTON|A|SUMMARY)$/.test(tag) || (target.closest && target.closest('[role="button"],[role="switch"]'))))) {
        return;
      }
      if (event.code === 'Space') {
        if (event.repeat) return;
        event.preventDefault();
        togglePause();
        return;
      }
      if (app.state.playback.active && event.code === 'ArrowLeft') {
        event.preventDefault();
        app.stepPlayback(-1);
        app.render.dirty = true;
        return;
      }
      if (app.state.playback.active && event.code === 'ArrowRight') {
        event.preventDefault();
        app.stepPlayback(1);
        app.render.dirty = true;
        return;
      }
      if (app.state.playback.active && event.code === 'Escape') {
        event.preventDefault();
        app.exitPlayback();
        UI.syncStatus(app);
        app.render.dirty = true;
        return;
      }
      if (event.code === 'KeyR') {
        resetObject();
        return;
      }
      if (event.code === 'KeyF') {
        if (event.repeat) return;
        event.preventDefault();
        lastFrameKind = lastFrameKind === 'inspect' ? 'flight' : 'inspect';
        if (app.frameCamera) app.frameCamera(lastFrameKind, false);
        return;
      }
      if (event.code === 'KeyC') {
        if (event.repeat) return;
        event.preventDefault();
        var modes = (root.WindSimCamera && root.WindSimCamera.MODES) || ['orbit', 'chase', 'track', 'arc', 'free'];
        var idx = modes.indexOf(app.cfg.camera.mode || 'orbit');
        var next = modes[(idx + 1) % modes.length];
        if (app.setCameraMode) app.setCameraMode(next);
        return;
      }
      if (event.code === 'Digit0') {
        if (event.repeat) return;
        event.preventDefault();
        resetCamera(true);
        return;
      }
      if (MODE_HOTKEYS[event.code]) {
        if (event.repeat) return;
        event.preventDefault();
        if (app.setCameraMode) app.setCameraMode(MODE_HOTKEYS[event.code]);
        return;
      }
      if (CAMERA_FLY_KEYS[event.code]) {
        app.render.keysDown.add(event.code);
        app.render.dirty = true;
      }
    });

    listen(document, 'keyup', function (event) {
      app.render.keysDown.delete(event.code);
    });

    listen(document, 'visibilitychange', function () {
      if (!document.hidden) {
        app.render.lastTs = 0;
        app.render.dirty = true;
      }
    });
  }

  function loop(ts) {
    if (app.render.disposed) return;
    app.render.rafId = requestAnimationFrame(loop);

    if (document.hidden || app.render.contextLost) return;

    if (!app.render.lastTs) app.render.lastTs = ts;
    var dt = Math.min((ts - app.render.lastTs) / 1000, 0.05);
    app.render.lastTs = ts;
    app.render.lastDt = dt;

    var hasKeys = app.render.keysDown.size > 0;
    if (hasKeys) {
      app.updateCameraKeys(dt);
      app.render.dirty = true;
    }

    var isSimRunning = !app.state.paused && dt > 0;
    var isPlaybackPlaying = app.state.playback.active && app.state.playback.playing;
    var isSettling = !!(app.isCameraSettling && app.isCameraSettling());

    if (!isSimRunning && !isPlaybackPlaying && !isSettling && !app.render.dirty) {
      return;
    }

    if (isSimRunning) {
      app.solver.step(app, dt);
      app.capturePlaybackFrame(false);
      app.updateParticles(dt);
    } else if (isPlaybackPlaying) {
      app.updatePlayback(dt);
    }

    // Order guaranteed: commit THIS frame's camera matrix BEFORE projecting ruler/force/halo HUD labels!
    app.positionCamera(dt);
    app.refreshScene(dt);
    app.updateLighting();
    app.refreshForceLabels();
    UI.updateDynamicPanels(app);
    UI.drawGraph(app);
    UI.syncPlaybackControls(app);
    if (UI.syncFlowProbeInfo) UI.syncFlowProbeInfo(app);
    UI.syncValidationUi(app, displayTime());
    UI.syncStatus(app);
    if (app.render.pipeline) {
      app.render.pipeline.render();
    } else {
      app.render.renderer.render(app.render.scene, app.render.camera);
    }
    // Keep rendering smoothly while paused until camera springs finish settling!
    app.render.dirty = !!(app.isCameraSettling && app.isCameraSettling());
  }

  function dispose() {
    if (app.render.disposed) return;
    app.render.disposed = true;
    if (app.render.rafId !== null) {
      cancelAnimationFrame(app.render.rafId);
      app.render.rafId = null;
    }
    cleanupFns.forEach(function (fn) { fn(); });
    cleanupFns.length = 0;
    if (app.render.mainResizeObserver) {
      app.render.mainResizeObserver.disconnect();
      app.render.mainResizeObserver = null;
    }
    if (UI.dispose) UI.dispose(app);
    if (app.disposeScene) app.disposeScene();
  }

  function getScenarioSnapshot() {
    return app.solver.defaultScenarioSnapshot(app);
  }

  function getSavedScenarioList() {
    return deepClone(app.savedScenarios || []);
  }

  function loadSavedScenario(name) {
    var entry = (app.savedScenarios || []).find(function (item) {
      return item && item.name === name && item.scenario;
    });
    if (!entry) return false;
    app.currentPresetName = '';
    applyScenario(entry.scenario);
    return true;
  }

  function setPausedState(paused) {
    app.state.paused = !!paused;
    UI.syncStatus(app);
    app.render.dirty = true;
  }

  app.resetObject = resetObject;
  app.applyPreset = applyPreset;
  app.applyScenario = applyScenario;
  app.startValidation = startValidation;
  app.updateObjectScale = updateObjectScale;
  app.getScenarioSnapshot = getScenarioSnapshot;
  app.getSavedScenarioList = getSavedScenarioList;
  app.loadSavedScenario = loadSavedScenario;
  app.setPausedState = setPausedState;
  app.resetCamera = resetCamera;
  app.setSolver = setSolver;
  app.toggleEnv = toggleEnv;
  app.toggleCamFollow = toggleCamFollow;
  app.togglePause = togglePause;
  app.downloadCSV = downloadCSV;
  app.clearTelemetry = clearTelemetry;
  app.dispose = dispose;

  UI.install(app);
  installInput();
  applyPreset('baseline');
  resetCamera(false);

  if (root.WindSimTransition && typeof root.WindSimTransition.playArrival === 'function') {
    root.WindSimTransition.playArrival();
  }

  root.WindSimApp = app;
  app.render.rafId = requestAnimationFrame(loop);
}(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self)));
