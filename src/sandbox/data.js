(function (root) {
  'use strict';

  const TAU = Math.PI * 2;
  const RHO0 = 1.225;
  const GRAV = 9.81;
  const MU_AIR = 1.81e-5;
  const SUB = 10;
  const SOLVER_HZ = 60 * SUB;
  const FIXED_DT = 1 / SOLVER_HZ;
  const TRATE = 20;
  const PART_MAX = 1200;
  const TRAIL_MAX = 2200;
  const FLOOR_SIZE = 640;
  const FLOOR_STEP = 60;
  const FLOOR_TILE = 6;
  const BEAUFORT_LABELS = ['Calm', 'Light Air', 'Light Breeze', 'Gentle Breeze', 'Moderate Breeze', 'Fresh Breeze', 'Strong Breeze', 'Near Gale', 'Gale', 'Strong Gale', 'Storm', 'Violent Storm', 'Hurricane'];
  const BEAUFORT_T = [0.3, 1.6, 3.4, 5.5, 8, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7];
  const COMPASS16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const STORAGE_KEY = 'windsim3d-scenarios-v2';
  const EXPERIMENT_STORAGE_KEY = 'windsim3d-experiments-v1';

  function sphereInertia(radius, mass) {
    const value = 0.4 * mass * radius * radius;
    return [value, value, value];
  }

  function hollowSphereInertia(radius, mass) {
    const value = (2 / 3) * mass * radius * radius;
    return [value, value, value];
  }

  function boxInertia(width, height, depth, mass) {
    return [
      (mass / 12) * (height * height + depth * depth),
      (mass / 12) * (width * width + depth * depth),
      (mass / 12) * (width * width + height * height)
    ];
  }

  function discInertia(radius, thickness, mass) {
    return [
      (mass / 12) * (3 * radius * radius + thickness * thickness),
      0.5 * mass * radius * radius,
      (mass / 12) * (3 * radius * radius + thickness * thickness)
    ];
  }

  function ellipsoidInertia(a, b, c, mass) {
    return [
      0.2 * mass * (b * b + c * c),
      0.2 * mass * (a * a + c * c),
      0.2 * mass * (a * a + b * b)
    ];
  }

  const CONTROL_LIMITS = {
    speed: { min: 0, max: 60, step: 0.5 },
    azim: { min: 0, max: 359, step: 1 },
    elev: { min: -45, max: 45, step: 1 },
    turb: { min: 0, max: 100, step: 1 },
    gust: { min: 0, max: 100, step: 1 },
    modeStrength: { min: 0, max: 100, step: 1 },
    h0: { min: 0.2, max: 20, step: 0.2 },
    vx: { min: -60, max: 60, step: 1 },
    vy: { min: -40, max: 40, step: 1 },
    vz: { min: -40, max: 40, step: 1 },
    omx: { min: -60, max: 60, step: 1 },
    omy: { min: -60, max: 60, step: 1 },
    omz: { min: -60, max: 60, step: 1 },
    altitude: { min: 0, max: 12000, step: 100 },
    ceiling: { min: 7, max: 500, step: 1 },
    chamberW: { min: 8, max: 320, step: 2 },
    chamberD: { min: 8, max: 320, step: 2 },
    pCount: { min: 0, max: 900, step: 10 },
    pSize: { min: 0.05, max: 0.40, step: 0.01 },
    trailLen: { min: 100, max: 1600, step: 50 },
    simRate: { min: 0.10, max: 2.50, step: 0.05 },
    camDist: { min: 0.1, max: 140, step: 0.1 },
    camYaw: { min: -180, max: 180, step: 1 },
    camPitch: { min: 2, max: 88, step: 1 },
    fov: { min: 30, max: 95, step: 1 },
    camLag: { min: 0.02, max: 0.25, step: 0.01 },
    objScale: { min: 0.35, max: 3.50, step: 0.01 }
  };

  const WIND_MODES = {
    uniform: { label: 'Uniform', desc: 'Steady chamber flow' },
    shear: { label: 'Vertical Shear', desc: 'Wind varies with height' },
    vortex: { label: 'Vortex', desc: 'Swirl around chamber center' },
    gustfront: { label: 'Gust Front', desc: 'Travelling pressure front' },
    tunnel: { label: 'Wind Tunnel', desc: 'Laminar core with wall losses' },
    wake: { label: 'Obstacle Wake', desc: 'Virtual bluff-body wake' }
  };

  const FLOW_SLICE_PLANES = {
    horizontal: { label: 'Horizontal (XZ)', fixedAxis: 'y', projected: false },
    vertical_x: { label: 'Vertical (XY)', fixedAxis: 'z', projected: true },
    vertical_z: { label: 'Vertical (YZ)', fixedAxis: 'x', projected: true }
  };

  const DEFAULT_WORLD = {
    halfWidth: 120,
    halfDepth: 120,
    ceiling: 220,
    collision: true
  };

  const DEFAULT_ANALYSIS = {
    forceLabels: true,
    ruler: true,
    impacts: true,
    graph: true,
    compare: true,
    markers: true,
    rangeGuides: true,
    flowSlice: false,
    flowSlicePlane: 'horizontal',
    flowSliceHeight: 8,
    flowSliceSpan: 36
  };

  const SOLVER_PROFILES = {
    sandbox: {
      label: 'Sandbox (Rigid Body + Aero)',
      classification: 'reduced-order',
      fieldModel: 'Analytical parametric wind field',
      couplingModel: 'One-way quasi-steady aero + Magnus',
      integrator: 'Semi-implicit Euler 600 Hz',
      capabilities: ['aero_forces', 'magnus', 'spin', 'ground_bounce', 'parametric_wind']
    },
    kinematic: {
      label: 'Kinematic (Gravity + Bounce)',
      classification: 'debug',
      fieldModel: 'None (zero aerodynamic coupling)',
      couplingModel: 'Ballistic gravity + floor contact',
      integrator: 'Semi-implicit Euler 600 Hz',
      capabilities: ['gravity', 'ground_bounce', 'parametric_wind']
    }
  };

  const OBJ_DEFS = {
    soccer: {
      label: 'Soccer Ball',
      mass: 0.430,
      r: 0.110,
      area: Math.PI * 0.110 * 0.110,
      Cd0: 0.25,
      crO: 0.65,
      col: 0xdde8f0,
      shape: 'sphere',
      texture: 'soccer',
      dims: [0.22, 0.22, 0.22],
      inertia: hollowSphereInertia(0.110, 0.430),
      aero: { model: 'sphere', refAxis: 'y', cp: [0, 0, 0], chord: 0.22, spinLift: 0.12, useCurve: 'sphere' },
      ground: { mode: 'roll', muS: 1.0, muK: 1.0, muR: 1.0, bounce: 1.0, settle: 2.0, yawDamp: 1.6 }
    },
    tennis: {
      label: 'Tennis Ball',
      mass: 0.058,
      r: 0.033,
      area: Math.PI * 0.033 * 0.033,
      Cd0: 0.54,
      crO: 0.70,
      col: 0xbef264,
      shape: 'sphere',
      texture: 'tennis',
      dims: [0.066, 0.066, 0.066],
      inertia: hollowSphereInertia(0.033, 0.058),
      aero: { model: 'sphere', refAxis: 'y', cp: [0, 0, 0], chord: 0.066, spinLift: 0.18, useCurve: 'tennis' },
      ground: { mode: 'roll', muS: 1.0, muK: 1.0, muR: 1.0, bounce: 1.0, settle: 2.0, yawDamp: 1.6 }
    },
    basketball: {
      label: 'Basketball',
      mass: 0.624,
      r: 0.120,
      area: Math.PI * 0.120 * 0.120,
      Cd0: 0.47,
      crO: 0.75,
      col: 0xf97316,
      shape: 'sphere',
      texture: 'basketball',
      dims: [0.24, 0.24, 0.24],
      inertia: hollowSphereInertia(0.120, 0.624),
      aero: { model: 'sphere', refAxis: 'y', cp: [0, 0, 0], chord: 0.24, spinLift: 0.10, useCurve: 'sphere' },
      ground: { mode: 'roll', muS: 1.0, muK: 1.0, muR: 1.0, bounce: 1.0, settle: 2.0, yawDamp: 1.5 }
    },
    cricket: {
      label: 'Cricket Ball',
      mass: 0.156,
      r: 0.036,
      area: Math.PI * 0.036 * 0.036,
      Cd0: 0.40,
      crO: 0.55,
      col: 0xdc2626,
      shape: 'sphere',
      texture: 'cricket',
      dims: [0.072, 0.072, 0.072],
      inertia: sphereInertia(0.036, 0.156),
      aero: { model: 'sphere', refAxis: 'y', cp: [0, 0, 0], chord: 0.072, spinLift: 0.22, useCurve: 'sphere' },
      ground: { mode: 'roll', muS: 1.0, muK: 1.0, muR: 1.0, bounce: 0.92, settle: 2.0, yawDamp: 1.6 }
    },
    baseball: {
      label: 'Baseball',
      mass: 0.145,
      r: 0.037,
      area: Math.PI * 0.037 * 0.037,
      Cd0: 0.38,
      crO: 0.58,
      col: 0xfef9c3,
      shape: 'sphere',
      texture: 'baseball',
      dims: [0.074, 0.074, 0.074],
      inertia: sphereInertia(0.037, 0.145),
      aero: { model: 'sphere', refAxis: 'y', cp: [0, 0, 0], chord: 0.074, spinLift: 0.24, useCurve: 'sphere' },
      ground: { mode: 'roll', muS: 1.0, muK: 1.0, muR: 1.0, bounce: 0.95, settle: 2.0, yawDamp: 1.6 }
    },
    pingpong: {
      label: 'Ping Pong Ball',
      mass: 0.0027,
      r: 0.020,
      area: Math.PI * 0.020 * 0.020,
      Cd0: 0.40,
      crO: 0.80,
      col: 0xffffff,
      shape: 'sphere',
      texture: 'pingpong',
      dims: [0.040, 0.040, 0.040],
      inertia: hollowSphereInertia(0.020, 0.0027),
      aero: { model: 'sphere', refAxis: 'y', cp: [0, 0, 0], chord: 0.040, spinLift: 0.06, useCurve: 'sphere' },
      ground: { mode: 'roll', muS: 0.8, muK: 0.8, muR: 0.7, bounce: 0.88, settle: 1.5, yawDamp: 1.2 }
    },
    golf: {
      label: 'Golf Ball',
      mass: 0.046,
      r: 0.021,
      area: Math.PI * 0.021 * 0.021,
      Cd0: 0.24,
      crO: 0.65,
      col: 0xf5f5f5,
      shape: 'sphere',
      texture: 'golf',
      dims: [0.042, 0.042, 0.042],
      inertia: sphereInertia(0.021, 0.046),
      aero: { model: 'sphere', refAxis: 'y', cp: [0, 0, 0], chord: 0.042, spinLift: 0.28, useCurve: 'golf' },
      ground: { mode: 'roll', muS: 1.0, muK: 1.0, muR: 0.75, bounce: 1.0, settle: 2.2, yawDamp: 1.4 }
    },
    volleyball: {
      label: 'Volleyball',
      mass: 0.270,
      r: 0.105,
      area: Math.PI * 0.105 * 0.105,
      Cd0: 0.40,
      crO: 0.70,
      col: 0xfde68a,
      shape: 'sphere',
      texture: 'volleyball',
      dims: [0.210, 0.210, 0.210],
      inertia: hollowSphereInertia(0.105, 0.270),
      aero: { model: 'sphere', refAxis: 'y', cp: [0, 0, 0], chord: 0.210, spinLift: 0.12, useCurve: 'sphere' },
      ground: { mode: 'roll', muS: 1.0, muK: 1.0, muR: 1.0, bounce: 1.0, settle: 2.0, yawDamp: 1.6 }
    },
    rugby: {
      label: 'Rugby Ball',
      mass: 0.435,
      r: 0.095,
      area: Math.PI * 0.095 * 0.095,
      Cd0: 0.24,
      crO: 0.55,
      col: 0x7c4f2a,
      shape: 'ellipsoid',
      texture: 'rugby',
      stretch: [0.86, 0.86, 1.48],
      dims: [0.163, 0.163, 0.281],
      inertia: ellipsoidInertia(0.0815, 0.0815, 0.1405, 0.435),
      aero: { model: 'ellipsoid', refAxis: 'z', cp: [0, 0, 0.030], chord: 0.281, spinLift: 0.08, useCurve: false },
      ground: { mode: 'wobble', muS: 1.05, muK: 1.05, muR: 1.55, bounce: 0.85, settle: 3.0, yawDamp: 1.8, wobble: 2.2 }
    },
    cannonball: {
      label: 'Cannonball',
      mass: 4.500,
      r: 0.075,
      area: Math.PI * 0.075 * 0.075,
      Cd0: 0.47,
      crO: 0.22,
      col: 0x3a4151,
      shape: 'sphere',
      texture: 'cannonball',
      dims: [0.150, 0.150, 0.150],
      inertia: sphereInertia(0.075, 4.500),
      aero: { model: 'sphere', refAxis: 'y', cp: [0, 0, 0], chord: 0.150, spinLift: 0.02, useCurve: 'sphere' },
      ground: { mode: 'roll', muS: 1.2, muK: 1.2, muR: 1.4, bounce: 0.40, settle: 2.2, yawDamp: 1.2 }
    },
    frisbee: {
      label: 'Frisbee',
      mass: 0.175,
      r: 0.135,
      area: Math.PI * 0.135 * 0.135,
      Cd0: 0.18,
      crO: 0.32,
      col: 0x38bdf8,
      shape: 'disc',
      texture: 'frisbee',
      dims: [0.270, 0.024, 0.270],
      inertia: discInertia(0.135, 0.024, 0.175),
      aero: { model: 'disc', refAxis: 'y', cp: [0, 0.003, 0], chord: 0.270, spinLift: 0.0, useCurve: false },
      ground: { mode: 'disc', muS: 0.70, muK: 0.60, muR: 2.20, bounce: 0.35, settle: 5.0, yawDamp: 5.5 }
    },
    shuttlecock: {
      label: 'Shuttlecock',
      mass: 0.005,
      r: 0.030,
      area: 0.0060,
      Cd0: 0.60,
      crO: 0.16,
      col: 0xfef9c3,
      shape: 'shuttlecock',
      texture: 'shuttlecock',
      dims: [0.067, 0.090, 0.067],
      inertia: boxInertia(0.067, 0.090, 0.067, 0.005),
      aero: { model: 'shuttlecock', refAxis: 'y', cp: [0, 0.020, 0], chord: 0.090, spinLift: 0.0, useCurve: false },
      ground: { mode: 'flat', muS: 1.3, muK: 1.3, muR: 5.0, bounce: 0.10, settle: 8.0, yawDamp: 6.0 }
    },
    umbrella: {
      label: 'Umbrella',
      mass: 0.500,
      r: 0.340,
      area: 0.2800,
      Cd0: 1.80,
      crO: 0.04,
      col: 0xa78bfa,
      shape: 'umbrella',
      texture: 'umbrella',
      dims: [0.680, 0.650, 0.680],
      inertia: boxInertia(0.680, 0.650, 0.680, 0.500),
      aero: { model: 'umbrella', refAxis: 'y', cp: [0, 0.100, 0], chord: 0.680, spinLift: 0.0, useCurve: false },
      ground: { mode: 'flat', muS: 1.1, muK: 1.0, muR: 3.5, bounce: 0.03, settle: 7.0, yawDamp: 4.0 }
    },
    leaf: {
      label: 'Autumn Leaf',
      mass: 0.003,
      r: 0.060,
      area: 0.0030,
      Cd0: 1.80,
      crO: 0.12,
      col: 0xfb923c,
      shape: 'leaf',
      texture: 'leaf',
      dims: [0.090, 0.150, 0.006],
      inertia: boxInertia(0.090, 0.150, 0.006, 0.003),
      aero: { model: 'flat', refAxis: 'z', cp: [0, 0.010, 0.004], chord: 0.150, spinLift: 0.0, useCurve: false },
      ground: { mode: 'flat', muS: 1.3, muK: 1.3, muR: 4.0, bounce: 0.08, settle: 8.0, yawDamp: 5.0, wobble: 3.0 },
      restEuler: [-Math.PI / 2, 0, 0]
    },
    feather: {
      label: 'Feather',
      mass: 0.001,
      r: 0.050,
      area: 0.0020,
      Cd0: 2.00,
      crO: 0.06,
      col: 0xe2e8f0,
      shape: 'feather',
      texture: 'feather',
      dims: [0.038, 0.110, 0.004],
      inertia: boxInertia(0.038, 0.110, 0.004, 0.001),
      aero: { model: 'flat', refAxis: 'z', cp: [0, 0.020, 0.003], chord: 0.110, spinLift: 0.0, useCurve: false },
      ground: { mode: 'flat', muS: 1.5, muK: 1.4, muR: 4.5, bounce: 0.05, settle: 10.0, yawDamp: 6.0, wobble: 4.0 },
      restEuler: [-Math.PI / 2, 0, 0]
    },
    paper: {
      label: 'Paper Ball',
      mass: 0.005,
      r: 0.045,
      area: 0.0040,
      Cd0: 1.20,
      crO: 0.10,
      col: 0x93c5fd,
      shape: 'paperball',
      texture: 'paper',
      dims: [0.090, 0.090, 0.090],
      inertia: sphereInertia(0.045, 0.005),
      aero: { model: 'flat', refAxis: 'z', cp: [0, 0.006, 0.003], chord: 0.090, spinLift: 0.0, useCurve: false },
      ground: { mode: 'skid', muS: 1.2, muK: 1.1, muR: 2.5, bounce: 0.10, settle: 6.0, yawDamp: 3.5 }
    },
    crate: {
      label: 'Wooden Crate',
      mass: 4.500,
      r: 0.2125,
      area: 0.425 * 0.425,
      Cd0: 1.05,
      crO: 0.24,
      col: 0x8b5a2b,
      shape: 'box',
      texture: 'crate',
      stretch: [1.18, 1.18, 1.18],
      dims: [0.425, 0.425, 0.425],
      inertia: boxInertia(0.425, 0.425, 0.425, 4.500),
      aero: { model: 'box', refAxis: 'y', cp: [0, 0.030, 0], chord: 0.425, spinLift: 0.0, useCurve: false },
      ground: { mode: 'skid', muS: 1.35, muK: 1.30, muR: 4.5, bounce: 0.22, settle: 7.0, yawDamp: 5.0 }
    },
    brick: {
      label: 'Brick',
      mass: 3.200,
      r: 0.145,
      area: 0.0300,
      Cd0: 1.10,
      crO: 0.18,
      col: 0xb45309,
      shape: 'brick',
      texture: 'brick',
      dims: [0.225, 0.090, 0.120],
      inertia: boxInertia(0.225, 0.090, 0.120, 3.200),
      aero: { model: 'box', refAxis: 'y', cp: [0, 0.012, 0], chord: 0.225, spinLift: 0.0, useCurve: false },
      ground: { mode: 'skid', muS: 1.45, muK: 1.35, muR: 5.5, bounce: 0.16, settle: 8.0, yawDamp: 6.0 }
    },
    helmet: {
      label: 'Sci-Fi Helmet (GLTF)',
      mass: 1.500,
      r: 0.170,
      area: 0.30 * 0.32,
      Cd0: 0.85,
      crO: 0.40,
      col: 0x909090,
      shape: 'gltf',
      modelFile: 'DamagedHelmet.glb',
      dims: [0.30, 0.32, 0.34],
      inertia: boxInertia(0.30, 0.32, 0.34, 1.500),
      aero: { model: 'box', refAxis: 'y', cp: [0, -0.04, 0], chord: 0.34, spinLift: 0.05, useCurve: false },
      ground: { mode: 'skid', muS: 0.7, muK: 0.6, muR: 0.8, bounce: 0.2, settle: 6.0, yawDamp: 4.0 }
    }
  };

  const SURFACES = {
    grass: { label: 'Grass', mu_s: 0.35, mu_k: 0.28, mu_r: 0.025, cr: 0.55, tint: 0x3f6e33, accent: 0x629448 },
    concrete: { label: 'Concrete', mu_s: 0.65, mu_k: 0.55, mu_r: 0.008, cr: 0.72, tint: 0x7c7b77, accent: 0x9c9a94 },
    hardwood: { label: 'Hardwood', mu_s: 0.55, mu_k: 0.48, mu_r: 0.010, cr: 0.76, tint: 0x8f6239, accent: 0xb98552 },
    sand: { label: 'Sand', mu_s: 0.45, mu_k: 0.35, mu_r: 0.050, cr: 0.20, tint: 0xb89c6f, accent: 0xd9c298 },
    ice: { label: 'Ice', mu_s: 0.08, mu_k: 0.05, mu_r: 0.003, cr: 0.42, tint: 0xa9c9d9, accent: 0xdff2fc },
    water: { label: 'Water', mu_s: 0.20, mu_k: 0.15, mu_r: 0.040, cr: 0.10, tint: 0x164a6c, accent: 0x4592bd }
  };

  const PRESETS = {
    baseline: {
      label: 'Baseline Field Test',
      desc: 'Drops a soccer ball into a steady 20 m/s crosswind over grass.',
      obj: 'soccer', surf: 'grass',
      wind: { speed: 20, azim: 90, elev: 0, turb: 20, gust: 30, mode: 'uniform', modeStrength: 35 },
      launch: { h0: 3, vx: 0, vy: 0, vz: 0, omx: 0, omy: 0, omz: 0 },
      altitude: 0,
      world: { ceiling: 220, halfWidth: 120, halfDepth: 120 },
      visuals: { pCount: 320, pSize: 0.13, trailLen: 700 },
      simRate: 1.00, seed: 1337,
      cam: { follow: true, mode: 'orbit', distance: 3.8, yaw: -32, pitch: 22, fov: 50, lag: 0.08 }
    },
    crosswind: {
      label: 'Crosswind Sports Test',
      desc: 'Launches a spinning soccer ball across an angled hardwood court breeze.',
      obj: 'soccer', surf: 'hardwood',
      wind: { speed: 26, azim: 60, elev: 4, turb: 15, gust: 20, mode: 'uniform', modeStrength: 30 },
      launch: { h0: 1.4, vx: 12, vy: 10, vz: 0, omx: 0, omy: 8, omz: 5 },
      altitude: 200,
      world: { ceiling: 240, halfWidth: 120, halfDepth: 120 },
      visuals: { pCount: 360, pSize: 0.14, trailLen: 900 },
      simRate: 1.00, seed: 2048,
      cam: { follow: true, mode: 'arc', distance: 4.2, yaw: -24, pitch: 20, fov: 50, lag: 0.08 }
    },
    spinlab: {
      label: 'Frisbee Spin Lab',
      desc: 'Throws a spinning disc to observe aerodynamic lift and gyroscopic stability.',
      obj: 'frisbee', surf: 'grass',
      wind: { speed: 14, azim: 110, elev: 8, turb: 10, gust: 5, mode: 'uniform', modeStrength: 20 },
      launch: { h0: 1.6, vx: 14, vy: 4, vz: 2, omx: 2, omy: 10, omz: 18 },
      altitude: 0,
      world: { ceiling: 260, halfWidth: 120, halfDepth: 120 },
      visuals: { pCount: 280, pSize: 0.12, trailLen: 1000 },
      simRate: 1.00, seed: 7781,
      cam: { follow: true, mode: 'chase', distance: 3.4, yaw: -90, pitch: 18, fov: 48, lag: 0.08 }
    },
    storm: {
      label: 'Storm Umbrella',
      desc: 'Exposes an open umbrella to strong gust fronts and 44 m/s winds.',
      obj: 'umbrella', surf: 'concrete',
      wind: { speed: 44, azim: 135, elev: 18, turb: 58, gust: 85, mode: 'gustfront', modeStrength: 82 },
      launch: { h0: 9, vx: 0, vy: 0, vz: 0, omx: 0, omy: 0, omz: 0 },
      altitude: 400,
      world: { ceiling: 320, halfWidth: 130, halfDepth: 130 },
      visuals: { pCount: 620, pSize: 0.18, trailLen: 1100 },
      simRate: 1.00, seed: 9001,
      cam: { follow: true, mode: 'arc', distance: 7.5, yaw: -35, pitch: 22, fov: 54, lag: 0.09 }
    },
    highalt: {
      label: 'High Altitude Thin Air',
      desc: 'Tests a light ping pong ball in low-density air at 6,500 m elevation.',
      obj: 'pingpong', surf: 'ice',
      wind: { speed: 18, azim: 315, elev: 6, turb: 12, gust: 10, mode: 'shear', modeStrength: 55 },
      launch: { h0: 6, vx: 4, vy: 3, vz: 0, omx: 0, omy: 2, omz: 4 },
      altitude: 6500,
      world: { ceiling: 360, halfWidth: 140, halfDepth: 140 },
      visuals: { pCount: 260, pSize: 0.12, trailLen: 850 },
      simRate: 0.85, seed: 4242,
      cam: { follow: true, mode: 'orbit', distance: 1.0, yaw: -28, pitch: 22, fov: 50, lag: 0.08 }
    },
    waketest: {
      label: 'Shuttlecock Wake',
      desc: 'Fires a shuttlecock into an obstacle wake to show self-righting tail drag.',
      obj: 'shuttlecock', surf: 'hardwood',
      wind: { speed: 28, azim: 90, elev: 0, turb: 22, gust: 18, mode: 'wake', modeStrength: 70 },
      launch: { h0: 2.2, vx: 8, vy: 6, vz: 0, omx: 0, omy: 0, omz: 0 },
      altitude: 0,
      world: { ceiling: 220, halfWidth: 120, halfDepth: 120 },
      visuals: { pCount: 320, pSize: 0.13, trailLen: 850 },
      simRate: 1.00, seed: 8128,
      cam: { follow: true, mode: 'orbit', distance: 1.6, yaw: -22, pitch: 20, fov: 48, lag: 0.08 }
    },
    freight: {
      label: 'Heavy Cargo Drop',
      desc: 'Releases a wooden crate inside a wind-tunnel velocity profile.',
      obj: 'crate', surf: 'concrete',
      wind: { speed: 32, azim: 180, elev: -6, turb: 35, gust: 30, mode: 'tunnel', modeStrength: 65 },
      launch: { h0: 14, vx: -6, vy: 0, vz: 0, omx: 1, omy: 0, omz: 0 },
      altitude: 500,
      world: { ceiling: 340, halfWidth: 140, halfDepth: 140 },
      visuals: { pCount: 400, pSize: 0.15, trailLen: 1000 },
      simRate: 1.00, seed: 5120,
      cam: { follow: true, mode: 'arc', distance: 6.0, yaw: -30, pitch: 24, fov: 52, lag: 0.08 }
    },
    vortexlab: {
      label: 'Vortex Lab',
      desc: 'Drops an autumn leaf into a swirling Rankine vortex column.',
      obj: 'leaf', surf: 'grass',
      wind: { speed: 16, azim: 90, elev: 0, turb: 18, gust: 12, mode: 'vortex', modeStrength: 75 },
      launch: { h0: 5, vx: 2, vy: 0, vz: 0, omx: 0, omy: 0, omz: 3 },
      altitude: 0,
      world: { ceiling: 240, halfWidth: 120, halfDepth: 120 },
      visuals: { pCount: 360, pSize: 0.14, trailLen: 900 },
      simRate: 1.00, seed: 6011,
      cam: { follow: true, mode: 'orbit', distance: 2.0, yaw: -30, pitch: 24, fov: 50, lag: 0.08 }
    }
  };

  const VALIDATION_CASES = {
    golf_drag_crisis: {
      label: 'Golf Drag Crisis',
      duration: 2.4,
      preset: { obj: 'golf', surf: 'hardwood', wind: { speed: 0, azim: 90, elev: 0, turb: 0, gust: 0, mode: 'uniform', modeStrength: 0 }, launch: { h0: 1.0, vx: 52, vy: 0, vz: 0, omx: 0, omy: 0, omz: 0 }, altitude: 0, world: { ceiling: 120, halfWidth: 120, halfDepth: 60 }, visuals: { pCount: 120, pSize: 0.11, trailLen: 500 }, simRate: 1.00, seed: 1776 },
      checks: [
        { metric: 'minCd', min: 0.18, max: 0.30, label: 'drag crisis Cd window' },
        { metric: 'maxRe', min: 70000, max: 500000, label: 'Reynolds regime reached' }
      ]
    },
    frisbee_glide: {
      label: 'Frisbee Glide',
      duration: 4.5,
      preset: { obj: 'frisbee', surf: 'grass', wind: { speed: 0, azim: 90, elev: 0, turb: 0, gust: 0, mode: 'uniform', modeStrength: 0 }, launch: { h0: 1.5, vx: 14, vy: 3.5, vz: 0, omx: 0, omy: 8, omz: 18 }, altitude: 0, world: { ceiling: 80, halfWidth: 140, halfDepth: 80 }, visuals: { pCount: 120, pSize: 0.11, trailLen: 700 }, simRate: 1.00, seed: 2026 },
      checks: [
        { metric: 'glideRatio', min: 2.0, max: 12.0, label: 'glide ratio' },
        { metric: 'meanCl', min: 0.15, max: 1.10, label: 'disc lift window' }
      ]
    },
    shuttlecock_stability: {
      label: 'Shuttlecock Stability',
      duration: 0.85,
      preset: { obj: 'shuttlecock', surf: 'hardwood', wind: { speed: 0, azim: 90, elev: 0, turb: 0, gust: 0, mode: 'uniform', modeStrength: 0 }, launch: { h0: 1.8, vx: 18, vy: 3, vz: 0, omx: 0, omy: 0, omz: 0 }, altitude: 0, world: { ceiling: 80, halfWidth: 120, halfDepth: 80 }, visuals: { pCount: 120, pSize: 0.11, trailLen: 600 }, simRate: 1.00, seed: 2027 },
      checks: [
        { metric: 'finalAoA', min: 0, max: 18, label: 'terminal alignment angle' },
        { metric: 'meanCd', min: 0.50, max: 0.70, label: 'shuttlecock Cd band' }
      ]
    },
    brick_settle: {
      label: 'Brick Settle',
      duration: 3.2,
      preset: { obj: 'brick', surf: 'concrete', wind: { speed: 0, azim: 90, elev: 0, turb: 0, gust: 0, mode: 'uniform', modeStrength: 0 }, launch: { h0: 0.8, vx: 6, vy: 0, vz: 0, omx: 0, omy: 0, omz: 3 }, altitude: 0, world: { ceiling: 20, halfWidth: 80, halfDepth: 40 }, visuals: { pCount: 80, pSize: 0.10, trailLen: 500 }, simRate: 1.00, seed: 2028 },
      checks: [
        { metric: 'rollAngle', min: 0, max: 22, label: 'resting roll angle' },
        { metric: 'travel', min: 0.5, max: 8.0, label: 'skid distance' }
      ]
    },
    crate_resize_stress: {
      label: 'Crate Resize Stress',
      duration: 5.0,
      preset: {
        obj: 'crate',
        surf: 'concrete',
        wind: { speed: 18, azim: 110, elev: 4, turb: 12, gust: 10, mode: 'uniform', modeStrength: 20 },
        launch: { h0: 4.0, vx: 6.0, vy: 2.0, vz: -3.0, omx: 0, omy: 1.0, omz: 0.5 },
        altitude: 0,
        world: { ceiling: 70, halfWidth: 60, halfDepth: 60 },
        visuals: { pCount: 80, pSize: 0.10, trailLen: 500 },
        simRate: 1.00,
        seed: 3031,
        objectScale: { x: 3.5, y: 0.65, z: 1.8 }
      },
      checks: [
        { metric: 'invalidState', min: 0, max: 0, label: 'finite resized-body state' },
        { metric: 'meanCd', min: 0.82, max: 1.20, label: 'resized crate Cd band' },
        { metric: 'travel', min: 25.0, max: 60.0, label: 'resized crate travel distance' },
        { metric: 'impactCount', min: 1, max: 40, label: 'discrete resized crate bounce impacts' }
      ]
    },
    basketball_tunnel_endurance: {
      label: 'Basketball Tunnel Endurance',
      duration: 4.0,
      preset: {
        obj: 'basketball',
        surf: 'hardwood',
        wind: { speed: 28, azim: 90, elev: 0, turb: 0, gust: 0, mode: 'tunnel', modeStrength: 80 },
        launch: { h0: 3.0, vx: 12.0, vy: 10.0, vz: 9.0, omx: 0, omy: 0, omz: 0 },
        altitude: 0,
        world: { ceiling: 7, halfWidth: 4, halfDepth: 4 },
        visuals: { pCount: 80, pSize: 0.10, trailLen: 500 },
        simRate: 1.00,
        seed: 4041
      },
      checks: [
        { metric: 'invalidState', min: 0, max: 0, label: 'finite chamber-endurance state' },
        { metric: 'impactCount', min: 4, max: 60, label: 'discrete chamber wall impacts' },
        { metric: 'maxSpeed', min: 15.0, max: 25.0, label: 'endurance peak speed band' },
        { metric: 'finalSpeed', min: 0.0, max: 1.50, label: 'post-endurance residual speed' }
      ]
    }
  };

  // Sandbox <-> CFD Lab Aerodynamic Polar Bridge:
  // If the user solved a CAD model/polar in CFD Lab v3 and clicked "Send Aero Polar to 3D Sandbox",
  // dynamically register it as a launchable aerodynamic object with CFD-calibrated Cd0 & lift curve!
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      var rawPolar = globalThis.localStorage.getItem('windsim_cfd_aero_polar_v3');
      if (rawPolar) {
        var cfdRec = JSON.parse(rawPolar);
        if (cfdRec && cfdRec.version === 3) {
          var cfdArea = Math.max(0.02, Math.min(3.5, Number(cfdRec.refArea) || 0.45));
          var cfdL = Math.max(0.15, Math.min(2.5, Number(cfdRec.charLength) || 0.85));
          var cfdCd0 = Math.max(0.03, Math.min(2.5, Math.abs(Number(cfdRec.cd0)) || 0.32));
          var cfdMass = Math.max(0.25, cfdArea * 3.8);
          OBJ_DEFS.cfd_imported = {
            label: 'CFD Solved: ' + String(cfdRec.label || 'Custom Model').slice(0, 28),
            mass: cfdMass,
            r: cfdL * 0.35,
            area: cfdArea,
            Cd0: cfdCd0,
            crO: 0.42,
            col: 0xc4452b,
            shape: cfdRec.meshType === 'airfoil' ? 'disc' : (cfdRec.meshType === 'sphere' ? 'sphere' : 'box'),
            texture: 'crate',
            dims: [cfdL, cfdL * 0.28, cfdL * 0.65],
            inertia: boxInertia(cfdL, cfdL * 0.28, cfdL * 0.65, cfdMass),
            aero: {
              model: cfdRec.meshType === 'airfoil' ? 'disc' : 'bluff',
              refAxis: 'y',
              cp: [0, 0, 0],
              chord: cfdL,
              spinLift: 0.14,
              cfdPolar: Array.isArray(cfdRec.polar) ? cfdRec.polar : []
            },
            ground: { mode: 'slide', muS: 0.9, muK: 0.85, muR: 0.4, bounce: 0.6, settle: 2.0, yawDamp: 2.0 }
          };
        }
      }
    }
  } catch (_bridgeErr) {
    // Ignore storage access errors in headless/private modes
  }

  var api = {
    TAU: TAU,
    RHO0: RHO0,
    GRAV: GRAV,
    MU_AIR: MU_AIR,
    SUB: SUB,
    SOLVER_HZ: SOLVER_HZ,
    FIXED_DT: FIXED_DT,
    TRATE: TRATE,
    PART_MAX: PART_MAX,
    TRAIL_MAX: TRAIL_MAX,
    FLOOR_SIZE: FLOOR_SIZE,
    FLOOR_STEP: FLOOR_STEP,
    FLOOR_TILE: FLOOR_TILE,
    BEAUFORT_LABELS: BEAUFORT_LABELS,
    BEAUFORT_T: BEAUFORT_T,
    COMPASS16: COMPASS16,
    STORAGE_KEY: STORAGE_KEY,
    EXPERIMENT_STORAGE_KEY: EXPERIMENT_STORAGE_KEY,
    CONTROL_LIMITS: CONTROL_LIMITS,
    DEFAULT_WORLD: DEFAULT_WORLD,
    DEFAULT_ANALYSIS: DEFAULT_ANALYSIS,
    SOLVER_PROFILES: SOLVER_PROFILES,
    WIND_MODES: WIND_MODES,
    FLOW_SLICE_PLANES: FLOW_SLICE_PLANES,
    OBJ_DEFS: OBJ_DEFS,
    SURFACES: SURFACES,
    PRESETS: PRESETS,
    VALIDATION_CASES: VALIDATION_CASES
  };

  root.WindSimData = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
}(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self)));
