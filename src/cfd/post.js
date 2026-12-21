(function (root) {
    'use strict';

    const COLORMAP_STOPS = {
        viridis: [
            [0.00, 68, 1, 84],
            [0.25, 59, 82, 139],
            [0.50, 33, 145, 140],
            [0.75, 94, 201, 98],
            [1.00, 253, 231, 37]
        ],
        coolwarm: [
            [0.00, 59, 76, 192],
            [0.25, 141, 176, 254],
            [0.50, 221, 220, 220],
            [0.75, 244, 148, 119],
            [1.00, 180, 4, 38]
        ],
        plasma: [
            [0.00, 13, 8, 135],
            [0.25, 126, 3, 168],
            [0.50, 204, 71, 120],
            [0.75, 248, 149, 64],
            [1.00, 240, 249, 33]
        ],
        jet: [
            [0.00, 0, 0, 143],
            [0.20, 0, 0, 255],
            [0.40, 0, 255, 255],
            [0.60, 255, 255, 0],
            [0.80, 255, 0, 0],
            [1.00, 128, 0, 0]
        ],
        grayscale: [
            [0.00, 24, 28, 34],
            [1.00, 248, 250, 252]
        ]
    };

    function sampleStopLUT(stops, t, outRGB, asBytes = false) {
        const u = Number.isFinite(t) ? (t < 0 ? 0 : (t > 1 ? 1 : t)) : 0;
        let idx = 0;
        while (idx < stops.length - 2 && u > stops[idx + 1][0]) {
            idx++;
        }
        const s0 = stops[idx];
        const s1 = stops[idx + 1];
        const span = Math.max(1e-9, s1[0] - s0[0]);
        const alpha = (u - s0[0]) / span;
        const r = s0[1] + (s1[1] - s0[1]) * alpha;
        const g = s0[2] + (s1[2] - s0[2]) * alpha;
        const b = s0[3] + (s1[3] - s0[3]) * alpha;
        if (asBytes) {
            outRGB[0] = Math.round(r);
            outRGB[1] = Math.round(g);
            outRGB[2] = Math.round(b);
        } else {
            outRGB[0] = r / 255;
            outRGB[1] = g / 255;
            outRGB[2] = b / 255;
        }
        return outRGB;
    }

    function getCssGradient(name) {
        const stops = COLORMAP_STOPS[name] || COLORMAP_STOPS.viridis;
        const parts = stops.map(([p, r, g, b]) => `rgb(${r},${g},${b}) ${(p * 100).toFixed(0)}%`);
        return `linear-gradient(90deg, ${parts.join(', ')})`;
    }

    const COLORMAPS = {};
    Object.keys(COLORMAP_STOPS).forEach((name) => {
        const stops = COLORMAP_STOPS[name];
        const tmp = [0, 0, 0];
        COLORMAPS[name] = (t) => {
            sampleStopLUT(stops, t, tmp, false);
            return typeof THREE !== 'undefined' ? new THREE.Color(tmp[0], tmp[1], tmp[2]) : { r: tmp[0], g: tmp[1], b: tmp[2] };
        };
    });

    class PostProcessor {
        constructor(res, domainAABB, fieldBuffers, voxelMask) {
            this.res = res;
            this.aabb = domainAABB;
            this.fields = fieldBuffers;
            this.mask = voxelMask || null;
            this.vSize = [
                (domainAABB.max[0] - domainAABB.min[0]) / res[0],
                (domainAABB.max[1] - domainAABB.min[1]) / res[1],
                (domainAABB.max[2] - domainAABB.min[2]) / res[2]
            ];
            this._rgbScratch = [0, 0, 0];
            this._rk1 = [0, 0, 0];
            this._rk2 = [0, 0, 0];
            this._rk3 = [0, 0, 0];
            this._rk4 = [0, 0, 0];
            this._pTmp = [0, 0, 0];
        }

        updateFields(newFields) {
            this.fields = newFields;
        }

        isSolidCell(i, j, k) {
            if (!this.mask) return false;
            const [nx, ny, nz] = this.res;
            if (i < 0 || i >= nx || j < 0 || j >= ny || k < 0 || k >= nz) return false;
            return this.mask[i + nx * (j + ny * k)] > 0;
        }

        isSolidCoords(x, y, z) {
            const { min } = this.aabb;
            const gi = Math.floor((x - min[0]) / this.vSize[0]);
            const gj = Math.floor((y - min[1]) / this.vSize[1]);
            const gk = Math.floor((z - min[2]) / this.vSize[2]);
            return this.isSolidCell(gi, gj, gk);
        }

        isSolid(pos) {
            return this.isSolidCoords(pos.x, pos.y, pos.z);
        }

        _sampleScalarAt(x, y, z, type) {
            const [nx, ny, nz] = this.res;
            const { min } = this.aabb;

            let gx = (x - min[0]) / this.vSize[0] - 0.5;
            let gy = (y - min[1]) / this.vSize[1] - 0.5;
            let gz = (z - min[2]) / this.vSize[2] - 0.5;

            const maxX = Math.max(0, nx - 1.0001);
            const maxY = Math.max(0, ny - 1.0001);
            const maxZ = Math.max(0, nz - 1.0001);
            gx = gx < 0 ? 0 : (gx > maxX ? maxX : gx);
            gy = gy < 0 ? 0 : (gy > maxY ? maxY : gy);
            gz = gz < 0 ? 0 : (gz > maxZ ? maxZ : gz);

            const i0 = Math.floor(gx), i1 = nx > 1 ? Math.min(nx - 1, i0 + 1) : 0;
            const j0 = Math.floor(gy), j1 = ny > 1 ? Math.min(ny - 1, j0 + 1) : 0;
            const k0 = Math.floor(gz), k1 = nz > 1 ? Math.min(nz - 1, k0 + 1) : 0;

            const tx = gx - i0, ty = gy - j0, tz = gz - k0;
            const pressure = this.fields.pressure;
            const momentum = this.fields.momentum;
            const mask = this.mask;
            const isVelMag = type === 'velocity_mag';

            const readScalar = (i, j, k) => {
                const idx = i + nx * (j + ny * k);
                if (!isVelMag) return pressure[idx];
                const b = idx * 3;
                const vx = momentum[b], vy = momentum[b + 1], vz = momentum[b + 2];
                return Math.sqrt(vx * vx + vy * vy + vz * vz);
            };

            const w000 = (1 - tx) * (1 - ty) * (1 - tz);
            const w100 = tx * (1 - ty) * (1 - tz);
            const w010 = (1 - tx) * ty * (1 - tz);
            const w110 = tx * ty * (1 - tz);
            const w001 = (1 - tx) * (1 - ty) * tz;
            const w101 = tx * (1 - ty) * tz;
            const w011 = (1 - tx) * ty * tz;
            const w111 = tx * ty * tz;

            if (mask) {
                const idx000 = i0 + nx * (j0 + ny * k0);
                const idx100 = i1 + nx * (j0 + ny * k0);
                const idx010 = i0 + nx * (j1 + ny * k0);
                const idx110 = i1 + nx * (j1 + ny * k0);
                const idx001 = i0 + nx * (j0 + ny * k1);
                const idx101 = i1 + nx * (j0 + ny * k1);
                const idx011 = i0 + nx * (j1 + ny * k1);
                const idx111 = i1 + nx * (j1 + ny * k1);

                if (mask[idx000] || mask[idx100] || mask[idx010] || mask[idx110] ||
                    mask[idx001] || mask[idx101] || mask[idx011] || mask[idx111]) {
                    let sum = 0;
                    let wSum = 0;
                    if (!mask[idx000]) { sum += readScalar(i0, j0, k0) * w000; wSum += w000; }
                    if (!mask[idx100]) { sum += readScalar(i1, j0, k0) * w100; wSum += w100; }
                    if (!mask[idx010]) { sum += readScalar(i0, j1, k0) * w010; wSum += w010; }
                    if (!mask[idx110]) { sum += readScalar(i1, j1, k0) * w110; wSum += w110; }
                    if (!mask[idx001]) { sum += readScalar(i0, j0, k1) * w001; wSum += w001; }
                    if (!mask[idx101]) { sum += readScalar(i1, j0, k1) * w101; wSum += w101; }
                    if (!mask[idx011]) { sum += readScalar(i0, j1, k1) * w011; wSum += w011; }
                    if (!mask[idx111]) { sum += readScalar(i1, j1, k1) * w111; wSum += w111; }
                    return wSum > 1e-12 ? sum / wSum : 0;
                }
            }

            return (
                readScalar(i0, j0, k0) * w000 +
                readScalar(i1, j0, k0) * w100 +
                readScalar(i0, j1, k0) * w010 +
                readScalar(i1, j1, k0) * w110 +
                readScalar(i0, j0, k1) * w001 +
                readScalar(i1, j0, k1) * w101 +
                readScalar(i0, j1, k1) * w011 +
                readScalar(i1, j1, k1) * w111
            );
        }

        _sampleVelocityInto(x, y, z, out) {
            const [nx, ny, nz] = this.res;
            const { min } = this.aabb;

            let gx = (x - min[0]) / this.vSize[0] - 0.5;
            let gy = (y - min[1]) / this.vSize[1] - 0.5;
            let gz = (z - min[2]) / this.vSize[2] - 0.5;

            const maxX = Math.max(0, nx - 1.0001);
            const maxY = Math.max(0, ny - 1.0001);
            const maxZ = Math.max(0, nz - 1.0001);
            gx = gx < 0 ? 0 : (gx > maxX ? maxX : gx);
            gy = gy < 0 ? 0 : (gy > maxY ? maxY : gy);
            gz = gz < 0 ? 0 : (gz > maxZ ? maxZ : gz);

            const i0 = Math.floor(gx), i1 = nx > 1 ? Math.min(nx - 1, i0 + 1) : 0;
            const j0 = Math.floor(gy), j1 = ny > 1 ? Math.min(ny - 1, j0 + 1) : 0;
            const k0 = Math.floor(gz), k1 = nz > 1 ? Math.min(nz - 1, k0 + 1) : 0;

            const tx = gx - i0, ty = gy - j0, tz = gz - k0;
            const w000 = (1 - tx) * (1 - ty) * (1 - tz);
            const w100 = tx * (1 - ty) * (1 - tz);
            const w010 = (1 - tx) * ty * (1 - tz);
            const w110 = tx * ty * (1 - tz);
            const w001 = (1 - tx) * (1 - ty) * tz;
            const w101 = tx * (1 - ty) * tz;
            const w011 = (1 - tx) * ty * tz;
            const w111 = tx * ty * tz;

            const momentum = this.fields.momentum;
            const mask = this.mask;

            const idx000 = i0 + nx * (j0 + ny * k0);
            const idx100 = i1 + nx * (j0 + ny * k0);
            const idx010 = i0 + nx * (j1 + ny * k0);
            const idx110 = i1 + nx * (j1 + ny * k0);
            const idx001 = i0 + nx * (j0 + ny * k1);
            const idx101 = i1 + nx * (j0 + ny * k1);
            const idx011 = i0 + nx * (j1 + ny * k1);
            const idx111 = i1 + nx * (j1 + ny * k1);

            let vx = 0, vy = 0, vz = 0;
            let wSum = 0;

            const accum = (idx, w) => {
                if (mask && mask[idx] > 0) return;
                const b = idx * 3;
                vx += momentum[b] * w;
                vy += momentum[b + 1] * w;
                vz += momentum[b + 2] * w;
                wSum += w;
            };

            accum(idx000, w000);
            accum(idx100, w100);
            accum(idx010, w010);
            accum(idx110, w110);
            accum(idx001, w001);
            accum(idx101, w101);
            accum(idx011, w011);
            accum(idx111, w111);

            if (wSum > 1e-12) {
                const inv = 1.0 / wSum;
                out[0] = vx * inv;
                out[1] = vy * inv;
                out[2] = vz * inv;
            } else {
                out[0] = 0;
                out[1] = 0;
                out[2] = 0;
            }
            return out;
        }

        sampleField(pos, type = 'pressure') {
            if (type === 'velocity') {
                const out = [0, 0, 0];
                this._sampleVelocityInto(pos.x, pos.y, pos.z, out);
                return new THREE.Vector3(out[0], out[1], out[2]);
            }
            return this._sampleScalarAt(pos.x, pos.y, pos.z, type);
        }

        getColormap(name) {
            return COLORMAPS[name] || COLORMAPS.viridis;
        }

        /**
         * Generates a native-resolution THREE.DataTexture cut-plane slice with crisp solid masking.
         */
        createSlice(axis, pos, fieldType, colormapName, range) {
            const [nx, ny, nz] = this.res;
            const { min, max } = this.aabb;
            const stops = COLORMAP_STOPS[colormapName] || COLORMAP_STOPS.viridis;
            const rMin = range && Number.isFinite(range.min) ? range.min : 0;
            const rMax = range && Number.isFinite(range.max) ? range.max : 1;
            const span = Math.max(1e-12, rMax - rMin);

            let texW, texH, planeW, planeH;
            let geometry;
            const midX = 0.5 * (min[0] + max[0]);
            const midY = 0.5 * (min[1] + max[1]);
            const midZ = 0.5 * (min[2] + max[2]);

            if (axis === 'x') {
                texW = nz;
                texH = ny;
                planeW = max[2] - min[2];
                planeH = max[1] - min[1];
                geometry = new THREE.PlaneGeometry(planeW, planeH, 1, 1);
                geometry.rotateY(Math.PI / 2);
                geometry.translate(pos, midY, midZ);
            } else if (axis === 'y') {
                texW = nx;
                texH = nz;
                planeW = max[0] - min[0];
                planeH = max[2] - min[2];
                geometry = new THREE.PlaneGeometry(planeW, planeH, 1, 1);
                geometry.rotateX(-Math.PI / 2);
                geometry.translate(midX, pos, midZ);
            } else {
                texW = nx;
                texH = ny;
                planeW = max[0] - min[0];
                planeH = max[1] - min[1];
                geometry = new THREE.PlaneGeometry(planeW, planeH, 1, 1);
                geometry.translate(midX, midY, pos);
            }

            const data = new Uint8Array(texW * texH * 4);
            const rgb = this._rgbScratch;
            const pressure = this.fields.pressure;
            const momentum = this.fields.momentum;
            const mask = this.mask;

            const giFixed = axis === 'x' ? Math.max(0, Math.min(nx - 1, Math.floor((pos - min[0]) / this.vSize[0]))) : 0;
            const gjFixed = axis === 'y' ? Math.max(0, Math.min(ny - 1, Math.floor((pos - min[1]) / this.vSize[1]))) : 0;
            const gkFixed = axis === 'z' ? Math.max(0, Math.min(nz - 1, Math.floor((pos - min[2]) / this.vSize[2]))) : 0;

            for (let v = 0; v < texH; v++) {
                for (let u = 0; u < texW; u++) {
                    let gi, gj, gk;
                    if (axis === 'x') {
                        // PlaneGeometry rotated +PI/2 around Y maps +u -> -Z, +v -> +Y (with flipY=false)
                        gi = giFixed;
                        gj = v;
                        gk = (nz - 1) - u;
                    } else if (axis === 'y') {
                        // PlaneGeometry rotated -PI/2 around X maps +u -> +X, +v -> -Z (with flipY=false)
                        gi = u;
                        gj = gjFixed;
                        gk = (nz - 1) - v;
                    } else {
                        gi = u;
                        gj = v;
                        gk = gkFixed;
                    }

                    const cellIdx = gi + nx * (gj + ny * gk);
                    const pxIdx = (v * texW + u) * 4;

                    if (mask && mask[cellIdx] > 0) {
                        data[pxIdx] = 0;
                        data[pxIdx + 1] = 0;
                        data[pxIdx + 2] = 0;
                        data[pxIdx + 3] = 0; // Crisp transparent cutout for solid obstacle
                        continue;
                    }

                    let val;
                    if (fieldType === 'pressure') {
                        val = pressure[cellIdx];
                    } else {
                        const b = cellIdx * 3;
                        const vx = momentum[b], vy = momentum[b + 1], vz = momentum[b + 2];
                        val = Math.sqrt(vx * vx + vy * vy + vz * vz);
                    }

                    const t = (val - rMin) / span;
                    sampleStopLUT(stops, t, rgb, true);
                    data[pxIdx] = rgb[0];
                    data[pxIdx + 1] = rgb[1];
                    data[pxIdx + 2] = rgb[2];
                    data[pxIdx + 3] = 216;
                }
            }

            const texture = new THREE.DataTexture(data, texW, texH, THREE.RGBAFormat, THREE.UnsignedByteType);
            texture.flipY = false;
            texture.minFilter = THREE.LinearFilter;
            texture.magFilter = THREE.LinearFilter;
            texture.needsUpdate = true;

            const material = new THREE.MeshBasicMaterial({
                map: texture,
                side: THREE.DoubleSide,
                transparent: true,
                depthWrite: false,
                depthTest: true
            });
            const mesh = new THREE.Mesh(geometry, material);
            mesh.renderOrder = 1;
            mesh.name = 'cfd-slice';
            mesh.userData.texture = texture;
            return mesh;
        }

        /**
         * Streamline generation via voxel-scaled arc-length RK4 (ds = 0.5 * h)
         * with per-vertex colors and zero Vector3 allocations.
         */
        createStreamlines(seeds, settings = {}) {
            const {
                maxSteps = 500,
                colormapName = 'viridis',
                range = { min: 0, max: 0.12 },
                fieldType = 'velocity_mag'
            } = settings;

            const stops = COLORMAP_STOPS[colormapName] || COLORMAP_STOPS.viridis;
            const rMin = range && Number.isFinite(range.min) ? range.min : 0;
            const rMax = range && Number.isFinite(range.max) ? range.max : 1;
            const span = Math.max(1e-12, rMax - rMin);

            const linePositions = [];
            const lineColors = [];

            const h = Math.min(this.vSize[0], this.vSize[1], this.vSize[2]);
            const ds = 0.5 * h;
            const speedThreshold = 1e-4;

            const minX = this.aabb.min[0], maxX = this.aabb.max[0];
            const minY = this.aabb.min[1], maxY = this.aabb.max[1];
            const minZ = this.aabb.min[2], maxZ = this.aabb.max[2];

            const k1 = this._rk1;
            const k2 = this._rk2;
            const k3 = this._rk3;
            const k4 = this._rk4;
            const rgbStart = [0, 0, 0];
            const rgbEnd = [0, 0, 0];

            let totalTraveled = 0;
            let totalSegments = 0;
            let solidTerminations = 0;
            let speedTerminations = 0;
            let boundaryTerminations = 0;
            let maxStepTerminations = 0;

            const normalizeDir = (vel) => {
                const mag = Math.sqrt(vel[0] * vel[0] + vel[1] * vel[1] + vel[2] * vel[2]);
                if (mag < speedThreshold || !Number.isFinite(mag)) return 0;
                const inv = 1.0 / mag;
                vel[0] *= inv;
                vel[1] *= inv;
                vel[2] *= inv;
                return mag;
            };

            for (let i = 0; i < seeds.length; i++) {
                const seed = seeds[i];
                let cx = seed.x, cy = seed.y, cz = seed.z;
                if (this.isSolidCoords(cx, cy, cz)) continue;

                let streamLength = 0;
                let streamSteps = 0;
                let terminationReason = 'max_steps';

                for (let s = 0; s < maxSteps; s++) {
                    this._sampleVelocityInto(cx, cy, cz, k1);
                    if (normalizeDir(k1) === 0) {
                        terminationReason = 'low_speed';
                        break;
                    }

                    const p2x = cx + 0.5 * ds * k1[0];
                    const p2y = cy + 0.5 * ds * k1[1];
                    const p2z = cz + 0.5 * ds * k1[2];
                    if (this.isSolidCoords(p2x, p2y, p2z)) { terminationReason = 'solid'; break; }
                    this._sampleVelocityInto(p2x, p2y, p2z, k2);
                    if (normalizeDir(k2) === 0) { terminationReason = 'low_speed'; break; }

                    const p3x = cx + 0.5 * ds * k2[0];
                    const p3y = cy + 0.5 * ds * k2[1];
                    const p3z = cz + 0.5 * ds * k2[2];
                    if (this.isSolidCoords(p3x, p3y, p3z)) { terminationReason = 'solid'; break; }
                    this._sampleVelocityInto(p3x, p3y, p3z, k3);
                    if (normalizeDir(k3) === 0) { terminationReason = 'low_speed'; break; }

                    const p4x = cx + ds * k3[0];
                    const p4y = cy + ds * k3[1];
                    const p4z = cz + ds * k3[2];
                    if (this.isSolidCoords(p4x, p4y, p4z)) { terminationReason = 'solid'; break; }
                    this._sampleVelocityInto(p4x, p4y, p4z, k4);
                    if (normalizeDir(k4) === 0) { terminationReason = 'low_speed'; break; }

                    const nxPos = cx + (ds / 6.0) * (k1[0] + 2.0 * k2[0] + 2.0 * k3[0] + k4[0]);
                    const nyPos = cy + (ds / 6.0) * (k1[1] + 2.0 * k2[1] + 2.0 * k3[1] + k4[1]);
                    const nzPos = cz + (ds / 6.0) * (k1[2] + 2.0 * k2[2] + 2.0 * k3[2] + k4[2]);

                    if (this.isSolidCoords(nxPos, nyPos, nzPos)) {
                        terminationReason = 'solid';
                        break;
                    }
                    if (nxPos < minX || nxPos > maxX || nyPos < minY || nyPos > maxY || nzPos < minZ || nzPos > maxZ) {
                        terminationReason = 'boundary';
                        break;
                    }

                    const valStart = this._sampleScalarAt(cx, cy, cz, fieldType);
                    const valEnd = this._sampleScalarAt(nxPos, nyPos, nzPos, fieldType);
                    sampleStopLUT(stops, (valStart - rMin) / span, rgbStart, false);
                    sampleStopLUT(stops, (valEnd - rMin) / span, rgbEnd, false);

                    linePositions.push(cx, cy, cz, nxPos, nyPos, nzPos);
                    lineColors.push(rgbStart[0], rgbStart[1], rgbStart[2], rgbEnd[0], rgbEnd[1], rgbEnd[2]);

                    streamLength += Math.hypot(nxPos - cx, nyPos - cy, nzPos - cz);
                    streamSteps++;
                    cx = nxPos;
                    cy = nyPos;
                    cz = nzPos;
                }

                if (terminationReason === 'solid') solidTerminations++;
                else if (terminationReason === 'low_speed') speedTerminations++;
                else if (terminationReason === 'boundary') boundaryTerminations++;
                else maxStepTerminations++;

                totalTraveled += streamLength;
                totalSegments += streamSteps;
            }

            const vertexCount = linePositions.length / 3;
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
            geometry.setAttribute('color', new THREE.Float32BufferAttribute(lineColors, 3));
            const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
                vertexColors: true,
                transparent: true,
                opacity: 0.78,
                depthWrite: false,
                depthTest: true
            }));
            lines.renderOrder = 2;
            lines.name = 'cfd-streamlines';
            lines.userData.diagnostics = {
                seeds: seeds.length,
                stepSize: ds,
                totalSegments,
                vertexCount,
                avgLength: seeds.length > 0 ? totalTraveled / seeds.length : 0,
                solidTerminations,
                speedTerminations,
                boundaryTerminations,
                maxStepTerminations
            };
            return lines;
        }

        /**
         * Surface Mapping — vertex colors from field data with clean matrixWorld transform.
         */
        mapSurface(mesh, fieldType, colormapName, range) {
            const stops = COLORMAP_STOPS[colormapName] || COLORMAP_STOPS.viridis;
            const rMin = range && Number.isFinite(range.min) ? range.min : 0;
            const rMax = range && Number.isFinite(range.max) ? range.max : 1;
            const span = Math.max(1e-12, rMax - rMin);

            mesh.updateMatrixWorld(true);
            const geometry = mesh.geometry;
            const positions = geometry.attributes.position.array;
            let colorAttr = geometry.attributes.color;
            if (!colorAttr || colorAttr.array.length !== positions.length) {
                colorAttr = new THREE.BufferAttribute(new Float32Array(positions.length), 3);
                geometry.setAttribute('color', colorAttr);
            }
            const colors = colorAttr.array;
            const m = mesh.matrixWorld.elements;
            const rgb = this._rgbScratch;

            for (let i = 0; i < positions.length; i += 3) {
                const lx = positions[i], ly = positions[i + 1], lz = positions[i + 2];
                const wx = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
                const wy = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
                const wz = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
                const val = this._sampleScalarAt(wx, wy, wz, fieldType);
                sampleStopLUT(stops, (val - rMin) / span, rgb, false);
                colors[i] = rgb[0];
                colors[i + 1] = rgb[1];
                colors[i + 2] = rgb[2];
            }

            colorAttr.needsUpdate = true;
            if (mesh.material) {
                mesh.material.vertexColors = true;
                mesh.material.needsUpdate = true;
            }
        }

        disposeObject(obj) {
            if (!obj) return;
            if (obj.userData && obj.userData.texture) {
                obj.userData.texture.dispose();
                obj.userData.texture = null;
            }
            if (obj.geometry) obj.geometry.dispose();
            if (obj.material) {
                if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
                else obj.material.dispose();
            }
        }
    }

    const api = {
        PostProcessor,
        COLORMAPS,
        COLORMAP_STOPS,
        getCssGradient,
        sampleStopLUT
    };

    root.WindSimPost = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self));
