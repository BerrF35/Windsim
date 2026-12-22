/**
 * WindSim v3.0 — Continuous Trilinear 3D-Texture Cut Plane with 2D LIC & fwidth() Isolines
 *
 * Replaces v2's voxel-snapping 2D DataTexture slice with a WebGL2 GLSL3 Data3DTexture slice:
 *   - Smooth continuous sub-voxel trilinear slicing along X, Y, Z, OR arbitrary oblique tilt angle
 *   - Real-time GPU 2D Line Integral Convolution (Cabral & Leedom, SIGGRAPH 1993)
 *   - Screen-space anti-aliased contour isolines via fwidth()
 *   - Solid-body crisp silhouette masking inside the slice
 *   - Optional instanced 2D/3D velocity vector arrow glyphs across the slice plane
 */

import { THREE } from '../../render/three-bridge.mjs';
import { createColormapTexture } from '../../shared/colormaps.mjs';

export class SliceLICVisualizer {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'CFDSliceLICGroup';
    this.scene.add(this.group);

    this.cmapTex = createColormapTexture(THREE, 'batlow');
    this.axis = 'z';
    this.positionNorm = 0.0; // -1..+1 across domain axis
    this.obliqueYawDeg = 0;
    this.obliquePitchDeg = 0;
    this.domainSize = [8, 4, 4];
    this.origin = [-4, -2, -2];
    this.visible = true;
    this.hasField = false;
    this.group.visible = false;

    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      uniforms: {
        uMacroTex: { value: null },
        uDerivedTex: { value: null },
        uMaskTex: { value: null },
        uColormap: { value: this.cmapTex },
        uOrigin: { value: new THREE.Vector3(-4, -2, -2) },
        uDomainSize: { value: new THREE.Vector3(8, 4, 4) },
        uFieldMode: { value: 0 }, // 0=|u|/Uinf, 1=Cp, 2=Vorticity, 3=Q-Criterion, 4=Ux stream
        uRangeMin: { value: 0.0 },
        uRangeMax: { value: 1.45 },
        uOpacity: { value: 0.90 },
        uShowLIC: { value: 1.0 },
        uShowIsolines: { value: 1.0 },
        uTime: { value: 0.0 },
        uHasField: { value: 0.0 },
        uHighlight: { value: 0.0 }
      },
      vertexShader: /* glsl */ `
        out vec3 vWorldPos;
        out vec2 vUv;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        precision highp sampler3D;

        uniform sampler3D uMacroTex;
        uniform sampler3D uDerivedTex;
        uniform sampler3D uMaskTex;
        uniform sampler2D uColormap;
        uniform vec3 uOrigin;
        uniform vec3 uDomainSize;
        uniform int uFieldMode;
        uniform float uRangeMin;
        uniform float uRangeMax;
        uniform float uOpacity;
        uniform float uShowLIC;
        uniform float uShowIsolines;
        uniform float uTime;
        uniform float uHasField;
        uniform float uHighlight;

        in vec3 vWorldPos;
        in vec2 vUv;
        out vec4 fragColor;

        float hash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        float valueNoise(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = mix(hash31(i), hash31(i + vec3(1,0,0)), f.x);
          float b = mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x);
          float c = mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x);
          float d = mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x);
          return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
        }

        void main() {
          if (uHasField < 0.5) discard;
          vec3 uvw = (vWorldPos - uOrigin) / max(uDomainSize, vec3(1e-4));
          if (any(lessThan(uvw, vec3(0.002))) || any(greaterThan(uvw, vec3(0.998)))) discard;

          float maskVal = texture(uMaskTex, uvw).r;
          if (maskVal > 0.35) discard; // crisp cut-out around solid CAD geometry!

          vec4 mac = texture(uMacroTex, uvw);
          vec4 der = texture(uDerivedTex, uvw);

          float val = der.w; // |u| / U_inf
          if (uFieldMode == 1) val = der.z;       // Cp
          else if (uFieldMode == 2) val = der.x;  // Vorticity |omega|
          else if (uFieldMode == 3) val = der.y;  // Q-criterion
          else if (uFieldMode == 4) val = mac.x;  // Ux

          float span = max(1e-5, uRangeMax - uRangeMin);
          float t = clamp((val - uRangeMin) / span, 0.0, 1.0);
          vec3 col = texture(uColormap, vec2(t, 0.5)).rgb;

          // GPU Line Integral Convolution (Cabral & Leedom 1993) — 15-tap bidirectional streamline integration
          if (uShowLIC > 0.5) {
            vec3 p = uvw;
            float sum = 0.0;
            float wTotal = 0.0;
            float ds = 0.0065;
            float freq = 96.0;
            float phase = fract(uTime * 0.32) * 2.0;

            // Forward integration
            vec3 pf = p;
            for (int i = 0; i < 8; i++) {
              float w = 1.0 - float(i) / 8.5;
              vec3 v = texture(uMacroTex, clamp(pf, vec3(0.005), vec3(0.995))).xyz;
              float vm = length(v);
              if (vm > 1e-5) pf += (v / vm) * ds;
              sum += valueNoise(pf * freq - vec3(phase, 0.0, 0.0)) * w;
              wTotal += w;
            }
            // Backward integration
            vec3 pb = p;
            for (int i = 1; i < 8; i++) {
              float w = 1.0 - float(i) / 8.5;
              vec3 v = texture(uMacroTex, clamp(pb, vec3(0.005), vec3(0.995))).xyz;
              float vm = length(v);
              if (vm > 1e-5) pb -= (v / vm) * ds;
              sum += valueNoise(pb * freq - vec3(phase, 0.0, 0.0)) * w;
              wTotal += w;
            }
            float lic = sum / max(wTotal, 1e-4);
            float contrast = smoothstep(0.28, 0.72, lic);
            col = mix(col * 0.72, col * 1.16 + vec3(0.03), contrast);
          }

          // Screen-space anti-aliased contour isolines
          if (uShowIsolines > 0.5) {
            float levels = t * 14.0;
            float fw = max(fwidth(levels), 1e-4);
            float line = 1.0 - smoothstep(0.0, fw * 1.25, abs(fract(levels - 0.5) - 0.5));
            col = mix(col, vec3(0.05, 0.06, 0.09), line * 0.44);
          }

          // Clean thin border highlight around cut-plane perimeter (glows crisp orange when dragging in 3D!)
          float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
          float borderW = mix(0.006, 0.014, uHighlight);
          float border = 1.0 - smoothstep(0.002, borderW, edgeDist);
          vec3 borderCol = mix(vec3(0.85, 0.88, 0.92), vec3(0.95, 0.42, 0.24), uHighlight);
          col = mix(col, borderCol, border * mix(0.55, 0.95, uHighlight));

          fragColor = vec4(col, uOpacity);
        }
      `
    });

    this.planeMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material);
    this.planeMesh.renderOrder = 4;
    this.group.add(this.planeMesh);

    // Instanced velocity vector glyphs on the slice plane (toggleable)
    this.glyphMesh = null;
    this.showVectors = false;
    this._setupVectorGlyphs();
  }

  _setupVectorGlyphs() {
    const cone = new THREE.ConeGeometry(0.032, 0.14, 6);
    cone.translate(0, 0.07, 0);
    const mat = new THREE.MeshBasicMaterial({ color: 0xf8fafc, transparent: true, opacity: 0.85 });
    this.glyphMesh = new THREE.InstancedMesh(cone, mat, 400);
    this.glyphMesh.visible = false;
    this.glyphMesh.frustumCulled = false;
    this.group.add(this.glyphMesh);
  }

  setDomain(domainSize, origin) {
    this.domainSize = domainSize.slice();
    this.origin = origin.slice();
    this.material.uniforms.uDomainSize.value.set(domainSize[0], domainSize[1], domainSize[2]);
    this.material.uniforms.uOrigin.value.set(origin[0], origin[1], origin[2]);
    this._updateTransform();
  }

  setTextures(macroTex, derivedTex, maskTex) {
    if (macroTex) this.material.uniforms.uMacroTex.value = macroTex;
    if (derivedTex) this.material.uniforms.uDerivedTex.value = derivedTex;
    if (maskTex) this.material.uniforms.uMaskTex.value = maskTex;
    this.hasField = !!macroTex;
    this.material.uniforms.uHasField.value = this.hasField ? 1.0 : 0.0;
    this.group.visible = this.visible && this.hasField;
    if (!this.hasField && this.glyphMesh) this.glyphMesh.visible = false;
  }

  setColormap(name) {
    const next = createColormapTexture(THREE, name);
    if (this.cmapTex) this.cmapTex.dispose();
    this.cmapTex = next;
    this.material.uniforms.uColormap.value = next;
  }

  setConfig(opts = {}) {
    if (opts.axis !== undefined) this.axis = opts.axis;
    if (opts.positionNorm !== undefined) this.positionNorm = opts.positionNorm;
    if (opts.obliqueYawDeg !== undefined) this.obliqueYawDeg = opts.obliqueYawDeg;
    if (opts.obliquePitchDeg !== undefined) this.obliquePitchDeg = opts.obliquePitchDeg;
    if (opts.fieldMode !== undefined) this.material.uniforms.uFieldMode.value = opts.fieldMode;
    if (opts.rangeMin !== undefined) this.material.uniforms.uRangeMin.value = opts.rangeMin;
    if (opts.rangeMax !== undefined) this.material.uniforms.uRangeMax.value = opts.rangeMax;
    if (opts.opacity !== undefined) this.material.uniforms.uOpacity.value = opts.opacity;
    if (opts.showLIC !== undefined) this.material.uniforms.uShowLIC.value = opts.showLIC ? 1.0 : 0.0;
    if (opts.showIsolines !== undefined) this.material.uniforms.uShowIsolines.value = opts.showIsolines ? 1.0 : 0.0;
    if (opts.showVectors !== undefined) {
      this.showVectors = !!opts.showVectors;
      if (this.glyphMesh) this.glyphMesh.visible = this.visible && this.showVectors;
    }
    if (opts.visible !== undefined) {
      this.visible = !!opts.visible;
      this.group.visible = this.visible && this.hasField;
    }
    if (this.glyphMesh) {
      this.glyphMesh.visible = this.visible && this.hasField && this.showVectors;
    }
    this._updateTransform();
  }

  _updateTransform() {
    const [Lx, Ly, Lz] = this.domainSize;
    const cx = this.origin[0] + Lx * 0.5;
    const cy = this.origin[1] + Ly * 0.5;
    const cz = this.origin[2] + Lz * 0.5;
    const t = Math.max(-0.98, Math.min(0.98, this.positionNorm));

    this.planeMesh.rotation.set(0, 0, 0);
    if (this.axis === 'x') {
      this.planeMesh.scale.set(Lz, Ly, 1);
      this.planeMesh.rotation.y = Math.PI * 0.5;
      this.planeMesh.position.set(cx + t * Lx * 0.5, cy, cz);
    } else if (this.axis === 'y') {
      this.planeMesh.scale.set(Lx, Lz, 1);
      this.planeMesh.rotation.x = -Math.PI * 0.5;
      this.planeMesh.position.set(cx, cy + t * Ly * 0.5, cz);
    } else {
      // Z-slice (side elevation centerline view — classic aerospace/automotive view!)
      this.planeMesh.scale.set(Lx, Ly, 1);
      this.planeMesh.position.set(cx, cy, cz + t * Lz * 0.5);
    }

    if (this.obliqueYawDeg || this.obliquePitchDeg) {
      this.planeMesh.rotation.y += (this.obliqueYawDeg * Math.PI) / 180;
      this.planeMesh.rotation.x += (this.obliquePitchDeg * Math.PI) / 180;
    }
  }

  updateVectors(macro, mask, res, uInfLat = 0.08) {
    if (!this.glyphMesh || !this.showVectors || !this.visible || !macro) return;
    const [nx, ny, nz] = res;
    const [Lx, Ly, Lz] = this.domainSize;
    const [ox, oy, oz] = this.origin;
    const sy = nx, sz = nx * ny;
    const gridN = 18;
    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3(0, 1, 0);
    const v = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const pWorld = new THREE.Vector3();
    this.planeMesh.updateMatrixWorld(true);

    let count = 0;
    for (let j = 0; j < gridN; j++) {
      for (let i = 0; i < gridN; i++) {
        if (count >= 400) break;
        const u = (i + 0.5) / gridN - 0.5;
        const vv = (j + 0.5) / gridN - 0.5;
        pWorld.set(u, vv, 0).applyMatrix4(this.planeMesh.matrixWorld);
        const ix = Math.floor(((pWorld.x - ox) / Lx) * nx);
        const iy = Math.floor(((pWorld.y - oy) / Ly) * ny);
        const iz = Math.floor(((pWorld.z - oz) / Lz) * nz);
        if (ix < 1 || ix >= nx - 1 || iy < 1 || iy >= ny - 1 || iz < 1 || iz >= nz - 1) continue;
        const idx = ix + iy * sy + iz * sz;
        if (mask && mask[idx] > 0) continue;
        const k = idx * 4;
        v.set(macro[k], macro[k + 1], macro[k + 2]);
        const spd = v.length();
        if (spd < 1e-4) continue;
        v.divideScalar(spd);
        q.setFromUnitVectors(up, v);
        dummy.position.copy(pWorld);
        dummy.quaternion.copy(q);
        const sc = Math.max(0.35, Math.min(1.6, spd / Math.max(1e-4, uInfLat))) * Math.min(Lx, Ly) * 0.16;
        dummy.scale.set(sc * 0.75, sc, sc * 0.75);
        dummy.updateMatrix();
        this.glyphMesh.setMatrixAt(count++, dummy.matrix);
      }
    }
    this.glyphMesh.count = count;
    this.glyphMesh.instanceMatrix.needsUpdate = true;
    this.glyphMesh.visible = count > 0;
  }

  getRaycastTarget() {
    return (this.visible && this.hasField) ? this.planeMesh : null;
  }

  setDragHighlight(active) {
    this.material.uniforms.uHighlight.value = active ? 1.0 : 0.0;
  }

  getAxisCoordinateMeters() {
    const [Lx, Ly, Lz] = this.domainSize;
    const t = Math.max(-0.98, Math.min(0.98, this.positionNorm));
    if (this.axis === 'x') {
      return { axisLabel: 'X', meters: this.origin[0] + Lx * 0.5 + t * Lx * 0.5 };
    }
    if (this.axis === 'y') {
      return { axisLabel: 'Y', meters: this.origin[1] + Ly * 0.5 + t * Ly * 0.5 };
    }
    return { axisLabel: 'Z', meters: this.origin[2] + Lz * 0.5 + t * Lz * 0.5 };
  }

  getAxisUnitVector(out = new THREE.Vector3()) {
    if (this.axis === 'x') return out.set(1, 0, 0);
    if (this.axis === 'y') return out.set(0, 1, 0);
    return out.set(0, 0, 1);
  }

  getWorldPlaneCenter(out = new THREE.Vector3()) {
    return out.copy(this.planeMesh.position);
  }

  setPositionFromWorldCoord(worldPt) {
    const [Lx, Ly, Lz] = this.domainSize;
    const cx = this.origin[0] + Lx * 0.5;
    const cy = this.origin[1] + Ly * 0.5;
    const cz = this.origin[2] + Lz * 0.5;
    let norm = 0;
    if (this.axis === 'x') norm = (worldPt.x - cx) / Math.max(1e-4, Lx * 0.5);
    else if (this.axis === 'y') norm = (worldPt.y - cy) / Math.max(1e-4, Ly * 0.5);
    else norm = (worldPt.z - cz) / Math.max(1e-4, Lz * 0.5);
    this.positionNorm = Math.max(-0.95, Math.min(0.95, norm));
    this._updateTransform();
    return this.positionNorm;
  }

  tick(elapsed) {
    this.material.uniforms.uTime.value = elapsed;
  }

  dispose() {
    this.planeMesh.geometry.dispose();
    this.material.dispose();
    this.cmapTex.dispose();
    if (this.glyphMesh) {
      this.glyphMesh.geometry.dispose();
      this.glyphMesh.material.dispose();
    }
    this.scene.remove(this.group);
  }
}
