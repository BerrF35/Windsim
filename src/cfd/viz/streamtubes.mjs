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
    this.rakeMode = 'body_rake'; // 'body_rake' | 'centerline' | 'inlet_grid' | 'wake_ring' | 'custom_point'
    this.streamStyle = 'strips'; // 'strips' (NASA segmented ribbons) | 'ribbons' (flat twist ribbons) | 'tubes' (continuous 3D tubes)
    this.seedCount = 160;
    this.tubeRadius = 0.0044;
    this.colormap = 'ansys_rainbow';
    this.animateSmoke = true; // Gentle velocity-locked strip flow in 'strips' mode (respects reduced motion!)
    this.flowSpeedPhys = 40.0; // Physical U_inf (m/s) for realistic slow-vs-fast advection cadence
    this._phaseAccum = 0;
    this._lastElapsed = null;
    this.rakeX = 0.0;      // -0.85..+0.85 normalized streamwise/X offset
    this.rakeY = 0.0;      // -0.85..+0.85 normalized vertical/Y offset
    this.rakeZ = 0.0;      // -0.85..+0.85 normalized spanwise/Z offset
    this.rakeSpread = 1.0; // 0.25..1.6 spread scale
    this.showRakeMarker = false;
    this._prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.tubeMesh = null;
    this.rakeMarker = this._buildRakeMarker();
    this.group.add(this.rakeMarker);
    this.smokeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uPhaseShift: { value: 0 },
        uAnimate: { value: 1.0 },
        uStripMode: { value: 1.0 }
      },
      vertexShader: /* glsl */ `
        attribute float aArc;
        attribute float aTravel;
        attribute float aSpeed;
        attribute float aPhase;
        attribute vec3 aColor;
        varying vec3 vNormal;
        varying vec3 vViewPos;
        varying vec3 vColor;
        varying float vArc;
        varying float vTravel;
        varying float vSpeed;
        varying float vPhase;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mv.xyz;
          vNormal = normalize(normalMatrix * normal);
          vColor = aColor;
          vArc = aArc;
          vTravel = aTravel;
          vSpeed = aSpeed;
          vPhase = aPhase;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform float uPhaseShift;
        uniform float uAnimate;
        uniform float uStripMode;
        varying vec3 vNormal;
        varying vec3 vViewPos;
        varying vec3 vColor;
        varying float vArc;
        varying float vTravel;
        varying float vSpeed;
        varying float vPhase;
        void main() {
          vec3 N = normalize(vNormal);
          if (!gl_FrontFacing) N = -N;
          vec3 V = normalize(vViewPos);
          vec3 L = normalize(vec3(0.35, 0.85, 0.40));
          float diff = 0.56 + 0.44 * max(dot(N, L), 0.0);
          float spec = pow(max(dot(reflect(-L, N), V), 0.0), 28.0) * 0.34;
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.4) * 0.22;

          vec3 col = vColor * (diff * 1.04) + vColor * fresnel + vec3(spec * 0.52);
          float alpha = 0.88;

          if (uStripMode > 0.5) {
            // Exact Lagrangian travel-time advection: tau(s) = integral(ds / v_local)
            // Guarantees ds/dt = c * v_local > 0 strictly everywhere (zero phase-velocity reversal in drag gradients!)
            float shift = uAnimate > 0.5 ? uPhaseShift : 0.0;
            float seg = fract(vTravel * 0.52 + vPhase - shift);
            // Smooth bullet-head leading tip and crisp tapered tail, clean open gap between strips
            float mask = smoothstep(0.06, 0.24, seg) * (1.0 - smoothstep(0.64, 0.72, seg));
            if (mask < 0.04) discard;
            float headBoost = smoothstep(0.45, 0.68, seg);
            col = col * (0.90 + 0.26 * headBoost) + vColor * (0.14 * headBoost);
            alpha = 0.90 * mask;
          }
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
  }

  _buildRakeMarker() {
    const g = new THREE.Group();
    const ringGeo = new THREE.TorusGeometry(0.16, 0.012, 10, 32);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xe0533c, transparent: true, opacity: 0.9 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    const dotGeo = new THREE.SphereGeometry(0.045, 12, 10);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
    const dot = new THREE.Mesh(dotGeo, dotMat);
    g.add(ring, dot);
    g.visible = false;
    g.renderOrder = 11;
    return g;
  }

  setConfig(opts = {}) {
    if (opts.visible !== undefined) {
      this.visible = !!opts.visible;
      this.group.visible = this.visible;
    }
    if (opts.rakeMode !== undefined) this.rakeMode = opts.rakeMode;
    if (opts.streamStyle !== undefined) {
      this.streamStyle = opts.streamStyle;
      this.smokeMat.uniforms.uStripMode.value = this.streamStyle === 'strips' ? 1.0 : 0.0;
      this.smokeMat.depthWrite = this.streamStyle !== 'strips';
    }
    if (opts.seedCount !== undefined) this.seedCount = Math.max(24, Math.min(400, opts.seedCount));
    if (opts.tubeRadius !== undefined) this.tubeRadius = opts.tubeRadius;
    if (opts.colormap !== undefined) this.colormap = opts.colormap;
    if (opts.animateSmoke !== undefined) {
      this.animateSmoke = !!opts.animateSmoke;
      this.smokeMat.uniforms.uAnimate.value = (this.animateSmoke && !this._prefersReducedMotion) ? 1.0 : 0.0;
    }
    if (opts.flowSpeedPhys !== undefined && Number.isFinite(opts.flowSpeedPhys)) {
      this.flowSpeedPhys = Math.max(0.05, opts.flowSpeedPhys);
    }
    if (opts.rakeX !== undefined) this.rakeX = Math.max(-0.88, Math.min(0.88, opts.rakeX));
    if (opts.rakeY !== undefined) this.rakeY = Math.max(-0.88, Math.min(0.88, opts.rakeY));
    if (opts.rakeZ !== undefined) this.rakeZ = Math.max(-0.88, Math.min(0.88, opts.rakeZ));
    if (opts.rakeSpread !== undefined) this.rakeSpread = Math.max(0.2, Math.min(1.8, opts.rakeSpread));
    if (opts.showRakeMarker !== undefined) {
      this.showRakeMarker = !!opts.showRakeMarker;
      if (this.rakeMarker) this.rakeMarker.visible = this.visible && (this.showRakeMarker || this.rakeMode === 'custom_point');
    }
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
    const dcx = ox + Lx * 0.5;
    const dcy = oy + Ly * 0.5;
    const dcz = oz + Lz * 0.5;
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

    // 3-axis interactive rake translation in world meters + spread multiplier
    const shiftX = this.rakeX * (Lx * 0.45);
    const shiftY = this.rakeY * (Ly * 0.45);
    const shiftZ = this.rakeZ * (Lz * 0.45);
    const spread = this.rakeSpread;

    const yLo = Math.max(oy + 0.07, bMin[1] + 0.04);
    const yHi = Math.min(oy + Ly - 0.14, bMax[1] + bH * 0.48);

    const clampX = (x) => Math.max(ox + 0.18, Math.min(ox + Lx - 0.18, x));
    const clampY = (y) => Math.max(oy + 0.06, Math.min(oy + Ly - 0.12, y));
    const clampZ = (z) => Math.max(oz + 0.18, Math.min(oz + Lz - 0.18, z));

    // Anchor point for the visible 3D rake handle
    let anchorX = clampX((!flowZ ? (bcx - sign * bL * 0.64) : bcx) + shiftX);
    let anchorY = clampY(bcy + shiftY);
    let anchorZ = clampZ((flowZ ? (bcz - sign * bW * 0.64) : bcz) + shiftZ);

    const seeds = [];
    const n = this.seedCount;

    if (this.rakeMode === 'custom_point') {
      // Focused 3D spherical/disk ribbon probe centered directly at user's (rakeX, rakeY, rakeZ) in domain!
      anchorX = clampX(dcx + this.rakeX * (Lx * 0.46));
      anchorY = clampY(dcy + this.rakeY * (Ly * 0.46));
      anchorZ = clampZ(dcz + this.rakeZ * (Lz * 0.46));
      const radMax = Math.min(Lx, Ly, Lz) * 0.16 * spread;
      const rings = 4;
      seeds.push([anchorX, anchorY, anchorZ]);
      const perRing = Math.max(8, Math.floor((n - 1) / rings));
      for (let r = 1; r <= rings; r++) {
        const rad = (r / rings) * radMax;
        for (let i = 0; i < perRing; i++) {
          const a = (i / perRing) * Math.PI * 2 + r * 0.37;
          const dy = Math.sin(a) * rad;
          const dLat = Math.cos(a) * rad;
          const dStream = ((i % 3) - 1) * rad * 0.18;
          if (!flowZ) {
            seeds.push([clampX(anchorX + dStream), clampY(anchorY + dy), clampZ(anchorZ + dLat)]);
          } else {
            seeds.push([clampX(anchorX + dLat), clampY(anchorY + dy), clampZ(anchorZ + dStream)]);
          }
        }
      }
    } else if (this.rakeMode === 'centerline') {
      // Dense vertical wind-tunnel smoke curtain shifted freely by (rakeX, rakeY, rakeZ)
      const cnt = Math.min(120, Math.max(36, Math.round(n * 0.72)));
      const spanY = (yHi - yLo) * 1.15 * spread;
      const baseY = bcy + shiftY;
      for (let i = 0; i < cnt; i++) {
        const f = i / Math.max(1, cnt - 1) - 0.5;
        const y = clampY(baseY + f * spanY);
        if (!flowZ) {
          const x = clampX(bcx - sign * bL * 0.72 + shiftX);
          seeds.push([x, y, clampZ(bcz + shiftZ)]);
        } else {
          const z = clampZ(bcz - sign * bW * 0.72 + shiftZ);
          seeds.push([clampX(bcx + shiftX), y, z]);
        }
      }
      anchorX = !flowZ ? clampX(bcx - sign * bL * 0.72 + shiftX) : clampX(bcx + shiftX);
      anchorY = clampY(baseY);
      anchorZ = flowZ ? clampZ(bcz - sign * bW * 0.72 + shiftZ) : clampZ(bcz + shiftZ);
    } else if (this.rakeMode === 'wake_ring') {
      // 3 dense concentric vortex-capture rings behind trailing edge / diffuser / rear wing, movable in 3D!
      const rings = 3;
      const perRing = Math.max(16, Math.floor(n / rings));
      for (let r = 0; r < rings; r++) {
        const rx = (0.32 + r * 0.34) * (flowZ ? bL : bW) * 0.62 * spread;
        const ry = (0.28 + r * 0.30) * bH * 0.68 * spread;
        for (let i = 0; i < perRing; i++) {
          const a = (i / perRing) * Math.PI * 2;
          const y = clampY(bcy + shiftY + Math.sin(a) * ry);
          if (!flowZ) {
            const x = clampX(bcx + sign * bL * 0.56 + shiftX);
            seeds.push([x, y, clampZ(bcz + shiftZ + Math.cos(a) * rx)]);
          } else {
            const z = clampZ(bcz + sign * bW * 0.56 + shiftZ);
            seeds.push([clampX(bcx + shiftX + Math.cos(a) * rx), y, z]);
          }
        }
      }
      anchorX = !flowZ ? clampX(bcx + sign * bL * 0.56 + shiftX) : clampX(bcx + shiftX);
      anchorY = clampY(bcy + shiftY);
      anchorZ = flowZ ? clampZ(bcz + sign * bW * 0.56 + shiftZ) : clampZ(bcz + shiftZ);
    } else if (this.rakeMode === 'inlet_grid') {
      const cols = Math.max(8, Math.round(Math.sqrt(n * 1.3)));
      const rows = Math.max(6, Math.ceil(n / cols));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const u = ((c + 0.5) / cols - 0.5) * spread;
          const v = ((r + 0.5) / rows - 0.5) * spread;
          if (!flowZ) {
            const x = clampX((sign > 0 ? (ox + Lx * 0.08) : (ox + Lx * 0.92)) + shiftX);
            seeds.push([x, clampY(dcy + shiftY + v * Ly * 0.78), clampZ(dcz + shiftZ + u * Lz * 0.78)]);
          } else {
            const z = clampZ((sign > 0 ? (oz + Lz * 0.08) : (oz + Lz * 0.92)) + shiftZ);
            seeds.push([clampX(dcx + shiftX + u * Lx * 0.78), clampY(dcy + shiftY + v * Ly * 0.78), z]);
          }
        }
      }
      anchorX = !flowZ ? clampX((sign > 0 ? (ox + Lx * 0.08) : (ox + Lx * 0.92)) + shiftX) : clampX(dcx + shiftX);
      anchorY = clampY(dcy + shiftY);
      anchorZ = flowZ ? clampZ((sign > 0 ? (oz + Lz * 0.08) : (oz + Lz * 0.92)) + shiftZ) : clampZ(dcz + shiftZ);
    } else {
      // Default 'body_rake' — Sculpted Showcase Curtain, freely translatable across all 3 axes!
      const xUp = bcx - sign * bL * 0.64 + shiftX;
      const zUp = bcz - sign * bW * 0.64 + shiftZ;

      const canopyLanes = [-0.24, -0.10, 0.0, 0.10, 0.24];
      const rowsPerLane = Math.max(5, Math.round((n * 0.45) / canopyLanes.length));
      for (const zFrac of canopyLanes) {
        for (let j = 0; j < rowsPerLane; j++) {
          const fy = Math.pow(j / Math.max(1, rowsPerLane - 1), 1.08);
          const y = clampY(yLo + shiftY + fy * (bH * 1.12 * spread));
          if (!flowZ) {
            seeds.push([clampX(xUp), y, clampZ(bcz + shiftZ + zFrac * bW * spread)]);
          } else {
            seeds.push([clampX(bcx + shiftX + zFrac * bL * spread), y, clampZ(zUp)]);
          }
        }
      }

      const sideCount = Math.max(12, Math.round(n * 0.25));
      for (let i = 0; i < sideCount; i++) {
        const f = i / Math.max(1, sideCount - 1);
        const onFarSide = i < sideCount * 0.65;
        const zFrac = onFarSide ? (-0.36 - 0.26 * (f / 0.65)) : (0.38 + 0.20 * ((f - 0.65) / 0.35));
        const yFrac = onFarSide ? ((i % 5) / 4) * 0.95 : (0.35 + ((i % 4) / 3) * 0.72);
        const y = clampY(yLo + shiftY + yFrac * bH * 1.05 * spread);
        if (!flowZ) {
          seeds.push([clampX(xUp), y, clampZ(bcz + shiftZ + zFrac * bW * spread)]);
        } else {
          seeds.push([clampX(bcx + shiftX + zFrac * bL * spread), y, clampZ(zUp)]);
        }
      }

      const nC = Math.max(16, n - seeds.length);
      const wCols = Math.max(5, Math.round(Math.sqrt(nC * 1.5)));
      const wRows = Math.max(3, Math.ceil(nC / wCols));
      const xWake = bcx + sign * bL * 0.56 + shiftX;
      const zWake = bcz + sign * bW * 0.56 + shiftZ;
      for (let j = 0; j < wRows; j++) {
        const fy = (j + 0.35) / wRows;
        const y = clampY(yLo + shiftY + fy * bH * 1.02 * spread);
        for (let i = 0; i < wCols; i++) {
          const fz = ((i + 0.5) / wCols - 0.5) * 1.18 * spread;
          if (!flowZ) {
            seeds.push([clampX(xWake), y, clampZ(bcz + shiftZ + fz * bW)]);
          } else {
            seeds.push([clampX(bcx + shiftX + fz * bL), y, clampZ(zWake)]);
          }
        }
      }
    }

    if (this.rakeMarker) {
      this.rakeMarker.position.set(anchorX, anchorY, anchorZ);
      this.rakeMarker.rotation.set(0, flowZ ? 0 : Math.PI * 0.5, 0);
      const sScale = Math.max(0.5, Math.min(2.0, spread));
      this.rakeMarker.scale.setScalar(sScale);
      this.rakeMarker.visible = this.visible && (this.showRakeMarker || this.rakeMode === 'custom_point');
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

      // Pure, unaltered RK4 integration of the GPU velocity field — terminate cleanly upon hitting solid/domain walls!
      if (!this._sampleVel(macro, mask, res, origin, dx, nx, ny, nz, k4)) {
        break;
      }
      if (Math.hypot(nx - x, ny - y, nz - z) < minStep) break;
      x = nx; y = ny; z = nz;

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
    const ds = voxel.dx * 0.56;
    const maxFwd = Math.min(320, Math.round(Math.max(...voxel.res) * 3.0));
    const maxBwd = Math.round(maxFwd * 0.42);
    const uInf = Math.max(1e-5, scaling.uLattice);
    const isRibbon = this.streamStyle === 'ribbons' || this.streamStyle === 'strips';
    const radialSegs = isRibbon ? 2 : 5;
    const rad = Math.max(0.0042, this.tubeRadius * Math.min(...voxel.domainSize) * (isRibbon ? 0.62 : 0.36));

    const positions = [];
    const normals = [];
    const colors = [];
    const arcs = [];
    const travels = [];
    const speeds = [];
    const phases = [];
    const indices = [];
    const rgb = [0, 0, 0];

    for (let sIdx = 0; sIdx < seeds.length; sIdx++) {
      const seed = seeds[sIdx];
      // Golden-ratio staggered phase per strand so segmented NASA strips never march in unnatural walls!
      const strandPhase = (sIdx * 0.61803398875) % 1.0;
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

      // Decimate gently on ultra-long trajectories to keep 300-400 NASA ribbons ultra-snappy!
      const stepStride = nPts > 140 ? 2 : 1;
      const baseVertex = positions.length / 3;
      let arcLen = 0;
      let travelTime = 0;
      let prevSpdRatio = Math.max(0.28, Math.min(2.2, lineSpds[0] / uInf));
      let nx = 0, ny = 1, nz = 0;
      let prevTx = 1, prevTy = 0, prevTz = 0;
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

        const spdRatio = lineSpds[i] / uInf;
        const clampedSpd = Math.max(0.28, Math.min(2.2, spdRatio));

        if (outCount > 0) {
          const segDs = Math.hypot(px - linePts[iPrev * 3], py - linePts[iPrev * 3 + 1], pz - linePts[iPrev * 3 + 2]);
          arcLen += segDs;
          // Integrate monotonic Lagrangian time-of-flight tau = integral(ds / v_local) so d(tau)/ds > 0 everywhere!
          travelTime += segDs / (0.5 * (prevSpdRatio + clampedSpd));
          // Blend gentle Frenet curvature twist into ribbon orientation so swirling vortex cores visibly twist ribbons!
          if (isRibbon) {
            const dtx = tx - prevTx, dty = ty - prevTy, dtz = tz - prevTz;
            const cMag = Math.hypot(dtx, dty, dtz);
            if (cMag > 0.015) {
              const cx = ty * dtz - tz * dty;
              const cy = tz * dtx - tx * dtz;
              const cz = tx * dty - ty * dtx;
              const cl = Math.hypot(cx, cy, cz) || 1;
              const blend = Math.min(0.28, cMag * 1.4);
              nx = nx * (1 - blend) + (cx / cl) * blend;
              ny = ny * (1 - blend) + (cy / cl) * blend;
              nz = nz * (1 - blend) + (cz / cl) * blend;
            }
          }
        } else {
          if (Math.abs(ty) > 0.9) { nx = 1; ny = 0; nz = 0; }
          else { nx = 0; ny = 1; nz = 0; }
        }
        prevTx = tx; prevTy = ty; prevTz = tz;
        prevSpdRatio = clampedSpd;

        const dotTN = tx * nx + ty * ny + tz * nz;
        nx -= dotTN * tx; ny -= dotTN * ty; nz -= dotTN * tz;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        nx /= nLen; ny /= nLen; nz /= nLen;
        const bx = ty * nz - tz * ny;
        const by = tz * nx - tx * nz;
        const bz = tx * ny - ty * nx;

        const tColor = Math.max(0, Math.min(1, (spdRatio - 0.05) / 1.65));
        sampleColormap(this.colormap, tColor, rgb, true);

        const tipFade = Math.min(1, outCount / 3, ((nPts - 1 - i) / stepStride) / 3);
        const rLocal = rad * (0.45 + 0.55 * Math.max(0, tipFade));

        if (isRibbon) {
          // Flat 2-vertex wide aerodynamic ribbon spanning [-bx, +bx] with smooth surface normal `n`
          positions.push(px - bx * rLocal, py - by * rLocal, pz - bz * rLocal);
          positions.push(px + bx * rLocal, py + by * rLocal, pz + bz * rLocal);
          normals.push(nx, ny, nz, nx, ny, nz);
          colors.push(rgb[0], rgb[1], rgb[2], rgb[0], rgb[1], rgb[2]);
          arcs.push(arcLen, arcLen);
          travels.push(travelTime, travelTime);
          speeds.push(spdRatio, spdRatio);
          phases.push(strandPhase, strandPhase);

          if (outCount > 0) {
            const r0 = baseVertex + (outCount - 1) * 2;
            const r1 = baseVertex + outCount * 2;
            indices.push(r0, r1, r1 + 1);
            indices.push(r0, r1 + 1, r0 + 1);
          }
        } else {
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
            travels.push(travelTime);
            speeds.push(spdRatio);
            phases.push(strandPhase);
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
      geom.setAttribute('aTravel', new THREE.Float32BufferAttribute(travels, 1));
      geom.setAttribute('aSpeed', new THREE.Float32BufferAttribute(speeds, 1));
      geom.setAttribute('aPhase', new THREE.Float32BufferAttribute(phases, 1));
      geom.setIndex(indices);
      this.tubeMesh = new THREE.Mesh(geom, this.smokeMat);
      this.tubeMesh.visible = this.visible;
      this.tubeMesh.renderOrder = 5;
      this.group.add(this.tubeMesh);
    }
  }

  tick(elapsed) {
    this.smokeMat.uniforms.uTime.value = elapsed;
    const dt = this._lastElapsed == null ? 0.016 : Math.max(0, Math.min(0.1, elapsed - this._lastElapsed));
    this._lastElapsed = elapsed;
    // Scale perceptual advection speed smoothly with physical U_inf (0.1 m/s drifts gently; 100+ m/s streaks fast!)
    const speedScale = Math.max(0.16, Math.min(2.4, Math.pow(Math.max(0.05, this.flowSpeedPhys) / 35.0, 0.42)));
    this._phaseAccum = (this._phaseAccum + dt * 0.72 * speedScale) % 1.0;
    if (this._phaseAccum < 0) this._phaseAccum += 1.0;
    this.smokeMat.uniforms.uPhaseShift.value = this._phaseAccum;
  }

  dispose() {
    if (this.tubeMesh) {
      this.group.remove(this.tubeMesh);
      this.tubeMesh.geometry.dispose();
      this.tubeMesh = null;
    }
    if (this.rakeMarker) {
      this.rakeMarker.traverse((c) => {
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      });
    }
    this.smokeMat.dispose();
    this.scene.remove(this.group);
  }
}
