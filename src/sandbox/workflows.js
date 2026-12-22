(function (root) {
  'use strict';

  var D = root.WindSimData;
  var S = root.WindSimSolvers;
  var U = root.WindSimUtils;

  function notify(msg, kind) {
    if (U && typeof U.showToast === 'function') {
      U.showToast(msg, kind || 'warn');
    } else if (typeof console !== 'undefined' && console.warn) {
      console.warn(msg);
    }
  }

  function csvCell(v) {
    if (U && typeof U.csvCell === 'function') return U.csvCell(v);
    var s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function snapshotVec3(source) {
    return { x: source.x, y: source.y, z: source.z };
  }

  function snapshotQuat(source) {
    return { x: source.x, y: source.y, z: source.z, w: source.w };
  }

  function snapshotBody(body) {
    return {
      pos: snapshotVec3(body.pos),
      vel: snapshotVec3(body.vel),
      q: snapshotQuat(body.q),
      omegaBody: snapshotVec3(body.omegaBody),
      omegaWorld: snapshotVec3(body.omegaWorld),
      acc: snapshotVec3(body.acc),
      launchPos: snapshotVec3(body.launchPos),
      supportY: body.supportY,
      metrics: Object.assign({}, body.metrics),
      forces: {
        drag: snapshotVec3(body.forces.drag),
        lift: snapshotVec3(body.forces.lift),
        magnus: snapshotVec3(body.forces.magnus),
        gravity: snapshotVec3(body.forces.gravity),
        net: snapshotVec3(body.forces.net)
      }
    };
  }

  function attach(app, options) {
    var clamp = options.clamp;
    var deepClone = options.deepClone;
    var sweepFields = options.sweepFields;
    var currentDef = options.currentDef;
    var applyScenario = options.applyScenario;
    var playbackMaxFrames = options.playbackMaxFrames || 6000;
    var syncExperimentPanel = options.syncExperimentPanel || function () {};

    // Fixed-capacity ring buffer for playback frames (O(1) push/lookup, zero .shift())
    var ring = new Array(playbackMaxFrames);
    var ringHead = 0; // index of oldest element
    var ringCount = 0;
    var historyScratch = [];

    function ringGet(logicalIdx) {
      if (logicalIdx < 0 || logicalIdx >= ringCount) return null;
      return ring[(ringHead + logicalIdx) % playbackMaxFrames];
    }

    function ringPush(frame) {
      if (ringCount < playbackMaxFrames) {
        ring[(ringHead + ringCount) % playbackMaxFrames] = frame;
        ringCount += 1;
        return false;
      }
      ring[ringHead] = frame;
      ringHead = (ringHead + 1) % playbackMaxFrames;
      return true;
    }

    function resetPlaybackState() {
      ringHead = 0;
      ringCount = 0;
      app.state.playback.frames = [];
      app.state.playback.count = 0;
      app.state.playback.active = false;
      app.state.playback.playing = false;
      app.state.playback.frameIndex = -1;
      app.state.playback.cursorTime = 0;
      app.state.playback.lastCaptureTime = -1;
    }

    function markExperimentDirty() {
      var experiment = app.state.experiment;
      if (!experiment.rows.length) return;
      experiment.dirty = true;
      experiment.comparison = null;
      syncExperimentPanel();
    }

    function clearExperimentDirty() {
      app.state.experiment.dirty = false;
    }

    function capturePlaybackFrame(force) {
      var playback = app.state.playback;
      var body = app.state.body;
      if (!body) return;
      if (!force && playback.lastCaptureTime >= 0 && app.state.time - playback.lastCaptureTime < 1 / D.TRATE) return;

      var frame = {
        time: app.state.time,
        body: snapshotBody(body),
        energy: Object.assign({}, app.state.energy || { aeroWork: 0, contactLoss: 0 }),
        graph: {
          time: app.state.time,
          drag: body.metrics.drag,
          lift: body.metrics.lift,
          net: body.metrics.net,
          aoa: body.metrics.aoa
        }
      };

      var wrapped = ringPush(frame);
      playback.count = ringCount;
      playback.lastCaptureTime = app.state.time;

      if (wrapped && playback.active && playback.frameIndex > 0) {
        playback.frameIndex -= 1;
      }

      if (!playback.active) {
        playback.frameIndex = ringCount - 1;
        playback.cursorTime = frame.time;
      }
    }

    var interpPos = typeof THREE !== 'undefined' ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
    var interpQ = typeof THREE !== 'undefined' ? new THREE.Quaternion() : { x: 0, y: 0, z: 0, w: 1 };
    var interpNextQ = typeof THREE !== 'undefined' ? new THREE.Quaternion() : { x: 0, y: 0, z: 0, w: 1 };
    var interpFrame = { time: 0, body: null, energy: null, graph: null };

    function getDisplayFrame() {
      var playback = app.state.playback;
      if (!playback.active || playback.frameIndex < 0 || playback.frameIndex >= ringCount) return null;
      var cur = ringGet(playback.frameIndex);
      if (!cur) return null;
      var next = playback.frameIndex + 1 < ringCount ? ringGet(playback.frameIndex + 1) : null;
      if (!next || next.time <= cur.time || !playback.playing) {
        if (cur.body) {
          cur.body.renderPos = cur.body.pos;
          cur.body.renderQ = cur.body.q;
        }
        return cur;
      }
      var frac = clamp((playback.cursorTime - cur.time) / (next.time - cur.time), 0, 1);
      interpPos.x = cur.body.pos.x + (next.body.pos.x - cur.body.pos.x) * frac;
      interpPos.y = cur.body.pos.y + (next.body.pos.y - cur.body.pos.y) * frac;
      interpPos.z = cur.body.pos.z + (next.body.pos.z - cur.body.pos.z) * frac;
      if (interpQ.set && interpQ.slerp) {
        interpQ.set(cur.body.q.x, cur.body.q.y, cur.body.q.z, cur.body.q.w);
        interpNextQ.set(next.body.q.x, next.body.q.y, next.body.q.z, next.body.q.w);
        interpQ.slerp(interpNextQ, frac);
      } else {
        interpQ.x = cur.body.q.x; interpQ.y = cur.body.q.y; interpQ.z = cur.body.q.z; interpQ.w = cur.body.q.w;
      }
      cur.body.renderPos = interpPos;
      cur.body.renderQ = interpQ;
      interpFrame.time = playback.cursorTime;
      interpFrame.body = cur.body;
      interpFrame.energy = cur.energy;
      interpFrame.graph = cur.graph;
      return interpFrame;
    }

    function getDisplayForceHistory() {
      var playback = app.state.playback;
      if (!playback.active) return app.state.forceHistory;
      historyScratch.length = 0;
      if (playback.frameIndex < 0 || ringCount === 0) return historyScratch;
      var endFrame = ringGet(playback.frameIndex);
      if (!endFrame) return historyScratch;
      var minTime = Math.max(0, endFrame.time - 10.5);
      // Scan backward over only the visible 10.5 s window (avoids copying 6,000 frames)
      var startIdx = playback.frameIndex;
      while (startIdx > 0) {
        var prev = ringGet(startIdx - 1);
        if (!prev || prev.time < minTime) break;
        startIdx -= 1;
      }
      for (var i = startIdx; i <= playback.frameIndex; i += 1) {
        var fr = ringGet(i);
        if (fr && fr.graph) historyScratch.push(fr.graph);
      }
      return historyScratch;
    }

    function getDisplayImpacts() {
      var frame = getDisplayFrame();
      if (!frame) return app.state.impacts;
      return app.state.impacts.filter(function (impact) {
        return impact.time <= frame.time;
      });
    }

    function setPlaybackFrameIndex(index) {
      var playback = app.state.playback;
      if (!ringCount) {
        playback.frameIndex = -1;
        playback.cursorTime = 0;
        return;
      }
      playback.frameIndex = clamp(index, 0, ringCount - 1);
      var frame = ringGet(playback.frameIndex);
      playback.cursorTime = frame ? frame.time : 0;
    }

    function enterPlayback(index) {
      var playback = app.state.playback;
      if (!ringCount) return;
      app.state.paused = true;
      playback.active = true;
      playback.playing = false;
      setPlaybackFrameIndex(index == null ? ringCount - 1 : index);
    }

    function exitPlayback() {
      var playback = app.state.playback;
      playback.active = false;
      playback.playing = false;
      if (ringCount) {
        playback.frameIndex = ringCount - 1;
        var frame = ringGet(playback.frameIndex);
        playback.cursorTime = frame ? frame.time : 0;
      } else {
        playback.frameIndex = -1;
        playback.cursorTime = 0;
      }
    }

    function scrubPlayback(index) {
      if (!ringCount) return;
      if (!app.state.playback.active) enterPlayback(index);
      else setPlaybackFrameIndex(index);
    }

    function stepPlayback(delta) {
      if (!ringCount) return;
      if (!app.state.playback.active) enterPlayback(ringCount - 1);
      app.state.playback.playing = false;
      setPlaybackFrameIndex(app.state.playback.frameIndex + delta);
    }

    function jumpPlaybackLatest() {
      if (!ringCount) return;
      if (!app.state.playback.active) enterPlayback(ringCount - 1);
      app.state.playback.playing = false;
      setPlaybackFrameIndex(ringCount - 1);
    }

    function togglePlaybackRun() {
      var playback = app.state.playback;
      if (!ringCount) return;
      if (!playback.active) {
        enterPlayback(playback.frameIndex >= 0 ? playback.frameIndex : 0);
      }
      if (playback.frameIndex >= ringCount - 1) setPlaybackFrameIndex(0);
      playback.playing = !playback.playing;
    }

    function updatePlayback(dt) {
      var playback = app.state.playback;
      if (!playback.active || !playback.playing || ringCount < 2) return;
      playback.cursorTime += dt * (app.cfg.simRate || 1);
      while (playback.frameIndex < ringCount - 1) {
        var nextFrame = ringGet(playback.frameIndex + 1);
        if (!nextFrame || nextFrame.time > playback.cursorTime) break;
        playback.frameIndex += 1;
      }
      if (playback.frameIndex >= ringCount - 1) {
        playback.frameIndex = ringCount - 1;
        var lastFrame = ringGet(playback.frameIndex);
        playback.cursorTime = lastFrame ? lastFrame.time : 0;
        playback.playing = false;
      }
    }

    function sweepField(key) {
      return sweepFields[key] || sweepFields.wind_speed;
    }

    function currentSweepRecord(nameOverride) {
      var experiment = app.state.experiment;
      if (!experiment.rows.length) return null;
      var field = sweepField(experiment.variable);
      var scenario = experiment.baseScenario ? deepClone(experiment.baseScenario) : app.solver.defaultScenarioSnapshot(app);
      var solverKey = scenario.solver || scenario.solverKey || app.solver.key;
      var solver = S.getSolver(solverKey);
      var profile = solver.getProfile ? solver.getProfile() : null;
      return {
        id: '',
        name: nameOverride || '',
        createdAt: new Date().toISOString(),
        solverKey: solver.key,
        solverLabel: profile && profile.label ? profile.label : solver.key,
        solverClassification: profile && profile.classification ? profile.classification : 'unknown',
        testMode: 'mounted',
        objectKey: experiment.objectKey || scenario.obj || scenario.objKey || app.cfg.objKey,
        objectLabel: experiment.objectLabel || currentDef().label,
        surfaceKey: experiment.surfaceKey || scenario.surf || scenario.surfKey || app.cfg.surfKey,
        windMode: experiment.windMode || (scenario.wind && scenario.wind.mode) || app.cfg.wind.mode,
        sweep: {
          variable: experiment.variable,
          label: field.label,
          unit: field.unit,
          start: experiment.start,
          end: experiment.end,
          steps: experiment.steps
        },
        baseScenario: scenario,
        rows: deepClone(experiment.rows)
      };
    }

    function defaultSweepName() {
      var stamp = new Date().toISOString().replace('T', ' ').slice(0, 16).replace(/:/g, '-');
      return currentDef().label + ' ' + sweepField(app.state.experiment.variable).label + ' ' + stamp;
    }

    function ensureUniqueSweepName(name, excludeId) {
      var base = (name || '').trim() || defaultSweepName();
      var candidate = base;
      var index = 2;
      while (app.state.experiment.savedRuns.some(function (run) { return run.name === candidate && run.id !== excludeId; })) {
        candidate = base + ' (' + index + ')';
        index += 1;
      }
      return candidate;
    }

    function createSweepId() {
      return 'sweep-' + (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
    }

    function findSavedSweep(runId) {
      return app.state.experiment.savedRuns.find(function (run) { return run.id === runId; }) || null;
    }

    function finiteMean(rows, key) {
      var sum = 0;
      var count = 0;
      rows.forEach(function (row) {
        if (!Number.isFinite(row[key])) return;
        sum += row[key];
        count += 1;
      });
      return count ? (sum / count) : null;
    }

    function finitePeak(rows, key) {
      var best = null;
      rows.forEach(function (row) {
        if (!Number.isFinite(row[key])) return;
        if (best === null || row[key] > best) best = row[key];
      });
      return best;
    }

    function summarizeSweepRows(rows) {
      if (!rows.length) return null;
      return {
        start: rows[0].sweep_value,
        end: rows[rows.length - 1].sweep_value,
        meanDrag: finiteMean(rows, 'drag_N'),
        peakDrag: finitePeak(rows, 'drag_N'),
        meanLift: finiteMean(rows, 'lift_N'),
        peakLift: finitePeak(rows, 'lift_N'),
        meanNet: finiteMean(rows, 'net_force_N'),
        peakNet: finitePeak(rows, 'net_force_N'),
        meanCd: finiteMean(rows, 'cd_current')
      };
    }

    function formatMetric(value, digits, suffix) {
      return Number.isFinite(value) ? value.toFixed(digits) + (suffix || '') : 'n/a';
    }

    function formatDelta(value, digits, suffix) {
      return Number.isFinite(value) ? ((value >= 0 ? '+' : '') + value.toFixed(digits) + (suffix || '')) : 'n/a';
    }

    function finiteDifference(a, b) {
      return Number.isFinite(a) && Number.isFinite(b) ? a - b : null;
    }

    function exactSweepAlignment(currentRun, savedRun) {
      if (!currentRun || !savedRun) return false;
      if (currentRun.sweep.variable !== savedRun.sweep.variable || currentRun.sweep.unit !== savedRun.sweep.unit) return false;
      if (currentRun.rows.length !== savedRun.rows.length) return false;
      for (var i = 0; i < currentRun.rows.length; i += 1) {
        if (Math.abs(currentRun.rows[i].sweep_value - savedRun.rows[i].sweep_value) > 1e-6) return false;
      }
      return true;
    }

    function buildSweepComparison(currentRun, savedRun) {
      if (!currentRun || !savedRun) return null;
      var currentSummary = summarizeSweepRows(currentRun.rows);
      var savedSummary = summarizeSweepRows(savedRun.rows);
      var exact = exactSweepAlignment(currentRun, savedRun);
      var lines = [
        'Compare current vs ' + savedRun.name,
        'Current object: ' + currentRun.objectLabel + ' | Saved object: ' + savedRun.objectLabel,
        'Current mode: ' + currentRun.windMode + ' | Saved mode: ' + savedRun.windMode,
        'Current sweep: ' + currentRun.sweep.label + ' ' + formatMetric(currentRun.sweep.start, 2, ' ' + currentRun.sweep.unit) + ' to ' + formatMetric(currentRun.sweep.end, 2, ' ' + currentRun.sweep.unit) + ' | rows ' + currentRun.rows.length,
        'Saved sweep: ' + savedRun.sweep.label + ' ' + formatMetric(savedRun.sweep.start, 2, ' ' + savedRun.sweep.unit) + ' to ' + formatMetric(savedRun.sweep.end, 2, ' ' + savedRun.sweep.unit) + ' | rows ' + savedRun.rows.length,
        'Peak drag delta: ' + formatDelta(finiteDifference(currentSummary && currentSummary.peakDrag, savedSummary && savedSummary.peakDrag), 3, ' N'),
        'Mean drag delta: ' + formatDelta(finiteDifference(currentSummary && currentSummary.meanDrag, savedSummary && savedSummary.meanDrag), 3, ' N'),
        'Peak lift delta: ' + formatDelta(finiteDifference(currentSummary && currentSummary.peakLift, savedSummary && savedSummary.peakLift), 3, ' N'),
        'Mean Cd delta: ' + formatDelta(finiteDifference(currentSummary && currentSummary.meanCd, savedSummary && savedSummary.meanCd), 3, '')
      ];

      if (!exact) {
        lines.push('');
        lines.push('Point deltas unavailable: sweep variable or sample points do not align exactly.');
        return {
          runId: savedRun.id,
          runName: savedRun.name,
          exactAligned: false,
          text: lines.join('\n')
        };
      }

      lines.push('');
      currentRun.rows.forEach(function (row, index) {
        var savedRow = savedRun.rows[index];
        lines.push(
          row.sweep_value.toFixed(2) + ' ' + currentRun.sweep.unit +
          ' | dDrag ' + formatDelta(finiteDifference(row.drag_N, savedRow.drag_N), 3, ' N') +
          ' | dLift ' + formatDelta(finiteDifference(row.lift_N, savedRow.lift_N), 3, ' N') +
          ' | dCd ' + formatDelta(finiteDifference(row.cd_current, savedRow.cd_current), 3, '')
        );
      });

      return {
        runId: savedRun.id,
        runName: savedRun.name,
        exactAligned: true,
        text: lines.join('\n')
      };
    }

    function runMountedSweep(opts) {
      var experiment = app.state.experiment;
      if (!app.solver || typeof app.solver.sampleMountedLoads !== 'function') {
        notify('The active solver does not support mounted-load sweeps.', 'warn');
        return false;
      }
      var variable = opts && sweepFields[opts.variable] ? opts.variable : app.state.experiment.variable;
      var field = sweepField(variable);
      var minVal = Number.isFinite(field.min) ? field.min : -Infinity;
      var maxVal = Number.isFinite(field.max) ? field.max : Infinity;
      var start = clamp(Number.isFinite(opts && opts.start) ? opts.start : app.state.experiment.start, minVal, maxVal);
      var end = clamp(Number.isFinite(opts && opts.end) ? opts.end : app.state.experiment.end, minVal, maxVal);
      var steps = clamp(Math.round(Number.isFinite(opts && opts.steps) ? opts.steps : app.state.experiment.steps), 1, 41);
      var rows = [];

      for (var i = 0; i < steps; i += 1) {
        var t = steps === 1 ? 0 : i / (steps - 1);
        var value = steps === 1 ? start : start + (end - start) * t;
        var cfg = deepClone(app.cfg);
        cfg.solverKey = app.solver.key;
        cfg.testMode = 'mounted';
        field.write(cfg, value);
        var sample = app.solver.sampleMountedLoads(cfg);
        rows.push(Object.assign({
          sweep_variable: variable,
          sweep_label: field.label,
          sweep_unit: field.unit,
          sweep_value: value,
          object: currentDef().label,
          wind_mode: cfg.wind.mode
        }, sample));
      }

      experiment.variable = variable;
      experiment.start = start;
      experiment.end = end;
      experiment.steps = steps;
      experiment.rows = rows;
      experiment.baseScenario = app.solver.defaultScenarioSnapshot(app);
      experiment.objectKey = app.cfg.objKey;
      experiment.objectLabel = currentDef().label;
      experiment.surfaceKey = app.cfg.surfKey;
      experiment.windMode = app.cfg.wind.mode;
      clearExperimentDirty();
      experiment.comparison = experiment.selectedSavedId ? buildSweepComparison(currentSweepRecord(), findSavedSweep(experiment.selectedSavedId)) : null;
      syncExperimentPanel();
      return true;
    }

    function saveMountedSweep(name) {
      if (!app.state.experiment.rows.length) {
        notify('Run a sweep first before saving.', 'warn');
        return null;
      }
      var requestedName = (name || '').trim();
      var existing = requestedName ? app.state.experiment.savedRuns.find(function (run) { return run.name === requestedName; }) : null;
      var finalName = requestedName || ensureUniqueSweepName('');
      var run = currentSweepRecord(finalName);
      run.id = existing ? existing.id : createSweepId();
      run.createdAt = existing ? existing.createdAt : run.createdAt;
      run.updatedAt = new Date().toISOString();
      if (existing) {
        var index = app.state.experiment.savedRuns.findIndex(function (entry) { return entry.id === existing.id; });
        app.state.experiment.savedRuns.splice(index, 1, run);
      } else {
        app.state.experiment.savedRuns.unshift(run);
      }
      app.state.experiment.selectedSavedId = run.id;
      app.state.experiment.comparison = null;
      syncExperimentPanel();
      notify('Saved sweep "' + run.name + '".', 'ok');
      return run;
    }

    function deleteSavedSweep(runId) {
      if (!runId) return;
      app.state.experiment.savedRuns = app.state.experiment.savedRuns.filter(function (run) { return run.id !== runId; });
      if (app.state.experiment.selectedSavedId === runId) {
        app.state.experiment.selectedSavedId = app.state.experiment.savedRuns.length ? app.state.experiment.savedRuns[0].id : '';
      }
      if (app.state.experiment.comparison && app.state.experiment.comparison.runId === runId) {
        app.state.experiment.comparison = null;
      }
      syncExperimentPanel();
    }

    function useSavedSweep(runId) {
      var run = findSavedSweep(runId);
      if (!run) return;
      if (!run.sweep || !sweepFields[run.sweep.variable] || !Array.isArray(run.rows)) {
        notify('This saved sweep is incomplete and cannot be loaded.', 'err');
        return;
      }
      var wasPaused = app.state.paused;
      var scenario = run.baseScenario || app.solver.defaultScenarioSnapshot(app);
      applyScenario(scenario);
      app.state.paused = wasPaused;
      app.state.experiment.variable = run.sweep.variable;
      app.state.experiment.start = run.sweep.start;
      app.state.experiment.end = run.sweep.end;
      app.state.experiment.steps = run.sweep.steps;
      app.state.experiment.rows = deepClone(run.rows);
      app.state.experiment.baseScenario = deepClone(scenario);
      app.state.experiment.objectKey = run.objectKey || '';
      app.state.experiment.objectLabel = run.objectLabel || '';
      app.state.experiment.surfaceKey = run.surfaceKey || '';
      app.state.experiment.windMode = run.windMode || '';
      app.state.experiment.selectedSavedId = run.id;
      app.state.experiment.comparison = null;
      clearExperimentDirty();
      syncExperimentPanel();
      notify('Loaded sweep "' + run.name + '".', 'ok');
    }

    function compareCurrentSweepToSaved(runId) {
      var run = findSavedSweep(runId);
      if (!run) {
        notify('Select a saved sweep first.', 'warn');
        return;
      }
      if (!app.state.experiment.rows.length) {
        notify('Run or load a sweep first.', 'warn');
        return;
      }
      app.state.experiment.selectedSavedId = run.id;
      app.state.experiment.comparison = buildSweepComparison(currentSweepRecord(), run);
      syncExperimentPanel();
    }

    function exportMountedSweepCSV() {
      var rows = app.state.experiment.rows;
      if (!rows.length) {
        notify('Run a sweep first before exporting.', 'warn');
        return;
      }
      var keys = Object.keys(rows[0]);
      var header = keys.map(csvCell).join(',');
      var body = rows.map(function (row) {
        return keys.map(function (k) { return csvCell(row[k]); }).join(',');
      }).join('\n');
      var blob = new Blob([
        '# WindSim Mounted Sweep\n# ' + new Date().toISOString() + '\n# Instantaneous mounted reduced-order samples\n' + header + '\n' + body
      ], { type: 'text/csv;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'windsim_sweep_' + app.cfg.objKey + '_' + Date.now() + '.csv';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      notify('Exported sweep CSV.', 'ok');
    }

    app.resetPlaybackState = resetPlaybackState;
    app.getPlaybackFrameAt = ringGet;
    app.getPlaybackCount = function () { return ringCount; };
    app.markExperimentDirty = markExperimentDirty;
    app.capturePlaybackFrame = capturePlaybackFrame;
    app.getDisplayFrame = getDisplayFrame;
    app.getDisplayForceHistory = getDisplayForceHistory;
    app.getDisplayImpacts = getDisplayImpacts;
    app.enterPlayback = enterPlayback;
    app.exitPlayback = exitPlayback;
    app.scrubPlayback = scrubPlayback;
    app.stepPlayback = stepPlayback;
    app.jumpPlaybackLatest = jumpPlaybackLatest;
    app.togglePlaybackRun = togglePlaybackRun;
    app.updatePlayback = updatePlayback;
    app.runMountedSweep = runMountedSweep;
    app.saveMountedSweep = saveMountedSweep;
    app.deleteSavedSweep = deleteSavedSweep;
    app.useSavedSweep = useSavedSweep;
    app.compareCurrentSweepToSaved = compareCurrentSweepToSaved;
    app.exportMountedSweepCSV = exportMountedSweepCSV;
  }

  root.WindSimWorkflows = {
    attach: attach
  };
}(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self)));
