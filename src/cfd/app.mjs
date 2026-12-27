/**
 * WindSim v3.0 — Next-Gen Browser CAE CFD Laboratory Controller
 *
 * Orchestrates:
 *   - Three.js r188 WebGL2 Renderer + AgX Tone Mapping + SRGBColorSpace + HDR GTAO/Bloom/SMAA RenderPipeline
 *   - Architectural Wind-Tunnel Studio (RectAreaLights, Honeycomb, Turntable / Rolling Road, Shadows)
 *   - Unified Browser CAD (STEP/IGES via occt-import-js, STL/GLB/OBJ/PLY) + Parametric Aero/Auto Library
 *   - Interactive 3D TransformControls Gizmo (AoA, Yaw, Roll, Ride Height) + BVH Bouzidi Mesher + 2:1 AMR
 *   - Tier 1 WebGPU WGSL D3Q27 Cumulant+WALE+WMLES+Bouzidi Solver -> Tier 3 CPU SoA Worker Fallback
 *   - Composable Multi-Layer 3D Viz (Surface Cp + Oil-Flow LIC + Oblique LIC Slice + Q-Criterion Isosurface + Shaded Streamtubes + Vector Glyphs + 3D Cursor Probe)
 *   - Ansys/SimScale Engineering Analytics (Drag Split, Moments/CoP, Maskell Blockage, Cp(x/c), Wake Rakes, Strouhal FFT, Parametric Polar Sweeps, A/B Diff, VTK .vti Export, Sandbox Aero-Polar Bridge)
 */

import { THREE, OrbitControls, TransformControls } from '../render/three-bridge.mjs';
import { createRenderPipeline } from '../render/postprocess.mjs';
import { COLORMAP_METADATA, getColormapCssGradient } from '../shared/colormaps.mjs';
import { FLUID_MEDIA, computeFluidProperties, buildUniformGridSpec } from './compute/constants.mjs';
import { SolverBackendRouter } from './compute/backend-router.mjs';
import {
  buildParametricNacaWing,
  buildParametricAhmedBody,
  buildParametricDrivAer,
  buildParametricFormulaCar,
  buildParametricJetWing,
  buildParametricRocket,
  buildParametricSphere,
  buildParametricCylinder,
  buildParametricCube
} from '../cad/parametric.mjs';
import { loadCADFile, loadGLBFromUrl, transformMeshData } from '../cad/loaders.mjs';
import { voxelizeWithBouzidi, buildNestedAmrBox } from '../cad/bvh-voxelizer.mjs';
import { WindTunnelStage, buildWindTunnelStudioEnv } from './viz/wind-tunnel-stage.mjs';
import { createSpecimenPBRMaterial, createSurfaceFieldMaterial } from './viz/materials.mjs';
import { SliceLICVisualizer } from './viz/slice-lic.mjs';
import { VolumeCloudVisualizer } from './viz/volume-clouds.mjs';
import { VortexIsosurfaceVisualizer } from './viz/marching-cubes.mjs';
import { StreamtubeVisualizer } from './viz/streamtubes.mjs';
import { FlowStreakParticles } from './viz/flow-particles.mjs';
import { CursorProbe3D } from './viz/probe-3d.mjs';
import {
  CAETelemetryTracker,
  extractSurfaceCpProfile,
  extractWakeProfile
} from './analytics/telemetry.mjs';
import {
  renderConvergenceChart,
  renderCpCurveChart,
  renderWakeRakeChart,
  renderStrouhalFFTChart,
  renderPolarChart
} from './analytics/charts.mjs';
import {
  buildVTKImageDataXML,
  buildCSVTable,
  buildEngineeringReportHTML,
  triggerFileDownload
} from './analytics/export-vtk.mjs';
import { computeABDiff, publishAeroPolarToSandbox } from './analytics/sweeps.mjs';
import '../shared/utils.js';
import '../shared/page-transition.js';

const GLB_MODEL_ASSETS = {
  bmw_gt3: { file: 'bmw_m4_gt3_evo.glb', label: '2025 BMW M4 GT3 EVO (G82)' },
  f35: { file: 'f35_lightning_ii.glb', label: 'Lockheed Martin F-35 Lightning II' },
  harbinger: { file: 'harbinger_cruiser.glb', label: 'D.S.S. Harbinger Battle Cruiser' },
  monster_can: { file: 'monster_ultra_can.glb', label: 'Monster Ultra White Can' }
};

function resolveBundledModelUrl(filename) {
  if (typeof window !== 'undefined' && window.location) {
    const rel = window.location.pathname.includes('/pages/') ? `../assets/models/${filename}` : `./assets/models/${filename}`;
    return new URL(rel, window.location.href).href;
  }
  return `/assets/models/${filename}`;
}

const PRESET_CASES = {
  bmw_m4_gt3: {
    label: '2025 BMW M4 GT3 EVO (G82 Race Aero)',
    desc: 'Full 108k-triangle 2025 BMW M4 GT3 EVO race car pre-aligned nose-first into the wind on a rolling road at 50 m/s (Re ~ 1.35×10⁷).',
    meshType: 'bmw_gt3',
    headingDeg: 0,
    aoaDeg: 0,
    yawDeg: 0,
    domain: [12.5, 4.4, 5.4],
    uPhysical: 50,
    fluid: 'air',
    inletDir: '+x',
    movingGround: true,
    groundMounted: true,
    turbulenceModel: 'cumulant_wale_wmles',
    gridTier: 128,
    targetIter: 700,
    materialPreset: 'clearcoat',
    defaultLayers: { surfaceField: false, oilFlow: false, slice: false, sliceLIC: true, volumeCloud: true, vortexIso: false, streamtubes: true, flowParticles: false, sliceVectors: false }
  },
  f35_lightning: {
    label: 'Lockheed Martin F-35 Lightning II (Stealth Fighter)',
    desc: '83k-triangle 5th-gen F-35 Lightning II pre-aligned nose-first at 140 m/s (Ma 0.41 compressible subsonic, 4° AoA) with DSI intakes & canted twin tails.',
    meshType: 'f35',
    headingDeg: 0,
    aoaDeg: 4,
    yawDeg: 0,
    domain: [12.5, 5.2, 6.8],
    uPhysical: 140,
    fluid: 'air',
    inletDir: '+x',
    movingGround: false,
    groundMounted: false,
    turbulenceModel: 'cumulant_wale_wmles',
    gridTier: 128,
    targetIter: 700,
    materialPreset: 'aluminum',
    defaultLayers: { surfaceField: true, oilFlow: false, slice: false, sliceLIC: true, volumeCloud: true, vortexIso: false, streamtubes: true, flowParticles: false, sliceVectors: false }
  },
  harbinger_cruiser: {
    label: 'D.S.S. Harbinger Battle Cruiser (Sci-Fi Hull)',
    desc: '73k-triangle armored capital hull pre-aligned prow-first at 85 m/s (Ma 0.25) revealing superstructure separation and stern wake plumes.',
    meshType: 'harbinger',
    headingDeg: 0,
    aoaDeg: 0,
    yawDeg: 0,
    domain: [12.5, 5.0, 5.6],
    uPhysical: 85,
    fluid: 'air',
    inletDir: '+x',
    movingGround: false,
    groundMounted: false,
    turbulenceModel: 'cumulant_wale_wmles',
    gridTier: 128,
    targetIter: 700,
    materialPreset: 'aluminum',
    defaultLayers: { surfaceField: false, oilFlow: false, slice: false, sliceLIC: true, volumeCloud: true, vortexIso: false, streamtubes: true, flowParticles: false, sliceVectors: false }
  },
  monster_can: {
    label: 'Monster Ultra White Can (Bluff Cylinder)',
    desc: 'Real-world aluminum beverage can mounted upright on the tunnel floor at 18 m/s generating clean Kármán vortex shedding.',
    meshType: 'monster_can',
    headingDeg: 0,
    aoaDeg: 0,
    yawDeg: 0,
    domain: [10.0, 4.2, 4.2],
    uPhysical: 18,
    fluid: 'air',
    inletDir: '+x',
    movingGround: false,
    groundMounted: true,
    turbulenceModel: 'cumulant_wale_wmles',
    gridTier: 128,
    targetIter: 700,
    materialPreset: 'aluminum',
    defaultLayers: { surfaceField: true, oilFlow: false, slice: false, sliceLIC: true, volumeCloud: true, vortexIso: false, streamtubes: true, flowParticles: false, sliceVectors: false }
  },
  rocket_sls: {
    label: 'NASA Heavy Launch Rocket (Volumetric Aero)',
    desc: 'Heavy-lift launch vehicle with ogive fairing, twin flank SRBs, and swept stabilizer fins at 65 m/s (4° AoA) with volumetric vorticity clouds and aero strips.',
    meshType: 'rocket',
    aoaDeg: 4,
    yawDeg: 0,
    domain: [11.5, 4.8, 4.8],
    uPhysical: 65,
    fluid: 'air',
    inletDir: '+x',
    movingGround: false,
    groundMounted: false,
    turbulenceModel: 'cumulant_wale_wmles',
    gridTier: 128,
    targetIter: 800,
    materialPreset: 'aluminum',
    defaultLayers: { surfaceField: true, oilFlow: false, slice: false, sliceLIC: true, volumeCloud: true, vortexIso: false, streamtubes: true, flowParticles: false, sliceVectors: false }
  },
  drivaer_fastback: {
    label: 'GT Aero Fastback (Automotive Wind Tunnel)',
    desc: 'Sculpted GT fastback with front splitter, Venturi diffuser, and swan-neck rear wing on a rolling road at 42 m/s (Re ~ 1.0×10⁷).',
    meshType: 'drivaer',
    aoaDeg: 0,
    yawDeg: 0,
    domain: [11.5, 4.4, 5.2],
    uPhysical: 42,
    fluid: 'air',
    inletDir: '+x',
    movingGround: true,
    groundMounted: true,
    turbulenceModel: 'cumulant_wale_wmles',
    gridTier: 128,
    targetIter: 600,
    materialPreset: 'clearcoat',
    defaultLayers: { surfaceField: false, oilFlow: false, slice: false, sliceLIC: true, volumeCloud: true, vortexIso: false, streamtubes: true, flowParticles: false, sliceVectors: false }
  },
  f1_car: {
    label: 'Formula Aero Race Car (F1 Wind Tunnel)',
    desc: 'Open-wheel Formula racer with multi-element front/rear wings, undercut sidepods, and Venturi floor at 55 m/s.',
    meshType: 'f1',
    aoaDeg: 0,
    yawDeg: 0,
    domain: [12.0, 4.4, 5.4],
    uPhysical: 55,
    fluid: 'air',
    inletDir: '+x',
    movingGround: true,
    groundMounted: true,
    turbulenceModel: 'cumulant_wale_wmles',
    gridTier: 128,
    targetIter: 600,
    materialPreset: 'crimson',
    defaultLayers: { surfaceField: false, oilFlow: false, slice: false, sliceLIC: true, volumeCloud: true, vortexIso: false, streamtubes: true, flowParticles: false, sliceVectors: false }
  },
  jet_wing: {
    label: 'Swept Jet Aircraft (Transonic Wing)',
    desc: 'Lofted fuselage, 24° swept tapered NACA 2412 wings, blended winglets, and twin nacelles at 60 m/s (4° AoA).',
    meshType: 'jet',
    aoaDeg: 4,
    yawDeg: 0,
    domain: [11.5, 5.0, 6.2],
    uPhysical: 60,
    fluid: 'air',
    inletDir: '+x',
    movingGround: false,
    groundMounted: false,
    turbulenceModel: 'cumulant_wale_wmles',
    gridTier: 128,
    targetIter: 600,
    materialPreset: 'aluminum',
    defaultLayers: { surfaceField: true, oilFlow: false, slice: false, sliceLIC: true, volumeCloud: true, vortexIso: false, streamtubes: true, flowParticles: false, sliceVectors: false }
  },
  naca_0012: {
    label: 'NACA 0012 Airfoil (8° AoA, NASA TMR)',
    desc: 'Streamlined subsonic wing at 8° AoA, 25 m/s air (Re ~ 3.0×10⁶) with WALE+WMLES, surface Cp, and centerline LIC slice.',
    meshType: 'airfoil',
    nacaCode: '0012',
    aoaDeg: 8,
    yawDeg: 0,
    domain: [9.5, 5.0, 4.6],
    uPhysical: 25,
    fluid: 'air',
    inletDir: '+x',
    movingGround: false,
    groundMounted: false,
    turbulenceModel: 'cumulant_wale_wmles',
    gridTier: 96,
    targetIter: 600,
    materialPreset: 'aluminum',
    defaultLayers: { surfaceField: true, oilFlow: false, slice: true, sliceLIC: true, volumeCloud: false, vortexIso: false, streamtubes: true, flowParticles: false, sliceVectors: false }
  },
  ahmed_25: {
    label: 'Ahmed Body 25° Slant (ERCOFTAC Rolling Road)',
    desc: 'Attached-slant automotive fastback benchmark on a moving-belt rolling road at 40 m/s (Re ~ 4.9×10⁶).',
    meshType: 'ahmed',
    slantDeg: 25,
    aoaDeg: 0,
    yawDeg: 0,
    domain: [10, 4.0, 4.2],
    uPhysical: 40,
    fluid: 'air',
    inletDir: '+x',
    movingGround: true,
    groundMounted: true,
    turbulenceModel: 'cumulant_wale_wmles',
    gridTier: 96,
    targetIter: 640,
    materialPreset: 'clay',
    defaultLayers: { surfaceField: true, oilFlow: true, slice: false, sliceLIC: true, volumeCloud: true, vortexIso: false, streamtubes: true, flowParticles: false, sliceVectors: false }
  },
  ahmed_35: {
    label: 'Ahmed Body 35° Slant (Separated Wake)',
    desc: 'Supercritical 35° rear slant above the 30° critical drag-jump transition showing massive wake separation.',
    meshType: 'ahmed',
    slantDeg: 35,
    aoaDeg: 0,
    yawDeg: 0,
    domain: [10, 4.0, 4.2],
    uPhysical: 40,
    fluid: 'air',
    inletDir: '+x',
    movingGround: true,
    groundMounted: true,
    turbulenceModel: 'cumulant_wale_wmles',
    gridTier: 96,
    targetIter: 640,
    materialPreset: 'clearcoat',
    defaultLayers: { surfaceField: true, oilFlow: true, slice: false, sliceLIC: true, volumeCloud: true, vortexIso: false, streamtubes: true, flowParticles: false, sliceVectors: false }
  },
  sphere_achenbach: {
    label: 'Smooth Sphere (Achenbach High-Re)',
    desc: 'Classic bluff-body pressure vs viscous drag split and wake vortex shedding at 20 m/s air (Re ~ 1.6×10⁶).',
    meshType: 'sphere',
    aoaDeg: 0,
    yawDeg: 0,
    domain: [8, 4.6, 4.6],
    uPhysical: 20,
    fluid: 'air',
    inletDir: '+x',
    movingGround: false,
    groundMounted: false,
    turbulenceModel: 'cumulant_wale_wmles',
    gridTier: 96,
    targetIter: 600,
    materialPreset: 'clay',
    defaultLayers: { surfaceField: true, oilFlow: false, slice: true, sliceLIC: true, volumeCloud: true, vortexIso: false, streamtubes: true, flowParticles: false, sliceVectors: false }
  },
  cylinder_williamson: {
    label: 'Circular Cylinder (Williamson Kármán Wake)',
    desc: 'Unsteady Kármán vortex street benchmark extracting dominant shedding frequency and Strouhal number via FFT.',
    meshType: 'cylinder',
    aoaDeg: 0,
    yawDeg: 0,
    domain: [9, 4.5, 4.0],
    uPhysical: 12,
    fluid: 'air',
    inletDir: '+x',
    movingGround: false,
    groundMounted: false,
    turbulenceModel: 'cumulant_wale',
    gridTier: 96,
    targetIter: 750,
    materialPreset: 'aluminum',
    defaultLayers: { surfaceField: false, oilFlow: false, slice: true, sliceLIC: true, volumeCloud: true, vortexIso: false, streamtubes: true, flowParticles: false, sliceVectors: false }
  },
  cube_bluff: {
    label: 'Sharp Bluff Cube (Architecture ABL)',
    desc: 'Sharp-edged building aerodynamics with Atmospheric Boundary Layer wind shear and horseshoe wake vortices.',
    meshType: 'cube',
    aoaDeg: 0,
    yawDeg: 15,
    domain: [9, 4.6, 4.8],
    uPhysical: 18,
    fluid: 'air',
    inletDir: '+x',
    movingGround: false,
    groundMounted: true,
    ablProfile: true,
    turbulenceModel: 'cumulant_wale_wmles',
    gridTier: 96,
    targetIter: 650,
    materialPreset: 'clay',
    defaultLayers: { surfaceField: true, oilFlow: false, slice: false, sliceLIC: true, volumeCloud: true, vortexIso: false, streamtubes: true, flowParticles: false, sliceVectors: false }
  }
};

