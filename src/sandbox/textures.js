(function (root) {
  'use strict';

  var D = root.WindSimData;
  var U = root.WindSimUtils;

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function hex(h) {
    return '#' + h.toString(16).padStart(6, '0');
  }

  function seedFromText(text) {
    var hash = 2166136261 >>> 0;
    for (var i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function makeRng(seed) {
    var state = seed >>> 0;
    return function () {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }

  function rgbFromHex(hexValue) {
    return {
      r: (hexValue >> 16) & 255,
      g: (hexValue >> 8) & 255,
      b: hexValue & 255
    };
  }

  function mixRgb(a, b, t) {
    return {
      r: Math.round(a.r + (b.r - a.r) * t),
      g: Math.round(a.g + (b.g - a.g) * t),
      b: Math.round(a.b + (b.b - a.b) * t)
    };
  }

  function rgba(rgb, alpha) {
    return 'rgba(' + rgb.r + ',' + rgb.g + ',' + rgb.b + ',' + alpha + ')';
  }

  function assetUrl(relPath) {
    if (U && typeof U.assetUrl === 'function') return U.assetUrl(relPath);
    var pathname = (typeof location === 'object' && location && location.pathname) || '';
    return (pathname.indexOf('/pages/') !== -1 ? '../assets/' : './assets/') + String(relPath || '').replace(/^\/+/, '');
  }

  // Crisp realistic ground tiling scale (meters per texture repeat)
  var SURFACE_WORLD_TILE = 12;
  var GRID_WORLD_TILE = 40;

  var _renderer = null;
  var _loader = null;
  var _surfaceCache = new Map();
  var _surfacePbrCache = new Map();
  var _objectPbrCache = new Map();
  var _fileTexCache = new Map();
  var _particleSprite = null;

  function maxAniso() {
    return _renderer && _renderer.capabilities ? Math.min(8, _renderer.capabilities.getMaxAnisotropy()) : 4;
  }

  function getLoader() {
    if (!_loader && typeof THREE !== 'undefined' && THREE.TextureLoader) {
      _loader = new THREE.TextureLoader();
    }
    return _loader;
  }

  function init(renderer) {
    _renderer = renderer;
    var aniso = maxAniso();
    var applyAniso = function (tex) {
      if (!tex) return;
      tex.anisotropy = aniso;
      tex.needsUpdate = true;
    };
    _surfaceCache.forEach(applyAniso);
    _fileTexCache.forEach(applyAniso);
    _objectPbrCache.forEach(function (pack) {
      if (!pack) return;
      applyAniso(pack.map);
      applyAniso(pack.normalMap);
      applyAniso(pack.roughnessMap);
    });
  }

  function disposePack(pack) {
    if (!pack) return;
    ['map', 'normalMap', 'roughnessMap'].forEach(function (slot) {
      var tex = pack[slot];
      if (tex && !tex.userData.fileCached && typeof tex.dispose === 'function') {
        tex.dispose();
      }
    });
  }

  function dispose() {
    _surfaceCache.forEach(function (tex) {
      if (tex && typeof tex.dispose === 'function') tex.dispose();
    });
    _surfaceCache.clear();
    _surfacePbrCache.clear();
    _objectPbrCache.forEach(disposePack);
    _objectPbrCache.clear();
    _fileTexCache.forEach(function (tex) {
      if (tex && typeof tex.dispose === 'function') tex.dispose();
    });
    _fileTexCache.clear();
    if (_particleSprite && typeof _particleSprite.dispose === 'function') {
      _particleSprite.dispose();
    }
    _particleSprite = null;
  }

  function loadFileTexture(relPath, opts) {
    var options = opts || {};
    var cacheKey = relPath + (options.srgb ? ':srgb' : ':lin') + (options.repeatX ? ':' + options.repeatX + 'x' + options.repeatY : '');
    if (_fileTexCache.has(cacheKey)) {
      var cached = _fileTexCache.get(cacheKey);
      if (options.onLoad && cached.image && cached.image.complete) {
        options.onLoad(cached);
      }
      return cached;
    }

    var loader = getLoader();
    if (!loader) return null;

    var url = assetUrl(relPath);
    var tex = loader.load(
      url,
      function (loaded) {
        loaded.needsUpdate = true;
        if (options.onLoad) options.onLoad(loaded);
      },
      undefined,
      function () {
        // Silent graceful fallback to material color if asset unavailable offline
      }
    );
    tex.colorSpace = options.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAniso();
    if (options.repeatX && options.repeatY) {
      tex.repeat.set(options.repeatX, options.repeatY);
    }
    tex.userData = { cachedTexture: true, fileCached: true };
    _fileTexCache.set(cacheKey, tex);
    return tex;
  }

  function makeCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  function wrapCanvasTexture(canvas, isSrgb, wrapRepeat) {
    var tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = maxAniso();
    if (wrapRepeat) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
    }
    tex.userData = { cachedTexture: true };
    return tex;
  }

  // Convert a Float32Array heightfield [0..1] into an OpenGL tangent-space NormalMap CanvasTexture
  function heightToNormalTexture(height, w, h, strength, wrapV) {
    var canvas = makeCanvas(w, h);
    var ctx = canvas.getContext('2d');
    var img = ctx.createImageData(w, h);
    var d = img.data;
    var str = strength || 2.0;

    for (var y = 0; y < h; y += 1) {
      var ym = wrapV ? (y - 1 + h) % h : Math.max(0, y - 1);
      var yp = wrapV ? (y + 1) % h : Math.min(h - 1, y + 1);
      var rowM = ym * w;
      var row0 = y * w;
      var rowP = yp * w;
      for (var x = 0; x < w; x += 1) {
        var xm = (x - 1 + w) % w;
        var xp = (x + 1) % w;
        var tl = height[rowM + xm], tc = height[rowM + x], tr = height[rowM + xp];
        var ml = height[row0 + xm], mr = height[row0 + xp];
        var bl = height[rowP + xm], bc = height[rowP + x], br = height[rowP + xp];
        var dx = ((tr + 2 * mr + br) - (tl + 2 * ml + bl)) * 0.25 * str;
        var dy = ((bl + 2 * bc + br) - (tl + 2 * tc + tr)) * 0.25 * str;
        var nx = -dx;
        var ny = dy;
        var nz = 1.0;
        var inv = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
        var idx = (row0 + x) * 4;
        d[idx] = clamp(Math.round((nx * inv * 0.5 + 0.5) * 255), 0, 255);
        d[idx + 1] = clamp(Math.round((ny * inv * 0.5 + 0.5) * 255), 0, 255);
        d[idx + 2] = clamp(Math.round((nz * inv * 0.5 + 0.5) * 255), 0, 255);
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return wrapCanvasTexture(canvas, false, wrapV);
  }

  function roughnessArrayToTexture(rough, w, h, wrapV) {
    var canvas = makeCanvas(w, h);
    var ctx = canvas.getContext('2d');
    var img = ctx.createImageData(w, h);
    var d = img.data;
    for (var i = 0; i < w * h; i += 1) {
      var v = clamp(Math.round(rough[i] * 255), 0, 255);
      var idx = i * 4;
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
      d[idx + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return wrapCanvasTexture(canvas, false, wrapV);
  }

  // True 3D lattice value noise on unit sphere (zero seams, zero pole pinching, zero sinusoidal moire)
  function hash3(ix, iy, iz) {
    var h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(iz, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }

  function valueNoise3D(x, y, z) {
    var ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    var fx = x - ix, fy = y - iy, fz = z - iz;
    var ux = fx * fx * (3 - 2 * fx);
    var uy = fy * fy * (3 - 2 * fy);
    var uz = fz * fz * (3 - 2 * fz);
    var c000 = hash3(ix, iy, iz), c100 = hash3(ix + 1, iy, iz);
    var c010 = hash3(ix, iy + 1, iz), c110 = hash3(ix + 1, iy + 1, iz);
    var c001 = hash3(ix, iy, iz + 1), c101 = hash3(ix + 1, iy, iz + 1);
    var c011 = hash3(ix, iy + 1, iz + 1), c111 = hash3(ix + 1, iy + 1, iz + 1);
    var x00 = c000 + (c100 - c000) * ux;
    var x10 = c010 + (c110 - c010) * ux;
    var x01 = c001 + (c101 - c001) * ux;
    var x11 = c011 + (c111 - c011) * ux;
    var y0 = x00 + (x10 - x00) * uy;
    var y1 = x01 + (x11 - x01) * uy;
    return (y0 + (y1 - y0) * uz) * 2 - 1;
  }

  function sphereGrain(sx, sy, sz, freq) {
    var s = freq * 0.42;
    var n1 = valueNoise3D(sx * s + 13.7, sy * s + 29.3, sz * s + 7.1);
    var n2 = valueNoise3D(sx * s * 2.13 - 5.4, sy * s * 2.13 + 11.9, sz * s * 2.13 - 19.2);
    return n1 * 0.68 + n2 * 0.32;
  }

  // ---------------------------------------------------------------------------
  // 1. GROUND SURFACES — Real Local CC0 Photoscanned PBR Texture Sets
  // ---------------------------------------------------------------------------

  function surfaceMaterialProps(type) {
    switch (type) {
      case 'hardwood':
        return { roughness: 0.62, metalness: 0.04, normalScale: 0.65, envMapIntensity: 0.95 };
      case 'ice':
        return { roughness: 0.95, metalness: 0.06, normalScale: 0.55, envMapIntensity: 1.45 };
      case 'water':
        return { roughness: 0.08, metalness: 0.14, normalScale: 0.85, envMapIntensity: 1.65 };
      case 'sand':
        return { roughness: 0.96, metalness: 0.0, normalScale: 1.10, envMapIntensity: 0.55 };
      case 'grass':
        return { roughness: 0.94, metalness: 0.0, normalScale: 1.25, envMapIntensity: 0.55 };
      case 'concrete':
      default:
        return { roughness: 0.92, metalness: 0.02, normalScale: 0.90, envMapIntensity: 0.65 };
    }
  }

  var SURFACE_FILES = {
    grass: { diff: 'textures/grass_diff.jpg', nor: 'textures/grass_nor.jpg', rough: 'textures/grass_rough.jpg', tile: 5.5 },
    concrete: { diff: 'textures/concrete_diff.jpg', nor: 'textures/concrete_nor.jpg', rough: 'textures/concrete_rough.jpg', tile: 6.5 },
    hardwood: { diff: 'textures/hardwood_diff.jpg', nor: 'textures/hardwood_nor.jpg', rough: 'textures/hardwood_rough.jpg', tile: 3.6 },
    sand: { diff: 'textures/sand_diff.jpg', nor: 'textures/sand_nor.jpg', rough: 'textures/sand_rough.jpg', tile: 6.0 },
    ice: { diff: 'textures/ice_diff.jpg', nor: 'textures/ice_nor.jpg', rough: 'textures/ice_rough.jpg', tile: 7.0 },
    water: { diff: 'textures/water_diff.jpg', nor: 'textures/water_nor.jpg', rough: null, tile: 10 }
  };

  function getSurfacePBR(type, onLoaded) {
    var key = SURFACE_FILES[type] ? type : 'grass';
    var spec = SURFACE_FILES[key];
    var props = surfaceMaterialProps(key);
    var rep = D.FLOOR_SIZE / spec.tile;

    if (_surfacePbrCache.has(key)) {
      var existing = _surfacePbrCache.get(key);
      if (onLoaded) onLoaded(existing);
      return existing;
    }

    var map = loadFileTexture(spec.diff, { srgb: true, repeatX: rep, repeatY: rep, onLoad: onLoaded });
    var normalMap = spec.nor ? loadFileTexture(spec.nor, { srgb: false, repeatX: rep, repeatY: rep, onLoad: onLoaded }) : null;
    var roughnessMap = spec.rough ? loadFileTexture(spec.rough, { srgb: false, repeatX: rep, repeatY: rep, onLoad: onLoaded }) : null;

    var pack = {
      map: map,
      normalMap: normalMap,
      roughnessMap: roughnessMap,
      normalScale: props.normalScale,
      roughness: props.roughness,
      metalness: props.metalness,
      envMapIntensity: props.envMapIntensity,
      tileSize: spec.tile
    };
    _surfacePbrCache.set(key, pack);
    return pack;
  }

  function getSurfaceTexture(type) {
    var pack = getSurfacePBR(type);
    return pack ? pack.map : null;
  }

  function getGridOverlayTexture() {
    if (_surfaceCache.has('surface-overlay')) return _surfaceCache.get('surface-overlay');
    var size = 512;
    var canvas = makeCanvas(size, size);
    var ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    for (var i = 0; i <= 8; i += 1) {
      var p = (i * size) / 8;
      var major = i % 4 === 0;
      ctx.strokeStyle = major ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.08)';
      ctx.lineWidth = major ? 2.0 : 1.0;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }
    var texture = wrapCanvasTexture(canvas, true, true);
    texture.repeat.set(D.FLOOR_SIZE / GRID_WORLD_TILE, D.FLOOR_SIZE / GRID_WORLD_TILE);
    _surfaceCache.set('surface-overlay', texture);
    return texture;
  }

  // ---------------------------------------------------------------------------
  // 2. MATHEMATICALLY EXACT 3D SPHERICAL PBR GENERATORS (ZERO POLE PINCHING)
  // ---------------------------------------------------------------------------

  // Truncated Icosahedron (12 black pentagons + 20 white hexagons on unit sphere)
  function buildSoccerPBR() {
    var w = 512, h = 256;
    var phi = (1 + Math.sqrt(5)) * 0.5;
    var invPhi = 1 / phi;
    var pents = [];
    var hexes = [];

    function pushNorm(list, x, y, z) {
      var len = Math.hypot(x, y, z);
      list.push([x / len, y / len, z / len]);
    }
    var signs = [-1, 1];
    signs.forEach(function (s1) {
      signs.forEach(function (s2) {
        pushNorm(pents, 0, s1, s2 * phi);
        pushNorm(pents, s1, s2 * phi, 0);
        pushNorm(pents, s2 * phi, 0, s1);
        pushNorm(hexes, 0, s1 * invPhi, s2 * phi);
        pushNorm(hexes, s1 * invPhi, s2 * phi, 0);
        pushNorm(hexes, s2 * phi, 0, s1 * invPhi);
      });
    });
    signs.forEach(function (sx) {
      signs.forEach(function (sy) {
        signs.forEach(function (sz) {
          pushNorm(hexes, sx, sy, sz);
        });
      });
    });

    var centers = [];
    for (var p = 0; p < pents.length; p += 1) centers.push({ x: pents[p][0], y: pents[p][1], z: pents[p][2], isPent: true, bias: 0.028 });
    for (var hx = 0; hx < hexes.length; hx += 1) centers.push({ x: hexes[hx][0], y: hexes[hx][1], z: hexes[hx][2], isPent: false, bias: 0.0 });

    var albedoCanvas = makeCanvas(w, h);
    var ctx = albedoCanvas.getContext('2d');
    var img = ctx.createImageData(w, h);
    var d = img.data;
    var height = new Float32Array(w * h);
    var rough = new Float32Array(w * h);

    for (var y = 0; y < h; y += 1) {
      var theta = ((y + 0.5) / h) * Math.PI;
      var sinT = Math.sin(theta);
      var sy = Math.cos(theta);
      for (var x = 0; x < w; x += 1) {
        var az = ((x + 0.5) / w) * D.TAU;
        var sx = -Math.cos(az) * sinT;
        var sz = Math.sin(az) * sinT;

        var best = -99, second = -99, bestIdx = 0;
        for (var ci = 0; ci < centers.length; ci += 1) {
          var c = centers[ci];
          var score = (sx * c.x + sy * c.y + sz * c.z) - c.bias;
          if (score > best) {
            second = best;
            best = score;
            bestIdx = ci;
          } else if (score > second) {
            second = score;
          }
        }

        var seam = best - second;
        var isPent = centers[bestIdx].isPent;
        var pebble = sphereGrain(sx, sy, sz, 68) * 0.5 + 0.5;
        var micro = sphereGrain(sx + 0.4, sy - 0.3, sz + 0.2, 130) * 0.5 + 0.5;

        // Smooth recessed stitched groove along panel boundary
        var groove = seam < 0.026 ? (1.0 - seam / 0.026) : 0.0;
        groove = groove * groove;
        var hVal = 0.72 + (pebble * 0.09 + micro * 0.04) - groove * 0.62;

        // Subtle curved panel puff near seam edges
        if (seam < 0.06 && seam >= 0.026) {
          var edgeT = (seam - 0.026) / 0.034;
          hVal -= (1 - edgeT) * (1 - edgeT) * 0.14;
        }

        var r, g, b, rgh;
        if (isPent) {
          var shadeP = 22 + pebble * 14 - groove * 16;
          r = shadeP; g = shadeP + 2; b = shadeP + 5;
          rgh = 0.42 + groove * 0.45 + (1 - pebble) * 0.08;
        } else {
          var shadeH = 242 - (1 - pebble) * 10 - groove * 115;
          r = shadeH; g = shadeH - 1; b = shadeH - 3;
          rgh = 0.34 + groove * 0.52 + (1 - pebble) * 0.07;
        }

        var pi = y * w + x;
        height[pi] = hVal;
        rough[pi] = clamp(rgh, 0.2, 0.95);
        var idx = pi * 4;
        d[idx] = clamp(Math.round(r), 0, 255);
        d[idx + 1] = clamp(Math.round(g), 0, 255);
        d[idx + 2] = clamp(Math.round(b), 0, 255);
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return {
      map: wrapCanvasTexture(albedoCanvas, true, false),
      normalMap: heightToNormalTexture(height, w, h, 2.8, false),
      roughnessMap: roughnessArrayToTexture(rough, w, h, false),
      normalScale: 0.95,
      roughness: 1.0,
      metalness: 0.04,
      envMapIntensity: 1.0
    };
  }

  // Exact 352 Fibonacci-Sphere 3D Dimpled Golf Ball (zero pole distortion!)
  function buildGolfPBR() {
    var w = 512, h = 256;
    var N = 352;
    var goldenAngle = Math.PI * (3 - Math.sqrt(5));
    var dimples = [];
    for (var i = 0; i < N; i += 1) {
      var dy = 1 - (2 * (i + 0.5)) / N;
      var rad = Math.sqrt(Math.max(0, 1 - dy * dy));
      var ang = i * goldenAngle;
      dimples.push({ x: Math.cos(ang) * rad, y: dy, z: Math.sin(ang) * rad });
    }
    // Dimple angular radius on unit sphere
    var dimpleR = 0.145;
    var cosMin = Math.cos(dimpleR);
    var bandY = dimpleR + 0.04;

    var albedoCanvas = makeCanvas(w, h);
    var ctx = albedoCanvas.getContext('2d');
    var img = ctx.createImageData(w, h);
    var d = img.data;
    var height = new Float32Array(w * h);
    var rough = new Float32Array(w * h);

    for (var y = 0; y < h; y += 1) {
      var theta = ((y + 0.5) / h) * Math.PI;
      var sinT = Math.sin(theta);
      var sy = Math.cos(theta);
      // Pre-filter dimples in latitude band
      var candidates = [];
      for (var k = 0; k < N; k += 1) {
        if (Math.abs(dimples[k].y - sy) < bandY) candidates.push(dimples[k]);
      }
      for (var x = 0; x < w; x += 1) {
        var az = ((x + 0.5) / w) * D.TAU;
        var sx = -Math.cos(az) * sinT;
        var sz = Math.sin(az) * sinT;

        var maxDot = -1;
        for (var ci = 0; ci < candidates.length; ci += 1) {
          var c = candidates[ci];
          var dot = sx * c.x + sy * c.y + sz * c.z;
          if (dot > maxDot) maxDot = dot;
        }

        var depth = 0;
        if (maxDot > cosMin) {
          var angDist = Math.acos(clamp(maxDot, -1, 1));
          var u = angDist / dimpleR; // 0 at center, 1 at rim
          // Smooth spherical bowl profile with crisp rim shoulder
          depth = Math.pow(1 - u * u, 1.35);
        }

        var pi = y * w + x;
        height[pi] = 0.85 - depth * 0.72;
        rough[pi] = 0.20 + depth * 0.14;
        var ao = 248 - depth * 28;
        var idx = pi * 4;
        d[idx] = Math.round(ao);
        d[idx + 1] = Math.round(ao);
        d[idx + 2] = Math.round(ao - 2);
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return {
      map: wrapCanvasTexture(albedoCanvas, true, false),
      normalMap: heightToNormalTexture(height, w, h, 3.6, false),
      roughnessMap: roughnessArrayToTexture(rough, w, h, false),
      normalScale: 1.1,
      roughness: 1.0,
      metalness: 0.04,
      envMapIntensity: 1.25
    };
  }

  // Exact 3D Spherical Saddle Curve (for Tennis & Baseball)
  function sampleSaddleCurve(steps) {
    var pts = [];
    var a = 0.62, b = 0.38;
    var c = 2 * Math.sqrt(a * b);
    for (var i = 0; i < steps; i += 1) {
      var t = (i / steps) * D.TAU;
      var x = a * Math.cos(t) + b * Math.cos(3 * t);
      var y = a * Math.sin(t) - b * Math.sin(3 * t);
      var z = c * Math.sin(2 * t);
      var dx = -a * Math.sin(t) - 3 * b * Math.sin(3 * t);
      var dy = a * Math.cos(t) - 3 * b * Math.cos(3 * t);
      var dz = 2 * c * Math.cos(2 * t);
      var tl = Math.hypot(dx, dy, dz) || 1;
      pts.push({ x: x, y: y, z: z, tx: dx / tl, ty: dy / tl, tz: dz / tl, t: t });
    }
    return pts;
  }

  // Exact 3D Saddle Seam Tennis Ball (optic-yellow fuzzy felt + recessed white rubber seam)
  function buildTennisPBR() {
    var w = 512, h = 256;
    var curve = sampleSaddleCurve(220);
    var albedoCanvas = makeCanvas(w, h);
    var ctx = albedoCanvas.getContext('2d');
    var img = ctx.createImageData(w, h);
    var d = img.data;
    var height = new Float32Array(w * h);
    var rough = new Float32Array(w * h);
    var rng = makeRng(seedFromText('tennis-felt'));

    for (var y = 0; y < h; y += 1) {
      var theta = ((y + 0.5) / h) * Math.PI;
      var sinT = Math.sin(theta);
      var sy = Math.cos(theta);
      for (var x = 0; x < w; x += 1) {
        var az = ((x + 0.5) / w) * D.TAU;
        var sx = -Math.cos(az) * sinT;
        var sz = Math.sin(az) * sinT;

        var maxDot = -1;
        for (var ci = 0; ci < curve.length; ci += 1) {
          var p = curve[ci];
          var dot = sx * p.x + sy * p.y + sz * p.z;
          if (dot > maxDot) maxDot = dot;
        }
        var angDist = Math.acos(clamp(maxDot, -1, 1));
        var seamW = 0.052;
        var feltNoise = (rng() - 0.5) * 0.28 + sphereGrain(sx, sy, sz, 95) * 0.25;

        var pi = y * w + x;
        var idx = pi * 4;
        if (angDist < seamW) {
          // Recessed smooth white rubber seam channel
          var st = angDist / seamW;
          var recess = 1 - st * st;
          height[pi] = 0.55 - recess * 0.45;
          rough[pi] = 0.65;
          var ws = 236 - recess * 18;
          d[idx] = Math.round(ws);
          d[idx + 1] = Math.round(ws + 2);
          d[idx + 2] = Math.round(ws - 4);
        } else {
          // Fuzzy optic-yellow tennis felt
          var edgeDark = angDist < seamW + 0.025 ? (1 - (angDist - seamW) / 0.025) * 26 : 0;
          height[pi] = 0.68 + feltNoise * 0.22;
          rough[pi] = 0.96;
          d[idx] = clamp(Math.round(196 + feltNoise * 26 - edgeDark), 0, 255);
          d[idx + 1] = clamp(Math.round(230 + feltNoise * 22 - edgeDark), 0, 255);
          d[idx + 2] = clamp(Math.round(48 + feltNoise * 20 - edgeDark * 0.5), 0, 255);
        }
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return {
      map: wrapCanvasTexture(albedoCanvas, true, false),
      normalMap: heightToNormalTexture(height, w, h, 2.4, false),
      roughnessMap: roughnessArrayToTexture(rough, w, h, false),
      normalScale: 1.0,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.65
    };
  }

  // Exact 3D Saddle Seam Baseball with 108 angled crimson V-stitches
  function buildBaseballPBR() {
    var w = 512, h = 256;
    var curve = sampleSaddleCurve(216); // 108 stitch pairs around the closed curve
    var albedoCanvas = makeCanvas(w, h);
    var ctx = albedoCanvas.getContext('2d');
    var img = ctx.createImageData(w, h);
    var d = img.data;
    var height = new Float32Array(w * h);
    var rough = new Float32Array(w * h);

    for (var y = 0; y < h; y += 1) {
      var theta = ((y + 0.5) / h) * Math.PI;
      var sinT = Math.sin(theta);
      var sy = Math.cos(theta);
      for (var x = 0; x < w; x += 1) {
        var az = ((x + 0.5) / w) * D.TAU;
        var sx = -Math.cos(az) * sinT;
        var sz = Math.sin(az) * sinT;

        var maxDot = -1, bestI = 0;
        for (var ci = 0; ci < curve.length; ci += 1) {
          var p = curve[ci];
          var dot = sx * p.x + sy * p.y + sz * p.z;
          if (dot > maxDot) {
            maxDot = dot;
            bestI = ci;
          }
        }

        var cp = curve[bestI];
        // Local offset vector on sphere tangent plane
        var vx = sx - cp.x, vy = sy - cp.y, vz = sz - cp.z;
        // Signed along-tangent & cross-binormal distances
        var sAlong = vx * cp.tx + vy * cp.ty + vz * cp.tz;
        // Binormal B = N x T
        var bx = cp.y * cp.tz - cp.z * cp.ty;
        var by = cp.z * cp.tx - cp.x * cp.tz;
        var bz = cp.x * cp.ty - cp.y * cp.tx;
        var sAcross = vx * bx + vy * by + vz * bz;
        var absAcross = Math.abs(sAcross);

        var grain = sphereGrain(sx, sy, sz, 72) * 0.5 + 0.5;
        var r = 242 - (1 - grain) * 12;
        var g = 235 - (1 - grain) * 14;
        var b = 216 - (1 - grain) * 16;
        var hVal = 0.60 + grain * 0.08;
        var rgh = 0.58 + (1 - grain) * 0.14;

        // Subtle central leather seam groove
        if (absAcross < 0.016) {
          var gr = 1 - absAcross / 0.016;
          hVal -= gr * 0.30;
          r -= gr * 28; g -= gr * 30; b -= gr * 32;
        }

        // Angled crimson V-stitches radiating outward from the seam
        if (absAcross > 0.008 && absAcross < 0.068) {
          var phase = (bestI * 0.5 + sAlong * 18.0 - absAcross * 9.5);
          var stitchFrac = Math.abs(phase - Math.round(phase));
          if (stitchFrac < 0.19) {
            var thread = 1 - stitchFrac / 0.19;
            r = r * (1 - thread) + 186 * thread;
            g = g * (1 - thread) + 26 * thread;
            b = b * (1 - thread) + 26 * thread;
            hVal += thread * 0.36;
            rgh = 0.72;
          }
        }

        var pi = y * w + x;
        height[pi] = hVal;
        rough[pi] = rgh;
        var idx = pi * 4;
        d[idx] = clamp(Math.round(r), 0, 255);
        d[idx + 1] = clamp(Math.round(g), 0, 255);
        d[idx + 2] = clamp(Math.round(b), 0, 255);
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return {
      map: wrapCanvasTexture(albedoCanvas, true, false),
      normalMap: heightToNormalTexture(height, w, h, 3.0, false),
      roughnessMap: roughnessArrayToTexture(rough, w, h, false),
      normalScale: 1.0,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.85
    };
  }

  // Exact 3D Basketball (equator + meridian + two 3D hyperbolic saddle ribs + dense pebbled rubber bumps)
  function buildBasketballPBR() {
    var w = 512, h = 256;
    var albedoCanvas = makeCanvas(w, h);
    var ctx = albedoCanvas.getContext('2d');
    var img = ctx.createImageData(w, h);
    var d = img.data;
    var height = new Float32Array(w * h);
    var rough = new Float32Array(w * h);

    for (var y = 0; y < h; y += 1) {
      var theta = ((y + 0.5) / h) * Math.PI;
      var sinT = Math.sin(theta);
      var sy = Math.cos(theta);
      for (var x = 0; x < w; x += 1) {
        var az = ((x + 0.5) / w) * D.TAU;
        var sx = -Math.cos(az) * sinT;
        var sz = Math.sin(az) * sinT;

        // 4 true 3D basketball channels: equator, prime meridian, and twin curved side ribs
        var dEq = Math.abs(sy);
        var dMer = Math.abs(sx);
        // Classic curved side loops around ±Z poles
        var dSide = Math.abs(Math.abs(sz) - (0.60 + 0.32 * sy * sy));
        var minSeam = Math.min(dEq, dMer, dSide);

        var seamW = 0.030;
        var pebble = Math.pow(0.5 + 0.5 * sphereGrain(sx, sy, sz, 115), 1.3);
        var pebble2 = 0.5 + 0.5 * sphereGrain(sx - 0.5, sy + 0.2, sz - 0.3, 195);
        var bump = pebble * 0.65 + pebble2 * 0.35;

        var pi = y * w + x;
        var idx = pi * 4;
        if (minSeam < seamW) {
          var t = 1 - minSeam / seamW;
          var groove = t * t;
          height[pi] = 0.50 - groove * 0.48;
          rough[pi] = 0.88;
          var ch = Math.round(28 - groove * 12);
          d[idx] = ch; d[idx + 1] = ch - 2; d[idx + 2] = ch - 4;
        } else {
          var shoulder = minSeam < seamW + 0.015 ? (1 - (minSeam - seamW) / 0.015) * 0.18 : 0;
          height[pi] = 0.60 + bump * 0.30 - shoulder;
          rough[pi] = 0.54 + (1 - bump) * 0.24;
          var shade = 0.86 + bump * 0.18 - shoulder * 0.4;
          d[idx] = clamp(Math.round(218 * shade), 0, 255);
          d[idx + 1] = clamp(Math.round(92 * shade), 0, 255);
          d[idx + 2] = clamp(Math.round(26 * shade), 0, 255);
        }
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return {
      map: wrapCanvasTexture(albedoCanvas, true, false),
      normalMap: heightToNormalTexture(height, w, h, 3.2, false),
      roughnessMap: roughnessArrayToTexture(rough, w, h, false),
      normalScale: 1.05,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.85
    };
  }

  // Exact 6-Row Equatorial Stitched Leather Cricket Ball
  function buildCricketPBR() {
    var w = 512, h = 256;
    var albedoCanvas = makeCanvas(w, h);
    var ctx = albedoCanvas.getContext('2d');
    var img = ctx.createImageData(w, h);
    var d = img.data;
    var height = new Float32Array(w * h);
    var rough = new Float32Array(w * h);

    for (var y = 0; y < h; y += 1) {
      var theta = ((y + 0.5) / h) * Math.PI;
      var sinT = Math.sin(theta);
      var sy = Math.cos(theta);
      for (var x = 0; x < w; x += 1) {
        var az = ((x + 0.5) / w) * D.TAU;
        var sx = -Math.cos(az) * sinT;
        var sz = Math.sin(az) * sinT;

        var absY = Math.abs(sy);
        var grain = sphereGrain(sx, sy, sz, 85) * 0.5 + 0.5;
        var scuff = sphereGrain(sx + 1.2, sy - 0.7, sz + 0.4, 22) * 0.5 + 0.5;

        // Deep lacquered crimson leather (slightly glossier on top half, realistic swing polish!)
        var glossSide = sy > 0 ? 0.24 : 0.36;
        var r = 148 + grain * 18 - scuff * 14;
        var g = 20 + grain * 8;
        var b = 22 + grain * 8;
        var hVal = 0.55 + grain * 0.07;
        var rgh = glossSide + (1 - grain) * 0.12 + scuff * 0.08;

        // Equatorial seam band (central cleft + 4 primary linen stitch rows + 2 subtle outer rows)
        if (absY < 0.095) {
          // Subtle raised cork seam ridge
          hVal += (1 - absY / 0.095) * 0.18;
          if (absY < 0.011) {
            hVal -= (1 - absY / 0.011) * 0.22;
            r *= 0.65; g *= 0.65; b *= 0.65;
          }
          var dash = Math.sin(az * 72);
          var dash2 = Math.sin(az * 72 + 1.4);
          var onPrimary = (Math.abs(absY - 0.028) < 0.0085 || Math.abs(absY - 0.052) < 0.0085) && dash > -0.1;
          var onOuter = Math.abs(absY - 0.078) < 0.0075 && dash2 > 0.0;
          if (onPrimary || onOuter) {
            var st = onPrimary ? 0.92 : 0.72;
            r = r * (1 - st) + 238 * st;
            g = g * (1 - st) + 234 * st;
            b = b * (1 - st) + 216 * st;
            hVal += 0.26 * st;
            rgh = 0.78;
          }
        }

        var pi = y * w + x;
        height[pi] = hVal;
        rough[pi] = clamp(rgh, 0.18, 0.92);
        var idx = pi * 4;
        d[idx] = clamp(Math.round(r), 0, 255);
        d[idx + 1] = clamp(Math.round(g), 0, 255);
        d[idx + 2] = clamp(Math.round(b), 0, 255);
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return {
      map: wrapCanvasTexture(albedoCanvas, true, false),
      normalMap: heightToNormalTexture(height, w, h, 3.0, false),
      roughnessMap: roughnessArrayToTexture(rough, w, h, false),
      normalScale: 0.95,
      roughness: 1.0,
      metalness: 0.04,
      envMapIntensity: 1.15
    };
  }

  // Exact 18-Panel Cube-Projected Competition Volleyball (6 faces x 3 stitched strips)
  function buildVolleyballPBR() {
    var w = 512, h = 256;
    var albedoCanvas = makeCanvas(w, h);
    var ctx = albedoCanvas.getContext('2d');
    var img = ctx.createImageData(w, h);
    var d = img.data;
    var height = new Float32Array(w * h);
    var rough = new Float32Array(w * h);

    // Classic championship royal blue / golden amber / crisp cream panel colors
    var PAL = [
      [30, 64, 175],   // Royal Navy Blue
      [234, 179, 8],   // Warm Championship Gold
      [246, 244, 236]  // Soft Ivory Leather
    ];

    for (var y = 0; y < h; y += 1) {
      var theta = ((y + 0.5) / h) * Math.PI;
      var sinT = Math.sin(theta);
      var sy = Math.cos(theta);
      for (var x = 0; x < w; x += 1) {
        var az = ((x + 0.5) / w) * D.TAU;
        var sx = -Math.cos(az) * sinT;
        var sz = Math.sin(az) * sinT;

        var ax = Math.abs(sx), ay = Math.abs(sy), azA = Math.abs(sz);
        var uFace, vFace, faceId;
        if (ax >= ay && ax >= azA) {
          faceId = sx > 0 ? 0 : 1;
          uFace = sy / ax; // strips horizontal along Y
          vFace = sz / ax;
        } else if (ay >= ax && ay >= azA) {
          faceId = sy > 0 ? 2 : 3;
          uFace = sz / ay; // strips orthogonal along Z
          vFace = sx / ay;
        } else {
          faceId = sz > 0 ? 4 : 5;
          uFace = sx / azA; // strips orthogonal along X
          vFace = sy / azA;
        }

        // Convert cube face coordinate [-1, 1] -> 3 strips [0, 1, 2]
        var stripF = (uFace + 1.0) * 1.5; // 0..3
        var stripIdx = clamp(Math.floor(stripF), 0, 2);
        var distEdgeU = Math.min(stripF - Math.floor(stripF), Math.ceil(stripF) - stripF);
        var distCubeBorder = Math.min(1.0 - Math.abs(uFace), 1.0 - Math.abs(vFace));
        var seamDist = Math.min(distEdgeU * 0.65, distCubeBorder);

        var col = PAL[(stripIdx + faceId) % 3];
        var grain = sphereGrain(sx, sy, sz, 78) * 0.5 + 0.5;
        var groove = seamDist < 0.045 ? Math.pow(1 - seamDist / 0.045, 2) : 0;

        var pi = y * w + x;
        height[pi] = 0.72 + grain * 0.08 - groove * 0.56;
        rough[pi] = 0.44 + (1 - grain) * 0.14 + groove * 0.36;

        var shade = 0.94 + grain * 0.08 - groove * 0.55;
        var idx = pi * 4;
        d[idx] = clamp(Math.round(col[0] * shade), 0, 255);
        d[idx + 1] = clamp(Math.round(col[1] * shade), 0, 255);
        d[idx + 2] = clamp(Math.round(col[2] * shade), 0, 255);
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return {
      map: wrapCanvasTexture(albedoCanvas, true, false),
      normalMap: heightToNormalTexture(height, w, h, 2.8, false),
      roughnessMap: roughnessArrayToTexture(rough, w, h, false),
      normalScale: 0.95,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.95
    };
  }

  // Exact 4-Panel Pebbled Leather Rugby/Football with White Stripes & Raised Laces
  function buildRugbyPBR() {
    var w = 512, h = 256;
    var albedoCanvas = makeCanvas(w, h);
    var ctx = albedoCanvas.getContext('2d');
    var img = ctx.createImageData(w, h);
    var d = img.data;
    var height = new Float32Array(w * h);
    var rough = new Float32Array(w * h);

    for (var y = 0; y < h; y += 1) {
      var theta = ((y + 0.5) / h) * Math.PI;
      var sinT = Math.sin(theta);
      var sy = Math.cos(theta);
      for (var x = 0; x < w; x += 1) {
        var az = ((x + 0.5) / w) * D.TAU;
        var sx = -Math.cos(az) * sinT;
        var sz = Math.sin(az) * sinT;

        // Long axis of rugby ball in OBJ_DEFS.rugby is Z (`dims: [0.163, 0.163, 0.281]`)
        var absZ = Math.abs(sz);
        var merAng = Math.atan2(sy, sx);
        // 4 meridian panel seams around Z axis (at 0, pi/2, pi, -pi/2)
        var dMer = Math.min(Math.abs(Math.sin(2 * merAng)), 1.0) * Math.sqrt(Math.max(0.01, 1 - sz * sz));

        var pebble = Math.pow(0.5 + 0.5 * sphereGrain(sx, sy, sz, 110), 1.25);
        var r = 114 + pebble * 22;
        var g = 62 + pebble * 14;
        var b = 32 + pebble * 10;
        var hVal = 0.58 + pebble * 0.24;
        var rgh = 0.56 + (1 - pebble) * 0.20;

        // Crisp twin white tip stripes near ±Z ends
        if (absZ > 0.64 && absZ < 0.74) {
          r = 240 - (1 - pebble) * 14;
          g = 238 - (1 - pebble) * 14;
          b = 230 - (1 - pebble) * 14;
          rgh = 0.48;
        }

        // Recessed 4-panel leather stitching seam
        if (dMer < 0.022 && absZ < 0.94) {
          var gr = Math.pow(1 - dMer / 0.022, 2);
          hVal -= gr * 0.40;
          r *= (1 - gr * 0.48); g *= (1 - gr * 0.48); b *= (1 - gr * 0.48);
          rgh = 0.85;
        }

        // Centered white laces on top (+Y) along the Z seam (|sx| < 0.22, |sz| < 0.36, sy > 0.5)
        if (sy > 0.5 && absZ < 0.36 && Math.abs(sx) < 0.24) {
          // Central spine lace
          var onSpine = Math.abs(sx) < 0.026 && absZ < 0.33;
          // 8 evenly spaced crossbars
          var barF = (sz + 0.32) / 0.091;
          var barDist = Math.abs(barF - Math.round(barF));
          var onCross = Math.abs(sx) < 0.165 && absZ < 0.33 && barDist < 0.21;
          // Dark eyelet holes at ends of crossbars
          var onEyelet = Math.abs(Math.abs(sx) - 0.175) < 0.022 && barDist < 0.22 && absZ < 0.33;
          if (onSpine || onCross) {
            r = 246; g = 244; b = 238;
            hVal = 0.96;
            rgh = 0.42;
          } else if (onEyelet) {
            r = 34; g = 20; b = 14;
            hVal = 0.20;
            rgh = 0.90;
          }
        }

        var pi = y * w + x;
        height[pi] = hVal;
        rough[pi] = clamp(rgh, 0.2, 0.95);
        var idx = pi * 4;
        d[idx] = clamp(Math.round(r), 0, 255);
        d[idx + 1] = clamp(Math.round(g), 0, 255);
        d[idx + 2] = clamp(Math.round(b), 0, 255);
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return {
      map: wrapCanvasTexture(albedoCanvas, true, false),
      normalMap: heightToNormalTexture(height, w, h, 3.0, false),
      roughnessMap: roughnessArrayToTexture(rough, w, h, false),
      normalScale: 1.0,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.85
    };
  }

  // Competition 3-Star 40+ ABS Ping Pong Ball with equatorial mold seam
  function buildPingPongPBR() {
    var w = 512, h = 256;
    var albedoCanvas = makeCanvas(w, h);
    var ctx = albedoCanvas.getContext('2d');
    ctx.fillStyle = '#faf9f5';
    ctx.fillRect(0, 0, w, h);

    // Subtle equatorial mold weld line
    ctx.fillStyle = 'rgba(205, 198, 186, 0.35)';
    ctx.fillRect(0, h * 0.5 - 1, w, 2);

    // Crisp competition stamp ('★★★' + '40+' + 'WINDSIM')
    ctx.save();
    ctx.translate(w * 0.5, h * 0.48);
    ctx.fillStyle = '#c4452b';
    // Draw 3 crisp 5-point stars
    [-26, 0, 26].forEach(function (ox) {
      ctx.beginPath();
      for (var i = 0; i < 10; i += 1) {
        var r = i % 2 === 0 ? 8 : 3.4;
        var a = -Math.PI / 2 + (i * Math.PI) / 5;
        var px = ox + Math.cos(a) * r;
        var py = -22 + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    });
    // Crisp vector '40+'
    ctx.strokeStyle = '#181412';
    ctx.lineWidth = 4.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-16, -2); ctx.lineTo(-27, 14); ctx.lineTo(-10, 14);
    ctx.moveTo(-14, -2); ctx.lineTo(-14, 24);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(4, 11, 9, 13, 0, 0, D.TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(21, 5); ctx.lineTo(21, 17);
    ctx.moveTo(15, 11); ctx.lineTo(27, 11);
    ctx.stroke();
    ctx.restore();

    var height = new Float32Array(w * h);
    for (var y = 0; y < h; y += 1) {
      var weld = Math.exp(-Math.pow((y - h * 0.5) / 1.4, 2)) * 0.25;
      for (var x = 0; x < w; x += 1) {
        height[y * w + x] = 0.55 + weld;
      }
    }
    return {
      map: wrapCanvasTexture(albedoCanvas, true, false),
      normalMap: heightToNormalTexture(height, w, h, 1.4, false),
      roughnessMap: null,
      normalScale: 0.45,
      roughness: 0.46,
      metalness: 0.02,
      envMapIntensity: 0.9
    };
  }

  // ---------------------------------------------------------------------------
  // 3. NON-SPHERICAL AERODYNAMIC OBJECT PBR GENERATORS
  // ---------------------------------------------------------------------------

  // Frisbee — Concentric Rings of Headrick Normal Map + Sporty WindSim Stamp
  function buildFrisbeePBR() {
    var sz = 512;
    var canvas = makeCanvas(sz, sz);
    var ctx = canvas.getContext('2d');
    var height = new Float32Array(sz * sz);
    var rough = new Float32Array(sz * sz);

    // Base vibrant terracotta-orange injection-molded polymer
    var grad = ctx.createRadialGradient(sz * 0.5, sz * 0.5, sz * 0.02, sz * 0.5, sz * 0.5, sz * 0.5);
    grad.addColorStop(0, '#dc5a3c');
    grad.addColorStop(0.76, '#c4452b');
    grad.addColorStop(1, '#9e331e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, sz, sz);

    // Crisp white/ivory graphic rings & directional flight chevrons
    ctx.strokeStyle = 'rgba(255, 250, 245, 0.92)';
    ctx.lineWidth = 10;
    ctx.beginPath(); ctx.arc(sz * 0.5, sz * 0.5, sz * 0.30, 0, D.TAU); ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(sz * 0.5, sz * 0.5, sz * 0.24, 0, D.TAU); ctx.stroke();
    ctx.beginPath(); ctx.arc(sz * 0.5, sz * 0.5, sz * 0.14, 0, D.TAU); ctx.stroke();

    // Radial spin markers so users clearly see disc rotation!
    ctx.fillStyle = '#fffaf5';
    for (var k = 0; k < 4; k += 1) {
      ctx.save();
      ctx.translate(sz * 0.5, sz * 0.5);
      ctx.rotate((k * Math.PI) / 2);
      ctx.fillRect(-5, -sz * 0.29, 10, 24);
      ctx.restore();
    }

    // Rings of Headrick (tactile concentric flight-plate grip ribs at r in [0.64..0.88])
    for (var y = 0; y < sz; y += 1) {
      var dy = (y / sz - 0.5) * 2;
      for (var x = 0; x < sz; x += 1) {
        var dx = (x / sz - 0.5) * 2;
        var r = Math.hypot(dx, dy);
        var hVal = 0.55;
        var rgh = 0.26;
        if (r > 0.62 && r < 0.88) {
          var ring = Math.sin((r - 0.62) * 145);
          hVal += ring * 0.24;
          rgh = 0.34 + (0.5 - ring * 0.5) * 0.14;
        }
        var pi = y * sz + x;
        height[pi] = hVal;
        rough[pi] = rgh;
      }
    }
    return {
      map: wrapCanvasTexture(canvas, true, false),
      normalMap: heightToNormalTexture(height, sz, sz, 2.2, false),
      roughnessMap: roughnessArrayToTexture(rough, sz, sz, false),
      normalScale: 0.75,
      roughness: 1.0,
      metalness: 0.04,
      envMapIntensity: 1.15
    };
  }

  // Tournament Shuttlecock Feathered Skirt (16 overlapping translucent goose-feather plumes + twin binding hoops)
  function buildShuttlecockPBR() {
    var w = 512, h = 256;
    var canvas = makeCanvas(w, h);
    var ctx = canvas.getContext('2d');
    var height = new Float32Array(w * h);
    ctx.clearRect(0, 0, w, h);

    var feathers = 16;
    var step = w / feathers;

    // Draw 16 overlapping feathered plumes (top of canvas = wide open flare y=0, bottom = narrow base y=h)
    for (var pass = 0; pass < 2; pass += 1) {
      for (var i = 0; i < feathers; i += 1) {
        if (i % 2 !== pass) continue;
        var cx = (i + 0.5) * step;
        // Feathered vane shape (top 65% of skirt)
        ctx.save();
        var fgrad = ctx.createLinearGradient(cx, 6, cx, h * 0.72);
        fgrad.addColorStop(0, '#ffffff');
        fgrad.addColorStop(0.7, '#f8f5ec');
        fgrad.addColorStop(1, '#ede6d6');
        ctx.fillStyle = fgrad;
        ctx.beginPath();
        ctx.moveTo(cx, h * 0.70);
        ctx.quadraticCurveTo(cx - step * 0.72, h * 0.38, cx - step * 0.52, 12);
        ctx.quadraticCurveTo(cx, 2, cx + step * 0.52, 12);
        ctx.quadraticCurveTo(cx + step * 0.72, h * 0.38, cx, h * 0.70);
        ctx.closePath();
        ctx.fill();

        // Fine diagonal feather barbs
        ctx.strokeStyle = 'rgba(180, 172, 158, 0.42)';
        ctx.lineWidth = 1.2;
        for (var b = 16; b < h * 0.64; b += 7) {
          var halfW = step * (0.54 - (b / (h * 0.70)) * 0.34);
          ctx.beginPath();
          ctx.moveTo(cx, b + 5); ctx.lineTo(cx - halfW, b);
          ctx.moveTo(cx, b + 5); ctx.lineTo(cx + halfW, b);
          ctx.stroke();
        }
        // Central quill shaft running all the way down to cork base
        ctx.strokeStyle = '#ebe4d4';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(cx, 10);
        ctx.lineTo(cx, h);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Twin stitched white/cream nylon binding hoops (bottom 35% open quill lattice)
    [h * 0.68, h * 0.84].forEach(function (ry) {
      ctx.strokeStyle = '#f5f2ea';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(0, ry);
      ctx.lineTo(w, ry);
      ctx.stroke();
    });

    // Derive subtle barb normal height from luminance
    var idata = ctx.getImageData(0, 0, w, h).data;
    for (var pi = 0; pi < w * h; pi += 1) {
      var a = idata[pi * 4 + 3] / 255;
      var lum = (idata[pi * 4] + idata[pi * 4 + 1] + idata[pi * 4 + 2]) / 765;
      height[pi] = a * lum;
    }

    return {
      map: wrapCanvasTexture(canvas, true, true),
      normalMap: heightToNormalTexture(height, w, h, 2.0, false),
      roughnessMap: null,
      normalScale: 0.75,
      roughness: 0.82,
      metalness: 0.0,
      envMapIntensity: 0.75
    };
  }

  // Umbrella — Alternating Terracotta & Warm Ivory Ripstop Nylon 8-Gore Canopy
  function buildUmbrellaPBR() {
    var sz = 512;
    var canvas = makeCanvas(sz, sz);
    var ctx = canvas.getContext('2d');
    var height = new Float32Array(sz * sz);
    var rough = new Float32Array(sz * sz);

    // SphereGeometry canopy maps u in [0..1] around circumference (8 gores)
    var gores = 8;
    var goreW = sz / gores;
    for (var i = 0; i < gores; i += 1) {
      var x0 = i * goreW;
      var isTerracotta = i % 2 === 0;
      var g = ctx.createLinearGradient(0, 0, 0, sz);
      if (isTerracotta) {
        g.addColorStop(0, '#b83d24');
        g.addColorStop(0.75, '#c4452b');
        g.addColorStop(1, '#9c321d');
      } else {
        g.addColorStop(0, '#f3efe8');
        g.addColorStop(0.75, '#ebe5db');
        g.addColorStop(1, '#dcd4c6');
      }
      ctx.fillStyle = g;
      ctx.fillRect(x0, 0, goreW + 1, sz);

      // Stitched rib seam piping between gores
      ctx.fillStyle = '#2b2420';
      ctx.fillRect(x0 - 2, 0, 4, sz);
    }
    // Crisp dark piping along canopy rim
    ctx.fillStyle = '#241e1b';
    ctx.fillRect(0, sz - 14, sz, 14);

    // Ripstop woven nylon micro-grid height & roughness
    for (var y = 0; y < sz; y += 1) {
      var warp = (y % 6 === 0) ? 0.14 : 0;
      for (var x = 0; x < sz; x += 1) {
        var weft = (x % 6 === 0) ? 0.14 : 0;
        var goreDist = Math.min(x % goreW, goreW - (x % goreW));
        var seamRidge = goreDist < 4 ? (1 - goreDist / 4) * 0.35 : 0;
        var pi = y * sz + x;
        height[pi] = 0.52 + warp + weft + seamRidge;
        rough[pi] = 0.56 + (warp + weft) * 0.4;
      }
    }
    return {
      map: wrapCanvasTexture(canvas, true, true),
      normalMap: heightToNormalTexture(height, sz, sz, 1.8, false),
      roughnessMap: roughnessArrayToTexture(rough, sz, sz, false),
      normalScale: 0.65,
      roughness: 1.0,
      metalness: 0.04,
      envMapIntensity: 0.85
    };
  }

  // Autumn Maple Leaf — Multi-lobed botanical silhouette + branching vein Normal Map
  function buildLeafPBR() {
    var sz = 512;
    var canvas = makeCanvas(sz, sz);
    var ctx = canvas.getContext('2d');
    var height = new Float32Array(sz * sz);
    ctx.clearRect(0, 0, sz, sz);

    // Botanical 5-lobed maple leaf silhouette
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(256, 486); // stem base
    ctx.lineTo(251, 396);
    ctx.lineTo(154, 418);
    ctx.lineTo(168, 368);
    ctx.lineTo(62, 336);
    ctx.lineTo(114, 286);
    ctx.lineTo(44, 232);
    ctx.lineTo(126, 224);
    ctx.lineTo(116, 174);
    ctx.lineTo(188, 210);
    ctx.lineTo(186, 120);
    ctx.lineTo(222, 136);
    ctx.lineTo(256, 36);  // apex
    ctx.lineTo(290, 136);
    ctx.lineTo(326, 120);
    ctx.lineTo(324, 210);
    ctx.lineTo(396, 174);
    ctx.lineTo(386, 224);
    ctx.lineTo(468, 232);
    ctx.lineTo(398, 286);
    ctx.lineTo(450, 336);
    ctx.lineTo(344, 368);
    ctx.lineTo(358, 418);
    ctx.lineTo(261, 396);
    ctx.lineTo(256, 486);
    ctx.closePath();

    var grad = ctx.createRadialGradient(256, 290, 24, 256, 250, 230);
    grad.addColorStop(0, '#eab308');
    grad.addColorStop(0.45, '#d95d26');
    grad.addColorStop(0.82, '#b8351e');
    grad.addColorStop(1, '#7c2116');
    ctx.fillStyle = grad;
    ctx.fill();

    // Clip veins strictly inside the leaf silhouette
    ctx.clip();
    // Subtle dappled organic autumn blotches
    var rng = makeRng(seedFromText('maple-leaf'));
    for (var s = 0; s < 140; s += 1) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(250,204,21,0.12)' : 'rgba(110,24,12,0.12)';
      ctx.beginPath();
      ctx.arc(rng() * sz, rng() * sz, 6 + rng() * 24, 0, D.TAU);
      ctx.fill();
    }

    // Primary & secondary palmate veins
    var mainVeins = [
      [256, 396, 256, 52],
      [256, 388, 72, 238],
      [256, 388, 440, 238],
      [256, 392, 162, 404],
      [256, 392, 350, 404]
    ];
    ctx.lineCap = 'round';
    mainVeins.forEach(function (v, idx) {
      ctx.strokeStyle = idx === 0 ? '#782612' : 'rgba(120,38,18,0.85)';
      ctx.lineWidth = idx === 0 ? 7 : 4.5;
      ctx.beginPath();
      ctx.moveTo(v[0], v[1]);
      ctx.lineTo(v[2], v[3]);
      ctx.stroke();
      // Secondary veinlets branching along each primary vein
      for (var b = 1; b <= 5; b += 1) {
        var t = b / 6;
        var mx = v[0] + (v[2] - v[0]) * t;
        var my = v[1] + (v[3] - v[1]) * t;
        var dx = v[2] - v[0], dy = v[3] - v[1];
        var len = Math.hypot(dx, dy) * 0.22 * (1 - t * 0.5);
        var ang = Math.atan2(dy, dx);
        ctx.strokeStyle = 'rgba(120,38,18,0.45)';
        ctx.lineWidth = 1.8;
        [-0.65, 0.65].forEach(function (da) {
          ctx.beginPath();
          ctx.moveTo(mx, my);
          ctx.lineTo(mx + Math.cos(ang + da) * len, my + Math.sin(ang + da) * len);
          ctx.stroke();
        });
      }
    });
    ctx.restore();

    // Stem stroke
    ctx.strokeStyle = '#6b2a14';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(256, 396);
    ctx.quadraticCurveTo(260, 442, 252, 488);
    ctx.stroke();

    var idata = ctx.getImageData(0, 0, sz, sz).data;
    for (var pi = 0; pi < sz * sz; pi += 1) {
      var a = idata[pi * 4 + 3] / 255;
      var lum = (idata[pi * 4] * 0.3 + idata[pi * 4 + 1] * 0.59 + idata[pi * 4 + 2] * 0.11) / 255;
      height[pi] = a * (0.75 - lum * 0.35);
    }

    return {
      map: wrapCanvasTexture(canvas, true, false),
      normalMap: heightToNormalTexture(height, sz, sz, 2.4, false),
      roughnessMap: null,
      normalScale: 0.85,
      roughness: 0.72,
      metalness: 0.0,
      envMapIntensity: 0.75
    };
  }

  // Asymmetric Bird Flight Feather — Curved tapered rachis + hundreds of fine interlocking barbs
  function buildFeatherPBR() {
    var w = 256, h = 512;
    var canvas = makeCanvas(w, h);
    var ctx = canvas.getContext('2d');
    var height = new Float32Array(w * h);
    ctx.clearRect(0, 0, w, h);

    // Draw hundreds of fine interlocking barbs along curved rachis
    var rng = makeRng(seedFromText('flight-feather'));
    var notches = [0.24, 0.48, 0.67];
    for (var i = 0; i < 240; i += 1) {
      var t = i / 240; // 0 = tip, 1 = calamus base
      if (t > 0.86) continue;
      var y = 24 + t * 440;
      var cx = w * 0.46 + Math.sin(t * Math.PI) * 14;
      // Asymmetric leading (left, narrower) & trailing (right, wider) aerodynamic vane envelope
      var env = Math.sin(Math.pow(t / 0.86, 0.72) * Math.PI);
      var leftW = 46 * env;
      var rightW = 94 * env;

      // Natural splits/notches in vane
      var splitL = 0, splitR = 0;
      notches.forEach(function (n, ni) {
        if (Math.abs(t - n) < 0.014) {
          if (ni % 2 === 0) splitR = 1; else splitL = 1;
        }
      });

      // Natural plumage gradient: dark slate-brown flight tip -> warm barred tawny-buff mid-vane -> soft cream down
      var tipBlend = clamp(1 - t * 2.4, 0, 1);
      var barWave = (t > 0.20 && t < 0.72) ? Math.pow(0.5 + 0.5 * Math.sin(t * 52), 2.5) : 0;
      var midR = 178 - barWave * 68;
      var midG = 148 - barWave * 64;
      var midB = 114 - barWave * 54;
      var downBlend = clamp((t - 0.68) / 0.18, 0, 1);
      var baseR = Math.round((midR * (1 - downBlend) + 232 * downBlend) * (1 - tipBlend) + 46 * tipBlend + (rng() - 0.5) * 12);
      var baseG = Math.round((midG * (1 - downBlend) + 224 * downBlend) * (1 - tipBlend) + 42 * tipBlend + (rng() - 0.5) * 12);
      var baseB = Math.round((midB * (1 - downBlend) + 206 * downBlend) * (1 - tipBlend) + 40 * tipBlend + (rng() - 0.5) * 12);
      ctx.strokeStyle = 'rgb(' + clamp(baseR, 0, 255) + ',' + clamp(baseG, 0, 255) + ',' + clamp(baseB, 0, 255) + ')';
      ctx.lineWidth = t > 0.72 ? 1.4 : 2.3;

      if (!splitL && leftW > 2) {
        ctx.beginPath();
        ctx.moveTo(cx, y);
        ctx.quadraticCurveTo(cx - leftW * 0.55, y - 8, cx - leftW, y - 16 - (rng() - 0.5) * 3);
        ctx.stroke();
      }
      if (!splitR && rightW > 2) {
        ctx.beginPath();
        ctx.moveTo(cx, y);
        ctx.quadraticCurveTo(cx + rightW * 0.55, y - 10, cx + rightW, y - 20 - (rng() - 0.5) * 4);
        ctx.stroke();
      }
    }

    // Tapered glossy ivory central rachis (quill shaft)
    for (var s = 0; s < 120; s += 1) {
      var st = s / 120;
      var sy0 = 24 + st * 472;
      var sy1 = 24 + ((s + 1) / 120) * 472;
      var sx0 = w * 0.46 + Math.sin(st * Math.PI) * 14;
      var sx1 = w * 0.46 + Math.sin(((s + 1) / 120) * Math.PI) * 14;
      ctx.strokeStyle = st > 0.85 ? '#ede7d5' : '#f7f4ec';
      ctx.lineWidth = 1.4 + st * 6.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sx0, sy0);
      ctx.lineTo(sx1, sy1);
      ctx.stroke();
    }

    var idata = ctx.getImageData(0, 0, w, h).data;
    for (var pi = 0; pi < w * h; pi += 1) {
      height[pi] = (idata[pi * 4 + 3] / 255) * ((idata[pi * 4] + idata[pi * 4 + 1] + idata[pi * 4 + 2]) / 765);
    }

    return {
      map: wrapCanvasTexture(canvas, true, false),
      normalMap: heightToNormalTexture(height, w, h, 2.2, false),
      roughnessMap: null,
      normalScale: 0.8,
      roughness: 0.78,
      metalness: 0.0,
      envMapIntensity: 0.75
    };
  }

  // Crumpled Notebook Paper Ball — Paper fibers + light blue college rules + crease AO
  function buildPaperPBR() {
    var sz = 512;
    var canvas = makeCanvas(sz, sz);
    var ctx = canvas.getContext('2d');
    var height = new Float32Array(sz * sz);

    ctx.fillStyle = '#f6f4ee';
    ctx.fillRect(0, 0, sz, sz);
    // Faint horizontal notebook rules
    ctx.strokeStyle = 'rgba(59, 130, 246, 0.24)';
    ctx.lineWidth = 1.6;
    for (var ly = 24; ly < sz; ly += 28) {
      ctx.beginPath();
      ctx.moveTo(0, ly);
      ctx.lineTo(sz, ly);
      ctx.stroke();
    }
    // Red margin rule
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.30)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(76, 0);
    ctx.lineTo(76, sz);
    ctx.stroke();

    // Sharp fold crease darkening + paper fiber grain
    var rng = makeRng(seedFromText('paper-creases'));
    for (var c = 0; c < 28; c += 1) {
      ctx.strokeStyle = 'rgba(120, 114, 102, 0.14)';
      ctx.lineWidth = 1.5 + rng() * 3.0;
      ctx.beginPath();
      ctx.moveTo(rng() * sz, rng() * sz);
      ctx.lineTo(rng() * sz, rng() * sz);
      ctx.stroke();
    }
    for (var i = 0; i < sz * sz; i += 1) {
      height[i] = 0.5 + (rng() - 0.5) * 0.22;
    }

    return {
      map: wrapCanvasTexture(canvas, true, true),
      normalMap: heightToNormalTexture(height, sz, sz, 1.5, true),
      roughnessMap: null,
      normalScale: 0.5,
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.5
    };
  }

  // Real Photoscanned File-Backed Object PBR Sets (crate, brick, cannonball)
  var FILE_OBJECT_SPECS = {
    crate: { diff: 'textures/crate_diff.jpg', nor: 'textures/crate_nor.jpg', rough: 'textures/crate_rough.jpg', normalScale: 1.0, roughness: 0.92, metalness: 0.02, envMapIntensity: 0.7 },
    brick: { diff: 'textures/clay_diff.jpg', nor: 'textures/clay_nor.jpg', rough: 'textures/clay_rough.jpg', normalScale: 1.15, roughness: 0.94, metalness: 0.01, envMapIntensity: 0.55 },
    cannonball: { diff: 'textures/metal_diff.jpg', nor: 'textures/metal_nor.jpg', rough: 'textures/metal_rough.jpg', normalScale: 0.9, roughness: 0.58, metalness: 0.86, envMapIntensity: 1.35 }
  };

  function getObjectPBR(name, baseColor, onLoaded) {
    var key = String(name || 'default') + (FILE_OBJECT_SPECS[name] ? '' : ':' + (baseColor || 0));
    if (_objectPbrCache.has(key)) return _objectPbrCache.get(key);

    var pack = null;
    if (FILE_OBJECT_SPECS[name]) {
      var spec = FILE_OBJECT_SPECS[name];
      pack = {
        map: loadFileTexture(spec.diff, { srgb: true, onLoad: onLoaded }),
        normalMap: loadFileTexture(spec.nor, { srgb: false, onLoad: onLoaded }),
        roughnessMap: loadFileTexture(spec.rough, { srgb: false, onLoad: onLoaded }),
        normalScale: spec.normalScale,
        roughness: spec.roughness,
        metalness: spec.metalness,
        envMapIntensity: spec.envMapIntensity
      };
    } else {
      switch (name) {
        case 'soccer': pack = buildSoccerPBR(); break;
        case 'golf': pack = buildGolfPBR(); break;
        case 'tennis': pack = buildTennisPBR(); break;
        case 'baseball': pack = buildBaseballPBR(); break;
        case 'basketball': pack = buildBasketballPBR(); break;
        case 'cricket': pack = buildCricketPBR(); break;
        case 'volleyball': pack = buildVolleyballPBR(); break;
        case 'rugby': pack = buildRugbyPBR(); break;
        case 'pingpong': pack = buildPingPongPBR(); break;
        case 'frisbee': pack = buildFrisbeePBR(); break;
        case 'shuttlecock': pack = buildShuttlecockPBR(); break;
        case 'umbrella': pack = buildUmbrellaPBR(); break;
        case 'leaf': pack = buildLeafPBR(); break;
        case 'feather': pack = buildFeatherPBR(); break;
        case 'paper': pack = buildPaperPBR(); break;
        default: {
          var sz = 256;
          var canvas = makeCanvas(sz, sz);
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = hex(baseColor || 0x94a3b8);
          ctx.fillRect(0, 0, sz, sz);
          pack = {
            map: wrapCanvasTexture(canvas, true, false),
            normalMap: null,
            roughnessMap: null,
            normalScale: 0.5,
            roughness: 0.65,
            metalness: 0.08,
            envMapIntensity: 0.85
          };
          break;
        }
      }
    }

    _objectPbrCache.set(key, pack);
    return pack;
  }

  function getObjectTexture(name, baseColor) {
    var pack = getObjectPBR(name, baseColor);
    return pack ? pack.map : null;
  }

  function getParticleSpriteTexture() {
    if (_particleSprite) return _particleSprite;
    var canvas = makeCanvas(64, 64);
    var ctx = canvas.getContext('2d');
    var grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.42, 'rgba(255,255,255,0.68)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    _particleSprite = new THREE.CanvasTexture(canvas);
    return _particleSprite;
  }

  root.WindSimTextures = {
    SURFACE_WORLD_TILE: SURFACE_WORLD_TILE,
    GRID_WORLD_TILE: GRID_WORLD_TILE,
    seedFromText: seedFromText,
    makeRng: makeRng,
    rgbFromHex: rgbFromHex,
    mixRgb: mixRgb,
    rgba: rgba,
    init: init,
    dispose: dispose,
    loadFileTexture: loadFileTexture,
    surfaceMaterialProps: surfaceMaterialProps,
    getSurfacePBR: getSurfacePBR,
    getSurfaceTexture: getSurfaceTexture,
    getGridOverlayTexture: getGridOverlayTexture,
    getObjectPBR: getObjectPBR,
    getObjectTexture: getObjectTexture,
    getParticleSpriteTexture: getParticleSpriteTexture
  };
}(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self)));
