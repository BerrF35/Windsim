/**
 * WindSim v3.0 — NASA / ParaView-Grade 3D Volumetric Cloud & Schlieren Raymarcher
 *
 * True WebGL2 GLSL3 3D volume raymarching integrated into the HDR post-processing pipeline
 * (right after GTAO and before Selective Bloom + AgX Tone Mapping + SMAA):
 *   - Exact sub-pixel hardware Z-buffer occlusion via `scenePack.depthTexture` (zero silhouette bleed!)
 *   - Interleaved Gradient Noise (IGN) ray jitter for band-free smooth volumes
 *   - 4-step directional Beer-Lambert self-shadowing + Henyey-Greenstein phase scattering
 *   - Four real-physics volumetric transfer modes driven strictly by the solved 3D GPU field:
 *       0: Vorticity Plume   — billowing 3D turbulent clouds from |omega| = |curl(u)|
 *       1: Q-Vortex Cores    — silky 3D volumetric hairpin & wingtip vortices from Q > 0
 *       2: 3D Schlieren      — optical density-gradient |grad(rho)| shock & wake waves
 *       3: Wake Smoke Cloud  — photorealistic wind-tunnel smoke plume inside separated wakes
 */

import { THREE, ShaderPass } from '../../render/three-bridge.mjs';
import { createColormapTexture } from '../../shared/colormaps.mjs';