function $(id) {
  return document.getElementById(id);
}

function toast(msg, kind = 'info') {
  if (window.WindSimUtils && typeof window.WindSimUtils.showToast === 'function') {
    window.WindSimUtils.showToast(msg, kind);
  }
}

class WindSimCFDV3 {
  constructor() {
    this.router = new SolverBackendRouter();
    this.telemetry = new CAETelemetryTracker();
    this.hardware = null;

    this.state = {
      presetKey: 'drivaer_fastback',
      meshType: 'drivaer',
      customRawMesh: null,
      nacaCode: '0012',
      nacaChord: 1.8,
      nacaSpan: 2.2,
      ahmedSlantDeg: 25,
      cadUnit: 'm',
      fitToTunnel: false,
      headingDeg: 0,
      aoaDeg: 0,
      yawDeg: 0,
      rollDeg: 0,
      rideHeightM: 0.0,
      groundMounted: true,

      domain: [10.5, 3.8, 4.4],
      inletDir: '+x',
      uPhysical: 42.0,
      tempC: 20,
      roughnessMm: 0.0,
      inletSpeedLat: 0.08,
      inflowYawDeg: 0,
      inflowPitchDeg: 0,
      fluidKey: 'air',
      turbIntensityPct: 1.5,
      movingGround: true,
      ablProfile: false,

      gridTier: 64,
      turbulenceModel: 'cumulant_wale_wmles',
      amrEnabled: false,
      continuousMode: true,
      deepSolveMode: false,
      stepsPerFrame: 8,
      targetIter: 600,
      renderQuality: 'ultra',

      materialPreset: 'clearcoat',
      layers: {
        specimen: true,
        surfaceField: false,
        oilFlow: false,
        wireframe: false,
        slice: false,
        sliceLIC: true,
        sliceIsolines: true,
        sliceVectors: false,
        volumeCloud: true,
        vortexIso: false,
        streamtubes: true,
        flowParticles: false,
        smokeAnimate: true,
        tunnelStage: true,
        gizmo: false,
        deltaCpMode: false
      },
      surfaceFieldMode: 0, // 0=Cp, 1=|u|/U, 2=|omega|, 3=tauW
      surfaceColormap: 'ansys_rainbow',
      sliceFieldMode: 0,   // 0=|u|/U, 1=Cp, 2=|omega|, 3=Q, 4=Ux
      sliceColormap: 'ansys_rainbow',
      sliceAxis: 'z',
      slicePosNorm: 0.0,
      sliceObliqueDeg: 0,
      sliceOpacity: 0.88,
      sliceDragMode: false,
      volumeMode: 0,        // 0=Vorticity Plume, 1=Q-Vortex, 2=3D Schlieren, 3=Wake Smoke
      volumeDensity: 1.35,
      volumeThreshold: 0.16,
      volumeScatter: 0.90,
      vortexMode: 'q_criterion',
      vortexThreshold: 0.18,
      streamStyle: 'strips', // 'strips' | 'ribbons' | 'tubes'
      streamRake: 'body_rake',
      streamSeeds: 160,
      rakeX: 0.0,
      rakeY: 0.0,
      rakeZ: 0.0,
      rakeSpread: 1.0,
      rakePickMode: false,
      inspectorOpen: false,
      inspectorTab: 'slice',

      activeChartTab: 'residuals',
      wakeStationXL: 0.75,

      running: false,
      stepping: false,
      sweepActive: false,
      iteration: 0,
      mlups: 0,
      logs: []
    };

    this.rawMesh = null;
    this.transformedMesh = null;
    this._loadedGlbMeshes = new Map();
    this.voxelResult = null;
    this.amrFineData = null;
    this.solverInfo = null;
    this.lastSnapshot = null;
    this.baselineRunA = null;
    this.abDiff = null;
    this.polarResults = [];
    this.cpProfile = null;
    this.wakeProfile = null;

    // 3D Scene resources
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.pipeline = null;
    this.controls = null;
    this.transformControls = null;
    this.stage = null;
    this.studioEnvRT = null;
    this.specimenMesh = null;
    this.specimenWire = null;
    this.pbrMat = null;
    this.surfaceFieldMat = null;
    this.sliceViz = null;
    this.volumeViz = null;
    this.vortexViz = null;
    this.streamViz = null;
    this.particleViz = null;
    this.probe3D = null;
    this.macroTex3D = null;
    this.derivedTex3D = null;
    this.maskTex3D = null;
    this.deltaCpTex3D = null;
    this.amrBoxHelper = null;

    this._lastFrameMs = performance.now();
    this._elapsedSec = 0;
    this._fpsFrames = 0;
    this._fpsAccum = 0;
    this._fpsLast = performance.now();
    this._gizmoCanvas = null;
    this._gizmoCtx = null;
    this._disposed = false;
    this._solverEpoch = 0;
    this._presetEpoch = 0;
    this._lastMeshRebuildMs = 0;
    this._pausedByVisibility = false;
    this._liveResolveTimer = null;
    this._sliceDragState = null;
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
  }

  log(msg, level = 'info') {
    const entry = { t: new Date().toLocaleTimeString(), msg, level };
    this.state.logs.unshift(entry);
    if (this.state.logs.length > 80) this.state.logs.pop();
    const el = $('validation-log');
    if (el) {
      el.innerHTML = this.state.logs
        .slice(0, 28)
        .map((l) => `<div class="cfd-log-row cfd-log-${l.level}"><span>${l.t}</span> ${l.msg}</div>`)
        .join('');
    }
  }

  setStatus(text, tone = 'ready') {
    const txt = $('status-text');
    const dot = $('status-dot');
    if (txt) txt.textContent = text;
    if (dot) dot.dataset.tone = tone;
  }

  async boot() {
    this.setStatus('Probing GPU', 'busy');
    this.hardware = await this.router.detectHardware();
    this.log(
      `Hardware: ${this.hardware.adapterName} (${this.hardware.webgpuSupported ? 'Tier 1 WebGPU Compute' : 'Tier 3 CPU SoA Worker'})`,
      'ok'
    );

    // Pick high-res WebGPU tier vs snappy CPU Worker fallback
    this.state.gridTier = this.hardware.webgpuSupported ? 128 : 48;
    this.state.stepsPerFrame = this.hardware.webgpuSupported ? 16 : 3;

    this._initScene();
    this._bindUI();
    this._populateDynamicSelects();
    this._updateHardwareBadges();
    await this.applyPreset('drivaer_fastback', false);
    this._startRenderLoop();

    // Auto-start initial simulation so the viewport immediately showcases live 3D Ansys-grade flow!
    await this.prepareAndRun();
  }

  _initScene() {
    const container = $('cfd-viewport');
    const w = Math.max(320, container.clientWidth || 960);
    const h = Math.max(240, container.clientHeight || 640);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0f16);
    this.scene.fog = new THREE.Fog(0x0b0f16, 22, 62);

