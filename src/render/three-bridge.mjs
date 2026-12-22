/**
 * WindSim v3.0 — Three.js r188 ESM Bridge & Addons Namespace
 *
 * Centralizes Three.js r188 core, loaders, controls, lighting helpers,
 * post-processing passes, and three-mesh-bvh acceleration.
 * Exposes a backwards-compatible global `window.THREE` extension object so
 * existing Sandbox modules immediately benefit from Three.js r188 (AgX,
 * SRGBColorSpace, CSM, Sky, RectAreaLight, BVH) while new v3 modules use clean ESM imports.
 */

import * as THREE_NS from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { CSM } from 'three/addons/csm/CSM.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast, MeshBVH } from 'three-mesh-bvh';

// Enable BVH-accelerated raycasting globally on all BufferGeometries & Meshes
THREE_NS.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE_NS.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE_NS.Mesh.prototype.raycast = acceleratedRaycast;

let rectAreaInitialized = false;
export function ensureRectAreaLightUniforms() {
  if (!rectAreaInitialized) {
    RectAreaLightUniformsLib.init();
    rectAreaInitialized = true;
  }
}

// Create extensible mutable copy of Three.js namespace with addons & r128 colorSpace compatibility shims
const THREE = Object.assign({}, THREE_NS, {
  OrbitControls,
  TransformControls,
  RGBELoader,
  GLTFLoader,
  STLLoader,
  OBJLoader,
  PLYLoader,
  RectAreaLightUniformsLib,
  Sky,
  CSM,
  EffectComposer,
  RenderPass,
  ShaderPass,
  UnrealBloomPass,
  SMAAPass,
  OutputPass,
  MeshBVH,
  // Compatibility aliases so any r128-era texture/renderer properties remain harmless
  sRGBEncoding: THREE_NS.SRGBColorSpace,
  LinearEncoding: THREE_NS.NoColorSpace
});

// Ensure texture `.encoding` legacy writes translate transparently to modern `.colorSpace`
if (!Object.getOwnPropertyDescriptor(THREE_NS.Texture.prototype, 'encoding')) {
  Object.defineProperty(THREE_NS.Texture.prototype, 'encoding', {
    get() {
      return this.colorSpace;
    },
    set(val) {
      if (val === THREE_NS.SRGBColorSpace || val === 'srgb' || val === 3001) {
        this.colorSpace = THREE_NS.SRGBColorSpace;
      } else {
        this.colorSpace = THREE_NS.NoColorSpace;
      }
    },
    configurable: true
  });
}

// Ensure WebGLRenderer `.outputEncoding` legacy writes translate transparently to `.outputColorSpace`
if (!Object.getOwnPropertyDescriptor(THREE_NS.WebGLRenderer.prototype, 'outputEncoding')) {
  Object.defineProperty(THREE_NS.WebGLRenderer.prototype, 'outputEncoding', {
    get() {
      return this.outputColorSpace;
    },
    set(val) {
      if (val === THREE_NS.SRGBColorSpace || val === 'srgb' || val === 3001) {
        this.outputColorSpace = THREE_NS.SRGBColorSpace;
      } else {
        this.outputColorSpace = THREE_NS.LinearSRGBColorSpace;
      }
    },
    configurable: true
  });
}

if (typeof window !== 'undefined') {
  window.THREE = THREE;
}

export {
  THREE,
  OrbitControls,
  TransformControls,
  RGBELoader,
  GLTFLoader,
  STLLoader,
  OBJLoader,
  PLYLoader,
  RectAreaLightUniformsLib,
  Sky,
  CSM,
  EffectComposer,
  RenderPass,
  ShaderPass,
  UnrealBloomPass,
  SMAAPass,
  OutputPass,
  MeshBVH
};
export default THREE;
