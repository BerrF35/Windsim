(function (root) {
  'use strict';

  var D = root.WindSimData;

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function makeSignTexture(text, subText, opts) {
    var o = opts || {};
    var w = o.width || 256;
    var h = o.height || 128;
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d');

    ctx.fillStyle = o.bg || '#FAF8F5';
    ctx.fillRect(0, 0, w, h);

    // Subtle crisp architectural border + top terracotta accent bar
    ctx.fillStyle = o.accent || '#C4452B';
    ctx.fillRect(0, 0, w, Math.round(h * 0.14));
    ctx.strokeStyle = '#181412';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);

    ctx.fillStyle = o.fg || '#181412';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 ' + (o.fontSize || 58) + 'px "JetBrains Mono", monospace';
    ctx.fillText(text, w * 0.5, subText ? h * 0.48 : h * 0.57);

    if (subText) {
      ctx.fillStyle = '#5C534E';
      ctx.font = '600 ' + (o.subFontSize || 24) + 'px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(subText, w * 0.5, h * 0.80);
    }

    var tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = 4;
    return tex;
  }

  function makePadDecalTexture() {
    var sz = 512;
    var c = document.createElement('canvas');
    c.width = sz;
    c.height = sz;
    var ctx = c.getContext('2d');
    var cx = sz * 0.5;
    var cy = sz * 0.5;
    ctx.clearRect(0, 0, sz, sz);

    // Subtle translucent calibration disc
    ctx.fillStyle = 'rgba(250, 248, 245, 0.16)';
    ctx.beginPath();
    ctx.arc(cx, cy, 224, 0, Math.PI * 2);
    ctx.fill();

    // Outer 2.0 m diameter ring & inner 1.0 m diameter ring
    ctx.strokeStyle = 'rgba(24, 20, 18, 0.62)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, 224, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(196, 69, 43, 0.82)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, 112, 0, Math.PI * 2);
    ctx.stroke();

    // Crosshair lines + 12 radial ticks
    ctx.strokeStyle = 'rgba(24, 20, 18, 0.45)';
    ctx.lineWidth = 2.5;
    for (var i = 0; i < 12; i += 1) {
      var a = (i / 12) * Math.PI * 2;
      var r0 = i % 3 === 0 ? 40 : 196;
      var r1 = 224;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }

    // Center bullseye dot
    ctx.fillStyle = '#C4452B';
    ctx.beginPath();
    ctx.arc(cx, cy, 10, 0, Math.PI * 2);
    ctx.fill();

    // Cardinal labels (Z+ = N, X+ = E on ground plane rotated -PI/2 around X:
    // canvas +X -> world +X (East), canvas +Y -> world +Z (North))
    ctx.font = '700 28px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#181412';
    ctx.fillText('E', cx + 172, cy);
    ctx.fillText('W', cx - 172, cy);
    ctx.fillText('N', cx, cy + 172);
    ctx.fillText('S', cx, cy - 172);

    ctx.font = '700 18px "JetBrains Mono", monospace';
    ctx.fillStyle = '#C4452B';
    ctx.fillText('1 m', cx + 76, cy - 86);
    ctx.fillStyle = '#181412';
    ctx.fillText('2 m', cx + 150, cy - 160);

    var tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = 4;
    return tex;
  }

  function makeFootprintTexture() {
    var sz = 256;
    var c = document.createElement('canvas');
    c.width = sz;
    c.height = sz;
    var ctx = c.getContext('2d');
    var cx = sz * 0.5;

    // Kersten/Mamassian cast-shadow blob + crisp high-visibility target ring
    var grad = ctx.createRadialGradient(cx, cx, 4, cx, cx, 106);
    grad.addColorStop(0, 'rgba(18, 20, 24, 0.72)');
    grad.addColorStop(0.55, 'rgba(18, 20, 24, 0.36)');
    grad.addColorStop(0.85, 'rgba(18, 20, 24, 0.08)');
    grad.addColorStop(1, 'rgba(18, 20, 24, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, sz, sz);

    // Crisp Rocket-League-inspired altitude anchor ring around shadow
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cx, 114, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(196, 69, 43, 0.90)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cx, 120, 0, Math.PI * 2);
    ctx.stroke();

    var tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function makeRippleTexture() {
    var sz = 128;
    var c = document.createElement('canvas');
    c.width = sz;
    c.height = sz;
    var ctx = c.getContext('2d');
    var cx = sz * 0.5;
    ctx.clearRect(0, 0, sz, sz);
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, cx, 54, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cx, 42, 0, Math.PI * 2);
    ctx.stroke();
    return new THREE.CanvasTexture(c);
  }

  function makeWindsockTexture() {
    var w = 256, h = 64;
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    var ctx = c.getContext('2d');
    // 5 alternating high-visibility aviation orange & white bands along cone height (v)
    var stripes = ['#D94826', '#FAF8F5', '#D94826', '#FAF8F5', '#D94826'];
    var sh = h / stripes.length;
    for (var i = 0; i < stripes.length; i += 1) {
      ctx.fillStyle = stripes[i];
      ctx.fillRect(0, i * sh, w, sh + 1);
    }
    var tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function createSkyDome(scene) {
    var skyGeo = new THREE.SphereGeometry(1800, 32, 20);
    var uniforms = {
      uZenithColor: { value: new THREE.Color(0x5b8fc9) },
      uMidColor: { value: new THREE.Color(0xafcce6) },
      uHorizonColor: { value: new THREE.Color(0xe5edf2) },
      uGroundColor: { value: new THREE.Color(0xc8d2d9) },
      uSunDir: { value: new THREE.Vector3(26, 38, 20).normalize() },
      uSunColor: { value: new THREE.Color(0xfff6e3) }
    };

    var skyMat = new THREE.ShaderMaterial({
      uniforms: uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: [
        'varying vec3 vWorldDir;',
        'void main() {',
        '  vWorldDir = normalize(position);',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uZenithColor;',
        'uniform vec3 uMidColor;',
        'uniform vec3 uHorizonColor;',
        'uniform vec3 uGroundColor;',
        'uniform vec3 uSunDir;',
        'uniform vec3 uSunColor;',
        'varying vec3 vWorldDir;',
        'void main() {',
        '  vec3 dir = normalize(vWorldDir);',
        '  float h = dir.y;',
        '  vec3 col;',
        '  if (h >= 0.0) {',
        '    float tLow = smoothstep(0.0, 0.24, h);',
        '    float tHigh = smoothstep(0.18, 0.88, h);',
        '    col = mix(uHorizonColor, uMidColor, tLow);',
        '    col = mix(col, uZenithColor, tHigh);',
        '    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);',
        '    float halo = pow(sunDot, 12.0) * 0.22 + pow(sunDot, 220.0) * 0.65;',
        '    col += uSunColor * halo * smoothstep(-0.02, 0.08, h);',
        '  } else {',
        '    col = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.35, h));',
        '  }',
        '  gl_FragColor = vec4(col, 1.0);',
        '}'
      ].join('\n')
    });

    var mesh = new THREE.Mesh(skyGeo, skyMat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -100;
    scene.add(mesh);
    return { mesh: mesh, uniforms: uniforms };
  }

  // Infinite Anti-Aliased Multi-Scale Power-of-10 Grid Shader (Evan Wallace / Ben Golus fwidth technique)
  function createMultiScaleGrid(groundGroup) {
    var uniforms = {
      uCameraPos: { value: new THREE.Vector3(0, 3, 5) },
      uCameraDist: { value: 4.0 },
      uLineColor: { value: new THREE.Color(0x181412) },
      uMajorColor: { value: new THREE.Color(0x181412) },
      uAxisXColor: { value: new THREE.Color(0xc4452b) },
      uAxisZColor: { value: new THREE.Color(0x0284c7) },
      uOpacity: { value: 0.48 },
      uFadeRadius: { value: 260.0 }
    };

    var mat = new THREE.ShaderMaterial({
      uniforms: uniforms,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      extensions: { derivatives: true },
      vertexShader: [
        'varying vec3 vWorldPos;',
        'void main() {',
        '  vec4 wp = modelMatrix * vec4(position, 1.0);',
        '  vWorldPos = wp.xyz;',
        '  gl_Position = projectionMatrix * viewMatrix * wp;',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uCameraPos;',
        'uniform float uCameraDist;',
        'uniform vec3 uLineColor;',
        'uniform vec3 uMajorColor;',
        'uniform vec3 uAxisXColor;',
        'uniform vec3 uAxisZColor;',
        'uniform float uOpacity;',
        'uniform float uFadeRadius;',
        'varying vec3 vWorldPos;',
        '',
        'float gridFactor(vec2 coord, float stepSize, float thickness) {',
        '  vec2 p = coord / stepSize;',
        '  vec2 d = max(fwidth(p), vec2(0.0001));',
        '  vec2 g = abs(fract(p - 0.5) - 0.5) / (d * thickness);',
        '  float line = 1.0 - min(min(g.x, g.y), 1.0);',
        '  // Fade out gracefully when grid cells become sub-pixel (< 4 px)',
        '  float cellFade = smoothstep(0.32, 0.06, max(d.x, d.y));',
        '  return line * cellFade;',
        '}',
        '',
        'void main() {',
        '  vec2 xz = vWorldPos.xz;',
        '  float distCam = length(vWorldPos.xz - uCameraPos.xz);',
        '  float distFade = 1.0 - smoothstep(uFadeRadius * 0.28, uFadeRadius, distCam);',
        '  if (distFade <= 0.001) discard;',
        '',
        '  // 4 metric power-of-10 levels: 0.1 m, 1 m, 10 m, 100 m',
        '  float g01 = gridFactor(xz, 0.1, 1.05) * (1.0 - smoothstep(2.2, 7.5, uCameraDist)) * 0.42;',
        '  float g1  = gridFactor(xz, 1.0, 1.20) * (1.0 - smoothstep(22.0, 62.0, uCameraDist)) * 0.65;',
        '  float g10 = gridFactor(xz, 10.0, 1.45) * smoothstep(2.5, 9.0, uCameraDist) * 0.85;',
        '  float g100 = gridFactor(xz, 100.0, 1.75) * smoothstep(20.0, 60.0, uCameraDist) * 1.0;',
        '',
        '  float minorAlpha = max(g01, g1);',
        '  float majorAlpha = max(g10, g100);',
        '  float alpha = max(minorAlpha, majorAlpha);',
        '  vec3 col = mix(uLineColor, uMajorColor, clamp(majorAlpha, 0.0, 1.0));',
        '',
        '  // Subtle cardinal world axes (X East = terracotta, Z North = cobalt) near origin',
        '  vec2 fw = max(fwidth(xz), vec2(0.0005));',
        '  float onXAxis = (1.0 - smoothstep(0.0, fw.y * 2.2, abs(xz.y))) * (1.0 - smoothstep(40.0, 160.0, abs(xz.x)));',
        '  float onZAxis = (1.0 - smoothstep(0.0, fw.x * 2.2, abs(xz.x))) * (1.0 - smoothstep(40.0, 160.0, abs(xz.y)));',
        '  if (onXAxis > 0.01) {',
        '    col = mix(col, uAxisXColor, onXAxis * 0.85);',
        '    alpha = max(alpha, onXAxis * 0.9);',
        '  }',
        '  if (onZAxis > 0.01) {',
        '    col = mix(col, uAxisZColor, onZAxis * 0.85);',
        '    alpha = max(alpha, onZAxis * 0.9);',
        '  }',
        '',
        '  float outAlpha = alpha * uOpacity * distFade;',
        '  if (outAlpha < 0.004) discard;',
        '  gl_FragColor = vec4(col, outAlpha);',
        '}'
      ].join('\n')
    });

    var mesh = new THREE.Mesh(new THREE.PlaneGeometry(D.FLOOR_SIZE, D.FLOOR_SIZE), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.003;
    mesh.renderOrder = 2;
    groundGroup.add(mesh);
    return { mesh: mesh, material: mat, uniforms: uniforms };
  }

  function createRangeLandmarks(scene) {
    var group = new THREE.Group();
    group.name = 'range-landmarks';

    // 1. Calibrated Launch Pad Ring at (0, 0.006, 0) (2.0 m outer diameter)
    var padTex = makePadDecalTexture();
    var padMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.28, 2.28),
      new THREE.MeshBasicMaterial({ map: padTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 })
    );
    padMesh.rotation.x = -Math.PI / 2;
    padMesh.position.set(0, 0.006, 0);
    padMesh.renderOrder = 3;
    group.add(padMesh);

    // 2. Surveyor Height Gauge Pole (10 m tall, 0.5 m alternating bands) at (-2.2, 0, -2.2)
    var poleGroup = new THREE.Group();
    poleGroup.position.set(-2.2, 0, -2.2);
    var whiteBandMat = new THREE.MeshStandardMaterial({ color: 0xf6f3ee, roughness: 0.45, metalness: 0.08 });
    var accentBandMat = new THREE.MeshStandardMaterial({ color: 0xc4452b, roughness: 0.48, metalness: 0.08 });
    var steelMat = new THREE.MeshStandardMaterial({ color: 0x38414a, roughness: 0.42, metalness: 0.72 });

    var basePlinth = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.08, 16), steelMat);
    basePlinth.position.y = 0.04;
    poleGroup.add(basePlinth);

    var bandGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.5, 12);
    for (var b = 0; b < 20; b += 1) {
      var seg = new THREE.Mesh(bandGeo, b % 2 === 0 ? whiteBandMat : accentBandMat);
      seg.position.y = 0.25 + b * 0.5;
      seg.castShadow = true;
      poleGroup.add(seg);
    }

    // Crisp elevation plaques at 1m, 2m, 5m, 10m
    var heights = [1, 2, 5, 10];
    heights.forEach(function (hVal) {
      var signTex = makeSignTexture(hVal + ' m', null, { width: 160, height: 76, fontSize: 40 });
      var signGeo = new THREE.BoxGeometry(0.46, 0.22, 0.025);
      var signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.55, metalness: 0.05 });
      var plaque = new THREE.Mesh(signGeo, signMat);
      plaque.position.set(0.28, hVal, 0);
      poleGroup.add(plaque);
    });
    group.add(poleGroup);

    // 3. Minimalist 1.75 m Architectural Human Scale Silhouette beside the pole at (-1.55, 0, -2.2)
    var humanGroup = new THREE.Group();
    humanGroup.position.set(-1.55, 0, -2.2);
    var humanMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.72,
      metalness: 0.05,
      transparent: true,
      opacity: 0.86
    });
    var pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.28, 0.02, 20), steelMat);
    pedestal.position.y = 0.01;
    // Legs (0.02 -> 0.86 m)
    var legGeo = new THREE.CylinderGeometry(0.055, 0.045, 0.84, 10);
    var legL = new THREE.Mesh(legGeo, humanMat);
    legL.position.set(-0.09, 0.44, 0);
    var legR = new THREE.Mesh(legGeo, humanMat);
    legR.position.set(0.09, 0.44, 0);
    // Torso (0.86 -> 1.46 m)
    var torso = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.13, 0.58, 12), humanMat);
    torso.scale.set(1.0, 1.0, 0.62);
    torso.position.y = 1.15;
    // Shoulders/arms
    var armGeo = new THREE.CylinderGeometry(0.042, 0.036, 0.56, 8);
    var armL = new THREE.Mesh(armGeo, humanMat);
    armL.position.set(-0.21, 1.12, 0);
    armL.rotation.z = 0.08;
    var armR = new THREE.Mesh(armGeo, humanMat);
    armR.position.set(0.21, 1.12, 0);
    armR.rotation.z = -0.08;
    // Head (center 1.63 m, top = 1.75 m exact!)
    var head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 14), humanMat);
    head.position.y = 1.635;
    var scaleTagTex = makeSignTexture('1.75 m', 'HUMAN SCALE', { width: 220, height: 84, fontSize: 34, subFontSize: 18 });
    var scaleTag = new THREE.Mesh(
      new THREE.PlaneGeometry(0.42, 0.16),
      new THREE.MeshBasicMaterial({ map: scaleTagTex, transparent: true, side: THREE.DoubleSide })
    );
    scaleTag.position.set(0, 1.92, 0);
    humanGroup.add(pedestal, legL, legR, torso, armL, armR, head, scaleTag);
    humanGroup.traverse(function (ch) { if (ch.isMesh && ch !== scaleTag) ch.castShadow = true; });
    group.add(humanGroup);

    // 4. Live Animated Physical Windsock Mast at (-2.6, 0, 2.2) (3.5 m tall)
    var windsockRoot = new THREE.Group();
    windsockRoot.position.set(-2.6, 0, 2.2);
    var sockMast = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.034, 3.5, 12), steelMat);
    sockMast.position.y = 1.75;
    sockMast.castShadow = true;
    var sockBase = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.20, 0.08, 16), steelMat);
    sockBase.position.y = 0.04;
    windsockRoot.add(sockMast, sockBase);

    var sockPivot = new THREE.Group();
    sockPivot.position.set(0, 3.45, 0);
    var sockBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.26, 8), steelMat);
    sockBoom.rotation.x = Math.PI / 2;
    sockBoom.position.z = 0.13;
    var sockHoop = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.012, 8, 20), steelMat);
    sockHoop.position.z = 0.26;

    // Tapered segmented open cone oriented along +Z (local wind-aligned forward)
    var sockGeo = new THREE.CylinderGeometry(0.075, 0.17, 1.25, 16, 8, true);
    sockGeo.translate(0, 0.625, 0); // pivot at mouth (y = 0)
    sockGeo.rotateX(Math.PI / 2);   // now extends along +Z from 0 to +1.25
    var sockTex = makeWindsockTexture();
    var sockMat = new THREE.MeshStandardMaterial({
      map: sockTex,
      roughness: 0.72,
      metalness: 0.02,
      side: THREE.DoubleSide
    });
    var sockCone = new THREE.Mesh(sockGeo, sockMat);
    sockCone.position.z = 0.26;
    sockCone.castShadow = true;
    sockPivot.add(sockBoom, sockHoop, sockCone);
    windsockRoot.add(sockPivot);
    group.add(windsockRoot);

    // 5. Range Distance Marker Boards along +X downwind range (offset z = -4.2 m)
    var distances = [5, 10, 25, 50, 100];
    var postGeo = new THREE.CylinderGeometry(0.032, 0.036, 0.95, 10);
    distances.forEach(function (distM) {
      var marker = new THREE.Group();
      marker.position.set(distM, 0, -4.2);
      var scale = distM >= 50 ? 1.55 : (distM >= 25 ? 1.25 : 1.0);
      var postL = new THREE.Mesh(postGeo, steelMat);
      postL.position.set(-0.34 * scale, 0.475 * scale, 0);
      postL.scale.setScalar(scale);
      var postR = new THREE.Mesh(postGeo, steelMat);
      postR.position.set(0.34 * scale, 0.475 * scale, 0);
      postR.scale.setScalar(scale);

      var boardTex = makeSignTexture(distM + ' m', 'RANGE', { width: 256, height: 128, fontSize: 58, subFontSize: 22 });
      var boardMat = new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.55, metalness: 0.04 });
      var board = new THREE.Mesh(new THREE.BoxGeometry(1.0 * scale, 0.52 * scale, 0.04), boardMat);
      board.position.set(0, 0.92 * scale, 0);
      board.castShadow = true;

      marker.add(postL, postR, board);
      group.add(marker);
    });

    scene.add(group);
    return {
      group: group,
      windsockPivot: sockPivot,
      windsockCone: sockCone,
      scaleTag: scaleTag
    };
  }

  function createFootprintAnchor(scene) {
    var tex = makeFootprintTexture();
    var mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4
    });
    var mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.007;
    mesh.renderOrder = 4;
    scene.add(mesh);
    return { mesh: mesh, material: mat };
  }

  function createImpactRipples(scene) {
    var POOL = 8;
    var tex = makeRippleTexture();
    var items = [];
    var geo = new THREE.PlaneGeometry(1, 1);
    for (var i = 0; i < POOL; i += 1) {
      var mat = new THREE.MeshBasicMaterial({
        map: tex,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4
      });
      var mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = 0.01;
      mesh.visible = false;
      mesh.renderOrder = 5;
      scene.add(mesh);
      items.push({ mesh: mesh, mat: mat, age: 1, maxAge: 0.45, baseRadius: 0.25 });
    }
    var nextIdx = 0;
    var lastImpactCount = 0;

    function trigger(pos, objRadius, surfKey) {
      var item = items[nextIdx % POOL];
      nextIdx += 1;
      item.age = 0;
      item.maxAge = surfKey === 'water' ? 0.65 : 0.42;
      item.baseRadius = clamp((objRadius || 0.11) * 2.2, 0.14, 1.1);
      item.mesh.position.set(pos.x, 0.012, pos.z);
      var col = 0xffffff;
      if (surfKey === 'water') col = 0xbfe9ff;
      else if (surfKey === 'sand') col = 0xe8d5b5;
      else if (surfKey === 'grass') col = 0xdbf0c7;
      else if (surfKey === 'ice') col = 0xe0f6ff;
      item.mat.color.setHex(col);
      item.mesh.visible = true;
    }

    function update(dt, impacts, objRadius, surfKey) {
      var list = impacts || [];
      if (list.length < lastImpactCount) {
        lastImpactCount = list.length;
      } else if (list.length > lastImpactCount) {
        var latest = list[list.length - 1];
        if (latest && latest.kind === 'floor' && latest.pos) {
          trigger(latest.pos, objRadius, surfKey);
        }
        lastImpactCount = list.length;
      }
      for (var i = 0; i < POOL; i += 1) {
        var it = items[i];
        if (!it.mesh.visible) continue;
        it.age += dt;
        var t = it.age / it.maxAge;
        if (t >= 1) {
          it.mesh.visible = false;
          it.mat.opacity = 0;
        } else {
          var ease = 1 - Math.pow(1 - t, 3);
          var diam = it.baseRadius * (0.9 + ease * 3.4);
          it.mesh.scale.set(diam, diam, 1);
          it.mat.opacity = (1 - t) * 0.72;
        }
      }
    }

    return { update: update, reset: function () { lastImpactCount = 0; } };
  }

  function install(scene, groundGroup) {
    var sky = createSkyDome(scene);
    var grid = createMultiScaleGrid(groundGroup);
    var landmarks = createRangeLandmarks(scene);
    var footprint = createFootprintAnchor(scene);
    var ripples = createImpactRipples(scene);

    // Match exponential horizon fog seamlessly to sky horizon color
    var horizonDay = new THREE.Color(0xe5edf2);
    var horizonStorm = new THREE.Color(0xbac6d0);
    var zenithDay = new THREE.Color(0x5b8fc9);
    var zenithStorm = new THREE.Color(0x4c6278);
    var midDay = new THREE.Color(0xafcce6);
    var midStorm = new THREE.Color(0x8fa3b4);
    var fogColor = horizonDay.clone();
    scene.background = fogColor;
    scene.fog = new THREE.FogExp2(fogColor.getHex(), 0.0026);

    function updateSurfaceTheme(surfKey) {
      // Adjust multi-scale grid contrast cleanly for light (ice/concrete/sand) vs dark (water/grass) grounds
      if (surfKey === 'water') {
        grid.uniforms.uLineColor.value.setHex(0xe8f4fc);
        grid.uniforms.uMajorColor.value.setHex(0xffffff);
        grid.uniforms.uOpacity.value = 0.34;
      } else if (surfKey === 'grass') {
        grid.uniforms.uLineColor.value.setHex(0xfaf8f5);
        grid.uniforms.uMajorColor.value.setHex(0xffffff);
        grid.uniforms.uOpacity.value = 0.36;
      } else {
        grid.uniforms.uLineColor.value.setHex(0x2b2420);
        grid.uniforms.uMajorColor.value.setHex(0x181412);
        grid.uniforms.uOpacity.value = 0.34;
      }
    }

    function update(params) {
      var camPos = params.camPos;
      var camDist = params.camDist || 4;
      var bodyPos = params.bodyPos;
      var objRadius = params.objRadius || 0.11;
      var wind = params.wind || { speed: 10, azim: 90, gust: 0 };
      var time = params.time || 0;
      var dt = params.dt || 1 / 60;
      var showGuides = params.showGuides !== false;

      // Sky Dome follows camera position so it acts as an infinite celestial sphere
      if (camPos) {
        sky.mesh.position.set(camPos.x, 0, camPos.z);
        grid.uniforms.uCameraPos.value.set(camPos.x, camPos.y, camPos.z);
      }
      grid.uniforms.uCameraDist.value = camDist;
      grid.uniforms.uFadeRadius.value = clamp(Math.max(120, camDist * 9), 120, 310);

      // Subtle atmospheric storm tinting at gale/hurricane speeds while preserving clean readability
      var stormT = clamp((wind.speed - 22) / 36, 0, 1);
      sky.uniforms.uHorizonColor.value.copy(horizonDay).lerp(horizonStorm, stormT);
      sky.uniforms.uMidColor.value.copy(midDay).lerp(midStorm, stormT);
      sky.uniforms.uZenithColor.value.copy(zenithDay).lerp(zenithStorm, stormT);
      fogColor.copy(sky.uniforms.uHorizonColor.value);
      scene.fog.color.copy(fogColor);
      scene.fog.density = 0.0023 + stormT * 0.0011;

      // Range landmarks visibility & live windsock animation
      landmarks.group.visible = showGuides;
      if (showGuides) {
        // Point windsock downwind: wind.azim = 0 -> +Z, 90 -> +X (matches physics.js)
        var azRad = (wind.azim || 0) * (Math.PI / 180);
        var flutter = (0.04 + Math.min(0.14, wind.speed * 0.003)) * Math.sin(time * (4.0 + wind.speed * 0.35));
        landmarks.windsockPivot.rotation.y = azRad + flutter;
        // Droop when calm (0 m/s -> 72 deg down), taut horizontal when >= 14 m/s
        var inflation = clamp(wind.speed / 14.0, 0, 1);
        var droop = (1 - inflation) * 1.18 + Math.sin(time * (5.2 + wind.speed * 0.42)) * 0.06 * (0.3 + inflation);
        landmarks.windsockCone.rotation.x = droop;

        // Billboard human-scale tag smoothly toward camera
        if (camPos && landmarks.scaleTag) {
          landmarks.scaleTag.lookAt(camPos.x, landmarks.scaleTag.position.y, camPos.z);
        }
      }

      // Ground Footprint Contact Shadow Disc & Target Ring directly underneath object
      if (bodyPos) {
        var alt = Math.max(0, bodyPos.y - objRadius);
        var baseDiam = Math.max(objRadius * 2.4, Math.min(camDist * 0.045, 1.4));
        var altGrow = 1.0 + clamp(alt * 0.09, 0, 1.6);
        var diam = baseDiam * altGrow;
        footprint.mesh.position.set(bodyPos.x, 0.007, bodyPos.z);
        footprint.mesh.scale.set(diam, diam, 1);
        footprint.material.opacity = clamp(0.88 * Math.exp(-alt / 26) + 0.24, 0.24, 0.90);
        footprint.mesh.visible = true;
      }

      ripples.update(dt, params.impacts, objRadius, params.surfKey);
    }

    return {
      update: update,
      updateSurfaceTheme: updateSurfaceTheme,
      resetRipples: ripples.reset,
      sky: sky,
      grid: grid,
      landmarks: landmarks,
      footprint: footprint
    };
  }

  root.WindSimEnvironment = {
    install: install
  };
}(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self)));
