(function (root) {
  'use strict';

  var D = root.WindSimData;
  var T = root.WindSimTextures;
  var M = root.WindSimModels;
  var U = root.WindSimUtils;
  var V3 = THREE.Vector3;

  function uiApi() {
    return root.WindSimUI;
  }

  var FLOW_PROBE_GRID = 7;
  var FLOW_PROBE_SAMPLES = FLOW_PROBE_GRID * FLOW_PROBE_GRID;
  var MAX_IMPACTS = 40;
  var VIEWPORT_BG_HEX = 0x141920;

  var SIM_COLORS = {
    drag: 0x5ad1ff,
    lift: 0x34d399,
    grav: 0xff8a4c,
    vel: 0xa8ff78,
    magnus: 0xc78bff,
    spin: 0xffd166,
    compare: 0xc8d3de,
    particles: 0x9fb8ca,
    ruler: 0x74d3ff,
    height: 0x8af5d1,
    impactFloor: 0xf59e0b,
    impactWall: 0x00d4ff,
    impactCeiling: 0xa78bfa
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

  var FLOW_PROBE_LOW_RGB = T.rgbFromHex(0x4f6f88);
  var FLOW_PROBE_HIGH_RGB = T.rgbFromHex(0xffd166);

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
    var tmpMat4 = new THREE.Matrix4();
    var tmpQuat = new THREE.Quaternion();
    var tmpScale = new THREE.Vector3(1, 1, 1);
    var tmpColor = new THREE.Color();
    var cachedTrailColor = new THREE.Color();
    var cachedTrailColorHex = -1;
    var lastTrailStamp = '';
    var lastCompareStamp = '';
    var hdrEnvTexture = null;
    var currentSurfaceTile = T.SURFACE_WORLD_TILE;
    var waterDriftX = 0;
    var waterDriftZ = 0;

    var vpWidth = Math.max(1, app.render.mainEl.clientWidth || 800);
    var vpHeight = Math.max(1, app.render.mainEl.clientHeight || 600);

    function markDirty() {
      app.render.dirty = true;
    }

    function setObjectVisual() {
      if (app.render.activeModel) {
        app.render.objectPivot.remove(app.render.activeModel);
        M.disposeObjectVisual(app.render.activeModel);
      }
      app.render.activeModel = M.buildObjectVisual(currentDef(), markDirty);
      app.render.objectPivot.add(app.render.activeModel);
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
      updateGround();
      app.render.dirty = true;
    }

    function updateGround() {
      var body = displayBody();
      if (!body) return;
      var gx = Math.round(body.pos.x / D.FLOOR_STEP) * D.FLOOR_STEP;
      var gz = Math.round(body.pos.z / D.FLOOR_STEP) * D.FLOOR_STEP;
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
      if (app.render.groundOverlayMat.map) {
        app.render.groundOverlayMat.map.offset.set(gx / T.GRID_WORLD_TILE, -gz / T.GRID_WORLD_TILE);
      }
    }

    function updateChamber() {
      if (!app.render.chamberLines) {
        var boxGeo = new THREE.BoxGeometry(1, 1, 1);
        var edgesGeo = new THREE.EdgesGeometry(boxGeo);
        boxGeo.dispose();
        app.render.chamberLines = new THREE.LineSegments(
          edgesGeo,
          new THREE.LineBasicMaterial({ color: 0x456073, transparent: true, opacity: 0.45 })
        );
        app.render.chamberGroup.add(app.render.chamberLines);
      }
      var w = app.cfg.world.halfWidth * 2;
      var h = app.cfg.world.ceiling;
      var d = app.cfg.world.halfDepth * 2;
      app.render.chamberLines.scale.set(w, h, d);
      app.render.chamberLines.position.y = h * 0.5;
      var scalePill = $('scale-pill');
      if (scalePill) {
        scalePill.textContent = 'GRID: 5 m | CHAMBER ' +
          w.toFixed(0) + ' x ' + d.toFixed(0) + ' x ' + h.toFixed(0) + ' m';
      }
      app.render.dirty = true;
    }

    function loadEnvironment() {
      var render = app.render;
      if (!THREE.RGBELoader || !THREE.PMREMGenerator || !render.renderer) return;
      var hdrUrl = U && typeof U.assetUrl === 'function'
        ? U.assetUrl('studio_small_09_1k.hdr')
        : '../assets/studio_small_09_1k.hdr';
      var pmrem = new THREE.PMREMGenerator(render.renderer);
      pmrem.compileEquirectangularShader();
      new THREE.RGBELoader().load(
        hdrUrl,
        function (rawHdr) {
          if (render.disposed) {
            rawHdr.dispose();
            pmrem.dispose();
            return;
          }
          var envRT = pmrem.fromEquirectangular(rawHdr);
          rawHdr.dispose();
          pmrem.dispose();
          if (hdrEnvTexture && typeof hdrEnvTexture.dispose === 'function') {
            hdrEnvTexture.dispose();
          }
          hdrEnvTexture = envRT;
          render.scene.environment = envRT.texture;
          render.scene.background = new THREE.Color(VIEWPORT_BG_HEX);
          render.dirty = true;
        },
        undefined,
        function () {
          pmrem.dispose();
        }
      );
    }

    function resizeRenderer() {
      vpWidth = Math.max(1, app.render.mainEl.clientWidth || 1);
      vpHeight = Math.max(1, app.render.mainEl.clientHeight || 1);
      app.render.renderer.setSize(vpWidth, vpHeight);
      app.render.camera.aspect = vpWidth / vpHeight;
      app.render.camera.updateProjectionMatrix();
      app.render.dirty = true;
    }

    function setupRenderer() {
      var render = app.render;
      render.scene = new THREE.Scene();
      render.scene.background = new THREE.Color(VIEWPORT_BG_HEX);
      render.scene.fog = new THREE.Fog(VIEWPORT_BG_HEX, 180, 820);

      vpWidth = Math.max(1, render.mainEl.clientWidth || 800);
      vpHeight = Math.max(1, render.mainEl.clientHeight || 600);
      render.camera = new THREE.PerspectiveCamera(app.cfg.camera.fov, vpWidth / vpHeight, 0.05, 3000);
      render.renderer = new THREE.WebGLRenderer({ antialias: true });
      render.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      render.renderer.setSize(vpWidth, vpHeight);
      render.renderer.outputEncoding = THREE.sRGBEncoding;
      render.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      render.renderer.toneMappingExposure = 0.90;
      render.renderer.shadowMap.enabled = true;
      render.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      render.mainEl.insertBefore(render.renderer.domElement, render.mainEl.firstChild);

      // Initialize textures BEFORE creating groundMat so anisotropy uses actual renderer caps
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
        render.groundOverlayMat.map = T.getGridOverlayTexture();
        render.groundOverlayMat.needsUpdate = true;
        if (render.particleMat) {
          render.particleMat.map = T.getParticleSpriteTexture();
          render.particleMat.needsUpdate = true;
        }
        setObjectVisual();
        loadEnvironment();
        render.dirty = true;
      });

      var ambient = new THREE.AmbientLight(0x3a4858, 0.36);
      var dir = new THREE.DirectionalLight(0xfff6e9, 1.28);
      dir.position.set(26, 38, 20);
      dir.castShadow = true;
      dir.shadow.mapSize.width = 2048;
      dir.shadow.mapSize.height = 2048;
      dir.shadow.camera.left = -28;
      dir.shadow.camera.right = 28;
      dir.shadow.camera.top = 28;
      dir.shadow.camera.bottom = -28;
      dir.shadow.camera.near = 1;
      dir.shadow.camera.far = 180;
      dir.shadow.bias = -0.0004;
      dir.shadow.normalBias = 0.02;
      var hemi = new THREE.HemisphereLight(0xdce8f5, 0x383d44, 0.56);
      var rim = new THREE.DirectionalLight(0xb8d4f0, 0.42);
      var fill = new THREE.PointLight(0x9ec5e6, 0.18, 140);
      var point = new THREE.PointLight(0xffe8cc, 0.22, 56);
      render.scene.add(ambient, dir, dir.target, hemi, rim, fill, point, new THREE.AxesHelper(4));
      render.lights = { ambient: ambient, dir: dir, hemi: hemi, rim: rim, fill: fill, point: point };

      loadEnvironment();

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
        envMapIntensity: initProps.envMapIntensity != null ? initProps.envMapIntensity : 0.8
      });
      render.groundOverlayMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        map: T.getGridOverlayTexture(),
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      });
      var ground = new THREE.Mesh(new THREE.PlaneGeometry(D.FLOOR_SIZE, D.FLOOR_SIZE), render.groundMat);
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      var overlay = new THREE.Mesh(new THREE.PlaneGeometry(D.FLOOR_SIZE, D.FLOOR_SIZE), render.groundOverlayMat);
      overlay.rotation.x = -Math.PI / 2;
      overlay.position.y = 0.002;
      render.groundGroup.add(ground, overlay);
      render.scene.add(render.groundGroup);

      render.chamberGroup = new THREE.Group();
      render.scene.add(render.chamberGroup);
    }

    function particleSpan() {
      return {
        x: Math.max(app.cfg.world.halfWidth * 1.2, app.cfg.camera.distance * 6.5, 110),
        y: Math.min(app.cfg.world.ceiling * 0.72, Math.max(26, app.cfg.camera.distance * 2.6)),
        z: Math.max(app.cfg.world.halfDepth * 1.2, app.cfg.camera.distance * 6.5, 110)
      };
    }

    function particleAnchor() {
      app.render.camera.getWorldDirection(app.render.viewDir);
      app.render.anchor
        .lerpVectors(app.render.camera.position, app.render.focus, app.cfg.camera.follow ? 0.38 : 0.18)
        .addScaledVector(app.render.viewDir, Math.max(18, app.cfg.camera.distance * 0.9));
      app.render.anchor.y = clamp(app.render.anchor.y, 4, Math.max(8, app.cfg.world.ceiling * 0.68));
      return app.render.anchor;
    }

    function particleOscillation(phase, freq, time, offset) {
      return (
        Math.sin(time * freq + phase + offset) * 0.64 +
        Math.sin(time * (freq * 1.73) + phase * 0.61 + offset * 1.4) * 0.36
      );
    }

    function spawnParticle(index, generation) {
      var anchor = particleAnchor();
      var span = particleSpan();
      var gen = Number.isFinite(generation) ? generation : 0;
      var rng = T.makeRng(T.seedFromText('particle:' + app.cfg.seed + ':' + index + ':' + gen));
      return {
        x: anchor.x + (rng() - 0.5) * span.x,
        y: clamp(anchor.y - span.y * 0.35 + rng() * span.y, 0.3, app.cfg.world.ceiling * 0.82),
        z: anchor.z + (rng() - 0.5) * span.z,
        life: rng(),
        maxLife: 2.2 + rng() * 2.8,
        generation: gen,
        phaseX: rng() * D.TAU,
        phaseY: rng() * D.TAU,
        phaseZ: rng() * D.TAU,
        freqX: 0.45 + rng() * 1.15,
        freqY: 0.55 + rng() * 0.95,
        freqZ: 0.50 + rng() * 1.05
      };
    }

    function initGeometryLayers() {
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

      app.render.comparePos = new Float32Array(D.TRAIL_MAX * 3);
      app.render.compareGeo = new THREE.BufferGeometry();
      app.render.compareGeo.setAttribute('position', new THREE.BufferAttribute(app.render.comparePos, 3));
      app.render.compareLine = new THREE.Line(
        app.render.compareGeo,
        new THREE.LineBasicMaterial({ color: SIM_COLORS.compare, transparent: true, opacity: 0.32 })
      );
      app.render.compareLine.frustumCulled = false;
      app.render.scene.add(app.render.compareLine);

      app.render.particlePositions = new Float32Array(D.PART_MAX * 3);
      app.render.particleGeo = new THREE.BufferGeometry();
      app.render.particleGeo.setAttribute('position', new THREE.BufferAttribute(app.render.particlePositions, 3));
      app.render.particleMat = new THREE.PointsMaterial({
        color: SIM_COLORS.particles,
        map: T.getParticleSpriteTexture(),
        size: app.cfg.visuals.particleSize * 2.1,
        transparent: true,
        opacity: 0.56,
        alphaTest: 0.02,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      app.render.particlePoints = new THREE.Points(app.render.particleGeo, app.render.particleMat);
      app.render.particlePoints.frustumCulled = false;
      app.render.scene.add(app.render.particlePoints);

      app.render.arrows.drag = new THREE.ArrowHelper(new V3(1, 0, 0), new V3(), 1, SIM_COLORS.drag, 0.5, 0.3);
      app.render.arrows.lift = new THREE.ArrowHelper(new V3(0, 1, 0), new V3(), 1, SIM_COLORS.lift, 0.5, 0.3);
      app.render.arrows.grav = new THREE.ArrowHelper(new V3(1, 0, 0), new V3(), 1, SIM_COLORS.grav, 0.5, 0.3);
      app.render.arrows.vel = new THREE.ArrowHelper(new V3(1, 0, 0), new V3(), 1, SIM_COLORS.vel, 0.5, 0.3);
      app.render.arrows.magnus = new THREE.ArrowHelper(new V3(1, 0, 0), new V3(), 1, SIM_COLORS.magnus, 0.5, 0.3);
      app.render.arrows.spin = new THREE.ArrowHelper(new V3(1, 0, 0), new V3(), 1, SIM_COLORS.spin, 0.5, 0.3);
      Object.keys(app.render.arrows).forEach(function (key) {
        app.render.arrows[key].visible = false;
        app.render.scene.add(app.render.arrows[key]);
      });

      app.render.rulerGeo = new THREE.BufferGeometry();
      app.render.rulerGeo.setAttribute('position', new THREE.BufferAttribute(app.render.rulerPositions, 3));
      app.render.rulerLine = new THREE.Line(app.render.rulerGeo, new THREE.LineBasicMaterial({ color: SIM_COLORS.ruler, transparent: true, opacity: 0.65 }));
      app.render.rulerLine.frustumCulled = false;
      app.render.scene.add(app.render.rulerLine);

      app.render.heightGeo = new THREE.BufferGeometry();
      app.render.heightGeo.setAttribute('position', new THREE.BufferAttribute(app.render.heightPositions, 3));
      app.render.heightLine = new THREE.Line(app.render.heightGeo, new THREE.LineBasicMaterial({ color: SIM_COLORS.height, transparent: true, opacity: 0.52 }));
      app.render.heightLine.frustumCulled = false;
      app.render.scene.add(app.render.heightLine);

      // Preallocated InstancedMesh + LineSegments for impact markers (zero per-frame rebuilds)
      app.render.impactGroup = new THREE.Group();
      app.render.impactMarkerGeo = new THREE.OctahedronGeometry(0.22, 0);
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
      app.render.flowProbeLine = new THREE.LineSegments(app.render.flowProbeGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.78 }));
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
      app.render.particleMat.size = app.cfg.visuals.particleSize * 2.1;
      app.render.dirty = true;
    }

    function initParticles() {
      var count = Math.min(app.cfg.visuals.particleCount, D.PART_MAX);
      app.render.particles = [];
      for (var i = 0; i < count; i += 1) {
        var p = spawnParticle(i, 0);
        app.render.particles.push(p);
        app.render.particlePositions[i * 3] = p.x;
        app.render.particlePositions[i * 3 + 1] = p.y;
        app.render.particlePositions[i * 3 + 2] = p.z;
      }
      app.render.particleGeo.setDrawRange(0, count);
      app.render.particleGeo.attributes.position.needsUpdate = true;
      app.render.dirty = true;
    }

    function flowProbeAnchor() {
      var body = displayBody();
      return {
        x: body ? body.pos.x : 0,
        z: body ? body.pos.z : 0
      };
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
      app.render.particlePoints.visible = !!app.cfg.env.part;
      if (!app.cfg.env.part || dt <= 0) return;

      var count = Math.min(app.cfg.visuals.particleCount, D.PART_MAX);
      var anchor = particleAnchor();
      var span = particleSpan();
      var jitter = Math.max(0.4, app.cfg.wind.speed * 0.2) * (app.cfg.wind.turb / 100);
      var time = app.state.time;

      for (var i = 0; i < count; i += 1) {
        var particle = app.render.particles[i];
        if (!particle) particle = app.render.particles[i] = spawnParticle(i, 0);
        tmpA.set(particle.x, particle.y, particle.z);
        app.solver.sampleWindAt(app, tmpA, tmpB);
        particle.x += (tmpB.x + particleOscillation(particle.phaseX, particle.freqX, time, 0.11) * jitter) * dt;
        particle.y += (tmpB.y + particleOscillation(particle.phaseY, particle.freqY, time, 1.47) * jitter * 0.18) * dt;
        particle.z += (tmpB.z + particleOscillation(particle.phaseZ, particle.freqZ, time, 2.63) * jitter) * dt;
        particle.life += dt / particle.maxLife;
        if (particle.life >= 1 || Math.abs(particle.x - anchor.x) > span.x * 0.65 || Math.abs(particle.z - anchor.z) > span.z * 0.65 || particle.y < 0.05 || particle.y > app.cfg.world.ceiling * 0.86 || Math.abs(particle.y - anchor.y) > span.y * 0.72) {
          particle = app.render.particles[i] = spawnParticle(i, particle.generation + 1);
        }
        app.render.particlePositions[i * 3] = particle.x;
        app.render.particlePositions[i * 3 + 1] = particle.y;
        app.render.particlePositions[i * 3 + 2] = particle.z;
      }
      app.render.particleGeo.setDrawRange(0, count);
      app.render.particleGeo.attributes.position.needsUpdate = true;
    }

    function setArrow(key, origin, direction, length) {
      var arrow = app.render.arrows[key];
      var state = app.render.arrowState[key];
      var len = Math.min(length, 18);
      if (!Number.isFinite(len) || len < 0.12 || direction.lengthSq() < 1e-8) {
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
      arrow.visible = true;
      arrow.position.copy(origin);
      arrow.setDirection(tmpA);
      arrow.setLength(len, Math.min(0.7, len * 0.18), Math.min(0.4, len * 0.10));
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
        app.render.trailGeo.setDrawRange(0, 0);
      } else if (playback.active && typeof app.getPlaybackFrameAt === 'function') {
        var countPb = Math.min(playback.frameIndex + 1, D.TRAIL_MAX);
        var pbStamp = 'pb:' + playback.frameIndex + ':' + countPb;
        if (countPb < 2) {
          app.render.trailLine.visible = false;
          app.render.trailGeo.setDrawRange(0, 0);
        } else if (pbStamp !== lastTrailStamp) {
          var startIdx = playback.frameIndex + 1 - countPb;
          for (var pi = 0; pi < countPb; pi += 1) {
            var frame = app.getPlaybackFrameAt(startIdx + pi);
            if (!frame) continue;
            var pt = frame.body.pos;
            var tp = pi / Math.max(1, countPb - 1);
            app.render.trailPos[pi * 3] = pt.x;
            app.render.trailPos[pi * 3 + 1] = pt.y;
            app.render.trailPos[pi * 3 + 2] = pt.z;
            app.render.trailCol[pi * 3] = cachedTrailColor.r * tp;
            app.render.trailCol[pi * 3 + 1] = cachedTrailColor.g * tp;
            app.render.trailCol[pi * 3 + 2] = cachedTrailColor.b * tp;
          }
          app.render.trailGeo.attributes.position.needsUpdate = true;
          app.render.trailGeo.attributes.color.needsUpdate = true;
          app.render.trailGeo.setDrawRange(0, countPb);
          app.render.trailLine.visible = true;
          lastTrailStamp = pbStamp;
        } else {
          app.render.trailLine.visible = true;
        }
      } else {
        var current = app.state.currentTrail;
        var currentCount = Math.min(current.length, D.TRAIL_MAX);
        if (currentCount < 2) {
          app.render.trailLine.visible = false;
          app.render.trailGeo.setDrawRange(0, 0);
        } else {
          var lastPt = current[current.length - 1];
          var curStamp = current.length + ':' + lastPt.x.toFixed(3) + ':' + lastPt.y.toFixed(3) + ':' + lastPt.z.toFixed(3) + ':' + def.col;
          if (curStamp !== lastTrailStamp) {
            var start = current.length - currentCount;
            for (var i = 0; i < currentCount; i += 1) {
              var point = current[start + i];
              var t = i / Math.max(1, currentCount - 1);
              app.render.trailPos[i * 3] = point.x;
              app.render.trailPos[i * 3 + 1] = point.y;
              app.render.trailPos[i * 3 + 2] = point.z;
              app.render.trailCol[i * 3] = cachedTrailColor.r * t;
              app.render.trailCol[i * 3 + 1] = cachedTrailColor.g * t;
              app.render.trailCol[i * 3 + 2] = cachedTrailColor.b * t;
            }
            app.render.trailGeo.attributes.position.needsUpdate = true;
            app.render.trailGeo.attributes.color.needsUpdate = true;
            app.render.trailGeo.setDrawRange(0, currentCount);
            lastTrailStamp = curStamp;
          }
          app.render.trailLine.visible = true;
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

    function syncRuler() {
      var body = displayBody();
      var visible = !!app.cfg.analysis.ruler;
      app.render.rulerLine.visible = visible;
      app.render.heightLine.visible = visible;
      if (!visible || !body) {
        uiApi().setOverlay(app.ui.rulerLabel, 0, 0, false);
        return;
      }
      app.render.rulerPositions[0] = body.launchPos.x;
      app.render.rulerPositions[1] = body.launchPos.y;
      app.render.rulerPositions[2] = body.launchPos.z;
      app.render.rulerPositions[3] = body.pos.x;
      app.render.rulerPositions[4] = body.pos.y;
      app.render.rulerPositions[5] = body.pos.z;
      app.render.rulerGeo.attributes.position.needsUpdate = true;
      app.render.heightPositions[0] = body.pos.x;
      app.render.heightPositions[1] = 0;
      app.render.heightPositions[2] = body.pos.z;
      app.render.heightPositions[3] = body.pos.x;
      app.render.heightPositions[4] = body.pos.y;
      app.render.heightPositions[5] = body.pos.z;
      app.render.heightGeo.attributes.position.needsUpdate = true;
      tmpA.addVectors(body.launchPos, body.pos).multiplyScalar(0.5);
      var screen = { x: 0, y: 0, visible: false };
      projectPoint(tmpA, screen);
      var halfRuler = Math.min(92, vpWidth * 0.42);
      var bottomMargin = vpWidth <= 640 ? 175 : 88;
      var graphVisible = !!(app.ui && app.ui.graphPanel && !app.ui.graphPanel.classList.contains('overlay-hidden'));
      var maxRight = (graphVisible && vpWidth > 980 && screen.y < 290) ? Math.max(halfRuler, vpWidth - 368 - halfRuler) : Math.max(halfRuler, vpWidth - halfRuler);
      var cx = clamp(screen.x, halfRuler, maxRight);
      var cy = clamp(screen.y, 62, Math.max(62, vpHeight - bottomMargin));
      app.ui.rulerLabel.textContent = 'Range ' + Math.hypot(body.pos.x - body.launchPos.x, body.pos.y - body.launchPos.y, body.pos.z - body.launchPos.z).toFixed(1) + ' m | Y ' + Math.max(0, body.pos.y).toFixed(1) + ' m';
      uiApi().setOverlay(app.ui.rulerLabel, cx, cy, screen.visible);
    }

    function syncImpactMarkers() {
      var impacts = app.cfg.analysis.impacts ? displayImpacts() : [];
      var count = Math.min(impacts.length, MAX_IMPACTS);
      var stamp = count ? count + ':' + impacts[impacts.length - 1].time.toFixed(3) : '0';
      app.render.impactGroup.visible = !!app.cfg.analysis.impacts && count > 0;
      if (stamp === app.render.lastImpactStamp) return;

      var start = impacts.length - count;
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
        app.render.impactLinePositions[seg + 3] = impact.pos.x + impact.normal.x * 1.4;
        app.render.impactLinePositions[seg + 4] = impact.pos.y + impact.normal.y * 1.4;
        app.render.impactLinePositions[seg + 5] = impact.pos.z + impact.normal.z * 1.4;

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

    function syncCameraInputs() {
      var wrappedYaw = Math.atan2(Math.sin(app.cfg.camera.yaw), Math.cos(app.cfg.camera.yaw));
      app.cfg.camera.yaw = wrappedYaw;
      $('sCamDist').value = app.cfg.camera.distance.toFixed(1);
      $('sCamYaw').value = THREE.MathUtils.radToDeg(wrappedYaw).toFixed(0);
      $('sCamPitch').value = THREE.MathUtils.radToDeg(app.cfg.camera.pitch).toFixed(0);
      $('sFov').value = app.cfg.camera.fov.toFixed(0);
      $('sCamLag').value = app.cfg.camera.lag.toFixed(2);
      $('vCamDist').textContent = app.cfg.camera.distance.toFixed(1) + ' m';
      $('vCamYaw').textContent = THREE.MathUtils.radToDeg(wrappedYaw).toFixed(0) + ' deg';
      $('vCamPitch').textContent = THREE.MathUtils.radToDeg(app.cfg.camera.pitch).toFixed(0) + ' deg';
      $('vFov').textContent = app.cfg.camera.fov.toFixed(0) + ' deg';
      $('vCamLag').textContent = app.cfg.camera.lag.toFixed(2);
      uiApi().setToggle($('tCamFollow'), app.cfg.camera.follow);
      app.render.dirty = true;
    }

    function updateFov() {
      app.render.camera.fov = app.cfg.camera.fov;
      app.render.camera.updateProjectionMatrix();
      app.render.dirty = true;
    }

    function panCamera(dx, dy) {
      var scale = app.cfg.camera.distance * 0.015;
      app.render.forward.set(-Math.cos(app.cfg.camera.yaw), 0, -Math.sin(app.cfg.camera.yaw)).normalize();
      app.render.right.set(-app.render.forward.z, 0, app.render.forward.x).normalize();
      app.render.pan.addScaledVector(app.render.right, -dx * scale);
      app.render.pan.y = Math.max(-1.0, app.render.pan.y + dy * scale * 0.45);
      app.render.dirty = true;
    }

    function updateCameraKeys(dt) {
      if (!app.render.keysDown.size) return;
      var move = Math.max(6, app.cfg.camera.distance * 0.55) * dt;
      app.render.forward.set(-Math.cos(app.cfg.camera.yaw), 0, -Math.sin(app.cfg.camera.yaw)).normalize();
      app.render.right.set(-app.render.forward.z, 0, app.render.forward.x).normalize();
      if (app.render.keysDown.has('KeyW')) app.render.pan.addScaledVector(app.render.forward, move);
      if (app.render.keysDown.has('KeyS')) app.render.pan.addScaledVector(app.render.forward, -move);
      if (app.render.keysDown.has('KeyA')) app.render.pan.addScaledVector(app.render.right, -move);
      if (app.render.keysDown.has('KeyD')) app.render.pan.addScaledVector(app.render.right, move);
      if (app.render.keysDown.has('KeyQ')) app.render.pan.y += move;
      if (app.render.keysDown.has('KeyE')) app.render.pan.y = Math.max(-1.0, app.render.pan.y - move);
      app.render.dirty = true;
    }

    function positionCamera() {
      var body = displayBody();
      if (!body) return;
      app.render.target.set(
        (app.cfg.camera.follow ? body.pos.x : 0) + app.render.pan.x,
        Math.max(1.2, (app.cfg.camera.follow ? body.pos.y * 0.55 : 0) + app.render.pan.y),
        (app.cfg.camera.follow ? body.pos.z : 0) + app.render.pan.z
      );
      var lerp = Math.min(1, app.cfg.camera.follow ? (app.cfg.camera.lag * 60 * app.render.lastDt) : 0.22);
      app.render.focus.lerp(app.render.target, lerp);
      var sinPitch = Math.sin(app.cfg.camera.pitch);
      var camY = Math.max(0.25, app.render.focus.y + app.cfg.camera.distance * Math.cos(app.cfg.camera.pitch));
      app.render.camera.position.set(
        app.render.focus.x + app.cfg.camera.distance * sinPitch * Math.cos(app.cfg.camera.yaw),
        camY,
        app.render.focus.z + app.cfg.camera.distance * sinPitch * Math.sin(app.cfg.camera.yaw)
      );
      app.render.camera.lookAt(app.render.focus);
    }

    function updateLighting() {
      var body = displayBody();
      if (!body) return;
      var windBlend = clamp(app.render.bodyWind.length() / 60, 0, 1);
      var speedBlend = clamp(lengthVec3(body.vel) / 26, 0, 1);
      app.render.lights.dir.intensity = 1.22 + windBlend * 0.18;
      app.render.lights.hemi.intensity = 0.54 + windBlend * 0.08;
      app.render.lights.rim.intensity = 0.38 + speedBlend * 0.18;
      app.render.lights.fill.intensity = 0.16 + speedBlend * 0.08;
      app.render.lights.point.intensity = 0.20 + windBlend * 0.10 + speedBlend * 0.06;

      // Move directional shadow frustum with body (texel-snapped to eliminate shadow shimmer)
      var texelSnap = 56 / 2048;
      var sx = Math.round(body.pos.x / texelSnap) * texelSnap;
      var sz = Math.round(body.pos.z / texelSnap) * texelSnap;
      var sy = Math.round(body.pos.y / texelSnap) * texelSnap;
      app.render.lights.dir.target.position.set(sx, sy, sz);
      app.render.lights.dir.position.set(sx + 26, sy + 38, sz + 20);

      app.render.lights.point.position.lerp(tmpA.copy(body.pos).addScaledVector(app.render.bodyWind, 0.18).add(tmpB.set(0, 4.5, 0)), 0.18);
      app.render.lights.fill.position.lerp(tmpC.set(app.render.camera.position.x * 0.55 + app.render.focus.x * 0.45, app.render.focus.y + 10, app.render.camera.position.z * 0.55 + app.render.focus.z * 0.45), 0.14);
      app.render.lights.rim.position.set(app.render.camera.position.x * 0.35 + app.render.focus.x * 0.65, app.render.focus.y + 18, app.render.camera.position.z * 0.35 + app.render.focus.z * 0.65);
    }

    function refreshScene() {
      var body = displayBody();
      var def = currentDef();
      if (!body || !Number.isFinite(body.pos.x) || !Number.isFinite(body.pos.y) || !Number.isFinite(body.pos.z)) return;
      updateGround();
      app.render.objectPivot.position.set(body.pos.x, body.pos.y, body.pos.z);
      app.render.objectPivot.quaternion.set(body.q.x, body.q.y, body.q.z, body.q.w);
      app.solver.sampleWindAt(app, body.pos, app.render.bodyWind);

      // Unified Newton-to-meter scaling across Drag, Lift, Gravity, and Magnus
      var forceScale = 1.15 / Math.max(0.05, def.mass);
      var showForces = !!app.cfg.env.force;

      if (showForces && body.metrics.drag > 1e-5) {
        setArrow('drag', body.pos, body.forces.drag, body.metrics.drag * forceScale);
      } else {
        app.render.arrowState.drag.visible = app.render.arrows.drag.visible = false;
      }

      if (showForces && body.metrics.lift > 1e-5) {
        setArrow('lift', body.pos, body.forces.lift, body.metrics.lift * forceScale);
      } else {
        app.render.arrowState.lift.visible = app.render.arrows.lift.visible = false;
      }

      if (showForces && app.cfg.env.grav) {
        setArrow('grav', body.pos, body.forces.gravity, lengthVec3(body.forces.gravity) * forceScale);
      } else {
        app.render.arrowState.grav.visible = app.render.arrows.grav.visible = false;
      }

      if (showForces && (body.vel.x * body.vel.x + body.vel.y * body.vel.y + body.vel.z * body.vel.z) > 0.0025) {
        setArrow('vel', body.pos, body.vel, Math.min(lengthVec3(body.vel) * 0.45, 8));
      } else {
        app.render.arrowState.vel.visible = app.render.arrows.vel.visible = false;
      }

      if (showForces && app.cfg.env.magnus && (body.forces.magnus.x * body.forces.magnus.x + body.forces.magnus.y * body.forces.magnus.y + body.forces.magnus.z * body.forces.magnus.z) > 1e-8) {
        setArrow('magnus', body.pos, body.forces.magnus, lengthVec3(body.forces.magnus) * forceScale);
      } else {
        app.render.arrowState.magnus.visible = app.render.arrows.magnus.visible = false;
      }

      if (app.cfg.env.spinViz && app.cfg.env.rotation && (body.omegaWorld.x * body.omegaWorld.x + body.omegaWorld.y * body.omegaWorld.y + body.omegaWorld.z * body.omegaWorld.z) > 0.1225) {
        setArrow('spin', body.pos, body.omegaWorld, Math.min(lengthVec3(body.omegaWorld) / D.TAU * 1.35, 7));
      } else {
        app.render.arrowState.spin.visible = app.render.arrows.spin.visible = false;
      }

      syncTrails();
      syncRuler();
      syncImpactMarkers();
      updateFlowProbeSlice();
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
      var maxY = Math.max(minY, vpHeight - (vpWidth <= 640 ? 175 : 88));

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

        // Simple vertical de-overlap pass against already placed labels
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
      if (render.renderer && typeof render.renderer.dispose === 'function') {
        render.renderer.dispose();
      }
    }

    setupRenderer();
    initGeometryLayers();

    // Set static label colors once at init (avoiding per-frame style mutation)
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
    app.updateFov = updateFov;
    app.panCamera = panCamera;
    app.updateCameraKeys = updateCameraKeys;
    app.positionCamera = positionCamera;
    app.updateLighting = updateLighting;
    app.refreshScene = refreshScene;
    app.refreshForceLabels = refreshForceLabels;
    app.disposeScene = disposeScene;
  }

  root.WindSimScene = {
    install: install,
    FLOW_PROBE_SAMPLES: FLOW_PROBE_SAMPLES
  };
}(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self)));