const VolumeCloudShader = {
  glslVersion: THREE.GLSL3,
  uniforms: {
    tDiffuse: { value: null },
    tDepth: { value: null },
    uMacroTex: { value: null },
    uDerivedTex: { value: null },
    uMaskTex: { value: null },
    uColormap: { value: null },
    uProjInv: { value: new THREE.Matrix4() },
    uCamWorldMatrix: { value: new THREE.Matrix4() },
    uCamPos: { value: new THREE.Vector3() },
    uOrigin: { value: new THREE.Vector3(-4, -2, -2) },
    uDomainSize: { value: new THREE.Vector3(8, 4, 4) },
    uTexelSize: { value: new THREE.Vector3(1 / 128, 1 / 64, 1 / 64) },
    uMode: { value: 0 },         // 0=Vorticity Plume, 1=Q-Vortex, 2=3D Schlieren, 3=Wake Smoke
    uDensity: { value: 1.35 },   // Optical density multiplier
    uThreshold: { value: 0.16 }, // Low-noise cutoff fraction
    uScatter: { value: 0.90 },   // Self-shadowing & directional scatter strength
    uPeakOmega: { value: 0.06 },
    uPeakQ: { value: 0.0012 },
    uPeakGradRho: { value: 0.006 },
    uSteps: { value: 88 },
    uHasField: { value: 0.0 }
  },
  vertexShader: /* glsl */ `
    out vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    precision highp sampler3D;

    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform sampler3D uMacroTex;
    uniform sampler3D uDerivedTex;
    uniform sampler3D uMaskTex;
    uniform sampler2D uColormap;

    uniform mat4 uProjInv;
    uniform mat4 uCamWorldMatrix;
    uniform vec3 uCamPos;
    uniform vec3 uOrigin;
    uniform vec3 uDomainSize;
    uniform vec3 uTexelSize;

    uniform int uMode;
    uniform float uDensity;
    uniform float uThreshold;
    uniform float uScatter;
    uniform float uPeakOmega;
    uniform float uPeakQ;
    uniform float uPeakGradRho;
    uniform int uSteps;
    uniform float uHasField;

    in vec2 vUv;
    out vec4 fragColor;

    // Interleaved Gradient Noise (Jimenez 2014) — band-free ray jitter with zero temporal flicker
    float ign(vec2 p) {
      return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
    }

    vec2 intersectAABB(vec3 ro, vec3 rd, vec3 bMin, vec3 bMax) {
      vec3 invDir = 1.0 / (rd + vec3(1e-8));
      vec3 t0 = (bMin - ro) * invDir;
      vec3 t1 = (bMax - ro) * invDir;
      vec3 tSmall = min(t0, t1);
      vec3 tBig = max(t0, t1);
      float tEnter = max(max(tSmall.x, tSmall.y), tSmall.z);
      float tExit = min(min(tBig.x, tBig.y), tBig.z);
      return vec2(tEnter, tExit);
    }

    // Evaluate physical field density d in [0, 1] and normalized color value cVal in [0, 1]
    vec2 sampleVolumeField(vec3 uvw, out float cpVal) {
      cpVal = 0.0;
      if (any(lessThan(uvw, vec3(0.015))) || any(greaterThan(uvw, vec3(0.985)))) {
        return vec2(0.0);
      }
      if (texture(uMaskTex, uvw).r > 0.42) {
        return vec2(0.0);
      }

      vec4 der = texture(uDerivedTex, uvw);
      cpVal = der.z;

      // Soft outer-wall envelope so tunnel boundaries never show boxy haze
      vec3 edgeDist = min(uvw, 1.0 - uvw);
      float wallFade = smoothstep(0.015, 0.065, min(edgeDist.x, min(edgeDist.y, edgeDist.z)));

      if (uMode == 1) {
        // Mode 1: Q-Criterion Volumetric Vortex Cores
        float qNorm = clamp(max(0.0, der.y) / max(uPeakQ, 1e-6), 0.0, 1.4);
        float d = smoothstep(uThreshold * 0.55, 0.80, qNorm);
        d = pow(d, 1.15) * wallFade;
        float cVal = clamp((der.w - 0.08) / 1.50, 0.0, 1.0);
        return vec2(d, cVal);
      }

      if (uMode == 2) {
        // Mode 2: NASA Optical 3D Schlieren (|grad(rho)|)
        vec3 dx = vec3(uTexelSize.x, 0.0, 0.0);
        vec3 dy = vec3(0.0, uTexelSize.y, 0.0);
        vec3 dz = vec3(0.0, 0.0, uTexelSize.z);
        float gx = texture(uMacroTex, uvw + dx).w - texture(uMacroTex, uvw - dx).w;
        float gy = texture(uMacroTex, uvw + dy).w - texture(uMacroTex, uvw - dy).w;
        float gz = texture(uMacroTex, uvw + dz).w - texture(uMacroTex, uvw - dz).w;
        float gMag = length(vec3(gx, gy, gz)) * 0.5;
        float gNorm = clamp(gMag / max(uPeakGradRho, 1e-5), 0.0, 1.5);
        float d = smoothstep(uThreshold * 0.55, 0.90, gNorm);
        d = pow(d, 1.25) * wallFade;
        float cVal = clamp(0.5 + cpVal * 0.65, 0.0, 1.0);
        return vec2(d, cVal);
      }

      if (uMode == 3) {
        // Mode 3: Dense Wind-Tunnel Wake Smoke Cloud (velocity deficit + active shear)
        float omNorm = clamp(der.x / max(uPeakOmega, 1e-4), 0.0, 1.4);
        float deficit = clamp((0.88 - der.w) / 0.85, 0.0, 1.0);
        float smokeSig = clamp(deficit * 0.78 + omNorm * 0.52, 0.0, 1.3);
        float d = smoothstep(uThreshold * 0.85, 0.92, smokeSig);
        d = pow(d, 1.35) * wallFade;
        float cVal = clamp(omNorm * 0.75 + (1.0 - deficit) * 0.25, 0.0, 1.0);
        return vec2(d, cVal);
      }

      // Mode 0 (Default): NASA Volumetric Vorticity Plume (|omega| = |curl(u)|)
      float omNorm = clamp(der.x / max(uPeakOmega, 1e-4), 0.0, 1.45);
      float d = smoothstep(uThreshold, 0.88, omNorm);
      d = pow(d, 1.35) * wallFade;
      // Blend velocity & vorticity so outer eddies read deep sapphire/cyan and hot shear cores blaze gold/amber
      float cVal = clamp(mix((der.w - 0.05) / 1.55, omNorm, 0.52), 0.0, 1.0);
      return vec2(d, cVal);
    }

    // Fast scalar-only lookup for directional shadow rays
    float sampleDensityFast(vec3 uvw) {
      float dummyCp;
      return sampleVolumeField(uvw, dummyCp).x;
    }

    // Henyey-Greenstein phase function for physical forward scattering inside turbulent clouds
    float hgPhase(float cosTheta, float g) {
      float g2 = g * g;
      float denom = max(0.05, 1.0 + g2 - 2.0 * g * cosTheta);
      return (1.0 - g2) / (4.0 * 3.14159265 * pow(denom, 1.5));
    }

    void main() {
      vec4 baseCol = texture(tDiffuse, vUv);
      if (uHasField < 0.5 || uDensity <= 0.01) {
        fragColor = baseCol;
        return;
      }

      // Reconstruct world ray from pixel UV
      vec4 ndcFar = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
      vec4 viewFar = uProjInv * ndcFar;
      vec3 viewDir = normalize(viewFar.xyz / max(abs(viewFar.w), 1e-6));
      vec3 rayDir = normalize((uCamWorldMatrix * vec4(viewDir, 0.0)).xyz);
      vec3 rayOrigin = uCamPos;

      // Exact sub-pixel distance to opaque CAD model & studio geometry
      float rawDepth = texture(tDepth, vUv).x;
      float tSolid = 1e6;
      if (rawDepth < 0.99992) {
        vec4 clipP = vec4(vUv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
        vec4 viewP = uProjInv * clipP;
        vec3 vp = viewP.xyz / max(abs(viewP.w), 1e-6);
        tSolid = length(vp);
      }

      vec3 pad = uDomainSize * 0.012;
      vec2 hit = intersectAABB(rayOrigin, rayDir, uOrigin + pad, uOrigin + uDomainSize - pad);
      float tStart = max(0.05, hit.x);
      float tEnd = min(hit.y, tSolid);
      if (tEnd <= tStart + 1e-3) {
        fragColor = baseCol;
        return;
      }

      int steps = clamp(uSteps, 32, 128);
      float rayLen = tEnd - tStart;
      float stepLen = rayLen / float(steps);
      float jitter = ign(gl_FragCoord.xy);

      vec3 lightDir = normalize(vec3(0.38, 0.86, 0.34));
      float cosTheta = dot(rayDir, lightDir);
      float phase = 0.65 + 1.45 * hgPhase(cosTheta, 0.42);
      vec3 invDomain = 1.0 / max(uDomainSize, vec3(1e-4));

      // Scale absorption per meter so density reads consistently across small and large tunnels
      float sigmaScale = uDensity * (5.2 / max(min(uDomainSize.y, uDomainSize.z), 1.0));
      float shadowStep = min(uDomainSize.y, uDomainSize.z) * 0.055;

      vec3 accumLight = vec3(0.0);
      float transmittance = 1.0;

      for (int i = 0; i < 128; i++) {
        if (i >= steps || transmittance < 0.025) break;
        float t = tStart + (float(i) + jitter) * stepLen;
        vec3 pos = rayOrigin + rayDir * t;
        vec3 uvw = (pos - uOrigin) * invDomain;

        float cpVal = 0.0;
        vec2 sd = sampleVolumeField(uvw, cpVal);
        float dens = sd.x;
        if (dens < 0.008) continue;

        // 4-step directional light march for genuine 3D volumetric cloud self-shadowing!
        float shadowTau = 0.0;
        if (uScatter > 0.05 && dens > 0.025) {
          float sDist = shadowStep;
          for (int l = 0; l < 4; l++) {
            vec3 lPos = pos + lightDir * sDist;
            vec3 lUvw = (lPos - uOrigin) * invDomain;
            shadowTau += sampleDensityFast(lUvw) * sDist;
            sDist *= 1.55;
          }
        }
        float lightTrans = exp(-shadowTau * sigmaScale * uScatter * 0.95);

        // Compute physically grounded optical albedo per volumetric mode
        vec3 albedo;
        if (uMode == 2) {
          // Authentic NASA Schlieren: bright silver-white compression ridges, cool slate-blue expansion waves
          vec3 compCol = vec3(0.96, 0.92, 0.84);
          vec3 expCol = vec3(0.28, 0.56, 0.86);
          albedo = mix(expCol, compCol, sd.y);
        } else if (uMode == 3) {
          // Photorealistic Wind-Tunnel Smoke Cloud with subtle thermal/vorticity core tint
          vec3 smokeBase = vec3(0.76, 0.80, 0.86);
          vec3 coreTint = texture(uColormap, vec2(sd.y, 0.5)).rgb;
          albedo = mix(smokeBase, coreTint, 0.28 * dens);
        } else {
          // Scientific LUT in linear space (Vorticity Plume / Q-Vortex Cores)
          albedo = texture(uColormap, vec2(sd.y, 0.5)).rgb;
        }

        // Key-lit volumetric cloud + cool sky-ambient fill + core energy boost (gentle HDR for AgX)
        vec3 directLit = albedo * (0.28 + 1.18 * lightTrans * phase);
        vec3 ambientFill = albedo * vec3(0.24, 0.28, 0.34);
        vec3 sampleColor = directLit + ambientFill;
        if (uMode == 0 || uMode == 1) {
          // Highlight peak vortex cores slightly without neon blowout
          sampleColor *= (0.88 + 0.42 * dens);
        }

        float stepAlpha = 1.0 - exp(-dens * sigmaScale * stepLen);
        accumLight += transmittance * sampleColor * stepAlpha;
        transmittance *= (1.0 - stepAlpha);
      }

      vec3 finalCol = baseCol.rgb * transmittance + accumLight;
      fragColor = vec4(finalCol, baseCol.a);
    }
  `
};

