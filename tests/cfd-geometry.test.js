'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const G = require('../src/cfd/geometry.js');
const C = require('../src/cfd/coefficients.js');

function makeBoxMeshArrays(hx, hy, hz, cx = 0, cy = 0, cz = 0) {
  const positions = new Float32Array([
    cx - hx, cy - hy, cz - hz,
    cx + hx, cy - hy, cz - hz,
    cx + hx, cy + hy, cz - hz,
    cx - hx, cy + hy, cz - hz,
    cx - hx, cy - hy, cz + hz,
    cx + hx, cy - hy, cz + hz,
    cx + hx, cy + hy, cz + hz,
    cx - hx, cy + hy, cz + hz
  ]);
  // Outward CCW winding
  const indices = new Int32Array([
    0, 2, 1, 0, 3, 2, // -Z
    4, 5, 6, 4, 6, 7, // +Z
    0, 1, 5, 0, 5, 4, // -Y
    2, 3, 7, 2, 7, 6, // +Y
    0, 4, 7, 0, 7, 3, // -X
    1, 2, 6, 1, 6, 5  // +X
  ]);
  return { positions, indices };
}

function makeSphereMeshArrays(radius, latBands = 24, lonBands = 32) {
  const positions = [];
  const indices = [];
  for (let lat = 0; lat <= latBands; lat++) {
    const theta = (lat * Math.PI) / latBands;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    for (let lon = 0; lon <= lonBands; lon++) {
      const phi = (lon * 2 * Math.PI) / lonBands;
      positions.push(
        radius * Math.cos(phi) * sinT,
        radius * cosT,
        radius * Math.sin(phi) * sinT
      );
    }
  }
  const stride = lonBands + 1;
  for (let lat = 0; lat < latBands; lat++) {
    for (let lon = 0; lon < lonBands; lon++) {
      const a = lat * stride + lon;
      const b = a + stride;
      // Outward CCW winding
      indices.push(a, a + 1, b);
      indices.push(b, a + 1, b + 1);
    }
  }
  return {
    positions: new Float32Array(positions),
    indices: new Int32Array(indices)
  };
}

test('WindSimGeometry: -0 coordinate key normalization welds +0/-0 cleanly', () => {
  const { positions, indices } = makeBoxMeshArrays(0.5, 0.5, 0.5);
  // Duplicate vertex 0 with -0 coordinates and reference it in a face
  const posWithNegZero = new Float32Array(positions.length + 3);
  posWithNegZero.set(positions);
  posWithNegZero[positions.length] = -0.5;
  posWithNegZero[positions.length + 1] = -0.5;
  posWithNegZero[positions.length + 2] = -0.5;

  // Test explicit -0 vs +0 on a plane-aligned box centered at (0.5, 0.5, 0.5)
  const box = makeBoxMeshArrays(0.5, 0.5, 0.5, 0.5, 0.5, 0.5);
  const dupPos = new Float32Array(box.positions.length + 3);
  dupPos.set(box.positions);
  dupPos[box.positions.length] = -0;
  dupPos[box.positions.length + 1] = -0;
  dupPos[box.positions.length + 2] = -0;

  const dupIdx = new Int32Array(box.indices);
  dupIdx[0] = 8; // replace vertex 0 (+0,+0,+0) in first triangle with (-0,-0,-0)

  const mesh = new G.TriMesh(dupPos, dupIdx);
  const report = mesh.validate();
  assert.equal(report.success, true);
  assert.equal(report.vertCount, 8, 'Expected +0 and -0 vertices to weld into 8 unique vertices');
  assert.equal(report.openEdges, 0, 'Welded -0/+0 box must have 0 open edges');
});

test('WindSimGeometry: AABB-scaled vertex welding adapts across tiny and large scales', () => {
  const smallBox = makeBoxMeshArrays(0.005, 0.005, 0.005); // 10 mm cube
  const smallMesh = new G.TriMesh(smallBox.positions, smallBox.indices);
  assert.equal(smallMesh.validate().success, true);
  assert.equal(smallMesh.numTriangles, 12);

  const largeBox = makeBoxMeshArrays(50, 50, 50); // 100 m cube
  const largeMesh = new G.TriMesh(largeBox.positions, largeBox.indices);
  assert.ok(largeMesh.weldEpsilon > smallMesh.weldEpsilon, 'weldEpsilon must scale with AABB diagonal');

  // Near-duplicate vertex within the same AABB-scaled weld bin should weld cleanly
  const noisyPos = new Float32Array(largeBox.positions.length + 3);
  noisyPos.set(largeBox.positions);
  noisyPos[largeBox.positions.length] = largeBox.positions[0] + largeMesh.weldEpsilon * 0.01;
  noisyPos[largeBox.positions.length + 1] = largeBox.positions[1];
  noisyPos[largeBox.positions.length + 2] = largeBox.positions[2];
  const noisyIdx = new Int32Array(largeBox.indices);
  noisyIdx[0] = 8;
  const weldedLarge = new G.TriMesh(noisyPos, noisyIdx);
  assert.equal(weldedLarge.validate().openEdges, 0);
});

