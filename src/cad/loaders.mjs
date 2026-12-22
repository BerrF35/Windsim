/**
 * WindSim v3.0 — Unified Industrial Browser CAD & Mesh Loader
 *
 * Supports:
 *   - Native B-Rep CAD: .stp, .step, .igs, .iges, .brep (lazy-loaded occt-import-js WASM worker)
 *   - Mesh formats: .stl, .glb, .gltf, .obj, .ply (Three.js r188 loaders)
 *   - Explicit CAD unit conversion (mm, cm, m, in) without destructive forced rescaling
 *   - Non-destructive AoA (pitch), Yaw, Roll, and Ride-Height / Offset transforms
 */

import { THREE, STLLoader, GLTFLoader, OBJLoader, PLYLoader } from '../render/three-bridge.mjs';

export const UNIT_SCALES_TO_METERS = {
  m: 1.0,
  cm: 0.01,
  mm: 0.001,
  in: 0.0254
};

let occtWorker = null;
let occtReqId = 1;
const occtPending = new Map();

function ensureOcctWorker() {
  if (occtWorker) return occtWorker;
  occtWorker = new Worker(new URL('./occt-worker.mjs', import.meta.url), { type: 'module' });
  occtWorker.onmessage = (e) => {
    const msg = e.data || {};
    const slot = occtPending.get(msg.id);
    if (!slot) return;
    occtPending.delete(msg.id);
    if (msg.ok) slot.resolve(msg);
    else slot.reject(new Error(msg.error || 'OCCT CAD import failed'));
  };
  occtWorker.onerror = (err) => {
    occtPending.forEach((slot) => slot.reject(new Error(err.message || 'OCCT worker error')));
    occtPending.clear();
  };
  return occtWorker;
}

function getOcctBaseUrl() {
  if (typeof location !== 'undefined' && location.pathname.includes('/pages/')) {
    return new URL('../assets/occt/', location.href).href;
  }
  return typeof location !== 'undefined' ? new URL('./assets/occt/', location.href).href : '/assets/occt/';
}

function extractMergedGeometryFromObject3D(obj) {
  obj.updateMatrixWorld(true);
  const posList = [];
  const idxList = [];
  let vOffset = 0;
  const v = new THREE.Vector3();

  obj.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    const g = child.geometry;
    const pos = g.getAttribute('position');
    if (!pos || pos.count < 3) return;
    const mat = child.matrixWorld;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mat);
      posList.push(v.x, v.y, v.z);
    }
    const idx = g.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++) {
        idxList.push(idx.getX(i) + vOffset);
      }
    } else {
      for (let i = 0; i < pos.count; i++) {
        idxList.push(i + vOffset);
      }
    }
    vOffset += pos.count;
  });

  if (posList.length < 9 || idxList.length < 3) {
    throw new Error('Uploaded model contained no valid triangle meshes.');
  }
  return {
    positions: new Float32Array(posList),
    indices: new Uint32Array(idxList)
  };
}

/**
 * Load any supported CAD or mesh File object -> raw unscaled `{ positions, indices, name, ext, rawBounds }`.
 */
export async function loadCADFile(file) {
  if (!file) throw new Error('No file provided.');
  const name = file.name || 'custom_model';
  const ext = (name.split('.').pop() || '').toLowerCase();
  const maxBytes = 80 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(`File exceeds 80 MB browser CAD limit (${(file.size / 1048576).toFixed(1)} MB).`);
  }

  const buffer = await file.arrayBuffer();
  let positions;
  let indices;
  let parts = [];

  if (ext === 'stp' || ext === 'step' || ext === 'igs' || ext === 'iges' || ext === 'brep' || ext === 'brp') {
    const worker = ensureOcctWorker();
    const id = occtReqId++;
    const res = await new Promise((resolve, reject) => {
      occtPending.set(id, { resolve, reject });
      worker.postMessage({ id, ext, buffer, occtBaseUrl: getOcctBaseUrl() }, [buffer]);
    });
    positions = res.positions;
    indices = res.indices;
    parts = res.parts || [];
  } else if (ext === 'stl') {
    const geom = new STLLoader().parse(buffer);
    const pos = geom.getAttribute('position');
    positions = new Float32Array(pos.array);
    indices = new Uint32Array(pos.count);
    for (let i = 0; i < pos.count; i++) indices[i] = i;
  } else if (ext === 'glb' || ext === 'gltf') {
    const gltf = await new Promise((resolve, reject) => {
      new GLTFLoader().parse(buffer, '', resolve, reject);
    });
    const merged = extractMergedGeometryFromObject3D(gltf.scene);
    positions = merged.positions;
    indices = merged.indices;
  } else if (ext === 'obj') {
    const text = new TextDecoder().decode(buffer);
    const group = new OBJLoader().parse(text);
    const merged = extractMergedGeometryFromObject3D(group);
    positions = merged.positions;
    indices = merged.indices;
  } else if (ext === 'ply') {
    const geom = new PLYLoader().parse(buffer);
    const pos = geom.getAttribute('position');
    positions = new Float32Array(pos.array);
    if (geom.getIndex()) {
      indices = new Uint32Array(geom.getIndex().array);
    } else {
      indices = new Uint32Array(pos.count);
      for (let i = 0; i < pos.count; i++) indices[i] = i;
    }
  } else {
    throw new Error(`Unsupported file format ".${ext}". Supported: STEP, IGES, BREP, STL, GLB, GLTF, OBJ, PLY.`);
  }

  // Compute raw bounding box
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  // Center at raw origin horizontally (X, Z) and vertically centered (or bottom-zeroed later via rideHeight)
  const cx = 0.5 * (minX + maxX);
  const cy = 0.5 * (minY + maxY);
  const cz = 0.5 * (minZ + maxZ);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] -= cx;
    positions[i + 1] -= cy;
    positions[i + 2] -= cz;
  }

  const rawDims = [maxX - minX, maxY - minY, maxZ - minZ];
  const maxRaw = Math.max(rawDims[0], rawDims[1], rawDims[2], 1e-6);
  // Intelligent unit auto-detection heuristic (e.g. > 50 raw units is almost certainly mm in CAD)
  const guessedUnit = maxRaw > 50 ? 'mm' : (maxRaw > 12 ? 'cm' : 'm');

  return {
    positions,
    indices,
    parts,
    name: name.replace(/\.[^.]+$/, ''),
    ext,
    rawDims,
    guessedUnit,
    triangleCount: Math.floor(indices.length / 3)
  };
}

