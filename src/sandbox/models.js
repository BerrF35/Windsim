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

  function objectMaterial(def, extra) {
    var options = extra || {};
    var key = def.texture || def.label.toLowerCase();
    var profile = {
      cannonball: { roughness: 0.34, metalness: 0.72 },
      crate: { roughness: 0.92, metalness: 0.02 },
      brick: { roughness: 0.98, metalness: 0.01 },
      frisbee: { roughness: 0.38, metalness: 0.04 },
      paper: { roughness: 0.94, metalness: 0.0 },
      leaf: { roughness: 0.96, metalness: 0.0 },
      feather: { roughness: 0.98, metalness: 0.0 },
      umbrella: { roughness: 0.74, metalness: 0.02 },
      shuttlecock: { roughness: 0.88, metalness: 0.0 }
    }[key] || {};

    var tex = T.getObjectTexture(key, def.col);
    if (tex) tex.userData = Object.assign(tex.userData || {}, { cachedTexture: true });

    return new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex,
      roughness: options.roughness != null ? options.roughness : (profile.roughness != null ? profile.roughness : 0.70),
      metalness: options.metalness != null ? options.metalness : (profile.metalness != null ? profile.metalness : 0.08),
      transparent: !!options.transparent,
      alphaTest: options.alphaTest != null ? options.alphaTest : 0,
      side: options.side != null ? options.side : THREE.FrontSide
    });
  }

  function bendPlane(geometry, amount) {
    var pos = geometry.attributes.position;
    for (var i = 0; i < pos.count; i += 1) {
      var x = pos.getX(i);
      var y = pos.getY(i);
      pos.setZ(i, Math.sin(x * Math.PI) * amount + Math.cos(y * Math.PI * 0.5) * amount * 0.25);
    }
    pos.needsUpdate = true;
    geometry.computeVertexNormals();
    return geometry;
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
                  m.envMapIntensity = 1.2;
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
    node.traverse(function (child) {
      if (child.userData && child.userData.sharedGltfResource && !disposeShared) return;
      if (child.geometry && typeof child.geometry.dispose === 'function') {
        child.geometry.dispose();
      }
      if (child.material) {
        var mats = Array.isArray(child.material) ? child.material : [child.material];
        for (var i = 0; i < mats.length; i += 1) {
          var mat = mats[i];
          if (!mat) continue;
          disposeMaterialTextures(mat);
          if (typeof mat.dispose === 'function') mat.dispose();
        }
      }
    });
  }

  function buildObjectVisual(def) {
    var rootGroup = new THREE.Group();
    rootGroup.userData.disposed = false;
    var mesh = null;

    switch (def.shape) {
      case 'sphere':
      case 'ellipsoid':
        mesh = new THREE.Mesh(new THREE.SphereGeometry(0.5, 40, 40), objectMaterial(def));
        break;
      case 'paperball':
        mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.5, 2), objectMaterial(def));
        break;
      case 'disc':
        mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 40, 1), objectMaterial(def));
        break;
      case 'box':
      case 'brick':
        mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), objectMaterial(def));
        break;
      case 'leaf':
      case 'feather':
        mesh = new THREE.Mesh(
          bendPlane(new THREE.PlaneGeometry(1, 1, 10, 16), def.shape === 'leaf' ? 0.08 : 0.05),
          objectMaterial(def, { transparent: true, alphaTest: 0.1, side: THREE.DoubleSide })
        );
        break;
      case 'umbrella': {
        var canopy = new THREE.Mesh(
          new THREE.SphereGeometry(0.5, 30, 18, 0, D.TAU, 0, Math.PI * 0.58),
          objectMaterial(def, { side: THREE.DoubleSide })
        );
        canopy.position.y = 0.175;
        canopy.scale.y = 0.65;
        var shaft = new THREE.Mesh(
          new THREE.CylinderGeometry(0.025, 0.025, 0.85, 12),
          new THREE.MeshStandardMaterial({ color: 0x6b4a24, roughness: 0.82 })
        );
        shaft.position.y = -0.025;
        var hook = new THREE.Mesh(
          new THREE.TorusGeometry(0.075, 0.018, 8, 24, Math.PI),
          new THREE.MeshStandardMaterial({ color: 0x6b4a24, roughness: 0.84 })
        );
        hook.rotation.z = Math.PI * 0.5;
        hook.position.set(0, -0.425, 0.05);
        rootGroup.add(canopy, shaft, hook);
        break;
      }
      case 'shuttlecock': {
        var cork = new THREE.Mesh(
          new THREE.SphereGeometry(0.18, 20, 20),
          new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.76 })
        );
        cork.scale.y = 0.8;
        cork.position.y = -0.35;
        // Wide flare at top (+Y, radiusTop=0.5), narrow tail meeting cork (-Y, radiusBottom=0.16)
        var skirt = new THREE.Mesh(
          new THREE.CylinderGeometry(0.5, 0.16, 0.94, 18, 1, true),
          objectMaterial(def, { side: THREE.DoubleSide })
        );
        skirt.position.y = 0.03;
        rootGroup.add(skirt, cork);
        break;
      }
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
        });
        break;
      }
      default:
        mesh = new THREE.Mesh(new THREE.SphereGeometry(0.5, 24, 24), objectMaterial(def));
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
