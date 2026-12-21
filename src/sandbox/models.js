(function (root) {
  'use strict';

  var D = root.WindSimData;
  var T = root.WindSimTextures;
  var U = root.WindSimUtils;

  var _gltfCache = new Map();
  var _gltfErrorShown = false;

  function assetUrl(name) {
    if (U && typeof U.assetUrl === 'function') return U.assetUrl(name);
    var pathname = (typeof location === 'object' && location && location.pathname) || '';
    return (pathname.indexOf('/pages/') !== -1 ? '../assets/' : './assets/') + String(name || '').replace(/^\/+/, '');
  }

  function objectMaterial(def, extra, onLoaded) {
    var options = extra || {};
    var key = def.texture || def.label.toLowerCase();
    var pbr = T.getObjectPBR ? T.getObjectPBR(key, def.col, onLoaded) : { map: T.getObjectTexture(key, def.col) };

    var matParams = {
      color: options.color != null ? options.color : 0xffffff,
      map: pbr.map || null,
      roughness: options.roughness != null ? options.roughness : (pbr.roughness != null ? pbr.roughness : 0.65),
      metalness: options.metalness != null ? options.metalness : (pbr.metalness != null ? pbr.metalness : 0.06),
      envMapIntensity: options.envMapIntensity != null ? options.envMapIntensity : (pbr.envMapIntensity != null ? pbr.envMapIntensity : 0.95),
      transparent: !!options.transparent,
      alphaTest: options.alphaTest != null ? options.alphaTest : 0,
      side: options.side != null ? options.side : THREE.FrontSide,
      flatShading: !!options.flatShading
    };
    if (pbr.normalMap) {
      matParams.normalMap = pbr.normalMap;
      var ns = options.normalScale != null ? options.normalScale : (pbr.normalScale != null ? pbr.normalScale : 0.85);
      matParams.normalScale = new THREE.Vector2(ns, ns);
    }
    if (pbr.roughnessMap) {
      matParams.roughnessMap = pbr.roughnessMap;
    }

    return new THREE.MeshStandardMaterial(matParams);
  }

  // Organic curved leaf / feather camber + gentle midrib cupping
  function buildOrganicBladeGeometry(isLeaf) {
    var geo = new THREE.PlaneGeometry(1, 1, 16, 24);
    var pos = geo.attributes.position;
    for (var i = 0; i < pos.count; i += 1) {
      var x = pos.getX(i); // [-0.5, 0.5]
      var y = pos.getY(i); // [-0.5, 0.5]
      var z;
      if (isLeaf) {
        // Gentle V-cupping along midrib + slight natural tip arch & organic twist
        var cup = Math.abs(x) * 0.14;
        var arch = Math.cos(y * Math.PI) * 0.08;
        var twist = x * y * 0.10;
        z = cup + arch + twist;
      } else {
        // Graceful longitudinal feather arch + slight vane camber
        var bend = Math.sin((y + 0.5) * Math.PI) * 0.11;
        var camber = -x * x * 0.14;
        z = bend + camber;
      }
      pos.setZ(i, z);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  }

  // Crumpled paper ball — sharp multi-octave folded crease facets
  function buildCrumpledPaperGeometry() {
    var geo = new THREE.IcosahedronGeometry(0.5, 3);
    var pos = geo.attributes.position;
    for (var i = 0; i < pos.count; i += 1) {
      var x = pos.getX(i);
      var y = pos.getY(i);
      var z = pos.getZ(i);
      var len = Math.hypot(x, y, z) || 1;
      var nx = x / len, ny = y / len, nz = z / len;
      var fold1 = Math.abs(Math.sin(nx * 5.2 + ny * 3.8 - nz * 4.4));
      var fold2 = Math.abs(Math.cos(ny * 8.6 - nz * 6.3 + nx * 5.7));
      var fold3 = Math.sin(nz * 13.1 + nx * 11.4 + ny * 9.2);
      var r = 0.42 + fold1 * 0.085 + fold2 * 0.045 + fold3 * 0.018;
      pos.setXYZ(i, nx * r, ny * r, nz * r);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  }

  // True Aerodynamic Frisbee LatheGeometry (domed flight plate + thick rolled rim + hollow underside)
  function buildFrisbeeGeometry() {
    var profile = [
      new THREE.Vector2(0.000, 0.50),
      new THREE.Vector2(0.140, 0.49),
      new THREE.Vector2(0.280, 0.45),
      new THREE.Vector2(0.390, 0.36),
      new THREE.Vector2(0.455, 0.22),
      new THREE.Vector2(0.492, 0.02),
      new THREE.Vector2(0.500, -0.20),
      new THREE.Vector2(0.486, -0.42),
      new THREE.Vector2(0.458, -0.50),
      new THREE.Vector2(0.425, -0.48),
      new THREE.Vector2(0.415, -0.16),
      new THREE.Vector2(0.370, 0.10),
      new THREE.Vector2(0.240, 0.22),
      new THREE.Vector2(0.000, 0.26)
    ];
    var geo = new THREE.LatheGeometry(profile, 48);
    // Planar top-down UVs so concentric Rings of Headrick & graphics map cleanly from above
    var pos = geo.attributes.position;
    var uv = geo.attributes.uv;
    for (var i = 0; i < pos.count; i += 1) {
      uv.setXY(i, pos.getX(i) + 0.5, pos.getZ(i) + 0.5);
    }
    uv.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  }

  // Multi-Part 3D Beveled Timber-Framed Shipping Crate (fits strictly in [-0.5, +0.5]^3)
  function buildCrateGroup(def, onLoaded) {
    var group = new THREE.Group();
    var woodMat = objectMaterial(def, null, onLoaded);
    var railMat = objectMaterial(def, { color: 0xe6d6c3, roughness: 0.88 }, onLoaded);
    var nailMat = new THREE.MeshStandardMaterial({ color: 0x26292e, roughness: 0.45, metalness: 0.82 });

    // Recessed slatted inner cargo box
    var core = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.88, 0.88), woodMat);
    group.add(core);

    // 12 raised perimeter timber frame rails
    var t = 0.08;
    var edgeOffset = 0.5 - t * 0.5;
    var xRailGeo = new THREE.BoxGeometry(1.0, t, t);
    var yRailGeo = new THREE.BoxGeometry(t, 1.0 - t * 2, t);
    var zRailGeo = new THREE.BoxGeometry(t, t, 1.0 - t * 2);

    [-edgeOffset, edgeOffset].forEach(function (a) {
      [-edgeOffset, edgeOffset].forEach(function (b) {
        var rx = new THREE.Mesh(xRailGeo, railMat);
        rx.position.set(0, a, b);
        group.add(rx);

        var ry = new THREE.Mesh(yRailGeo, railMat);
        ry.position.set(a, 0, b);
        group.add(ry);

        var rz = new THREE.Mesh(zRailGeo, railMat);
        rz.position.set(a, b, 0);
        group.add(rz);
      });
    });

    // 6 diagonal brace beams across each face (slightly recessed inside outer rails)
    var diagLen = Math.SQRT2 * 0.84;
    var diagGeo = new THREE.BoxGeometry(diagLen, 0.068, 0.036);
    var faces = [
      { pos: [0, 0, 0.455], rot: [0, 0, Math.PI / 4] },
      { pos: [0, 0, -0.455], rot: [0, 0, -Math.PI / 4] },
      { pos: [0.455, 0, 0], rot: [0, Math.PI / 2, Math.PI / 4] },
      { pos: [-0.455, 0, 0], rot: [0, Math.PI / 2, -Math.PI / 4] },
      { pos: [0, 0.455, 0], rot: [Math.PI / 2, 0, Math.PI / 4] },
      { pos: [0, -0.455, 0], rot: [Math.PI / 2, 0, -Math.PI / 4] }
    ];
    faces.forEach(function (f) {
      var brace = new THREE.Mesh(diagGeo, railMat);
      brace.position.set(f.pos[0], f.pos[1], f.pos[2]);
      brace.rotation.set(f.rot[0], f.rot[1], f.rot[2]);
      group.add(brace);
    });

    // 8 dark forged-steel corner bracket caps
    var cornerGeo = new THREE.BoxGeometry(0.095, 0.095, 0.095);
    [-0.456, 0.456].forEach(function (cx) {
      [-0.456, 0.456].forEach(function (cy) {
        [-0.456, 0.456].forEach(function (cz) {
          var cap = new THREE.Mesh(cornerGeo, nailMat);
          cap.position.set(cx, cy, cz);
          group.add(cap);
        });
      });
    });

    return group;
  }

  // Chamfered Clay Brick with Authentic Recessed Top Kiln Frog (fits strictly in [-0.5, +0.5]^3)
  function buildBrickGroup(def, onLoaded) {
    var group = new THREE.Group();
    var clayMat = objectMaterial(def, null, onLoaded);
    var frogMat = objectMaterial(def, { color: 0x6b2513, roughness: 0.99 }, onLoaded);
    var rimShadowMat = objectMaterial(def, { color: 0x87321b, roughness: 0.97 }, onLoaded);

    var bevel = 0.045;
    var w = 1.0 - bevel * 2;
    var d = 1.0 - bevel * 2;
    var h = 1.0 - bevel * 2;
    var shape = new THREE.Shape();
    var hw = w * 0.5, hd = d * 0.5, r = 0.03;
    shape.moveTo(-hw + r, -hd);
    shape.lineTo(hw - r, -hd);
    shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
    shape.lineTo(hw, hd - r);
    shape.quadraticCurveTo(hw, hd, hw - r, hd);
    shape.lineTo(-hw + r, hd);
    shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
    shape.lineTo(-hw, -hd + r);
    shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);

    var geo = new THREE.ExtrudeGeometry(shape, {
      depth: h,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 3,
      curveSegments: 6
    });
    geo.rotateX(-Math.PI / 2);
    geo.center();

    // Box-project UVs cleanly across all 6 faces so clay pores never stretch
    var pos = geo.attributes.position;
    var norm = geo.attributes.normal;
    var uv = geo.attributes.uv;
    for (var i = 0; i < pos.count; i += 1) {
      var x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      var nx = Math.abs(norm.getX(i)), ny = Math.abs(norm.getY(i)), nz = Math.abs(norm.getZ(i));
      if (ny >= nx && ny >= nz) uv.setXY(i, x + 0.5, z + 0.5);
      else if (nx >= ny && nx >= nz) uv.setXY(i, z + 0.5, y + 0.5);
      else uv.setXY(i, x + 0.5, y + 0.5);
    }
    uv.needsUpdate = true;

    var body = new THREE.Mesh(geo, clayMat);
    group.add(body);

    // Authentic flush kiln "frog" cavity indentation on top face (dark recessed bed + chamfered inner lip)
    var frogRim = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.008, 0.44), rimShadowMat);
    frogRim.position.y = 0.497;
    var frog = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.009, 0.36), frogMat);
    frog.position.y = 0.498;
    group.add(frogRim, frog);

    return group;
  }

  // 8-Gore Scalloped Ribbed Umbrella with Steel Spreaders & Turned Wood J-Handle
  function buildUmbrellaGroup(def, onLoaded) {
    var group = new THREE.Group();
    var canopyGeo = new THREE.SphereGeometry(0.5, 48, 18, 0, D.TAU, 0, Math.PI * 0.56);
    var pos = canopyGeo.attributes.position;
    var gores = 8;
    for (var i = 0; i < pos.count; i += 1) {
      var x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      var r = Math.hypot(x, z);
      if (r > 0.001) {
        var ang = Math.atan2(z, x);
        // Tensioned fabric pulls slightly inward between the 8 radial ribs and arches gently at the rim
        var phase = Math.abs(Math.sin(ang * gores * 0.5)); // 0 on rib, 1 at mid-gore
        var radialFactor = 1.0 - phase * 0.045 * (r / 0.5);
        var rimArch = phase * 0.032 * Math.pow(r / 0.5, 2.2);
        pos.setXYZ(i, x * radialFactor, y + rimArch, z * radialFactor);
      }
    }
    pos.needsUpdate = true;
    canopyGeo.computeVertexNormals();

    var canopy = new THREE.Mesh(canopyGeo, objectMaterial(def, { side: THREE.DoubleSide }, onLoaded));
    canopy.position.y = 0.17;
    canopy.scale.y = 0.62;
    group.add(canopy);

    // Brushed metal shaft, tip ferrule & sliding runner
    var metalMat = new THREE.MeshStandardMaterial({ color: 0xb8c0ca, roughness: 0.30, metalness: 0.82 });
    var darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x2d333b, roughness: 0.42, metalness: 0.78 });
    var woodHandleMat = new THREE.MeshStandardMaterial({ color: 0x6b4322, roughness: 0.58, metalness: 0.04 });

    var shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.88, 14), metalMat);
    shaft.position.y = 0.01;
    group.add(shaft);

    // Pointed top tip ferrule
    var tip = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.09, 12), metalMat);
    tip.position.y = 0.485;
    group.add(tip);

    // Interior sliding runner collar + 8 dark steel spreader ribs
    var runner = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.06, 14), darkSteelMat);
    runner.position.y = 0.14;
    group.add(runner);

    var strutGeo = new THREE.CylinderGeometry(0.005, 0.005, 0.34, 6);
    for (var s = 0; s < gores; s += 1) {
      var a = (s / gores) * D.TAU;
      var strut = new THREE.Mesh(strutGeo, darkSteelMat);
      strut.position.set(Math.cos(a) * 0.16, 0.22, Math.sin(a) * 0.16);
      strut.rotation.z = -Math.cos(a) * 1.10;
      strut.rotation.x = Math.sin(a) * 1.10;
      group.add(strut);
    }

    // Turned wooden J-hook handle at bottom
    var handleCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.05, 14), woodHandleMat);
    handleCollar.position.y = -0.39;
    var hook = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.021, 10, 24, Math.PI), woodHandleMat);
    hook.rotation.z = Math.PI;
    hook.position.set(0.068, -0.415, 0);
    var handleCap = new THREE.Mesh(new THREE.SphereGeometry(0.021, 10, 10), woodHandleMat);
    handleCap.position.set(0.136, -0.415, 0);
    group.add(handleCollar, hook, handleCap);

    return group;
  }

  // Multi-Part Tournament Badminton Shuttlecock (cork dome + leather collar + band + 16 feathered plumes + binding rings)
  function buildShuttlecockGroup(def, onLoaded) {
    var group = new THREE.Group();

    // Natural rounded cork dome
    var corkMat = new THREE.MeshStandardMaterial({ color: 0xc99a5c, roughness: 0.86, metalness: 0.0 });
    var leatherCollarMat = new THREE.MeshStandardMaterial({ color: 0xf6f4ee, roughness: 0.54, metalness: 0.02 });
    var bandMat = new THREE.MeshStandardMaterial({ color: 0xc4452b, roughness: 0.42, metalness: 0.12 });
    var threadMat = new THREE.MeshStandardMaterial({ color: 0xf4efe4, roughness: 0.78, metalness: 0.0 });

    var cork = new THREE.Mesh(new THREE.SphereGeometry(0.165, 24, 18), corkMat);
    cork.scale.y = 0.85;
    cork.position.y = -0.36;
    group.add(cork);

    // White PU leather collar wrap over upper cork + terracotta tournament stripe
    var collar = new THREE.Mesh(new THREE.CylinderGeometry(0.168, 0.156, 0.10, 24), leatherCollarMat);
    collar.position.y = -0.27;
    var band = new THREE.Mesh(new THREE.CylinderGeometry(0.172, 0.171, 0.036, 24), bandMat);
    band.position.y = -0.22;
    group.add(collar, band);

    // Translucent 16-feather overlapping skirt cone (wide flare at +Y, narrow quill cage at -Y)
    var skirt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.50, 0.168, 0.72, 32, 1, true),
      objectMaterial(def, { alphaTest: 0.32, side: THREE.DoubleSide }, onLoaded)
    );
    skirt.position.y = 0.14;
    group.add(skirt);

    // Twin 3D nylon thread binding rings around the open quill cage
    var hoopLow = new THREE.Mesh(new THREE.TorusGeometry(0.225, 0.008, 8, 32), threadMat);
    hoopLow.rotation.x = Math.PI * 0.5;
    hoopLow.position.y = -0.10;
    var hoopMid = new THREE.Mesh(new THREE.TorusGeometry(0.285, 0.008, 8, 32), threadMat);
    hoopMid.rotation.x = Math.PI * 0.5;
    hoopMid.position.y = 0.02;
    group.add(hoopLow, hoopMid);

    return group;
  }

  function loadGltfTemplate(url) {
    if (_gltfCache.has(url)) return _gltfCache.get(url);

    var promise = new Promise(function (resolve, reject) {
      if (typeof THREE === 'undefined' || !THREE.GLTFLoader) {
        reject(new Error('GLTFLoader unavailable'));
        return;
      }
      new THREE.GLTFLoader().load(
        url,
        function (gltf) {
          var template = gltf.scene;
          var box = new THREE.Box3().setFromObject(template);
          var size = new THREE.Vector3();
          var center = new THREE.Vector3();
          box.getSize(size);
          box.getCenter(center);

          var maxDim = Math.max(size.x, size.y, size.z);
          if (maxDim > 0) {
            var invScale = 1.0 / maxDim;
            template.scale.setScalar(invScale);
            template.position.sub(center.clone().multiplyScalar(invScale));
          }

          template.traverse(function (child) {
            if (child.isMesh) {
              child.castShadow = true;
              child.receiveShadow = true;
              child.userData = Object.assign(child.userData || {}, { sharedGltfResource: true });
              if (child.material) {
                var mats = Array.isArray(child.material) ? child.material : [child.material];
                mats.forEach(function (m) {
                  m.envMapIntensity = 1.35;
                  m.needsUpdate = true;
                });
              }
            }
          });
          resolve(template);
        },
        undefined,
        function (err) {
          _gltfCache.delete(url);
          reject(err || new Error('Failed to load GLTF asset'));
        }
      );
    });

    _gltfCache.set(url, promise);
    return promise;
  }

  function disposeMaterialTextures(mat) {
    if (!mat) return;
    var slots = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'envMap'];
    for (var i = 0; i < slots.length; i += 1) {
      var tex = mat[slots[i]];
      if (tex && (!tex.userData || !tex.userData.cachedTexture) && typeof tex.dispose === 'function') {
        tex.dispose();
      }
    }
  }

  function disposeNodeResources(node, disposeShared) {
    if (!node) return;
    var disposedGeos = new Set();
    var disposedMats = new Set();
    node.traverse(function (child) {
      if (child.userData && child.userData.sharedGltfResource && !disposeShared) return;
      if (child.geometry && !disposedGeos.has(child.geometry) && typeof child.geometry.dispose === 'function') {
        disposedGeos.add(child.geometry);
        child.geometry.dispose();
      }
      if (child.material) {
        var mats = Array.isArray(child.material) ? child.material : [child.material];
        for (var i = 0; i < mats.length; i += 1) {
          var mat = mats[i];
          if (!mat || disposedMats.has(mat)) continue;
          disposedMats.add(mat);
          disposeMaterialTextures(mat);
          if (typeof mat.dispose === 'function') mat.dispose();
        }
      }
    });
  }

  function buildObjectVisual(def, onLoaded) {
    var rootGroup = new THREE.Group();
    rootGroup.userData.disposed = false;
    var mesh = null;

    switch (def.shape) {
      case 'sphere':
      case 'ellipsoid':
        mesh = new THREE.Mesh(new THREE.SphereGeometry(0.5, 48, 36), objectMaterial(def, null, onLoaded));
        break;
      case 'paperball':
        mesh = new THREE.Mesh(buildCrumpledPaperGeometry(), objectMaterial(def, { flatShading: true }, onLoaded));
        break;
      case 'disc':
        mesh = new THREE.Mesh(buildFrisbeeGeometry(), objectMaterial(def, null, onLoaded));
        break;
      case 'box':
        rootGroup.add(buildCrateGroup(def, onLoaded));
        break;
      case 'brick':
        rootGroup.add(buildBrickGroup(def, onLoaded));
        break;
      case 'leaf':
      case 'feather':
        mesh = new THREE.Mesh(
          buildOrganicBladeGeometry(def.shape === 'leaf'),
          objectMaterial(def, { alphaTest: 0.30, side: THREE.DoubleSide }, onLoaded)
        );
        break;
      case 'umbrella':
        rootGroup.add(buildUmbrellaGroup(def, onLoaded));
        break;
      case 'shuttlecock':
        rootGroup.add(buildShuttlecockGroup(def, onLoaded));
        break;
      case 'gltf': {
        var placeholder = new THREE.Mesh(
          new THREE.BoxGeometry(0.75, 0.75, 0.75),
          new THREE.MeshStandardMaterial({ color: def.col || 0x8a94a0, wireframe: true })
        );
        rootGroup.add(placeholder);
        var url = assetUrl(def.modelFile);
        loadGltfTemplate(url).then(function (template) {
          if (rootGroup.userData.disposed) return;
          var clone = template.clone();
          rootGroup.remove(placeholder);
          disposeNodeResources(placeholder, false);
          rootGroup.add(clone);
          if (onLoaded) onLoaded();
        }).catch(function () {
          if (rootGroup.userData.disposed) return;
          rootGroup.remove(placeholder);
          disposeNodeResources(placeholder, false);
          var fallback = new THREE.Mesh(
            new THREE.IcosahedronGeometry(0.45, 1),
            new THREE.MeshStandardMaterial({ color: def.col || 0x909090, roughness: 0.45, metalness: 0.35 })
          );
          fallback.castShadow = true;
          fallback.receiveShadow = true;
          rootGroup.add(fallback);
          if (!_gltfErrorShown) {
            _gltfErrorShown = true;
            if (U && typeof U.showToast === 'function') {
              U.showToast('Could not load 3D helmet asset; using geometric proxy.', 'warn');
            }
          }
          if (onLoaded) onLoaded();
        });
        break;
      }
      default:
        mesh = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 24), objectMaterial(def, null, onLoaded));
        break;
    }

    if (mesh) rootGroup.add(mesh);
    if (def.shape === 'leaf' || def.shape === 'feather') {
      var zBendScale = Math.max(def.dims[0], def.dims[1]) * 0.25;
      rootGroup.scale.set(def.dims[0], def.dims[1], zBendScale);
    } else {
      rootGroup.scale.set(def.dims[0], def.dims[1], def.dims[2]);
    }

    rootGroup.traverse(function (child) {
      if (!child.isMesh) return;
      child.castShadow = true;
      child.receiveShadow = true;
    });
    return rootGroup;
  }

  function disposeObjectVisual(node) {
    if (!node) return;
    node.userData.disposed = true;
    disposeNodeResources(node, false);
  }

  function disposeCache() {
    _gltfCache.forEach(function (promise) {
      if (promise && typeof promise.then === 'function') {
        promise.then(function (template) {
          disposeNodeResources(template, true);
        }).catch(function () {});
      }
    });
    _gltfCache.clear();
  }

  root.WindSimModels = {
    buildObjectVisual: buildObjectVisual,
    disposeObjectVisual: disposeObjectVisual,
    disposeCache: disposeCache
  };
}(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self)));