/**
 * Apply unit conversion, optional fit-to-tunnel scaling, AoA (pitch around Z),
 * Yaw (around Y), Roll (around X), and Ride Height / Vertical placement cleanly
 * without mutating the source geometry.
 */
export function transformMeshData(rawMesh, transformOpts = {}, domainSize = [8, 4, 4]) {
  const {
    unit = 'm',
    fitToTunnel = false,
    fitFraction = 0.36,
    scaleMultiplier = 1.0,
    aoaDeg = 0,
    yawDeg = 0,
    rollDeg = 0,
    groundMounted = false,
    rideHeightM = 0.0,
    offsetX = 0,
    offsetY = 0,
    offsetZ = 0
  } = transformOpts;

  const src = rawMesh.positions;
  const n = src.length;
  const out = new Float32Array(n);

  // Measure unrotated raw size
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i += 3) {
    const x = src[i], y = src[i + 1], z = src[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const cx = 0.5 * (minX + maxX);
  const cy = groundMounted ? minY : 0.5 * (minY + maxY);
  const cz = 0.5 * (minZ + maxZ);

  let scale = (UNIT_SCALES_TO_METERS[unit] || 1.0) * scaleMultiplier;
  if (fitToTunnel) {
    const rawMax = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-6);
    const minDom = Math.min(domainSize[0] * 0.55, domainSize[1], domainSize[2]);
    scale = (minDom * fitFraction) / rawMax;
  }

  // Build rotation matrix: Roll (X) -> Pitch/AoA (-Z so positive AoA raises -X leading edge) -> Yaw (Y)
  const rx = (rollDeg * Math.PI) / 180;
  const rz = (-aoaDeg * Math.PI) / 180;
  const ry = (yawDeg * Math.PI) / 180;

  const cX = Math.cos(rx), sX = Math.sin(rx);
  const cY = Math.cos(ry), sY = Math.sin(ry);
  const cZ = Math.cos(rz), sZ = Math.sin(rz);

  let tMinX = Infinity, tMinY = Infinity, tMinZ = Infinity;
  let tMaxX = -Infinity, tMaxY = -Infinity, tMaxZ = -Infinity;

  for (let i = 0; i < n; i += 3) {
    let x = (src[i] - cx) * scale;
    let y = (src[i + 1] - cy) * scale;
    let z = (src[i + 2] - cz) * scale;

    // Roll (X)
    const y1 = y * cX - z * sX;
    const z1 = y * sX + z * cX;
    y = y1; z = z1;

    // AoA Pitch (-Z)
    const x2 = x * cZ - y * sZ;
    const y2 = x * sZ + y * cZ;
    x = x2; y = y2;

    // Yaw (Y)
    const x3 = x * cY + z * sY;
    const z3 = -x * sY + z * cY;
    x = x3; z = z3;

    out[i] = x;
    out[i + 1] = y;
    out[i + 2] = z;

    if (x < tMinX) tMinX = x; if (x > tMaxX) tMaxX = x;
    if (y < tMinY) tMinY = y; if (y > tMaxY) tMaxY = y;
    if (z < tMinZ) tMinZ = z; if (z > tMaxZ) tMaxZ = z;
  }

  // Final translation: place cleanly inside tunnel (ground-mounted sits at y = -domainY/2 + rideHeightM)
  const finalYShift = groundMounted
    ? (-domainSize[1] * 0.5 + rideHeightM - tMinY) + offsetY
    : offsetY;

  for (let i = 0; i < n; i += 3) {
    out[i] += offsetX;
    out[i + 1] += finalYShift;
    out[i + 2] += offsetZ;
  }

  const dims = [tMaxX - tMinX, tMaxY - tMinY, tMaxZ - tMinZ];
  const unrotatedDims = [(maxX - minX) * scale, (maxY - minY) * scale, (maxZ - minZ) * scale];

  return {
    positions: out,
    indices: rawMesh.indices,
    bounds: {
      min: [tMinX + offsetX, tMinY + finalYShift, tMinZ + offsetZ],
      max: [tMaxX + offsetX, tMaxY + finalYShift, tMaxZ + offsetZ],
      dims,
      unrotatedDims,
      center: [
        0.5 * (tMinX + tMaxX) + offsetX,
        0.5 * (tMinY + tMaxY) + finalYShift,
        0.5 * (tMinZ + tMaxZ) + offsetZ
      ]
    },
    meta: {
      ...(rawMesh.meta || {}),
      appliedScale: scale,
      aoaDeg,
      yawDeg,
      rollDeg,
      rideHeightM,
      // Preserve true unrotated geometric chord for airfoils (fixes v2 rotated-chord bug!)
      charLengthPhys: (rawMesh.meta && rawMesh.meta.chord)
        ? rawMesh.meta.chord * scale
        : Math.max(unrotatedDims[0], 0.05)
    }
  };
}
