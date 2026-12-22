(function (root) {
  'use strict';

  var D = root.WindSimData;
  var T = root.WindSimTextures;
  var M = root.WindSimModels;
  var U = root.WindSimUtils;
  var Cam = root.WindSimCamera;
  var Env = root.WindSimEnvironment;
  var V3 = THREE.Vector3;

  function uiApi() {
    return root.WindSimUI;
  }

  var FLOW_PROBE_GRID = 7;
  var FLOW_PROBE_SAMPLES = FLOW_PROBE_GRID * FLOW_PROBE_GRID;
  var MAX_IMPACTS = 40;
  var HEIGHT_TICK_MAX = 60;
  var PREVIEW_POINTS = 48;

  var SIM_COLORS = {
    drag: 0x0284c7,
    lift: 0x059669,
    grav: 0xd94826,
    vel: 0x16a34a,
    magnus: 0x7c3aed,
    spin: 0xd97706,
    compare: 0x64748b,
    ruler: 0x0284c7,
    height: 0x0f766e,
    shadowTrail: 0x1e293b,
    preview: 0xc4452b,
    impactFloor: 0xd97706,
    impactWall: 0x0284c7,
    impactCeiling: 0x7c3aed
  };

  var SIM_COLOR_HEX = {
    drag: '#0284C7',
    lift: '#059669',
    grav: '#C4452B',
    vel: '#15803D',
    magnus: '#7C3AED',
    spin: '#B45309',
    ruler: '#0284C7'
  };

  var FLOW_PROBE_LOW_RGB = T.rgbFromHex(0x3b6998);
  var FLOW_PROBE_HIGH_RGB = T.rgbFromHex(0xd94826);

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function lengthVec3(s) {
    return Math.hypot(s.x, s.y, s.z);
  }

  function $(id) {
    return document.getElementById(id);
  }

  function install(app, options) {
    var displayBody = options.displayBody;
    var displayImpacts = options.displayImpacts;
    var currentDef = options.currentDef;

    var tmpA = new V3();
    var tmpB = new V3();
    var tmpC = new V3();
    var tmpD = new V3();
    var tmpLightDir = new V3();
    var tmpLightRight = new V3();
    var tmpLightUp = new V3();
    var tmpMat4 = new THREE.Matrix4();
    var tmpQuat = new THREE.Quaternion();
    var tmpScale = new THREE.Vector3(1, 1, 1);
    var tmpColor = new THREE.Color();
    var cachedTrailColor = new THREE.Color();
    var cachedTrailColorHex = -1;
    var lastTrailStamp = '';
    var lastCompareStamp = '';
    var lastPreviewStamp = '';
    var hdrEnvTexture = null;
    var currentSurfaceTile = T.SURFACE_WORLD_TILE;
    var waterDriftX = 0;
    var waterDriftZ = 0;
    var envApi = null;
    var camCtrl = null;
    var lastCamDistance = 4.0;
    var lastScaleBarStamp = '';
    var lastCompassStamp = '';

    var vpWidth = Math.max(1, app.render.mainEl.clientWidth || 800);
    var vpHeight = Math.max(1, app.render.mainEl.clientHeight || 600);

    function markDirty() {
      app.render.dirty = true;
    }

    function bodyRenderPos(body) {
      if (!body) return tmpA.set(0, 0.5, 0);
      return body.renderPos || body.pos;
    }

    function bodyRenderQuat(body) {
      if (!body) return tmpQuat.set(0, 0, 0, 1);
      return body.renderQ || body.q;
    }

    function camContext() {
      return {
        body: displayBody(),
        def: currentDef(),
        world: app.cfg.world,
        wind: app.cfg.wind,
        camCfg: app.cfg.camera
      };
    }

    function setObjectVisual() {
      if (app.render.activeModel) {
        app.render.objectPivot.remove(app.render.activeModel);
        M.disposeObjectVisual(app.render.activeModel);
      }
      app.render.activeModel = M.buildObjectVisual(currentDef(), markDirty);
      app.render.objectPivot.add(app.render.activeModel);
      lastPreviewStamp = '';
      app.render.dirty = true;
    }

    function refreshSurface() {
      var pbr = T.getSurfacePBR ? T.getSurfacePBR(app.cfg.surfKey, markDirty) : null;
      var props = T.surfaceMaterialProps(app.cfg.surfKey);
      if (pbr) {
        currentSurfaceTile = pbr.tileSize || T.SURFACE_WORLD_TILE;
        app.render.groundMat.map = pbr.map;
        app.render.groundMat.normalMap = pbr.normalMap || null;
        app.render.groundMat.roughnessMap = pbr.roughnessMap || null;
        if (!app.render.groundMat.normalScale) {
          app.render.groundMat.normalScale = new THREE.Vector2(pbr.normalScale, pbr.normalScale);
        } else {
          app.render.groundMat.normalScale.set(pbr.normalScale, pbr.normalScale);
        }
        app.render.groundMat.roughness = pbr.roughness;
        app.render.groundMat.metalness = pbr.metalness;
        app.render.groundMat.envMapIntensity = pbr.envMapIntensity != null ? pbr.envMapIntensity : 0.8;
      } else {
        currentSurfaceTile = T.SURFACE_WORLD_TILE;
        app.render.groundMat.map = T.getSurfaceTexture(app.cfg.surfKey);
        app.render.groundMat.normalMap = null;
        app.render.groundMat.roughnessMap = null;
        app.render.groundMat.roughness = props.roughness;
        app.render.groundMat.metalness = props.metalness;
      }
      app.render.groundMat.needsUpdate = true;
      if (envApi && envApi.updateSurfaceTheme) {
        envApi.updateSurfaceTheme(app.cfg.surfKey);
      }
      updateGround();
      app.render.dirty = true;
    }

    function updateGround() {
      var anchor = camCtrl ? camCtrl.focus : (displayBody() ? displayBody().pos : tmpA.set(0, 0, 0));
      var gx = Math.round(anchor.x / D.FLOOR_STEP) * D.FLOOR_STEP;
      var gz = Math.round(anchor.z / D.FLOOR_STEP) * D.FLOOR_STEP;
      app.render.groundGroup.position.set(gx, 0, gz);

      var tile = currentSurfaceTile || T.SURFACE_WORLD_TILE;
      var ox = gx / tile;
      var oz = -gz / tile;
      if (app.cfg.surfKey === 'water') {
        var t = (app.state && app.state.time) || 0;
        var azRad = ((app.cfg.wind && app.cfg.wind.azim) || 90) * Math.PI / 180;
        var spd = 0.08 + Math.min(0.45, ((app.cfg.wind && app.cfg.wind.speed) || 10) * 0.012);
        waterDriftX = Math.sin(azRad) * t * spd;
        waterDriftZ = -Math.cos(azRad) * t * spd;
      } else {
        waterDriftX = 0;
        waterDriftZ = 0;
      }

      if (app.render.groundMat.map) {
        app.render.groundMat.map.offset.set(ox + waterDriftX * 0.35, oz + waterDriftZ * 0.35);
      }
      if (app.render.groundMat.normalMap) {
        app.render.groundMat.normalMap.offset.set(ox + waterDriftX, oz + waterDriftZ);
      }
      if (app.render.groundMat.roughnessMap) {
        app.render.groundMat.roughnessMap.offset.set(ox, oz);
      }
    }

    function updateChamber() {
      if (!app.render.chamberLines) {
        var boxGeo = new THREE.BoxGeometry(1, 1, 1);
        var edgesGeo = new THREE.EdgesGeometry(boxGeo);
        boxGeo.dispose();
        app.render.chamberLines = new THREE.LineSegments(
          edgesGeo,
          new THREE.LineBasicMaterial({ color: 0x475569, transparent: true, opacity: 0.32 })
        );
        app.render.chamberGroup.add(app.render.chamberLines);
      }
      var w = app.cfg.world.halfWidth * 2;
      var h = app.cfg.world.ceiling;
      var d = app.cfg.world.halfDepth * 2;
      app.render.chamberLines.scale.set(w, h, d);
      app.render.chamberLines.position.y = h * 0.5;
      lastScaleBarStamp = '';
      app.render.dirty = true;
    }

    function loadEnvironment() {
      var render = app.render;
      if (!render.renderer) return;
      // Bake real physical outdoor Preetham Sky into PMREM IBL (replaces indoor studio HDRI mismatch!)
      if (envApi && typeof envApi.bakeOutdoorIBL === 'function') {
        var nextRT = envApi.bakeOutdoorIBL(render.renderer);
        if (nextRT) {
          if (hdrEnvTexture && typeof hdrEnvTexture.dispose === 'function') {
            hdrEnvTexture.dispose();
          }
          hdrEnvTexture = nextRT;
          render.dirty = true;
          return;
        }
      }
    }

    function resizeRenderer() {
      vpWidth = Math.max(1, app.render.mainEl.clientWidth || 1);
      vpHeight = Math.max(1, app.render.mainEl.clientHeight || 1);
      app.render.renderer.setSize(vpWidth, vpHeight);
      app.render.camera.aspect = vpWidth / vpHeight;
      app.render.camera.updateProjectionMatrix();
      if (app.render.pipeline) {
        app.render.pipeline.setSize(vpWidth, vpHeight);
      }
      lastScaleBarStamp = '';
      app.render.dirty = true;
    }

    function setupRenderer() {
      var render = app.render;
      render.scene = new THREE.Scene();

      vpWidth = Math.max(1, render.mainEl.clientWidth || 800);
      vpHeight = Math.max(1, render.mainEl.clientHeight || 600);
      render.camera = new THREE.PerspectiveCamera(app.cfg.camera.fov, vpWidth / vpHeight, 0.02, 3000);
      render.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
      render.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      render.renderer.setSize(vpWidth, vpHeight);
      render.renderer.outputColorSpace = THREE.SRGBColorSpace;
      render.renderer.toneMapping = THREE.AgXToneMapping;
      render.renderer.toneMappingExposure = 1.02;
      render.renderer.shadowMap.enabled = true;
      render.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      render.mainEl.insertBefore(render.renderer.domElement, render.mainEl.firstChild);

      T.init(render.renderer);

      var canvas = render.renderer.domElement;
      canvas.addEventListener('webglcontextlost', function (e) {
        e.preventDefault();
        render.contextLost = true;
      });
      canvas.addEventListener('webglcontextrestored', function () {
        render.contextLost = false;
        T.dispose();
        T.init(render.renderer);
        refreshSurface();
        setObjectVisual();
        loadEnvironment();
        render.dirty = true;
      });

      // Calibrated Three.js r188 physical daylight intensities (sun + sky hemisphere + soft bounce)
      var ambient = new THREE.AmbientLight(0x6d8199, 0.42);
      var dir = new THREE.DirectionalLight(0xfff5e4, 2.75);
      dir.position.set(26, 38, 20);
      dir.castShadow = true;
      dir.shadow.mapSize.width = 2048;
      dir.shadow.mapSize.height = 2048;
      dir.shadow.camera.left = -8;
      dir.shadow.camera.right = 8;
      dir.shadow.camera.top = 8;
      dir.shadow.camera.bottom = -8;
      dir.shadow.camera.near = 0.5;
      dir.shadow.camera.far = 220;
      dir.shadow.bias = -0.0003;
      dir.shadow.normalBias = 0.006;
      var hemi = new THREE.HemisphereLight(0xcbe3ff, 0x4f5a4a, 1.15);
      var rim = new THREE.DirectionalLight(0xb8d4f0, 0.72);
      var fill = new THREE.PointLight(0x9ec5e6, 2.5, 140, 2);
      var point = new THREE.PointLight(0xffe8cc, 1.8, 56, 2);
      render.scene.add(ambient, dir, dir.target, hemi, rim, fill, point);
      render.lights = { ambient: ambient, dir: dir, hemi: hemi, rim: rim, fill: fill, point: point };

      render.objectPivot = new THREE.Group();
      render.scene.add(render.objectPivot);

      render.groundGroup = new THREE.Group();
      var initPbr = T.getSurfacePBR ? T.getSurfacePBR(app.cfg.surfKey, markDirty) : null;
      currentSurfaceTile = (initPbr && initPbr.tileSize) || T.SURFACE_WORLD_TILE;
      var initProps = T.surfaceMaterialProps(app.cfg.surfKey);
      render.groundMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: initPbr ? initPbr.map : T.getSurfaceTexture(app.cfg.surfKey),
        normalMap: initPbr ? initPbr.normalMap : null,
        normalScale: new THREE.Vector2(initProps.normalScale || 1, initProps.normalScale || 1),
        roughnessMap: initPbr ? initPbr.roughnessMap : null,
        roughness: initProps.roughness,
        metalness: initProps.metalness,
        envMapIntensity: initProps.envMapIntensity != null ? initProps.envMapIntensity : 0.95
      });
      var ground = new THREE.Mesh(new THREE.PlaneGeometry(D.FLOOR_SIZE, D.FLOOR_SIZE), render.groundMat);
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      render.groundGroup.add(ground);
      render.scene.add(render.groundGroup);

      if (Env && typeof Env.install === 'function') {
        envApi = Env.install(render.scene, render.groundGroup);
        envApi.updateSurfaceTheme(app.cfg.surfKey);
      }

      loadEnvironment();

      // Attach HDR GTAO + AgX + SMAA post-processing pipeline when available
      if (root.WindSimRenderPipeline && typeof root.WindSimRenderPipeline.createRenderPipeline === 'function') {
        render.pipeline = root.WindSimRenderPipeline.createRenderPipeline(
          render.renderer,
          render.scene,
          render.camera,
          { quality: 'high', gtaoRadius: 0.48, gtaoIntensity: 0.62 }
        );
      }

      render.chamberGroup = new THREE.Group();
      render.scene.add(render.chamberGroup);

      if (Cam && typeof Cam.createController === 'function') {
        camCtrl = Cam.createController(app.cfg.camera);
        render.camCtrl = camCtrl;
      }
    }

    // Streamline wind ribbon volume tightly framed around active focus & camera distance
    function windRibbonSpan() {
      var d = clamp(lastCamDistance, 0.8, 70);
      return {
        x: clamp(d * 2.6, 5.5, 110),
        y: clamp(d * 1.45, 3.0, Math.min(app.cfg.world.ceiling * 0.72, 48)),
        z: clamp(d * 2.6, 5.5, 110)
      };
    }

    function windRibbonAnchor() {
      var body = displayBody();
      var bPos = body ? bodyRenderPos(body) : tmpA.set(0, 2, 0);
      if (camCtrl && camCtrl.mode === 'free') {
        app.render.anchor.set(camCtrl.focus.x, Math.max(1.2, camCtrl.focus.y), camCtrl.focus.z);
      } else {
        app.render.anchor.set(bPos.x, Math.max(0.8, bPos.y), bPos.z);
      }
      return app.render.anchor;
    }

    function particleOscillation(phase, freq, time, offset) {
      return (
        Math.sin(time * freq + phase + offset) * 0.64 +
        Math.sin(time * (freq * 1.73) + phase * 0.61 + offset * 1.4) * 0.36
      );
    }

    function spawnParticle(index, generation) {
      var anchor = windRibbonAnchor();
      var span = windRibbonSpan();
      var gen = Number.isFinite(generation) ? generation : 0;
      var rng = T.makeRng(T.seedFromText('particle:' + app.cfg.seed + ':' + index + ':' + gen));
      return {
        x: anchor.x + (rng() - 0.5) * span.x,
        y: clamp(anchor.y - span.y * 0.42 + rng() * span.y, 0.14, app.cfg.world.ceiling * 0.84),
        z: anchor.z + (rng() - 0.5) * span.z,
        life: rng(),
        maxLife: 1.4 + rng() * 2.2,
        generation: gen,
        phaseX: rng() * D.TAU,
        phaseY: rng() * D.TAU,
        phaseZ: rng() * D.TAU,
        freqX: 0.55 + rng() * 1.15,
        freqY: 0.65 + rng() * 0.95,
        freqZ: 0.60 + rng() * 1.05
      };
    }

    function initGeometryLayers() {
      // 3D trajectory ribbon/line + ground-projected shadow trail
      app.render.trailPos = new Float32Array(D.TRAIL_MAX * 3);
      app.render.trailCol = new Float32Array(D.TRAIL_MAX * 3);
      app.render.trailGeo = new THREE.BufferGeometry();
      app.render.trailGeo.setAttribute('position', new THREE.BufferAttribute(app.render.trailPos, 3));
      app.render.trailGeo.setAttribute('color', new THREE.BufferAttribute(app.render.trailCol, 3));
      app.render.trailLine = new THREE.Line(
        app.render.trailGeo,
        new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95 })
      );
      app.render.trailLine.frustumCulled = false;
      app.render.scene.add(app.render.trailLine);

      app.render.shadowTrailPos = new Float32Array(D.TRAIL_MAX * 3);
      app.render.shadowTrailGeo = new THREE.BufferGeometry();
      app.render.shadowTrailGeo.setAttribute('position', new THREE.BufferAttribute(app.render.shadowTrailPos, 3));
      app.render.shadowTrailLine = new THREE.Line(
        app.render.shadowTrailGeo,
        new THREE.LineBasicMaterial({ color: SIM_COLORS.shadowTrail, transparent: true, opacity: 0.34, depthWrite: false })
      );
      app.render.shadowTrailLine.frustumCulled = false;
      app.render.scene.add(app.render.shadowTrailLine);

      app.render.comparePos = new Float32Array(D.TRAIL_MAX * 3);
      app.render.compareGeo = new THREE.BufferGeometry();
      app.render.compareGeo.setAttribute('position', new THREE.BufferAttribute(app.render.comparePos, 3));
      app.render.compareLine = new THREE.Line(
        app.render.compareGeo,
        new THREE.LineBasicMaterial({ color: SIM_COLORS.compare, transparent: true, opacity: 0.42 })
      );
      app.render.compareLine.frustumCulled = false;
      app.render.scene.add(app.render.compareLine);

      // Ghost ballistic trajectory preview arc (shown while paused at launch)
      app.render.previewPos = new Float32Array(PREVIEW_POINTS * 3);
      app.render.previewGeo = new THREE.BufferGeometry();
      app.render.previewGeo.setAttribute('position', new THREE.BufferAttribute(app.render.previewPos, 3));
      app.render.previewLine = new THREE.Line(
        app.render.previewGeo,
        new THREE.LineDashedMaterial({ color: SIM_COLORS.preview, dashSize: 0.25, gapSize: 0.16, transparent: true, opacity: 0.72 })
      );
      app.render.previewLine.frustumCulled = false;
      app.render.previewLine.visible = false;
      app.render.scene.add(app.render.previewLine);

      // Velocity-aligned wind streamline streaks (replaces oversized 27 cm dots)
      app.render.windStreakPos = new Float32Array(D.PART_MAX * 6);
      app.render.windStreakCol = new Float32Array(D.PART_MAX * 6);
      app.render.windStreakGeo = new THREE.BufferGeometry();
      app.render.windStreakGeo.setAttribute('position', new THREE.BufferAttribute(app.render.windStreakPos, 3));
      app.render.windStreakGeo.setAttribute('color', new THREE.BufferAttribute(app.render.windStreakCol, 3));
      app.render.windStreakMat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.56,
        depthWrite: false
      });
      app.render.windStreaks = new THREE.LineSegments(app.render.windStreakGeo, app.render.windStreakMat);
      app.render.windStreaks.frustumCulled = false;
      app.render.scene.add(app.render.windStreaks);
      // Keep legacy alias for any external code inspecting particlePoints
      app.render.particlePoints = app.render.windStreaks;

      app.render.arrows.drag = new THREE.ArrowHelper(new V3(1, 0, 0), new V3(), 1, SIM_COLORS.drag, 0.2, 0.12);
      app.render.arrows.lift = new THREE.ArrowHelper(new V3(0, 1, 0), new V3(), 1, SIM_COLORS.lift, 0.2, 0.12);
      app.render.arrows.grav = new THREE.ArrowHelper(new V3(0, -1, 0), new V3(), 1, SIM_COLORS.grav, 0.2, 0.12);
      app.render.arrows.vel = new THREE.ArrowHelper(new V3(1, 0, 0), new V3(), 1, SIM_COLORS.vel, 0.2, 0.12);
      app.render.arrows.magnus = new THREE.ArrowHelper(new V3(1, 0, 0), new V3(), 1, SIM_COLORS.magnus, 0.2, 0.12);
      app.render.arrows.spin = new THREE.ArrowHelper(new V3(1, 0, 0), new V3(), 1, SIM_COLORS.spin, 0.2, 0.12);
      Object.keys(app.render.arrows).forEach(function (key) {
        app.render.arrows[key].visible = false;
        app.render.scene.add(app.render.arrows[key]);
      });

      // Horizontal ground range ruler + vertical graduated plumb line
      app.render.rulerGeo = new THREE.BufferGeometry();
      app.render.rulerGeo.setAttribute('position', new THREE.BufferAttribute(app.render.rulerPositions, 3));
      app.render.rulerLine = new THREE.Line(app.render.rulerGeo, new THREE.LineBasicMaterial({ color: SIM_COLORS.ruler, transparent: true, opacity: 0.65 }));
      app.render.rulerLine.frustumCulled = false;
      app.render.scene.add(app.render.rulerLine);

      app.render.heightGeo = new THREE.BufferGeometry();
      app.render.heightGeo.setAttribute('position', new THREE.BufferAttribute(app.render.heightPositions, 3));
      app.render.heightLine = new THREE.Line(app.render.heightGeo, new THREE.LineBasicMaterial({ color: SIM_COLORS.height, transparent: true, opacity: 0.68 }));
      app.render.heightLine.frustumCulled = false;
      app.render.scene.add(app.render.heightLine);

      // 1 m horizontal graduation ticks along the vertical plumb line
      app.render.heightTickPos = new Float32Array(HEIGHT_TICK_MAX * 6);
      app.render.heightTickGeo = new THREE.BufferGeometry();
      app.render.heightTickGeo.setAttribute('position', new THREE.BufferAttribute(app.render.heightTickPos, 3));
      app.render.heightTickGeo.setDrawRange(0, 0);
      app.render.heightTicks = new THREE.LineSegments(
        app.render.heightTickGeo,
        new THREE.LineBasicMaterial({ color: SIM_COLORS.height, transparent: true, opacity: 0.72 })
      );
      app.render.heightTicks.frustumCulled = false;
      app.render.scene.add(app.render.heightTicks);

      // Preallocated scale-calibrated InstancedMesh + LineSegments for impact markers
      app.render.impactGroup = new THREE.Group();
      app.render.impactMarkerGeo = new THREE.OctahedronGeometry(1.0, 0);
      app.render.impactMarkerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 });
      app.render.impactInstanced = new THREE.InstancedMesh(app.render.impactMarkerGeo, app.render.impactMarkerMat, MAX_IMPACTS);
      app.render.impactInstanced.count = 0;
      app.render.impactInstanced.frustumCulled = false;

      app.render.impactLinePositions = new Float32Array(MAX_IMPACTS * 6);
      app.render.impactLineColors = new Float32Array(MAX_IMPACTS * 6);
      app.render.impactLineGeo = new THREE.BufferGeometry();
      app.render.impactLineGeo.setAttribute('position', new THREE.BufferAttribute(app.render.impactLinePositions, 3));
      app.render.impactLineGeo.setAttribute('color', new THREE.BufferAttribute(app.render.impactLineColors, 3));
      app.render.impactLineGeo.setDrawRange(0, 0);
      app.render.impactLines = new THREE.LineSegments(
        app.render.impactLineGeo,
        new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85 })
      );
      app.render.impactLines.frustumCulled = false;

      app.render.impactGroup.add(app.render.impactInstanced, app.render.impactLines);
      app.render.scene.add(app.render.impactGroup);

      app.render.flowProbeGeo = new THREE.BufferGeometry();
      app.render.flowProbeGeo.setAttribute('position', new THREE.BufferAttribute(app.render.flowProbePositions, 3));
      app.render.flowProbeGeo.setAttribute('color', new THREE.BufferAttribute(app.render.flowProbeColors, 3));
      app.render.flowProbeLine = new THREE.LineSegments(app.render.flowProbeGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.82 }));
      app.render.flowProbeLine.frustumCulled = false;
      app.render.flowProbeLine.visible = false;
      app.render.scene.add(app.render.flowProbeLine);

      app.render.flowProbeTipGeo = new THREE.BufferGeometry();
      app.render.flowProbeTipGeo.setAttribute('position', new THREE.BufferAttribute(app.render.flowProbeTipPositions, 3));
      app.render.flowProbeTipGeo.setAttribute('color', new THREE.BufferAttribute(app.render.flowProbeTipColors, 3));
      app.render.flowProbeTips = new THREE.Points(app.render.flowProbeTipGeo, new THREE.PointsMaterial({ size: 4.5, vertexColors: true, transparent: true, opacity: 0.9, sizeAttenuation: false, depthWrite: false }));
      app.render.flowProbeTips.frustumCulled = false;
      app.render.flowProbeTips.visible = false;
      app.render.scene.add(app.render.flowProbeTips);
    }

    function setParticleSize() {
      if (app.render.windStreakMat) {
        app.render.windStreakMat.opacity = clamp(0.32 + app.cfg.visuals.particleSize * 1.5, 0.25, 0.78);
      }
      app.render.dirty = true;
    }

    function writeWindStreakSegment(index, particle, wx, wy, wz) {
      var speed = Math.hypot(wx, wy, wz);
      var sizeFactor = clamp(app.cfg.visuals.particleSize / 0.13, 0.4, 2.2);
      // Streak length proportional to local wind speed & viewing scale so airflow reads crisply at any zoom
      var baseLen = clamp(speed * 0.036 * sizeFactor, 0.08, clamp(lastCamDistance * 0.14, 0.45, 3.2));
      var inv = speed > 1e-4 ? 1 / speed : 0;
      var tailX = particle.x - wx * inv * baseLen;
      var tailY = Math.max(0.04, particle.y - wy * inv * baseLen);
      var tailZ = particle.z - wz * inv * baseLen;

      var seg = index * 6;
      app.render.windStreakPos[seg] = tailX;
      app.render.windStreakPos[seg + 1] = tailY;
      app.render.windStreakPos[seg + 2] = tailZ;
      app.render.windStreakPos[seg + 3] = particle.x;
      app.render.windStreakPos[seg + 4] = particle.y;
      app.render.windStreakPos[seg + 5] = particle.z;

      var lifeFade = Math.sin(clamp(particle.life, 0, 1) * Math.PI);
      var hi = 0.85 * lifeFade;
      var lo = 0.22 * lifeFade;
      // Subtle slate-white streamline color readable against both bright sky and grass/wood/concrete
      app.render.windStreakCol[seg] = 0.62 * lo + 0.30;
      app.render.windStreakCol[seg + 1] = 0.74 * lo + 0.22;
      app.render.windStreakCol[seg + 2] = 0.86 * lo + 0.14;
      app.render.windStreakCol[seg + 3] = 0.96 * hi + 0.04;
      app.render.windStreakCol[seg + 4] = 0.98 * hi + 0.02;
      app.render.windStreakCol[seg + 5] = 1.00 * hi;
    }

    function initParticles() {
      var count = Math.min(app.cfg.visuals.particleCount, D.PART_MAX);
      app.render.particles = [];
      for (var i = 0; i < count; i += 1) {
        var p = spawnParticle(i, 0);
        app.render.particles.push(p);
        tmpA.set(p.x, p.y, p.z);
        app.solver.sampleWindAt(app, tmpA, tmpB);
        writeWindStreakSegment(i, p, tmpB.x, tmpB.y, tmpB.z);
      }
      app.render.windStreakGeo.setDrawRange(0, count * 2);
      app.render.windStreakGeo.attributes.position.needsUpdate = true;
      app.render.windStreakGeo.attributes.color.needsUpdate = true;
      app.render.dirty = true;
    }

    function flowProbeAnchor() {
      var body = displayBody();
      var p = body ? bodyRenderPos(body) : tmpA.set(0, 0, 0);
      return { x: p.x, z: p.z };
    }

    function flowProbePlaneKey() {
      return Object.prototype.hasOwnProperty.call(D.FLOW_SLICE_PLANES, app.cfg.analysis.flowSlicePlane) ? app.cfg.analysis.flowSlicePlane : 'horizontal';
    }

    function updateFlowProbeSlice() {
      var line = app.render.flowProbeLine;
      var tips = app.render.flowProbeTips;
      if (!line || !tips) return;

      if (!app.cfg.analysis.flowSlice) {
        line.visible = false;
        tips.visible = false;
        app.render.flowProbeStats.active = false;
        app.render.flowProbeStats.sampleCount = 0;
        return;
      }

      var anchor = flowProbeAnchor();
      var planeKey = flowProbePlaneKey();
      var planeDef = D.FLOW_SLICE_PLANES[planeKey];
      var height = clamp(app.cfg.analysis.flowSliceHeight, 0.5, app.cfg.world.ceiling);
      var spanLimit = Math.max(20, Math.min(app.cfg.world.halfWidth * 2, app.cfg.world.halfDepth * 2));
      var span = clamp(app.cfg.analysis.flowSliceSpan, 12, spanLimit);
      var sectionHeight = planeKey === 'horizontal' ? span : Math.min(span, Math.max(2, app.cfg.world.ceiling - 0.5));
      var cell = FLOW_PROBE_GRID > 1 ? Math.min(span, sectionHeight) / (FLOW_PROBE_GRID - 1) : Math.min(span, sectionHeight);
      var refSpeed = Math.max(1, app.cfg.wind.speed + app.cfg.wind.gust * 0.12 + app.cfg.wind.modeStrength * 0.10);
      var meanSpeed = 0;
      var peakSpeed = 0;
      var sampledMeanSpeed = 0;
      var sampledPeakSpeed = 0;
      var sampleIndex = 0;

      app.cfg.analysis.flowSlicePlane = planeKey;
      app.cfg.analysis.flowSliceHeight = height;
      app.cfg.analysis.flowSliceSpan = span;

      for (var row = 0; row < FLOW_PROBE_GRID; row += 1) {
        for (var col = 0; col < FLOW_PROBE_GRID; col += 1) {
          var u = FLOW_PROBE_GRID === 1 ? 0.5 : col / (FLOW_PROBE_GRID - 1);
          var v = FLOW_PROBE_GRID === 1 ? 0.5 : row / (FLOW_PROBE_GRID - 1);
          var x = anchor.x;
          var y = height;
          var z = anchor.z;

          if (planeKey === 'vertical_x') {
            x = clamp(anchor.x + (u - 0.5) * span, -app.cfg.world.halfWidth + 0.8, app.cfg.world.halfWidth - 0.8);
            y = clamp(height + (v - 0.5) * sectionHeight, 0.5, app.cfg.world.ceiling);
            z = clamp(anchor.z, -app.cfg.world.halfDepth + 0.8, app.cfg.world.halfDepth - 0.8);
          } else if (planeKey === 'vertical_z') {
            x = clamp(anchor.x, -app.cfg.world.halfWidth + 0.8, app.cfg.world.halfWidth - 0.8);
            y = clamp(height + (v - 0.5) * sectionHeight, 0.5, app.cfg.world.ceiling);
            z = clamp(anchor.z + (u - 0.5) * span, -app.cfg.world.halfDepth + 0.8, app.cfg.world.halfDepth - 0.8);
          } else {
            x = clamp(anchor.x + (u - 0.5) * span, -app.cfg.world.halfWidth + 0.8, app.cfg.world.halfWidth - 0.8);
            y = height;
            z = clamp(anchor.z + (v - 0.5) * span, -app.cfg.world.halfDepth + 0.8, app.cfg.world.halfDepth - 0.8);
          }

          tmpA.set(x, y, z);
          app.solver.sampleWindAt(app, tmpA, tmpB);
          var sampledSpeed = tmpB.length();
          if (planeKey === 'vertical_x') tmpD.set(tmpB.x, tmpB.y, 0);
          else if (planeKey === 'vertical_z') tmpD.set(0, tmpB.y, tmpB.z);
          else tmpD.copy(tmpB);
          var speed = tmpD.length();
          var len = speed > 1e-5 ? Math.min(speed * 0.16, Math.max(0.5, cell * 0.46)) : 0;
          tmpC.copy(tmpA);
          if (speed > 1e-5 && len > 0) tmpC.addScaledVector(tmpD.multiplyScalar(1 / speed), len);
          var colorT = clamp(Math.sqrt(speed / refSpeed), 0, 1);
          var color = T.mixRgb(FLOW_PROBE_LOW_RGB, FLOW_PROBE_HIGH_RGB, colorT);
          var seg = sampleIndex * 6;
          var tip = sampleIndex * 3;

          app.render.flowProbePositions[seg] = x;
          app.render.flowProbePositions[seg + 1] = y;
          app.render.flowProbePositions[seg + 2] = z;
          app.render.flowProbePositions[seg + 3] = tmpC.x;
          app.render.flowProbePositions[seg + 4] = tmpC.y;
          app.render.flowProbePositions[seg + 5] = tmpC.z;

          app.render.flowProbeColors[seg] = color.r / 255;
          app.render.flowProbeColors[seg + 1] = color.g / 255;
          app.render.flowProbeColors[seg + 2] = color.b / 255;
          app.render.flowProbeColors[seg + 3] = color.r / 255;
          app.render.flowProbeColors[seg + 4] = color.g / 255;
          app.render.flowProbeColors[seg + 5] = color.b / 255;

          app.render.flowProbeTipPositions[tip] = tmpC.x;
          app.render.flowProbeTipPositions[tip + 1] = tmpC.y;
          app.render.flowProbeTipPositions[tip + 2] = tmpC.z;
          app.render.flowProbeTipColors[tip] = color.r / 255;
          app.render.flowProbeTipColors[tip + 1] = color.g / 255;
          app.render.flowProbeTipColors[tip + 2] = color.b / 255;

          meanSpeed += speed;
          if (speed > peakSpeed) peakSpeed = speed;
          sampledMeanSpeed += sampledSpeed;
          if (sampledSpeed > sampledPeakSpeed) sampledPeakSpeed = sampledSpeed;
          sampleIndex += 1;
        }
      }

      app.render.flowProbeGeo.attributes.position.needsUpdate = true;
      app.render.flowProbeGeo.attributes.color.needsUpdate = true;
      app.render.flowProbeTipGeo.attributes.position.needsUpdate = true;
      app.render.flowProbeTipGeo.attributes.color.needsUpdate = true;
      app.render.flowProbeGeo.setDrawRange(0, sampleIndex * 2);
      app.render.flowProbeTipGeo.setDrawRange(0, sampleIndex);
      line.visible = true;
      tips.visible = true;

      app.render.flowProbeStats.active = true;
      app.render.flowProbeStats.sampleCount = sampleIndex;
      app.render.flowProbeStats.planeKey = planeKey;
      app.render.flowProbeStats.planeLabel = planeDef.label;
      app.render.flowProbeStats.projected = !!planeDef.projected;
      app.render.flowProbeStats.fixedAxis = planeDef.fixedAxis;
      app.render.flowProbeStats.fixedValue = planeDef.fixedAxis === 'x' ? anchor.x : (planeDef.fixedAxis === 'z' ? anchor.z : height);
      app.render.flowProbeStats.height = height;
      app.render.flowProbeStats.span = span;
      app.render.flowProbeStats.sectionHeight = sectionHeight;
      app.render.flowProbeStats.meanSpeed = sampleIndex ? meanSpeed / sampleIndex : 0;
      app.render.flowProbeStats.peakSpeed = peakSpeed;
      app.render.flowProbeStats.sampledMeanSpeed = sampleIndex ? sampledMeanSpeed / sampleIndex : 0;
      app.render.flowProbeStats.sampledPeakSpeed = sampledPeakSpeed;
      app.render.flowProbeStats.anchorX = anchor.x;
      app.render.flowProbeStats.anchorZ = anchor.z;
    }

    function updateParticles(dt) {
      app.render.windStreaks.visible = !!app.cfg.env.part;
      if (!app.cfg.env.part || dt <= 0) return;

      var count = Math.min(app.cfg.visuals.particleCount, D.PART_MAX);
      var anchor = windRibbonAnchor();
      var span = windRibbonSpan();
      var jitter = Math.max(0.4, app.cfg.wind.speed * 0.2) * (app.cfg.wind.turb / 100);
      var time = app.state.time;

      for (var i = 0; i < count; i += 1) {
        var particle = app.render.particles[i];
        if (!particle) particle = app.render.particles[i] = spawnParticle(i, 0);
        tmpA.set(particle.x, particle.y, particle.z);
        app.solver.sampleWindAt(app, tmpA, tmpB);
        var vx = tmpB.x + particleOscillation(particle.phaseX, particle.freqX, time, 0.11) * jitter;
        var vy = tmpB.y + particleOscillation(particle.phaseY, particle.freqY, time, 1.47) * jitter * 0.18;
        var vz = tmpB.z + particleOscillation(particle.phaseZ, particle.freqZ, time, 2.63) * jitter;
        particle.x += vx * dt;
        particle.y += vy * dt;
        particle.z += vz * dt;
        particle.life += dt / particle.maxLife;
        if (particle.life >= 1 || Math.abs(particle.x - anchor.x) > span.x * 0.62 || Math.abs(particle.z - anchor.z) > span.z * 0.62 || particle.y < 0.08 || particle.y > app.cfg.world.ceiling * 0.86 || Math.abs(particle.y - anchor.y) > span.y * 0.72) {
          particle = app.render.particles[i] = spawnParticle(i, particle.generation + 1);
          tmpA.set(particle.x, particle.y, particle.z);
          app.solver.sampleWindAt(app, tmpA, tmpB);
          vx = tmpB.x; vy = tmpB.y; vz = tmpB.z;
        }
        writeWindStreakSegment(i, particle, vx, vy, vz);
      }
      app.render.windStreakGeo.setDrawRange(0, count * 2);
      app.render.windStreakGeo.attributes.position.needsUpdate = true;
      app.render.windStreakGeo.attributes.color.needsUpdate = true;
    }

    // Scale-calibrated vector arrow (readable without dwarfing a 4 cm ball or stabbing underground)
    function setArrow(key, origin, direction, length, maxLen) {
      var arrow = app.render.arrows[key];
      var state = app.render.arrowState[key];
      var cap = maxLen || 6.0;
      var len = Math.min(length, cap);
      if (!Number.isFinite(len) || len < 0.04 || direction.lengthSq() < 1e-8) {
        arrow.visible = false;
        state.visible = false;
        return;
      }
      tmpA.copy(direction).normalize();
      if (!Number.isFinite(tmpA.x) || !Number.isFinite(tmpA.y) || !Number.isFinite(tmpA.z)) {
        arrow.visible = false;
        state.visible = false;
        return;
      }
      // Prevent downward arrows (e.g. gravity near floor) from stabbing underground
      if (tmpA.y < -0.05 && origin.y + tmpA.y * len < 0.02) {
        var avail = Math.max(0.06, (origin.y - 0.02) / (-tmpA.y));
        len = Math.min(len, avail);
      }
      if (len < 0.04) {
        arrow.visible = false;
        state.visible = false;
        return;
      }
      arrow.visible = true;
      arrow.position.copy(origin);
      arrow.setDirection(tmpA);
      arrow.setLength(len, clamp(len * 0.24, 0.025, 0.34), clamp(len * 0.13, 0.015, 0.19));
      state.tip.copy(origin).addScaledVector(tmpA, len);
      state.visible = true;
    }

    function projectPoint(world, out) {
      tmpA.copy(world).project(app.render.camera);
      out.x = (tmpA.x * 0.5 + 0.5) * vpWidth;
      out.y = (-tmpA.y * 0.5 + 0.5) * vpHeight;
      out.visible = tmpA.z > -1 && tmpA.z < 1 && out.x >= 0 && out.x <= vpWidth && out.y >= 0 && out.y <= vpHeight;
      return out;
    }

    function syncTrails() {
      var def = currentDef();
      if (cachedTrailColorHex !== def.col) {
        cachedTrailColor.setHex(def.col);
        cachedTrailColorHex = def.col;
      }

      var playback = app.state.playback;
      if (!app.cfg.env.trail) {
        app.render.trailLine.visible = false;
        app.render.shadowTrailLine.visible = false;
        app.render.trailGeo.setDrawRange(0, 0);
        app.render.shadowTrailGeo.setDrawRange(0, 0);
      } else if (playback.active && typeof app.getPlaybackFrameAt === 'function') {
        var countPb = Math.min(playback.frameIndex + 1, D.TRAIL_MAX);
        var pbStamp = 'pb:' + playback.frameIndex + ':' + countPb;
        if (countPb < 2) {
          app.render.trailLine.visible = false;
          app.render.shadowTrailLine.visible = false;
          app.render.trailGeo.setDrawRange(0, 0);
          app.render.shadowTrailGeo.setDrawRange(0, 0);
        } else if (pbStamp !== lastTrailStamp) {
          var startIdx = playback.frameIndex + 1 - countPb;
          for (var pi = 0; pi < countPb; pi += 1) {
            var frame = app.getPlaybackFrameAt(startIdx + pi);
            if (!frame) continue;
            var pt = frame.body.pos;
            var tp = 0.28 + 0.72 * (pi / Math.max(1, countPb - 1));
            app.render.trailPos[pi * 3] = pt.x;
            app.render.trailPos[pi * 3 + 1] = pt.y;
            app.render.trailPos[pi * 3 + 2] = pt.z;
            app.render.shadowTrailPos[pi * 3] = pt.x;
            app.render.shadowTrailPos[pi * 3 + 1] = 0.009;
            app.render.shadowTrailPos[pi * 3 + 2] = pt.z;
            app.render.trailCol[pi * 3] = clamp(0.77 * tp + cachedTrailColor.r * 0.25, 0, 1);
            app.render.trailCol[pi * 3 + 1] = clamp(0.27 * tp + cachedTrailColor.g * 0.25, 0, 1);
            app.render.trailCol[pi * 3 + 2] = clamp(0.17 * tp + cachedTrailColor.b * 0.25, 0, 1);
          }
          app.render.trailGeo.attributes.position.needsUpdate = true;
          app.render.trailGeo.attributes.color.needsUpdate = true;
          app.render.trailGeo.setDrawRange(0, countPb);
          app.render.shadowTrailGeo.attributes.position.needsUpdate = true;
          app.render.shadowTrailGeo.setDrawRange(0, countPb);
          app.render.trailLine.visible = true;
          app.render.shadowTrailLine.visible = true;
          lastTrailStamp = pbStamp;
        } else {
          app.render.trailLine.visible = true;
          app.render.shadowTrailLine.visible = true;
        }
      } else {
        var current = app.state.currentTrail;
        var currentCount = Math.min(current.length, D.TRAIL_MAX);
        if (currentCount < 2) {
          app.render.trailLine.visible = false;
          app.render.shadowTrailLine.visible = false;
          app.render.trailGeo.setDrawRange(0, 0);
          app.render.shadowTrailGeo.setDrawRange(0, 0);
        } else {
          var lastPt = current[current.length - 1];
          var curStamp = current.length + ':' + lastPt.x.toFixed(3) + ':' + lastPt.y.toFixed(3) + ':' + lastPt.z.toFixed(3) + ':' + def.col;
          if (curStamp !== lastTrailStamp) {
            var start = current.length - currentCount;
            for (var i = 0; i < currentCount; i += 1) {
              var point = current[start + i];
              var t = 0.25 + 0.75 * (i / Math.max(1, currentCount - 1));
              app.render.trailPos[i * 3] = point.x;
              app.render.trailPos[i * 3 + 1] = point.y;
              app.render.trailPos[i * 3 + 2] = point.z;
              app.render.shadowTrailPos[i * 3] = point.x;
              app.render.shadowTrailPos[i * 3 + 1] = 0.009;
              app.render.shadowTrailPos[i * 3 + 2] = point.z;
              // High-contrast terracotta-orange comet trail legible against bright sky & every surface
              app.render.trailCol[i * 3] = clamp(0.18 + 0.65 * t, 0, 1);
              app.render.trailCol[i * 3 + 1] = clamp(0.14 + 0.22 * t, 0, 1);
              app.render.trailCol[i * 3 + 2] = clamp(0.12 + 0.10 * t, 0, 1);
            }
            app.render.trailGeo.attributes.position.needsUpdate = true;
            app.render.trailGeo.attributes.color.needsUpdate = true;
            app.render.trailGeo.setDrawRange(0, currentCount);
            app.render.shadowTrailGeo.attributes.position.needsUpdate = true;
            app.render.shadowTrailGeo.setDrawRange(0, currentCount);
            lastTrailStamp = curStamp;
          }
          app.render.trailLine.visible = true;
          app.render.shadowTrailLine.visible = true;
        }
      }

      var compare = app.state.comparisonTrail;
      var compareCount = Math.min(compare.length, D.TRAIL_MAX);
      if (!app.cfg.analysis.compare || compareCount < 2) {
        app.render.compareLine.visible = false;
        app.render.compareGeo.setDrawRange(0, 0);
      } else {
        var cLast = compare[compare.length - 1];
        var cStamp = compare.length + ':' + cLast.x.toFixed(3) + ':' + cLast.y.toFixed(3);
        if (cStamp !== lastCompareStamp) {
          var cstart = compare.length - compareCount;
          for (var ci = 0; ci < compareCount; ci += 1) {
            var cpoint = compare[cstart + ci];
            app.render.comparePos[ci * 3] = cpoint.x;
            app.render.comparePos[ci * 3 + 1] = cpoint.y;
            app.render.comparePos[ci * 3 + 2] = cpoint.z;
          }
          app.render.compareGeo.attributes.position.needsUpdate = true;
          app.render.compareGeo.setDrawRange(0, compareCount);
          lastCompareStamp = cStamp;
        }
        app.render.compareLine.visible = true;
      }
    }

    // Lightweight ghost ballistic preview arc shown while paused near t=0
    function syncPreviewArc() {
      var line = app.render.previewLine;
      if (!line) return;
      var show = app.state.paused && app.state.time < 0.04 && app.cfg.testMode !== 'mounted' && app.cfg.env.trail;
      if (!show) {
        line.visible = false;
        return;
      }
      var def = currentDef();
      var body = displayBody();
      if (!body) { line.visible = false; return; }
      var l = app.cfg.launch;
      var w = app.cfg.wind;
      var stamp = [
        app.cfg.objKey, l.h0, l.vx, l.vy, l.vz, w.speed, w.azim, w.elev,
        app.cfg.env.grav ? 1 : 0, app.cfg.altitude
      ].join(':');
      if (stamp !== lastPreviewStamp) {
        var px = body.pos.x, py = body.pos.y, pz = body.pos.z;
        var vx = l.vx, vy = l.vy, vz = l.vz;
        var g = app.cfg.env.grav ? -D.GRAV : 0;
        var rho = body.metrics ? body.metrics.rho : D.RHO0;
        var dragK = 0.5 * rho * def.Cd0 * def.area / Math.max(1e-4, def.mass);
        var azRad = w.azim * Math.PI / 180;
        var elRad = w.elev * Math.PI / 180;
        var wx = w.speed * Math.cos(elRad) * Math.sin(azRad);
        var wy = w.speed * Math.sin(elRad);
        var wz = w.speed * Math.cos(elRad) * Math.cos(azRad);
        var stepDt = 0.045;
        var count = 0;
        for (var i = 0; i < PREVIEW_POINTS; i += 1) {
          app.render.previewPos[i * 3] = px;
          app.render.previewPos[i * 3 + 1] = py;
          app.render.previewPos[i * 3 + 2] = pz;
          count = i + 1;
          var rvx = wx - vx, rvy = wy - vy, rvz = wz - vz;
          var rSpd = Math.hypot(rvx, rvy, rvz);
          var ax = rvx * rSpd * dragK;
          var ay = g + rvy * rSpd * dragK;
          var az = rvz * rSpd * dragK;
          vx += ax * stepDt; vy += ay * stepDt; vz += az * stepDt;
          px += vx * stepDt; py += vy * stepDt; pz += vz * stepDt;
          if (py <= body.supportY) {
            py = body.supportY;
            if (i + 1 < PREVIEW_POINTS) {
              app.render.previewPos[(i + 1) * 3] = px;
              app.render.previewPos[(i + 1) * 3 + 1] = py;
              app.render.previewPos[(i + 1) * 3 + 2] = pz;
              count = i + 2;
            }
            break;
          }
        }
        app.render.previewGeo.attributes.position.needsUpdate = true;
        app.render.previewGeo.setDrawRange(0, count);
        line.computeLineDistances();
        lastPreviewStamp = stamp;
      }
      line.visible = true;
    }

    function syncRuler() {
      var body = displayBody();
      var visible = !!app.cfg.analysis.ruler;
      app.render.rulerLine.visible = visible;
      app.render.heightLine.visible = visible;
      app.render.heightTicks.visible = visible;
      if (!visible || !body) {
        uiApi().setOverlay(app.ui.rulerLabel, 0, 0, false);
        return;
      }
      var bPos = bodyRenderPos(body);
      // Ground-plane horizontal range line from launch XZ to current XZ
      app.render.rulerPositions[0] = body.launchPos.x;
      app.render.rulerPositions[1] = 0.014;
      app.render.rulerPositions[2] = body.launchPos.z;
      app.render.rulerPositions[3] = bPos.x;
      app.render.rulerPositions[4] = 0.014;
      app.render.rulerPositions[5] = bPos.z;
      app.render.rulerGeo.attributes.position.needsUpdate = true;

      // Vertical plumb line directly underneath body
      app.render.heightPositions[0] = bPos.x;
      app.render.heightPositions[1] = 0.008;
      app.render.heightPositions[2] = bPos.z;
      app.render.heightPositions[3] = bPos.x;
      app.render.heightPositions[4] = bPos.y;
      app.render.heightPositions[5] = bPos.z;
      app.render.heightGeo.attributes.position.needsUpdate = true;

      // 1 m horizontal graduation ticks along plumb line
      var maxTicks = Math.min(HEIGHT_TICK_MAX, Math.floor(bPos.y));
      var tickHalf = clamp(lastCamDistance * 0.014, 0.04, 0.35);
      for (var ti = 0; ti < maxTicks; ti += 1) {
        var ty = ti + 1;
        var seg = ti * 6;
        var half = (ty % 5 === 0) ? tickHalf * 1.8 : tickHalf;
        app.render.heightTickPos[seg] = bPos.x - half;
        app.render.heightTickPos[seg + 1] = ty;
        app.render.heightTickPos[seg + 2] = bPos.z;
        app.render.heightTickPos[seg + 3] = bPos.x + half;
        app.render.heightTickPos[seg + 4] = ty;
        app.render.heightTickPos[seg + 5] = bPos.z;
      }
      app.render.heightTickGeo.attributes.position.needsUpdate = true;
      app.render.heightTickGeo.setDrawRange(0, maxTicks * 2);

      // Anchor readout cleanly beside the object (never disappears when midpoint leaves frustum!)
      var horizRange = Math.hypot(bPos.x - body.launchPos.x, bPos.z - body.launchPos.z);
      var agl = Math.max(0, bPos.y - (body.supportY || 0));
      var objR = Cam ? Cam.computeObjectBoundingRadius(currentDef()) : 0.11;
      tmpB.set(bPos.x, bPos.y + Math.max(objR * 1.6, lastCamDistance * 0.065), bPos.z);
      var screen = { x: 0, y: 0, visible: false };
      projectPoint(tmpB, screen);
      var halfRuler = Math.min(104, vpWidth * 0.42);
      var bottomMargin = vpWidth <= 640 ? 185 : 112;
      var graphVisible = !!(app.ui && app.ui.graphPanel && !app.ui.graphPanel.classList.contains('overlay-hidden'));
      var maxRight = (graphVisible && vpWidth > 980 && screen.y < 290) ? Math.max(halfRuler, vpWidth - 368 - halfRuler) : Math.max(halfRuler, vpWidth - halfRuler);
      var cx = clamp(screen.x, halfRuler, maxRight);
      var cy = clamp(screen.y, 62, Math.max(62, vpHeight - bottomMargin));
      app.ui.rulerLabel.textContent = 'Range ' + horizRange.toFixed(1) + ' m | AGL ' + agl.toFixed(2) + ' m';
      uiApi().setOverlay(app.ui.rulerLabel, cx, cy, screen.visible);
    }

    // Long-range optical target halo: invisible up close (pure 1:1 physics scale), fades in when ball < 11 px
    function syncTargetHalo() {
      var haloEl = $('targetHalo');
      if (!haloEl) return;
      var body = displayBody();
      if (!body || !Cam) {
        haloEl.style.display = 'none';
        return;
      }
      var bPos = bodyRenderPos(body);
      var def = currentDef();
      var objR = Cam.computeObjectBoundingRadius(def);
      var camDistToObj = Math.hypot(
        app.render.camera.position.x - bPos.x,
        app.render.camera.position.y - bPos.y,
        app.render.camera.position.z - bPos.z
      );
      var mpp = Cam.computeMetersPerPixel(camDistToObj, app.render.camera.fov, vpHeight);
      var screenDiamPx = (objR * 2) / Math.max(1e-5, mpp);
      if (screenDiamPx >= 11) {
        haloEl.style.display = 'none';
        return;
      }
      var scr = { x: 0, y: 0, visible: false };
      projectPoint(bPos, scr);
      if (!scr.visible) {
        haloEl.style.display = 'none';
        return;
      }
      var opacity = clamp((11 - screenDiamPx) / 7, 0.2, 0.88);
      haloEl.style.display = 'block';
      haloEl.style.opacity = opacity.toFixed(2);
      haloEl.style.left = scr.x.toFixed(1) + 'px';
      haloEl.style.top = scr.y.toFixed(1) + 'px';
    }

    function syncImpactMarkers() {
      var impacts = app.cfg.analysis.impacts ? displayImpacts() : [];
      var count = Math.min(impacts.length, MAX_IMPACTS);
      var def = currentDef();
      var objR = Cam ? Cam.computeObjectBoundingRadius(def) : 0.11;
      var markerR = clamp(objR * 0.65, 0.025, 0.18);
      var spikeLen = clamp(objR * 2.2, 0.12, 0.85);
      var stamp = count ? count + ':' + impacts[impacts.length - 1].time.toFixed(3) + ':' + markerR.toFixed(3) : '0';
      app.render.impactGroup.visible = !!app.cfg.analysis.impacts && count > 0;
      if (stamp === app.render.lastImpactStamp) return;

      var start = impacts.length - count;
      tmpScale.set(markerR, markerR, markerR);
      for (var i = 0; i < count; i += 1) {
        var impact = impacts[start + i];
        var hexColor = SIM_COLORS.impactFloor;
        if (impact.kind.indexOf('wall') === 0) hexColor = SIM_COLORS.impactWall;
        if (impact.kind === 'ceiling') hexColor = SIM_COLORS.impactCeiling;

        tmpColor.setHex(hexColor);
        tmpMat4.compose(impact.pos, tmpQuat.set(0, 0, 0, 1), tmpScale);
        app.render.impactInstanced.setMatrixAt(i, tmpMat4);
        app.render.impactInstanced.setColorAt(i, tmpColor);

        var seg = i * 6;
        app.render.impactLinePositions[seg] = impact.pos.x;
        app.render.impactLinePositions[seg + 1] = impact.pos.y;
        app.render.impactLinePositions[seg + 2] = impact.pos.z;
        app.render.impactLinePositions[seg + 3] = impact.pos.x + impact.normal.x * spikeLen;
        app.render.impactLinePositions[seg + 4] = impact.pos.y + impact.normal.y * spikeLen;
        app.render.impactLinePositions[seg + 5] = impact.pos.z + impact.normal.z * spikeLen;

        app.render.impactLineColors[seg] = tmpColor.r;
        app.render.impactLineColors[seg + 1] = tmpColor.g;
        app.render.impactLineColors[seg + 2] = tmpColor.b;
        app.render.impactLineColors[seg + 3] = tmpColor.r;
        app.render.impactLineColors[seg + 4] = tmpColor.g;
        app.render.impactLineColors[seg + 5] = tmpColor.b;
      }

      app.render.impactInstanced.count = count;
      app.render.impactInstanced.instanceMatrix.needsUpdate = true;
      if (app.render.impactInstanced.instanceColor) {
        app.render.impactInstanced.instanceColor.needsUpdate = true;
      }
      app.render.impactLineGeo.attributes.position.needsUpdate = true;
      app.render.impactLineGeo.attributes.color.needsUpdate = true;
      app.render.impactLineGeo.setDrawRange(0, count * 2);
      app.render.lastImpactStamp = stamp;
    }

    function syncScaleBarAndCompass() {
      if (!Cam) return;
      var def = currentDef();
      var objR = Cam.computeObjectBoundingRadius(def);
      var mpp = Cam.computeMetersPerPixel(lastCamDistance, app.render.camera.fov, vpHeight);
      var bar = Cam.computeScaleBarSpec(mpp, 88);
      var gridSpec = Cam.computeActiveGridStep(lastCamDistance);
      var diamStr = Cam.formatMetricLength(objR * 2);
      var stamp = bar.label + ':' + bar.widthPx + ':' + gridSpec.label + ':' + diamStr;
      if (stamp !== lastScaleBarStamp) {
        var barLine = $('scaleBarLine');
        var barLbl = $('scaleBarLabel');
        var gridLbl = $('scaleGridLabel');
        var objLbl = $('scaleObjLabel');
        if (barLine) barLine.style.width = bar.widthPx + 'px';
        if (barLbl) barLbl.textContent = bar.label;
        if (gridLbl) gridLbl.textContent = 'GRID ' + gridSpec.label;
        if (objLbl) objLbl.textContent = 'Ø ' + diamStr;
        lastScaleBarStamp = stamp;
      }

      var yawDeg = Math.round(THREE.MathUtils.radToDeg(camCtrl ? camCtrl.yaw : app.cfg.camera.yaw));
      var windAz = Math.round(app.cfg.wind.azim || 0);
      var cStamp = yawDeg + ':' + windAz;
      if (cStamp !== lastCompassStamp) {
        var dial = $('compassDial');
        var windPtr = $('compassWindArrow');
        if (dial) {
          // Rotate compass ring opposite camera yaw so N tracks world +Z relative to screen-up
          dial.style.transform = 'rotate(' + (180 + yawDeg) + 'deg)';
        }
        if (windPtr) {
          windPtr.style.transform = 'rotate(' + (180 + yawDeg + windAz) + 'deg)';
        }
        lastCompassStamp = cStamp;
      }
    }

    function syncCameraInputs() {
      if (camCtrl) {
        app.cfg.camera.mode = camCtrl.mode;
        app.cfg.camera.follow = camCtrl.mode !== 'free';
        app.cfg.camera.distance = camCtrl.targetDistance;
        app.cfg.camera.yaw = Cam.wrapAngle(camCtrl.targetYaw);
        app.cfg.camera.pitch = camCtrl.targetPitch;
      }
      var wrappedYaw = Math.atan2(Math.sin(app.cfg.camera.yaw), Math.cos(app.cfg.camera.yaw));
      app.cfg.camera.yaw = wrappedYaw;
      if ($('sCamDist')) $('sCamDist').value = app.cfg.camera.distance.toFixed(1);
      if ($('sCamYaw')) $('sCamYaw').value = THREE.MathUtils.radToDeg(wrappedYaw).toFixed(0);
      if ($('sCamPitch')) $('sCamPitch').value = THREE.MathUtils.radToDeg(app.cfg.camera.pitch).toFixed(0);
      if ($('sFov')) $('sFov').value = app.cfg.camera.fov.toFixed(0);
      if ($('sCamLag')) $('sCamLag').value = app.cfg.camera.lag.toFixed(2);
      if ($('vCamDist')) $('vCamDist').textContent = (app.cfg.camera.distance < 1 ? app.cfg.camera.distance.toFixed(2) : app.cfg.camera.distance.toFixed(1)) + ' m';
      if ($('vCamYaw')) $('vCamYaw').textContent = THREE.MathUtils.radToDeg(wrappedYaw).toFixed(0) + ' deg';
      if ($('vCamPitch')) $('vCamPitch').textContent = THREE.MathUtils.radToDeg(app.cfg.camera.pitch).toFixed(0) + ' deg';
      if ($('vFov')) $('vFov').textContent = app.cfg.camera.fov.toFixed(0) + ' deg';
      if ($('vCamLag')) $('vCamLag').textContent = app.cfg.camera.lag.toFixed(2);
      if ($('tCamFollow')) uiApi().setToggle($('tCamFollow'), app.cfg.camera.follow);

      // Highlight active viewport Camera Mode Bar pill
      var activeMode = app.cfg.camera.mode || 'orbit';
      var btns = document.querySelectorAll('.ws-cam-btn[data-cam-mode]');
      for (var i = 0; i < btns.length; i += 1) {
        var isOn = btns[i].getAttribute('data-cam-mode') === activeMode;
        btns[i].classList.toggle('is-active', isOn);
        btns[i].setAttribute('aria-pressed', String(isOn));
      }
      app.render.dirty = true;
    }

    function updateFov() {
      if (camCtrl) {
        camCtrl.targetFov = app.cfg.camera.fov;
        camCtrl.fov = app.cfg.camera.fov;
      }
      app.render.camera.fov = app.cfg.camera.fov;
      app.render.camera.updateProjectionMatrix();
      app.render.dirty = true;
    }

    function setCameraMode(mode) {
      if (!camCtrl) return;
      camCtrl.setMode(mode, camContext());
      app.cfg.camera.mode = camCtrl.mode;
      app.cfg.camera.follow = camCtrl.mode !== 'free';
      syncCameraInputs();
    }

    function frameCamera(kind, immediate) {
      if (!camCtrl) return;
      camCtrl.frameObject(camContext(), kind || 'inspect', !!immediate);
      syncCameraInputs();
    }

    function snapCameraView(presetName) {
      if (!camCtrl) return;
      camCtrl.snapView(presetName, camContext());
      syncCameraInputs();
    }

    function orbitCamera(dx, dy) {
      if (!camCtrl) return;
      camCtrl.orbit(dx, dy);
      syncCameraInputs();
    }

    function zoomCamera(deltaY, deltaMode) {
      if (!camCtrl) return;
      camCtrl.zoom(deltaY, deltaMode, currentDef(), app.cfg.world);
      syncCameraInputs();
    }

    function panCamera(dx, dy) {
      if (!camCtrl) return;
      camCtrl.pan(dx, dy, vpHeight, camContext());
      syncCameraInputs();
    }

    function updateCameraKeys(dt) {
      if (!camCtrl || !app.render.keysDown.size) return;
      var boost = app.render.keysDown.has('ShiftLeft') || app.render.keysDown.has('ShiftRight');
      var moved = camCtrl.applyFlyKeys(app.render.keysDown, dt, boost);
      if (app.render.keysDown.has('Equal') || app.render.keysDown.has('NumpadAdd')) {
        camCtrl.zoom(-90 * dt * 6, 0, currentDef(), app.cfg.world);
        moved = true;
      }
      if (app.render.keysDown.has('Minus') || app.render.keysDown.has('NumpadSubtract')) {
        camCtrl.zoom(90 * dt * 6, 0, currentDef(), app.cfg.world);
        moved = true;
      }
      if (moved) syncCameraInputs();
    }

    function syncCameraFromConfig(immediate) {
      if (!camCtrl) return;
      camCtrl.targetYaw = app.cfg.camera.yaw;
      camCtrl.targetPitch = app.cfg.camera.pitch;
      camCtrl.targetDistance = app.cfg.camera.distance;
      camCtrl.targetFov = app.cfg.camera.fov;
      var desiredMode = app.cfg.camera.mode || (app.cfg.camera.follow ? 'orbit' : 'free');
      if (camCtrl.mode !== desiredMode) {
        camCtrl.setMode(desiredMode, camContext());
      }
      if (immediate) {
        camCtrl.snap(camContext());
      } else {
        camCtrl.settling = true;
      }
    }

    function isCameraSettling() {
      return !!(camCtrl && camCtrl.settling);
    }

    function positionCamera(dt) {
      var stepDt = Number.isFinite(dt) ? dt : (app.render.lastDt || 1 / 60);
      if (camCtrl) {
        var res = camCtrl.update(stepDt, camContext());
        lastCamDistance = res.distance;
        app.render.focus.set(res.focus.x, res.focus.y, res.focus.z);
        app.render.camera.position.set(res.camPos.x, res.camPos.y, res.camPos.z);
        if (Math.abs(app.render.camera.fov - res.fov) > 0.01 ||
          Math.abs(app.render.camera.near - res.near) > 0.001 ||
          Math.abs(app.render.camera.far - res.far) > 10) {
          app.render.camera.fov = res.fov;
          app.render.camera.near = res.near;
          app.render.camera.far = res.far;
          app.render.camera.updateProjectionMatrix();
        }
        app.render.camera.lookAt(res.focus.x, res.focus.y, res.focus.z);
        // Commit world matrix immediately so all projected HUD labels use THIS frame's exact view!
        app.render.camera.updateMatrixWorld();
      }
    }

    function updateLighting() {
      var body = displayBody();
      if (!body) return;
      var bPos = bodyRenderPos(body);
      var windBlend = clamp(app.render.bodyWind.length() / 60, 0, 1);
      var speedBlend = clamp(lengthVec3(body.vel) / 26, 0, 1);
      app.render.lights.dir.intensity = 2.65 + windBlend * 0.25;
      app.render.lights.hemi.intensity = 1.12 + windBlend * 0.12;
      app.render.lights.rim.intensity = 0.68 + speedBlend * 0.22;
      app.render.lights.fill.intensity = 2.4 + speedBlend * 0.8;
      app.render.lights.point.intensity = 1.6 + windBlend * 0.6;

      // Adaptive shadow frustum scaled to camera distance (razor-sharp on 4 cm balls, full coverage on long flights)
      var shadowHalf = clamp(lastCamDistance * 0.72, 1.2, 46);
      var sc = app.render.lights.dir.shadow.camera;
      if (Math.abs(sc.right - shadowHalf) > 0.08) {
        sc.left = -shadowHalf;
        sc.right = shadowHalf;
        sc.top = shadowHalf;
        sc.bottom = -shadowHalf;
        sc.far = Math.max(220, bPos.y * 2.5 + 140);
        sc.updateProjectionMatrix();
        app.render.lights.dir.shadow.normalBias = clamp(shadowHalf * 0.00055, 0.0012, 0.025);
      }

      // True light-space texel snapping eliminates shadow swimming
      tmpLightDir.set(26, 38, 20).normalize();
      tmpLightRight.set(0, 1, 0).cross(tmpLightDir).normalize();
      tmpLightUp.copy(tmpLightDir).cross(tmpLightRight).normalize();
      var texelSize = (shadowHalf * 2) / 2048;
      var uProj = Math.round((bPos.x * tmpLightRight.x + bPos.y * tmpLightRight.y + bPos.z * tmpLightRight.z) / texelSize) * texelSize;
      var vProj = Math.round((bPos.x * tmpLightUp.x + bPos.y * tmpLightUp.y + bPos.z * tmpLightUp.z) / texelSize) * texelSize;
      var dProj = bPos.x * tmpLightDir.x + bPos.y * tmpLightDir.y + bPos.z * tmpLightDir.z;
      var tx = tmpLightRight.x * uProj + tmpLightUp.x * vProj + tmpLightDir.x * dProj;
      var ty = tmpLightRight.y * uProj + tmpLightUp.y * vProj + tmpLightDir.y * dProj;
      var tz = tmpLightRight.z * uProj + tmpLightUp.z * vProj + tmpLightDir.z * dProj;
      var lightDist = Math.max(48, bPos.y + 42);
      app.render.lights.dir.target.position.set(tx, ty, tz);
      app.render.lights.dir.position.set(tx + tmpLightDir.x * lightDist, ty + tmpLightDir.y * lightDist, tz + tmpLightDir.z * lightDist);
      app.render.lights.dir.target.updateMatrixWorld();

      app.render.lights.point.position.lerp(tmpA.copy(bPos).addScaledVector(app.render.bodyWind, 0.14).add(tmpB.set(0, 3.5, 0)), 0.18);
      app.render.lights.fill.position.lerp(tmpC.set(app.render.camera.position.x * 0.55 + app.render.focus.x * 0.45, app.render.focus.y + 8, app.render.camera.position.z * 0.55 + app.render.focus.z * 0.45), 0.14);
      app.render.lights.rim.position.set(app.render.camera.position.x * 0.35 + app.render.focus.x * 0.65, app.render.focus.y + 14, app.render.camera.position.z * 0.35 + app.render.focus.z * 0.65);
    }

    function refreshScene(dt) {
      var body = displayBody();
      var def = currentDef();
      if (!body || !Number.isFinite(body.pos.x) || !Number.isFinite(body.pos.y) || !Number.isFinite(body.pos.z)) return;
      var bPos = bodyRenderPos(body);
      var bQuat = bodyRenderQuat(body);
      var objR = Cam ? Cam.computeObjectBoundingRadius(def) : (def.r || 0.11);

      updateGround();
      app.render.objectPivot.position.set(bPos.x, bPos.y, bPos.z);
      app.render.objectPivot.quaternion.set(bQuat.x, bQuat.y, bQuat.z, bQuat.w);
      app.solver.sampleWindAt(app, bPos, app.render.bodyWind);

      if (envApi && envApi.update) {
        envApi.update({
          camPos: app.render.camera.position,
          camDist: lastCamDistance,
          bodyPos: bPos,
          objRadius: objR,
          wind: app.cfg.wind,
          time: app.state.time,
          dt: Number.isFinite(dt) ? dt : (app.render.lastDt || 1 / 60),
          showGuides: app.cfg.analysis.rangeGuides !== false,
          impacts: displayImpacts(),
          surfKey: app.cfg.surfKey
        });
      }

      // Scale-calibrated logarithmic vector lengths (keeps vectors readable without dwarfing 4 cm balls)
      var refLen = clamp(Math.max(objR * 4.2, lastCamDistance * 0.12), 0.16, 4.2);
      var refForce = Math.max(0.08, def.mass * D.GRAV * 0.55);
      var maxVecLen = refLen * 2.1;
      var showForces = !!app.cfg.env.force;

      if (showForces && body.metrics.drag > 1e-5) {
        setArrow('drag', bPos, body.forces.drag, refLen * Math.log1p(body.metrics.drag / refForce), maxVecLen);
      } else {
        app.render.arrowState.drag.visible = app.render.arrows.drag.visible = false;
      }

      if (showForces && body.metrics.lift > 1e-5) {
        setArrow('lift', bPos, body.forces.lift, refLen * Math.log1p(body.metrics.lift / refForce), maxVecLen);
      } else {
        app.render.arrowState.lift.visible = app.render.arrows.lift.visible = false;
      }

      if (showForces && app.cfg.env.grav) {
        var gMag = lengthVec3(body.forces.gravity);
        setArrow('grav', bPos, body.forces.gravity, refLen * Math.log1p(gMag / refForce), maxVecLen);
      } else {
        app.render.arrowState.grav.visible = app.render.arrows.grav.visible = false;
      }

      var spdSq = body.vel.x * body.vel.x + body.vel.y * body.vel.y + body.vel.z * body.vel.z;
      if (showForces && spdSq > 0.0025) {
        setArrow('vel', bPos, body.vel, refLen * Math.log1p(Math.sqrt(spdSq) / 8.0), maxVecLen);
      } else {
        app.render.arrowState.vel.visible = app.render.arrows.vel.visible = false;
      }

      var magSq = body.forces.magnus.x * body.forces.magnus.x + body.forces.magnus.y * body.forces.magnus.y + body.forces.magnus.z * body.forces.magnus.z;
      if (showForces && app.cfg.env.magnus && magSq > 1e-8) {
        setArrow('magnus', bPos, body.forces.magnus, refLen * Math.log1p(Math.sqrt(magSq) / refForce), maxVecLen);
      } else {
        app.render.arrowState.magnus.visible = app.render.arrows.magnus.visible = false;
      }

      var omSq = body.omegaWorld.x * body.omegaWorld.x + body.omegaWorld.y * body.omegaWorld.y + body.omegaWorld.z * body.omegaWorld.z;
      if (app.cfg.env.spinViz && app.cfg.env.rotation && omSq > 0.1225) {
        setArrow('spin', bPos, body.omegaWorld, refLen * Math.log1p((Math.sqrt(omSq) / D.TAU) / 5.0), maxVecLen * 0.9);
      } else {
        app.render.arrowState.spin.visible = app.render.arrows.spin.visible = false;
      }

      syncTrails();
      syncPreviewArc();
      syncRuler();
      syncTargetHalo();
      syncImpactMarkers();
      updateFlowProbeSlice();
      syncScaleBarAndCompass();
    }

    var placedLabels = [];
    var labelScreen = { x: 0, y: 0, visible: false };
    var LABEL_KEYS = ['drag', 'lift', 'grav', 'vel', 'magnus', 'spin'];

    function refreshForceLabels() {
      var labels = app.ui.forceLabels;
      placedLabels.length = 0;
      var minX = 52;
      var maxX = Math.max(minX, vpWidth - 52);
      var minY = 52;
      var maxY = Math.max(minY, vpHeight - (vpWidth <= 640 ? 185 : 112));

      for (var i = 0; i < LABEL_KEYS.length; i += 1) {
        var key = LABEL_KEYS[i];
        var el = labels[key];
        if (!el) continue;
        var state = app.render.arrowState[key];
        if (!app.cfg.analysis.forceLabels || !state.visible || (key !== 'spin' && !app.cfg.env.force)) {
          uiApi().setOverlay(el, 0, 0, false);
          continue;
        }
        projectPoint(state.tip, labelScreen);
        if (!labelScreen.visible) {
          uiApi().setOverlay(el, 0, 0, false);
          continue;
        }

        var x = clamp(labelScreen.x, minX, maxX);
        var y = clamp(labelScreen.y, minY, maxY);

        for (var p = 0; p < placedLabels.length; p += 1) {
          var prev = placedLabels[p];
          if (Math.abs(x - prev.x) < 76 && Math.abs(y - prev.y) < 24) {
            y = prev.y + 25;
            if (y > maxY) y = Math.max(minY, prev.y - 25);
          }
        }
        placedLabels.push({ x: x, y: y });
        uiApi().setOverlay(el, x, y, true);
      }
    }

    function resetEnvironmentRipples() {
      if (envApi && envApi.resetRipples) envApi.resetRipples();
      lastPreviewStamp = '';
    }

    function disposeScene() {
      var render = app.render;
      render.disposed = true;
      if (render.activeModel) {
        M.disposeObjectVisual(render.activeModel);
        render.activeModel = null;
      }
      if (M.disposeCache) M.disposeCache();
      if (T.dispose) T.dispose();
      if (hdrEnvTexture && typeof hdrEnvTexture.dispose === 'function') {
        hdrEnvTexture.dispose();
        hdrEnvTexture = null;
      }
      if (render.scene) {
        render.scene.traverse(function (obj) {
          if (obj.geometry && typeof obj.geometry.dispose === 'function') obj.geometry.dispose();
          if (obj.material) {
            var mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach(function (m) {
              if (m && typeof m.dispose === 'function') m.dispose();
            });
          }
        });
      }
      if (render.pipeline && typeof render.pipeline.dispose === 'function') {
        render.pipeline.dispose();
        render.pipeline = null;
      }
      if (render.renderer && typeof render.renderer.dispose === 'function') {
        render.renderer.dispose();
      }
    }

    setupRenderer();
    initGeometryLayers();

    Object.keys(SIM_COLOR_HEX).forEach(function (key) {
      var el = app.ui && app.ui.forceLabels && app.ui.forceLabels[key];
      if (el) {
        el.style.color = SIM_COLOR_HEX[key];
        el.style.borderColor = SIM_COLOR_HEX[key];
      }
    });

    app.setObjectVisual = setObjectVisual;
    app.refreshSurface = refreshSurface;
    app.updateChamber = updateChamber;
    app.resizeRenderer = resizeRenderer;
    app.setParticleSize = setParticleSize;
    app.initParticles = initParticles;
    app.updateParticles = updateParticles;
    app.updateFlowProbeSlice = updateFlowProbeSlice;
    app.syncCameraInputs = syncCameraInputs;
    app.syncCameraFromConfig = syncCameraFromConfig;
    app.setCameraMode = setCameraMode;
    app.frameCamera = frameCamera;
    app.snapCameraView = snapCameraView;
    app.orbitCamera = orbitCamera;
    app.zoomCamera = zoomCamera;
    app.updateFov = updateFov;
    app.panCamera = panCamera;
    app.updateCameraKeys = updateCameraKeys;
    app.isCameraSettling = isCameraSettling;
    app.positionCamera = positionCamera;
    app.updateLighting = updateLighting;
    app.refreshScene = refreshScene;
    app.refreshForceLabels = refreshForceLabels;
    app.resetEnvironmentRipples = resetEnvironmentRipples;
    app.disposeScene = disposeScene;
  }

  root.WindSimScene = {
    install: install,
    FLOW_PROBE_SAMPLES: FLOW_PROBE_SAMPLES
  };
}(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self)));