export class VolumeCloudVisualizer {
  constructor(pipeline) {
    this.pipeline = pipeline;
    this.cmapTex = createColormapTexture(THREE, 'ansys_rainbow');
    // Pass an explicit GLSL3 ShaderMaterial so ShaderPass preserves `glslVersion: THREE.GLSL3` (required for sampler3D!)
    const clonedUniforms = THREE.UniformsUtils.clone(VolumeCloudShader.uniforms);
    clonedUniforms.uColormap.value = this.cmapTex;
    this.material = new THREE.ShaderMaterial({
      name: 'WindSimVolumeCloudMat',
      glslVersion: THREE.GLSL3,
      uniforms: clonedUniforms,
      vertexShader: VolumeCloudShader.vertexShader,
      fragmentShader: VolumeCloudShader.fragmentShader,
      depthTest: false,
      depthWrite: false
    });
    this.pass = new ShaderPass(this.material);
    this.pass.enabled = false;

    this.visible = false;
    this.mode = 0; // 0=Vorticity Plume, 1=Q-Vortex, 2=3D Schlieren, 3=Wake Smoke
    this.density = 1.35;
    this.threshold = 0.16;
    this.scatter = 0.90;
    this.hasField = false;

    if (this.pipeline && typeof this.pipeline.attachVolumePass === 'function') {
      this.pipeline.attachVolumePass(this.pass);
    }
  }