    this.camera = new THREE.PerspectiveCamera(40, w / h, 0.05, 160);
    this.camera.position.set(-4.6, 2.0, 5.2);

    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true
      });
    } catch (err) {
      const overlay = $('gpu-error-overlay');
      if (overlay) overlay.style.display = 'flex';
      throw err;
    }

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    container.insertBefore(this.renderer.domElement, container.firstChild);

    // Procedural Studio Softbox Environment (crisp clearcoat/clay reflections)
    this.studioEnvRT = buildWindTunnelStudioEnv(this.renderer);
    this.scene.environment = this.studioEnvRT.texture;

    // HDR GTAO + Selective Bloom + AgX + SMAA RenderPipeline
    this.pipeline = createRenderPipeline(this.renderer, this.scene, this.camera, {
      quality: this.state.renderQuality,
      gtaoRadius: 0.48,
      gtaoIntensity: 0.68,
      bloomStrength: 0.28,
      bloomThreshold: 1.06
    });

    // Camera Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxDistance = 42;
    this.controls.minDistance = 0.8;

    // Interactive 3D Transform Gizmo (AoA / Yaw / Ride Height)
    this.transformControls = new TransformControls(this.camera, this.renderer.domElement);
    this.transformControls.setMode('rotate');
    this.transformControls.setSize(0.55);
    this.transformControls.visible = false;
    this.transformControls.enabled = false;
    this.transformControls.addEventListener('dragging-changed', (e) => {
      this.controls.enabled = !e.value;
      if (!e.value && this.specimenMesh) {
        // Sync gizmo Euler back to AoA/Yaw/Roll UI sliders
        const deg = 180 / Math.PI;
        this.state.aoaDeg = Math.round(Math.max(-24, Math.min(24, -this.specimenMesh.rotation.z * deg)));
        this.state.yawDeg = Math.round(Math.max(-90, Math.min(90, this.specimenMesh.rotation.y * deg)));
        this.specimenMesh.rotation.set(0, 0, 0);
        this.specimenMesh.position.set(0, 0, 0);
        this._syncUIFromState();
        this._rebuildTransformedGeometry();
        this._invalidateActiveSolver('Remeshing attitude…', 250);
      }
    });
    this.scene.add(this.transformControls.getHelper ? this.transformControls.getHelper() : this.transformControls);

    // Wind-Tunnel Architectural Studio Stage
    this.stage = new WindTunnelStage(this.scene, this.renderer);

    // Materials & Composable Multi-Layer Visualizers
    this.pbrMat = createSpecimenPBRMaterial(this.state.materialPreset);
    this.surfaceFieldMat = createSurfaceFieldMaterial(this.state.surfaceColormap);
    this.sliceViz = new SliceLICVisualizer(this.scene);
    this.sliceViz.setColormap(this.state.sliceColormap);
    this.volumeViz = new VolumeCloudVisualizer(this.pipeline);
    this.volumeViz.setColormap(this.state.sliceColormap);
    this.vortexViz = new VortexIsosurfaceVisualizer(this.scene);
    this.streamViz = new StreamtubeVisualizer(this.scene);
    this.particleViz = new FlowStreakParticles(this.scene, 1800);
    this.probe3D = new CursorProbe3D(this.scene, this.camera, this.renderer.domElement);

    // 3D Axis Orientation Gizmo Canvas
    this._gizmoCanvas = $('cfd-axis-gizmo');
    if (this._gizmoCanvas) {
      this._gizmoCtx = this._gizmoCanvas.getContext('2d');
    }

    // 3D Cursor Probe, Direct 3D Cut-Slice Dragging, and Click-to-Place Streamline Rake
    const domEl = this.renderer.domElement;
    domEl.addEventListener('pointerdown', (e) => this._handleViewportPointerDown(e));
    domEl.addEventListener('pointermove', (e) => this._handleViewportPointerMove(e));
    window.addEventListener('pointerup', () => this._handleViewportPointerUp());
    domEl.addEventListener('click', (e) => {
      if (this.state.rakePickMode) {
        this._handleRakePickClick(e);
        return;
      }
      if (e.shiftKey) this._handleProbePin(e);
    });
    domEl.addEventListener('pointerleave', () => {
      const hud = $('vp-probe-hud');
      if (hud) hud.style.display = 'none';
      if (this.probe3D) this.probe3D.reticle.visible = false;
    });

    // Resize observer
    const ro = new ResizeObserver(() => this._handleResize());
    ro.observe(container);
    window.addEventListener('resize', () => this._handleResize());

    // Zero-waste power & thermal guard for Continuous Live Mode: suspend GPU stepping while tab is hidden
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.state.running) {
          this.state.running = false;
          this._pausedByVisibility = true;
        }
      } else if (this._pausedByVisibility) {
        this._pausedByVisibility = false;
        this.state.running = true;
        this._lastFrameMs = performance.now();
        this.setStatus(this.state.continuousMode ? 'Live Solving' : 'Solving', 'running');
        this._syncPauseBtn();
      }
    });
  }

  _handleResize() {
    const container = $('cfd-viewport');
    if (!container || !this.renderer || !this.camera) return;
    const w = Math.max(160, container.clientWidth);
    const h = Math.max(160, container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.pipeline) this.pipeline.setSize(w, h);
    this._redrawActiveChart();
  }

  _updateHardwareBadges() {
    const badge = $('wf-tier-badge');
    const rTier = $('r-tier');
    const rKernel = $('r-kernel');
    if (this.hardware?.webgpuSupported) {
      if (badge) badge.textContent = 'WEBGPU GPU';
      if (rTier) rTier.textContent = `Tier 1 WebGPU (${this.hardware.adapterName})`;
      if (rKernel) rKernel.textContent = 'WGSL D3Q27 Cumulant + WALE + WMLES + Bouzidi';
    } else {
      if (badge) badge.textContent = 'CPU SOA WORKER';
      if (rTier) rTier.textContent = `Tier 3 Fallback (${this.hardware?.adapterName || 'CPU'})`;
      if (rKernel) rKernel.textContent = 'SoA JS Worker D3Q27 Cumulant + WALE + WMLES';
    }
  }

  _populateDynamicSelects() {
    const fillMapSelect = (sel, current) => {
      if (!sel) return;
      sel.innerHTML = Object.entries(COLORMAP_METADATA)
        .map(([k, m]) => `<option value="${k}" ${k === current ? 'selected' : ''}>${m.label}</option>`)
        .join('');
    };
    fillMapSelect($('s-colormap'), this.state.sliceColormap);
    fillMapSelect($('s-surface-cmap'), this.state.surfaceColormap);
  }

  _buildRawMeshForCurrentType() {
    if (this.state.meshType === 'custom' && this.state.customRawMesh) {
      return this.state.customRawMesh;
    }
    if (GLB_MODEL_ASSETS[this.state.meshType]) {
      const cached = this._loadedGlbMeshes.get(this.state.meshType);
      if (cached) return cached;
      // Temporary fallback until async GLB finishes loading
      return buildParametricDrivAer({ scale: 0.78 });
    }
    if (this.state.meshType === 'airfoil') {
      return buildParametricNacaWing({
        nacaCode: this.state.nacaCode,
        chord: this.state.nacaChord,
        span: this.state.nacaSpan
      });
    }
    if (this.state.meshType === 'ahmed') {
      return buildParametricAhmedBody({ slantDeg: this.state.ahmedSlantDeg, scale: 1.85 });
    }
    if (this.state.meshType === 'drivaer') {
      return buildParametricDrivAer({ scale: 0.78 });
    }
    if (this.state.meshType === 'f1') {
      return buildParametricFormulaCar({ scale: 0.76 });
    }
    if (this.state.meshType === 'jet') {
      return buildParametricJetWing({ scale: 1.0 });
    }
    if (this.state.meshType === 'rocket') {
      return buildParametricRocket({ scale: 1.0 });
    }
    if (this.state.meshType === 'cylinder') {
      return buildParametricCylinder({ radius: 0.45, height: 2.4, axis: 'z' });
    }
    if (this.state.meshType === 'cube') {
      return buildParametricCube({ size: 1.05 });
    }
    return buildParametricSphere({ radius: 0.62 });
  }

  async _ensureGlbLoaded(meshType) {
    const spec = GLB_MODEL_ASSETS[meshType];
    if (!spec) return null;
    if (this._loadedGlbMeshes.has(meshType)) return this._loadedGlbMeshes.get(meshType);
    this.setStatus(`Loading ${spec.label}…`, 'busy');
    const url = resolveBundledModelUrl(spec.file);
    const loaded = await loadGLBFromUrl(url, spec.label);
    this._loadedGlbMeshes.set(meshType, loaded);
    this.log(`Loaded bundled 3D model ${spec.label} (${loaded.triangleCount.toLocaleString()} triangles)`, 'ok');
    return loaded;
  }

  _rebuildTransformedGeometry() {
    this.rawMesh = this._buildRawMeshForCurrentType();
    this.transformedMesh = transformMeshData(
      this.rawMesh,
      {
        unit: this.state.meshType === 'custom' ? this.state.cadUnit : 'm',
        fitToTunnel: this.state.meshType === 'custom' ? this.state.fitToTunnel : false,
        headingDeg: this.state.headingDeg || 0,
        aoaDeg: this.state.aoaDeg,
        yawDeg: this.state.yawDeg,
        rollDeg: this.state.rollDeg,
        groundMounted: this.state.groundMounted,
        rideHeightM: this.state.rideHeightM
      },
      this.state.domain
    );

    // Replace Three.js specimen mesh cleanly
    if (this.specimenMesh) {
      this.transformControls.detach();
      this.scene.remove(this.specimenMesh);
      this.specimenMesh.geometry.dispose();
    }
    if (this.specimenWire) {
      this.scene.remove(this.specimenWire);
      this.specimenWire.geometry.dispose();
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(this.transformedMesh.positions, 3));
    geom.setIndex(new THREE.BufferAttribute(this.transformedMesh.indices, 1));
    geom.computeVertexNormals();
    if (typeof geom.computeBoundsTree === 'function') geom.computeBoundsTree();

    this.specimenMesh = new THREE.Mesh(
      geom,
      ((this.state.layers.surfaceField || this.state.layers.deltaCpMode) && this.lastSnapshot) ? this.surfaceFieldMat : this.pbrMat
    );
    this.specimenMesh.castShadow = true;
    this.specimenMesh.receiveShadow = true;
    this.specimenMesh.userData.isSpecimenMesh = true;
    this.specimenMesh.visible = this.state.layers.specimen;
    this.scene.add(this.specimenMesh);

    const wireGeo = new THREE.WireframeGeometry(geom);
    this.specimenWire = new THREE.LineSegments(
      wireGeo,
      new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.35 })
    );
    this.specimenWire.visible = this.state.layers.wireframe;
    this.scene.add(this.specimenWire);

    if (this.state.layers.gizmo) {
      this.transformControls.attach(this.specimenMesh);
      this.transformControls.visible = true;
      this.transformControls.enabled = true;
    }

    // Update Wind-Tunnel Stage architecture & turntable yaw
    this.stage.rebuild(
      this.state.domain,
      this.state.inletDir,
      this.state.movingGround,
      !this.state.groundMounted
    );
    this.stage.setYawAngle(this.state.yawDeg);
    this.stage.root.visible = this.state.layers.tunnelStage;

    // Update viewport info overlay
    const b = this.transformedMesh.bounds;
    const lbl = this.transformedMesh.meta?.label || this.rawMesh.name || 'Custom CAD';
    if ($('vp-object')) $('vp-object').textContent = `${lbl} (${b.dims[0].toFixed(2)}×${b.dims[1].toFixed(2)}×${b.dims[2].toFixed(2)} m)`;
    if ($('vp-domain')) $('vp-domain').textContent = `${this.state.domain[0].toFixed(1)} × ${this.state.domain[1].toFixed(1)} × ${this.state.domain[2].toFixed(1)} m`;
    if ($('sb-mesh-name')) $('sb-mesh-name').textContent = lbl;
    if ($('mesh-badge-name')) $('mesh-badge-name').textContent = lbl;
  }

  async applyPreset(key, autoRun = false) {
    // Immediately kill any active solver from the previous geometry so ZERO ghost flow can ever appear!
    const presetEpoch = ++this._presetEpoch;
    this._invalidateActiveSolver('Preset Ready', -1);

    const p = PRESET_CASES[key] || PRESET_CASES.ahmed_25;
    this.state.presetKey = key;
    this.state.meshType = p.meshType;
    if (p.nacaCode) this.state.nacaCode = p.nacaCode;
    if (p.slantDeg != null) this.state.ahmedSlantDeg = p.slantDeg;
    this.state.headingDeg = p.headingDeg || 0;
    this.state.aoaDeg = p.aoaDeg || 0;
    this.state.yawDeg = p.yawDeg || 0;
    this.state.rollDeg = 0;
    this.state.rideHeightM = 0;
    this.state.domain = p.domain.slice();
    this.state.uPhysical = p.uPhysical;
    this.state.fluidKey = p.fluid || 'air';
    this.state.inletDir = p.inletDir || '+x';
    this.state.movingGround = !!p.movingGround;
    this.state.groundMounted = !!p.groundMounted;
    this.state.ablProfile = !!p.ablProfile;
    this.state.turbulenceModel = p.turbulenceModel || 'cumulant_wale_wmles';
    this.state.targetIter = p.targetIter || 650;
    this.state.materialPreset = p.materialPreset || 'clay';
    this.state.slicePosNorm = 0.0;
    this.state.sliceObliqueDeg = 0;
    this.state.sliceDragMode = false;
    this.state.rakeX = 0.0;
    this.state.rakeY = 0.0;
    this.state.rakeZ = 0.0;
    this.state.rakeSpread = 1.0;
    this.state.streamRake = 'body_rake';
    this.state.rakePickMode = false;
    if (p.defaultLayers) {
      Object.assign(this.state.layers, p.defaultLayers);
    }

    // Update PBR material
    if (this.pbrMat) this.pbrMat.dispose();
    this.pbrMat = createSpecimenPBRMaterial(this.state.materialPreset);

    if ($('preset-desc')) $('preset-desc').textContent = p.desc;

    // Fetch & cache bundled .glb model if this preset uses a showcase GLB asset
    if (GLB_MODEL_ASSETS[this.state.meshType]) {
      try {
        await this._ensureGlbLoaded(this.state.meshType);
      } catch (err) {
        this.log(`Failed to load model ${this.state.meshType}: ${err.message || err}`, 'err');
        toast(`Model load error: ${err.message || err}`, 'err');
      }
      // Abort cleanly if the user switched presets again while this GLB was downloading
      if (presetEpoch !== this._presetEpoch) return;
    }
    this._syncUIFromState();
    this._rebuildTransformedGeometry();
    this._frameCamera('iso');

    if (autoRun) {
      await this.prepareAndRun();
    }
  }

  async prepareSolverOnly() {
    if (this._liveResolveTimer) {
      clearTimeout(this._liveResolveTimer);
      this._liveResolveTimer = null;
    }
    const epoch = ++this._solverEpoch;
    this.state.running = false;
    this.state.stepping = false;
    this.setStatus('Meshing BVH + Bouzidi', 'busy');
    if (GLB_MODEL_ASSETS[this.state.meshType] && !this._loadedGlbMeshes.has(this.state.meshType)) {
      await this._ensureGlbLoaded(this.state.meshType);
      this._rebuildTransformedGeometry();
    }
    if (!this.transformedMesh) this._rebuildTransformedGeometry();

    const gridSpec = buildUniformGridSpec(this.state.domain, this.state.gridTier);
    this.voxelResult = voxelizeWithBouzidi(this.transformedMesh, gridSpec.res, this.state.domain, {
      inletDir: this.state.inletDir
    });

    this.amrFineData = null;
    if (this.amrBoxHelper) {
      this.scene.remove(this.amrBoxHelper);
      this.amrBoxHelper.geometry.dispose();
      this.amrBoxHelper = null;
    }

    if (this.state.amrEnabled) {
      this.amrFineData = buildNestedAmrBox(this.transformedMesh, this.voxelResult, this.state.inletDir);
      // Draw crisp subtle wireframe showing the 2:1 AMR refinement zone around the model + wake
      const [fx, fy, fz] = this.amrFineData.domainSize;
      const box = new THREE.BoxGeometry(fx, fy, fz);
      this.amrBoxHelper = new THREE.LineSegments(
        new THREE.EdgesGeometry(box),
        new THREE.LineBasicMaterial({ color: 0x0284c7, transparent: true, opacity: 0.65 })
      );
      box.dispose();
      this.amrBoxHelper.position.set(
        this.amrFineData.origin[0] + fx * 0.5,
        this.amrFineData.origin[1] + fy * 0.5,
        this.amrFineData.origin[2] + fz * 0.5
      );
      this.scene.add(this.amrBoxHelper);
    }

    const fluid = computeFluidProperties(this.state.fluidKey, this.state.tempC);
    const bCenter = this.transformedMesh.bounds.center;
    const refCenterLat = [
      (bCenter[0] - this.voxelResult.origin[0]) / this.voxelResult.dx,
      (bCenter[1] - this.voxelResult.origin[1]) / this.voxelResult.dx,
      (bCenter[2] - this.voxelResult.origin[2]) / this.voxelResult.dx
    ];

    const solverConfig = {
      uPhysical: this.state.uPhysical,
      rhoPhysical: fluid.rho,
      nuPhysical: fluid.nu,
      cSound: fluid.cSound,
      tempC: fluid.tempC,
      roughnessM: Math.max(0, this.state.roughnessMm || 0) * 0.001,
      coupleMach: true,
      inletDir: this.state.inletDir,
      inflowYawDeg: this.state.inflowYawDeg,
      inflowPitchDeg: this.state.inflowPitchDeg,
      turbIntensity: this.state.turbIntensityPct / 100,
      w3Cumulant: 1.0,
      movingGround: this.state.movingGround,
      groundMounted: this.state.groundMounted,
      ablProfile: this.state.ablProfile,
      turbulenceModel: this.state.turbulenceModel,
      isStreamlined: !!this.transformedMesh.meta?.isStreamlined,
      refCenterLat
    };

    // Strip non-transferable _bvh before sending to worker
    const cleanVoxel = { ...this.voxelResult, _bvh: undefined };
    const cleanAmr = this.amrFineData ? { ...this.amrFineData, _bvh: undefined } : null;

    this.solverInfo = await this.router.init(solverConfig, cleanVoxel, cleanAmr);
    if (epoch !== this._solverEpoch) return;
    this.telemetry.reset();
    this.state.iteration = 0;
    this.state.mlups = 0;
    this._lastMeshRebuildMs = 0;

    // Bind domain metadata to all GPU visualizers
    const [nx, ny, nz] = this.voxelResult.res;
    this.sliceViz.setDomain(this.state.domain, this.voxelResult.origin);
    if (this.volumeViz) this.volumeViz.setDomain(this.state.domain, this.voxelResult.origin, this.voxelResult.res);
    this.surfaceFieldMat.uniforms.uOrigin.value.set(...this.voxelResult.origin);
    this.surfaceFieldMat.uniforms.uDomainSize.value.set(...this.state.domain);
    this.surfaceFieldMat.uniforms.uDx.value = this.voxelResult.dx;

    // Upload 3D mask texture once
    this._uploadMaskTexture3D(this.voxelResult.mask, nx, ny, nz);

    const gridTxt = `${nx}×${ny}×${nz}` + (this.amrFineData ? ` + 2:1 AMR (${this.amrFineData.res.join('×')})` : '');
    if ($('vp-grid')) $('vp-grid').textContent = gridTxt;
    if ($('sb-grid')) $('sb-grid').textContent = `${nx}×${ny}×${nz}`;
    if ($('sb-mode')) $('sb-mode').textContent = this.router.activeTier === 'webgpu' ? 'WEBGPU D3Q27' : 'CPU D3Q27';

    const sc = this.solverInfo.scaling;
    this.log(
      `Meshed ${this.voxelResult.boundary.count.toLocaleString()} Bouzidi wall cells in ${this.voxelResult.elapsedMs.toFixed(0)} ms | ` +
      `Ref Area = ${this.voxelResult.refArea.toFixed(3)} m² (${this.voxelResult.refAreaMethod}) | ` +
      `Re = ${sc.reActual.toExponential(2)} (ν₀ = ${sc.nuLattice.toExponential(2)})`,
      'ok'
    );
    this._updateLegend();
    this._syncInspectorUI();
  }

  async prepareAndRun() {
    try {
      const preEpoch = this._solverEpoch + 1;
      await this.prepareSolverOnly();
      if (preEpoch !== this._solverEpoch) return;
      this.state.stepping = false;
      this.state.running = true;
      this._pausedByVisibility = false;
      this.setStatus(this.state.continuousMode ? 'Live Solving' : 'Solving', 'running');
      this._syncPauseBtn();
      this._syncLayerVisibility();
    } catch (err) {
      this.setStatus('Error', 'error');
      this.log(`Init failed: ${err.message || err}`, 'err');
      toast(err.message || 'Solver initialization failed', 'err');
    }
  }

  _uploadMaskTexture3D(maskU8, nx, ny, nz) {
    if (this.maskTex3D) this.maskTex3D.dispose();
    const tex = new THREE.Data3DTexture(new Uint8Array(maskU8), nx, ny, nz);
    tex.format = THREE.RedFormat;
    tex.type = THREE.UnsignedByteType;
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
    this.maskTex3D = tex;
  }

  _uploadFieldTextures3D(macro, derived, nx, ny, nz) {
    if (!this.macroTex3D || this.macroTex3D.image.width !== nx || this.macroTex3D.image.height !== ny || this.macroTex3D.image.depth !== nz) {
      if (this.macroTex3D) this.macroTex3D.dispose();
      if (this.derivedTex3D) this.derivedTex3D.dispose();

      this.macroTex3D = new THREE.Data3DTexture(new Float32Array(macro), nx, ny, nz);
      this.macroTex3D.format = THREE.RGBAFormat;
      this.macroTex3D.type = THREE.FloatType;
      this.macroTex3D.minFilter = THREE.LinearFilter;
      this.macroTex3D.magFilter = THREE.LinearFilter;
      this.macroTex3D.needsUpdate = true;

      this.derivedTex3D = new THREE.Data3DTexture(new Float32Array(derived), nx, ny, nz);
      this.derivedTex3D.format = THREE.RGBAFormat;
      this.derivedTex3D.type = THREE.FloatType;
      this.derivedTex3D.minFilter = THREE.LinearFilter;
      this.derivedTex3D.magFilter = THREE.LinearFilter;
      this.derivedTex3D.needsUpdate = true;
    } else {
      this.macroTex3D.image.data.set(macro);
      this.macroTex3D.needsUpdate = true;
      this.derivedTex3D.image.data.set(derived);
      this.derivedTex3D.needsUpdate = true;
    }

    this.sliceViz.setTextures(this.macroTex3D, this.derivedTex3D, this.maskTex3D);
    if (this.volumeViz) {
      this.volumeViz.setTextures(this.macroTex3D, this.derivedTex3D, this.maskTex3D);
      this.volumeViz.updateFieldScales(macro, derived, this.voxelResult.mask, this.voxelResult.res, this.solverInfo?.scaling?.uLattice || 0.08);
    }
    this.surfaceFieldMat.uniforms.uMacroTex.value = this.macroTex3D;
    this.surfaceFieldMat.uniforms.uDerivedTex.value = this.derivedTex3D;
    this.surfaceFieldMat.uniforms.uHasField.value = 1.0;
    if (this.specimenMesh && (this.state.layers.surfaceField || this.state.layers.deltaCpMode)) {
      this.specimenMesh.material = this.surfaceFieldMat;
    }
  }

  _syncLayerVisibility() {
    const L = this.state.layers;
    if (this.specimenMesh) {
      this.specimenMesh.visible = L.specimen;
      const showFieldOnSpecimen = (L.surfaceField || L.deltaCpMode) && !!this.lastSnapshot;
      this.specimenMesh.material = showFieldOnSpecimen ? this.surfaceFieldMat : this.pbrMat;
    }
    if (this.specimenWire) this.specimenWire.visible = L.wireframe;
    if (this.stage) this.stage.root.visible = L.tunnelStage;

    this.surfaceFieldMat.uniforms.uFieldMode.value = L.deltaCpMode ? 4 : this.state.surfaceFieldMode;
    this.surfaceFieldMat.uniforms.uShowOilFlow.value = L.oilFlow ? 1.0 : 0.0;
    this.surfaceFieldMat.uniforms.uShowIsolines.value = L.sliceIsolines ? 1.0 : 0.0;

    if (L.deltaCpMode) {
      this.surfaceFieldMat.uniforms.uRangeMin.value = -0.5;
      this.surfaceFieldMat.uniforms.uRangeMax.value = 0.5;
    } else if (this.state.surfaceFieldMode === 0) {
      // Symmetric calibrated Cp: suction peaks glow electric blue-cyan, stagnation blazes red!
      this.surfaceFieldMat.uniforms.uRangeMin.value = -0.85;
      this.surfaceFieldMat.uniforms.uRangeMax.value = 0.85;
    } else if (this.state.surfaceFieldMode === 1) {
      this.surfaceFieldMat.uniforms.uRangeMin.value = 0.05;
      this.surfaceFieldMat.uniforms.uRangeMax.value = 1.70;
    } else {
      this.surfaceFieldMat.uniforms.uRangeMin.value = 0.0;
      this.surfaceFieldMat.uniforms.uRangeMax.value = 0.25;
    }

    // Slice field auto ranges (cool-centered 0.05..1.70 so 1.0 U_inf reads crisp cyan-emerald, not yellow!)
    let sMin = 0.05, sMax = 1.70;
    if (this.state.sliceFieldMode === 1) { sMin = -0.90; sMax = 0.90; }
    else if (this.state.sliceFieldMode === 2) { sMin = 0.0; sMax = 0.12; }
    else if (this.state.sliceFieldMode === 3) { sMin = 0.0; sMax = 0.0025; }
    else if (this.state.sliceFieldMode === 4) { sMin = -0.04; sMax = 0.14; }

    this.sliceViz.setConfig({
      visible: L.slice,
      axis: this.state.sliceAxis,
      positionNorm: this.state.slicePosNorm,
      obliqueYawDeg: this.state.sliceObliqueDeg,
      opacity: this.state.sliceOpacity,
      fieldMode: this.state.sliceFieldMode,
      rangeMin: sMin,
      rangeMax: sMax,
      showLIC: L.sliceLIC,
      showIsolines: L.sliceIsolines,
      showVectors: L.sliceVectors
    });

    // Keep instanced slice velocity vectors immediately synchronized when moving/tilting/switching cut plane!
    if (L.slice && L.sliceVectors && this.lastSnapshot?.macro && this.voxelResult && this.solverInfo) {
      this.sliceViz.updateVectors(
        this.lastSnapshot.macro,
        this.voxelResult.mask,
        this.voxelResult.res,
        this.solverInfo.scaling.uLattice
      );
    }

    if (this.volumeViz) {
      this.volumeViz.setConfig({
        visible: L.volumeCloud,
        mode: this.state.volumeMode,
        density: this.state.volumeDensity,
        threshold: this.state.volumeThreshold,
        scatter: this.state.volumeScatter,
        quality: this.state.renderQuality
      });
    }

    this.vortexViz.setConfig({
      visible: L.vortexIso,
      mode: this.state.vortexMode,
      thresholdFrac: this.state.vortexThreshold,
      colormap: this.state.sliceColormap
    });

    this.streamViz.setConfig({
      visible: L.streamtubes,
      streamStyle: this.state.streamStyle,
      rakeMode: this.state.streamRake,
      seedCount: this.state.streamSeeds,
      rakeX: this.state.rakeX,
      rakeY: this.state.rakeY,
      rakeZ: this.state.rakeZ,
      rakeSpread: this.state.rakeSpread,
      showRakeMarker: this.state.inspectorOpen && this.state.inspectorTab === 'rake',
      colormap: this.state.sliceColormap,
      animateSmoke: L.smokeAnimate,
      flowSpeedPhys: this.state.uPhysical
    });

    if (this.particleViz) {
      this.particleViz.setConfig({
        visible: L.flowParticles,
        colormap: this.state.sliceColormap
      });
    }

    if (this.specimenMesh) {
      if (L.gizmo) {
        this.transformControls.attach(this.specimenMesh);
        this.transformControls.visible = true;
        this.transformControls.enabled = true;
      } else {
        this.transformControls.detach();
        this.transformControls.visible = false;
        this.transformControls.enabled = false;
      }
    }

    // Sync top toolbar active states
    document.querySelectorAll('[data-layer]').forEach((btn) => {
      const k = btn.dataset.layer;
      const active = !!L[k];
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    this._updateLegend();
    this._syncInspectorUI();
  }

  _syncInspectorUI() {
    const dock = $('cfd-inspector-dock');
    const launcher = $('btn-inspector-toggle');
    if (dock) dock.style.display = this.state.inspectorOpen ? 'block' : 'none';
    if (launcher) {
      launcher.style.display = this.state.inspectorOpen ? 'none' : 'inline-flex';
      launcher.setAttribute('aria-expanded', this.state.inspectorOpen ? 'true' : 'false');
    }
    document.querySelectorAll('[data-insp-tab]').forEach((b) => {
      const act = b.dataset.inspTab === this.state.inspectorTab;
      b.classList.toggle('is-active', act);
      b.setAttribute('aria-selected', act ? 'true' : 'false');
    });
    document.querySelectorAll('[data-insp-panel]').forEach((p) => {
      p.classList.toggle('is-active', p.dataset.inspPanel === this.state.inspectorTab);
    });

    // Axis buttons across BOTH sidebar & on-viewport inspector dock
    document.querySelectorAll('[data-axis]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.axis === this.state.sliceAxis);
    });

    const coord = this.sliceViz ? this.sliceViz.getAxisCoordinateMeters() : { axisLabel: this.state.sliceAxis.toUpperCase(), meters: 0 };
    const meterSign = coord.meters >= 0 ? '+' : '';
    const meterStr = `${coord.axisLabel} = ${meterSign}${coord.meters.toFixed(2)} m`;

    const setVal = (id, v) => { const el = $(id); if (el) el.value = String(v); };
    const setTxt = (id, v) => { const el = $(id); if (el) el.textContent = v; };

    setVal('s-slice-pos', this.state.slicePosNorm);
    setTxt('v-slice-pos', `${Math.round(this.state.slicePosNorm * 100)}% (${meterStr})`);
    setVal('i-slice-pos', this.state.slicePosNorm);
    setTxt('iv-slice-pos', meterStr);

    setVal('s-slice-oblique', this.state.sliceObliqueDeg);
    setTxt('v-slice-oblique', `${this.state.sliceObliqueDeg}°`);
    setVal('i-slice-tilt', this.state.sliceObliqueDeg);
    setTxt('iv-slice-tilt', `${this.state.sliceObliqueDeg}°`);

    setVal('s-slice-opacity', this.state.sliceOpacity);
    setTxt('v-slice-opacity', `${Math.round(this.state.sliceOpacity * 100)}%`);
    setVal('i-slice-opacity', this.state.sliceOpacity);
    setTxt('iv-slice-opacity', `${Math.round(this.state.sliceOpacity * 100)}%`);

    setVal('s-field', this.state.sliceFieldMode);
    setVal('i-slice-field', this.state.sliceFieldMode);

    setVal('s-surface-field', this.state.surfaceFieldMode);
    setVal('i-surface-field', this.state.surfaceFieldMode);

    setVal('s-stream-style', this.state.streamStyle);
    setVal('i-stream-style', this.state.streamStyle);
    setVal('s-stream-rake', this.state.streamRake);
    setVal('i-rake-mode', this.state.streamRake);
    setVal('i-rake-x', this.state.rakeX);
    setTxt('iv-rake-x', `${Math.round(this.state.rakeX * 100)}%`);
    setVal('i-rake-y', this.state.rakeY);
    setTxt('iv-rake-y', `${Math.round(this.state.rakeY * 100)}%`);
    setVal('i-rake-z', this.state.rakeZ);
    setTxt('iv-rake-z', `${Math.round(this.state.rakeZ * 100)}%`);
    setVal('i-rake-spread', this.state.rakeSpread);
    setTxt('iv-rake-spread', `${this.state.rakeSpread.toFixed(2)}×`);
    setVal('s-stream-count', this.state.streamSeeds);
    setTxt('v-stream-count', String(this.state.streamSeeds));
    setVal('i-rake-count', this.state.streamSeeds);
    setTxt('iv-rake-count', String(this.state.streamSeeds));

    setVal('i-vol-mode', this.state.volumeMode);
    setVal('i-vol-density', this.state.volumeDensity);
    setTxt('iv-vol-density', `${this.state.volumeDensity.toFixed(2)}×`);
    setVal('i-vol-thresh', this.state.volumeThreshold);
    setTxt('iv-vol-thresh', `${Math.round(this.state.volumeThreshold * 100)}%`);
    setVal('i-vol-scatter', this.state.volumeScatter);
    setTxt('iv-vol-scatter', `${Math.round(this.state.volumeScatter * 100)}%`);

    const motionBtn = $('btn-strip-motion');
    if (motionBtn) {
      motionBtn.classList.toggle('is-active', !!this.state.layers.smokeAnimate);
      motionBtn.setAttribute('aria-pressed', this.state.layers.smokeAnimate ? 'true' : 'false');
    }

    setVal('s-vortex-mode', this.state.vortexMode);
    setVal('i-vortex-mode', this.state.vortexMode);
    setVal('s-vortex-thresh', this.state.vortexThreshold);
    setTxt('v-vortex-thresh', `${Math.round(this.state.vortexThreshold * 100)}%`);
    setVal('i-vortex-thresh', this.state.vortexThreshold);
    setTxt('iv-vortex-thresh', `${Math.round(this.state.vortexThreshold * 100)}%`);

    const dragBtn = $('btn-slice-drag');
    if (dragBtn) {
      dragBtn.classList.toggle('is-active', !!this.state.sliceDragMode);
      dragBtn.setAttribute('aria-pressed', this.state.sliceDragMode ? 'true' : 'false');
    }
    const pickBtn = $('btn-rake-pick');
    if (pickBtn) {
      pickBtn.classList.toggle('is-active', !!this.state.rakePickMode);
      pickBtn.setAttribute('aria-pressed', this.state.rakePickMode ? 'true' : 'false');
    }
    const isoBtn = $('btn-insp-isolines');
    if (isoBtn) {
      isoBtn.classList.toggle('is-active', !!this.state.layers.sliceIsolines);
      isoBtn.setAttribute('aria-pressed', this.state.layers.sliceIsolines ? 'true' : 'false');
    }
    const vp = $('cfd-viewport');
    if (vp) {
      vp.classList.toggle('is-picking-3d', !!this.state.rakePickMode);
      vp.classList.toggle('is-dragging-slice', !!this.state.sliceDragMode);
    }
  }

  _updateLegend() {
    const leg = $('vp-legend');
    if (!leg) return;
    const show = this.state.layers.slice || this.state.layers.surfaceField || this.state.layers.deltaCpMode || this.state.layers.streamtubes || this.state.layers.flowParticles || this.state.layers.volumeCloud;
    leg.style.display = show ? 'block' : 'none';
    if (!show) return;

    const sc = this.solverInfo?.scaling;
    const uPhys = sc ? sc.uPhysical : this.state.uPhysical;
    const cmap = this.state.layers.deltaCpMode
      ? 'vik'
      : ((this.state.layers.slice || this.state.layers.streamtubes || this.state.layers.flowParticles) ? this.state.sliceColormap : this.state.surfaceColormap);

    let title = `Velocity |u| (0 – ${(uPhys * 1.70).toFixed(1)} m/s)`;
    let lo = '0.0', mid = (uPhys * 0.88).toFixed(1), hi = (uPhys * 1.70).toFixed(1);

    if (this.state.layers.deltaCpMode) {
      title = 'A/B Surface ΔCp (Run B − Run A)';
      lo = '-0.50'; mid = '0.00'; hi = '+0.50';
    } else if (!this.state.layers.slice && !this.state.layers.streamtubes && this.state.layers.surfaceField) {
      if (this.state.surfaceFieldMode === 0) {
        title = 'Surface Pressure Coeff Cp'; lo = '-0.85'; mid = '0.00'; hi = '+0.85';
      } else if (this.state.surfaceFieldMode === 1) {
        title = 'Surface Velocity |u| / U∞'; lo = '0.05'; mid = '0.88'; hi = '1.70';
      } else if (this.state.surfaceFieldMode === 2) {
        title = 'Surface Vorticity |ω|'; lo = '0.0'; mid = 'Mid'; hi = 'Peak';
      } else {
        title = 'Near-Wall Shear τw'; lo = '0.0'; mid = 'Mid'; hi = 'High';
      }
    } else if (this.state.layers.slice && this.state.sliceFieldMode === 1) {
      title = 'Pressure Coefficient Cp';
      lo = '-0.90'; mid = '0.00'; hi = '+0.90';
    } else if (this.state.layers.slice && this.state.sliceFieldMode === 2) {
      title = 'Vorticity Magnitude |ω|';
      lo = '0'; mid = 'Mid'; hi = 'Peak';
    } else if (this.state.layers.slice && this.state.sliceFieldMode === 3) {
      title = 'Vortex Core Q-Criterion';
      lo = '0'; mid = 'Shear'; hi = 'Vortex';
    }

    const titleEl = leg.querySelector('.cfd-legend-title');
    const barEl = leg.querySelector('.cfd-legend-bar');
    const spans = leg.querySelectorAll('.cfd-legend-range span');
    if (titleEl) titleEl.textContent = title;
    if (barEl) barEl.style.background = getColormapCssGradient(cmap);
    if (spans.length >= 3) {
      spans[0].textContent = lo;
      spans[1].textContent = mid;
      spans[2].textContent = hi;
    }
  }

  _refreshDerivedVisualizations(forceHeavyRebuild = true) {
    if (!this.lastSnapshot || !this.lastSnapshot.macro || !this.voxelResult || !this.solverInfo) return;
    const snap = this.lastSnapshot;
    const [nx, ny, nz] = this.voxelResult.res;
    // Always upload 3D GPU field textures in-place (zero allocation, instant live Surface Cp + Slice LIC + Flow Streaks!)
    this._uploadFieldTextures3D(snap.macro, snap.derived, nx, ny, nz);

    if (this.particleViz) {
      this.particleViz.updateField(snap.macro, this.voxelResult.mask, this.voxelResult, this.solverInfo.scaling, this.state.inletDir);
    }

    // Time-gate heavy CPU geometry rebuilds (RK4 Streamlines + Marching Tetrahedra Q-Vortex):
    // In Production Deep-Solve mode, give >95% of GPU/CPU to physics (rebuild meshes every 1.5s),
    // while keeping Interactive Live Mode snappy (220ms) so unsteady turbulent wakes visibly evolve!
    const nowMs = performance.now();
    const minCadenceMs = this.state.deepSolveMode ? 1500 : 220;
    const doHeavy = forceHeavyRebuild || (nowMs - this._lastMeshRebuildMs >= minCadenceMs);

    if (doHeavy) {
      this._lastMeshRebuildMs = nowMs;
      if (this.state.layers.slice && this.state.layers.sliceVectors) {
        this.sliceViz.updateVectors(snap.macro, this.voxelResult.mask, this.voxelResult.res, this.solverInfo.scaling.uLattice);
      }
      if (this.state.layers.vortexIso) {
        this.vortexViz.updateField(snap.macro, snap.derived, this.voxelResult.mask, this.voxelResult, this.state.inletDir);
      }
      if (this.state.layers.streamtubes) {
        this.streamViz.updateField(snap.macro, this.voxelResult.mask, this.voxelResult, this.solverInfo.scaling, this.state.inletDir);
      }
      // Extract Cp(x/c) and Wake Rake profiles
      this.cpProfile = extractSurfaceCpProfile(
        snap.macro, snap.derived, this.voxelResult.mask, this.voxelResult, this.solverInfo.scaling, this.state.inletDir
      );
      this.wakeProfile = extractWakeProfile(
        snap.macro, snap.derived, this.voxelResult, this.solverInfo.scaling, this.state.wakeStationXL, this.state.inletDir
      );
    }
  }

  _updateTelemetryDOM(t) {
    if (!t || !this.solverInfo) return;
    const sc = this.solverInfo.scaling;
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };

    set('r-coeff-drag', t.cd.toFixed(4));
    set('r-coeff-lift', t.cl.toFixed(4));
    set('r-coeff-side', t.cs.toFixed(4));
    set('r-coeff-ld', t.ldRatio.toFixed(2));
    set('r-coeff-cd-corr', t.blockage.cdCorrected.toFixed(4));
    set('r-coeff-cm', t.cmPitch.toFixed(4));

    set('r-force-drag', `${t.dragN.toFixed(2)} N`);
    set('r-force-lift', `${t.liftN.toFixed(2)} N`);
    set('r-force-side', `${t.sideN.toFixed(2)} N`);

    set('r-drag-pres', `${t.cdPressure.toFixed(4)} (${t.pressurePct.toFixed(0)}%)`);
    set('r-drag-visc', `${t.cdViscous.toFixed(4)} (${t.viscousPct.toFixed(0)}%)`);
    const pBar = $('r-drag-split-p');
    if (pBar) pBar.style.width = `${t.pressurePct.toFixed(1)}%`;

    set('r-moment-pitch', `${t.pitchNm.toFixed(2)} N·m`);
    set('r-moment-roll', `${t.rollNm.toFixed(2)} N·m`);
    set('r-moment-yaw', `${t.yawNm.toFixed(2)} N·m`);
    set('r-cop-shift', `${(t.copShift * 100).toFixed(1)}% c`);

    set('r-ref-area', `${this.voxelResult.refArea.toFixed(3)} m² (${this.voxelResult.refAreaMethod})`);
    set('r-dyn-pres', `${sc.dynamicPressure < 10 ? sc.dynamicPressure.toFixed(2) : sc.dynamicPressure.toFixed(1)} Pa`);
    set('r-re-target', sc.reTarget.toExponential(2));
    set('r-re-actual', sc.reActual.toExponential(2));
    const maTxt = `Ma ${(sc.machPhys || 0).toFixed(3)} · ${sc.regimeLabel || 'Subsonic'}` +
      ((sc.compressibilityFactor || 1) > 1.005 ? ` (PG ×${sc.compressibilityFactor.toFixed(2)})` : '');
    set('r-mach-regime', maTxt);
    const ksTxt = (sc.roughnessM || 0) > 1e-6 ? `${(sc.roughnessM * 1000).toFixed(2)} mm` : 'Smooth';
    set('r-fluid-props', `${sc.tempC ?? this.state.tempC}°C · ρ=${sc.rhoPhysical.toFixed(3)} kg/m³ · ks=${ksTxt}`);
    set('r-blockage', `${t.blockage.blockagePct.toFixed(2)}%${t.blockage.warning ? ' (Maskell active)' : ''}`);
    set('r-yplus', `${t.wallStats.yPlusMean.toFixed(1)} mean / ${t.wallStats.yPlusMax.toFixed(1)} max`);
    set('r-tauw', `${t.wallStats.tauWallPa.toFixed(2)} Pa`);
    set('r-strouhal', t.fft.peakStrouhal > 0 ? `St = ${t.fft.peakStrouhal.toFixed(3)} (${t.fft.peakFreq.toFixed(1)} Hz)` : 'Sampling…');
    set('r-mass-err', `${t.residuals.massDriftPct.toFixed(4)}%`);
    set('r-conv-status', t.windowStats.converged
      ? `Converged (${t.windowStats.cdMean.toFixed(3)} ± ${t.windowStats.cdStd.toFixed(3)})`
      : `Transient (σ=${t.windowStats.cdStd.toFixed(3)})`);

    // Status bar & viewport progress (Live ∞ Continuous / Production Deep-Solve vs Fixed Target Iter)
    const flowAxisLen = (this.state.inletDir === '+z' || this.state.inletDir === '-z')
      ? (this.voxelResult?.res?.[2] || 64)
      : (this.voxelResult?.res?.[0] || 64);
    const flowThroughs = (t.iteration * sc.uLattice) / Math.max(1, flowAxisLen);
    if (this.state.continuousMode || this.state.deepSolveMode) {
      const rampPct = Math.min(100, (flowThroughs / 3.0) * 100);
      if ($('vp-progress-bar')) $('vp-progress-bar').style.width = `${rampPct.toFixed(1)}%`;
      const modeTag = this.state.deepSolveMode ? 'DEEP ∞' : 'LIVE ∞';
      if ($('vp-progress-text')) {
        $('vp-progress-text').textContent = `${modeTag} · iter ${t.iteration.toLocaleString()} (${flowThroughs.toFixed(2)} FT · ${t.mlups.toFixed(0)} MLUPS)`;
      }
    } else {
      const pct = Math.min(100, (t.iteration / Math.max(1, this.state.targetIter)) * 100);
      if ($('vp-progress-bar')) $('vp-progress-bar').style.width = `${pct.toFixed(1)}%`;
      if ($('vp-progress-text')) $('vp-progress-text').textContent = `${t.iteration} / ${this.state.targetIter} iter (${flowThroughs.toFixed(2)} FT · ${t.mlups.toFixed(0)} MLUPS)`;
    }
    set('sb-iter', String(t.iteration));
    set('sb-mlups', `${t.mlups.toFixed(1)} MLUPS`);
    set('sb-re', sc.reActual.toExponential(2));
    set('vp-workflow', this.state.running
      ? (this.state.deepSolveMode ? `Deep-Solve @ ${t.mlups.toFixed(0)} MLUPS` : (this.state.continuousMode ? `Live ∞ @ ${t.mlups.toFixed(0)} MLUPS` : `Solving @ ${t.mlups.toFixed(0)} MLUPS`))
      : 'Paused — Ready to inspect');

    this._redrawActiveChart();
  }

  _redrawActiveChart() {
    const canvas = $('cae-main-chart');
    if (!canvas) return;
    const tab = this.state.activeChartTab;
    if (tab === 'residuals') renderConvergenceChart(canvas, this.telemetry.history, 'residuals');
    else if (tab === 'forces') renderConvergenceChart(canvas, this.telemetry.history, 'forces');
    else if (tab === 'cp') renderCpCurveChart(canvas, this.cpProfile);
    else if (tab === 'wake') renderWakeRakeChart(canvas, this.wakeProfile);
    else if (tab === 'fft') renderStrouhalFFTChart(canvas, this.telemetry.latest?.fft);
    else if (tab === 'polar') renderPolarChart(canvas, this.polarResults, 'AoA (°)');
  }

  async _stepLoopTick() {
    if (!this.state.running || this.state.stepping || !this.solverInfo) return;
    const myEpoch = this._solverEpoch;
    this.state.stepping = true;
    try {
      const batchSteps = this.state.deepSolveMode
        ? (this.hardware?.webgpuSupported ? Math.max(48, this.state.stepsPerFrame) : Math.max(8, this.state.stepsPerFrame))
        : this.state.stepsPerFrame;
      const res = await this.router.step(batchSteps);
      if (!res || myEpoch !== this._solverEpoch) return;
      this.state.iteration = res.iteration;
      this.state.mlups = res.mlups;

      const readStride = this.state.deepSolveMode ? Math.max(128, batchSteps * 3) : (batchSteps * 2);
      const wantFullFields = (this.state.iteration % readStride < batchSteps) ||
        (!this.state.continuousMode && !this.state.deepSolveMode && this.state.iteration >= this.state.targetIter) ||
        !this.lastSnapshot;
      const snap = await this.router.readSnapshot(wantFullFields);
      if (myEpoch !== this._solverEpoch) return;
      if (snap) {
        if (snap.macro) {
          const isFirstSnap = !this.lastSnapshot;
          this.lastSnapshot = snap;
          this._refreshDerivedVisualizations(isFirstSnap);
        }
        const telem = this.telemetry.ingest(snap, this.voxelResult, this.solverInfo.scaling, {
          inletDir: this.state.inletDir,
          isStreamlined: !!this.transformedMesh?.meta?.isStreamlined
        });
        this._updateTelemetryDOM(telem);
      }

      if (!this.state.continuousMode && !this.state.deepSolveMode && this.state.iteration >= this.state.targetIter) {
        this.state.running = false;
        this.setStatus('Converged', 'ready');
        this._syncPauseBtn();
        this.log(`Reached target ${this.state.iteration} iterations (${this.state.mlups.toFixed(1)} MLUPS).`, 'ok');
      }
    } catch (err) {
      if (myEpoch !== this._solverEpoch) return;
      this.state.running = false;
      this.setStatus('Solver Error', 'error');
      this.log(`Step failed: ${err.message || err}`, 'err');
    } finally {
      if (myEpoch === this._solverEpoch) {
        this.state.stepping = false;
      }
    }
  }

  _raycastFromClient(clientX, clientY, targets) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;
    this._ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(this._ndc, this.camera);
    const valid = (targets || []).filter(Boolean);
    if (!valid.length) return null;
    const hits = this._raycaster.intersectObjects(valid, false);
    return hits.length ? hits[0] : null;
  }

  _handleViewportPointerDown(e) {
    if (e.button !== 0) return;
    if (!this.state.layers.slice || !this.sliceViz?.hasField) return;
    if (!this.state.sliceDragMode && !e.altKey) return;

    const hit = this._raycastFromClient(e.clientX, e.clientY, [this.sliceViz.getRaycastTarget()]);
    if (!hit) return;

    // Virtual drag plane containing the hit point & aligned with the slice axis (classic 3D gizmo 1D drag!)
    const axis = this.sliceViz.getAxisUnitVector(new THREE.Vector3());
    const camDir = this.camera.getWorldDirection(new THREE.Vector3());
    const side = new THREE.Vector3().crossVectors(camDir, axis);
    if (side.lengthSq() < 1e-6) side.set(0, 1, 0);
    const dragNormal = new THREE.Vector3().crossVectors(axis, side).normalize();
    const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(dragNormal, hit.point);

    this._sliceDragState = { dragPlane, startAxisOffset: hit.point.clone().sub(this.sliceViz.getWorldPlaneCenter(new THREE.Vector3())) };
    this.controls.enabled = false;
    this.sliceViz.setDragHighlight(true);
    const hud = $('vp-probe-hud');
    if (hud) hud.style.display = 'none';
    if (this.probe3D) this.probe3D.reticle.visible = false;
    e.preventDefault();
  }

  _handleViewportPointerMove(e) {
    if (this._sliceDragState) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this._ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this._ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this._raycaster.setFromCamera(this._ndc, this.camera);
      const hitPt = new THREE.Vector3();
      if (this._raycaster.ray.intersectPlane(this._sliceDragState.dragPlane, hitPt)) {
        hitPt.sub(this._sliceDragState.startAxisOffset);
        this.state.slicePosNorm = this.sliceViz.setPositionFromWorldCoord(hitPt);
        this._syncInspectorUI();
        if (this.state.layers.sliceVectors && this.lastSnapshot?.macro && this.voxelResult && this.solverInfo) {
          this.sliceViz.updateVectors(
            this.lastSnapshot.macro,
            this.voxelResult.mask,
            this.voxelResult.res,
            this.solverInfo.scaling.uLattice
          );
        }
      }
      return;
    }
    this._handleProbeMove(e);
  }

  _handleViewportPointerUp() {
    if (!this._sliceDragState) return;
    this._sliceDragState = null;
    this.controls.enabled = true;
    if (this.sliceViz) this.sliceViz.setDragHighlight(false);
  }

  _handleRakePickClick(e) {
    if (!this.voxelResult) return;
    const targets = [
      this.sliceViz ? this.sliceViz.getRaycastTarget() : null,
      this.state.layers.specimen ? this.specimenMesh : null
    ];
    let worldPt = null;
    const hit = this._raycastFromClient(e.clientX, e.clientY, targets);
    if (hit) {
      worldPt = hit.point.clone();
      if (hit.object.userData?.isSpecimenMesh && hit.face) {
        const nrm = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
        worldPt.addScaledVector(nrm, this.voxelResult.dx * 2.0);
      }
    } else {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this._ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this._ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this._raycaster.setFromCamera(this._ndc, this.camera);
      const center = this.controls.target.clone();
      const camNormal = this.camera.getWorldDirection(new THREE.Vector3()).negate();
      const airPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(camNormal, center);
      const pt = new THREE.Vector3();
      if (this._raycaster.ray.intersectPlane(airPlane, pt)) worldPt = pt;
    }
    if (!worldPt) return;

    const [Lx, Ly, Lz] = this.voxelResult.domainSize;
    const [ox, oy, oz] = this.voxelResult.origin;
    const dcx = ox + Lx * 0.5, dcy = oy + Ly * 0.5, dcz = oz + Lz * 0.5;
    this.state.rakeX = Math.max(-0.85, Math.min(0.85, (worldPt.x - dcx) / (Lx * 0.46)));
    this.state.rakeY = Math.max(-0.85, Math.min(0.85, (worldPt.y - dcy) / (Ly * 0.46)));
    this.state.rakeZ = Math.max(-0.85, Math.min(0.85, (worldPt.z - dcz) / (Lz * 0.46)));
    this.state.streamRake = 'custom_point';
    this.state.layers.streamtubes = true;
    this.state.rakePickMode = false;
    this._syncLayerVisibility();
    this._refreshDerivedVisualizations(true);
    toast(`Placed 3D streamline cluster at (${worldPt.x.toFixed(2)}, ${worldPt.y.toFixed(2)}, ${worldPt.z.toFixed(2)}) m`, 'ok');
  }

  _handleProbeMove(e) {
    if (!this.probe3D || !this.lastSnapshot || !this.voxelResult || !this.solverInfo) return;
    const targets = [
      this.state.layers.specimen ? this.specimenMesh : null,
      this.sliceViz ? this.sliceViz.getRaycastTarget() : null
    ];
    const hit = this.probe3D.raycastAtClient(e.clientX, e.clientY, targets, this.lastSnapshot, this.voxelResult, this.solverInfo.scaling);
    const hud = $('vp-probe-hud');
    if (!hud) return;
    if (!hit) {
      hud.style.display = 'none';
      return;
    }
    hud.style.display = 'block';
    hud.style.left = `${Math.min(e.offsetX + 14, this.renderer.domElement.clientWidth - 220)}px`;
    hud.style.top = `${Math.max(12, e.offsetY - 12)}px`;
    hud.innerHTML =
      `<div class="cfd-probe-pos">XYZ (${hit.worldPos[0].toFixed(2)}, ${hit.worldPos[1].toFixed(2)}, ${hit.worldPos[2].toFixed(2)}) m</div>` +
      `<div>|u| <strong>${hit.speedMs.toFixed(2)} m/s</strong> (${hit.speedRatio.toFixed(2)} U∞)</div>` +
      `<div>Cp <strong>${hit.cp.toFixed(3)}</strong> | Δp <strong>${hit.deltaPa.toFixed(1)} Pa</strong></div>` +
      `<div>|ω| <strong>${hit.vorticity.toFixed(1)} s⁻¹</strong></div>`;
  }

  _handleProbePin(e) {
    if (!this.probe3D || !this.lastSnapshot) return;
    const targets = [this.specimenMesh, this.sliceViz?.getRaycastTarget()];
    const hit = this.probe3D.raycastAtClient(e.clientX, e.clientY, targets, this.lastSnapshot, this.voxelResult, this.solverInfo.scaling);
    if (hit) {
      const p = this.probe3D.pinProbe(hit);
      if ($('r-pin-count')) $('r-pin-count').textContent = String(this.probe3D.pinnedProbes.length);
      this.log(`Pinned Pitot #${p.id} at (${hit.worldPos.map((v) => v.toFixed(2)).join(', ')}) |u|=${hit.speedMs.toFixed(2)} m/s, Cp=${hit.cp.toFixed(3)}`, 'ok');
      toast(`Pinned virtual Pitot probe #${p.id}`, 'ok');
    }
  }

  _drawAxisGizmo() {
    const ctx = this._gizmoCtx;
    if (!ctx || !this.camera) return;
    const sz = this._gizmoCanvas.width;
    const c = sz * 0.5;
    const r = sz * 0.34;
    ctx.clearRect(0, 0, sz, sz);

    const invQ = this.camera.quaternion.clone().invert();
    const axes = [
      { v: new THREE.Vector3(1, 0, 0), label: 'X', color: '#E0533C' },
      { v: new THREE.Vector3(0, 1, 0), label: 'Y', color: '#22C55E' },
      { v: new THREE.Vector3(0, 0, 1), label: 'Z', color: '#38BDF8' }
    ].map((a) => {
      a.v.applyQuaternion(invQ);
      return a;
    }).sort((a, b) => a.v.z - b.v.z);

    ctx.fillStyle = 'rgba(19, 23, 30, 0.72)';
    ctx.beginPath();
    ctx.arc(c, c, sz * 0.44, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    for (const a of axes) {
      const ex = c + a.v.x * r;
      const ey = c - a.v.y * r;
      ctx.strokeStyle = a.color;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      ctx.fillStyle = a.color;
      ctx.beginPath();
      ctx.arc(ex, ey, 11, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(a.label, ex, ey + 0.5);
    }
  }

  _frameCamera(view = 'iso') {
    const [Lx, Ly, Lz] = this.state.domain;
    const b = this.transformedMesh?.bounds;
    const bc = b ? b.center : [0, this.state.groundMounted ? -Ly * 0.28 : 0, 0];
    const bDims = b ? b.dims : [Lx * 0.35, Ly * 0.35, Lz * 0.35];
    const bRad = Math.max(0.85, 0.5 * Math.hypot(bDims[0], bDims[1], bDims[2]));

    // Aim slightly downstream of the specimen center so BOTH the sculpted model and its swirling 3D wake shine!
    const flowSign = (this.state.inletDir === '-x' || this.state.inletDir === '-z') ? -1 : 1;
    const flowZ = this.state.inletDir === '+z' || this.state.inletDir === '-z';
    const target = new THREE.Vector3(
      bc[0] + (flowZ ? 0 : flowSign * bRad * 0.28),
      bc[1] + bDims[1] * 0.12,
      bc[2] + (flowZ ? flowSign * bRad * 0.28 : 0)
    );

    if (view === 'xy') this.camera.position.set(target.x, target.y + bRad * 0.12, target.z + bRad * 2.85);
    else if (view === 'xz') this.camera.position.set(target.x, target.y + bRad * 3.1, target.z + 0.01);
    else if (view === 'yz') this.camera.position.set(target.x - flowSign * bRad * 2.8, target.y + bRad * 0.35, target.z);
    else if (view === 'wake') {
      // Rear 3/4 wake inspection view looking straight at diffuser, rear wing, and twin vortex cores!
      this.camera.position.set(
        target.x + flowSign * bRad * 2.25,
        target.y + bRad * 0.96,
        target.z + bRad * 1.95
      );
    } else {
      // Dramatic low 3/4 automotive/aerospace wind-tunnel showcase angle!
      this.camera.position.set(
        target.x - flowSign * bRad * 1.92,
        target.y + bRad * 0.92,
        target.z + bRad * 2.15
      );
    }
    this.controls.target.copy(target);
    this.controls.update();
  }

  _startRenderLoop() {
    const loop = () => {
      if (this._disposed) return;
      requestAnimationFrame(loop);

      const nowMs = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - this._lastFrameMs) / 1000));
      this._lastFrameMs = nowMs;
      this._elapsedSec += dt;
      const elapsed = this._elapsedSec;

      if (this.state.running && !this.state.stepping && !this.state.sweepActive) {
        this._stepLoopTick();
      }

      if (this.stage) this.stage.update(dt, this.state.uPhysical, this.state.running);
      if (this.sliceViz) this.sliceViz.tick(elapsed);
      if (this.streamViz) this.streamViz.tick(elapsed);
      if (this.particleViz) this.particleViz.tick(dt);
      if (this.surfaceFieldMat) this.surfaceFieldMat.uniforms.uTime.value = elapsed;

      this.controls.update();
      if (this.pipeline) this.pipeline.render();
      else this.renderer.render(this.scene, this.camera);

      this._drawAxisGizmo();

      this._fpsFrames++;
      const now = performance.now();
      if (now - this._fpsLast >= 500) {
        const fps = Math.round((this._fpsFrames * 1000) / (now - this._fpsLast));
        if ($('sb-fps')) $('sb-fps').textContent = `${fps}`;
        this._fpsFrames = 0;
        this._fpsLast = now;
      }
    };
    requestAnimationFrame(loop);
  }

  async runPolarSweep() {
    if (this.state.sweepActive) return;
    this.state.sweepActive = true;
    this.state.running = false;
    this.polarResults = [];
    this.state.activeChartTab = 'polar';
    this._syncChartTabs();

    const startDeg = parseFloat($('s-sweep-start')?.value ?? '0');
    const endDeg = parseFloat($('s-sweep-end')?.value ?? '12');
    const count = Math.max(2, Math.min(9, parseInt($('s-sweep-steps')?.value ?? '5', 10)));
    const iterPerPt = this.hardware?.webgpuSupported ? 240 : 120;
    const savedAoa = this.state.aoaDeg;

    this.setStatus('Running Polar Sweep', 'busy');
    this.log(`Starting AoA polar sweep: ${startDeg}° to ${endDeg}° (${count} points, ${iterPerPt} iter/pt)...`, 'info');

    try {
      for (let i = 0; i < count; i++) {
        const aoa = startDeg + (i / (count - 1)) * (endDeg - startDeg);
        this.state.aoaDeg = aoa;
        this._rebuildTransformedGeometry();
        await this.prepareSolverOnly();

        const batch = this.hardware?.webgpuSupported ? 24 : 8;
        for (let step = 0; step < iterPerPt; step += batch) {
          await this.router.step(batch);
        }
        const snap = await this.router.readSnapshot(true);
        if (snap) {
          this.lastSnapshot = snap;
          this._refreshDerivedVisualizations();
          const t = this.telemetry.ingest(snap, this.voxelResult, this.solverInfo.scaling, {
            inletDir: this.state.inletDir,
            isStreamlined: !!this.transformedMesh?.meta?.isStreamlined
          });
          this.polarResults.push({
            param: aoa,
            cd: t.cd,
            cl: t.cl,
            cm: t.cmPitch,
            ld: t.ldRatio
          });
          this._updateTelemetryDOM(t);
        }
      }
      this.log(`Polar sweep complete (${this.polarResults.length} points). Ready to export to 3D Sandbox!`, 'ok');
      toast('AoA Polar sweep complete — click "Send Polar to Sandbox" to fly it!', 'ok');
    } catch (err) {
      this.log(`Sweep failed: ${err.message || err}`, 'err');
    } finally {
      this.state.aoaDeg = savedAoa;
      this.state.sweepActive = false;
      this.setStatus('Sweep Complete', 'ready');
    }
  }

  captureBaselineA() {
    if (!this.telemetry.latest || !this.lastSnapshot) {
      toast('Run the solver before capturing Baseline A.', 'warn');
      return;
    }
    this.baselineRunA = {
      label: `${this.transformedMesh.meta?.label || 'Run A'} (${this.state.aoaDeg}° AoA)`,
      telemetry: { ...this.telemetry.latest },
      derived: this.lastSnapshot.derived ? new Float32Array(this.lastSnapshot.derived) : null
    };
    const el = $('ab-diff-box');
    if (el) el.innerHTML = `Baseline A locked: <strong>${this.baselineRunA.label}</strong> (Cd ${this.baselineRunA.telemetry.cd.toFixed(4)}). Modify geometry/flow & run B to compare!`;
    toast('Baseline A captured for A/B ΔCp comparison', 'ok');
  }

  compareAgainstBaselineA() {
    if (!this.baselineRunA || !this.telemetry.latest || !this.lastSnapshot) {
      toast('Capture Baseline A first, then run Variant B.', 'warn');
      return;
    }
    const runB = {
      label: `${this.transformedMesh.meta?.label || 'Run B'} (${this.state.aoaDeg}° AoA)`,
      telemetry: { ...this.telemetry.latest },
      derived: this.lastSnapshot.derived
    };
    this.abDiff = computeABDiff(this.baselineRunA, runB);
    if (!this.abDiff) return;

    const signCd = this.abDiff.deltaCd <= 0 ? '' : '+';
    const signCl = this.abDiff.deltaCl >= 0 ? '+' : '';
    const el = $('ab-diff-box');
    if (el) {
      el.innerHTML =
        `<div><strong>ΔCd:</strong> ${signCd}${this.abDiff.deltaCd.toFixed(4)} (${signCd}${this.abDiff.deltaCdPct.toFixed(1)}%) | <strong>ΔCl:</strong> ${signCl}${this.abDiff.deltaCl.toFixed(4)}</div>` +
        `<div><strong>ΔDrag:</strong> ${this.abDiff.deltaDragN.toFixed(2)} N | <strong>ΔLift:</strong> ${this.abDiff.deltaLiftN.toFixed(2)} N</div>`;
    }

    if (this.abDiff.deltaCpField && this.voxelResult) {
      const [nx, ny, nz] = this.voxelResult.res;
      if (this.deltaCpTex3D) this.deltaCpTex3D.dispose();
      this.deltaCpTex3D = new THREE.Data3DTexture(this.abDiff.deltaCpField, nx, ny, nz);
      this.deltaCpTex3D.format = THREE.RedFormat;
      this.deltaCpTex3D.type = THREE.FloatType;
      this.deltaCpTex3D.minFilter = THREE.LinearFilter;
      this.deltaCpTex3D.magFilter = THREE.LinearFilter;
      this.deltaCpTex3D.needsUpdate = true;
      this.surfaceFieldMat.uniforms.uDeltaCpTex.value = this.deltaCpTex3D;
      this.state.layers.deltaCpMode = true;
      this._syncLayerVisibility();
      toast('3D ΔCp Surface Diff overlay activated!', 'ok');
    }
  }

  exportToSandboxBridge() {
    const latest = this.telemetry.latest;
    const sc = this.solverInfo?.scaling;
    if (!latest && this.polarResults.length === 0) {
      toast('Run a CFD simulation or polar sweep first.', 'warn');
      return;
    }
    const rec = publishAeroPolarToSandbox({
      label: this.transformedMesh?.meta?.label || 'CFD Model',
      meshType: this.state.meshType,
      refArea: this.voxelResult?.refArea || 0.5,
      charLength: this.voxelResult?.charLengthPhys || 1.0,
      reynolds: sc?.reActual || 1e5,
      cd0: latest ? latest.cd : this.polarResults[0].cd,
      cl0: latest ? latest.cl : this.polarResults[0].cl,
      polar: this.polarResults
    });
    if (rec) {
      toast(`Published "${rec.label}" aero polar to 3D Sandbox! Switch to Sandbox to fly it.`, 'ok');
      this.log(`Exported CFD aerodynamic polar (${rec.polar.length || 1} operating points) to 3D Sandbox.`, 'ok');
    }
  }

  _syncChartTabs() {
    document.querySelectorAll('[data-chart-tab]').forEach((b) => {
      const active = b.dataset.chartTab === this.state.activeChartTab;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    this._redrawActiveChart();
  }

  _syncUIFromState() {
    const setVal = (id, v) => { const el = $(id); if (el) el.value = String(v); };
    const setTxt = (id, v) => { const el = $(id); if (el) el.textContent = v; };

    setVal('s-preset', this.state.presetKey);
    setVal('s-naca-code', this.state.nacaCode);
    setVal('s-ahmed-slant', this.state.ahmedSlantDeg);
    setTxt('v-ahmed-slant', `${this.state.ahmedSlantDeg}°`);
    setVal('s-heading', this.state.headingDeg);
    setTxt('v-heading', `${this.state.headingDeg}°`);
    document.querySelectorAll('[data-heading-snap]').forEach((b) => {
      b.classList.toggle('is-active', parseFloat(b.dataset.headingSnap) === this.state.headingDeg);
    });
    setVal('s-aoa', this.state.aoaDeg);
    setTxt('v-aoa', `${this.state.aoaDeg}°`);
    setVal('s-yaw', this.state.yawDeg);
    setTxt('v-yaw', `${this.state.yawDeg}°`);
    setVal('s-ride-height', this.state.rideHeightM);
    setTxt('v-ride-height', `${(this.state.rideHeightM * 1000).toFixed(0)} mm`);
    setVal('s-phys-speed', this.state.uPhysical);
    setVal('n-phys-speed', this.state.uPhysical);
    setTxt('v-phys-speed', `${this.state.uPhysical < 10 ? this.state.uPhysical.toFixed(2) : this.state.uPhysical.toFixed(1)} m/s`);
    setVal('s-temp-c', this.state.tempC);
    setTxt('v-temp-c', `${this.state.tempC}°C`);
    setVal('s-roughness', this.state.roughnessMm);
    setTxt('v-roughness', this.state.roughnessMm <= 0.001 ? '0.00 mm (Smooth)' : `${this.state.roughnessMm.toFixed(2)} mm`);
    setVal('s-turb-intensity', this.state.turbIntensityPct);
    setTxt('v-turb-intensity', `${this.state.turbIntensityPct.toFixed(1)}%`);
    setVal('s-fluid', this.state.fluidKey);
    setVal('s-inlet-dir', this.state.inletDir);
    setVal('s-grid', this.state.gridTier);
    setVal('s-solver-mode', this.state.turbulenceModel);
    setVal('s-steps', this.state.stepsPerFrame);
    setTxt('v-steps', String(this.state.stepsPerFrame));
    setVal('s-target-iter', this.state.targetIter);
    setTxt('v-target-iter', String(this.state.targetIter));
    setVal('s-material', this.state.materialPreset);
    setVal('s-quality', this.state.renderQuality);

    const chk = (id, val) => { const el = $(id); if (el) el.checked = !!val; };
    chk('c-ground-mounted', this.state.groundMounted);
    chk('c-moving-ground', this.state.movingGround);
    chk('c-abl-profile', this.state.ablProfile);
    chk('c-amr-enable', this.state.amrEnabled);
    chk('c-continuous-mode', this.state.continuousMode);
    chk('c-deep-solve', this.state.deepSolveMode);
    if ($('s-target-iter')) $('s-target-iter').disabled = !!(this.state.continuousMode || this.state.deepSolveMode);

    document.querySelectorAll('.cfd-mesh-item').forEach((b) => {
      const act = b.dataset.mesh === this.state.meshType;
      b.classList.toggle('is-active', act);
      b.setAttribute('aria-pressed', act ? 'true' : 'false');
    });

    const nacaGrp = $('grp-naca-params');
    if (nacaGrp) nacaGrp.style.display = this.state.meshType === 'airfoil' ? 'block' : 'none';
    const ahmedGrp = $('grp-ahmed-params');
    if (ahmedGrp) ahmedGrp.style.display = this.state.meshType === 'ahmed' ? 'block' : 'none';

    this._syncLayerVisibility();
  }

  _syncPauseBtn() {
    const btn = $('btn-pause');
    if (!btn) return;
    btn.textContent = this.state.running ? 'Pause' : 'Resume';
  }

  _clearStaleFlowViz() {
    this.lastSnapshot = null;
    if (this.sliceViz) this.sliceViz.setTextures(null, null, null);
    if (this.volumeViz) this.volumeViz.setTextures(null, null, null);
    if (this.surfaceFieldMat) this.surfaceFieldMat.uniforms.uHasField.value = 0.0;
    if (this.specimenMesh) this.specimenMesh.material = this.pbrMat;
    if (this.vortexViz && this.vortexViz.mesh) this.vortexViz.mesh.visible = false;
    if (this.streamViz && this.streamViz.tubeMesh) this.streamViz.tubeMesh.visible = false;
    if (this.particleViz) this.particleViz.clearField();
    if (this.probe3D) {
      this.probe3D.clearPins();
      this.probe3D.reticle.visible = false;
      if ($('r-pin-count')) $('r-pin-count').textContent = '0';
    }
    const probeHud = $('vp-probe-hud');
    if (probeHud) probeHud.style.display = 'none';
    this._updateLegend();
  }

  /**
   * Immediately halts any in-flight solver from an outdated CAD/condition state so stale
   * flow fields can NEVER render on top of a newly selected or rotated model, and schedules
   * an automatic debounced BVH remesh + WebGPU solve when Live Mode is active.
   */
  _invalidateActiveSolver(statusMsg = 'Remeshing…', autoResolveDelayMs = 260) {
    if (this._liveResolveTimer) {
      clearTimeout(this._liveResolveTimer);
      this._liveResolveTimer = null;
    }
    const shouldAutoResolve = (this.state.running || this.state.continuousMode) && !this.state.sweepActive;
    this._solverEpoch++;
    this.state.running = false;
    this.state.stepping = false;
    this.state.iteration = 0;
    this._pausedByVisibility = false;
    this.solverInfo = null;
    this._clearStaleFlowViz();
    this._syncPauseBtn();

    if (autoResolveDelayMs >= 0 && shouldAutoResolve) {
      this.setStatus(statusMsg, 'busy');
      this._liveResolveTimer = setTimeout(() => {
        this._liveResolveTimer = null;
        this.prepareAndRun();
      }, autoResolveDelayMs);
    } else {
      this.setStatus(statusMsg, 'ready');
    }
  }

  togglePause() {
    if (!this.solverInfo) {
      this.prepareAndRun();
      return;
    }
    this._pausedByVisibility = false;
    if (this.state.running) {
      this.state.running = false;
      this.setStatus('Paused', 'ready');
    } else {
      // In fixed-iteration mode, if solver already reached targetIter, extend by +500 so Resume continues seamlessly!
      if (!this.state.continuousMode && !this.state.deepSolveMode && this.state.iteration >= this.state.targetIter) {
        this.state.targetIter += 500;
        if ($('s-target-iter')) $('s-target-iter').value = String(this.state.targetIter);
        if ($('v-target-iter')) $('v-target-iter').textContent = String(this.state.targetIter);
      }
      this.state.running = true;
      this.setStatus(this.state.continuousMode ? 'Live Solving' : 'Solving', 'running');
    }
    this._syncPauseBtn();
  }

  _bindUI() {
    // Responsive drawers
    const leftDrawer = $('cfd-sidebar');
    const rightDrawer = $('cfd-results');
    const scrim = $('ws-scrim');
    const toggleControlsBtn = $('ws-toggle-controls');
    const toggleResultsBtn = $('ws-toggle-results');
    const closeDrawers = () => {
      leftDrawer?.classList.remove('is-open');
      rightDrawer?.classList.remove('is-open');
      scrim?.classList.remove('is-visible');
      toggleControlsBtn?.setAttribute('aria-expanded', 'false');
      toggleResultsBtn?.setAttribute('aria-expanded', 'false');
    };
    toggleControlsBtn?.addEventListener('click', () => {
      const open = !leftDrawer.classList.contains('is-open');
      closeDrawers();
      if (open) {
        leftDrawer.classList.add('is-open');
        scrim?.classList.add('is-visible');
        toggleControlsBtn.setAttribute('aria-expanded', 'true');
      }
    });
    toggleResultsBtn?.addEventListener('click', () => {
      const open = !rightDrawer.classList.contains('is-open');
      closeDrawers();
      if (open) {
        rightDrawer.classList.add('is-open');
        scrim?.classList.add('is-visible');
        toggleResultsBtn.setAttribute('aria-expanded', 'true');
      }
    });
    $('ws-close-controls')?.addEventListener('click', closeDrawers);
    $('ws-close-results')?.addEventListener('click', closeDrawers);
    scrim?.addEventListener('click', closeDrawers);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && (leftDrawer?.classList.contains('is-open') || rightDrawer?.classList.contains('is-open'))) {
        closeDrawers();
      }
    });

    // Topbar actions
    $('btn-quick-run')?.addEventListener('click', () => this.prepareAndRun());
    $('btn-setup-run')?.addEventListener('click', () => this.prepareAndRun());
    $('btn-run')?.addEventListener('click', () => {
      if (!this.solverInfo) this.prepareAndRun();
      else {
        this.state.running = true;
        this.setStatus('Solving', 'running');
        this._syncPauseBtn();
      }
    });
    $('btn-pause')?.addEventListener('click', () => this.togglePause());
    $('btn-reset')?.addEventListener('click', () => {
      this._clearStaleFlowViz();
      this.prepareSolverOnly().then(() => {
        this.setStatus('Reset Ready', 'ready');
        this._syncPauseBtn();
      });
    });
    $('btn-screenshot')?.addEventListener('click', () => {
      if (this.pipeline) this.pipeline.render();
      const url = this.renderer.domElement.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `windsim_cfd_${this.state.meshType}_iter${this.state.iteration}.png`;
      a.click();
    });

    // Presets & Built-in parametric / bundled GLB geometry buttons
    $('s-preset')?.addEventListener('change', async (e) => {
      await this.applyPreset(e.target.value, false);
      // Automatically remesh & solve the newly chosen preset
      this._invalidateActiveSolver('Meshing Preset…', 120);
    });
    const MESH_TO_PRESET = {
      bmw_gt3: 'bmw_m4_gt3',
      f35: 'f35_lightning',
      harbinger: 'harbinger_cruiser',
      monster_can: 'monster_can',
      drivaer: 'drivaer_fastback',
      f1: 'f1_car',
      jet: 'jet_wing',
      rocket: 'rocket_sls',
      ahmed: 'ahmed_25',
      airfoil: 'naca_0012',
      sphere: 'sphere_achenbach',
      cylinder: 'cylinder_williamson',
      cube: 'cube_bluff'
    };
    document.querySelectorAll('.cfd-mesh-item').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const meshKey = btn.dataset.mesh;
        const mappedPreset = MESH_TO_PRESET[meshKey];
        if (mappedPreset && PRESET_CASES[mappedPreset]) {
          await this.applyPreset(mappedPreset, false);
          this._invalidateActiveSolver('Meshing CAD…', 160);
        } else {
          this.state.meshType = meshKey;
          this.state.groundMounted = meshKey === 'ahmed' || meshKey === 'drivaer' || meshKey === 'f1' || meshKey === 'bmw_gt3';
          this.state.movingGround = this.state.groundMounted;
          this._syncUIFromState();
          this._rebuildTransformedGeometry();
          this._frameCamera('iso');
          this._invalidateActiveSolver('Meshing CAD…', 160);
        }
      });
    });

    // Model Heading (Face Wind) -180..+180 & quick 90-degree snap buttons
    const setHeading = (degVal) => {
      this.state.headingDeg = Math.max(-180, Math.min(180, parseFloat(degVal) || 0));
      if ($('s-heading')) $('s-heading').value = String(this.state.headingDeg);
      if ($('v-heading')) $('v-heading').textContent = `${this.state.headingDeg}°`;
      document.querySelectorAll('[data-heading-snap]').forEach((b) => {
        b.classList.toggle('is-active', parseFloat(b.dataset.headingSnap) === this.state.headingDeg);
      });
      this._rebuildTransformedGeometry();
      this._invalidateActiveSolver('Remeshing heading…', 220);
    };
    $('s-heading')?.addEventListener('input', (e) => setHeading(e.target.value));
    document.querySelectorAll('[data-heading-snap]').forEach((b) => {
      b.addEventListener('click', () => setHeading(b.dataset.headingSnap));
    });

    // Parametric controls (immediately cancel old solver and auto-remesh after drag settles!)
    $('s-naca-code')?.addEventListener('change', (e) => {
      this.state.nacaCode = e.target.value.trim() || '0012';
      this._rebuildTransformedGeometry();
      this._invalidateActiveSolver('Remeshing NACA…', 180);
    });
    $('s-ahmed-slant')?.addEventListener('input', (e) => {
      this.state.ahmedSlantDeg = parseFloat(e.target.value);
      if ($('v-ahmed-slant')) $('v-ahmed-slant').textContent = `${this.state.ahmedSlantDeg}°`;
      this._rebuildTransformedGeometry();
      this._invalidateActiveSolver('Remeshing slant…', 280);
    });
    $('s-aoa')?.addEventListener('input', (e) => {
      this.state.aoaDeg = parseFloat(e.target.value);
      if ($('v-aoa')) $('v-aoa').textContent = `${this.state.aoaDeg}°`;
      this._rebuildTransformedGeometry();
      this._invalidateActiveSolver('Remeshing AoA…', 280);
    });
    $('s-yaw')?.addEventListener('input', (e) => {
      this.state.yawDeg = parseFloat(e.target.value);
      if ($('v-yaw')) $('v-yaw').textContent = `${this.state.yawDeg}°`;
      this._rebuildTransformedGeometry();
      this._invalidateActiveSolver('Remeshing yaw…', 280);
    });
    $('c-ground-mounted')?.addEventListener('change', (e) => {
      this.state.groundMounted = e.target.checked;
      this._rebuildTransformedGeometry();
      this._invalidateActiveSolver('Updating floor mount…', 180);
    });
    $('s-ride-height')?.addEventListener('input', (e) => {
      this.state.rideHeightM = parseFloat(e.target.value);
      if ($('v-ride-height')) $('v-ride-height').textContent = `${(this.state.rideHeightM * 1000).toFixed(0)} mm`;
      this._rebuildTransformedGeometry();
      this._invalidateActiveSolver('Remeshing clearance…', 280);
    });

    // CAD File Import (STEP / IGES / BREP / STL / GLB / OBJ / PLY)
    const handleCadFile = async (file) => {
      if (!file) return;
      this._invalidateActiveSolver('Importing CAD…', -1);
      this.setStatus('Importing CAD', 'busy');
      try {
        const loaded = await loadCADFile(file);
        this.state.customRawMesh = loaded;
        this.state.meshType = 'custom';
        this.state.cadUnit = loaded.guessedUnit;
        this.state.fitToTunnel = true;
        // Auto-orient Z-long Blender/Sketchfab GLB models by -90 deg so the long axis aligns into the wind!
        const [rx, ry, rz] = loaded.rawDims || [1, 1, 1];
        this.state.headingDeg = (rz > rx * 1.25 && rz > ry * 1.15) ? -90 : 0;
        this.state.yawDeg = 0;
        if ($('s-cad-unit')) $('s-cad-unit').value = loaded.guessedUnit;
        this._syncUIFromState();
        this._rebuildTransformedGeometry();
        this._frameCamera('iso');
        const orientNote = this.state.headingDeg !== 0 ? ' (auto-aligned -90° along wind; use Heading buttons to flip)' : '';
        this.log(`Imported ${file.name} (${loaded.triangleCount.toLocaleString()} tris, auto unit: ${loaded.guessedUnit})${orientNote}`, 'ok');
        toast(`Loaded ${file.name} (${loaded.triangleCount.toLocaleString()} tris)${orientNote}`, 'ok');
        this._invalidateActiveSolver('Meshing Imported CAD…', 150);
      } catch (err) {
        this.setStatus('Import Failed', 'error');
        this.log(`CAD import error: ${err.message || err}`, 'err');
        toast(err.message || 'CAD import failed', 'err');
      }
    };
    $('file-upload')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      await handleCadFile(file);
      e.target.value = '';
    });
    const uploadZone = $('upload-zone');
    if (uploadZone) {
      uploadZone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          $('file-upload')?.click();
        }
      });
      uploadZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        uploadZone.classList.add('is-dragover');
      });
      uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('is-dragover'));
      uploadZone.addEventListener('drop', async (e) => {
        e.preventDefault();
        uploadZone.classList.remove('is-dragover');
        const file = e.dataTransfer?.files?.[0];
        await handleCadFile(file);
      });
    }
    $('s-cad-unit')?.addEventListener('change', (e) => {
      this.state.cadUnit = e.target.value;
      this.state.fitToTunnel = false;
      this._rebuildTransformedGeometry();
      this._invalidateActiveSolver('Remeshing CAD units…', 200);
    });

    // Flow, Solver & Studio Controls (auto-update live solver cleanly so telemetry ALWAYS matches UI!)
    const applyPhysSpeed = (rawVal) => {
      const v = Math.max(0.05, Math.min(250, parseFloat(rawVal) || 1.0));
      this.state.uPhysical = v;
      if ($('s-phys-speed')) $('s-phys-speed').value = String(Math.max(0.1, v));
      if ($('n-phys-speed')) $('n-phys-speed').value = String(v);
      if ($('v-phys-speed')) $('v-phys-speed').textContent = `${v < 10 ? v.toFixed(2) : v.toFixed(1)} m/s`;
      if (this.streamViz) this.streamViz.setConfig({ flowSpeedPhys: v });
      this._invalidateActiveSolver('Updating airspeed…', 300);
    };
    $('s-phys-speed')?.addEventListener('input', (e) => applyPhysSpeed(e.target.value));
    $('n-phys-speed')?.addEventListener('change', (e) => applyPhysSpeed(e.target.value));
    $('s-temp-c')?.addEventListener('input', (e) => {
      this.state.tempC = parseFloat(e.target.value);
      if ($('v-temp-c')) $('v-temp-c').textContent = `${this.state.tempC}°C`;
      this._invalidateActiveSolver('Updating fluid temperature…', 260);
    });
    $('s-roughness')?.addEventListener('input', (e) => {
      this.state.roughnessMm = parseFloat(e.target.value);
      if ($('v-roughness')) $('v-roughness').textContent = this.state.roughnessMm <= 0.001 ? '0.00 mm (Smooth)' : `${this.state.roughnessMm.toFixed(2)} mm`;
      this._invalidateActiveSolver('Updating wall roughness…', 260);
    });
    $('s-turb-intensity')?.addEventListener('input', (e) => {
      this.state.turbIntensityPct = parseFloat(e.target.value);
      if ($('v-turb-intensity')) $('v-turb-intensity').textContent = `${this.state.turbIntensityPct.toFixed(1)}%`;
      this._invalidateActiveSolver('Updating inlet turbulence…', 260);
    });
    $('s-fluid')?.addEventListener('change', (e) => {
      this.state.fluidKey = e.target.value;
      this._invalidateActiveSolver('Updating fluid…', 180);
    });
    $('s-inlet-dir')?.addEventListener('change', (e) => {
      this.state.inletDir = e.target.value;
      this._rebuildTransformedGeometry();
      this._invalidateActiveSolver('Updating flow axis…', 180);
    });
    $('c-moving-ground')?.addEventListener('change', (e) => {
      this.state.movingGround = e.target.checked;
      this.stage.rebuild(this.state.domain, this.state.inletDir, this.state.movingGround, !this.state.groundMounted);
      this._invalidateActiveSolver('Updating floor BC…', 180);
    });
    $('c-abl-profile')?.addEventListener('change', (e) => {
      this.state.ablProfile = e.target.checked;
      this._invalidateActiveSolver('Updating ABL inflow…', 180);
    });
    $('s-grid')?.addEventListener('change', (e) => {
      this.state.gridTier = parseInt(e.target.value, 10);
      this._invalidateActiveSolver('Remeshing grid…', 180);
    });
    $('s-solver-mode')?.addEventListener('change', (e) => {
      this.state.turbulenceModel = e.target.value;
      this._invalidateActiveSolver('Updating turbulence…', 180);
    });
    $('c-amr-enable')?.addEventListener('change', (e) => {
      this.state.amrEnabled = e.target.checked;
      this._invalidateActiveSolver('Updating 2:1 AMR…', 220);
    });
    $('c-continuous-mode')?.addEventListener('change', (e) => {
      this.state.continuousMode = e.target.checked;
      if ($('s-target-iter')) $('s-target-iter').disabled = !!(this.state.continuousMode || this.state.deepSolveMode);
      if (this.state.continuousMode && this.solverInfo && !this.state.running && this.state.iteration >= this.state.targetIter) {
        this.state.running = true;
        this.setStatus('Live Solving', 'running');
        this._syncPauseBtn();
      } else if (this.state.running) {
        this.setStatus(this.state.deepSolveMode ? 'Deep Solving' : (this.state.continuousMode ? 'Live Solving' : 'Solving'), 'running');
      }
      if (this.telemetry.latest) this._updateTelemetryDOM(this.telemetry.latest);
    });
    $('c-deep-solve')?.addEventListener('change', (e) => {
      this.state.deepSolveMode = e.target.checked;
      if (this.state.deepSolveMode) {
        this.state.continuousMode = true;
        if ($('c-continuous-mode')) $('c-continuous-mode').checked = true;
        toast('Production Deep-Solve active — maximum GPU throughput with fixed memory', 'ok');
      }
      if ($('s-target-iter')) $('s-target-iter').disabled = !!(this.state.continuousMode || this.state.deepSolveMode);
      if (this.state.running) {
        this.setStatus(this.state.deepSolveMode ? 'Deep Solving' : 'Live Solving', 'running');
      }
      if (this.telemetry.latest) this._updateTelemetryDOM(this.telemetry.latest);
    });
    $('s-steps')?.addEventListener('input', (e) => {
      this.state.stepsPerFrame = parseInt(e.target.value, 10);
      if ($('v-steps')) $('v-steps').textContent = String(this.state.stepsPerFrame);
    });
    $('s-target-iter')?.addEventListener('input', (e) => {
      this.state.targetIter = parseInt(e.target.value, 10);
      if ($('v-target-iter')) $('v-target-iter').textContent = String(this.state.targetIter);
    });
    $('s-material')?.addEventListener('change', (e) => {
      this.state.materialPreset = e.target.value;
      if (this.pbrMat) this.pbrMat.dispose();
      this.pbrMat = createSpecimenPBRMaterial(this.state.materialPreset);
      this._syncLayerVisibility();
    });
    $('s-quality')?.addEventListener('change', (e) => {
      this.state.renderQuality = e.target.value;
      if (this.pipeline) this.pipeline.setQuality(this.state.renderQuality);
      this._syncLayerVisibility();
    });

    // Composable Multi-Layer Viewport Toolbar
    document.querySelectorAll('[data-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.layer;
        this.state.layers[k] = !this.state.layers[k];
        if (k === 'surfaceField' && this.state.layers.surfaceField) this.state.layers.deltaCpMode = false;
        // Contextual auto-open: turning Cut Slice or Vol Clouds ON immediately reveals its controls!
        if (k === 'slice' && this.state.layers.slice) {
          this.state.inspectorOpen = true;
          this.state.inspectorTab = 'slice';
        } else if (k === 'slice' && !this.state.layers.slice) {
          this.state.sliceDragMode = false;
        } else if (k === 'volumeCloud' && this.state.layers.volumeCloud) {
          this.state.inspectorOpen = true;
          this.state.inspectorTab = 'clouds';
        }
        this._syncLayerVisibility();
        if (k === 'vortexIso' || k === 'streamtubes' || k === 'sliceVectors' || k === 'flowParticles' || k === 'volumeCloud') {
          this._refreshDerivedVisualizations(true);
        }
      });
    });

    // Contextual On-Viewport Inspector Dock Controls
    $('btn-inspector-toggle')?.addEventListener('click', () => {
      this.state.inspectorOpen = true;
      if (!this.state.layers.slice && this.state.layers.volumeCloud && this.state.inspectorTab === 'slice') {
        this.state.inspectorTab = 'clouds';
      } else if (!this.state.layers.slice && this.state.layers.streamtubes && this.state.inspectorTab === 'slice') {
        this.state.inspectorTab = 'rake';
      }
      this._syncLayerVisibility();
    });
    $('btn-inspector-close')?.addEventListener('click', () => {
      this.state.inspectorOpen = false;
      this.state.sliceDragMode = false;
      this.state.rakePickMode = false;
      this._syncLayerVisibility();
    });
    document.querySelectorAll('[data-insp-tab]').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        const tab = tabBtn.dataset.inspTab;
        this.state.inspectorTab = tab;
        if (tab === 'clouds' && !this.state.layers.volumeCloud) {
          this.state.layers.volumeCloud = true;
        } else if (tab === 'slice' && !this.state.layers.slice) {
          this.state.layers.slice = true;
        } else if (tab === 'rake' && !this.state.layers.streamtubes) {
          this.state.layers.streamtubes = true;
          this._refreshDerivedVisualizations(true);
        } else if (tab === 'vortex' && !this.state.layers.vortexIso) {
          this.state.layers.vortexIso = true;
          this._refreshDerivedVisualizations(true);
        } else if (tab === 'surface' && !this.state.layers.surfaceField) {
          this.state.layers.surfaceField = true;
        }
        this._syncLayerVisibility();
      });
    });

    // Volumetric Cloud Inspector Controls
    $('i-vol-mode')?.addEventListener('change', (e) => {
      this.state.volumeMode = parseInt(e.target.value, 10);
      this.state.layers.volumeCloud = true;
      this._syncLayerVisibility();
    });
    $('i-vol-density')?.addEventListener('input', (e) => {
      this.state.volumeDensity = parseFloat(e.target.value);
      this.state.layers.volumeCloud = true;
      this._syncLayerVisibility();
    });
    $('i-vol-thresh')?.addEventListener('input', (e) => {
      this.state.volumeThreshold = parseFloat(e.target.value);
      this.state.layers.volumeCloud = true;
      this._syncLayerVisibility();
    });
    $('i-vol-scatter')?.addEventListener('input', (e) => {
      this.state.volumeScatter = parseFloat(e.target.value);
      this.state.layers.volumeCloud = true;
      this._syncLayerVisibility();
    });

    // Visualization settings (synchronized across BOTH sidebar and floating Inspector Dock!)
    const setSliceField = (val) => {
      this.state.sliceFieldMode = parseInt(val, 10);
      this._syncLayerVisibility();
    };
    $('s-field')?.addEventListener('change', (e) => setSliceField(e.target.value));
    $('i-slice-field')?.addEventListener('change', (e) => setSliceField(e.target.value));

    const setSurfaceField = (val) => {
      this.state.surfaceFieldMode = parseInt(val, 10);
      this.state.layers.surfaceField = true;
      this.state.layers.deltaCpMode = false;
      this._syncLayerVisibility();
    };
    $('s-surface-field')?.addEventListener('change', (e) => setSurfaceField(e.target.value));
    $('i-surface-field')?.addEventListener('change', (e) => setSurfaceField(e.target.value));

    $('s-colormap')?.addEventListener('change', (e) => {
      this.state.sliceColormap = e.target.value;
      this.sliceViz.setColormap(this.state.sliceColormap);
      if (this.volumeViz) this.volumeViz.setColormap(this.state.sliceColormap);
      this._syncLayerVisibility();
      this._refreshDerivedVisualizations(true);
    });
    $('s-surface-cmap')?.addEventListener('change', (e) => {
      this.state.surfaceColormap = e.target.value;
      this.surfaceFieldMat.setColormap(this.state.surfaceColormap);
      this._updateLegend();
    });
    document.querySelectorAll('[data-axis]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.sliceAxis = btn.dataset.axis;
        this.state.layers.slice = true;
        this._syncLayerVisibility();
      });
    });

    const setSlicePos = (val) => {
      this.state.slicePosNorm = parseFloat(val);
      this.state.layers.slice = true;
      this._syncLayerVisibility();
    };
    $('s-slice-pos')?.addEventListener('input', (e) => setSlicePos(e.target.value));
    $('i-slice-pos')?.addEventListener('input', (e) => setSlicePos(e.target.value));

    const setSliceTilt = (val) => {
      this.state.sliceObliqueDeg = parseFloat(val);
      this.state.layers.slice = true;
      this._syncLayerVisibility();
    };
    $('s-slice-oblique')?.addEventListener('input', (e) => setSliceTilt(e.target.value));
    $('i-slice-tilt')?.addEventListener('input', (e) => setSliceTilt(e.target.value));

    const setSliceOpacity = (val) => {
      this.state.sliceOpacity = parseFloat(val);
      this._syncLayerVisibility();
    };
    $('s-slice-opacity')?.addEventListener('input', (e) => setSliceOpacity(e.target.value));
    $('i-slice-opacity')?.addEventListener('input', (e) => setSliceOpacity(e.target.value));

    $('btn-slice-drag')?.addEventListener('click', () => {
      this.state.sliceDragMode = !this.state.sliceDragMode;
      if (this.state.sliceDragMode) {
        this.state.layers.slice = true;
        this.state.rakePickMode = false;
        toast('Drag 3D active — grab the cut plane in the viewport to slide it', 'info');
      }
      this._syncLayerVisibility();
    });
    $('btn-slice-center')?.addEventListener('click', () => {
      this.state.slicePosNorm = 0.0;
      this.state.sliceObliqueDeg = 0;
      this._syncLayerVisibility();
    });

    const setVortexMode = (val) => {
      this.state.vortexMode = val;
      this._syncLayerVisibility();
      this._refreshDerivedVisualizations(true);
    };
    $('s-vortex-mode')?.addEventListener('change', (e) => setVortexMode(e.target.value));
    $('i-vortex-mode')?.addEventListener('change', (e) => setVortexMode(e.target.value));

    const setVortexThresh = (val) => {
      this.state.vortexThreshold = parseFloat(val);
      this._syncLayerVisibility();
      this._refreshDerivedVisualizations(true);
    };
    $('s-vortex-thresh')?.addEventListener('input', (e) => setVortexThresh(e.target.value));
    $('i-vortex-thresh')?.addEventListener('input', (e) => setVortexThresh(e.target.value));

    const setStreamStyle = (val) => {
      this.state.streamStyle = val;
      this.state.layers.streamtubes = true;
      this._syncLayerVisibility();
      this._refreshDerivedVisualizations(true);
    };
    $('s-stream-style')?.addEventListener('change', (e) => setStreamStyle(e.target.value));
    $('i-stream-style')?.addEventListener('change', (e) => setStreamStyle(e.target.value));

    $('btn-strip-motion')?.addEventListener('click', () => {
      this.state.layers.smokeAnimate = !this.state.layers.smokeAnimate;
      this._syncLayerVisibility();
    });

    const setStreamRake = (val) => {
      this.state.streamRake = val;
      this.state.layers.streamtubes = true;
      this._syncLayerVisibility();
      this._refreshDerivedVisualizations(true);
    };
    $('s-stream-rake')?.addEventListener('change', (e) => setStreamRake(e.target.value));
    $('i-rake-mode')?.addEventListener('change', (e) => setStreamRake(e.target.value));

    const updateRakeNow = () => {
      this.state.layers.streamtubes = true;
      this._syncLayerVisibility();
      this._refreshDerivedVisualizations(true);
    };
    $('i-rake-x')?.addEventListener('input', (e) => { this.state.rakeX = parseFloat(e.target.value); updateRakeNow(); });
    $('i-rake-y')?.addEventListener('input', (e) => { this.state.rakeY = parseFloat(e.target.value); updateRakeNow(); });
    $('i-rake-z')?.addEventListener('input', (e) => { this.state.rakeZ = parseFloat(e.target.value); updateRakeNow(); });
    $('i-rake-spread')?.addEventListener('input', (e) => { this.state.rakeSpread = parseFloat(e.target.value); updateRakeNow(); });
    const setStreamCount = (val) => {
      this.state.streamSeeds = parseInt(val, 10);
      updateRakeNow();
    };
    $('s-stream-count')?.addEventListener('input', (e) => setStreamCount(e.target.value));
    $('i-rake-count')?.addEventListener('input', (e) => setStreamCount(e.target.value));

    $('btn-rake-pick')?.addEventListener('click', () => {
      this.state.rakePickMode = !this.state.rakePickMode;
      if (this.state.rakePickMode) {
        this.state.sliceDragMode = false;
        toast('Click anywhere in the 3D tunnel or cut slice to drop the streamline cluster', 'info');
      }
      this._syncInspectorUI();
    });
    $('btn-rake-reset')?.addEventListener('click', () => {
      this.state.rakeX = 0.0;
      this.state.rakeY = 0.0;
      this.state.rakeZ = 0.0;
      this.state.rakeSpread = 1.0;
      this.state.streamSeeds = 160;
      this.state.streamRake = 'body_rake';
      this.state.rakePickMode = false;
      updateRakeNow();
    });
    $('btn-insp-isolines')?.addEventListener('click', () => {
      this.state.layers.sliceIsolines = !this.state.layers.sliceIsolines;
      this._syncLayerVisibility();
    });
    $('btn-clear-pins')?.addEventListener('click', () => {
      if (this.probe3D) this.probe3D.clearPins();
      if ($('r-pin-count')) $('r-pin-count').textContent = '0';
      toast('Cleared pinned virtual Pitot probes', 'info');
    });

    // Camera Presets
    document.querySelectorAll('[data-cfd-view]').forEach((btn) => {
      btn.addEventListener('click', () => this._frameCamera(btn.dataset.cfdView));
    });
    window.addEventListener('keydown', (e) => {
      if (e.target && ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'A', 'SUMMARY'].includes(e.target.tagName)) return;
      if (e.key === 'f' || e.key === 'F') this._frameCamera('iso');
      else if (e.key === ' ') {
        e.preventDefault();
        this.togglePause();
      }
    });

    // Chart Tabs
    document.querySelectorAll('[data-chart-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.activeChartTab = btn.dataset.chartTab;
        this._syncChartTabs();
      });
    });

    // Sweeps, A/B Diff & Sandbox Bridge
    $('btn-run-sweep')?.addEventListener('click', () => this.runPolarSweep());
    $('btn-capture-a')?.addEventListener('click', () => this.captureBaselineA());
    $('btn-compare-ab')?.addEventListener('click', () => this.compareAgainstBaselineA());
    $('btn-send-sandbox')?.addEventListener('click', () => this.exportToSandboxBridge());

    // Industrial Export Suite (VTK .vti, CSV, Engineering HTML Report)
    $('btn-export-vtk')?.addEventListener('click', () => {
      if (!this.lastSnapshot || !this.voxelResult || !this.solverInfo) {
        toast('Run the solver first before exporting VTK.', 'warn');
        return;
      }
      const xml = buildVTKImageDataXML(this.lastSnapshot, this.voxelResult, this.solverInfo.scaling);
      triggerFileDownload(xml, `windsim_${this.state.meshType}_iter${this.state.iteration}.vti`, 'application/xml');
      toast('Exported ParaView VTK ImageData (.vti)', 'ok');
    });
    $('btn-export-csv')?.addEventListener('click', () => {
      const rows = this.telemetry.history.map((h) => [
        h.iteration, h.cd.toFixed(5), h.cdPressure.toFixed(5), h.cdViscous.toFixed(5),
        h.cl.toFixed(5), h.cs.toFixed(5), h.cmPitch.toFixed(5), h.dragN.toFixed(4), h.liftN.toFixed(4),
        h.residuals.continuity.toExponential(3)
      ]);
      const csv = buildCSVTable(['iter', 'Cd', 'Cd_pressure', 'Cd_viscous', 'Cl', 'Cs', 'Cm', 'Drag_N', 'Lift_N', 'Res_rho'], rows);
      triggerFileDownload(csv, `windsim_${this.state.meshType}_telemetry.csv`, 'text/csv');
      toast('Exported aerodynamic CSV telemetry', 'ok');
    });
    $('btn-export-report')?.addEventListener('click', () => {
      if (this.pipeline) this.pipeline.render();
      const shot = this.renderer.domElement.toDataURL('image/png');
      const html = buildEngineeringReportHTML(
        { label: this.transformedMesh?.meta?.label, backend: this.hardware?.adapterName || this.router.activeTier },
        this.telemetry.latest,
        this.solverInfo?.scaling,
        shot
      );
      triggerFileDownload(html, `windsim_report_${this.state.meshType}.html`, 'text/html');
      toast('Exported Engineering HTML Report', 'ok');
    });
  }
}

const app = new WindSimCFDV3();
window.WindSimCFDV3 = app;
app.boot().catch((err) => console.error('[WindSim CFD v3 Boot Error]', err));
