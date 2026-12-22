(function (root) {
  'use strict';

  var D = root.WindSimData;
  var P = root.WindSimPhysics;
  var U = root.WindSimUtils;

  function $(id) {
    return document.getElementById(id);
  }

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
  }

  function clone(value) {
    if (U && typeof U.deepClone === 'function') return U.deepClone(value);
    return JSON.parse(JSON.stringify(value));
  }

  function toast(msg, kind) {
    if (U && typeof U.showToast === 'function') {
      U.showToast(msg, kind || 'info');
    }
  }

  function storageGet(key, fallback) {
    if (U && U.safeStorage) return U.safeStorage.get(key, fallback);
    try { return localStorage.getItem(key); } catch (_e) { return fallback; }
  }

  function storageSet(key, val) {
    if (U && U.safeStorage) return U.safeStorage.set(key, val);
    try { localStorage.setItem(key, val); return true; } catch (_e) { return false; }
  }

  function activeSolver(app) {
    return app && app.solver ? app.solver : P;
  }

  function displayFrame(app) {
    return app && typeof app.getDisplayFrame === 'function' ? app.getDisplayFrame() : null;
  }

  function displayBody(app) {
    var frame = displayFrame(app);
    return frame ? frame.body : app.state.body;
  }

  function displayEnergy(app) {
    var frame = displayFrame(app);
    return frame ? frame.energy : app.state.energy;
  }

  function displayForceHistory(app) {
    return app && typeof app.getDisplayForceHistory === 'function' ? app.getDisplayForceHistory() : app.state.forceHistory;
  }

  function displayTime(app) {
    var frame = displayFrame(app);
    return frame ? frame.time : app.state.time;
  }

  function vecLength(source) {
    return Math.hypot(source.x, source.y, source.z);
  }

  var EXPERIMENT_FIELDS = [
    { value: 'wind_speed', label: 'Wind Speed' },
    { value: 'wind_heading', label: 'Wind Heading' },
    { value: 'wind_elevation', label: 'Wind Elevation' },
    { value: 'altitude', label: 'Altitude' },
    { value: 'mode_strength', label: 'Mode Strength' }
  ];

  function setToggle(el, on) {
    if (!el) return;
    var active = !!on;
    el.classList.toggle('is-on', active);
    if (el.getAttribute('role') === 'switch') {
      el.setAttribute('aria-checked', String(active));
    } else if (el.tagName === 'BUTTON') {
      el.setAttribute('aria-pressed', String(active));
    }
  }

  function formatMass(mass) {
    return mass >= 0.1 ? mass.toFixed(3) + ' kg' : (mass * 1000).toFixed(2) + ' g';
  }

  function isResizableObject(app) {
    var def = D.OBJ_DEFS[app.cfg.objKey];
    return !!def && (def.shape === 'box' || def.shape === 'brick');
  }

  function titleizeKey(key) {
    if (U && typeof U.titleize === 'function') return U.titleize(key);
    return key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/\b\w/g, function (m) { return m.toUpperCase(); });
  }

  var LAYOUT_STORAGE_KEY = 'windsim3d-layout-v5';
  var DEFAULT_LAYOUT = { sidebarWidth: 320 };

  function compactDrawerMode() {
    return window.matchMedia('(max-width:1024px)').matches;
  }

  function compactOverlayMode() {
    return window.matchMedia('(max-width:980px)').matches;
  }

  function clampSidebarWidth(value) {
    var viewport = Math.max(760, window.innerWidth || 1280);
    return clamp(Math.round(value), 280, Math.min(460, viewport - 260));
  }

  function loadLayoutState() {
    try {
      var raw = storageGet(LAYOUT_STORAGE_KEY, null);
      var parsed = raw ? JSON.parse(raw) : null;
      return {
        sidebarWidth: parsed && Number.isFinite(parsed.sidebarWidth)
          ? clampSidebarWidth(parsed.sidebarWidth)
          : DEFAULT_LAYOUT.sidebarWidth
      };
    } catch (_e) {
      return { sidebarWidth: DEFAULT_LAYOUT.sidebarWidth };
    }
  }

  function saveLayoutState(app) {
    if (!app.layoutState) return;
    storageSet(LAYOUT_STORAGE_KEY, JSON.stringify(app.layoutState));
  }

  function applyLayoutState(app, persist) {
    if (!app.layoutState) app.layoutState = loadLayoutState();
    app.layoutState.sidebarWidth = clampSidebarWidth(app.layoutState.sidebarWidth);
    document.documentElement.style.setProperty('--sidebar-width', app.layoutState.sidebarWidth + 'px');
    if (typeof app.resizeRenderer === 'function' && !compactDrawerMode()) {
      app.resizeRenderer();
    }
    if (persist) saveLayoutState(app);
  }

  function resetLayoutState(app) {
    app.layoutState = { sidebarWidth: DEFAULT_LAYOUT.sidebarWidth };
    applyLayoutState(app, true);
    toast('Workspace layout reset.', 'info');
  }

  function loadScenarioList(normalizeFn) {
    try {
      var raw = storageGet(D.STORAGE_KEY, null);
      var parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(function (entry) {
        if (!entry || typeof entry.name !== 'string' || !entry.name.trim() || !entry.scenario || typeof entry.scenario !== 'object') {
          return false;
        }
        if (typeof normalizeFn === 'function') {
          try {
            normalizeFn(entry.scenario);
          } catch (_err) {
            return false;
          }
        }
        return true;
      });
    } catch (_e) {
      return [];
    }
  }

  function saveScenarioList(app) {
    storageSet(D.STORAGE_KEY, JSON.stringify(app.savedScenarios));
  }

  function loadExperimentList() {
    try {
      var raw = storageGet(D.EXPERIMENT_STORAGE_KEY, null);
      var parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      var variables = new Set(['wind_speed', 'wind_heading', 'wind_elevation', 'altitude', 'mode_strength']);
      return parsed.filter(function (entry) {
        return entry && typeof entry.id === 'string' && entry.id && typeof entry.name === 'string' &&
          entry.name && entry.baseScenario && typeof entry.baseScenario === 'object' && !Array.isArray(entry.baseScenario) &&
          entry.sweep && variables.has(entry.sweep.variable) && Number.isFinite(entry.sweep.start) &&
          Number.isFinite(entry.sweep.end) && Number.isInteger(entry.sweep.steps) && entry.sweep.steps >= 1 && entry.sweep.steps <= 41 &&
          Array.isArray(entry.rows) && entry.rows.every(function (row) {
            return row && typeof row === 'object' && Number.isFinite(row.sweep_value);
          });
      });
    } catch (_e) {
      return [];
    }
  }

  function saveExperimentList(app) {
    storageSet(D.EXPERIMENT_STORAGE_KEY, JSON.stringify(app.state.experiment.savedRuns));
  }

  function populateSelect(select, entries) {
    if (!select) return;
    select.textContent = '';
    entries.forEach(function (entry) {
      var option = document.createElement('option');
      option.value = entry.value;
      option.textContent = entry.label;
      if (entry.disabled) option.disabled = true;
      select.appendChild(option);
    });
  }

  function refreshSavedScenarioSelect(app) {
    var select = $('savedScenarioSelect');
    if (!select) return;
    var hasItems = app.savedScenarios.length > 0;
    var options = hasItems
      ? app.savedScenarios.map(function (entry) { return { value: entry.name, label: entry.name }; })
      : [{ value: '', label: 'No saved scenarios', disabled: true }];
    populateSelect(select, options);
    select.value = hasItems ? app.savedScenarios[0].name : '';
    if ($('loadScenarioBtn')) $('loadScenarioBtn').disabled = !hasItems;
    if ($('deleteScenarioBtn')) $('deleteScenarioBtn').disabled = !hasItems;
  }

  function refreshSavedSweepSelect(app) {
    var select = $('savedSweepSelect');
    if (!select) return;
    var runs = app.state.experiment.savedRuns || [];
    var options = runs.length
      ? runs.map(function (run) {
        return {
          value: run.id,
          label: run.name + ' (' + (run.objectLabel || run.objectKey || 'object') + ')'
        };
      })
      : [{ value: '', label: 'No saved sweeps', disabled: true }];
    populateSelect(select, options);
    if (!runs.length) {
      select.value = '';
      app.state.experiment.selectedSavedId = '';
      return;
    }
    if (!app.state.experiment.selectedSavedId || !runs.some(function (run) { return run.id === app.state.experiment.selectedSavedId; })) {
      app.state.experiment.selectedSavedId = runs[0].id;
    }
    select.value = app.state.experiment.selectedSavedId;
  }

  function populateStaticSelects(app) {
    if (root.WindSimSolvers) {
      populateSelect($('solverSelect'), root.WindSimSolvers.listSolvers().map(function (s) {
        return { value: s.key, label: s.label };
      }));
    }
    var presetEntries = Object.keys(D.PRESETS).map(function (key) {
      return { value: key, label: D.PRESETS[key].label || titleizeKey(key) };
    });
    presetEntries.push({ value: '__custom__', label: 'Custom Scenario', disabled: true });
    populateSelect($('presetSelect'), presetEntries);

    populateSelect($('objSelect'), Object.keys(D.OBJ_DEFS).map(function (key) {
      return { value: key, label: D.OBJ_DEFS[key].label };
    }));
    populateSelect($('windModeSelect'), Object.keys(D.WIND_MODES).map(function (key) {
      return { value: key, label: D.WIND_MODES[key].label };
    }));
    populateSelect($('flowSlicePlaneSelect'), Object.keys(D.FLOW_SLICE_PLANES).map(function (key) {
      return { value: key, label: D.FLOW_SLICE_PLANES[key].label };
    }));
    populateSelect($('sweepVarSelect'), EXPERIMENT_FIELDS);
    populateSelect($('validationSelect'), [{ value: '', label: 'Select Validation Case' }].concat(Object.keys(D.VALIDATION_CASES).map(function (key) {
      return { value: key, label: D.VALIDATION_CASES[key].label };
    })));
    refreshSavedScenarioSelect(app);
  }

  function syncPresetDescription(app) {
    var select = $('presetSelect');
    var descEl = $('presetDesc');
    var key = app.currentPresetName;
    if (key && D.PRESETS[key]) {
      if (select) select.value = key;
      if (descEl) descEl.textContent = D.PRESETS[key].desc || '';
    } else {
      if (select) select.value = '__custom__';
      if (descEl) descEl.textContent = 'Custom configuration active.';
    }
  }

  function markCustomPreset(app) {
    if (!app.currentPresetName) return;
    app.currentPresetName = '';
    syncPresetDescription(app);
  }

  function syncOverlayVisibility(app) {
    var isCompact = compactOverlayMode();
    if (!app.overlayState) {
      app.overlayState = {
        energy: !isCompact,
        legend: false,
        graph: !isCompact && app.cfg.analysis.graph,
        lastCompact: isCompact
      };
    } else if (app.overlayState.lastCompact !== isCompact) {
      app.overlayState.lastCompact = isCompact;
      if (isCompact) {
        app.overlayState.energy = false;
        app.overlayState.legend = false;
        app.overlayState.graph = false;
      }
    }
    var energyPanel = $('energy-panel');
    var legendPanel = $('legend-panel');
    var graphPanel = $('graphPanel');
    if (energyPanel) energyPanel.classList.toggle('overlay-hidden', !app.overlayState.energy);
    if (legendPanel) legendPanel.classList.toggle('overlay-hidden', !app.overlayState.legend);
    if (graphPanel) {
      var showGraph = !!app.overlayState.graph && !!app.cfg.analysis.graph;
      graphPanel.classList.toggle('overlay-hidden', !showGraph);
    }
    setToggle($('toggleEnergyBtn'), app.overlayState.energy);
    setToggle($('toggleLegendBtn'), app.overlayState.legend);
    setToggle($('toggleGraphBtn'), app.overlayState.graph && app.cfg.analysis.graph);
  }

  function syncScenarioControls(app) {
    var cfg = app.cfg;
    if ($('solverSelect')) $('solverSelect').value = cfg.solverKey || 'sandbox';
    if ($('objSelect')) $('objSelect').value = cfg.objKey;
    if ($('surfSelect')) $('surfSelect').value = cfg.surfKey;
    syncPresetDescription(app);
    if ($('windModeSelect')) $('windModeSelect').value = cfg.wind.mode;
    if ($('seedInput')) $('seedInput').value = String(cfg.seed);

    $('sSpeed').value = cfg.wind.speed;
    $('vSpeed').textContent = cfg.wind.speed.toFixed(1) + ' m/s';
    $('beaufort').textContent = P.beaufort(cfg.wind.speed);

    $('sAzim').value = cfg.wind.azim;
    $('vAzim').textContent = cfg.wind.azim.toFixed(0) + ' deg';
    $('azimLbl').textContent = P.headingSummary(cfg.wind.azim);

    $('sElev').value = cfg.wind.elev;
    $('vElev').textContent = cfg.wind.elev.toFixed(0) + ' deg';
    $('elevLbl').textContent = cfg.wind.elev === 0 ? 'Horizontal' : (cfg.wind.elev > 0 ? cfg.wind.elev.toFixed(0) + ' deg upward' : Math.abs(cfg.wind.elev).toFixed(0) + ' deg downward');

    $('sTurb').value = cfg.wind.turb;
    $('vTurb').textContent = cfg.wind.turb.toFixed(0) + '%';
    $('sGust').value = cfg.wind.gust;
    $('vGust').textContent = cfg.wind.gust.toFixed(0) + '%';
    $('sModeStrength').value = cfg.wind.modeStrength;
    $('vModeStrength').textContent = cfg.wind.modeStrength.toFixed(0) + '%';

    $('sH0').value = cfg.launch.h0;
    $('vH0').textContent = cfg.launch.h0.toFixed(1) + ' m';
    $('sVX').value = cfg.launch.vx;
    $('vVX').textContent = cfg.launch.vx.toFixed(0) + ' m/s';
    $('sVY').value = cfg.launch.vy;
    $('vVY').textContent = cfg.launch.vy.toFixed(0) + ' m/s';
    $('sVZ').value = cfg.launch.vz;
    $('vVZ').textContent = cfg.launch.vz.toFixed(0) + ' m/s';
    $('sOX').value = cfg.launch.omx;
    $('vOX').textContent = cfg.launch.omx.toFixed(0) + ' r/s';
    $('sOY').value = cfg.launch.omy;
    $('vOY').textContent = cfg.launch.omy.toFixed(0) + ' r/s';
    $('sOZ').value = cfg.launch.omz;
    $('vOZ').textContent = cfg.launch.omz.toFixed(0) + ' r/s';

    $('sAlt').value = cfg.altitude;
    $('vAlt').textContent = cfg.altitude.toFixed(0) + ' m';
    $('sCeil').value = cfg.world.ceiling;
    $('vCeil').textContent = cfg.world.ceiling.toFixed(0) + ' m';
    $('sPCount').value = cfg.visuals.particleCount;
    $('vPCount').textContent = String(cfg.visuals.particleCount);
    $('sPSize').value = cfg.visuals.particleSize;
    $('vPSize').textContent = cfg.visuals.particleSize.toFixed(2);
    $('sTrailLen').value = cfg.visuals.trailMax;
    $('vTrailLen').textContent = String(cfg.visuals.trailMax);
    $('sSimRate').value = cfg.simRate;
    $('vSimRate').textContent = cfg.simRate.toFixed(2) + 'x';

    $('sChamberW').value = cfg.world.halfWidth * 2;
    $('vChamberW').textContent = (cfg.world.halfWidth * 2).toFixed(0) + ' m';
    $('sChamberD').value = cfg.world.halfDepth * 2;
    $('vChamberD').textContent = (cfg.world.halfDepth * 2).toFixed(0) + ' m';

    $('sCamDist').value = cfg.camera.distance;
    $('vCamDist').textContent = cfg.camera.distance.toFixed(1) + ' m';
    var camYawDeg = THREE.MathUtils.radToDeg(cfg.camera.yaw);
    var camPitchDeg = THREE.MathUtils.radToDeg(cfg.camera.pitch);
    $('sCamYaw').value = camYawDeg;
    $('vCamYaw').textContent = camYawDeg.toFixed(0) + ' deg';
    $('sCamPitch').value = camPitchDeg;
    $('vCamPitch').textContent = camPitchDeg.toFixed(0) + ' deg';
    $('sFov').value = cfg.camera.fov;
    $('vFov').textContent = cfg.camera.fov.toFixed(0) + ' deg';
    $('sCamLag').value = cfg.camera.lag;
    $('vCamLag').textContent = cfg.camera.lag.toFixed(2);

    setToggle($('tCamFollow'), cfg.camera.follow);
    setToggle($('tGrav'), cfg.env.grav);
    setToggle($('tPart'), cfg.env.part);
    setToggle($('tTrail'), cfg.env.trail);
    setToggle($('tBounce'), cfg.env.bounce);
    setToggle($('tForce'), cfg.env.force);
    setToggle($('tMagnus'), cfg.env.magnus);
    setToggle($('tRotation'), cfg.env.rotation);
    setToggle($('tReCd'), cfg.env.reCd);
    setToggle($('tSpinViz'), cfg.env.spinViz);
    setToggle($('tWallCollision'), cfg.world.collision);
    setToggle($('tMountedMode'), cfg.testMode === 'mounted');
    setToggle($('tForceLabels'), cfg.analysis.forceLabels);
    setToggle($('tRuler'), cfg.analysis.ruler);
    setToggle($('tImpactMarkers'), cfg.analysis.impacts);
    setToggle($('tGraph'), cfg.analysis.graph);
    setToggle($('tCompareTrail'), cfg.analysis.compare);
    setToggle($('tRangeGuides'), cfg.analysis.rangeGuides !== false);
    setToggle($('tFlowSlice'), cfg.analysis.flowSlice);

    $('flowSlicePlaneSelect').value = cfg.analysis.flowSlicePlane;
    $('sFlowSliceH').max = String(Math.max(1, Math.round(cfg.world.ceiling)));
    $('sFlowSliceH').value = clamp(cfg.analysis.flowSliceHeight, 0.5, cfg.world.ceiling);
    $('vFlowSliceH').textContent = cfg.analysis.flowSliceHeight.toFixed(1) + ' m';
    var maxSpan = Math.max(12, Math.round(Math.min(cfg.world.halfWidth * 2, cfg.world.halfDepth * 2)));
    $('sFlowSliceSpan').max = String(maxSpan);
    $('sFlowSliceSpan').value = clamp(cfg.analysis.flowSliceSpan, 12, maxSpan);
    $('vFlowSliceSpan').textContent = cfg.analysis.flowSliceSpan.toFixed(0) + ' m';

    syncGeometryControls(app);
    syncOverlayVisibility(app);
  }

  function syncExperimentPanel(app) {
    var experiment = app.state.experiment;
    var report = $('experimentReport');
    var compareReport = $('experimentCompareReport');
    if (!report || !compareReport) return;

    function formatCoeff(value) {
      return Number.isFinite(value) ? value.toFixed(3) : 'n/a';
    }

    refreshSavedSweepSelect(app);
    var selectedRun = experiment.savedRuns.find(function (run) { return run.id === experiment.selectedSavedId; }) || null;
    $('sweepVarSelect').value = experiment.variable;
    $('sweepStartInput').value = String(experiment.start);
    $('sweepEndInput').value = String(experiment.end);
    $('sweepStepsInput').value = String(experiment.steps);
    $('exportSweepBtn').disabled = !experiment.rows.length;
    $('saveSweepBtn').disabled = !experiment.rows.length;
    $('compareSweepBtn').disabled = !experiment.rows.length || !selectedRun;
    $('useSavedSweepBtn').disabled = !selectedRun;
    $('deleteSweepBtn').disabled = !selectedRun;

    if (!experiment.rows.length) {
      report.textContent = 'No sweep run.';
    } else {
      var lines = experiment.rows.map(function (row) {
        return row.sweep_value.toFixed(2) + ' ' + row.sweep_unit +
          ' | drag ' + row.drag_N.toFixed(3) +
          ' N | lift ' + row.lift_N.toFixed(3) +
          ' N | Cd ' + formatCoeff(row.cd_current) +
          ' | Re ' + (row.reynolds > 1e6 ? (row.reynolds / 1e6).toFixed(2) + 'M' : (row.reynolds > 1e3 ? (row.reynolds / 1e3).toFixed(1) + 'k' : row.reynolds.toFixed(0)));
      });
      report.textContent = 'Mounted sweep: ' + experiment.variable + (experiment.dirty ? ' [stale]' : '') + '\nrows: ' + experiment.rows.length + '\n\n' + lines.join('\n');
    }

    if (experiment.comparison && experiment.comparison.text) {
      compareReport.textContent = experiment.comparison.text;
    } else if (selectedRun) {
      compareReport.textContent =
        'Selected saved sweep: ' + selectedRun.name + '\n' +
        'rows: ' + selectedRun.rows.length + '\n' +
        'object: ' + (selectedRun.objectLabel || selectedRun.objectKey || 'unknown') + '\n' +
        'mode: ' + (selectedRun.windMode || 'unknown') + '\n' +
        'Click Compare to evaluate deltas against the current sweep.';
    } else {
      compareReport.textContent = 'No saved comparison yet.';
    }
  }

  function syncFlowProbeInfo(app) {
    var info = $('flowSliceInfo');
    if (!info) return;
    var stats = app.render && app.render.flowProbeStats ? app.render.flowProbeStats : null;
    if (!app.cfg.analysis.flowSlice || !stats || !stats.active) {
      info.textContent = 'Probe slice off.';
      return;
    }

    var fixedAxis = (stats.fixedAxis || 'y').toUpperCase();
    var secondSpan = Number.isFinite(stats.sectionHeight) ? stats.sectionHeight : stats.span;
    var speedLine = stats.projected
      ? 'in-plane mean ' + stats.meanSpeed.toFixed(2) + ' m/s | peak ' + stats.peakSpeed.toFixed(2) + ' m/s'
      : 'mean speed ' + stats.meanSpeed.toFixed(2) + ' m/s | peak ' + stats.peakSpeed.toFixed(2) + ' m/s';
    var sampledLine = stats.projected
      ? '\nfull sampled mean ' + stats.sampledMeanSpeed.toFixed(2) + ' m/s | peak ' + stats.sampledPeakSpeed.toFixed(2) + ' m/s'
      : '';

    info.textContent =
      'Reduced-order flow slice | ' + stats.planeLabel + '\n' +
      'samples: ' + stats.sampleCount +
      ' | fixed ' + fixedAxis + ' ' + stats.fixedValue.toFixed(1) + ' m' +
      ' | span ' + stats.span.toFixed(0) + ' m' +
      (stats.planeKey === 'horizontal' ? '' : ' x ' + secondSpan.toFixed(0) + ' m') + '\n' +
      speedLine +
      sampledLine + '\n' +
      'anchor x ' + stats.anchorX.toFixed(1) + ' m | z ' + stats.anchorZ.toFixed(1) + ' m';
  }

  function syncStatus(app) {
    var pauseText = app.state.playback.active ? 'Resume Live' : (app.state.paused ? 'Play' : 'Pause');
    if ($('pauseBtn')) $('pauseBtn').textContent = pauseText;
    if ($('topbarPauseBtn')) $('topbarPauseBtn').textContent = pauseText;

    var sTxt = $('sTxt');
    if (!sTxt) return;
    if (app.state.playback.active) {
      sTxt.textContent = 'PLAYBACK';
      sTxt.className = 'sp';
      return;
    }
    if (app.state.validation && !app.state.validation.result && !app.state.paused) {
      sTxt.textContent = 'VALIDATING';
      sTxt.className = 'sr';
      return;
    }
    if (app.cfg.testMode === 'mounted' && !app.state.paused) {
      sTxt.textContent = 'MOUNTED';
      sTxt.className = 'sr';
      return;
    }
    sTxt.textContent = app.state.paused ? 'PAUSED' : 'RUNNING';
    sTxt.className = app.state.paused ? 'sp' : 'sr';
  }

  function syncValidationUi(app, timeVal) {
    var validation = app.state.validation;
    if (!validation) {
      if (app.ui.validationPill) app.ui.validationPill.style.display = 'none';
      return;
    }
    if (app.ui.validationPill) app.ui.validationPill.style.display = 'block';
    if (!validation.result) {
      if (app.ui.validationPill) {
        app.ui.validationPill.textContent = 'VALIDATION RUNNING';
        app.ui.validationPill.style.color = 'var(--ws-warn)';
      }
      if (app.ui.validationReport) {
        app.ui.validationReport.textContent = validation.label + '\ntime: ' + timeVal.toFixed(2) + ' / ' + validation.endTime.toFixed(2) + ' s';
      }
      return;
    }
    var pass = validation.result.passed === validation.result.total;
    if (app.ui.validationPill) {
      app.ui.validationPill.textContent = pass ? 'VALIDATION PASS' : 'VALIDATION WARN';
      app.ui.validationPill.style.color = pass ? 'var(--ws-ok)' : 'var(--ws-warn)';
    }
    if (app.ui.validationReport) {
      app.ui.validationReport.textContent = validation.label + '\nchecks: ' + validation.result.passed + ' / ' + validation.result.total + '\n\n' + validation.result.text;
    }
  }

  function syncGeometryControls(app) {
    var panel = $('objectGeometryPanel');
    if (!panel) return;
    var scale = app.cfg.objectScale || { x: 1, y: 1, z: 1 };
    var def = activeSolver(app).resolveObjectDef(app.cfg.objKey, app.cfg);
    var base = D.OBJ_DEFS[app.cfg.objKey];
    var visible = isResizableObject(app);

    panel.hidden = !visible;
    $('sObjScaleX').value = scale.x;
    $('sObjScaleY').value = scale.y;
    $('sObjScaleZ').value = scale.z;
    $('vObjScaleX').textContent = scale.x.toFixed(2) + 'x';
    $('vObjScaleY').textContent = scale.y.toFixed(2) + 'x';
    $('vObjScaleZ').textContent = scale.z.toFixed(2) + 'x';

    if (!visible) {
      $('objectScaleNote').textContent = 'Size controls are available for box-like objects.';
      return;
    }

    var density = base.mass / Math.max(1e-6, base.dims[0] * base.dims[1] * base.dims[2]);
    $('objectScaleNote').textContent =
      'Dims ' + def.dims[0].toFixed(3) + ' x ' + def.dims[1].toFixed(3) + ' x ' + def.dims[2].toFixed(3) +
      ' m | rho ' + density.toFixed(0) + ' kg/m³';
  }

  function updateStaticPanels(app) {
    var def = activeSolver(app).resolveObjectDef(app.cfg.objKey, app.cfg);
    var surface = D.SURFACES[app.cfg.surfKey];
    var solverProfile = (D.SOLVER_PROFILES && D.SOLVER_PROFILES[app.cfg.solverKey]) || D.SOLVER_PROFILES.sandbox;
    if (!def || !surface) return;

    $('iMass').textContent = formatMass(def.mass);
    $('iCd').textContent = def.Cd0.toFixed(2);
    $('iR').textContent = (def.r * 100).toFixed(1) + ' cm';
    $('iArea').textContent = (def.area * 1e4).toFixed(def.area >= 0.01 ? 0 : 1) + ' cm²';
    $('iI').textContent = (def.inertia[1] / Math.max(1e-8, def.mass * def.r * def.r)).toFixed(3);
    $('iCdMode').textContent = def.aero.useCurve ? titleizeKey(def.aero.useCurve) : titleizeKey(def.aero.model);
    $('ppMs').textContent = (surface.mu_s * def.ground.muS).toFixed(3);
    $('ppMk').textContent = (surface.mu_k * def.ground.muK).toFixed(3);
    $('ppMr').textContent = (surface.mu_r * def.ground.muR).toFixed(3);
    $('ppCr').textContent = (surface.cr * def.crO * def.ground.bounce).toFixed(3);
    if ($('ppIntegrator')) $('ppIntegrator').textContent = solverProfile.integrator || 'Semi-implicit Euler 600 Hz';

    // Update validation/sweep button capabilities
    var caps = root.WindSimSolvers ? root.WindSimSolvers.getCapabilities(app.cfg.solverKey) : {};
    if ($('runSweepBtn')) $('runSweepBtn').disabled = caps.sampleMountedLoads === false;
    if ($('runValidationBtn')) $('runValidationBtn').disabled = caps.startValidation === false;

    syncGeometryControls(app);
  }

  function updateDynamicPanels(app) {
    var body = displayBody(app);
    var def = activeSolver(app).resolveObjectDef(app.cfg.objKey, app.cfg);
    if (!body || !def) return;

    var speed = vecLength(body.vel);
    var accel = vecLength(body.acc);
    var spinRps = vecLength(body.omegaBody) / D.TAU;
    var rhoPct = body.metrics.rho / D.RHO0 * 100;
    var energyTrans = 0.5 * def.mass * speed * speed;
    var energyRot = 0.5 * (
      def.inertia[0] * body.omegaBody.x * body.omegaBody.x +
      def.inertia[1] * body.omegaBody.y * body.omegaBody.y +
      def.inertia[2] * body.omegaBody.z * body.omegaBody.z
    );
    var energyPot = app.cfg.env.grav ? def.mass * D.GRAV * Math.max(0, body.pos.y - body.supportY) : 0;
    var energyState = displayEnergy(app) || { aeroWork: 0, contactLoss: 0 };

    $('hSpd').textContent = speed.toFixed(2) + ' m/s';
    $('hDrag').textContent = body.metrics.drag.toFixed(3) + ' N';
    $('hLift').textContent = body.metrics.lift.toFixed(3) + ' N';
    $('hNet').textContent = body.metrics.net.toFixed(3) + ' N';
    $('hAcc').textContent = accel.toFixed(2) + ' m/s²';
    $('hH').textContent = Math.max(0, body.pos.y).toFixed(2) + ' m';
    $('hX').textContent = body.pos.x.toFixed(2) + ' m';
    $('hZ').textContent = body.pos.z.toFixed(2) + ' m';
    $('hRe').textContent = body.metrics.Re > 1e6 ? (body.metrics.Re / 1e6).toFixed(2) + 'M' : (body.metrics.Re > 1e3 ? (body.metrics.Re / 1e3).toFixed(1) + 'k' : body.metrics.Re.toFixed(0));
    if ($('hMach')) $('hMach').textContent = (body.metrics.mach || 0).toFixed(3);
    $('hCd').textContent = body.metrics.Cd.toFixed(3);
    $('hSpin').textContent = spinRps.toFixed(2) + ' r/s';
    $('hHead').textContent = P.headingSummary(app.cfg.wind.azim);
    $('hRho').textContent = body.metrics.rho.toFixed(3) + ' kg/m³';
    $('hT').textContent = displayTime(app).toFixed(2) + ' s';
    if ($('hAoA')) $('hAoA').textContent = body.metrics.aoa.toFixed(1) + '°';

    $('eKet').textContent = energyTrans.toFixed(3) + ' J';
    $('eKer').textContent = energyRot.toFixed(3) + ' J';
    $('ePe').textContent = energyPot.toFixed(3) + ' J';
    $('eWw').textContent = energyState.aeroWork.toFixed(3) + ' J';
    $('eFl').textContent = energyState.contactLoss.toFixed(3) + ' J';

    $('ppRho').textContent = body.metrics.rho.toFixed(4) + ' kg/m³';
    if ($('ppMu')) $('ppMu').textContent = (body.metrics.mu || D.MU_AIR).toExponential(3) + ' Pa·s';
    if ($('ppMach')) $('ppMach').textContent = (body.metrics.mach || 0).toFixed(3);
    $('ppRe').textContent = body.metrics.Re.toFixed(0);
    $('ppCd').textContent = body.metrics.Cd.toFixed(4);
    $('rhoLbl').textContent = 'rho = ' + body.metrics.rho.toFixed(4) + ' kg/m³ (' + rhoPct.toFixed(0) + '% sea level)';
    $('tcount').textContent = app.state.telemetry.length.toLocaleString() + ' data points recorded';
  }

  // Cached graph canvas dimensions updated via ResizeObserver (zero per-frame reflow)
  var graphSize = { width: 312, height: 156 };

  function observeGraphCanvas(app) {
    var canvas = $('graphCanvas');
    if (!canvas) return;
    var wrap = canvas.parentElement;
    function measure() {
      var rect = (wrap || canvas).getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) {
        graphSize.width = Math.max(200, Math.round(rect.width));
        graphSize.height = Math.max(100, Math.round(rect.height));
        var dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(graphSize.width * dpr);
        canvas.height = Math.round(graphSize.height * dpr);
        if (app && app.render) app.render.dirty = true;
      }
    }
    measure();
    if (typeof ResizeObserver !== 'undefined' && wrap) {
      app._graphResizeObserver = new ResizeObserver(measure);
      app._graphResizeObserver.observe(wrap);
    }
  }

  function drawGraph(app) {
    var panel = $('graphPanel');
    if (!panel || panel.classList.contains('overlay-hidden')) return;
    if (!app.cfg.analysis.graph) return;

    var meta = $('graphMeta');
    if (meta) {
      meta.textContent = app.state.playback.active ? 'Playback' : (app.state.paused ? 'Paused' : 'Live 10s');
    }

    var canvas = $('graphCanvas');
    if (!canvas) return;
    var width = graphSize.width;
    var height = graphSize.height;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    var history = displayForceHistory(app);
    var padX = 38;
    var padY = 18;
    var plotWidth = Math.max(24, width - padX - 10);
    var plotHeight = Math.max(24, height - padY * 2);

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = '#E2E4E8';
    ctx.lineWidth = 1;
    for (var i = 0; i <= 4; i += 1) {
      var y = padY + i * plotHeight / 4;
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(width - 8, y);
      ctx.stroke();
    }
    for (var j = 0; j <= 4; j += 1) {
      var x = padX + j * plotWidth / 4;
      ctx.beginPath();
      ctx.moveTo(x, padY);
      ctx.lineTo(x, height - padY);
      ctx.stroke();
    }

    ctx.fillStyle = '#5C534E';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText('0 N', padX - 4, height - padY + 3);

    if (history.length < 2) return;
    var end = history[history.length - 1].time;
    var start = Math.max(0, end - 10);
    var span = Math.max(0.1, end - start);
    var maxForce = 1;
    for (var k = 0; k < history.length; k += 1) {
      var pt = history[k];
      if (pt.time >= start) {
        if (Number.isFinite(pt.drag)) maxForce = Math.max(maxForce, pt.drag);
        if (Number.isFinite(pt.lift)) maxForce = Math.max(maxForce, pt.lift);
        if (Number.isFinite(pt.net)) maxForce = Math.max(maxForce, pt.net);
      }
    }

    ctx.fillText(maxForce.toFixed(1) + ' N', padX - 4, padY + 3);
    ctx.textAlign = 'left';
    ctx.fillText('-' + span.toFixed(span < 9.5 ? 1 : 0) + 's', padX + 4, height - 3);
    ctx.fillText('now', width - 26, height - 3);

    function plot(metric, color) {
      var started = false;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (var m = 0; m < history.length; m += 1) {
        var point = history[m];
        if (point.time < start || !Number.isFinite(point[metric])) continue;
        var px = padX + (point.time - start) / span * plotWidth;
        var py = height - padY - (point[metric] / maxForce) * plotHeight;
        if (!started) {
          ctx.moveTo(px, py);
          started = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
    }

    plot('drag', '#0284C7');
    plot('lift', '#059669');
    plot('net', '#C4452B');

    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.fillStyle = '#0284C7';
    ctx.fillText('drag', padX, 11);
    ctx.fillStyle = '#059669';
    ctx.fillText('lift', padX + 38, 11);
    ctx.fillStyle = '#C4452B';
    ctx.fillText('net', padX + 72, 11);
  }

  function setOverlay(el, x, y, visible) {
    if (!el) return;
    el.style.display = visible ? 'block' : 'none';
    if (!visible) return;
    el.style.left = x.toFixed(1) + 'px';
    el.style.top = y.toFixed(1) + 'px';
  }

  function syncPlaybackControls(app) {
    var playback = app.state.playback;
    var count = typeof app.getPlaybackCount === 'function' ? app.getPlaybackCount() : 0;
    var active = playback.active;
    var index = count ? (active ? playback.frameIndex : count - 1) : 0;
    var slider = $('playbackScrub');
    var stat = $('playbackFrameStat');
    var info = $('playbackInfo');

    if (!slider) return;
    slider.max = String(Math.max(0, count - 1));
    slider.value = String(Math.max(0, index));
    slider.disabled = count < 2;
    if (stat) stat.textContent = count ? (index + 1) + ' / ' + count : '0 / 0';

    if (info) {
      if (!count) {
        info.textContent = 'No recorded frames yet. Run the simulation to build a timeline.';
      } else {
        var frame = app.getPlaybackFrameAt(Math.max(0, index));
        var stateLabel = active ? (playback.playing ? 'Playback running' : 'Playback paused') : 'Live view at latest frame';
        info.textContent = stateLabel + ' | t ' + (frame ? frame.time.toFixed(2) : '0.00') + ' s';
      }
    }

    $('playbackEnterBtn').disabled = count === 0;
    $('playbackExitBtn').disabled = !active;
    $('playbackPrevBtn').disabled = count === 0;
    $('playbackPlayBtn').disabled = count < 2;
    $('playbackNextBtn').disabled = count === 0;
    $('playbackLatestBtn').disabled = count === 0;
    $('playbackPlayBtn').textContent = playback.playing ? 'Pause' : 'Play';
  }

  function setupDrawerControls(app) {
    var sidebar = $('sidebar');
    var toggleBtn = $('ws-toggle-controls');
    var closeBtn = $('ws-close-controls');
    var scrim = $('ws-scrim');
    var mainEl = $('main');

    function setDrawerOpen(open) {
      var shouldOpen = !!open && compactDrawerMode();
      if (sidebar) sidebar.classList.toggle('is-open', shouldOpen);
      if (scrim) scrim.classList.toggle('is-visible', shouldOpen);
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(shouldOpen));
      if (mainEl) mainEl.inert = shouldOpen;
      if (shouldOpen && closeBtn) closeBtn.focus();
      else if (!shouldOpen && toggleBtn && document.activeElement && sidebar && sidebar.contains(document.activeElement)) {
        toggleBtn.focus();
      }
    }

    if (toggleBtn) {
      toggleBtn.addEventListener('click', function () {
        var isOpen = sidebar && sidebar.classList.contains('is-open');
        setDrawerOpen(!isOpen);
      });
    }
    if (closeBtn) {
      closeBtn.addEventListener('click', function () { setDrawerOpen(false); });
    }
    if (scrim) {
      scrim.addEventListener('click', function () { setDrawerOpen(false); });
    }
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && sidebar && sidebar.classList.contains('is-open')) {
        setDrawerOpen(false);
      }
    });
    window.addEventListener('resize', function () {
      if (!compactDrawerMode() && sidebar && sidebar.classList.contains('is-open')) {
        setDrawerOpen(false);
      }
      if (!app.layoutState) app.layoutState = loadLayoutState();
      applyLayoutState(app, false);
      syncOverlayVisibility(app);
    });
  }

  function bindSidebarResizer(app) {
    var resizer = $('sidebar-resizer');
    if (!resizer) return;
    resizer.addEventListener('pointerdown', function (event) {
      if (compactDrawerMode()) return;
      event.preventDefault();
      var startWidth = (app.layoutState && app.layoutState.sidebarWidth) || DEFAULT_LAYOUT.sidebarWidth;
      var startX = event.clientX;
      var pointerId = event.pointerId;
      if (resizer.setPointerCapture) {
        try { resizer.setPointerCapture(pointerId); } catch (_e) {}
      }
      document.body.classList.add('layout-dragging');

      function onMove(ev) {
        if (!app.layoutState) app.layoutState = loadLayoutState();
        app.layoutState.sidebarWidth = clampSidebarWidth(startWidth + (ev.clientX - startX));
        applyLayoutState(app, false);
      }
      function onEnd() {
        resizer.removeEventListener('pointermove', onMove);
        resizer.removeEventListener('pointerup', onEnd);
        resizer.removeEventListener('pointercancel', onEnd);
        window.removeEventListener('blur', onEnd);
        document.body.classList.remove('layout-dragging');
        saveLayoutState(app);
      }

      resizer.addEventListener('pointermove', onMove);
      resizer.addEventListener('pointerup', onEnd);
      resizer.addEventListener('pointercancel', onEnd);
      window.addEventListener('blur', onEnd);
    });
  }

  function bindEvents(app) {
    function bindRange(id, handler, marksCustom) {
      var el = $(id);
      if (!el) return;
      el.addEventListener('input', function (event) {
        handler(parseFloat(event.target.value));
        if (marksCustom) markCustomPreset(app);
        if (app.markExperimentDirty) app.markExperimentDirty();
        if (app.render) app.render.dirty = true;
      });
    }

    function bindSwitch(id, onToggle) {
      var el = $(id);
      if (!el) return;
      el.addEventListener('click', function () {
        onToggle();
        if (app.render) app.render.dirty = true;
      });
    }

    // Guided Presets
    if ($('presetSelect')) {
      $('presetSelect').addEventListener('change', function () {
        var key = $('presetSelect').value;
        if (key && key !== '__custom__' && D.PRESETS[key]) {
          app.applyPreset(key);
        }
      });
    }
    if ($('applyPresetBtn')) {
      $('applyPresetBtn').addEventListener('click', function () {
        var key = $('presetSelect') ? $('presetSelect').value : 'baseline';
        if (key && key !== '__custom__' && D.PRESETS[key]) {
          app.applyPreset(key);
        } else {
          app.applyPreset('baseline');
        }
      });
    }

    // Transport Actions (Sidebar + Topbar)
    [$('pauseBtn'), $('topbarPauseBtn')].forEach(function (btn) {
      if (btn) btn.addEventListener('click', function () { app.togglePause(); });
    });
    [$('resetBtn'), $('topbarResetBtn')].forEach(function (btn) {
      if (btn) btn.addEventListener('click', function () { app.resetObject(); });
    });

    // Primary Object / Solver / Surface
    if ($('solverSelect')) {
      $('solverSelect').addEventListener('change', function () {
        if (app.setSolver) app.setSolver($('solverSelect').value);
      });
    }
    if ($('objSelect')) {
      $('objSelect').addEventListener('change', function () {
        app.cfg.objKey = $('objSelect').value;
        app.cfg.objectScale = { x: 1, y: 1, z: 1 };
        markCustomPreset(app);
        app.resetObject('flight');
      });
    }
    if ($('surfSelect')) {
      $('surfSelect').addEventListener('change', function () {
        app.cfg.surfKey = $('surfSelect').value;
        markCustomPreset(app);
        if (app.refreshSurface) app.refreshSurface();
        if (app.markExperimentDirty) app.markExperimentDirty();
        updateStaticPanels(app);
      });
    }

    // Wind Controls
    bindRange('sSpeed', function (v) { app.cfg.wind.speed = v; $('vSpeed').textContent = v.toFixed(1) + ' m/s'; $('beaufort').textContent = P.beaufort(v); }, true);
    bindRange('sAzim', function (v) { app.cfg.wind.azim = P.wrap360(v); $('vAzim').textContent = app.cfg.wind.azim.toFixed(0) + ' deg'; $('azimLbl').textContent = P.headingSummary(app.cfg.wind.azim); }, true);
    bindRange('sElev', function (v) { app.cfg.wind.elev = v; $('vElev').textContent = v.toFixed(0) + ' deg'; $('elevLbl').textContent = v === 0 ? 'Horizontal' : (v > 0 ? v.toFixed(0) + ' deg upward' : Math.abs(v).toFixed(0) + ' deg downward'); }, true);
    bindRange('sTurb', function (v) { app.cfg.wind.turb = v; $('vTurb').textContent = v.toFixed(0) + '%'; }, true);
    bindRange('sGust', function (v) { app.cfg.wind.gust = v; $('vGust').textContent = v.toFixed(0) + '%'; }, true);
    bindRange('sModeStrength', function (v) { app.cfg.wind.modeStrength = v; $('vModeStrength').textContent = v.toFixed(0) + '%'; }, true);
    if ($('windModeSelect')) {
      $('windModeSelect').addEventListener('change', function () {
        app.cfg.wind.mode = $('windModeSelect').value;
        markCustomPreset(app);
        if (app.markExperimentDirty) app.markExperimentDirty();
        if (app.render) app.render.dirty = true;
      });
    }
    if ($('seedInput')) {
      $('seedInput').addEventListener('change', function () {
        app.cfg.seed = parseInt($('seedInput').value, 10) || 0;
        if (app.markExperimentDirty) app.markExperimentDirty();
        if (app.initParticles) app.initParticles();
      });
    }

    // Launch Controls
    bindRange('sH0', function (v) { app.cfg.launch.h0 = v; $('vH0').textContent = v.toFixed(1) + ' m'; }, true);
    bindRange('sVX', function (v) { app.cfg.launch.vx = v; $('vVX').textContent = v.toFixed(0) + ' m/s'; }, true);
    bindRange('sVY', function (v) { app.cfg.launch.vy = v; $('vVY').textContent = v.toFixed(0) + ' m/s'; }, true);
    bindRange('sVZ', function (v) { app.cfg.launch.vz = v; $('vVZ').textContent = v.toFixed(0) + ' m/s'; }, true);
    bindRange('sOX', function (v) { app.cfg.launch.omx = v; $('vOX').textContent = v.toFixed(0) + ' r/s'; }, true);
    bindRange('sOY', function (v) { app.cfg.launch.omy = v; $('vOY').textContent = v.toFixed(0) + ' r/s'; }, true);
    bindRange('sOZ', function (v) { app.cfg.launch.omz = v; $('vOZ').textContent = v.toFixed(0) + ' r/s'; }, true);

    // Environment & Chamber
    bindRange('sAlt', function (v) { app.cfg.altitude = v; $('vAlt').textContent = v.toFixed(0) + ' m'; }, true);
    bindRange('sCeil', function (v) { app.cfg.world.ceiling = v; $('vCeil').textContent = v.toFixed(0) + ' m'; app.updateChamber(); }, true);
    bindRange('sPCount', function (v) { app.cfg.visuals.particleCount = Math.round(v); $('vPCount').textContent = String(app.cfg.visuals.particleCount); app.initParticles(); }, false);
    bindRange('sPSize', function (v) { app.cfg.visuals.particleSize = v; $('vPSize').textContent = v.toFixed(2); app.setParticleSize(); }, false);
    bindRange('sTrailLen', function (v) { app.cfg.visuals.trailMax = Math.round(v); $('vTrailLen').textContent = String(app.cfg.visuals.trailMax); }, false);
    bindRange('sSimRate', function (v) { app.cfg.simRate = v; $('vSimRate').textContent = v.toFixed(2) + 'x'; }, false);
    bindRange('sChamberW', function (v) { app.cfg.world.halfWidth = v * 0.5; $('vChamberW').textContent = v.toFixed(0) + ' m'; app.updateChamber(); }, true);
    bindRange('sChamberD', function (v) { app.cfg.world.halfDepth = v * 0.5; $('vChamberD').textContent = v.toFixed(0) + ' m'; app.updateChamber(); }, true);

    // Camera & Scale
    bindRange('sCamDist', function (v) {
      app.cfg.camera.distance = v;
      $('vCamDist').textContent = (v < 1 ? v.toFixed(2) : v.toFixed(1)) + ' m';
      if (app.syncCameraFromConfig) app.syncCameraFromConfig(false);
    }, false);
    bindRange('sCamYaw', function (v) {
      app.cfg.camera.yaw = THREE.MathUtils.degToRad(v);
      $('vCamYaw').textContent = v.toFixed(0) + ' deg';
      if (app.syncCameraFromConfig) app.syncCameraFromConfig(false);
    }, false);
    bindRange('sCamPitch', function (v) {
      app.cfg.camera.pitch = THREE.MathUtils.degToRad(v);
      $('vCamPitch').textContent = v.toFixed(0) + ' deg';
      if (app.syncCameraFromConfig) app.syncCameraFromConfig(false);
    }, false);
    bindRange('sFov', function (v) { app.cfg.camera.fov = v; $('vFov').textContent = v.toFixed(0) + ' deg'; app.updateFov(); }, false);
    bindRange('sCamLag', function (v) { app.cfg.camera.lag = v; $('vCamLag').textContent = v.toFixed(2); }, false);

    // Viewport Camera Mode Dock + Frame Button + Compass Quick Views
    document.querySelectorAll('.ws-cam-btn[data-cam-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var mode = btn.getAttribute('data-cam-mode');
        if (app.setCameraMode) app.setCameraMode(mode);
      });
    });
    if ($('camFrameBtn')) {
      var frameToggle = 'inspect';
      $('camFrameBtn').addEventListener('click', function () {
        if (app.frameCamera) app.frameCamera(frameToggle, false);
        frameToggle = frameToggle === 'inspect' ? 'flight' : 'inspect';
      });
    }
    document.querySelectorAll('.ws-view-btn[data-cam-view]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var view = btn.getAttribute('data-cam-view');
        if (app.snapCameraView) app.snapCameraView(view);
      });
    });

    bindRange('sObjScaleX', function (v) { app.cfg.objectScale.x = v; $('vObjScaleX').textContent = v.toFixed(2) + 'x'; app.updateObjectScale(); }, true);
    bindRange('sObjScaleY', function (v) { app.cfg.objectScale.y = v; $('vObjScaleY').textContent = v.toFixed(2) + 'x'; app.updateObjectScale(); }, true);
    bindRange('sObjScaleZ', function (v) { app.cfg.objectScale.z = v; $('vObjScaleZ').textContent = v.toFixed(2) + 'x'; app.updateObjectScale(); }, true);

    // Environment & Analysis Switches
    ['grav', 'part', 'trail', 'bounce', 'force', 'magnus', 'rotation', 'reCd', 'spinViz'].forEach(function (key) {
      var idMap = { grav: 'tGrav', part: 'tPart', trail: 'tTrail', bounce: 'tBounce', force: 'tForce', magnus: 'tMagnus', rotation: 'tRotation', reCd: 'tReCd', spinViz: 'tSpinViz' };
      bindSwitch(idMap[key], function () { app.toggleEnv(key); });
    });

    bindSwitch('tCamFollow', function () { app.toggleCamFollow(); });
    bindSwitch('tWallCollision', function () {
      app.cfg.world.collision = !app.cfg.world.collision;
      setToggle($('tWallCollision'), app.cfg.world.collision);
    });
    bindSwitch('tMountedMode', function () {
      app.cfg.testMode = app.cfg.testMode === 'mounted' ? 'free' : 'mounted';
      setToggle($('tMountedMode'), app.cfg.testMode === 'mounted');
      app.resetObject();
    });
    bindSwitch('tForceLabels', function () { app.cfg.analysis.forceLabels = !app.cfg.analysis.forceLabels; setToggle($('tForceLabels'), app.cfg.analysis.forceLabels); });
    bindSwitch('tRuler', function () { app.cfg.analysis.ruler = !app.cfg.analysis.ruler; setToggle($('tRuler'), app.cfg.analysis.ruler); });
    bindSwitch('tImpactMarkers', function () { app.cfg.analysis.impacts = !app.cfg.analysis.impacts; setToggle($('tImpactMarkers'), app.cfg.analysis.impacts); });
    bindSwitch('tGraph', function () {
      app.cfg.analysis.graph = !app.cfg.analysis.graph;
      setToggle($('tGraph'), app.cfg.analysis.graph);
      if (app.overlayState) app.overlayState.graph = app.cfg.analysis.graph;
      syncOverlayVisibility(app);
    });
    bindSwitch('tCompareTrail', function () { app.cfg.analysis.compare = !app.cfg.analysis.compare; setToggle($('tCompareTrail'), app.cfg.analysis.compare); });
    bindSwitch('tRangeGuides', function () {
      app.cfg.analysis.rangeGuides = app.cfg.analysis.rangeGuides === false;
      setToggle($('tRangeGuides'), app.cfg.analysis.rangeGuides);
    });
    bindSwitch('tFlowSlice', function () {
      app.cfg.analysis.flowSlice = !app.cfg.analysis.flowSlice;
      setToggle($('tFlowSlice'), app.cfg.analysis.flowSlice);
      if (app.updateFlowProbeSlice) app.updateFlowProbeSlice();
      syncFlowProbeInfo(app);
    });

    // Viewport Overlay Chips
    if ($('toggleEnergyBtn')) {
      $('toggleEnergyBtn').addEventListener('click', function () {
        if (!app.overlayState) return;
        app.overlayState.energy = !app.overlayState.energy;
        syncOverlayVisibility(app);
      });
    }
    if ($('toggleLegendBtn')) {
      $('toggleLegendBtn').addEventListener('click', function () {
        if (!app.overlayState) return;
        app.overlayState.legend = !app.overlayState.legend;
        syncOverlayVisibility(app);
      });
    }
    if ($('toggleGraphBtn')) {
      $('toggleGraphBtn').addEventListener('click', function () {
        if (!app.overlayState) return;
        app.overlayState.graph = !app.overlayState.graph;
        app.cfg.analysis.graph = app.overlayState.graph;
        setToggle($('tGraph'), app.cfg.analysis.graph);
        syncOverlayVisibility(app);
        if (app.overlayState.graph) drawGraph(app);
      });
    }

    // Bottom Telemetry Expand Toggle
    if ($('hudMoreBtn')) {
      $('hudMoreBtn').addEventListener('click', function () {
        var hud = $('hud');
        var expanded = hud.classList.toggle('show-all');
        $('hudMoreBtn').setAttribute('aria-expanded', String(expanded));
        $('hudMoreBtn').textContent = expanded ? 'Fewer metrics' : 'More metrics';
      });
    }

    // Flow Slice Controls
    if ($('flowSlicePlaneSelect')) {
      $('flowSlicePlaneSelect').addEventListener('change', function () {
        app.cfg.analysis.flowSlicePlane = $('flowSlicePlaneSelect').value;
        if (app.updateFlowProbeSlice) app.updateFlowProbeSlice();
        syncFlowProbeInfo(app);
        if (app.render) app.render.dirty = true;
      });
    }
    bindRange('sFlowSliceH', function (v) {
      app.cfg.analysis.flowSliceHeight = v;
      $('vFlowSliceH').textContent = v.toFixed(1) + ' m';
      if (app.updateFlowProbeSlice) app.updateFlowProbeSlice();
      syncFlowProbeInfo(app);
    }, false);
    bindRange('sFlowSliceSpan', function (v) {
      app.cfg.analysis.flowSliceSpan = v;
      $('vFlowSliceSpan').textContent = v.toFixed(0) + ' m';
      if (app.updateFlowProbeSlice) app.updateFlowProbeSlice();
      syncFlowProbeInfo(app);
    }, false);

    // Camera / Layout / Telemetry / Box Reset Buttons
    if ($('resetCamBtn')) $('resetCamBtn').addEventListener('click', function () { app.resetCamera(true); });
    if ($('resetLayoutBtn')) $('resetLayoutBtn').addEventListener('click', function () { resetLayoutState(app); });
    if ($('clearImpactsBtn')) $('clearImpactsBtn').addEventListener('click', function () { app.state.impacts = []; if (app.render) app.render.dirty = true; });
    if ($('downloadCsvBtn')) $('downloadCsvBtn').addEventListener('click', function () { app.downloadCSV(); });
    if ($('clearTelemetryBtn')) $('clearTelemetryBtn').addEventListener('click', function () { app.clearTelemetry(); });
    if ($('resetObjectScaleBtn')) {
      $('resetObjectScaleBtn').addEventListener('click', function () {
        app.cfg.objectScale = { x: 1, y: 1, z: 1 };
        syncGeometryControls(app);
        app.updateObjectScale();
      });
    }

    // Scenarios (inline name input, non-blocking toasts)
    if ($('saveScenarioBtn')) {
      $('saveScenarioBtn').addEventListener('click', function () {
        var input = $('scenarioNameInput');
        var rawName = input ? input.value.trim() : '';
        var name = rawName || ((D.OBJ_DEFS[app.cfg.objKey] ? D.OBJ_DEFS[app.cfg.objKey].label : app.cfg.objKey) + ' ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
        var existing = app.savedScenarios.findIndex(function (entry) { return entry.name === name; });
        var payload = { name: name, scenario: activeSolver(app).defaultScenarioSnapshot(app) };
        if (existing >= 0) app.savedScenarios.splice(existing, 1, payload);
        else app.savedScenarios.unshift(payload);
        saveScenarioList(app);
        refreshSavedScenarioSelect(app);
        $('savedScenarioSelect').value = name;
        if (input) input.value = '';
        toast('Saved scenario "' + name + '".', 'ok');
      });
    }

    if ($('loadScenarioBtn')) {
      $('loadScenarioBtn').addEventListener('click', function () {
        var name = $('savedScenarioSelect').value;
        var entry = app.savedScenarios.find(function (item) { return item.name === name; });
        if (!entry) return;
        app.currentPresetName = '';
        app.applyScenario(entry.scenario);
        toast('Loaded scenario "' + name + '".', 'ok');
      });
    }

    if ($('deleteScenarioBtn')) {
      $('deleteScenarioBtn').addEventListener('click', function () {
        var name = $('savedScenarioSelect').value;
        if (!name) return;
        app.savedScenarios = app.savedScenarios.filter(function (item) { return item.name !== name; });
        saveScenarioList(app);
        refreshSavedScenarioSelect(app);
        toast('Deleted scenario "' + name + '".', 'info');
      });
    }

    if ($('exportScenarioBtn')) {
      $('exportScenarioBtn').addEventListener('click', function () {
        var blob = new Blob([JSON.stringify(activeSolver(app).defaultScenarioSnapshot(app), null, 2)], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'windsim_scenario.json';
        a.click();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        toast('Exported scenario JSON.', 'ok');
      });
    }

    if ($('importScenarioBtn')) {
      $('importScenarioBtn').addEventListener('click', function () { $('scenarioFileInput').click(); });
    }

    if ($('scenarioFileInput')) {
      $('scenarioFileInput').addEventListener('change', function (event) {
        var file = event.target.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () {
          try {
            var scenario = JSON.parse(reader.result);
            if (!scenario || typeof scenario !== 'object' || Array.isArray(scenario)) {
              throw new Error('Scenario must be a JSON object');
            }
            app.currentPresetName = '';
            app.applyScenario(scenario);
            toast('Imported scenario "' + file.name + '".', 'ok');
          } catch (_err) {
            toast('Invalid scenario JSON file.', 'err');
          }
        };
        reader.onerror = function () { toast('Could not read scenario file.', 'err'); };
        reader.readAsText(file);
        event.target.value = '';
      });
    }

    // Validation
    if ($('runValidationBtn')) {
      $('runValidationBtn').addEventListener('click', function () {
        var caseId = $('validationSelect').value;
        if (!caseId) {
          toast('Select a validation benchmark case first.', 'warn');
          return;
        }
        if (!app.startValidation(caseId)) {
          $('validationReport').textContent = 'Validation is not available for the active solver.';
          return;
        }
      });
    }

    // Playback
    function afterPlaybackAction() {
      syncPlaybackControls(app);
      syncStatus(app);
      if (app.render) app.render.dirty = true;
    }
    if ($('playbackScrub')) $('playbackScrub').addEventListener('input', function (ev) { app.scrubPlayback(parseInt(ev.target.value, 10) || 0); afterPlaybackAction(); });
    if ($('playbackEnterBtn')) $('playbackEnterBtn').addEventListener('click', function () { app.enterPlayback(); afterPlaybackAction(); });
    if ($('playbackExitBtn')) $('playbackExitBtn').addEventListener('click', function () { app.exitPlayback(); afterPlaybackAction(); });
    if ($('playbackPrevBtn')) $('playbackPrevBtn').addEventListener('click', function () { app.stepPlayback(-1); afterPlaybackAction(); });
    if ($('playbackPlayBtn')) $('playbackPlayBtn').addEventListener('click', function () { app.togglePlaybackRun(); afterPlaybackAction(); });
    if ($('playbackNextBtn')) $('playbackNextBtn').addEventListener('click', function () { app.stepPlayback(1); afterPlaybackAction(); });
    if ($('playbackLatestBtn')) $('playbackLatestBtn').addEventListener('click', function () { app.jumpPlaybackLatest(); afterPlaybackAction(); });

    // Sweep Experiments
    if ($('sweepVarSelect')) {
      $('sweepVarSelect').addEventListener('change', function () {
        app.state.experiment.variable = $('sweepVarSelect').value;
      });
    }
    if ($('sweepStartInput')) $('sweepStartInput').addEventListener('change', function () { app.state.experiment.start = parseFloat($('sweepStartInput').value) || 0; });
    if ($('sweepEndInput')) $('sweepEndInput').addEventListener('change', function () { app.state.experiment.end = parseFloat($('sweepEndInput').value) || 0; });
    if ($('sweepStepsInput')) $('sweepStepsInput').addEventListener('change', function () { app.state.experiment.steps = clamp(parseInt($('sweepStepsInput').value, 10) || 1, 1, 41); });
    if ($('runSweepBtn')) {
      $('runSweepBtn').addEventListener('click', function () {
        app.runMountedSweep({
          variable: $('sweepVarSelect').value,
          start: parseFloat($('sweepStartInput').value) || 0,
          end: parseFloat($('sweepEndInput').value) || 0,
          steps: parseInt($('sweepStepsInput').value, 10) || 1
        });
      });
    }
    if ($('exportSweepBtn')) $('exportSweepBtn').addEventListener('click', function () { app.exportMountedSweepCSV(); });
    if ($('savedSweepSelect')) {
      $('savedSweepSelect').addEventListener('change', function () {
        app.state.experiment.selectedSavedId = $('savedSweepSelect').value || '';
        app.state.experiment.comparison = null;
        syncExperimentPanel(app);
      });
    }
    if ($('saveSweepBtn')) {
      $('saveSweepBtn').addEventListener('click', function () {
        var nameInput = $('sweepNameInput');
        var name = nameInput ? nameInput.value.trim() : '';
        if (!app.saveMountedSweep(name)) return;
        if (nameInput) nameInput.value = '';
        saveExperimentList(app);
        refreshSavedSweepSelect(app);
        syncExperimentPanel(app);
      });
    }
    if ($('compareSweepBtn')) $('compareSweepBtn').addEventListener('click', function () { app.compareCurrentSweepToSaved($('savedSweepSelect').value || ''); });
    if ($('useSavedSweepBtn')) $('useSavedSweepBtn').addEventListener('click', function () { app.useSavedSweep($('savedSweepSelect').value || ''); });
    if ($('deleteSweepBtn')) {
      $('deleteSweepBtn').addEventListener('click', function () {
        var runId = $('savedSweepSelect').value || '';
        if (!runId) return;
        app.deleteSavedSweep(runId);
        saveExperimentList(app);
        refreshSavedSweepSelect(app);
        syncExperimentPanel(app);
        toast('Deleted saved sweep.', 'info');
      });
    }
  }

  function install(app) {
    app.savedScenarios = loadScenarioList(app.normalizeScenario);
    app.state.experiment.savedRuns = loadExperimentList();
    app.layoutState = loadLayoutState();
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

    populateStaticSelects(app);
    refreshSavedSweepSelect(app);
    setupDrawerControls(app);
    bindSidebarResizer(app);
    observeGraphCanvas(app);
    bindEvents(app);
    syncScenarioControls(app);
    applyLayoutState(app, false);
    updateStaticPanels(app);
    syncPlaybackControls(app);
    syncExperimentPanel(app);
    syncFlowProbeInfo(app);
  }

  function dispose(app) {
    if (app && app._graphResizeObserver) {
      app._graphResizeObserver.disconnect();
      app._graphResizeObserver = null;
    }
  }

  root.WindSimUI = {
    install: install,
    dispose: dispose,
    setToggle: setToggle,
    syncScenarioControls: syncScenarioControls,
    updateStaticPanels: updateStaticPanels,
    updateDynamicPanels: updateDynamicPanels,
    syncGeometryControls: syncGeometryControls,
    refreshSavedScenarioSelect: refreshSavedScenarioSelect,
    drawGraph: drawGraph,
    setOverlay: setOverlay,
    syncPlaybackControls: syncPlaybackControls,
    syncExperimentPanel: syncExperimentPanel,
    syncFlowProbeInfo: syncFlowProbeInfo,
    syncStatus: syncStatus,
    syncValidationUi: syncValidationUi
  };
}(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self)));