  setDomain(domainSize, origin, res) {
    this.pass.uniforms.uDomainSize.value.set(domainSize[0], domainSize[1], domainSize[2]);
    this.pass.uniforms.uOrigin.value.set(origin[0], origin[1], origin[2]);
    if (res) {
      this.pass.uniforms.uTexelSize.value.set(1 / Math.max(2, res[0]), 1 / Math.max(2, res[1]), 1 / Math.max(2, res[2]));
    }
  }

  setTextures(macroTex, derivedTex, maskTex) {
    if (macroTex) this.pass.uniforms.uMacroTex.value = macroTex;
    if (derivedTex) this.pass.uniforms.uDerivedTex.value = derivedTex;
    if (maskTex) this.pass.uniforms.uMaskTex.value = maskTex;
    this.hasField = !!(macroTex && derivedTex && maskTex);
    this.pass.uniforms.uHasField.value = this.hasField ? 1.0 : 0.0;
    this.pass.enabled = this.visible && this.hasField;
  }

  /**
   * Auto-calibrate volumetric field scales using robust 98.5th-percentile active-fluid
   * distributions (immune to single-voxel sharp-corner spikes that would otherwise hide
   * the entire billowing wake cloud behind a rocket nozzle or wingtip!).
   */
  updateFieldScales(macro, derived, mask, res, uLat = 0.08) {
    if (!macro || !derived || !mask || !res) return;
    const [nx, ny, nz] = res;
    const N = nx * ny * nz;
    const sy = nx, sz = nx * ny;
    const stride = Math.max(4, Math.floor(N / 45000));
    const uScale = Math.max(0.35, Math.min(1.6, (uLat || 0.08) / 0.08));
    const omFloor = 0.0015 * uScale;
    const qFloor = 1e-5 * uScale * uScale;

    const omSamples = [];
    const qSamples = [];
    const gradSamples = [];

    for (let i = 0; i < N; i += stride) {
      if (mask[i] > 0) continue;
      const k = i * 4;
      const om = derived[k];
      const q = derived[k + 1];
      if (om > omFloor) omSamples.push(om);
      if (q > qFloor) qSamples.push(q);

      const x = i % nx;
      const y = ((i / nx) | 0) % ny;
      const z = (i / sz) | 0;
      if (x > 2 && x < nx - 3 && y > 2 && y < ny - 3 && z > 2 && z < nz - 3) {
        const gx = macro[(i + 1) * 4 + 3] - macro[(i - 1) * 4 + 3];
        const gy = macro[(i + sy) * 4 + 3] - macro[(i - sy) * 4 + 3];
        const gz = macro[(i + sz) * 4 + 3] - macro[(i - sz) * 4 + 3];
        const g = 0.5 * Math.hypot(gx, gy, gz);
        if (g > 1e-4) gradSamples.push(g);
      }
    }

    const percentile = (arr, p, fallback) => {
      if (arr.length < 8) return fallback;
      arr.sort((a, b) => a - b);
      return arr[Math.min(arr.length - 1, Math.floor(arr.length * p))];
    };

    const pOm = percentile(omSamples, 0.96, 0.035 * uScale);
    const pQ = percentile(qSamples, 0.95, 0.00035 * uScale * uScale);
    const pGrad = percentile(gradSamples, 0.985, 0.003);

    this.pass.uniforms.uPeakOmega.value = Math.max(0.005 * uScale, Math.min(0.085 * uScale, pOm * 1.15));
    this.pass.uniforms.uPeakQ.value = Math.max(2e-5 * uScale * uScale, Math.min(0.002 * uScale * uScale, pQ * 1.15));
    // Physical Schlieren floor: low-Mach incompressible flow stays crystal clear while high-Mach flow reveals density waves!
    this.pass.uniforms.uPeakGradRho.value = Math.max(0.0014, Math.min(0.015, pGrad * 1.10));
  }

