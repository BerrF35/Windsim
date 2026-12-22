/**
 * WindSim v3.0 — Ansys / SimScale-Grade 3D Luminous Streamline Ribbons & Smoke Filaments
 *
 * Generates 160–240 silky, slender, physically integrated 3D streamlines using:
 *   - Multi-zone aerodynamic seed rakes (canopy wrap curtain + shoulder/fender/wingtip vortex rakes)
 *   - Boundary-gliding RK4 integration through the solved WebGPU 3D velocity field u(x,y,z)
 *   - Parallel-transport frames (zero twist artifacts) colored in linear Ansys Rainbow / Turbo space
 *   - Glossy Fresnel rim + speed-proportional animated glowing flow pulses (HDR selective bloom!)
 */

import { THREE } from '../../render/three-bridge.mjs';
import { sampleColormap } from '../../shared/colormaps.mjs';

export class StreamtubeVisualizer {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'CFDStreamtubeGroup';
    this.scene.add(this.group);

    this.visible = true;
    this.rakeMode = 'body_rake'; // 'body_rake' | 'centerline' | 'inlet_grid' | 'wake_ring'
    this.seedCount = 96;
    this.tubeRadius = 0.0044;
    this.colormap = 'ansys_rainbow';
    this.animateSmoke = false; // Crisp solid Ansys/SimScale ribbons (zero blinking pulse clutter!)
    this.rakeOffset = 0.0;

