(function (root) {
  'use strict';

  var CASE_PRESETS = {
    sphere_quick: {
      label: 'Sphere in Wind (Quick)',
      desc: 'Classic bluff-body drag benchmark on a 0.6 m sphere with 32³ fast voxelization and open tunnel boundaries.',
      mesh: 'sphere',
      domain: { x: 6, y: 6, z: 6 },
      gridTier: 32,
      inletSpeed: 0.08,
      inletDir: '+x',
      tau: 0.60,
      mode: 'laminar',
      stepsPerFrame: 8,
      targetIter: 600,
      uPhysical: 10.0,
      fluid: 'air'
    },
    airfoil_lift: {
      label: 'NACA 0012 Airfoil (10° Lift)',
      desc: 'Symmetric NACA 0012 wing pitched at 10° angle of attack to resolve lift (Cl) and pressure distribution.',
      mesh: 'airfoil',
      domain: { x: 8, y: 6, z: 4 },
      gridTier: 64,
      inletSpeed: 0.08,
      inletDir: '+x',
      tau: 0.58,
      mode: 'laminar',
      stepsPerFrame: 6,
      targetIter: 1200,
      uPhysical: 12.0,
      fluid: 'air'
    },
    cube_bluff: {
      label: 'Cube Bluff Body',
      desc: 'Sharp-edged 1.0 m cube producing separated wake and stagnation pressure on the windward face.',
      mesh: 'cube',
      domain: { x: 6, y: 6, z: 6 },
      gridTier: 64,
      inletSpeed: 0.08,
      inletDir: '+x',
      tau: 0.60,
      mode: 'laminar',
      stepsPerFrame: 6,
      targetIter: 1200,
      uPhysical: 10.0,
      fluid: 'air'
    },
    cylinder_wake: {
      label: 'Cylinder Vortex Wake',
      desc: 'Vertical cylinder in crossflow with Smagorinsky LES enabled to capture unsteady wake shedding.',
      mesh: 'cylinder',
      domain: { x: 8, y: 6, z: 6 },
      gridTier: 64,
      inletSpeed: 0.09,
      inletDir: '+x',
      tau: 0.56,
      mode: 'les',
      stepsPerFrame: 6,
      targetIter: 1400,
      uPhysical: 15.0,
      fluid: 'air'
    },
    ahmed_car: {
      label: 'Ahmed Body (Car)',
      desc: 'Simplified automotive fastback body with a 25° rear slant for road-vehicle wake and drag studies.',
      mesh: 'car',
      domain: { x: 8, y: 4, z: 4 },
      gridTier: 64,
      inletSpeed: 0.08,
      inletDir: '+x',
      tau: 0.58,
      mode: 'les',
      stepsPerFrame: 6,
      targetIter: 1200,
      uPhysical: 20.0,
      fluid: 'air'
    }
  };

  function createInitialResults() {
    return {
      drag: null,
      lift: null,
      side: null,
      rawDrag: null,
      rawLift: null,
      rawSide: null,
      cd: null,
      cl: null,
      cs: null,
      refArea: 0,
      areaMethod: 'none',
      dynamicPressure: 0,
      charLengthPhys: 0,
      charLengthLat: 0,
      maxVel: null,
      massError: null
    };
  }

  var state = {
    gpuReady: false,
    gpuError: '',
    executionTier: 'detecting',
    supportsKernel: false,
    scene: null,
    camera: null,
    renderer: null,
    orbitControls: null,
    controls: {
      yaw: -0.4, pitch: 0.45, distance: 8.5,
      target: { x: 0, y: 0, z: 0 },
      dragging: false, lastX: 0, lastY: 0, fov: 48
    },
    solver: {
      running: false,
      paused: false,
      iteration: 0,
      gridTier: 64,
      gridX: 64,
      gridY: 64,
      gridZ: 64,
      tau: 0.60,
      inletSpeed: 0.08,
      inletDir: '+x',
      mode: 'laminar',
      smagorinskyCs: 0.12,
      stepsPerFrame: 6,
      targetIter: 1200,
      uPhysical: 10.0,
      fluid: 'air',
      rhoPhysical: 1.225,
      nuPhysical: 1.5e-5,
      divergenceHalt: false
    },
    workflow: {
      geometry: false,
      domain: false,
      boundary: false,
      solver: false,
      run: false,
      inspect: false
    },
    domain: { x: 6, y: 6, z: 6 },
    domainVisuals: { group: null },
    mesh: {
      active: 'sphere',
      customName: '',
      customData: null,
      object: null,
      wireframe: null,
      voxelPoints: null
    },
    viz: {
      post: null,
      mode: 'solid',
      field: 'pressure',
      colormap: 'viridis',
      sliceAxis: 'x',
      slicePos: 0,
      sliceMesh: null,
      streamlineSeeds: 64,
      streamlineSteps: 240,
      streamlineLines: null,
      autoRange: true,
      range: { min: -0.005, max: 0.005 },
      showGeo: true,
      needsUpdate: false,
      _lastSolverHash: null
    },
    results: createInitialResults(),
    convHistory: [],
    lastDiag: null,
    lastDiagEpoch: -1,
    latestFields: null,
    workerBusy: false,
    solverEpoch: 0,
    lastTs: 0,
    fpsFrames: 0,
    fpsAccum: 0,
    fpsValue: 0,
    frameCount: 0,
    voxelMask: null,
    voxelHash: '',
    solverKernel: null,
    obs: null,
    runId: '',
    hardware: { cpuCores: 0, memoryGB: 0, gpuReady: false, rendererTier: 'detecting', storage: null },
    regime: null,
    capability: {
      recommendedGrid: '64³',
      maxSafeGrid: '64³',
      solverModeAdvice: '',
      coefficientSupport: '',
      warnings: [],
      canRun: true
    },
    diagnosticMode: false,
    isSaving: false,
    _pendingSession: null
  };

  function $(id) { return document.getElementById(id); }
  function setText(id, txt) { var el = (typeof id === 'string') ? $(id) : id; if (el) el.textContent = txt; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function setDisabled(el, disabled) {
    if (typeof el === 'string') el = $(el);
    if (!el) return;
    el.disabled = !!disabled;
    el.classList.toggle('is-disabled', !!disabled);
  }
  function fmtNum(val, decimals) {
    if (val === null || val === undefined || !Number.isFinite(val)) return '—';
    var threshold = 0.5 * Math.pow(10, -decimals);
    var clean = Math.abs(val) < threshold ? 0 : val;
    return clean.toFixed(decimals);
  }
  function formatDomainSummary() { return state.domain.x.toFixed(1) + '×' + state.domain.y.toFixed(1) + '×' + state.domain.z.toFixed(1); }
  function formatDomainViewport() { return state.domain.x.toFixed(1) + ' × ' + state.domain.y.toFixed(1) + ' × ' + state.domain.z.toFixed(1) + ' m'; }

  function toast(msg, type) {
    if (root.WindSimUtils && typeof root.WindSimUtils.showToast === 'function') {
      root.WindSimUtils.showToast(msg, type || 'info', 3400);
    }
  }

  function logValidation(msg, type) {
    var log = $('validation-log');
    if (!log) return;
    var entry = document.createElement('div');
    entry.className = 'cfd-log-entry';
    var tag = document.createElement('span');
    var kind = type === 'error' ? 'err' : (type === 'warning' ? 'warn' : (type === 'success' ? 'ok' : 'info'));
    tag.className = 'cfd-log-tag cfd-log-tag--' + kind;
    tag.textContent = type === 'error' ? '[ERR]' : (type === 'warning' ? '[WARN]' : (type === 'success' ? '[OK]' : '[INFO]'));
    entry.appendChild(tag);
    entry.appendChild(document.createTextNode(' ' + new Date().toLocaleTimeString() + ' ' + msg));
    log.appendChild(entry);
    while (log.children.length > 150) {
      log.removeChild(log.firstElementChild);
    }
    log.scrollTop = log.scrollHeight;
  }

  function disposeObject3D(obj) {
    if (!obj) return;
    obj.traverse(function (child) {
      if (child.userData && child.userData.texture) {
        child.userData.texture.dispose();
        child.userData.texture = null;
      }
      if (child.geometry) {
        child.geometry.dispose();
      }
      if (child.material) {
        var mats = Array.isArray(child.material) ? child.material : [child.material];
        mats.forEach(function (m) {
          ['map', 'normalMap', 'roughnessMap', 'metalnessMap'].forEach(function (slot) {
            if (m[slot] && (!m[slot].userData || !m[slot].userData.cachedTexture) && typeof m[slot].dispose === 'function') {
              m[slot].dispose();
            }
          });
          m.dispose();
        });
      }
    });
  }

  // --- Worker + Main-Thread Fallback Bridge ---
  class SolverClient {
    constructor() {
      this.worker = null;
      this.useWorker = false;
      this.reqId = 0;
      this.pending = new Map();
      this.localSolver = null;
      this._initWorker();
    }

    _initWorker() {
      if (typeof Worker === 'undefined') return;
      if (typeof location !== 'undefined' && location.protocol === 'file:') return;
      try {
        this.worker = new Worker('../src/cfd/worker.js');
        this.worker.onmessage = (ev) => {
          var data = ev.data || {};
          var item = this.pending.get(data.id);
          if (!item) return;
          this.pending.delete(data.id);
          if (data.ok) item.resolve(data);
          else item.reject(new Error(data.error || 'Worker error'));
        };
        this.worker.onerror = () => {
          this._fallbackToLocal('Web Worker execution error; falling back to main-thread solver.');
        };
        this.useWorker = true;
      } catch (_err) {
        this.useWorker = false;
        this.worker = null;
      }
    }

    _fallbackToLocal(reason) {
      this.useWorker = false;
      if (this.worker) {
        this.worker.terminate();
        this.worker = null;
      }
      this.pending.forEach((p) => p.reject(new Error(reason)));
      this.pending.clear();
      setText('r-kernel', 'CPU LBM Fallback (Main Thread)');
    }

    _call(type, payload, transfer) {
      if (!this.useWorker || !this.worker) {
        return Promise.reject(new Error('Worker unavailable'));
      }
      var id = ++this.reqId;
      return new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        try {
          this.worker.postMessage({ id, type, payload }, transfer || []);
        } catch (err) {
          this.pending.delete(id);
          reject(err);
        }
      });
    }

    async voxelize(positions, indices, resolution, gridAABB, direction, meshType) {
      if (this.useWorker) {
        try {
          var posCopy = new Float32Array(positions);
          var idxCopy = new Int32Array(indices);
          return await this._call(
            'voxelize',
            { positions: posCopy, indices: idxCopy, resolution, gridAABB, direction, meshType },
            [posCopy.buffer, idxCopy.buffer]
          );
        } catch (_err) {
          this._fallbackToLocal('Worker voxelization unavailable; running on main thread.');
        }
      }
      var start = performance.now();
      var mesh = new WindSimGeometry.TriMesh(positions, indices);
      var report = mesh.validate();
      if (!report.success) return { report, mask: null, voxelHash: '', meta: null, elapsedMs: 0 };
      var voxelizer = new WindSimGeometry.Voxelizer(mesh, resolution, gridAABB);
      var mask = await voxelizer.voxelize();
      var voxelHash = await voxelizer.generateHash(mask, { res: resolution, aabb: gridAABB });
      var meta = WindSimCoefficients.CoefficientCalculator.computeGeometryMetadata(
        mask,
        resolution,
        [gridAABB.max[0] - gridAABB.min[0], gridAABB.max[1] - gridAABB.min[1], gridAABB.max[2] - gridAABB.min[2]],
        direction,
        meshType
      );
      return { report, mask, voxelHash, meta, elapsedMs: performance.now() - start };
    }

    async initSolver(domainSize, resolution, config, mask) {
      if (this.useWorker) {
        try {
          var maskCopy = mask ? new Uint8Array(mask) : null;
          return await this._call(
            'init',
            { domainSize, resolution, config, mask: maskCopy },
            maskCopy ? [maskCopy.buffer] : []
          );
        } catch (_err) {
          this._fallbackToLocal('Worker solver init unavailable; using main thread.');
        }
      }
      this.localSolver = new WindSimSolver.LBMSolver();
      this.localSolver.init(domainSize, resolution, config, mask);
      this.localSolver.setBoundaryConditions([{ type: 'inlet', dir: config.inletDir, speed: config.inletSpeed }]);
      return { diagnostics: this.localSolver.getDiagnostics() };
    }

    async loadSnapshot(snapshot) {
      if (this.useWorker) {
        try {
          var snapCopy = {
            ...snapshot,
            f: snapshot.f ? new Float32Array(snapshot.f) : null,
            mask: snapshot.mask ? new Uint8Array(snapshot.mask) : null
          };
          var transfer = [];
          if (snapCopy.f) transfer.push(snapCopy.f.buffer);
          if (snapCopy.mask) transfer.push(snapCopy.mask.buffer);
          return await this._call('loadSnapshot', { snapshot: snapCopy }, transfer);
        } catch (_err) {
          this._fallbackToLocal('Worker snapshot load failed; using main thread.');
        }
      }
      this.localSolver = new WindSimSolver.LBMSolver();
      this.localSolver.loadStateSnapshot(snapshot);
      return { diagnostics: this.localSolver.getDiagnostics() };
    }

    async step(numSubSteps, includeFields) {
      if (this.useWorker) {
        return this._call('step', { numSubSteps, includeFields });
      }
      if (!this.localSolver) throw new Error('Solver not initialized');
      var stepResult = this.localSolver.step(numSubSteps);
      var diagnostics = this.localSolver.getDiagnostics();
      var fields = includeFields ? this.localSolver.getFieldBuffers() : null;
      return { stepResult, diagnostics, fields };
    }

    async getFields() {
      if (this.useWorker) {
        var res = await this._call('getFields', {});
        return res.fields;
      }
      return this.localSolver ? this.localSolver.getFieldBuffers() : null;
    }

    async getSnapshot() {
      if (this.useWorker) {
        var res = await this._call('getSnapshot', {});
        return res.snapshot;
      }
      return this.localSolver ? this.localSolver.getStateSnapshot() : null;
    }

    async getBufferHash() {
      if (this.useWorker) {
        var res = await this._call('getBufferHash', {});
        return res.hash;
      }
      return this.localSolver ? this.localSolver.getBufferHash() : '';
    }

    async reset() {
      if (this.useWorker) {
        try { await this._call('reset', {}); } catch (_err) {}
      }
      if (this.localSolver) {
        this.localSolver.reset();
        this.localSolver = null;
      }
    }
  }

  function currentSolverGrid() {
    return [state.solver.gridX, state.solver.gridY, state.solver.gridZ];
  }

  function recomputeIsotropicGrid() {
    if (!root.WindSimCoefficients) return;
    var res = WindSimCoefficients.CoefficientCalculator.computeIsotropicGrid(
      [state.domain.x, state.domain.y, state.domain.z],
      state.solver.gridTier
    );
    state.solver.gridX = res[0];
    state.solver.gridY = res[1];
    state.solver.gridZ = res[2];
    setText('grid-iso-note', 'Active cubic grid: ' + res[0] + ' × ' + res[1] + ' × ' + res[2]);
    if (root.WindSimRegime && typeof WindSimRegime.estimateMemoryMB === 'function') {
      setText('r-ram-est', WindSimRegime.estimateMemoryMB(res).toFixed(1) + ' MB');
    }
  }

  function getHardwareProfile() {
    return {
      ...state.hardware,
      executionTier: state.executionTier,
      rendererTier: state.hardware.rendererTier || state.executionTier,
      gpuReady: state.gpuReady
    };
  }

  function getRegimeAssessment(diag) {
    if (!root.WindSimRegime) return { regime: null, capability: null };
    return WindSimRegime.assess({
      solverMode: state.solver.mode,
      diagnostics: diag || {},
      coefficients: diag ? diag.coefficients : null,
      effectiveViscosity: diag ? diag.effectiveViscosity : null,
      solverConfig: {
        mode: state.solver.mode,
        grid: currentSolverGrid(),
        tau: state.solver.tau,
        inletSpeed: state.solver.inletSpeed,
        inletDir: state.solver.inletDir
      },
      hardware: getHardwareProfile(),
      geometryName: state.mesh.active
    });
  }

  function updateRegimeState(diag) {
    var assessment = getRegimeAssessment(diag);
    if (assessment.regime) state.regime = assessment.regime;
    if (assessment.capability) {
      var cap = assessment.capability;
      state.capability = {
        recommendedGrid: cap.recommendedGrid,
        recommendedModes: Array.isArray(cap.recommendedModes) ? cap.recommendedModes.slice() : ['laminar'],
        maxSafeGrid: cap.hardware.maxGrid + '³',
        solverModeAdvice: cap.actions.run.supported ? 'Safe for current hardware' : 'Hardware tier limit exceeded',
        coefficientSupport: cap.actions.coefficients.reason,
        warnings: cap.blocks.map(function (b) { return b.reason; }),
        canRun: cap.actions.run.supported
      };
    }
    updateRegimeUI(assessment);
    return assessment;
  }

  function formatRegimeLabel(val) {
    if (!val) return '—';
    return String(val).replace(/_/g, ' ').toUpperCase();
  }

  function updateRegimeUI(assessment) {
    var regime = assessment && assessment.regime;
    var capability = state.capability;
    if (regime) {
      setText('r-regime-state', formatRegimeLabel(regime.classification));
      setText('r-cal-regime', formatRegimeLabel(regime.calibrationRegime));
      setText('r-re-class', formatRegimeLabel(regime.reynolds.class));
      setText('r-coeff-availability', formatRegimeLabel(regime.coefficientAvailability.status));
      setText('r-coeff-reason', regime.coefficientAvailability.reason);
    }

    if (capability) {
      setDisabled('btn-run', !state.workflow.solver || !state.supportsKernel || state.solver.running || state.solver.divergenceHalt || !capability.canRun);
      setDisabled('btn-pause', !state.workflow.solver || !state.solver.running || state.solver.divergenceHalt);
    }

    var advCap = assessment && assessment.capability;
    if (advCap) {
      setText('r-capability-summary', advCap.summary || '—');
      setText('r-capability-grid', advCap.recommendedGrid || '—');
      var modes = Array.isArray(advCap.recommendedModes) ? advCap.recommendedModes.join(', ') : 'laminar';
      setText('r-capability-modes', modes);
      setText('r-capability-blocks', Array.isArray(advCap.blocks) && advCap.blocks.length ? advCap.blocks.map(function (b) { return b.code; }).join(', ') : 'none');
    } else if (capability) {
      setText('r-capability-summary', capability.solverModeAdvice || '—');
      setText('r-capability-grid', capability.recommendedGrid || '—');
      var fallbackModes = Array.isArray(capability.recommendedModes) ? capability.recommendedModes.join(', ') : 'laminar';
      setText('r-capability-modes', fallbackModes);
      setText('r-capability-blocks', 'none');
    }
  }

  function getCapabilityFor(mode, grid) {
    if (!root.WindSimRegime) return { actions: { run: { supported: true, reason: 'No capability advisor loaded.' } }, blocks: [] };
    return WindSimRegime.CapabilityAdvisor.evaluate({
      hardware: getHardwareProfile(),
      regime: state.regime || {
        solverRegime: mode,
        stable: true,
        rawForcesAvailable: false,
        physicalForcesAvailable: false,
        coefficientAvailability: { available: false, reason: 'No run diagnostics yet.' }
      },
      solverConfig: { mode, grid }
    });
  }

  function exportCurrentRun() {
    var payload = {
      runId: state.runId,
      exportedAt: new Date().toISOString(),
      mesh: { active: state.mesh.active, customName: state.mesh.customName || '' },
      domain: { ...state.domain },
      solver: { ...state.solver },
      workflow: { ...state.workflow },
      voxelHash: state.voxelHash,
      results: { ...state.results },
      convergence: state.convHistory.slice(-200),
      regime: state.regime,
      capability: state.capability,
      calibration: state.regime ? state.regime.calibration : null,
      reynolds: state.regime ? state.regime.reynolds : null,
      logs: state.obs ? state.obs.logs.slice(-100) : []
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'windsim-cfd-' + (state.runId || 'run') + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    logValidation('Exported run JSON with aerodynamic results and logs.', 'success');
    toast('Exported CFD run JSON', 'ok');
  }

  function captureScreenshot() {
    if (!state.renderer || !state.scene || !state.camera) {
      toast('Viewport renderer is not ready', 'warn');
      return;
    }
    state.renderer.render(state.scene, state.camera);
    var canvas = state.renderer.domElement;
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob(function (blob) {
        if (!blob) return;
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'windsim-cfd-' + (state.mesh.active || 'view') + '-' + state.solver.iteration + '.png';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      }, 'image/png');
    } else {
      var dataUrl = canvas.toDataURL('image/png');
      var a = document.createElement('a');
      a.href = dataUrl;
      a.download = 'windsim-cfd-' + (state.mesh.active || 'view') + '.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    logValidation('Saved 3D viewport PNG screenshot.', 'success');
    toast('Saved viewport screenshot', 'ok');
  }

  function drawConvergenceGraph() {
    var canvas = $('conv-graph');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var w = canvas.width;
    var h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);

    // Subtle grid lines
    ctx.strokeStyle = '#E2E4E8';
    ctx.lineWidth = 1;
    for (var gy = 1; gy <= 3; gy++) {
      var py = Math.round((h * gy) / 4) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(w, py);
      ctx.stroke();
    }

    var pts = state.convHistory;
    if (!pts || pts.length < 2) {
      ctx.fillStyle = '#5C534E';
      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.fillText('Run solver to plot residual & Cd', 12, Math.round(h / 2) + 4);
      return;
    }

    var padL = 6, padR = 6, padT = 16, padB = 14;
    var plotW = w - padL - padR;
    var plotH = h - padT - padB;

    // Plot log10 residual (orange)
    var minLog = Infinity, maxLog = -Infinity;
    var cdMin = Infinity, cdMax = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      var r = Math.max(1e-8, pts[i].res || 1e-8);
      var lr = Math.log10(r);
      if (Number.isFinite(lr)) {
        if (lr < minLog) minLog = lr;
        if (lr > maxLog) maxLog = lr;
      }
      var cd = pts[i].cd;
      if (Number.isFinite(cd)) {
        if (cd < cdMin) cdMin = cd;
        if (cd > cdMax) cdMax = cd;
      }
    }
    if (!Number.isFinite(minLog) || maxLog - minLog < 0.5) {
      minLog = -6;
      maxLog = -1;
    }

    ctx.strokeStyle = '#C4452B';
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    var startedRes = false;
    for (var j = 0; j < pts.length; j++) {
      var rVal = Math.max(1e-8, pts[j].res || 1e-8);
      var lVal = Math.log10(rVal);
      if (!Number.isFinite(lVal)) continue;
      var x = padL + (j / (pts.length - 1)) * plotW;
      var normY = clamp((lVal - minLog) / Math.max(1e-6, maxLog - minLog), 0, 1);
      var y = padT + (1 - normY) * plotH;
      if (!startedRes) { ctx.moveTo(x, y); startedRes = true; }
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Plot Cd trace (dark ink) if finite
    if (Number.isFinite(cdMin) && Number.isFinite(cdMax)) {
      var cdSpan = Math.max(1e-4, cdMax - cdMin);
      ctx.strokeStyle = '#181412';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      var startedCd = false;
      for (var k = 0; k < pts.length; k++) {
        var cVal = pts[k].cd;
        if (!Number.isFinite(cVal)) continue;
        var cx = padL + (k / (pts.length - 1)) * plotW;
        var cNorm = clamp((cVal - cdMin) / cdSpan, 0, 1);
        var cy = padT + (1 - cNorm) * plotH;
        if (!startedCd) { ctx.moveTo(cx, cy); startedCd = true; }
        else ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }

    var latest = pts[pts.length - 1];
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillStyle = '#C4452B';
    ctx.fillText('Res ' + (latest.res || 0).toExponential(1), 6, 11);
    if (Number.isFinite(latest.cd)) {
      ctx.fillStyle = '#181412';
      ctx.fillText('Cd ' + latest.cd.toFixed(3), w - 68, 11);
    }
  }

  function syncControlsFromState() {
    var setVal = function (id, val) { var el = $(id); if (el) el.value = String(val); };
    setVal('s-domain-x', state.domain.x);
    setText('v-domain-x', state.domain.x.toFixed(1) + ' m');
    setVal('s-domain-y', state.domain.y);
    setText('v-domain-y', state.domain.y.toFixed(1) + ' m');
    setVal('s-domain-z', state.domain.z);
    setText('v-domain-z', state.domain.z.toFixed(1) + ' m');
    setVal('s-grid', state.solver.gridTier);
    setVal('s-solver-mode', state.solver.mode);
    setVal('s-tau', state.solver.tau);
    setText('v-tau', state.solver.tau.toFixed(3));
    setVal('s-steps', state.solver.stepsPerFrame);
    setText('v-steps', String(state.solver.stepsPerFrame));
    setVal('s-target-iter', state.solver.targetIter);
    setText('v-target-iter', String(state.solver.targetIter));
    setVal('s-inlet', state.solver.inletSpeed);
    setText('v-inlet', state.solver.inletSpeed.toFixed(3) + ' lu/ts');
    setVal('s-inlet-dir', state.solver.inletDir);
    setVal('s-phys-speed', state.solver.uPhysical);
    setText('v-phys-speed', state.solver.uPhysical.toFixed(2) + ' m/s');
    setVal('s-fluid', state.solver.fluid || 'air');
    setVal('s-field', state.viz.field);
    setVal('s-colormap', state.viz.colormap);
    setVal('s-seed-count', state.viz.streamlineSeeds);
    setText('v-seed-count', String(state.viz.streamlineSeeds));
    setVal('s-max-steps', state.viz.streamlineSteps);
    setText('v-max-steps', String(state.viz.streamlineSteps));
    var autoBox = $('c-auto-range');
    if (autoBox) autoBox.checked = !!state.viz.autoRange;
    var geoBox = $('c-show-geo');
    if (geoBox) geoBox.checked = !!state.viz.showGeo;
    recomputeIsotropicGrid();
    updateSliderRanges();
  }

  function syncCFDUI() {
    var workspace = document.querySelector('.cfd-body');
    var hasRun = Boolean(state.workflow.run);
    if (workspace && workspace.classList.contains('has-run') !== hasRun) {
      workspace.classList.toggle('has-run', hasRun);
      requestAnimationFrame(resize);
    }

    var order = ['geometry', 'domain', 'boundary', 'solver', 'run', 'inspect'];
    var firstPending = null;
    for (var i = 0; i < order.length; i++) {
      if (!state.workflow[order[i]]) { firstPending = order[i]; break; }
    }

    order.forEach(function (key) {
      var el = $('wf-' + key);
      if (!el) return;
      el.classList.remove('is-current', 'is-complete', 'is-locked');
      if (state.workflow[key]) el.classList.add('is-complete');
      else if (firstPending === key) el.classList.add('is-current');
      else el.classList.add('is-locked');
    });

    var note = 'Choose a preset for 1-click Setup & Run, or confirm stages below.';
    var vpWorkflow = 'Geometry pending';
    if (state.workflow.geometry && !state.workflow.domain) {
      note = 'Geometry voxelized. Confirm domain size or flow conditions next.';
      vpWorkflow = 'Domain pending';
    } else if (state.workflow.domain && !state.workflow.boundary) {
      note = 'Apply flow conditions to unlock solver setup.';
      vpWorkflow = 'Flow pending';
    } else if (state.workflow.boundary && !state.workflow.solver) {
      note = 'Lock solver settings to initialize the D3Q19 LBM kernel.';
      vpWorkflow = 'Solver pending';
    } else if (state.workflow.solver && !state.solver.running && state.solver.iteration === 0) {
      note = 'Solver ready in Web Worker. Click Run to start.';
      vpWorkflow = 'Ready to Run';
    } else if (state.solver.running) {
      note = 'Solver active (' + state.solver.iteration + ' / ' + state.solver.targetIter + ' iterations).';
      vpWorkflow = 'Solving (' + state.solver.iteration + ')';
    } else if (state.workflow.inspect) {
      note = 'Flow settled enough for Slice, Streamlines, and Surface inspection.';
      vpWorkflow = 'Ready to Inspect';
    }

    setText('wf-status-note', note);
    setText('vp-workflow', vpWorkflow);

    // Update iteration progress bar
    var pct = state.solver.targetIter > 0 ? clamp((state.solver.iteration / state.solver.targetIter) * 100, 0, 100) : 0;
    var bar = $('vp-progress-bar');
    if (bar) bar.style.width = pct.toFixed(1) + '%';
    setText('vp-progress-text', state.solver.iteration + ' / ' + state.solver.targetIter + ' iterations');

    setDisabled('btn-confirm-domain', !state.workflow.geometry);
    setDisabled('btn-confirm-boundary', !state.workflow.domain);
    setDisabled('btn-confirm-solver', !state.workflow.boundary);
    setDisabled('btn-run', !state.workflow.solver || !state.supportsKernel || state.solver.running || state.solver.divergenceHalt || !state.capability.canRun);
    setDisabled('btn-pause', !state.workflow.solver || !state.solver.running || state.solver.divergenceHalt);

    // Gate visualization mode buttons truthfully
    document.querySelectorAll('.cfd-viz-btn').forEach(function (btn) {
      var mode = btn.dataset.mode;
      if (mode === 'voxel') {
        setDisabled(btn, !state.voxelMask);
      } else if (mode === 'slice' || mode === 'streamlines' || mode === 'surface') {
        setDisabled(btn, !state.workflow.inspect || !state.supportsKernel);
      } else {
        setDisabled(btn, false);
      }
    });

    setText('vp-grid', state.solver.gridX + ' × ' + state.solver.gridY + ' × ' + state.solver.gridZ);
    setText('vp-domain', formatDomainViewport());
    setText('domain-badge', formatDomainSummary());

    if (state.solver.iteration >= 100 && !state.workflow.inspect) {
      state.workflow.inspect = true;
    }

    updateStatusBar();
  }

  function invalidateWorkflowFrom(stepKey, silent) {
    if (silent) return;
    state.solverEpoch++;
    state.workerBusy = false;
    state.lastDiag = null;
    state.lastDiagEpoch = -1;
    // Always halt an active simulation before invalidating pipeline stages
    if (state.solver.running || state.solver.paused) {
      state.solver.running = false;
      state.solver.paused = false;
      updateGPUStatus(state.gpuReady ? 'ready' : 'error', state.gpuReady ? 'Configuration changed — ready' : 'WebGL unavailable');
    }
    var order = ['geometry', 'domain', 'boundary', 'solver', 'run', 'inspect'];
    var seen = false;
    for (var i = 0; i < order.length; i++) {
      if (order[i] === stepKey) seen = true;
      if (seen) state.workflow[order[i]] = false;
    }
    if (stepKey === 'geometry' || stepKey === 'domain') {
      state.voxelMask = null;
      state.voxelHash = '';
      clearPostVisuals();
      if (state.mesh.voxelPoints) {
        state.scene.remove(state.mesh.voxelPoints);
        disposeObject3D(state.mesh.voxelPoints);
        state.mesh.voxelPoints = null;
      }
    }
    state.supportsKernel = false;
    syncCFDUI();
  }

  async function setWorkflowStep(stepKey, message) {
    state.workflow[stepKey] = true;
    if (message) updateGPUStatus(state.gpuReady ? 'ready' : 'error', message);
    if (stepKey === 'solver') {
      await initSolver();
    }
    syncCFDUI();
  }

  async function initSolver() {
    if (!state.voxelMask || !state.solverClient) return;
    const epoch = ++state.solverEpoch;
    state.workerBusy = false;
    logValidation('Initializing D3Q19 LBM kernel...', 'info');

    // Reset iteration counter and histories cleanly on fresh init
    state.solver.iteration = 0;
    state.solver.divergenceHalt = false;
    state.solver.running = false;
    state.solver.paused = false;
    state.workflow.inspect = false;
    state.convHistory = [];
    state.latestFields = null;

    var fluidInfo = (root.WindSimCoefficients && WindSimCoefficients.FLUID_PRESETS[state.solver.fluid]) || { rho: 1.225, nu: 1.5e-5 };
    state.solver.rhoPhysical = fluidInfo.rho;
    state.solver.nuPhysical = fluidInfo.nu;

    var config = {
      tau: state.solver.tau,
      solverMode: state.solver.mode,
      smagorinskyCs: state.solver.smagorinskyCs,
      inletDir: state.solver.inletDir,
      inletSpeed: state.solver.inletSpeed,
      refArea: state.results.refArea,
      charLengthPhys: state.results.charLengthPhys,
      charLengthLat: state.results.charLengthLat,
      meshType: state.mesh.active,
      uLattice: state.solver.inletSpeed,
      uPhysical: state.solver.uPhysical,
      rhoPhysical: fluidInfo.rho,
      nuPhysical: fluidInfo.nu,
      domainSize: [state.domain.x, state.domain.y, state.domain.z],
      resolution: [state.solver.gridX, state.solver.gridY, state.solver.gridZ]
    };

    var res = await state.solverClient.initSolver(
      [state.domain.x, state.domain.y, state.domain.z],
      [state.solver.gridX, state.solver.gridY, state.solver.gridZ],
      config,
      state.voxelMask
    );
    if (epoch !== state.solverEpoch) return;

    if (state.viz.post) {
      state.viz.post = null;
      state.viz.needsUpdate = true;
    }

    state.obs = state.obs || new WindSimObservability.ObservabilityManager(state.runId);
    state.runId = state.obs.runId;
    state.workflow.run = true;
    state.supportsKernel = true;
    state.lastDiag = res.diagnostics;
    state.lastDiagEpoch = epoch;

    updateRegimeState(res.diagnostics);
    syncCFDUI();
    drawConvergenceGraph();
    logValidation('Solver ready. Run ID: ' + state.runId + (state.solverClient.useWorker ? ' (Web Worker)' : ' (Main Thread)'), 'success');
    saveSimulationState();
  }

  function startSimulation() {
    if (!state.supportsKernel || !state.workflow.solver || state.solver.divergenceHalt || !state.capability.canRun) return;
    if (state.solver.running) return;
    if (state.solver.iteration >= state.solver.targetIter) {
      state.solver.targetIter += 600;
      syncControlsFromState();
    }
    state.solver.running = true;
    state.solver.paused = false;
    updateGPUStatus('running', 'Solver Active');
    logValidation('Simulation started.', 'info');
    syncCFDUI();
    saveSimulationState();
  }

  function pauseSimulation() {
    if (!state.solver.running) return;
    state.solver.running = false;
    state.solver.paused = true;
    updateGPUStatus(state.gpuReady ? 'ready' : 'error', 'Solver Paused');
    logValidation('Simulation paused at iteration ' + state.solver.iteration + '.', 'warning');
    syncCFDUI();
    saveSimulationState();
  }

  var saveTimer = null;

  async function resetSimulation() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }

    state.solverEpoch++;
    state.solver.running = false;
    state.solver.paused = false;
    state.solver.iteration = 0;
    state.solver.divergenceHalt = false;
    state.workerBusy = false;

    state.supportsKernel = false;
    state.voxelMask = null;
    state.voxelHash = '';
    state.latestFields = null;
    state.lastDiag = null;
    state.lastDiagEpoch = -1;
    state.convHistory = [];

    if (state.solverClient) {
      await state.solverClient.reset();
    }

    clearPostVisuals();
    state.viz.post = null;
    state.viz.needsUpdate = false;
    state.viz.mode = 'solid';

    if (state.mesh.voxelPoints) {
      state.scene.remove(state.mesh.voxelPoints);
      disposeObject3D(state.mesh.voxelPoints);
      state.mesh.voxelPoints = null;
    }

    document.querySelectorAll('.cfd-viz-btn').forEach(function (b) { b.classList.remove('is-active'); });
    var solidBtn = document.querySelector('.cfd-viz-btn[data-mode="solid"]');
    if (solidBtn) solidBtn.classList.add('is-active');

    if (state.mesh.object) {
      if (state.mesh.object.geometry && state.mesh.object.geometry.attributes.color) {
        state.mesh.object.geometry.deleteAttribute('color');
      }
      if (state.mesh.object.material) {
        state.mesh.object.material.vertexColors = false;
        state.mesh.object.material.wireframe = false;
        state.mesh.object.material.opacity = 1;
        state.mesh.object.material.transparent = false;
        state.mesh.object.material.needsUpdate = true;
      }
      state.mesh.object.rotation.set(0, 0, 0);
      state.mesh.object.visible = true;
    }
    if (state.mesh.wireframe) {
      state.mesh.wireframe.rotation.set(0, 0, 0);
      state.mesh.wireframe.visible = true;
    }

    if (state.obs) {
      await state.obs.clearSession();
      state.obs.logs = [];
    }

    state.workflow = { geometry: false, domain: false, boundary: false, solver: false, run: false, inspect: false };
    state.results = createInitialResults();
    state.regime = null;

    var log = $('validation-log');
    if (log) log.replaceChildren();

    // Clear stale DOM readouts
    ['r-raw-drag', 'r-raw-lift', 'r-raw-side', 'r-force-drag', 'r-force-lift', 'r-force-side',
      'r-coeff-drag', 'r-coeff-lift', 'r-coeff-side', 'r-ref-area', 'r-ref-method', 'r-dyn-pres',
      'r-cf-scale', 'r-re-target', 'r-re-actual', 'r-maxvel', 'r-cal-status', 'r-cal-reason',
      'r-mass-err', 'r-nu-eff', 'r-tau-eff', 'r-les-cs'].forEach(function (id) { setText(id, '—'); });
    setText('r-les-clamps', '0 step / 0 total');
    setText('r-conv-status', 'Idle');
    var convStatus = $('r-conv-status');
    if (convStatus) convStatus.style.color = '';
    setText('sb-iter', '0');

    updateGPUStatus(state.gpuReady ? 'ready' : 'error', state.gpuReady ? 'Reset Complete' : 'WebGL Viewport Unavailable');
    logValidation('Full reset completed.', 'info');
    updateRegimeState(null);
    syncCFDUI();
    applyVizMode();
    drawConvergenceGraph();
  }

  function clearPostVisuals() {
    if (state.viz.sliceMesh) {
      state.scene.remove(state.viz.sliceMesh);
      disposeObject3D(state.viz.sliceMesh);
      state.viz.sliceMesh = null;
    }
    if (state.viz.streamlineLines) {
      state.scene.remove(state.viz.streamlineLines);
      disposeObject3D(state.viz.streamlineLines);
      state.viz.streamlineLines = null;
    }
    updateLegend();
  }

  function handleDivergence(diag) {
    state.solver.running = false;
    state.solver.paused = false;
    state.solver.divergenceHalt = true;
    updateGPUStatus('error', 'DIVERGENCE DETECTED');
    logValidation('HALT: ' + (diag.divergenceReason || 'Stability limit exceeded') + ' (Mass drift: ' + (diag.massDrift * 100).toFixed(2) + '%)', 'error');
    toast('Solver halted: stability limit exceeded', 'err');
    syncCFDUI();
    saveSimulationState();
  }

  async function saveSimulationState() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(async function () {
      saveTimer = null;
      if (!state.obs) return;
      state.isSaving = true;
      var snap = null;
      try {
        if (state.supportsKernel && state.solverClient) {
          snap = await state.solverClient.getSnapshot();
        }
      } catch (_err) {
        snap = null;
      }
      var customMeshData = state.mesh.active === 'custom' ? state.mesh.customData : null;
      await state.obs.saveSession(state, snap, customMeshData);
    }, 800);
  }

  async function loadSimulationState() {
    state.obs = new WindSimObservability.ObservabilityManager();
    var snapshot = null;
    try {
      snapshot = await state.obs.loadSession();
    } catch (_e) {
      snapshot = null;
    }

    if (!snapshot || !snapshot.engine) {
      logValidation('Ready for new simulation.', 'info');
      return;
    }

    state._pendingSession = snapshot;
    var iter = snapshot.engine.solver ? snapshot.engine.solver.iteration : 0;
    var meshName = snapshot.engine.mesh ? (snapshot.engine.mesh.customName || snapshot.engine.mesh.active) : 'unknown';

    logValidation('Found saved session: ' + meshName + ', ' + iter + ' iterations.', 'info');
    showSessionModal(iter, meshName, snapshot.runId);
    state.solver.running = false;
    state.solver.paused = false;
  }

  async function applyPendingSession() {
    var snapshot = state._pendingSession;
    state._pendingSession = null;
    if (!snapshot || !snapshot.engine) return;

    try {
      var engine = snapshot.engine;
      var savedSolver = engine.solver;
      if (!savedSolver) return;

      var savedRunning = savedSolver.running;
      Object.assign(state.solver, savedSolver);
      state.solver.running = false;
      state.solver.paused = !!savedRunning || state.solver.iteration > 0;

      Object.assign(state.workflow, engine.workflow || {});
      state.domain = engine.domain ? { ...engine.domain } : state.domain;
      state.voxelHash = engine.voxelHash || '';
      state.runId = snapshot.runId || state.runId;
      if (engine.results) {
        state.results = { ...createInitialResults(), ...engine.results };
      }

      if (engine.mesh && engine.mesh.active === 'custom' && engine.mesh.customData) {
        var cd = engine.mesh.customData;
        var geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(cd.positions), 3));
        geo.setIndex(new THREE.BufferAttribute(new Int32Array(cd.indices), 1));
        geo.computeVertexNormals();
        var mat = createWindTunnelMaterial();
        state.mesh.customData = cd;
        state.mesh.customName = cd.name || engine.mesh.customName || 'Custom Mesh';
        updateActiveMesh(new THREE.Mesh(geo, mat), state.mesh.customName, true);
      } else if (engine.mesh && engine.mesh.active && engine.mesh.active !== state.mesh.active) {
        setMesh(engine.mesh.active, true);
      }

      if (state.voxelHash) state.workflow.geometry = true;

      if (snapshot.solverState && state.solverClient) {
        const epoch = ++state.solverEpoch;
        state.workerBusy = false;
        var res = await state.solverClient.loadSnapshot(snapshot.solverState);
        if (epoch !== state.solverEpoch) return;
        state.supportsKernel = true;
        state.lastDiag = res.diagnostics;
        state.lastDiagEpoch = epoch;
        if (snapshot.solverState.mask) {
          state.voxelMask = new Uint8Array(snapshot.solverState.mask);
          updateVoxelPoints();
        }
        updateRegimeState(res.diagnostics);
      } else {
        updateRegimeState(null);
      }

      buildDomainBox();
      syncControlsFromState();
      updateGPUStatus(state.gpuReady ? 'ready' : 'error', 'Session Restored — Paused');
      logValidation('Session restored at iteration ' + state.solver.iteration + ' (paused).', 'success');
      syncCFDUI();
      applyVizMode();
      drawConvergenceGraph();
    } catch (e) {
      logValidation('Session restore failed: ' + (e && e.message ? e.message : 'Schema mismatch'), 'error');
      toast('Could not restore previous session; starting fresh.', 'warn');
    }
  }

  function showSessionModal(iteration, meshName, runId) {
    var modal = $('session-modal');
    if (!modal) return;
    setText('modal-iter', String(iteration));
    setText('modal-mesh', String(meshName));
    setText('modal-runid', String(runId));
    if (typeof modal.showModal === 'function') {
      if (!modal.open) modal.showModal();
    } else {
      modal.setAttribute('open', '');
    }
  }

  function hideSessionModal() {
    var modal = $('session-modal');
    if (!modal) return;
    if (typeof modal.close === 'function' && modal.open) {
      modal.close();
    } else {
      modal.removeAttribute('open');
    }
  }

  function navigateHome() {
    if (state.solver.running) {
      pauseSimulation();
    }
    window.location.href = '../index.html';
  }

  function installNavigationGuards() {
    window.addEventListener('beforeunload', function (e) {
      if (state.solver.running) {
        e.preventDefault();
        e.returnValue = 'An active CFD simulation is running.';
        return e.returnValue;
      }
    });
  }

  function initScene() {
    var viewport = $('cfd-viewport');
    if (!viewport) return;

    state.scene = new THREE.Scene();
    state.scene.background = new THREE.Color(0x141920);
    state.camera = new THREE.PerspectiveCamera(
      state.controls.fov,
      Math.max(1, viewport.clientWidth) / Math.max(1, viewport.clientHeight),
      0.1,
      500
    );
    state.camera.position.set(5.5, 4.2, 6.2);

    try {
      state.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    } catch (err) {
      state.gpuReady = false;
      state.gpuError = err && err.message ? err.message : 'WebGL initialization failed';
      var errEl = $('gpu-error-overlay');
      if (errEl) errEl.style.display = 'flex';
      return;
    }

    state.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    state.renderer.setSize(Math.max(1, viewport.clientWidth), Math.max(1, viewport.clientHeight), false);
    state.renderer.outputEncoding = THREE.sRGBEncoding;
    state.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    state.renderer.toneMappingExposure = 0.95;
    viewport.appendChild(state.renderer.domElement);

    state.renderer.domElement.addEventListener('webglcontextlost', function (e) {
      e.preventDefault();
      state.gpuReady = false;
      if (state.solver.running) pauseSimulation();
      var errEl = $('gpu-error-overlay');
      if (errEl) errEl.style.display = 'flex';
      updateGPUStatus('error', 'WebGL context lost');
    });

    state.renderer.domElement.addEventListener('webglcontextrestored', function () {
      state.gpuReady = true;
      var errEl = $('gpu-error-overlay');
      if (errEl) errEl.style.display = 'none';
      loadCfdEnvironment();
      updateGPUStatus('ready', 'WebGL restored');
    });

    if (typeof THREE.OrbitControls === 'function') {
      state.orbitControls = new THREE.OrbitControls(state.camera, state.renderer.domElement);
      state.orbitControls.enableDamping = true;
      state.orbitControls.dampingFactor = 0.08;
      state.orbitControls.minDistance = 1.4;
      state.orbitControls.maxDistance = 65.0;
      state.orbitControls.maxPolarAngle = Math.PI * 0.94;
      state.orbitControls.target.set(0, 0, 0);
      state.orbitControls.update();
    } else {
      updateCamera();
    }

    state.scene.add(new THREE.HemisphereLight(0xdce8f5, 0x161c24, 0.52));
    var keyLight = new THREE.DirectionalLight(0xfff6ec, 1.15);
    keyLight.position.set(7, 11, 8);
    state.scene.add(keyLight);
    var fillLight = new THREE.DirectionalLight(0xa3c4e8, 0.42);
    fillLight.position.set(-7, -3, -6);
    state.scene.add(fillLight);

    loadCfdEnvironment();

    var grid = new THREE.GridHelper(18, 36, 0x2a3441, 0x1e2631);
    grid.position.y = -state.domain.y / 2;
    grid.name = 'cfd-floor-grid';
    state.scene.add(grid);

    buildDomainBox();
    setMesh('sphere');

    if (typeof ResizeObserver !== 'undefined') {
      var ro = new ResizeObserver(function () { resize(); });
      ro.observe(viewport);
    }
    window.addEventListener('resize', resize);
  }

  function buildNaca0012(aoaDeg) {
    var shape = new THREE.Shape();
    var steps = 40;
    for (var i = 0; i <= steps; i++) {
      var t = i / steps;
      var x = 2.0 * t;
      var yt = (0.12 / 0.2) * 2.0 * (
        0.2969 * Math.sqrt(t) - 0.1260 * t - 0.3516 * t * t +
        0.2843 * t * t * t - 0.1036 * t * t * t * t
      );
      if (i === 0) shape.moveTo(x - 1.0, yt);
      else shape.lineTo(x - 1.0, yt);
    }
    for (var j = steps - 1; j >= 1; j--) {
      var t2 = j / steps;
      var x2 = 2.0 * t2;
      var yt2 = (0.12 / 0.2) * 2.0 * (
        0.2969 * Math.sqrt(t2) - 0.1260 * t2 - 0.3516 * t2 * t2 +
        0.2843 * t2 * t2 * t2 - 0.1036 * t2 * t2 * t2 * t2
      );
      shape.lineTo(x2 - 1.0, -yt2);
    }
    shape.closePath();
    var geo = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: false });
    geo.center();
    if (aoaDeg) {
      // Negative Z rotation lifts leading edge (-X) upward (+Y) for positive lift in +X flow
      geo.rotateZ((-aoaDeg * Math.PI) / 180);
    }
    return geo;
  }

  function buildAhmedBody() {
    var bevel = 0.012;
    var L = 2.0 - bevel * 2;
    var H = 0.56 - bevel * 2;
    var slantLen = 0.42;
    var slantAngle = (25 * Math.PI) / 180;
    var dropY = slantLen * Math.sin(slantAngle);
    var slantX = slantLen * Math.cos(slantAngle);
    var x0 = -L / 2;
    var x1 = L / 2;
    var y0 = -H / 2;
    var y1 = H / 2;
    var noseR = 0.21;

    var profile = new THREE.Shape();
    profile.moveTo(x0 + noseR, y0);
    profile.lineTo(x1, y0);
    profile.lineTo(x1, y1 - dropY);
    profile.lineTo(x1 - slantX, y1);
    profile.lineTo(x0 + noseR, y1);
    profile.quadraticCurveTo(x0, y1, x0, y1 - noseR);
    profile.lineTo(x0, y0 + noseR);
    profile.quadraticCurveTo(x0, y0, x0 + noseR, y0);
    profile.closePath();

    var geo = new THREE.ExtrudeGeometry(profile, {
      depth: 0.78 - bevel * 2,
      curveSegments: 16,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2
    });
    geo.center();
    return geo;
  }

  var _cfdHdrRT = null;
  var _cfdMetalNor = null;
  var _cfdMetalRough = null;

  function cfdAssetUrl(relPath) {
    if (root.WindSimUtils && typeof root.WindSimUtils.assetUrl === 'function') {
      return root.WindSimUtils.assetUrl(relPath);
    }
    return '../assets/' + relPath;
  }

  function loadCfdEnvironment() {
    if (!state.renderer || !state.scene || !THREE.RGBELoader || !THREE.PMREMGenerator) return;
    var pmrem = new THREE.PMREMGenerator(state.renderer);
    pmrem.compileEquirectangularShader();
    new THREE.RGBELoader().load(
      cfdAssetUrl('studio_small_09_1k.hdr'),
      function (rawHdr) {
        var rt = pmrem.fromEquirectangular(rawHdr);
        rawHdr.dispose();
        pmrem.dispose();
        if (_cfdHdrRT && typeof _cfdHdrRT.dispose === 'function') _cfdHdrRT.dispose();
        _cfdHdrRT = rt;
        state.scene.environment = rt.texture;
      },
      undefined,
      function () {
        pmrem.dispose();
      }
    );
  }

  function createWindTunnelMaterial() {
    if (!_cfdMetalNor && typeof THREE.TextureLoader === 'function') {
      var loader = new THREE.TextureLoader();
      _cfdMetalNor = loader.load(cfdAssetUrl('textures/cfd_metal_nor.jpg'));
      _cfdMetalNor.wrapS = THREE.RepeatWrapping;
      _cfdMetalNor.wrapT = THREE.RepeatWrapping;
      _cfdMetalNor.repeat.set(3, 3);
      _cfdMetalNor.userData = { cachedTexture: true };
      _cfdMetalRough = loader.load(cfdAssetUrl('textures/cfd_metal_rough.jpg'));
      _cfdMetalRough.wrapS = THREE.RepeatWrapping;
      _cfdMetalRough.wrapT = THREE.RepeatWrapping;
      _cfdMetalRough.repeat.set(3, 3);
      _cfdMetalRough.userData = { cachedTexture: true };
    }
    return new THREE.MeshStandardMaterial({
      color: 0x8d9aa8,
      roughness: 0.65,
      metalness: 0.76,
      normalMap: _cfdMetalNor,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: _cfdMetalRough,
      envMapIntensity: 1.35
    });
  }

  var MESHES = {
    sphere: { label: 'Sphere', build: function () { return new THREE.SphereGeometry(0.6, 48, 36); }, meta: 'r=0.6 m' },
    cube: { label: 'Cube', build: function () { return new THREE.BoxGeometry(1, 1, 1, 4, 4, 4); }, meta: '1×1×1 m' },
    cylinder: { label: 'Cylinder', build: function () { return new THREE.CylinderGeometry(0.4, 0.4, 1.2, 48); }, meta: 'r=0.4 m, h=1.2 m' },
    airfoil: { label: 'NACA 0012', build: function () { return buildNaca0012(10); }, meta: 'chord=2.0 m, 10° AoA' },
    car: { label: 'Ahmed Body', build: function () { return buildAhmedBody(); }, meta: '25° fastback, 2.0×0.56×0.78 m' }
  };

  function setMesh(key, silent) {
    var def = MESHES[key];
    if (!def) return;

    if (state.mesh.object) {
      state.scene.remove(state.mesh.object);
      disposeObject3D(state.mesh.object);
      state.mesh.object = null;
    }
    if (state.mesh.wireframe) {
      state.scene.remove(state.mesh.wireframe);
      disposeObject3D(state.mesh.wireframe);
      state.mesh.wireframe = null;
    }

    state.mesh.active = key;
    state.mesh.customName = '';
    state.mesh.customData = null;

    var built = def.build();
    state.mesh.object = new THREE.Mesh(
      built,
      createWindTunnelMaterial()
    );
    state.mesh.object.renderOrder = 0;
    state.scene.add(state.mesh.object);

    state.mesh.wireframe = new THREE.LineSegments(
      new THREE.EdgesGeometry(built, 15),
      new THREE.LineBasicMaterial({ color: 0xe8715a, transparent: true, opacity: 0.22 })
    );
    state.scene.add(state.mesh.wireframe);

    document.querySelectorAll('.cfd-mesh-item').forEach(function (el) {
      var active = el.dataset.mesh === key;
      el.classList.toggle('is-active', active);
      el.setAttribute('aria-pressed', String(active));
    });

    setText('mesh-badge-name', def.label);
    setText('sb-mesh-name', def.label);
    setText('vp-object', def.label + ' (' + def.meta + ')');
    invalidateWorkflowFrom('geometry', silent === true);
  }

  function mergeObjectToSingleGeometry(rootObj) {
    rootObj.updateMatrixWorld(true);
    var positions = [];
    var indices = [];
    var vertOffset = 0;
    var v = new THREE.Vector3();

    rootObj.traverse(function (child) {
      if (!child.isMesh || !child.geometry || !child.geometry.attributes.position) return;
      var geo = child.geometry;
      var pos = geo.attributes.position;
      var mat = child.matrixWorld;
      for (var i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mat);
        positions.push(v.x, v.y, v.z);
      }
      if (geo.index) {
        var idx = geo.index.array;
        for (var j = 0; j < idx.length; j++) {
          indices.push(idx[j] + vertOffset);
        }
      } else {
        for (var k = 0; k < pos.count; k++) {
          indices.push(k + vertOffset);
        }
      }
      vertOffset += pos.count;
    });

    if (positions.length === 0 || indices.length === 0) return null;
    var merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    merged.setIndex(indices);
    merged.computeBoundingBox();

    // Auto-center and auto-fit within 42% of smallest domain span
    var box = merged.boundingBox;
    var center = new THREE.Vector3();
    var size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    var maxSpan = Math.max(size.x, size.y, size.z, 1e-6);
    var targetSize = 0.42 * Math.min(state.domain.x, state.domain.y, state.domain.z);
    var scale = targetSize / maxSpan;
    merged.translate(-center.x, -center.y, -center.z);
    merged.scale(scale, scale, scale);
    merged.computeVertexNormals();
    return merged;
  }

  function handleFileUpload(e) {
    var input = e.target;
    var file = input.files && input.files[0];
    if (!file) return;
    var maxBytes = 50 * 1024 * 1024;
    if (file.size > maxBytes) {
      logValidation('File exceeds 50 MB size limit.', 'error');
      toast('Mesh file exceeds 50 MB limit.', 'err');
      input.value = '';
      return;
    }

    var lower = file.name.toLowerCase();
    logValidation('Loading custom mesh ' + file.name + '...', 'info');
    var reader = new FileReader();

    reader.onerror = function () {
      logValidation('Failed to read file ' + file.name, 'error');
      input.value = '';
    };

    reader.onload = function (event) {
      var buf = event.target.result;
      try {
        if (lower.endsWith('.stl')) {
          if (!THREE.STLLoader) throw new Error('STLLoader unavailable');
          var rawGeo = new THREE.STLLoader().parse(buf);
          var tempMesh = new THREE.Mesh(rawGeo);
          var normalizedGeo = mergeObjectToSingleGeometry(tempMesh);
          rawGeo.dispose();
          if (!normalizedGeo) throw new Error('Empty STL geometry');
          finishCustomGeometry(normalizedGeo, file.name);
        } else if (lower.endsWith('.glb') || lower.endsWith('.gltf')) {
          if (!THREE.GLTFLoader) throw new Error('GLTFLoader unavailable');
          new THREE.GLTFLoader().parse(buf, '', function (gltf) {
            try {
              var normalizedGeo = mergeObjectToSingleGeometry(gltf.scene);
              disposeObject3D(gltf.scene);
              if (!normalizedGeo) throw new Error('No mesh primitives found in GLTF/GLB');
              finishCustomGeometry(normalizedGeo, file.name);
            } catch (err) {
              logValidation('GLTF parse error: ' + err.message, 'error');
              toast('Invalid GLB/GLTF mesh: ' + err.message, 'err');
            }
          }, function (err) {
            logValidation('GLTF load error: ' + (err && err.message ? err.message : 'parse failed'), 'error');
            toast('Could not parse GLB/GLTF file.', 'err');
          });
        } else {
          throw new Error('Unsupported format. Use .stl, .glb, or .gltf');
        }
      } catch (err) {
        logValidation('Upload error: ' + err.message, 'error');
        toast(err.message, 'err');
      } finally {
        input.value = '';
      }
    };

    reader.readAsArrayBuffer(file);
  }

  function finishCustomGeometry(geometry, name) {
    var triCount = geometry.index ? geometry.index.count / 3 : geometry.attributes.position.count / 3;
    if (triCount > 250000) {
      geometry.dispose();
      logValidation('Mesh exceeds 250,000 triangle limit (' + Math.round(triCount) + ').', 'error');
      toast('Mesh exceeds 250,000 triangle cap.', 'err');
      return;
    }

    var pos = geometry.attributes.position.array;
    var idx = geometry.index ? geometry.index.array : new Int32Array(pos.length / 3).map(function (_, i) { return i; });
    state.mesh.customName = name;
    state.mesh.customData = {
      name: name,
      positions: new Float32Array(pos),
      indices: new Int32Array(idx)
    };

    var meshObj = new THREE.Mesh(
      geometry,
      createWindTunnelMaterial()
    );
    updateActiveMesh(meshObj, name, false);
    toast('Loaded custom mesh: ' + name, 'ok');
  }

  function updateActiveMesh(threeMesh, name, silent) {
    if (state.mesh.object) {
      state.scene.remove(state.mesh.object);
      disposeObject3D(state.mesh.object);
    }
    if (state.mesh.wireframe) {
      state.scene.remove(state.mesh.wireframe);
      disposeObject3D(state.mesh.wireframe);
    }
    state.mesh.active = 'custom';
    state.mesh.object = threeMesh;
    state.scene.add(threeMesh);

    state.mesh.wireframe = new THREE.LineSegments(
      new THREE.EdgesGeometry(threeMesh.geometry, 15),
      new THREE.LineBasicMaterial({ color: 0xe8715a, transparent: true, opacity: 0.22 })
    );
    state.scene.add(state.mesh.wireframe);

    document.querySelectorAll('.cfd-mesh-item').forEach(function (el) {
      el.classList.remove('is-active');
      el.setAttribute('aria-pressed', 'false');
    });

    setText('mesh-badge-name', name);
    setText('sb-mesh-name', name);
    setText('vp-object', name + ' (auto-fitted)');
    invalidateWorkflowFrom('geometry', silent === true);
  }

  async function runVoxelization() {
    if (!state.mesh.object || !state.solverClient) return false;
    recomputeIsotropicGrid();
    logValidation('Voxelizing geometry (' + state.solver.gridX + '×' + state.solver.gridY + '×' + state.solver.gridZ + ')...', 'info');

    var geometry = null;
    state.mesh.object.traverse(function (c) { if (!geometry && c.isMesh) geometry = c.geometry; });
    if (!geometry || !geometry.attributes.position) return false;

    var pos = geometry.attributes.position.array;
    var idx = geometry.index
      ? geometry.index.array
      : new Int32Array(pos.length / 3).map(function (_, i) { return i; });

    var gridAABB = {
      min: [-state.domain.x / 2, -state.domain.y / 2, -state.domain.z / 2],
      max: [state.domain.x / 2, state.domain.y / 2, state.domain.z / 2]
    };

    var out = await state.solverClient.voxelize(
      pos,
      idx,
      [state.solver.gridX, state.solver.gridY, state.solver.gridZ],
      gridAABB,
      state.solver.inletDir,
      state.mesh.active
    );

    var report = out.report;
    if (report) {
      report.warnings.forEach(function (w) { logValidation(w, 'warning'); });
      report.errors.forEach(function (e) { logValidation(e, 'error'); });
      if (!report.success) {
        toast(report.errors[0] || 'Geometry validation failed', 'err');
        return false;
      }
      logValidation(
        'Manifold check passed (Tris: ' + report.triCount + ', Open edges: ' + (report.openEdges || 0) + ').',
        'success'
      );
    }

    if (!out.mask || !out.meta || out.meta.area <= 0) {
      logValidation('Voxelized obstacle has zero projected area inside domain. Increase grid tier or scale geometry.', 'error');
      toast('Obstacle produced 0 solid voxels in domain.', 'err');
      return false;
    }

    state.voxelMask = out.mask;
    state.voxelHash = out.voxelHash;
    state.results.refArea = out.meta.area;
    state.results.charLengthPhys = out.meta.charLengthPhys;
    state.results.charLengthLat = out.meta.charLengthLat;
    state.results.areaMethod = out.meta.areaMethod || 'Projected Frontal';

    updateVoxelPoints();
    logValidation('Reference Area: ' + state.results.refArea.toFixed(4) + ' m² (' + state.results.areaMethod + ')', 'info');
    logValidation('Voxelized in ' + out.elapsedMs.toFixed(0) + ' ms. Hash: ' + state.voxelHash.slice(0, 16), 'success');
    return true;
  }

  function buildDomainBox() {
    if (!state.scene) return;
    if (state.domainVisuals.group) {
      state.scene.remove(state.domainVisuals.group);
      disposeObject3D(state.domainVisuals.group);
      state.domainVisuals.group = null;
    }

    var sx = state.domain.x, sy = state.domain.y, sz = state.domain.z;
    var group = new THREE.Group();
    group.add(new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(sx, sy, sz)),
      new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.24 })
    ));

    // Dynamic inlet plane aligned with active inletDir
    var dir = state.solver.inletDir;
    var planeW = (dir === '+x' || dir === '-x') ? sz : sx;
    var planeH = sy;
    var inlet = new THREE.Mesh(
      new THREE.PlaneGeometry(planeW, planeH),
      new THREE.MeshBasicMaterial({ color: 0xe8715a, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false })
    );

    if (dir === '+x') {
      inlet.position.set(-sx / 2, 0, 0);
      inlet.rotation.y = Math.PI / 2;
    } else if (dir === '-x') {
      inlet.position.set(sx / 2, 0, 0);
      inlet.rotation.y = Math.PI / 2;
    } else if (dir === '+z') {
      inlet.position.set(0, 0, -sz / 2);
    } else {
      inlet.position.set(0, 0, sz / 2);
    }
    group.add(inlet);

    // 3x3 directional wind-flow chevrons/arrows on the active inlet plane so flow direction reads at a glance
    var flowVec = new THREE.Vector3(
      dir === '+x' ? 1 : (dir === '-x' ? -1 : 0),
      0,
      dir === '+z' ? 1 : (dir === '-z' ? -1 : 0)
    );
    var arrowLen = clamp(Math.min(sx, sy, sz) * 0.16, 0.45, 1.4);
    for (var ay = -1; ay <= 1; ay += 1) {
      for (var au = -1; au <= 1; au += 1) {
        var pos = new THREE.Vector3();
        var offY = ay * sy * 0.28;
        var offU = au * planeW * 0.28;
        if (dir === '+x') pos.set(-sx / 2 + 0.05, offY, offU);
        else if (dir === '-x') pos.set(sx / 2 - 0.05, offY, offU);
        else if (dir === '+z') pos.set(offU, offY, -sz / 2 + 0.05);
        else pos.set(offU, offY, sz / 2 - 0.05);
        var arr = new THREE.ArrowHelper(flowVec, pos, arrowLen, 0xe8715a, arrowLen * 0.34, arrowLen * 0.18);
        group.add(arr);
      }
    }

    state.scene.add(group);
    state.domainVisuals.group = group;

    var floorGrid = state.scene.getObjectByName('cfd-floor-grid');
    if (floorGrid) floorGrid.position.y = -sy / 2;

    // Auto-pull camera outside domain if domain expands past current orbit radius
    if (state.camera) {
      var diag = Math.hypot(sx, sy, sz);
      var minSafeDist = diag * 0.85;
      var curDist = state.camera.position.length();
      if (curDist < minSafeDist) {
        fitCfdCamera('frame');
      }
    }
  }

  function fitCfdCamera(viewName) {
    if (!state.camera) return;
    var sx = state.domain.x, sy = state.domain.y, sz = state.domain.z;
    var diag = Math.hypot(sx, sy, sz);
    var dist = clamp(diag * 0.96, 6.0, 52.0);
    if (viewName === 'xy') {
      state.camera.position.set(0, 0, dist);
    } else if (viewName === 'xz') {
      state.camera.position.set(0, dist, 0.01);
    } else if (viewName === 'yz') {
      state.camera.position.set(dist, 0, 0);
    } else if (viewName === 'iso') {
      state.camera.position.set(dist * 0.58, dist * 0.44, dist * 0.68);
    } else {
      // 'frame': preserve current viewing direction while pulling to optimal domain framing distance
      var dir = state.camera.position.clone().normalize();
      if (dir.lengthSq() < 1e-4) dir.set(0.58, 0.44, 0.68).normalize();
      state.camera.position.copy(dir.multiplyScalar(dist));
    }
    if (state.orbitControls) {
      state.orbitControls.target.set(0, 0, 0);
      state.orbitControls.update();
    } else {
      state.camera.lookAt(0, 0, 0);
    }
  }

  var _gizmoInvQ = new THREE.Quaternion();
  var _gizmoAxes = [
    { label: 'X', vec: new THREE.Vector3(1, 0, 0), color: '#E05A40' },
    { label: 'Y', vec: new THREE.Vector3(0, 1, 0), color: '#22C55E' },
    { label: 'Z', vec: new THREE.Vector3(0, 0, 1), color: '#38BDF8' }
  ];
  var _gizmoTmp = new THREE.Vector3();

  function drawAxisGizmo() {
    var canvas = $('cfd-axis-gizmo');
    if (!canvas || !state.camera) return;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    var w = canvas.width, h = canvas.height;
    var cx = w * 0.5, cy = h * 0.5, arm = w * 0.32;
    ctx.clearRect(0, 0, w, h);

    _gizmoInvQ.copy(state.camera.quaternion).invert();
    var projected = _gizmoAxes.map(function (a) {
      _gizmoTmp.copy(a.vec).applyQuaternion(_gizmoInvQ);
      return {
        label: a.label,
        color: a.color,
        x: cx + _gizmoTmp.x * arm,
        y: cy - _gizmoTmp.y * arm,
        z: _gizmoTmp.z
      };
    }).sort(function (a, b) { return a.z - b.z; });

    ctx.lineCap = 'round';
    projected.forEach(function (p) {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.z >= 0 ? 4.4 : 2.8;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();

      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 14, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#0F1419';
      ctx.font = '700 17px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.label, p.x, p.y + 1);
    });
  }

  function updateSliderRanges() {
    var slider = $('s-slice-pos');
    if (!slider) return;
    var axis = state.viz.sliceAxis;
    var halfSpan = axis === 'x' ? state.domain.x / 2 : (axis === 'y' ? state.domain.y / 2 : state.domain.z / 2);
    slider.min = (-halfSpan).toFixed(2);
    slider.max = halfSpan.toFixed(2);
    slider.step = '0.01';
    state.viz.slicePos = clamp(state.viz.slicePos, -halfSpan, halfSpan);
    slider.value = String(state.viz.slicePos);
    setText('v-slice-pos', state.viz.slicePos.toFixed(2) + ' m');
  }

  async function quickRunPreset() {
    var presetSel = $('s-preset');
    var key = presetSel ? presetSel.value : 'sphere_quick';
    var preset = CASE_PRESETS[key] || CASE_PRESETS.sphere_quick;

    const epoch = ++state.solverEpoch;
    state.workerBusy = false;
    state.supportsKernel = false;
    state.lastDiag = null;
    state.lastDiagEpoch = -1;

    if (state.solver.running || state.solver.paused) {
      state.solver.running = false;
      state.solver.paused = false;
    }

    var btnQuick = $('btn-quick-run');
    var btnSetup = $('btn-setup-run');
    if (btnQuick) btnQuick.disabled = true;
    if (btnSetup) btnSetup.disabled = true;

    try {
      setMesh(preset.mesh, true);
      state.domain = { ...preset.domain };
      state.solver.gridTier = preset.gridTier;
      state.solver.inletSpeed = preset.inletSpeed;
      state.solver.inletDir = preset.inletDir;
      state.solver.tau = preset.tau;
      state.solver.mode = preset.mode;
      state.solver.stepsPerFrame = preset.stepsPerFrame;
      state.solver.targetIter = preset.targetIter;
      state.solver.uPhysical = preset.uPhysical;
      state.solver.fluid = preset.fluid;

      buildDomainBox();
      syncControlsFromState();
      enforceTierLimits();

      updateGPUStatus('ready', 'Voxelizing ' + preset.label + '...');
      var ok = await runVoxelization();
      if (!ok || epoch !== state.solverEpoch) return;

      state.workflow.geometry = true;
      state.workflow.domain = true;
      state.workflow.boundary = true;
      state.workflow.solver = true;

      await initSolver();
      startSimulation();
      toast('Running ' + preset.label, 'ok');
    } finally {
      if (btnQuick) btnQuick.disabled = false;
      if (btnSetup) btnSetup.disabled = false;
    }
  }

  // --- Responsive Drawers & Scrim ---
  function initDrawers() {
    var leftDrawer = $('cfd-sidebar');
    var rightDrawer = $('cfd-results');
    var scrim = $('ws-scrim');
    var btnLeft = $('ws-toggle-controls');
    var btnRight = $('ws-toggle-results');
    var closeLeft = $('ws-close-controls');
    var closeRight = $('ws-close-results');
    var mainEl = document.querySelector('.cfd-viewport-wrap');

    function closeAll() {
      if (leftDrawer) leftDrawer.classList.remove('is-open');
      if (rightDrawer) rightDrawer.classList.remove('is-open');
      if (scrim) scrim.classList.remove('is-visible');
      if (btnLeft) btnLeft.setAttribute('aria-expanded', 'false');
      if (btnRight) btnRight.setAttribute('aria-expanded', 'false');
      if (mainEl) mainEl.inert = false;
    }

    function openDrawer(which) {
      closeAll();
      if (which === 'left' && leftDrawer) {
        leftDrawer.classList.add('is-open');
        if (btnLeft) btnLeft.setAttribute('aria-expanded', 'true');
      } else if (which === 'right' && rightDrawer) {
        rightDrawer.classList.add('is-open');
        if (btnRight) btnRight.setAttribute('aria-expanded', 'true');
      }
      if (scrim) scrim.classList.add('is-visible');
      if (mainEl && window.innerWidth <= 1024) mainEl.inert = true;
    }

    if (btnLeft) btnLeft.addEventListener('click', function () {
      if (leftDrawer && leftDrawer.classList.contains('is-open')) closeAll();
      else openDrawer('left');
    });
    if (btnRight) btnRight.addEventListener('click', function () {
      if (rightDrawer && rightDrawer.classList.contains('is-open')) closeAll();
      else openDrawer('right');
    });
    if (closeLeft) closeLeft.addEventListener('click', closeAll);
    if (closeRight) closeRight.addEventListener('click', closeAll);
    if (scrim) scrim.addEventListener('click', closeAll);
    window.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeAll();
    });
  }

  function bindUI() {
    initDrawers();

    var presetSel = $('s-preset');
    if (presetSel) {
      presetSel.addEventListener('change', function () {
        var p = CASE_PRESETS[presetSel.value];
        if (p) setText('preset-desc', p.desc);
      });
    }
    if ($('btn-quick-run')) $('btn-quick-run').addEventListener('click', quickRunPreset);
    if ($('btn-setup-run')) $('btn-setup-run').addEventListener('click', quickRunPreset);

    document.querySelectorAll('.cfd-mesh-item').forEach(function (el) {
      el.addEventListener('click', function () { setMesh(el.dataset.mesh); });
    });

    document.querySelectorAll('.cfd-viz-btn').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var mode = btn.dataset.mode;
        if (btn.disabled || btn.classList.contains('is-disabled')) {
          logValidation('Mode "' + mode + '" is locked until prerequisites finish.', 'warning');
          return;
        }
        if (mode === 'voxel' && !state.voxelMask) {
          logValidation('Confirm or Quick Run geometry first to inspect voxels.', 'warning');
          return;
        }
        if ((mode === 'slice' || mode === 'streamlines' || mode === 'surface') && !state.workflow.inspect) {
          logValidation('Flow field visualization unlocks after 100 solver iterations.', 'warning');
          return;
        }

        document.querySelectorAll('.cfd-viz-btn').forEach(function (b) { b.classList.remove('is-active'); });
        btn.classList.add('is-active');
        state.viz.mode = mode;

        if (state.supportsKernel && state.solverClient) {
          try {
            var hash = await state.solverClient.getBufferHash();
            state.viz._lastSolverHash = hash;
          } catch (_err) {}
        }

        if ((mode === 'slice' || mode === 'streamlines' || mode === 'surface') && state.supportsKernel && state.solverClient) {
          try {
            state.latestFields = await state.solverClient.getFields();
          } catch (_err) {}
        }

        applyVizMode();
      });
    });

    var uploadZone = $('upload-zone');
    if (uploadZone) {
      uploadZone.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          var f = $('file-upload');
          if (f) f.click();
        }
      });
    }
    if ($('file-upload')) $('file-upload').addEventListener('change', handleFileUpload);

    if ($('btn-confirm-geometry')) {
      $('btn-confirm-geometry').addEventListener('click', async function () {
        var btn = $('btn-confirm-geometry');
        var old = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Voxelizing...';
        var success = await runVoxelization();
        btn.disabled = false;
        btn.textContent = old;
        if (success) await setWorkflowStep('geometry', 'Geometry voxelized');
      });
    }
    if ($('btn-confirm-domain')) {
      $('btn-confirm-domain').addEventListener('click', function () {
        setWorkflowStep('domain', 'Domain confirmed');
      });
    }
    if ($('btn-confirm-boundary')) {
      $('btn-confirm-boundary').addEventListener('click', function () {
        setWorkflowStep('boundary', 'Flow conditions applied');
      });
    }
    if ($('btn-confirm-solver')) {
      $('btn-confirm-solver').addEventListener('click', function () {
        setWorkflowStep('solver', 'Solver locked');
      });
    }

    if ($('btn-run')) $('btn-run').addEventListener('click', startSimulation);
    if ($('btn-pause')) $('btn-pause').addEventListener('click', pauseSimulation);
    if ($('btn-reset')) $('btn-reset').addEventListener('click', function () { resetSimulation(); });
    if ($('btn-export')) $('btn-export').addEventListener('click', exportCurrentRun);
    if ($('btn-screenshot')) $('btn-screenshot').addEventListener('click', captureScreenshot);

    document.querySelectorAll('.cfd-cam-btn[data-cfd-view]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        fitCfdCamera(btn.getAttribute('data-cfd-view'));
      });
    });
    document.addEventListener('keydown', function (ev) {
      var target = ev.target;
      var tag = target && target.tagName;
      if (ev.ctrlKey || ev.metaKey || ev.altKey || (target && /^(INPUT|SELECT|TEXTAREA|BUTTON|A)$/.test(tag))) return;
      if (ev.code === 'KeyF' && !ev.repeat) {
        ev.preventDefault();
        fitCfdCamera('frame');
      }
    });
    if ($('btn-home')) {
      $('btn-home').addEventListener('click', function (e) {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        navigateHome();
      });
    }

    if ($('btn-session-resume')) {
      $('btn-session-resume').addEventListener('click', function () {
        hideSessionModal();
        applyPendingSession();
      });
    }
    if ($('btn-session-fresh')) {
      $('btn-session-fresh').addEventListener('click', function () {
        hideSessionModal();
        state._pendingSession = null;
        if (state.obs) state.obs.clearSession();
        logValidation('Starting fresh session.', 'info');
      });
    }

    $('s-field').addEventListener('change', function (e) {
      state.viz.field = e.target.value;
      state.viz.needsUpdate = true;
      updateLegend();
    });
    $('s-colormap').addEventListener('change', function (e) {
      state.viz.colormap = e.target.value;
      state.viz.needsUpdate = true;
      updateLegend();
    });
    $('s-slice-pos').addEventListener('input', function (e) {
      state.viz.slicePos = parseFloat(e.target.value) || 0;
      setText('v-slice-pos', state.viz.slicePos.toFixed(2) + ' m');
      state.viz.needsUpdate = true;
    });
    document.querySelectorAll('[data-axis]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('[data-axis]').forEach(function (b) { b.classList.remove('is-active'); });
        btn.classList.add('is-active');
        state.viz.sliceAxis = btn.dataset.axis;
        updateSliderRanges();
        state.viz.needsUpdate = true;
      });
    });
    $('s-seed-count').addEventListener('input', function (e) {
      state.viz.streamlineSeeds = parseInt(e.target.value, 10) || 64;
      setText('v-seed-count', String(state.viz.streamlineSeeds));
      state.viz.needsUpdate = true;
    });
    $('s-max-steps').addEventListener('input', function (e) {
      state.viz.streamlineSteps = parseInt(e.target.value, 10) || 240;
      setText('v-max-steps', String(state.viz.streamlineSteps));
      state.viz.needsUpdate = true;
    });
    $('c-auto-range').addEventListener('change', function (e) {
      state.viz.autoRange = e.target.checked;
      state.viz.needsUpdate = true;
    });
    $('i-range-min').addEventListener('input', function (e) {
      var v = parseFloat(e.target.value);
      if (Number.isFinite(v)) {
        state.viz.autoRange = false;
        $('c-auto-range').checked = false;
        state.viz.range.min = v;
        state.viz.needsUpdate = true;
      }
    });
    $('i-range-max').addEventListener('input', function (e) {
      var v = parseFloat(e.target.value);
      if (Number.isFinite(v)) {
        state.viz.autoRange = false;
        $('c-auto-range').checked = false;
        state.viz.range.max = v;
        state.viz.needsUpdate = true;
      }
    });
    $('c-show-geo').addEventListener('change', function (e) {
      state.viz.showGeo = e.target.checked;
      applyVizMode();
    });

    function bindRange(id, labelId, fn) {
      var s = $(id);
      if (!s) return;
      s.addEventListener('input', function () {
        setText(labelId, fn(s.value));
        syncCFDUI();
      });
    }

    bindRange('s-domain-x', 'v-domain-x', function (v) {
      state.domain.x = parseFloat(v);
      recomputeIsotropicGrid();
      buildDomainBox();
      updateSliderRanges();
      invalidateWorkflowFrom('domain');
      return state.domain.x.toFixed(1) + ' m';
    });
    bindRange('s-domain-y', 'v-domain-y', function (v) {
      state.domain.y = parseFloat(v);
      recomputeIsotropicGrid();
      buildDomainBox();
      updateSliderRanges();
      invalidateWorkflowFrom('domain');
      return state.domain.y.toFixed(1) + ' m';
    });
    bindRange('s-domain-z', 'v-domain-z', function (v) {
      state.domain.z = parseFloat(v);
      recomputeIsotropicGrid();
      buildDomainBox();
      updateSliderRanges();
      invalidateWorkflowFrom('domain');
      return state.domain.z.toFixed(1) + ' m';
    });

    var gridSel = $('s-grid');
    if (gridSel) {
      gridSel.addEventListener('change', function () {
        var tier = parseInt(gridSel.value, 10) || 64;
        var capCheck = getCapabilityFor(state.solver.mode, [tier, tier, tier]);
        if (!capCheck.actions.run.supported && state.executionTier !== 'full') {
          var maxAllowed = state.executionTier === 'demo' ? 32 : 64;
          tier = Math.min(tier, maxAllowed);
          gridSel.value = String(tier);
          toast('Hardware tier limits grid tier to ' + maxAllowed + '³.', 'warn');
        }
        state.solver.gridTier = tier;
        recomputeIsotropicGrid();
        invalidateWorkflowFrom('geometry');
      });
    }

    bindRange('s-tau', 'v-tau', function (v) {
      state.solver.tau = parseFloat(v);
      invalidateWorkflowFrom('solver');
      return state.solver.tau.toFixed(3);
    });

    var solverMode = $('s-solver-mode');
    if (solverMode) {
      solverMode.addEventListener('change', function (e) {
        state.solver.mode = e.target.value;
        invalidateWorkflowFrom('solver');
        updateRegimeState(null);
      });
    }

    bindRange('s-steps', 'v-steps', function (v) {
      state.solver.stepsPerFrame = parseInt(v, 10) || 6;
      return String(state.solver.stepsPerFrame);
    });
    bindRange('s-target-iter', 'v-target-iter', function (v) {
      state.solver.targetIter = parseInt(v, 10) || 1200;
      return String(state.solver.targetIter);
    });
    bindRange('s-inlet', 'v-inlet', function (v) {
      state.solver.inletSpeed = parseFloat(v);
      invalidateWorkflowFrom('boundary');
      return state.solver.inletSpeed.toFixed(3) + ' lu/ts';
    });

    var inletDir = $('s-inlet-dir');
    if (inletDir) {
      inletDir.addEventListener('change', function (e) {
        state.solver.inletDir = e.target.value;
        buildDomainBox();
        invalidateWorkflowFrom('boundary');
      });
    }

    bindRange('s-phys-speed', 'v-phys-speed', function (v) {
      state.solver.uPhysical = parseFloat(v);
      invalidateWorkflowFrom('boundary');
      return state.solver.uPhysical.toFixed(2) + ' m/s';
    });

    var fluidSel = $('s-fluid');
    if (fluidSel) {
      fluidSel.addEventListener('change', function (e) {
        state.solver.fluid = e.target.value;
        invalidateWorkflowFrom('boundary');
      });
    }

    syncControlsFromState();
    syncCFDUI();
    drawConvergenceGraph();
  }

  function applyVizMode() {
    if (!state.mesh.object) return;
    var mode = state.viz.mode;
    var isVoxel = mode === 'voxel';

    if (!state.workflow.inspect && (mode === 'slice' || mode === 'streamlines' || mode === 'surface')) {
      return;
    }

    if (state.mesh.object) state.mesh.object.visible = state.viz.showGeo && !isVoxel;
    if (state.mesh.wireframe) state.mesh.wireframe.visible = state.viz.showGeo && !isVoxel && (mode === 'wireframe' || mode === 'solid');
    if (state.mesh.voxelPoints) state.mesh.voxelPoints.visible = isVoxel;

    if (!isVoxel && state.mesh.object.material) {
      state.mesh.object.material.wireframe = (mode === 'wireframe');
      state.mesh.object.material.opacity = (mode === 'wireframe') ? 0.6 : 1;
      state.mesh.object.material.transparent = (mode === 'wireframe');
      if (mode !== 'surface' && state.mesh.object.geometry.attributes.color) {
        state.mesh.object.geometry.deleteAttribute('color');
        state.mesh.object.material.vertexColors = false;
      }
      state.mesh.object.material.needsUpdate = true;
    }

    if (mode === 'surface' && state.mesh.object) {
      state.mesh.object.visible = true;
    }

    $('ctl-slice-group').style.display = (mode === 'slice') ? 'block' : 'none';
    $('ctl-streamline-group').style.display = (mode === 'streamlines') ? 'block' : 'none';

    if (state.viz.sliceMesh) state.viz.sliceMesh.visible = (mode === 'slice');
    if (state.viz.streamlineLines) state.viz.streamlineLines.visible = (mode === 'streamlines');

    if (mode === 'slice' || mode === 'streamlines' || mode === 'surface') {
      state.viz.needsUpdate = true;
    }
    updateLegend();
  }

  function computeActiveFieldInfo() {
    var mode = state.viz.mode;
    var activeField = (mode === 'streamlines' && state.viz.field === 'pressure')
      ? 'velocity_mag'
      : state.viz.field;

    var activeRange = { min: state.viz.range.min, max: state.viz.range.max };
    if (state.viz.autoRange && state.latestFields) {
      if (activeField === 'pressure') {
        var pArr = state.latestFields.pressure;
        var pMin = Infinity, pMax = -Infinity;
        for (var i = 0; i < pArr.length; i++) {
          if (state.voxelMask && state.voxelMask[i] > 0) continue;
          var pv = pArr[i];
          if (pv < pMin) pMin = pv;
          if (pv > pMax) pMax = pv;
        }
        if (Number.isFinite(pMin) && Number.isFinite(pMax)) {
          var absMax = Math.max(Math.abs(pMin), Math.abs(pMax), 1e-4);
          activeRange = { min: -absMax, max: absMax };
        }
      } else {
        var mArr = state.latestFields.momentum;
        var vMax = 1e-4;
        for (var j = 0; j < mArr.length; j += 3) {
          var mag = Math.hypot(mArr[j], mArr[j + 1], mArr[j + 2]);
          if (mag > vMax) vMax = mag;
        }
        activeRange = { min: 0, max: Math.max(vMax, state.solver.inletSpeed * 1.25) };
      }
      state.viz.range = { ...activeRange };
    } else if (Math.abs(activeRange.max - activeRange.min) < 1e-12) {
      activeRange.max = activeRange.min + 1e-6;
    }
    return { activeField, activeRange };
  }

  function updatePostVisuals() {
    if (!state.supportsKernel || !state.workflow.inspect || !state.viz.needsUpdate || !state.latestFields) return;

    var gridAABB = {
      min: [-state.domain.x / 2, -state.domain.y / 2, -state.domain.z / 2],
      max: [state.domain.x / 2, state.domain.y / 2, state.domain.z / 2]
    };

    if (!state.viz.post) {
      state.viz.post = new WindSimPost.PostProcessor(
        [state.solver.gridX, state.solver.gridY, state.solver.gridZ],
        gridAABB,
        state.latestFields,
        state.voxelMask
      );
    } else {
      state.viz.post.updateFields(state.latestFields);
    }

    var mode = state.viz.mode;
    var post = state.viz.post;
    var info = computeActiveFieldInfo();
    state.viz.needsUpdate = false;

    if (mode === 'slice') {
      if (state.viz.sliceMesh) {
        state.scene.remove(state.viz.sliceMesh);
        disposeObject3D(state.viz.sliceMesh);
      }
      state.viz.sliceMesh = post.createSlice(state.viz.sliceAxis, state.viz.slicePos, info.activeField, state.viz.colormap, info.activeRange);
      state.scene.add(state.viz.sliceMesh);
    }

    if (mode === 'streamlines') {
      if (state.viz.streamlineLines) {
        state.scene.remove(state.viz.streamlineLines);
        disposeObject3D(state.viz.streamlineLines);
      }
      var seeds = [];
      var inletDir = state.solver.inletDir;
      var scount = Math.max(2, Math.round(Math.sqrt(state.viz.streamlineSeeds)));
      var dx = state.domain.x, dy = state.domain.y, dz = state.domain.z;

      for (var i = 0; i < scount; i++) {
        for (var j = 0; j < scount; j++) {
          var sx, sy, sz;
          if (inletDir === '+x') {
            sx = -dx / 2 + dx * 0.03;
            sy = -dy / 2 + (i + 0.5) * (dy / scount);
            sz = -dz / 2 + (j + 0.5) * (dz / scount);
          } else if (inletDir === '-x') {
            sx = dx / 2 - dx * 0.03;
            sy = -dy / 2 + (i + 0.5) * (dy / scount);
            sz = -dz / 2 + (j + 0.5) * (dz / scount);
          } else if (inletDir === '+z') {
            sx = -dx / 2 + (i + 0.5) * (dx / scount);
            sy = -dy / 2 + (j + 0.5) * (dy / scount);
            sz = -dz / 2 + dz * 0.03;
          } else {
            sx = -dx / 2 + (i + 0.5) * (dx / scount);
            sy = -dy / 2 + (j + 0.5) * (dy / scount);
            sz = dz / 2 - dz * 0.03;
          }
          seeds.push(new THREE.Vector3(sx, sy, sz));
        }
      }

      state.viz.streamlineLines = post.createStreamlines(seeds, {
        maxSteps: state.viz.streamlineSteps,
        colormapName: state.viz.colormap,
        range: info.activeRange,
        fieldType: info.activeField
      });
      state.scene.add(state.viz.streamlineLines);
    }

    if (mode === 'surface' && state.mesh.object) {
      post.mapSurface(state.mesh.object, info.activeField, state.viz.colormap, info.activeRange);
    }

    if (state.viz.sliceMesh) state.viz.sliceMesh.visible = (mode === 'slice');
    if (state.viz.streamlineLines) state.viz.streamlineLines.visible = (mode === 'streamlines');

    updateLegend(info);
  }

  function updateLegend(infoOpt) {
    var legend = $('vp-legend');
    if (!legend) return;
    if (state.viz.mode === 'solid' || state.viz.mode === 'wireframe' || state.viz.mode === 'voxel') {
      legend.style.display = 'none';
      return;
    }
    legend.style.display = 'block';
    var activeField = infoOpt ? infoOpt.activeField : ((state.viz.mode === 'streamlines' && state.viz.field === 'pressure') ? 'velocity_mag' : state.viz.field);
    var activeRange = infoOpt ? infoOpt.activeRange : state.viz.range;

    var titleEl = legend.querySelector('.cfd-legend-title');
    var rangeEls = legend.querySelectorAll('.cfd-legend-range span');
    if (titleEl) {
      titleEl.textContent = activeField === 'pressure' ? 'Pressure (ρ − ρ₀)/3' : 'Velocity |u| (lu/ts)';
    }
    if (rangeEls.length >= 3) {
      rangeEls[0].textContent = fmtNum(activeRange.min, 4);
      rangeEls[1].textContent = fmtNum(0.5 * (activeRange.min + activeRange.max), 4);
      rangeEls[2].textContent = fmtNum(activeRange.max, 4);
    }
    var bar = legend.querySelector('.cfd-legend-bar');
    if (bar && root.WindSimPost && typeof WindSimPost.getCssGradient === 'function') {
      bar.style.background = WindSimPost.getCssGradient(state.viz.colormap);
    }
  }

  function updateVoxelPoints() {
    if (!state.voxelMask) return;
    if (state.mesh.voxelPoints) {
      state.scene.remove(state.mesh.voxelPoints);
      disposeObject3D(state.mesh.voxelPoints);
      state.mesh.voxelPoints = null;
    }

    var nx = state.solver.gridX, ny = state.solver.gridY, nz = state.solver.gridZ;
    var minX = -state.domain.x / 2, minY = -state.domain.y / 2, minZ = -state.domain.z / 2;
    var vx = state.domain.x / nx, vy = state.domain.y / ny, vz = state.domain.z / nz;
    var pos = [], col = [];
    var cSurf = new THREE.Color(0xe8715a);
    var cInt = new THREE.Color(0x64748b);

    for (var k = 0; k < nz; k++) {
      for (var j = 0; j < ny; j++) {
        var rowOff = nx * (j + ny * k);
        for (var i = 0; i < nx; i++) {
          var v = state.voxelMask[i + rowOff];
          if (v === 0) continue;
          pos.push(minX + (i + 0.5) * vx, minY + (j + 0.5) * vy, minZ + (k + 0.5) * vz);
          var c = v === 1 ? cSurf : cInt;
          col.push(c.r, c.g, c.b);
        }
      }
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    state.mesh.voxelPoints = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ size: Math.max(0.03, Math.min(vx, vy, vz) * 0.65), vertexColors: true, transparent: true, opacity: 0.85 })
    );
    state.mesh.voxelPoints.visible = (state.viz.mode === 'voxel');
    state.scene.add(state.mesh.voxelPoints);
  }

  function updateStatusBar() {
    setText('sb-grid', state.solver.gridX + '×' + state.solver.gridY + '×' + state.solver.gridZ);
    setText('sb-tau', state.solver.tau.toFixed(3));
    setText('sb-inlet', state.solver.inletSpeed.toFixed(3));
    setText('sb-mode', state.solver.mode.toUpperCase());
    setText('r-solver-mode', state.solver.mode.toUpperCase());

    var diag = state.lastDiag;
    var diagMatchesEpoch = Boolean(diag && state.supportsKernel && state.lastDiagEpoch === state.solverEpoch);
    if (diag) {
      setText('sb-iter', String(diag.iteration));
      if (diagMatchesEpoch && diag.mode) {
        state.solver.mode = diag.mode;
      }
      var activeMode = (diagMatchesEpoch && diag.mode) ? diag.mode : state.solver.mode;
      setText('sb-mode', state.solver.mode.toUpperCase());
      setText('r-solver-mode', activeMode.toUpperCase());

      if (diag.effectiveViscosity) {
        var ev = diag.effectiveViscosity;
        setText('r-nu-eff', ev.nuMean.toExponential(2) + ' (' + ev.nuMin.toExponential(1) + '–' + ev.nuMax.toExponential(1) + ')');
        setText('r-tau-eff', ev.tauMean.toFixed(4) + ' (' + ev.tauMin.toFixed(4) + '–' + ev.tauMax.toFixed(4) + ')');
        setText('r-les-clamps', ev.lastStepClampCount + ' step / ' + ev.totalTauClampCount + ' total');
        setText('r-les-cs', ev.mode === 'les' ? ev.smagorinskyCs.toFixed(3) : '—');
      }

      if (diag.coefficients) {
        var c = diag.coefficients;
        state.results.drag = c.dragForce;
        state.results.lift = c.liftForce;
        state.results.side = c.sideForce;
        state.results.rawDrag = c.rawDrag;
        state.results.rawLift = c.rawLift;
        state.results.rawSide = c.rawSide;
        state.results.cd = c.cd;
        state.results.cl = c.cl;
        state.results.cs = c.cs;
        state.results.dynamicPressure = c.dynamicPressure;

        setText('r-raw-drag', fmtNum(c.rawDrag, 5));
        setText('r-raw-lift', fmtNum(c.rawLift, 5));
        setText('r-raw-side', fmtNum(c.rawSide, 5));

        var physOk = state.regime && state.regime.physicalForcesAvailable;
        setText('r-force-drag', physOk ? fmtNum(c.dragForce, 3) : 'MATCH only');
        setText('r-force-lift', physOk ? fmtNum(c.liftForce, 3) : 'MATCH only');
        setText('r-force-side', physOk ? fmtNum(c.sideForce, 3) : 'MATCH only');

        var coeffAvail = state.regime ? state.regime.coefficientAvailability : { available: false, status: 'unavailable', reason: 'Pending' };
        if (coeffAvail.available) {
          setText('r-coeff-drag', fmtNum(c.cd, 4));
          setText('r-coeff-lift', fmtNum(c.cl, 4));
          setText('r-coeff-side', fmtNum(c.cs, 4));
        } else {
          var tag = coeffAvail.status.toUpperCase();
          setText('r-coeff-drag', tag);
          setText('r-coeff-lift', tag);
          setText('r-coeff-side', tag);
        }

        setText('r-ref-area', fmtNum(state.results.refArea, 4));
        setText('r-ref-method', state.results.areaMethod);
        setText('r-dyn-pres', fmtNum(c.dynamicPressure, 2));
        setText('r-cf-scale', c.calibration.forceScale > 0 ? c.calibration.forceScale.toExponential(3) : '—');
        setText('r-anchors', c.calibration.uPhysical + ' m/s, ' + c.calibration.rhoPhysical + ' kg/m³');
        setText('r-re-target', c.calibration.Re_target > 0 ? c.calibration.Re_target.toExponential(2) : '—');
        setText('r-re-actual', c.calibration.Re_actual > 0 ? c.calibration.Re_actual.toFixed(1) : '—');

        var statusEl = $('r-cal-status');
        var reasonEl = $('r-cal-reason');
        if (statusEl) {
          statusEl.textContent = coeffAvail.status.toUpperCase() + (c.calibration.status ? ' (' + c.calibration.status + ')' : '');
          statusEl.style.color = coeffAvail.available ? 'var(--ws-ok)' : (coeffAvail.status === 'settling' ? 'var(--ws-warn)' : 'var(--ws-err)');
        }
        if (reasonEl) reasonEl.textContent = coeffAvail.reason || '—';
      }

      setText('r-maxvel', fmtNum(diag.maxVelocity, 4));
      setText('r-mass-err', fmtNum(diag.massDrift * 100, 4) + '%');
    }

    var convStatusEl = $('r-conv-status');
    if (convStatusEl) {
      if (state.solver.divergenceHalt) {
        convStatusEl.textContent = 'HALTED';
        convStatusEl.style.color = 'var(--ws-err)';
      } else if (state.solver.running) {
        convStatusEl.textContent = 'Running';
        convStatusEl.style.color = 'var(--ws-accent)';
      } else if (state.solver.paused) {
        convStatusEl.textContent = 'Paused';
        convStatusEl.style.color = 'var(--ws-warn)';
      } else if (state.supportsKernel) {
        convStatusEl.textContent = 'Ready';
        convStatusEl.style.color = 'var(--ws-ok)';
      } else {
        convStatusEl.textContent = 'Idle';
        convStatusEl.style.color = '';
      }
    }
  }

  async function initExecutionTier() {
    var cpuCores = navigator.hardwareConcurrency || 4;
    var devMem = navigator.deviceMemory || 4;
    var storageEst = { quota: 0, usage: 0 };
    if (navigator.storage && navigator.storage.estimate) {
      try { storageEst = await navigator.storage.estimate(); } catch (_err) {}
    }

    state.hardware.cpuCores = cpuCores;
    state.hardware.memoryGB = devMem;
    state.hardware.storage = storageEst;
    state.executionTier = (cpuCores >= 8 && devMem >= 8) ? 'full' : (cpuCores >= 4 && devMem >= 4 ? 'reduced' : 'demo');
    state.gpuReady = !!state.renderer;
    state.hardware.gpuReady = state.gpuReady;
    state.hardware.rendererTier = state.executionTier;

    updateGPUStatus(
      state.gpuReady ? 'ready' : 'error',
      state.gpuReady ? (state.solverClient && state.solverClient.useWorker ? 'Worker LBM Ready' : 'CPU LBM Ready') : 'WebGL Unavailable'
    );
    enforceTierLimits();
    updateRegimeState(null);
    syncCFDUI();
    return state.gpuReady;
  }

  function enforceTierLimits() {
    var tierStr = state.executionTier.toUpperCase();
    setText('wf-tier-badge', tierStr);
    setText('r-tier', tierStr);

    var sel = $('s-grid');
    if (!sel) return;
    var maxAllowed = state.executionTier === 'demo' ? 32 : (state.executionTier === 'reduced' ? 64 : 128);
    Array.from(sel.options).forEach(function (opt) {
      if (!opt.dataset.baseLabel) opt.dataset.baseLabel = opt.textContent;
      var val = parseInt(opt.value, 10);
      var blocked = val > maxAllowed;
      opt.disabled = blocked;
      opt.textContent = blocked ? (opt.dataset.baseLabel + ' (Exceeds ' + tierStr + ' cap)') : opt.dataset.baseLabel;
    });
    if (state.solver.gridTier > maxAllowed) {
      state.solver.gridTier = maxAllowed;
      sel.value = String(maxAllowed);
      recomputeIsotropicGrid();
    }
  }

  function updateGPUStatus(status, label) {
    var dot = $('status-dot');
    var txt = $('status-text');
    if (dot) {
      dot.className = 'cfd-status-dot ' + (status === 'ready' ? 'is-ready' : (status === 'running' ? 'is-running' : 'is-error'));
    }
    if (txt) txt.textContent = label;
  }

  function updateCamera() {
    var c = state.controls;
    state.camera.position.set(
      c.target.x + c.distance * Math.sin(c.yaw) * Math.cos(c.pitch),
      c.target.y + c.distance * Math.sin(c.pitch),
      c.target.z + c.distance * Math.cos(c.yaw) * Math.cos(c.pitch)
    );
    state.camera.lookAt(c.target.x, c.target.y, c.target.z);
  }

  function resize() {
    var vp = $('cfd-viewport');
    if (!vp || !state.renderer || !state.camera) return;
    var w = Math.max(1, vp.clientWidth);
    var h = Math.max(1, vp.clientHeight);
    state.camera.aspect = w / h;
    state.camera.updateProjectionMatrix();
    state.renderer.setSize(w, h, false);
  }

  function installInput() {
    if (state.orbitControls) return;
    var vp = $('cfd-viewport');
    if (!vp) return;
    vp.addEventListener('pointerdown', function (e) {
      state.controls.dragging = true;
      state.controls.lastX = e.clientX;
      state.controls.lastY = e.clientY;
      vp.setPointerCapture(e.pointerId);
    });
    vp.addEventListener('pointermove', function (e) {
      if (!state.controls.dragging) return;
      state.controls.yaw -= (e.clientX - state.controls.lastX) * 0.007;
      state.controls.pitch = clamp(state.controls.pitch + (e.clientY - state.controls.lastY) * 0.007, 0.05, Math.PI / 2 - 0.05);
      state.controls.lastX = e.clientX;
      state.controls.lastY = e.clientY;
      updateCamera();
    });
    vp.addEventListener('pointerup', function () { state.controls.dragging = false; });
    vp.addEventListener('pointercancel', function () { state.controls.dragging = false; });
    vp.addEventListener('wheel', function (e) {
      state.controls.distance = clamp(state.controls.distance + e.deltaY * 0.01, 2, 45);
      updateCamera();
      e.preventDefault();
    }, { passive: false });
  }

  async function advanceWorkerStep() {
    if (!state.solver.running || state.workerBusy || !state.solverClient || !state.supportsKernel) return;
    const epoch = state.solverEpoch;
    state.workerBusy = true;
    try {
      var isFieldMode = state.viz.mode === 'slice' || state.viz.mode === 'streamlines' || state.viz.mode === 'surface';
      var wantsFields = isFieldMode && (state.viz.needsUpdate || (state.solver.iteration % 24 === 0));
      var res = await state.solverClient.step(state.solver.stepsPerFrame, wantsFields);
      if (epoch !== state.solverEpoch || !state.solver.running) return;

      if (res.stepResult && res.stepResult.status !== 'ok') {
        if (res.diagnostics && res.diagnostics.isDiverged) {
          state.lastDiag = res.diagnostics;
          state.lastDiagEpoch = epoch;
          handleDivergence(res.diagnostics);
        } else {
          pauseSimulation();
          updateGPUStatus('error', res.stepResult.message || 'Solver step error');
        }
        return;
      }

      var diag = res.diagnostics;
      state.lastDiag = diag;
      state.lastDiagEpoch = epoch;
      if (res.fields) {
        state.latestFields = res.fields;
        if (isFieldMode) state.viz.needsUpdate = true;
      }

      if (diag.isDiverged) {
        handleDivergence(diag);
        return;
      }

      state.solver.iteration = diag.iteration;
      if (state.solver.iteration >= 100 && !state.workflow.inspect) {
        state.workflow.inspect = true;
        if (isFieldMode) state.viz.needsUpdate = true;
      }

      state.convHistory.push({
        iter: diag.iteration,
        res: diag.maxResidual,
        cd: diag.coefficients ? diag.coefficients.cd : null
      });
      if (state.convHistory.length > 240) state.convHistory.shift();

      updateRegimeState(diag);
      syncCFDUI();
      drawConvergenceGraph();

      var freq = state.diagnosticMode ? 1 : 60;
      if (state.obs && diag.iteration % freq === 0) {
        state.obs.log({
          iter: diag.iteration,
          drift: diag.massDrift,
          residual: diag.maxResidual,
          uMax: diag.maxVelocity,
          mode: diag.mode,
          tauClampCount: diag.effectiveViscosity ? diag.effectiveViscosity.lastStepClampCount : 0,
          Re_actual: diag.coefficients && diag.coefficients.calibration ? diag.coefficients.calibration.Re_actual : null,
          forces: {
            rawDrag: diag.coefficients ? diag.coefficients.rawDrag : 0,
            rawLift: diag.coefficients ? diag.coefficients.rawLift : 0,
            cd: diag.coefficients ? diag.coefficients.cd : null,
            cl: diag.coefficients ? diag.coefficients.cl : null
          },
          regime: state.regime,
          timeMs: res.stepResult ? res.stepResult.computeTimeMs : 0
        });
      }

      if (state.solver.iteration >= state.solver.targetIter) {
        state.solver.running = false;
        state.solver.paused = true;
        updateGPUStatus('ready', 'Target ' + state.solver.targetIter + ' Complete');
        logValidation('Target iteration (' + state.solver.targetIter + ') reached cleanly.', 'success');
        toast('Target ' + state.solver.targetIter + ' iterations complete', 'ok');
        if (isFieldMode && state.solverClient) {
          var finalFields = await state.solverClient.getFields();
          if (epoch !== state.solverEpoch) return;
          state.latestFields = finalFields;
          state.viz.needsUpdate = true;
        }
        syncCFDUI();
        saveSimulationState();
      } else if (diag.iteration % 120 === 0) {
        saveSimulationState();
      }
    } catch (err) {
      if (epoch !== state.solverEpoch) return;
      pauseSimulation();
      logValidation('Solver step failed: ' + (err && err.message ? err.message : 'unknown error'), 'error');
    } finally {
      if (epoch === state.solverEpoch) {
        state.workerBusy = false;
      }
    }
  }

  function loop(ts) {
    requestAnimationFrame(loop);
    if (document.hidden) return;

    var dt = state.lastTs ? (ts - state.lastTs) / 1000 : 1 / 60;
    state.lastTs = ts;

    state.fpsFrames++;
    state.fpsAccum += dt;
    if (state.fpsAccum >= 0.5) {
      state.fpsValue = Math.round(state.fpsFrames / state.fpsAccum);
      setText('sb-fps', String(state.fpsValue));
      state.fpsFrames = 0;
      state.fpsAccum = 0;
    }

    if (state.solver.running) {
      advanceWorkerStep();
    }

    if (state.workflow.inspect && state.viz.needsUpdate) {
      updatePostVisuals();
    }

    if (state.orbitControls) {
      state.orbitControls.update();
    }

    if (state.renderer && state.scene && state.camera && state.gpuReady) {
      state.renderer.render(state.scene, state.camera);
      drawAxisGizmo();
      state.frameCount++;
    }
  }

  async function boot() {
    if (root.WindSimTransition && typeof root.WindSimTransition.playArrival === 'function') {
      root.WindSimTransition.playArrival();
    }
    state.solverClient = new SolverClient();
    setText('r-kernel', state.solverClient.useWorker ? 'Web Worker D3Q19 LBM' : 'CPU LBM Fallback (Main Thread)');

    initScene();
    installInput();
    bindUI();
    installNavigationGuards();
    await initExecutionTier();
    await loadSimulationState();

    requestAnimationFrame(loop);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  root.CFDEngine = {
    state,
    setMesh,
    MESHES,
    CASE_PRESETS,
    quickRunPreset,
    startSimulation,
    pauseSimulation,
    resetSimulation,
    exportCurrentRun,
    captureScreenshot,
    navigateHome
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
