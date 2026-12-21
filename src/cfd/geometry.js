(function (root) {
    'use strict';

    const EPS = {
        VOLUME: 1e-9,
        SAT: 1e-12,
        DEDUP: 1e-8,
        WINDING: 0.5,
        DET: 1e-15
    };

    function normalizeZero(v) {
        return v === 0 ? 0 : v;
    }

    /**
     * Pure-JS SHA-256 fallback for environments without crypto.subtle (e.g., file:// or non-secure HTTP).
     */
    const SHA256_K = new Uint32Array([
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ]);

    function sha256Fallback(bytes) {
        const len = bytes.length;
        const bitLenHi = Math.floor((len * 8) / 0x100000000);
        const bitLenLo = (len * 8) >>> 0;
        const paddedLen = ((len + 9 + 63) >> 6) << 6;
        const padded = new Uint8Array(paddedLen);
        padded.set(bytes);
        padded[len] = 0x80;
        const view = new DataView(padded.buffer);
        view.setUint32(paddedLen - 8, bitLenHi, false);
        view.setUint32(paddedLen - 4, bitLenLo, false);

        const H = new Uint32Array([
            0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
            0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
        ]);
        const W = new Uint32Array(64);
        const rotr = (n, x) => (x >>> n) | (x << (32 - n));

        for (let offset = 0; offset < paddedLen; offset += 64) {
            for (let i = 0; i < 16; i++) {
                W[i] = view.getUint32(offset + i * 4, false);
            }
            for (let i = 16; i < 64; i++) {
                const s0 = rotr(7, W[i - 15]) ^ rotr(18, W[i - 15]) ^ (W[i - 15] >>> 3);
                const s1 = rotr(17, W[i - 2]) ^ rotr(19, W[i - 2]) ^ (W[i - 2] >>> 10);
                W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
            }
            let a = H[0], b = H[1], c = H[2], d = H[3];
            let e = H[4], f = H[5], g = H[6], h = H[7];
            for (let i = 0; i < 64; i++) {
                const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
                const ch = (e & f) ^ ((~e) & g);
                const temp1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
                const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
                const maj = (a & b) ^ (a & c) ^ (b & c);
                const temp2 = (S0 + maj) >>> 0;
                h = g; g = f; f = e; e = (d + temp1) >>> 0;
                d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
            }
            H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
            H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
            H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
            H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
        }
        let hex = '';
        for (let i = 0; i < 8; i++) {
            hex += H[i].toString(16).padStart(8, '0');
        }
        return hex;
    }

    async function digestSha256Hex(bytes) {
        if (root.crypto && root.crypto.subtle && typeof root.crypto.subtle.digest === 'function') {
            try {
                const hashBuffer = await root.crypto.subtle.digest('SHA-256', bytes);
                return Array.from(new Uint8Array(hashBuffer))
                    .map((b) => b.toString(16).padStart(2, '0'))
                    .join('');
            } catch (_err) {
                return sha256Fallback(bytes);
            }
        }
        return sha256Fallback(bytes);
    }

    /**
     * TriMesh handles raw geometry data, AABB-scaled vertex welding,
     * degenerate triangle filtering, and manifold/volume validation.
     */
    class TriMesh {
        constructor(positions, indices) {
            this.hasNonFinite = false;
            this.filteredDegenerateCount = 0;
            this.flippedNormals = false;

            const rawPos = positions || new Float32Array(0);
            const rawIdx = indices || new Int32Array(0);

            // Pre-compute raw AABB to scale vertex-welding epsilon cleanly across mm/m models
            const rawMin = [Infinity, Infinity, Infinity];
            const rawMax = [-Infinity, -Infinity, -Infinity];
            for (let i = 0; i + 2 < rawPos.length; i += 3) {
                const x = rawPos[i], y = rawPos[i + 1], z = rawPos[i + 2];
                if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
                    this.hasNonFinite = true;
                    continue;
                }
                if (x < rawMin[0]) rawMin[0] = x;
                if (y < rawMin[1]) rawMin[1] = y;
                if (z < rawMin[2]) rawMin[2] = z;
                if (x > rawMax[0]) rawMax[0] = x;
                if (y > rawMax[1]) rawMax[1] = y;
                if (z > rawMax[2]) rawMax[2] = z;
            }

            const diag = Number.isFinite(rawMin[0])
                ? Math.hypot(rawMax[0] - rawMin[0], rawMax[1] - rawMin[1], rawMax[2] - rawMin[2])
                : 1.0;
            const weldEps = Math.max(EPS.DEDUP, diag * 1e-5);
            const invWeld = 1.0 / weldEps;
            const degTol2 = Math.pow(Math.max(EPS.SAT, diag * 1e-9), 2);

            const weldedPos = [];
            const posMap = new Map();
            const weldedIndices = [];

            const getWeldedIdx = (rawVertIdx) => {
                const base = rawVertIdx * 3;
                let x = rawPos[base];
                let y = rawPos[base + 1];
                let z = rawPos[base + 2];
                if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
                    this.hasNonFinite = true;
                    x = 0; y = 0; z = 0;
                }
                x = normalizeZero(x);
                y = normalizeZero(y);
                z = normalizeZero(z);

                const qx = Math.round(x * invWeld) || 0;
                const qy = Math.round(y * invWeld) || 0;
                const qz = Math.round(z * invWeld) || 0;
                const key = `${qx}_${qy}_${qz}`;

                const existing = posMap.get(key);
                if (existing !== undefined) {
                    return existing;
                }
                const newIdx = weldedPos.length / 3;
                weldedPos.push(x, y, z);
                posMap.set(key, newIdx);
                return newIdx;
            };

            for (let i = 0; i + 2 < rawIdx.length; i += 3) {
                const a = getWeldedIdx(rawIdx[i]);
                const b = getWeldedIdx(rawIdx[i + 1]);
                const c = getWeldedIdx(rawIdx[i + 2]);
                if (a === b || b === c || a === c) {
                    this.filteredDegenerateCount++;
                    continue;
                }
                const ax = weldedPos[a * 3], ay = weldedPos[a * 3 + 1], az = weldedPos[a * 3 + 2];
                const d1x = weldedPos[b * 3] - ax, d1y = weldedPos[b * 3 + 1] - ay, d1z = weldedPos[b * 3 + 2] - az;
                const d2x = weldedPos[c * 3] - ax, d2y = weldedPos[c * 3 + 1] - ay, d2z = weldedPos[c * 3 + 2] - az;
                const cx = d1y * d2z - d1z * d2y;
                const cy = d1z * d2x - d1x * d2z;
                const cz = d1x * d2y - d1y * d2x;
                if (cx * cx + cy * cy + cz * cz < degTol2) {
                    this.filteredDegenerateCount++;
                    continue;
                }
                weldedIndices.push(a, b, c);
            }

            this.positions = new Float64Array(weldedPos);
            this.indices = new Int32Array(weldedIndices);
            this.numTriangles = this.indices.length / 3;
            this.weldEpsilon = weldEps;
            this.aabb = {
                min: [Infinity, Infinity, Infinity],
                max: [-Infinity, -Infinity, -Infinity]
            };
            this.calculateAABB();
        }

        calculateAABB() {
            const min = [Infinity, Infinity, Infinity];
            const max = [-Infinity, -Infinity, -Infinity];
            for (let i = 0; i < this.positions.length; i += 3) {
                const x = this.positions[i];
                const y = this.positions[i + 1];
                const z = this.positions[i + 2];
                if (x < min[0]) min[0] = x;
                if (y < min[1]) min[1] = y;
                if (z < min[2]) min[2] = z;
                if (x > max[0]) max[0] = x;
                if (y > max[1]) max[1] = y;
                if (z > max[2]) max[2] = z;
            }
            this.aabb.min = min;
            this.aabb.max = max;
        }

        computeSignedVolume() {
            let totalVol = 0;
            const pos = this.positions;
            const idx = this.indices;
            for (let i = 0; i < idx.length; i += 3) {
                const i0 = idx[i] * 3;
                const i1 = idx[i + 1] * 3;
                const i2 = idx[i + 2] * 3;
                const x1 = pos[i0], y1 = pos[i0 + 1], z1 = pos[i0 + 2];
                const x2 = pos[i1], y2 = pos[i1 + 1], z2 = pos[i1 + 2];
                const x3 = pos[i2], y3 = pos[i2 + 1], z3 = pos[i2 + 2];
                totalVol += (x1 * (y2 * z3 - y3 * z2) - y1 * (x2 * z3 - x3 * z2) + z1 * (x2 * y3 - x3 * y2)) / 6.0;
            }
            return totalVol;
        }

        flipWinding() {
            const idx = this.indices;
            for (let i = 0; i < idx.length; i += 3) {
                const tmp = idx[i + 1];
                idx[i + 1] = idx[i + 2];
                idx[i + 2] = tmp;
            }
            this.flippedNormals = true;
        }

        /**
         * Validates the mesh for CFD voxelization.
         */
        validate() {
            const results = {
                success: true,
                volume: 0,
                openEdges: 0,
                nonManifoldEdges: 0,
                inconsistentWinding: 0,
                filteredDegenerate: this.filteredDegenerateCount,
                warnings: [],
                errors: [],
                triCount: this.numTriangles,
                vertCount: this.positions.length / 3
            };

            if (this.hasNonFinite) {
                results.errors.push('Invalid vertex data: NaN or Infinity detected.');
                results.success = false;
                return results;
            }
            for (let i = 0; i < this.positions.length; i++) {
                if (!Number.isFinite(this.positions[i])) {
                    results.errors.push('Invalid vertex data: NaN or Infinity detected.');
                    results.success = false;
                    return results;
                }
            }
            if (this.numTriangles === 0) {
                results.errors.push('Mesh contains zero valid triangles after filtering.');
                results.success = false;
                return results;
            }
            if (this.filteredDegenerateCount > 0) {
                results.warnings.push(`Filtered ${this.filteredDegenerateCount} degenerate CAD triangles.`);
            }

            let totalVol = this.computeSignedVolume();
            if (Math.abs(totalVol) < EPS.VOLUME) {
                results.volume = totalVol;
                results.errors.push(`Zero-volume mesh detected (V=${totalVol.toExponential(4)}). Rejected.`);
                results.success = false;
                return results;
            }
            if (totalVol < 0) {
                this.flipWinding();
                totalVol = -totalVol;
                results.warnings.push('Negative-volume mesh detected (inverted normals); winding auto-flipped.');
            }
            results.volume = totalVol;

            let openEdges = 0;
            let nonManifoldEdges = 0;
            let inconsistentWinding = 0;
            let badNormals = 0;
            const edgeOrientations = new Map();

            for (let i = 0; i < this.indices.length; i += 3) {
                const i0 = this.indices[i], i1 = this.indices[i + 1], i2 = this.indices[i + 2];
                const d1x = this.positions[i1 * 3] - this.positions[i0 * 3];
                const d1y = this.positions[i1 * 3 + 1] - this.positions[i0 * 3 + 1];
                const d1z = this.positions[i1 * 3 + 2] - this.positions[i0 * 3 + 2];
                const d2x = this.positions[i2 * 3] - this.positions[i0 * 3];
                const d2y = this.positions[i2 * 3 + 1] - this.positions[i0 * 3 + 1];
                const d2z = this.positions[i2 * 3 + 2] - this.positions[i0 * 3 + 2];
                const cx = d1y * d2z - d1z * d2y;
                const cy = d1z * d2x - d1x * d2z;
                const cz = d1x * d2y - d1y * d2x;
                if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)) badNormals++;

                const edges = [[i0, i1], [i1, i2], [i2, i0]];
                for (let e = 0; e < 3; e++) {
                    const u = edges[e][0], v = edges[e][1];
                    const key = u < v ? `${u}_${v}` : `${v}_${u}`;
                    let list = edgeOrientations.get(key);
                    if (!list) {
                        list = [];
                        edgeOrientations.set(key, list);
                    }
                    list.push(u < v ? 1 : -1);
                }
            }

            edgeOrientations.forEach((dirs) => {
                if (dirs.length === 1) openEdges++;
                else if (dirs.length > 2) nonManifoldEdges++;
                else if (dirs[0] === dirs[1]) inconsistentWinding++;
            });

            results.openEdges = openEdges;
            results.nonManifoldEdges = nonManifoldEdges;
            results.inconsistentWinding = inconsistentWinding;

            if (openEdges > 0) results.warnings.push(`Open boundaries detected: ${openEdges} edges have only one incident face.`);
            if (nonManifoldEdges > 0) results.warnings.push(`Non-manifold geometry detected: ${nonManifoldEdges} edges have more than two incident faces.`);
            if (inconsistentWinding > 0) results.warnings.push(`Inconsistent winding detected on ${inconsistentWinding} shared edges.`);
            if (badNormals > 0) results.warnings.push(`Suspicious normals detected on ${badNormals} triangles.`);

            return results;
        }

        isDegenerate(v0, v1, v2) {
            const d10 = [v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]];
            const d20 = [v2[0] - v0[0], v2[1] - v0[1], v2[2] - v0[2]];
            const cx = d10[1] * d20[2] - d10[2] * d20[1];
            const cy = d10[2] * d20[0] - d10[0] * d20[2];
            const cz = d10[0] * d20[1] - d10[1] * d20[0];
            return (cx * cx + cy * cy + cz * cz) < EPS.SAT * EPS.SAT;
        }
    }

    /**
     * Flat Int32Array BVH with in-place partitioning and bounded depth.
     */
    class BVH {
        constructor(mesh) {
            this.mesh = mesh;
            const n = mesh.numTriangles;
            this.triOrder = new Int32Array(n);
            this.triBounds = new Float64Array(n * 6);
            this.triCentroids = new Float64Array(n * 3);

            const pos = mesh.positions;
            const idx = mesh.indices;
            for (let t = 0; t < n; t++) {
                this.triOrder[t] = t;
                const i0 = idx[t * 3] * 3;
                const i1 = idx[t * 3 + 1] * 3;
                const i2 = idx[t * 3 + 2] * 3;

                const x0 = pos[i0], y0 = pos[i0 + 1], z0 = pos[i0 + 2];
                const x1 = pos[i1], y1 = pos[i1 + 1], z1 = pos[i1 + 2];
                const x2 = pos[i2], y2 = pos[i2 + 1], z2 = pos[i2 + 2];

                const b = t * 6;
                this.triBounds[b] = Math.min(x0, x1, x2);
                this.triBounds[b + 1] = Math.min(y0, y1, y2);
                this.triBounds[b + 2] = Math.min(z0, z1, z2);
                this.triBounds[b + 3] = Math.max(x0, x1, x2);
                this.triBounds[b + 4] = Math.max(y0, y1, y2);
                this.triBounds[b + 5] = Math.max(z0, z1, z2);

                const c = t * 3;
                this.triCentroids[c] = (x0 + x1 + x2) / 3;
                this.triCentroids[c + 1] = (y0 + y1 + y2) / 3;
                this.triCentroids[c + 2] = (z0 + z1 + z2) / 3;
            }

            this.nodes = [];
            if (n > 0) {
                this.rootIdx = this._buildNode(0, n, 0);
            } else {
                this.rootIdx = -1;
            }
        }

        _buildNode(start, end, depth) {
            let minX = Infinity, minY = Infinity, minZ = Infinity;
            let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
            let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity;
            let cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity;

            for (let k = start; k < end; k++) {
                const t = this.triOrder[k];
                const b = t * 6;
                if (this.triBounds[b] < minX) minX = this.triBounds[b];
                if (this.triBounds[b + 1] < minY) minY = this.triBounds[b + 1];
                if (this.triBounds[b + 2] < minZ) minZ = this.triBounds[b + 2];
                if (this.triBounds[b + 3] > maxX) maxX = this.triBounds[b + 3];
                if (this.triBounds[b + 4] > maxY) maxY = this.triBounds[b + 4];
                if (this.triBounds[b + 5] > maxZ) maxZ = this.triBounds[b + 5];

                const c = t * 3;
                const cx = this.triCentroids[c];
                const cy = this.triCentroids[c + 1];
                const cz = this.triCentroids[c + 2];
                if (cx < cMinX) cMinX = cx;
                if (cy < cMinY) cMinY = cy;
                if (cz < cMinZ) cMinZ = cz;
                if (cx > cMaxX) cMaxX = cx;
                if (cy > cMaxY) cMaxY = cy;
                if (cz > cMaxZ) cMaxZ = cz;
            }

            const nodeIdx = this.nodes.length;
            const node = {
                minX, minY, minZ, maxX, maxY, maxZ,
                start,
                end,
                left: -1,
                right: -1
            };
            this.nodes.push(node);

            const count = end - start;
            if (count <= 4 || depth >= 32) {
                return nodeIdx;
            }

            const ex = cMaxX - cMinX;
            const ey = cMaxY - cMinY;
            const ez = cMaxZ - cMinZ;
            let splitAxis = 0;
            if (ey > ex && ey >= ez) splitAxis = 1;
            else if (ez > ex && ez > ey) splitAxis = 2;

            const cSpan = splitAxis === 0 ? ex : (splitAxis === 1 ? ey : ez);
            if (cSpan <= 1e-12) {
                return nodeIdx;
            }

            const pivot = 0.5 * (
                splitAxis === 0 ? (cMinX + cMaxX) :
                (splitAxis === 1 ? (cMinY + cMaxY) : (cMinZ + cMaxZ))
            );

            // In-place Hoare-like partition on this.triOrder[start..end)
            let i = start;
            let j = end - 1;
            while (i <= j) {
                const ti = this.triOrder[i];
                if (this.triCentroids[ti * 3 + splitAxis] < pivot) {
                    i++;
                } else {
                    const tj = this.triOrder[j];
                    this.triOrder[i] = tj;
                    this.triOrder[j] = ti;
                    j--;
                }
            }

            let mid = i;
            if (mid <= start || mid >= end) {
                mid = (start + end) >> 1;
            }

            node.left = this._buildNode(start, mid, depth + 1);
            node.right = this._buildNode(mid, end, depth + 1);
            return nodeIdx;
        }

        intersectAABB(minX, minY, minZ, maxX, maxY, maxZ, callback) {
            if (this.rootIdx < 0) return;
            const stack = [this.rootIdx];
            while (stack.length > 0) {
                const node = this.nodes[stack.pop()];
                if (minX > node.maxX || maxX < node.minX ||
                    minY > node.maxY || maxY < node.minY ||
                    minZ > node.maxZ || maxZ < node.minZ) {
                    continue;
                }
                if (node.left === -1) {
                    for (let k = node.start; k < node.end; k++) {
                        if (callback(this.triOrder[k]) === true) return;
                    }
                } else {
                    stack.push(node.right, node.left);
                }
            }
        }
    }

    /**
     * Voxelizer implements BVH-accelerated SAT surface voxelization and
     * O(N) 6-connected exterior BFS flood-fill for interior solid tagging.
     */
    class Voxelizer {
        constructor(mesh, resolution, gridAABB) {
            this.mesh = mesh;
            this.res = resolution;
            this.gridAABB = gridAABB;
            this.voxelSize = [
                (gridAABB.max[0] - gridAABB.min[0]) / resolution[0],
                (gridAABB.max[1] - gridAABB.min[1]) / resolution[1],
                (gridAABB.max[2] - gridAABB.min[2]) / resolution[2]
            ];
            this.bvh = new BVH(mesh);
        }

        async voxelize(options = {}) {
            const [nx, ny, nz] = this.res;
            const total = nx * ny * nz;
            const mask = new Uint8Array(total); // 0: FLUID, 1: SURFACE, 2: INTERIOR
            const minX = this.gridAABB.min[0];
            const minY = this.gridAABB.min[1];
            const minZ = this.gridAABB.min[2];
            const vx = this.voxelSize[0];
            const vy = this.voxelSize[1];
            const vz = this.voxelSize[2];
            const yieldEvery = options.sync ? 0 : (options.yieldEvery || 4096);
            let processed = 0;

            // Pass 1: Surface voxelization (z -> y -> x cache-friendly order)
            const aabbMinX = this.mesh.aabb.min[0];
            const aabbMaxX = this.mesh.aabb.max[0];
            const aabbMinY = this.mesh.aabb.min[1];
            const aabbMaxY = this.mesh.aabb.max[1];
            const aabbMinZ = this.mesh.aabb.min[2];
            const aabbMaxZ = this.mesh.aabb.max[2];

            const kStart = Math.max(0, Math.floor((aabbMinZ - minZ) / vz));
            const kEnd = Math.min(nz - 1, Math.floor((aabbMaxZ - minZ) / vz));
            const jStart = Math.max(0, Math.floor((aabbMinY - minY) / vy));
            const jEnd = Math.min(ny - 1, Math.floor((aabbMaxY - minY) / vy));
            const iStart = Math.max(0, Math.floor((aabbMinX - minX) / vx));
            const iEnd = Math.min(nx - 1, Math.floor((aabbMaxX - minX) / vx));

            for (let k = kStart; k <= kEnd; k++) {
                const z0 = minZ + k * vz;
                const z1 = z0 + vz;
                for (let j = jStart; j <= jEnd; j++) {
                    const y0 = minY + j * vy;
                    const y1 = y0 + vy;
                    const rowOffset = nx * (j + ny * k);
                    for (let i = iStart; i <= iEnd; i++) {
                        const x0 = minX + i * vx;
                        const x1 = x0 + vx;
                        let isSurface = false;
                        this.bvh.intersectAABB(x0, y0, z0, x1, y1, z1, (triIdx) => {
                            if (this.testTriangleAABBCoords(triIdx, x0, y0, z0, x1, y1, z1)) {
                                isSurface = true;
                                return true;
                            }
                            return false;
                        });
                        if (isSurface) {
                            mask[i + rowOffset] = 1;
                        }
                        if (yieldEvery > 0 && (++processed % yieldEvery === 0)) {
                            await new Promise((r) => setTimeout(r, 0));
                        }
                    }
                }
            }

            // Check if geometry touches any domain boundary face
            let boundaryClipped = false;
            for (let k = 0; k < nz && !boundaryClipped; k++) {
                for (let j = 0; j < ny && !boundaryClipped; j++) {
                    if (mask[nx * (j + ny * k)] === 1 || mask[(nx - 1) + nx * (j + ny * k)] === 1) {
                        boundaryClipped = true;
                    }
                }
            }
            for (let k = 0; k < nz && !boundaryClipped; k++) {
                for (let i = 0; i < nx && !boundaryClipped; i++) {
                    if (mask[i + nx * (ny * k)] === 1 || mask[i + nx * ((ny - 1) + ny * k)] === 1) {
                        boundaryClipped = true;
                    }
                }
            }
            for (let j = 0; j < ny && !boundaryClipped; j++) {
                for (let i = 0; i < nx && !boundaryClipped; i++) {
                    if (mask[i + nx * j] === 1 || mask[i + nx * (j + ny * (nz - 1))] === 1) {
                        boundaryClipped = true;
                    }
                }
            }

            // Pass 2: O(N) 6-connected exterior BFS flood-fill from domain boundary seeds
            const visited = new Uint8Array(total);
            const queue = new Int32Array(total);
            let head = 0;
            let tail = 0;

            const trySeedBoundary = (i, j, k) => {
                const idx = i + nx * (j + ny * k);
                if (mask[idx] !== 0 || visited[idx]) return;
                if (boundaryClipped) {
                    const cx = minX + (i + 0.5) * vx;
                    const cy = minY + (j + 0.5) * vy;
                    const cz = minZ + (k + 0.5) * vz;
                    if (Math.abs(this.calculateWindingNumber([cx, cy, cz])) > EPS.WINDING) {
                        mask[idx] = 2;
                        return;
                    }
                }
                visited[idx] = 1;
                queue[tail++] = idx;
            };

            for (let k = 0; k < nz; k++) {
                for (let j = 0; j < ny; j++) {
                    trySeedBoundary(0, j, k);
                    if (nx > 1) trySeedBoundary(nx - 1, j, k);
                }
            }
            for (let k = 0; k < nz; k++) {
                for (let i = 1; i < nx - 1; i++) {
                    trySeedBoundary(i, 0, k);
                    if (ny > 1) trySeedBoundary(i, ny - 1, k);
                }
            }
            for (let j = 1; j < ny - 1; j++) {
                for (let i = 1; i < nx - 1; i++) {
                    trySeedBoundary(i, j, 0);
                    if (nz > 1) trySeedBoundary(i, j, nz - 1);
                }
            }

            const strideY = nx;
            const strideZ = nx * ny;
            while (head < tail) {
                const curr = queue[head++];
                const k = Math.floor(curr / strideZ);
                const rem = curr - k * strideZ;
                const j = Math.floor(rem / strideY);
                const i = rem - j * strideY;

                if (i > 0) {
                    const n = curr - 1;
                    if (mask[n] === 0 && !visited[n]) { visited[n] = 1; queue[tail++] = n; }
                }
                if (i + 1 < nx) {
                    const n = curr + 1;
                    if (mask[n] === 0 && !visited[n]) { visited[n] = 1; queue[tail++] = n; }
                }
                if (j > 0) {
                    const n = curr - strideY;
                    if (mask[n] === 0 && !visited[n]) { visited[n] = 1; queue[tail++] = n; }
                }
                if (j + 1 < ny) {
                    const n = curr + strideY;
                    if (mask[n] === 0 && !visited[n]) { visited[n] = 1; queue[tail++] = n; }
                }
                if (k > 0) {
                    const n = curr - strideZ;
                    if (mask[n] === 0 && !visited[n]) { visited[n] = 1; queue[tail++] = n; }
                }
                if (k + 1 < nz) {
                    const n = curr + strideZ;
                    if (mask[n] === 0 && !visited[n]) { visited[n] = 1; queue[tail++] = n; }
                }

                if (yieldEvery > 0 && (++processed % yieldEvery === 0)) {
                    await new Promise((r) => setTimeout(r, 0));
                }
            }

            // Any unvisited fluid candidate is strictly enclosed interior
            for (let idx = 0; idx < total; idx++) {
                if (mask[idx] === 0 && !visited[idx]) {
                    mask[idx] = 2;
                }
            }

            return mask;
        }

        testTriangleAABB(triIdx, boxMin, boxMax) {
            return this.testTriangleAABBCoords(
                triIdx,
                boxMin[0], boxMin[1], boxMin[2],
                boxMax[0], boxMax[1], boxMax[2]
            );
        }

        testTriangleAABBCoords(triIdx, minX, minY, minZ, maxX, maxY, maxZ) {
            const idx = this.mesh.indices;
            const pos = this.mesh.positions;
            const i0 = idx[triIdx * 3] * 3;
            const i1 = idx[triIdx * 3 + 1] * 3;
            const i2 = idx[triIdx * 3 + 2] * 3;

            const cx = 0.5 * (minX + maxX);
            const cy = 0.5 * (minY + maxY);
            const cz = 0.5 * (minZ + maxZ);
            const hx = 0.5 * (maxX - minX);
            const hy = 0.5 * (maxY - minY);
            const hz = 0.5 * (maxZ - minZ);

            const ax = pos[i0] - cx, ay = pos[i0 + 1] - cy, az = pos[i0 + 2] - cz;
            const bx = pos[i1] - cx, by = pos[i1 + 1] - cy, bz = pos[i1 + 2] - cz;
            const ccx = pos[i2] - cx, ccy = pos[i2 + 1] - cy, ccz = pos[i2 + 2] - cz;

            if (Math.min(ax, bx, ccx) > hx || Math.max(ax, bx, ccx) < -hx) return false;
            if (Math.min(ay, by, ccy) > hy || Math.max(ay, by, ccy) < -hy) return false;
            if (Math.min(az, bz, ccz) > hz || Math.max(az, bz, ccz) < -hz) return false;

            const e0x = bx - ax, e0y = by - ay, e0z = bz - az;
            const e1x = ccx - bx, e1y = ccy - by, e1z = ccz - bz;
            const e2x = ax - ccx, e2y = ay - ccy, e2z = az - ccz;

            // Triangle normal test
            const nx = e0y * (-e2z) - e0z * (-e2y);
            const ny = e0z * (-e2x) - e0x * (-e2z);
            const nz = e0x * (-e2y) - e0y * (-e2x);
            const nDist = Math.abs(nx * ax + ny * ay + nz * az);
            const nr = hx * Math.abs(nx) + hy * Math.abs(ny) + hz * Math.abs(nz);
            if (nDist > nr) return false;

            // 9 edge-axis cross products unrolled without allocations
            const testAxis = (ux, uy, uz) => {
                const p0 = ax * ux + ay * uy + az * uz;
                const p1 = bx * ux + by * uy + bz * uz;
                const p2 = ccx * ux + ccy * uy + ccz * uz;
                const rad = hx * Math.abs(ux) + hy * Math.abs(uy) + hz * Math.abs(uz);
                return Math.min(p0, p1, p2) > rad || Math.max(p0, p1, p2) < -rad;
            };

            if (testAxis(0, -e0z, e0y)) return false;
            if (testAxis(e0z, 0, -e0x)) return false;
            if (testAxis(-e0y, e0x, 0)) return false;

            if (testAxis(0, -e1z, e1y)) return false;
            if (testAxis(e1z, 0, -e1x)) return false;
            if (testAxis(-e1y, e1x, 0)) return false;

            if (testAxis(0, -e2z, e2y)) return false;
            if (testAxis(e2z, 0, -e2x)) return false;
            if (testAxis(-e2y, e2x, 0)) return false;

            return true;
        }

        /**
         * Signed Solid Angle winding number of triangle mesh seen from P.
         */
        calculateWindingNumber(P) {
            let totalSolidAngle = 0;
            const pos = this.mesh.positions;
            const idx = this.mesh.indices;
            const px = P[0], py = P[1], pz = P[2];
            for (let i = 0; i < this.mesh.numTriangles; i++) {
                const i0 = idx[i * 3] * 3;
                const i1 = idx[i * 3 + 1] * 3;
                const i2 = idx[i * 3 + 2] * 3;

                const v0x = pos[i0] - px, v0y = pos[i0 + 1] - py, v0z = pos[i0 + 2] - pz;
                const v1x = pos[i1] - px, v1y = pos[i1 + 1] - py, v1z = pos[i1 + 2] - pz;
                const v2x = pos[i2] - px, v2y = pos[i2 + 1] - py, v2z = pos[i2 + 2] - pz;

                const r0 = Math.sqrt(v0x * v0x + v0y * v0y + v0z * v0z);
                const r1 = Math.sqrt(v1x * v1x + v1y * v1y + v1z * v1z);
                const r2 = Math.sqrt(v2x * v2x + v2y * v2y + v2z * v2z);

                const det = v0x * (v1y * v2z - v1z * v2y) - v0y * (v1x * v2z - v1z * v2x) + v0z * (v1x * v2y - v1y * v2x);
                const div = r0 * r1 * r2
                    + (v0x * v1x + v0y * v1y + v0z * v1z) * r2
                    + (v0x * v2x + v0y * v2y + v0z * v2z) * r1
                    + (v1x * v2x + v1y * v2y + v1z * v2z) * r0;

                totalSolidAngle += 2 * Math.atan2(det, div);
            }
            return totalSolidAngle / (4 * Math.PI);
        }

        async generateHash(mask, metadata) {
            const metaStr = JSON.stringify(metadata || {}, Object.keys(metadata || {}).sort());
            const encoder = new TextEncoder();
            const metaData = encoder.encode(metaStr);
            const combined = new Uint8Array(mask.length + metaData.length);
            combined.set(mask);
            combined.set(metaData, mask.length);
            return digestSha256Hex(combined);
        }
    }

    const api = {
        TriMesh,
        BVH,
        Voxelizer,
        EPS,
        digestSha256Hex
    };

    root.WindSimGeometry = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self));