    this.tubeMesh = null;
    this.smokeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      uniforms: {
        uTime: { value: 0 },
        uAnimate: { value: 0.0 }
      },
      vertexShader: /* glsl */ `
        attribute float aArc;
        attribute float aSpeed;
        attribute vec3 aColor;
        varying vec3 vNormal;
        varying vec3 vViewPos;
        varying vec3 vColor;
        varying float vArc;
        varying float vSpeed;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mv.xyz;
          vNormal = normalize(normalMatrix * normal);
          vColor = aColor;
          vArc = aArc;
          vSpeed = aSpeed;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform float uAnimate;
        varying vec3 vNormal;
        varying vec3 vViewPos;
        varying vec3 vColor;
        varying float vArc;
        varying float vSpeed;
        void main() {
          vec3 N = normalize(vNormal);
          vec3 V = normalize(vViewPos);
          vec3 L = normalize(vec3(0.35, 0.85, 0.40));
          float diff = 0.58 + 0.42 * max(dot(N, L), 0.0);
          float spec = pow(max(dot(reflect(-L, N), V), 0.0), 26.0) * 0.32;
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.5) * 0.24;

          // Clean, solid, silky Ansys / SimScale streamline ribbon shading (zero internal pulse clutter!)
          vec3 col = vColor * (diff * 1.04) + vColor * fresnel + vec3(spec * 0.52);
          float alpha = 0.84;

          if (uAnimate > 0.5) {
            float phase = fract(vArc * 0.44 - uTime * (0.85 + 0.35 * clamp(vSpeed, 0.2, 1.8)));
            float pulse = smoothstep(0.0, 0.14, phase) * (1.0 - smoothstep(0.18, 0.62, phase));
            col = col * (0.76 + 0.62 * pulse) + vColor * (0.28 * pulse);
            alpha = 0.56 + 0.32 * pulse;
          }
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
  }

  setConfig(opts = {}) {
    if (opts.visible !== undefined) {
      this.visible = !!opts.visible;
      this.group.visible = this.visible;
    }
    if (opts.rakeMode !== undefined) this.rakeMode = opts.rakeMode;
    if (opts.seedCount !== undefined) this.seedCount = Math.max(24, Math.min(280, opts.seedCount));
    if (opts.tubeRadius !== undefined) this.tubeRadius = opts.tubeRadius;
    if (opts.colormap !== undefined) this.colormap = opts.colormap;
    if (opts.animateSmoke !== undefined) {
      this.animateSmoke = !!opts.animateSmoke;
      this.smokeMat.uniforms.uAnimate.value = this.animateSmoke ? 1.0 : 0.0;
    }
    if (opts.rakeOffset !== undefined) this.rakeOffset = opts.rakeOffset;
  }

  _sampleVel(macro, mask, res, origin, dx, wx, wy, wz, out) {
    const [nx, ny, nz] = res;
    const gx = (wx - origin[0]) / dx - 0.5;
    const gy = (wy - origin[1]) / dx - 0.5;
    const gz = (wz - origin[2]) / dx - 0.5;
    if (gx < 0.5 || gx >= nx - 1.5 || gy < 0.5 || gy >= ny - 1.5 || gz < 0.5 || gz >= nz - 1.5) return false;
    const x0 = Math.floor(gx), y0 = Math.floor(gy), z0 = Math.floor(gz);
    const sy = nx, sz = nx * ny;
    if (mask[x0 + y0 * sy + z0 * sz] > 0) return false;

    const tx = gx - x0, ty = gy - y0, tz = gz - z0;
    const i000 = x0 + y0 * sy + z0 * sz;
    const idx = [i000, i000 + 1, i000 + sy, i000 + sy + 1, i000 + sz, i000 + sz + 1, i000 + sz + sy, i000 + sz + sy + 1];
    const w = [
      (1 - tx) * (1 - ty) * (1 - tz), tx * (1 - ty) * (1 - tz),
      (1 - tx) * ty * (1 - tz), tx * ty * (1 - tz),
      (1 - tx) * (1 - ty) * tz, tx * (1 - ty) * tz,
      (1 - tx) * ty * tz, tx * ty * tz
    ];
    let ux = 0, uy = 0, uz = 0;
    let wSum = 0;
    for (let c = 0; c < 8; c++) {
      if (mask[idx[c]] > 0) continue; // mask-aware fluid-only trilinear interpolation!
      const k = idx[c] * 4;
      const wc = w[c];
      ux += macro[k] * wc;
      uy += macro[k + 1] * wc;
      uz += macro[k + 2] * wc;
      wSum += wc;
    }
    if (wSum < 0.08) return false;
    const inv = 1 / wSum;
    out[0] = ux * inv;
    out[1] = uy * inv;
    out[2] = uz * inv;
    return true;
  }

  _buildSeeds(voxel, inletDir) {
    const [Lx, Ly, Lz] = voxel.domainSize;
    const [ox, oy, oz] = voxel.origin;
    const bMin = voxel.meshBounds.min;
    const bMax = voxel.meshBounds.max;
    const bcx = 0.5 * (bMin[0] + bMax[0]);
    const bcy = 0.5 * (bMin[1] + bMax[1]);
    const bcz = 0.5 * (bMin[2] + bMax[2]);
    const bH = Math.max(0.35, bMax[1] - bMin[1]);
    const bW = Math.max(0.35, bMax[2] - bMin[2]);
    const bL = Math.max(0.35, bMax[0] - bMin[0]);
    const flowZ = inletDir === '+z' || inletDir === '-z';
    const sign = (inletDir === '-x' || inletDir === '-z') ? -1 : 1;
    const yLo = Math.max(oy + 0.07, bMin[1] + 0.04);
    const yHi = Math.min(oy + Ly - 0.14, bMax[1] + bH * 0.48);

    const clampX = (x) => Math.max(ox + 0.18, Math.min(ox + Lx - 0.18, x));
    const clampY = (y) => Math.max(oy + 0.06, Math.min(oy + Ly - 0.12, y));
    const clampZ = (z) => Math.max(oz + 0.18, Math.min(oz + Lz - 0.18, z));

    const seeds = [];
    const n = this.seedCount;

    if (this.rakeMode === 'centerline') {
      // Dense 64-ribbon vertical wind-tunnel smoke curtain right along symmetry plane
      const cnt = Math.min(96, Math.max(36, Math.round(n * 0.5)));
      for (let i = 0; i < cnt; i++) {
        const f = i / Math.max(1, cnt - 1);
        const y = clampY(yLo + f * (yHi - yLo) * 1.15);
        if (!flowZ) {
          const x = clampX(bcx - sign * (bL * 0.72 + this.rakeOffset * Lx * 0.25));
          seeds.push([x, y, bcz]);
        } else {
          const z = clampZ(bcz - sign * (bW * 0.72 + this.rakeOffset * Lz * 0.25));
          seeds.push([bcx, y, z]);
        }
      }
    } else if (this.rakeMode === 'wake_ring') {
      // 3 dense concentric vortex-capture rings right behind trailing edge / diffuser / rear wing!
      const rings = 3;
      const perRing = Math.max(18, Math.floor(n / rings));
      for (let r = 0; r < rings; r++) {
        const rx = (0.32 + r * 0.34) * (flowZ ? bL : bW) * 0.62;
        const ry = (0.28 + r * 0.30) * bH * 0.68;
        for (let i = 0; i < perRing; i++) {
          const a = (i / perRing) * Math.PI * 2;
          const y = clampY(bcy + Math.sin(a) * ry);
          if (!flowZ) {
            const x = clampX(bcx + sign * (bL * 0.56 + this.rakeOffset * Lx * 0.2));
            seeds.push([x, y, clampZ(bcz + Math.cos(a) * rx)]);
          } else {
            const z = clampZ(bcz + sign * (bW * 0.56 + this.rakeOffset * Lz * 0.2));
            seeds.push([clampX(bcx + Math.cos(a) * rx), y, z]);
          }
        }
      }
    } else if (this.rakeMode === 'inlet_grid') {
      const cols = Math.max(8, Math.round(Math.sqrt(n * 1.3)));
      const rows = Math.max(6, Math.ceil(n / cols));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const u = (c + 0.5) / cols - 0.5;
          const v = (r + 0.5) / rows;
          if (!flowZ) {
            const x = sign > 0 ? (ox + Lx * 0.08) : (ox + Lx * 0.92);
            seeds.push([x, clampY(oy + 0.1 + v * (Ly * 0.76)), clampZ(oz + Lz * (0.5 + u * 0.78))]);
          } else {
            const z = sign > 0 ? (oz + Lz * 0.08) : (oz + Lz * 0.92);
            seeds.push([clampX(ox + Lx * (0.5 + u * 0.78)), clampY(oy + 0.1 + v * (Ly * 0.76)), z]);
          }
        }
      }
    } else {
      // Default 'body_rake' — Ansys / SimScale Sculpted Showcase Curtain!
      // Keeps the near camera-side lower flank clean so the car/wing body reads razor-sharp,
      // while draping dense silky ribbons tightly across the nose, hood, windshield, roof,
      // far-side fenders, and spiraling wake vortices!
      const xUp = bcx - sign * (bL * 0.64 + this.rakeOffset * Lx * 0.22);
      const zUp = bcz - sign * (bW * 0.64 + this.rakeOffset * Lz * 0.22);

      // Zone A (45%): Tight multi-lane centerline + upper canopy ribbon curtain hugging the profile!
      const canopyLanes = [-0.24, -0.10, 0.0, 0.10, 0.24];
      const rowsPerLane = Math.max(6, Math.round((n * 0.45) / canopyLanes.length));
      for (const zFrac of canopyLanes) {
        for (let j = 0; j < rowsPerLane; j++) {
          const fy = Math.pow(j / Math.max(1, rowsPerLane - 1), 1.08);
          const y = clampY(yLo + fy * (bH * 1.12));
          if (!flowZ) {
            seeds.push([clampX(xUp), y, clampZ(bcz + zFrac * bW)]);
          } else {
            seeds.push([clampX(bcx + zFrac * bL), y, clampZ(zUp)]);
          }
        }
      }

      // Zone B (25%): Outer shoulder / fender / wingtip vortex-shedding filaments (far-side + upper near-side!)
      const sideCount = Math.max(12, Math.round(n * 0.25));
      for (let i = 0; i < sideCount; i++) {
        const f = i / Math.max(1, sideCount - 1);
        const onFarSide = i < sideCount * 0.65;
        const zFrac = onFarSide ? (-0.36 - 0.26 * (f / 0.65)) : (0.38 + 0.20 * ((f - 0.65) / 0.35));
        const yFrac = onFarSide ? ((i % 5) / 4) * 0.95 : (0.35 + ((i % 4) / 3) * 0.72);
        const y = clampY(yLo + yFrac * bH * 1.05);
        if (!flowZ) {
          seeds.push([clampX(xUp), y, clampZ(bcz + zFrac * bW)]);
        } else {
          seeds.push([clampX(bcx + zFrac * bL), y, clampZ(zUp)]);
        }
      }

      // Zone C (30%): Downstream wake & rear-wingtip swirling vortex coils (bidirectional integration!)
      const nC = Math.max(20, n - seeds.length);
      const wCols = Math.max(6, Math.round(Math.sqrt(nC * 1.5)));
      const wRows = Math.max(3, Math.ceil(nC / wCols));
      const xWake = bcx + sign * (bL * 0.56);
      const zWake = bcz + sign * (bW * 0.56);
      for (let j = 0; j < wRows; j++) {
        const fy = (j + 0.35) / wRows;
        const y = clampY(yLo + fy * bH * 1.02);
        for (let i = 0; i < wCols; i++) {
          const fz = ((i + 0.5) / wCols - 0.5) * 1.18;
          if (!flowZ) {
            seeds.push([clampX(xWake), y, clampZ(bcz + fz * bW)]);
          } else {
            seeds.push([clampX(bcx + fz * bL), y, clampZ(zWake)]);
          }
        }
      }
    }
    return seeds;
  }

  _integrateDirection(macro, mask, voxel, startPos, dirSign, maxSteps, ds) {
    const pts = [];
    const spds = [];
    const k1 = [0, 0, 0], k2 = [0, 0, 0], k3 = [0, 0, 0], k4 = [0, 0, 0];
    let x = startPos[0], y = startPos[1], z = startPos[2];
    const res = voxel.res, origin = voxel.origin, dx = voxel.dx;
    const minStep = dx * 0.12;

    for (let s = 0; s < maxSteps; s++) {
      if (!this._sampleVel(macro, mask, res, origin, dx, x, y, z, k1)) break;
      const m1 = Math.hypot(k1[0], k1[1], k1[2]);
      if (m1 < 1e-5) break;
      const inv1 = dirSign / m1;
      const d1x = k1[0] * inv1, d1y = k1[1] * inv1, d1z = k1[2] * inv1;

      if (!this._sampleVel(macro, mask, res, origin, dx, x + 0.5 * ds * d1x, y + 0.5 * ds * d1y, z + 0.5 * ds * d1z, k2)) {
        k2[0] = k1[0]; k2[1] = k1[1]; k2[2] = k1[2];
      }
      const m2 = Math.hypot(k2[0], k2[1], k2[2]) || m1;
      const inv2 = dirSign / m2;
      const d2x = k2[0] * inv2, d2y = k2[1] * inv2, d2z = k2[2] * inv2;

      if (!this._sampleVel(macro, mask, res, origin, dx, x + 0.5 * ds * d2x, y + 0.5 * ds * d2y, z + 0.5 * ds * d2z, k3)) {
        k3[0] = k2[0]; k3[1] = k2[1]; k3[2] = k2[2];
      }
      const m3 = Math.hypot(k3[0], k3[1], k3[2]) || m2;
      const inv3 = dirSign / m3;
      const d3x = k3[0] * inv3, d3y = k3[1] * inv3, d3z = k3[2] * inv3;

      if (!this._sampleVel(macro, mask, res, origin, dx, x + ds * d3x, y + ds * d3y, z + ds * d3z, k4)) {
        k4[0] = k3[0]; k4[1] = k3[1]; k4[2] = k3[2];
      }
      const m4 = Math.hypot(k4[0], k4[1], k4[2]) || m3;
      const inv4 = dirSign / m4;
      const d4x = k4[0] * inv4, d4y = k4[1] * inv4, d4z = k4[2] * inv4;

      const nx = x + (ds / 6) * (d1x + 2 * d2x + 2 * d3x + d4x);
      const ny = y + (ds / 6) * (d1y + 2 * d2y + 2 * d3y + d4y);
      const nz = z + (ds / 6) * (d1z + 2 * d2z + 2 * d3z + d4z);

      // Gentle boundary-gliding check so streamlines wrap cleanly around curved bodywork instead of clipping!
      if (!this._sampleVel(macro, mask, res, origin, dx, nx, ny, nz, k4)) {
        // Try small outward offset (+Y or lateral) to skim smoothly over hood/fender curvature
        const tryOffsets = [[0, dx * 0.45, 0], [0, 0, dx * 0.45], [0, 0, -dx * 0.45]];
        let glided = false;
        for (const [oxx, oyy, ozz] of tryOffsets) {
          if (this._sampleVel(macro, mask, res, origin, dx, nx + oxx, ny + oyy, nz + ozz, k4)) {
            x = nx + oxx; y = ny + oyy; z = nz + ozz;
            glided = true;
            break;
          }
        }
        if (!glided) break;
      } else {
        if (Math.hypot(nx - x, ny - y, nz - z) < minStep) break;
        x = nx; y = ny; z = nz;
      }

      pts.push(x, y, z);
      spds.push(m1);
    }
    return { pts, spds };
  }

  updateField(macro, mask, voxel, scaling, inletDir = '+x') {
    if (this.tubeMesh) {
      this.group.remove(this.tubeMesh);
      this.tubeMesh.geometry.dispose();
      this.tubeMesh = null;
    }
    if (!this.visible || !macro || !mask || !voxel) return;

    const seeds = this._buildSeeds(voxel, inletDir);
    const ds = voxel.dx * 0.52;
    const maxFwd = Math.min(320, Math.round(Math.max(...voxel.res) * 3.1));
    const maxBwd = Math.round(maxFwd * 0.42);
    const uInf = Math.max(1e-5, scaling.uLattice);
    const radialSegs = 5;
    const rad = Math.max(0.0042, this.tubeRadius * Math.min(...voxel.domainSize) * 0.36);

    const positions = [];
    const normals = [];
    const colors = [];
    const arcs = [];
    const speeds = [];
    const indices = [];
    const rgb = [0, 0, 0];

    for (const seed of seeds) {
      const bwd = this._integrateDirection(macro, mask, voxel, seed, -1, maxBwd, ds);
      const fwd = this._integrateDirection(macro, mask, voxel, seed, 1, maxFwd, ds);

      const linePts = [];
      const lineSpds = [];
      for (let i = bwd.spds.length - 1; i >= 0; i--) {
        linePts.push(bwd.pts[i * 3], bwd.pts[i * 3 + 1], bwd.pts[i * 3 + 2]);
        lineSpds.push(bwd.spds[i]);
      }
      linePts.push(seed[0], seed[1], seed[2]);
      lineSpds.push(fwd.spds[0] || bwd.spds[0] || uInf);
      for (let i = 0; i < fwd.spds.length; i++) {
        linePts.push(fwd.pts[i * 3], fwd.pts[i * 3 + 1], fwd.pts[i * 3 + 2]);
        lineSpds.push(fwd.spds[i]);
      }

      const nPts = lineSpds.length;
      if (nPts < 5) continue;

      // Decimate gently on ultra-long trajectories (every 2nd point on straight segments) to keep triangles snappy
      const stepStride = nPts > 180 ? 2 : 1;
      const baseVertex = positions.length / 3;
      let arcLen = 0;
      let nx = 0, ny = 1, nz = 0;
      let outCount = 0;

      for (let i = 0; i < nPts; i += stepStride) {
        const px = linePts[i * 3], py = linePts[i * 3 + 1], pz = linePts[i * 3 + 2];
        const iPrev = Math.max(0, i - stepStride);
        const iNext = Math.min(nPts - 1, i + stepStride);
        let tx = linePts[iNext * 3] - linePts[iPrev * 3];
        let ty = linePts[iNext * 3 + 1] - linePts[iPrev * 3 + 1];
        let tz = linePts[iNext * 3 + 2] - linePts[iPrev * 3 + 2];
        const tLen = Math.hypot(tx, ty, tz) || 1;
        tx /= tLen; ty /= tLen; tz /= tLen;

        if (outCount > 0) {
          arcLen += Math.hypot(px - linePts[iPrev * 3], py - linePts[iPrev * 3 + 1], pz - linePts[iPrev * 3 + 2]);
        } else {
          if (Math.abs(ty) > 0.9) { nx = 1; ny = 0; nz = 0; }
          else { nx = 0; ny = 1; nz = 0; }
        }
        const dotTN = tx * nx + ty * ny + tz * nz;
        nx -= dotTN * tx; ny -= dotTN * ty; nz -= dotTN * tz;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        nx /= nLen; ny /= nLen; nz /= nLen;
        const bx = ty * nz - tz * ny;
        const by = tz * nx - tx * nz;
        const bz = tx * ny - ty * nx;

        const spdRatio = lineSpds[i] / uInf;
        // Cool-centered Ansys spectrum: wake (0..0.65 U_inf) = royal blue/cyan, freestream (1.0 U_inf) = crisp emerald-cyan, suction crests (1.25..1.75 U_inf) = yellow/red!
        const tColor = Math.max(0, Math.min(1, (spdRatio - 0.05) / 1.65));
        sampleColormap(this.colormap, tColor, rgb, true);

        // Taper smoothly at the very tips of each ribbon for silky Ansys visual polish
        const tipFade = Math.min(1, outCount / 3, ((nPts - 1 - i) / stepStride) / 3);
        const rLocal = rad * (0.45 + 0.55 * Math.max(0, tipFade));

        for (let r = 0; r < radialSegs; r++) {
          const ang = (r / radialSegs) * Math.PI * 2;
          const ca = Math.cos(ang), sa = Math.sin(ang);
          const vnx = ca * nx + sa * bx;
          const vny = ca * ny + sa * by;
          const vnz = ca * nz + sa * bz;
          positions.push(px + vnx * rLocal, py + vny * rLocal, pz + vnz * rLocal);
          normals.push(vnx, vny, vnz);
          colors.push(rgb[0], rgb[1], rgb[2]);
          arcs.push(arcLen);
          speeds.push(spdRatio);
        }

        if (outCount > 0) {
          const r0 = baseVertex + (outCount - 1) * radialSegs;
          const r1 = baseVertex + outCount * radialSegs;
          for (let r = 0; r < radialSegs; r++) {
            const rn = (r + 1) % radialSegs;
            indices.push(r0 + r, r1 + r, r1 + rn);
            indices.push(r0 + r, r1 + rn, r0 + rn);
          }
        }
        outCount++;
      }
    }

    if (positions.length >= 9) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geom.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
      geom.setAttribute('aArc', new THREE.Float32BufferAttribute(arcs, 1));
      geom.setAttribute('aSpeed', new THREE.Float32BufferAttribute(speeds, 1));
      geom.setIndex(indices);
      this.tubeMesh = new THREE.Mesh(geom, this.smokeMat);
      this.tubeMesh.visible = this.visible;
      this.tubeMesh.renderOrder = 5;
      this.group.add(this.tubeMesh);
    }
  }

  tick(elapsed) {
    this.smokeMat.uniforms.uTime.value = elapsed;
  }

  dispose() {
    if (this.tubeMesh) {
      this.group.remove(this.tubeMesh);
      this.tubeMesh.geometry.dispose();
      this.tubeMesh = null;
    }
    this.smokeMat.dispose();
    this.scene.remove(this.group);
  }
}