  setColormap(name) {
    const next = createColormapTexture(THREE, name);
    if (this.cmapTex) this.cmapTex.dispose();
    this.cmapTex = next;
    this.pass.uniforms.uColormap.value = next;
  }

  setConfig(opts = {}) {
    if (opts.visible !== undefined) {
      this.visible = !!opts.visible;
      this.pass.enabled = this.visible && this.hasField;
    }
    if (opts.mode !== undefined) {
      this.mode = opts.mode;
      this.pass.uniforms.uMode.value = this.mode;
    }
    if (opts.density !== undefined) {
      this.density = Math.max(0.15, Math.min(3.5, opts.density));
      this.pass.uniforms.uDensity.value = this.density;
    }
    if (opts.threshold !== undefined) {
      this.threshold = Math.max(0.03, Math.min(0.65, opts.threshold));
      this.pass.uniforms.uThreshold.value = this.threshold;
    }
    if (opts.scatter !== undefined) {
      this.scatter = Math.max(0.0, Math.min(1.6, opts.scatter));
      this.pass.uniforms.uScatter.value = this.scatter;
    }
    if (opts.quality !== undefined) {
      const steps = opts.quality === 'ultra' ? 96 : (opts.quality === 'high' ? 76 : 52);
      this.pass.uniforms.uSteps.value = steps;
    }
  }

  dispose() {
    this.pass.enabled = false;
    if (this.cmapTex) this.cmapTex.dispose();
  }
}
