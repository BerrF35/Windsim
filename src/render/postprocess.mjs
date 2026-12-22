/**
 * WindSim v3.0 — HDR RenderPipeline (Dedicated SceneRT + GTAO + Selective Bloom + AgX + SMAA)
 *
 * Uses a dedicated read-only `sceneRT` (HalfFloatType + DepthTexture) rendered first,
 * then feeds `sceneRT.texture` and `sceneRT.depthTexture` into GTAOShaderPass writing into
 * separate depth-free EffectComposer ping-pong targets -> Selective Bloom -> AgX Output -> SMAA.
 * Completely eliminates WebGL2 FBO feedback loops across ALL GPUs, SwiftShader, and viewport resizes!
 */

import {
  THREE,
  EffectComposer,
  ShaderPass,
  UnrealBloomPass,
  SMAAPass,
  OutputPass
} from './three-bridge.mjs';

const GTAOCompositeShader = {
  uniforms: {
    tScene: { value: null },
    tDepth: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uProjInv: { value: new THREE.Matrix4() },
    uRadius: { value: 0.62 },
    uIntensity: { value: 0.72 },
    uBias: { value: 0.025 },
    uEnabled: { value: 1.0 }
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;

    uniform sampler2D tScene;
    uniform sampler2D tDepth;
    uniform vec2 uResolution;
    uniform mat4 uProjInv;
    uniform float uRadius;
    uniform float uIntensity;
    uniform float uBias;
    uniform float uEnabled;

    varying vec2 vUv;

    vec3 getViewPos(vec2 uv, float depth) {
      vec4 clip = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
      vec4 view = uProjInv * clip;
      return view.xyz / max(abs(view.w), 1e-6);
    }

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec4 baseColor = texture2D(tScene, vUv);
      if (uEnabled < 0.5 || uIntensity <= 0.001) {
        gl_FragColor = baseColor;
        return;
      }

      float depth = texture2D(tDepth, vUv).x;
      if (depth >= 0.99985 || depth <= 0.00001) {
        gl_FragColor = baseColor;
        return;
      }

      vec2 texel = 1.0 / max(uResolution, vec2(1.0));
      vec3 P = getViewPos(vUv, depth);
      float dist = max(-P.z, 0.05);

      float dR = texture2D(tDepth, vUv + vec2(texel.x, 0.0)).x;
      float dL = texture2D(tDepth, vUv - vec2(texel.x, 0.0)).x;
      float dU = texture2D(tDepth, vUv + vec2(0.0, texel.y)).x;
      float dD = texture2D(tDepth, vUv - vec2(0.0, texel.y)).x;

      vec3 pR = getViewPos(vUv + vec2(texel.x, 0.0), dR);
      vec3 pL = getViewPos(vUv - vec2(texel.x, 0.0), dL);
      vec3 pU = getViewPos(vUv + vec2(0.0, texel.y), dU);
      vec3 pD = getViewPos(vUv - vec2(0.0, texel.y), dD);

      vec3 dPdx = abs(pR.z - P.z) < abs(P.z - pL.z) ? (pR - P) : (P - pL);
      vec3 dPdy = abs(pU.z - P.z) < abs(P.z - pD.z) ? (pU - P) : (P - pD);
      vec3 crossN = cross(dPdx, dPdy);
      float nLen = length(crossN);
      if (nLen < 1e-7) {
        gl_FragColor = baseColor;
        return;
      }
      vec3 N = crossN / nLen;

      float worldR = uRadius * clamp(dist * 0.12, 0.35, 3.0);
      float screenR = clamp((worldR / dist) * 0.42, 0.004, 0.045);

      float randAngle = hash12(gl_FragCoord.xy) * 6.2831853;
      float randJitter = hash12(gl_FragCoord.xy + 17.3);

      float occ = 0.0;
      const int DIRECTIONS = 6;
      const int STEPS = 3;
      for (int i = 0; i < DIRECTIONS; i++) {
        float ang = randAngle + float(i) * (6.2831853 / float(DIRECTIONS));
        vec2 dir = vec2(cos(ang), sin(ang)) * vec2(uResolution.y / uResolution.x, 1.0);
        float maxH = 0.0;
        for (int s = 1; s <= STEPS; s++) {
          float frac = (float(s) - 0.35 + 0.3 * randJitter) / float(STEPS);
          vec2 sampleUv = vUv + dir * (screenR * frac);
          if (sampleUv.x < 0.0 || sampleUv.x > 1.0 || sampleUv.y < 0.0 || sampleUv.y > 1.0) continue;
          float sd = texture2D(tDepth, sampleUv).x;
          if (sd >= 0.99985 || sd <= 0.00001) continue;
          vec3 S = getViewPos(sampleUv, sd);
          vec3 V = S - P;
          float vLen = length(V);
          if (vLen < 1e-4 || vLen > worldR * 2.2) continue;
          float ndotv = dot(N, V / vLen);
          float falloff = 1.0 - smoothstep(worldR * 0.45, worldR * 2.2, vLen);
          float horizon = max(0.0, ndotv - uBias) * falloff;
          maxH = max(maxH, horizon);
        }
        occ += maxH;
      }

      float ao = 1.0 - clamp((occ / float(DIRECTIONS)) * uIntensity * 1.35, 0.0, 0.65);
      float luma = dot(baseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      float emissiveGuard = smoothstep(0.95, 1.4, luma);
      ao = mix(ao, 1.0, emissiveGuard);

      gl_FragColor = vec4(baseColor.rgb * ao, baseColor.a);
    }
  `
};

function makeSceneRT(pw, ph) {
  const depthTexture = new THREE.DepthTexture(pw, ph);
  depthTexture.type = THREE.UnsignedIntType;
  depthTexture.format = THREE.DepthFormat;

  const rt = new THREE.WebGLRenderTarget(pw, ph, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    depthTexture
  });
  return { rt, depthTexture };
}

export function createRenderPipeline(renderer, scene, camera, options = {}) {
  const opts = {
    quality: options.quality || 'high',
    gtaoRadius: options.gtaoRadius ?? 0.62,
    gtaoIntensity: options.gtaoIntensity ?? 0.72,
    bloomStrength: options.bloomStrength ?? 0.22,
    bloomRadius: options.bloomRadius ?? 0.35,
    bloomThreshold: options.bloomThreshold ?? 1.18
  };

  let quality = opts.quality;
  let dpr = renderer.getPixelRatio ? renderer.getPixelRatio() : 1;
  const sz = new THREE.Vector2();
  renderer.getSize(sz);
  let width = Math.max(1, Math.floor(sz.x || renderer.domElement.clientWidth || 800));
  let height = Math.max(1, Math.floor(sz.y || renderer.domElement.clientHeight || 600));
  let pw = Math.max(1, Math.floor(width * dpr));
  let ph = Math.max(1, Math.floor(height * dpr));

  // Dedicated Scene RenderTarget (NEVER aliased by EffectComposer ping-pong buffers!)
  let scenePack = makeSceneRT(pw, ph);

  // Depth-free HDR composer buffers
  const compRT = new THREE.WebGLRenderTarget(pw, ph, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false
  });
  const composer = new EffectComposer(renderer, compRT);
  composer.setPixelRatio(dpr);
  composer.setSize(width, height);

  const gtaoPass = new ShaderPass(GTAOCompositeShader);
  gtaoPass.uniforms.tScene.value = scenePack.rt.texture;
  gtaoPass.uniforms.tDepth.value = scenePack.depthTexture;
  gtaoPass.uniforms.uRadius.value = opts.gtaoRadius;
  gtaoPass.uniforms.uIntensity.value = opts.gtaoIntensity;
  gtaoPass.uniforms.uResolution.value.set(pw, ph);
  composer.addPass(gtaoPass);

  let volumePass = null;

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    opts.bloomStrength,
    opts.bloomRadius,
    opts.bloomThreshold
  );
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const smaaPass = new SMAAPass(pw, ph);
  composer.addPass(smaaPass);

  function attachVolumePass(vPass) {
    if (!vPass || volumePass === vPass) return;
    volumePass = vPass;
    volumePass.uniforms.tDepth.value = scenePack.depthTexture;
    composer.insertPass(volumePass, 1);
  }

  function applyQuality(tier) {
    quality = tier || 'high';
    // Keep gtaoPass active as the source pass feeding sceneRT into composer; uEnabled toggles AO math cleanly!
    gtaoPass.enabled = true;
    gtaoPass.uniforms.uEnabled.value = (quality === 'ultra' || quality === 'high') ? 1.0 : 0.0;
    bloomPass.enabled = quality === 'ultra';
    smaaPass.enabled = quality !== 'low';
  }
  applyQuality(quality);

  function setSize(w, h) {
    const nextW = Math.max(1, Math.floor(w));
    const nextH = Math.max(1, Math.floor(h));
    const nextDpr = renderer.getPixelRatio ? renderer.getPixelRatio() : 1;
    const nextPw = Math.max(1, Math.floor(nextW * nextDpr));
    const nextPh = Math.max(1, Math.floor(nextH * nextDpr));
    if (nextPw === pw && nextPh === ph && nextW === width && nextH === height) return;

    width = nextW;
    height = nextH;
    dpr = nextDpr;
    pw = nextPw;
    ph = nextPh;

    const oldPack = scenePack;
    scenePack = makeSceneRT(pw, ph);
    gtaoPass.uniforms.tScene.value = scenePack.rt.texture;
    gtaoPass.uniforms.tDepth.value = scenePack.depthTexture;
    gtaoPass.uniforms.uResolution.value.set(pw, ph);
    if (volumePass) {
      volumePass.uniforms.tDepth.value = scenePack.depthTexture;
    }
    oldPack.depthTexture.dispose();
    oldPack.rt.dispose();

    composer.setPixelRatio(dpr);
    composer.setSize(width, height);
    bloomPass.setSize(width, height);
    smaaPass.setSize(pw, ph);
  }

  function render() {
    const needsComposer = quality !== 'low' || (volumePass && volumePass.enabled);
    if (!needsComposer) {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      return;
    }
    // 1. Render 3D scene color + depth into dedicated sceneRT
    renderer.setRenderTarget(scenePack.rt);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);

    // 2. Run post-processing chain (GTAO -> 3D Volume Clouds -> Selective Bloom -> AgX Output -> SMAA -> Screen)
    if (camera) {
      gtaoPass.uniforms.uProjInv.value.copy(camera.projectionMatrixInverse);
      if (volumePass && volumePass.enabled) {
        volumePass.uniforms.uProjInv.value.copy(camera.projectionMatrixInverse);
        volumePass.uniforms.uCamWorldMatrix.value.copy(camera.matrixWorld);
        camera.getWorldPosition(volumePass.uniforms.uCamPos.value);
      }
    }
    composer.render();
  }

  function dispose() {
    composer.dispose();
    compRT.dispose();
    scenePack.depthTexture.dispose();
    scenePack.rt.dispose();
    bloomPass.dispose();
  }

  return {
    composer,
    gtaoPass,
    bloomPass,
    outputPass,
    smaaPass,
    attachVolumePass,
    setSize,
    setQuality: applyQuality,
    getQuality: () => quality,
    render,
    dispose
  };
}