test('WindSimGeometry: degenerate triangle resilience filters collapsed triangles without rejecting valid mesh', () => {
  const box = makeBoxMeshArrays(0.5, 0.5, 0.5);
  // Append 2 degenerate triangles (repeated vertex & collinear)
  const pos = new Float32Array(box.positions.length + 9);
  pos.set(box.positions);
  pos.set([0, 0, 0, 0.1, 0, 0, 0.2, 0, 0], box.positions.length);
  const idx = new Int32Array(box.indices.length + 6);
  idx.set(box.indices);
  idx.set([0, 0, 1, 8, 9, 10], box.indices.length);

  const mesh = new G.TriMesh(pos, idx);
  const report = mesh.validate();
  assert.equal(report.success, true);
  assert.equal(report.filteredDegenerate, 2);
  assert.equal(report.triCount, 12);
  assert.ok(report.warnings.some((w) => w.includes('degenerate')));
});

test('WindSimGeometry: negative-volume mesh auto-flips winding and voxelizes solid', async () => {
  const box = makeBoxMeshArrays(0.5, 0.5, 0.5);
  // Invert every triangle's winding
  const invertedIdx = new Int32Array(box.indices.length);
  for (let i = 0; i < box.indices.length; i += 3) {
    invertedIdx[i] = box.indices[i];
    invertedIdx[i + 1] = box.indices[i + 2];
    invertedIdx[i + 2] = box.indices[i + 1];
  }

  const mesh = new G.TriMesh(box.positions, invertedIdx);
  const report = mesh.validate();
  assert.equal(report.success, true);
  assert.equal(mesh.flippedNormals, true);
  assert.ok(Math.abs(report.volume - 1.0) < 1e-6);
  assert.ok(report.warnings.some((w) => w.includes('auto-flipped')));

  const voxelizer = new G.Voxelizer(mesh, [24, 24, 24], { min: [-2, -2, -2], max: [2, 2, 2] });
  const mask = await voxelizer.voxelize({ sync: true });
  let interiorCount = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 2) interiorCount++;
  }
  assert.ok(interiorCount > 0, 'Auto-flipped box must produce enclosed interior (mask === 2) cells');
});

test('WindSimGeometry: BVH intersectAABB accuracy', () => {
  const { positions, indices } = makeSphereMeshArrays(0.6, 16, 24);
  const mesh = new G.TriMesh(positions, indices);
  const bvh = new G.BVH(mesh);

  let hitCount = 0;
  bvh.intersectAABB(0.45, -0.2, -0.2, 0.75, 0.2, 0.2, () => { hitCount++; });
  assert.ok(hitCount > 0, 'BVH must report triangles intersecting sphere surface region');

  let missCount = 0;
  bvh.intersectAABB(1.5, 1.5, 1.5, 2.5, 2.5, 2.5, () => { missCount++; });
  assert.equal(missCount, 0, 'BVH must return 0 triangles outside sphere AABB');
});

test('WindSimGeometry: O(N) exterior BFS Voxelizer 64^3 sphere timing (< 1000ms) and frontal area accuracy', async () => {
  const radius = 0.6;
  const { positions, indices } = makeSphereMeshArrays(radius, 24, 32);
  const mesh = new G.TriMesh(positions, indices);
  const report = mesh.validate();
  assert.equal(report.success, true);

  const res = [64, 64, 64];
  const gridAABB = { min: [-3, -3, -3], max: [3, 3, 3] };
  const voxelizer = new G.Voxelizer(mesh, res, gridAABB);

  const t0 = performance.now();
  const mask = await voxelizer.voxelize({ sync: true });
  const elapsed = performance.now() - t0;

  assert.ok(elapsed < 1000, `64^3 sphere voxelization took ${elapsed.toFixed(1)}ms (expected < 1000ms)`);

  let surface = 0;
  let interior = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 1) surface++;
    else if (mask[i] === 2) interior++;
  }
  assert.ok(surface > 0 && interior > 0, '64^3 sphere must contain both surface and interior solid cells');

  const meta = C.CoefficientCalculator.computeGeometryMetadata(mask, res, [6, 6, 6], '+x', 'sphere');
  const analyticalArea = Math.PI * radius * radius;
  const relErr = Math.abs(meta.area - analyticalArea) / analyticalArea;
  assert.ok(relErr < 0.15, `Voxelized sphere frontal area ${meta.area.toFixed(4)} vs analytical ${analyticalArea.toFixed(4)} (err=${(relErr * 100).toFixed(1)}%)`);
});

test('WindSimGeometry: generateHash() produces deterministic 64-char SHA-256 including pure-JS fallback', async () => {
  const box = makeBoxMeshArrays(0.5, 0.5, 0.5);
  const mesh = new G.TriMesh(box.positions, box.indices);
  const voxelizer = new G.Voxelizer(mesh, [16, 16, 16], { min: [-2, -2, -2], max: [2, 2, 2] });
  const mask = await voxelizer.voxelize({ sync: true });

  const meta = { res: [16, 16, 16], dir: '+x' };
  const hashSubtle = await voxelizer.generateHash(mask, meta);
  assert.match(hashSubtle, /^[0-9a-f]{64}$/);

  // Force fallback by temporarily removing crypto.subtle via Object.defineProperty or testing digestSha256Hex
  const origCryptoDesc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  let hashFallback;
  try {
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
    hashFallback = await voxelizer.generateHash(mask, meta);
  } finally {
    if (origCryptoDesc) Object.defineProperty(globalThis, 'crypto', origCryptoDesc);
  }
  assert.match(hashFallback, /^[0-9a-f]{64}$/);
  assert.equal(hashFallback, hashSubtle, 'Pure-JS SHA-256 fallback must match WebCrypto SHA-256');
});
