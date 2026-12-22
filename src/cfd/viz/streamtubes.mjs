/**
 * WindSim v3.0 — 3D Lit Streamtubes & Animated Wind-Tunnel Smoke Filament Tracers
 *
 * Replaces v2's 1px hairline flat-inlet LineSegments with:
 *   - Configurable 3D seed rakes (near-body wake rake, vertical centerline rake, inlet grid, ring)
 *   - Bidirectional RK4 velocity integration (traces smoothly upstream AND downstream through wakes!)
 *   - Real 3D PBR-lit tubular streamtube geometry colored in linear Crameri LUT space
 *   - Animated glowing smoke pulse shader traveling along each streamline at local speed!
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
    this.seedCount = 48;
    this.tubeRadius = 0.016;
    this.colormap = 'turbo';
    this.animateSmoke = true;
    this.rakeOffset = 0.0;

    this.tubeMesh = null;
    this.smokeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      uniforms: {
        uTime: { value: 0 },
        uAnimate: { value: 1.0 }
      },
      vertexShader: /* glsl */ `
        attribute float aArc;
        attribute vec3 aColor;
        varying vec3 vNormal;
        varying vec3 vColor;
        varying float vArc;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          vColor = aColor;
          vArc = aArc;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform float uAnimate;
        varying vec3 vNormal;
        varying vec3 vColor;
        varying float vArc;
        void main() {
          vec3 N = normalize(vNormal);
          vec3 L = normalize(vec3(0.4, 0.85, 0.35));
          float diff = 0.45 + 0.55 * max(dot(N, L), 0.0);
          vec3 col = vColor * diff;
          float alpha = 0.92;
          if (uAnimate > 0.5) {
            // Smooth moving wind-tunnel smoke filament pulses (HDR > 1.1 triggers crisp selective bloom)
            float wave = fract(vArc * 0.42 - uTime * 0.72);
            float pulse = smoothstep(0.0, 0.14, wave) * (1.0 - smoothstep(0.16, 0.58, wave));
            col = col * (0.68 + 0.85 * pulse) + vec3(0.18, 0.20, 0.24) * pulse;
            alpha = 0.58 + 0.40 * pulse;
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
    if (opts.seedCount !== undefined) this.seedCount = Math.max(8, Math.min(128, opts.seedCount));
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
    for (let c = 0; c < 8; c++) {
      const k = idx[c] * 4;
      ux += macro[k] * w[c];
      uy += macro[k + 1] * w[c];
      uz += macro[k + 2] * w[c];
    }
    out[0] = ux; out[1] = uy; out[2] = uz;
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
    const bH = Math.max(0.4, bMax[1] - bMin[1]);
    const bW = Math.max(0.4, bMax[2] - bMin[2]);
    const bL = Math.max(0.4, bMax[0] - bMin[0]);
    const flowZ = inletDir === '+z' || inletDir === '-z';
    const sign = (inletDir === '-x' || inletDir === '-z') ? -1 : 1;

    const seeds = [];
    const n = this.seedCount;

    if (this.rakeMode === 'centerline') {
      // Classic wind-tunnel vertical smoke rake upstream of nose along symmetry plane!
      for (let i = 0; i < n; i++) {
        const f = (i / Math.max(1, n - 1) - 0.5) * 1.9;
        const y = Math.max(oy + 0.12, Math.min(oy + Ly - 0.12, bcy + f * bH));
        if (!flowZ) {
          const x = bcx - sign * (bL * 0.78 + this.rakeOffset * Lx * 0.25);
          seeds.push([Math.max(ox + 0.15, Math.min(ox + Lx - 0.15, x)), y, bcz]);
        } else {
          const z = bcz - sign * (bW * 0.78 + this.rakeOffset * Lz * 0.25);
          seeds.push([bcx, y, Math.max(oz + 0.15, Math.min(oz + Lz - 0.15, z))]);
        }
      }
    } else if (this.rakeMode === 'wake_ring') {
      // Concentric rings positioned right behind trailing edge to reveal horseshoe / tip vortices!
      const rings = 2;
      const perRing = Math.max(6, Math.floor(n / rings));
      for (let r = 0; r < rings; r++) {
        const rad = (0.42 + r * 0.36) * Math.max(bH, bW) * 0.65;
        for (let i = 0; i < perRing; i++) {
          const a = (i / perRing) * Math.PI * 2;
          const y = Math.max(oy + 0.12, Math.min(oy + Ly - 0.12, bcy + Math.sin(a) * rad));
          if (!flowZ) {
            const x = bcx + sign * (bL * 0.58 + this.rakeOffset * Lx * 0.2);
            seeds.push([Math.max(ox + 0.15, Math.min(ox + Lx - 0.15, x)), y, bcz + Math.cos(a) * rad]);
          } else {
            const z = bcz + sign * (bW * 0.58 + this.rakeOffset * Lz * 0.2);
            seeds.push([bcx + Math.cos(a) * rad, y, Math.max(oz + 0.15, Math.min(oz + Lz - 0.15, z))]);
          }
        }
      }
    } else if (this.rakeMode === 'inlet_grid') {
      const cols = Math.max(3, Math.round(Math.sqrt(n)));
      const rows = Math.max(3, Math.ceil(n / cols));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const u = (c + 0.5) / cols - 0.5;
          const v = (r + 0.5) / rows - 0.5;
          if (!flowZ) {
            const x = sign > 0 ? (ox + Lx * 0.08) : (ox + Lx * 0.92);
            seeds.push([x, oy + Ly * (0.5 + v * 0.78), oz + Lz * (0.5 + u * 0.78)]);
          } else {
            const z = sign > 0 ? (oz + Lz * 0.08) : (oz + Lz * 0.92);
            seeds.push([ox + Lx * (0.5 + u * 0.78), oy + Ly * (0.5 + v * 0.78), z]);
          }
        }
      }
    } else {
      // Default 'body_rake': dense focused 3D box rake strictly aimed at the model & wake!
      const ny = Math.max(4, Math.round(Math.sqrt(n * 1.1)));
      const nz = Math.max(3, Math.ceil(n / ny));
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nz; i++) {
          const fy = (j / Math.max(1, ny - 1) - 0.5) * 1.45;
          const fz = (i / Math.max(1, nz - 1) - 0.5) * 1.35;
          const y = Math.max(oy + 0.12, Math.min(oy + Ly - 0.12, bcy + fy * bH));
          if (!flowZ) {
            const x = bcx - sign * (bL * 0.72 + this.rakeOffset * Lx * 0.25);
            seeds.push([Math.max(ox + 0.15, Math.min(ox + Lx - 0.15, x)), y, bcz + fz * bW]);
          } else {
            const z = bcz - sign * (bW * 0.72 + this.rakeOffset * Lz * 0.25);
            seeds.push([bcx + fz * bL, y, Math.max(oz + 0.15, Math.min(oz + Lz - 0.15, z))]);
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

    for (let s = 0; s < maxSteps; s++) {
      if (!this._sampleVel(macro, mask, res, origin, dx, x, y, z, k1)) break;
      const m1 = Math.hypot(k1[0], k1[1], k1[2]);
      if (m1 < 1e-5) break;
      const inv1 = dirSign / m1;
      const d1x = k1[0] * inv1, d1y = k1[1] * inv1, d1z = k1[2] * inv1;

      if (!this._sampleVel(macro, mask, res, origin, dx, x + 0.5 * ds * d1x, y + 0.5 * ds * d1y, z + 0.5 * ds * d1z, k2)) break;
      const m2 = Math.hypot(k2[0], k2[1], k2[2]) || m1;
      const inv2 = dirSign / m2;
      const d2x = k2[0] * inv2, d2y = k2[1] * inv2, d2z = k2[2] * inv2;

      if (!this._sampleVel(macro, mask, res, origin, dx, x + 0.5 * ds * d2x, y + 0.5 * ds * d2y, z + 0.5 * ds * d2z, k3)) break;
      const m3 = Math.hypot(k3[0], k3[1], k3[2]) || m2;
      const inv3 = dirSign / m3;
      const d3x = k3[0] * inv3, d3y = k3[1] * inv3, d3z = k3[2] * inv3;

      if (!this._sampleVel(macro, mask, res, origin, dx, x + ds * d3x, y + ds * d3y, z + ds * d3z, k4)) break;
      const m4 = Math.hypot(k4[0], k4[1], k4[2]) || m3;
      const inv4 = dirSign / m4;
      const d4x = k4[0] * inv4, d4y = k4[1] * inv4, d4z = k4[2] * inv4;

      x += (ds / 6) * (d1x + 2 * d2x + 2 * d3x + d4x);
      y += (ds / 6) * (d1y + 2 * d2y + 2 * d3y + d4y);
      z += (ds / 6) * (d1z + 2 * d2z + 2 * d3z + d4z);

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
    const ds = voxel.dx * 0.65;
    const maxFwd = Math.min(220, Math.round(Math.max(...voxel.res) * 2.4));
    const maxBwd = this.rakeMode === 'wake_ring' ? Math.round(maxFwd * 0.45) : Math.round(maxFwd * 0.25);
    const uInf = Math.max(1e-5, scaling.uLattice);
    const radialSegs = 5;
    const rad = Math.max(0.006, this.tubeRadius * Math.min(...voxel.domainSize) * 0.22);

    const positions = [];
    const normals = [];
    const colors = [];
    const arcs = [];
    const indices = [];
    const rgb = [0, 0, 0];

    for (const seed of seeds) {
      const bwd = this._integrateDirection(macro, mask, voxel, seed, -1, maxBwd, ds);
      const fwd = this._integrateDirection(macro, mask, voxel, seed, 1, maxFwd, ds);

      // Stitch backward (reversed) + seed + forward into one continuous trajectory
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
      if (nPts < 3) continue;

      const baseVertex = positions.length / 3;
      let arcLen = 0;

      // Parallel-transport frame along the tube (zero Frenet twist flips!)
      let prevTx = 1, prevTy = 0, prevTz = 0;
      let nx = 0, ny = 1, nz = 0;

      for (let i = 0; i < nPts; i++) {
        const px = linePts[i * 3], py = linePts[i * 3 + 1], pz = linePts[i * 3 + 2];
        const iPrev = Math.max(0, i - 1);
        const iNext = Math.min(nPts - 1, i + 1);
        let tx = linePts[iNext * 3] - linePts[iPrev * 3];
        let ty = linePts[iNext * 3 + 1] - linePts[iPrev * 3 + 1];
        let tz = linePts[iNext * 3 + 2] - linePts[iPrev * 3 + 2];
        const tLen = Math.hypot(tx, ty, tz) || 1;
        tx /= tLen; ty /= tLen; tz /= tLen;

        if (i > 0) {
          arcLen += Math.hypot(px - linePts[(i - 1) * 3], py - linePts[(i - 1) * 3 + 1], pz - linePts[(i - 1) * 3 + 2]);
        } else {
          // Initialize orthogonal normal
          if (Math.abs(ty) > 0.9) { nx = 1; ny = 0; nz = 0; }
          else { nx = 0; ny = 1; nz = 0; }
        }
        // Re-orthogonalize normal against tangent
        const dotTN = tx * nx + ty * ny + tz * nz;
        nx -= dotTN * tx; ny -= dotTN * ty; nz -= dotTN * tz;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        nx /= nLen; ny /= nLen; nz /= nLen;
        const bx = ty * nz - tz * ny;
        const by = tz * nx - tx * nz;
        const bz = tx * ny - ty * nx;
        prevTx = tx; prevTy = ty; prevTz = tz;

        const tColor = Math.max(0, Math.min(1, lineSpds[i] / (uInf * 1.45)));
        sampleColormap(this.colormap, tColor, rgb, true);

        for (let r = 0; r < radialSegs; r++) {
          const ang = (r / radialSegs) * Math.PI * 2;
          const ca = Math.cos(ang), sa = Math.sin(ang);
          const vnx = ca * nx + sa * bx;
          const vny = ca * ny + sa * by;
          const vnz = ca * nz + sa * bz;
          positions.push(px + vnx * rad, py + vny * rad, pz + vnz * rad);
          normals.push(vnx, vny, vnz);
          colors.push(rgb[0], rgb[1], rgb[2]);
          arcs.push(arcLen);
        }

        if (i > 0) {
          const r0 = baseVertex + (i - 1) * radialSegs;
          const r1 = baseVertex + i * radialSegs;
          for (let r = 0; r < radialSegs; r++) {
            const rn = (r + 1) % radialSegs;
            indices.push(r0 + r, r1 + r, r1 + rn);
            indices.push(r0 + r, r1 + rn, r0 + rn);
          }
        }
      }
    }

    if (positions.length >= 9) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geom.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
      geom.setAttribute('aArc', new THREE.Float32BufferAttribute(arcs, 1));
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
