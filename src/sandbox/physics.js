(function (root) {
  'use strict';

  var D = root.WindSimData;
  if (!D && typeof require === 'function') {
    D = require('./data.js');
  }

  function createMathShim() {
    function V3(x, y, z) {
      this.x = x || 0;
      this.y = y || 0;
      this.z = z || 0;
    }
    V3.prototype.set = function (x, y, z) { this.x = x; this.y = y; this.z = z; return this; };
    V3.prototype.copy = function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; };
    V3.prototype.clone = function () { return new V3(this.x, this.y, this.z); };
    V3.prototype.add = function (v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; };
    V3.prototype.sub = function (v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; };
    V3.prototype.addVectors = function (a, b) { this.x = a.x + b.x; this.y = a.y + b.y; this.z = a.z + b.z; return this; };
    V3.prototype.lerpVectors = function (a, b, t) {
      this.x = a.x + (b.x - a.x) * t;
      this.y = a.y + (b.y - a.y) * t;
      this.z = a.z + (b.z - a.z) * t;
      return this;
    };
    V3.prototype.addScaledVector = function (v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; };
    V3.prototype.multiplyScalar = function (s) { this.x *= s; this.y *= s; this.z *= s; return this; };
    V3.prototype.dot = function (v) { return this.x * v.x + this.y * v.y + this.z * v.z; };
    V3.prototype.cross = function (v) {
      var x = this.y * v.z - this.z * v.y;
      var y = this.z * v.x - this.x * v.z;
      var z = this.x * v.y - this.y * v.x;
      this.x = x; this.y = y; this.z = z;
      return this;
    };
    V3.prototype.lengthSq = function () { return this.x * this.x + this.y * this.y + this.z * this.z; };
    V3.prototype.length = function () { return Math.hypot(this.x, this.y, this.z); };
    V3.prototype.normalize = function () {
      var l = this.length();
      return l > 0 ? this.multiplyScalar(1 / l) : this;
    };
    V3.prototype.fromArray = function (a) { this.x = a[0]; this.y = a[1]; this.z = a[2]; return this; };
    V3.prototype.applyQuaternion = function (q) {
      var x = this.x, y = this.y, z = this.z;
      var qx = q.x, qy = q.y, qz = q.z, qw = q.w;
      var ix = qw * x + qy * z - qz * y;
      var iy = qw * y + qz * x - qx * z;
      var iz = qw * z + qx * y - qy * x;
      var iw = -qx * x - qy * y - qz * z;
      this.x = ix * qw + iw * -qx + iy * -qz - iz * -qy;
      this.y = iy * qw + iw * -qy + iz * -qx - ix * -qz;
      this.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
      return this;
    };

    function E3(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; }

    function Q4(x, y, z, w) {
      this.x = x || 0;
      this.y = y || 0;
      this.z = z || 0;
      this.w = w === undefined ? 1 : w;
    }
    Q4.prototype.set = function (x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; };
    Q4.prototype.copy = function (q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; };
    Q4.prototype.clone = function () { return new Q4(this.x, this.y, this.z, this.w); };
    Q4.prototype.invert = function () { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; };
    Q4.prototype.normalize = function () {
      var l = Math.hypot(this.x, this.y, this.z, this.w);
      if (l === 0) { this.x = 0; this.y = 0; this.z = 0; this.w = 1; }
      else { l = 1 / l; this.x *= l; this.y *= l; this.z *= l; this.w *= l; }
      return this;
    };
    Q4.prototype.premultiply = function (a) {
      var qax = a.x, qay = a.y, qaz = a.z, qaw = a.w;
      var qbx = this.x, qby = this.y, qbz = this.z, qbw = this.w;
      this.x = qax * qbw + qaw * qbx + qay * qbz - qaz * qby;
      this.y = qay * qbw + qaw * qby + qaz * qbx - qax * qbz;
      this.z = qaz * qbw + qaw * qbz + qax * qby - qay * qbx;
      this.w = qaw * qbw - qax * qbx - qay * qby - qaz * qbz;
      return this;
    };
    Q4.prototype.setFromAxisAngle = function (ax, ang) {
      var h = ang * 0.5, s = Math.sin(h);
      this.x = ax.x * s; this.y = ax.y * s; this.z = ax.z * s; this.w = Math.cos(h);
      return this;
    };
    Q4.prototype.setFromEuler = function (e) {
      var c1 = Math.cos(e.x * 0.5), c2 = Math.cos(e.y * 0.5), c3 = Math.cos(e.z * 0.5);
      var s1 = Math.sin(e.x * 0.5), s2 = Math.sin(e.y * 0.5), s3 = Math.sin(e.z * 0.5);
      this.x = s1 * c2 * c3 + c1 * s2 * s3;
      this.y = c1 * s2 * c3 - s1 * c2 * s3;
      this.z = c1 * c2 * s3 + s1 * s2 * c3;
      this.w = c1 * c2 * c3 - s1 * s2 * s3;
      return this;
    };
    Q4.prototype.setFromUnitVectors = function (vFrom, vTo) {
      var r = vFrom.dot(vTo) + 1;
      if (r < 1e-6) {
        r = 0;
        if (Math.abs(vFrom.x) > Math.abs(vFrom.z)) {
          this.x = -vFrom.y; this.y = vFrom.x; this.z = 0; this.w = r;
        } else {
          this.x = 0; this.y = -vFrom.z; this.z = vFrom.y; this.w = r;
        }
      } else {
        this.x = vFrom.y * vTo.z - vFrom.z * vTo.y;
        this.y = vFrom.z * vTo.x - vFrom.x * vTo.z;
        this.z = vFrom.x * vTo.y - vFrom.y * vTo.x;
        this.w = r;
      }
      return this.normalize();
    };
    Q4.prototype.slerp = function (qb, t) {
      if (t === 0) return this;
      if (t === 1) return this.copy(qb);
      var x = this.x, y = this.y, z = this.z, w = this.w;
      var cosHalfTheta = w * qb.w + x * qb.x + y * qb.y + z * qb.z;
      var qbx = qb.x, qby = qb.y, qbz = qb.z, qbw = qb.w;
      if (cosHalfTheta < 0) {
        cosHalfTheta = -cosHalfTheta;
        qbx = -qbx; qby = -qby; qbz = -qbz; qbw = -qbw;
      }
      if (cosHalfTheta >= 1.0) return this;
      var sqrSinHalfTheta = 1.0 - cosHalfTheta * cosHalfTheta;
      if (sqrSinHalfTheta <= 1e-6) {
        var s = 1 - t;
        this.w = s * w + t * qbw;
        this.x = s * x + t * qbx;
        this.y = s * y + t * qby;
        this.z = s * z + t * qbz;
        return this.normalize();
      }
      var sinHalfTheta = Math.sqrt(sqrSinHalfTheta);
      var halfTheta = Math.atan2(sinHalfTheta, cosHalfTheta);
      var ratioA = Math.sin((1 - t) * halfTheta) / sinHalfTheta;
      var ratioB = Math.sin(t * halfTheta) / sinHalfTheta;
      this.w = w * ratioA + qbw * ratioB;
      this.x = x * ratioA + qbx * ratioB;
      this.y = y * ratioA + qby * ratioB;
      this.z = z * ratioA + qbz * ratioB;
      return this;
    };

    return {
      Vector3: V3,
      Quaternion: Q4,
      Euler: E3,
      MathUtils: {
        degToRad: function (d) { return d * Math.PI / 180; },
        radToDeg: function (r) { return r * 180 / Math.PI; },
        lerp: function (a, b, t) { return a + (b - a) * t; },
        clamp: function (v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
      }
    };
  }

  var MathLib = typeof root.THREE !== 'undefined' ? root.THREE : createMathShim();
  var V3 = MathLib.Vector3;
  var Q4 = MathLib.Quaternion;
  var E3 = MathLib.Euler;

  const AX_X = new V3(1, 0, 0);
  const AX_Y = new V3(0, 1, 0);
  const AX_Z = new V3(0, 0, 1);
  const AX_X_NEG = new V3(-1, 0, 0);
  const AX_Y_NEG = new V3(0, -1, 0);
  const AX_Z_NEG = new V3(0, 0, -1);

  const tempA = new V3();
  const tempB = new V3();
  const tempC = new V3();
  const tempD = new V3();
  const tempE = new V3();
  const tempF = new V3();
  const tempG = new V3();
  const tempH = new V3();
  const tempI = new V3();
  const tmpRelWind = new V3();
  const tmpWindOut = new V3();
  const tmpFlowDir = new V3();
  const tmpAxis = new V3();
  const tmpLiftDir = new V3();
  const tmpVelBefore = new V3();
  const tmpDirVec = new V3();
  const tmpRadial = new V3();
  const tmpTangential = new V3();
  const tmpCurUp = new V3();
  const tmpLocalUp = new V3();
  const tempQuat = new Q4();
  const tempQuat2 = new Q4();
  const tempQuatTarget = new Q4();

  const FIXED_DT = D.FIXED_DT || (1 / (60 * D.SUB));
  const MAX_STEPS_PER_FRAME = 120;
  let physicsAccumulator = 0;

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
  }

  function wrap360(value) {
    return (value % 360 + 360) % 360;
  }

  function deepClone(value) {
    if (root.WindSimUtils && typeof root.WindSimUtils.deepClone === 'function') {
      return root.WindSimUtils.deepClone(value);
    }
    if (typeof globalThis.structuredClone === 'function') {
      try {
        return globalThis.structuredClone(value);
      } catch (_err) {}
    }
    return JSON.parse(JSON.stringify(value));
  }

  function degToRad(value) {
    return value * Math.PI / 180;
  }

  function radToDeg(value) {
    return value * 180 / Math.PI;
  }

  function headingSummary(value) {
    const deg = wrap360(value);
    return deg.toFixed(0) + ' deg ' + D.COMPASS16[Math.round(deg / 22.5) % 16];
  }

  function beaufort(value) {
    for (let i = 0; i < D.BEAUFORT_T.length; i += 1) {
      if (value < D.BEAUFORT_T[i]) return D.BEAUFORT_LABELS[i];
    }
    return D.BEAUFORT_LABELS[D.BEAUFORT_LABELS.length - 1];
  }

  function vectorFromDeg(azimDeg, elevDeg, out) {
    const az = degToRad(azimDeg);
    const el = degToRad(elevDeg);
    const target = out || new V3();
    return target.set(
      Math.sin(az) * Math.cos(el),
      Math.sin(el),
      Math.cos(az) * Math.cos(el)
    );
  }

  function seededWave(seed, x, y, z, t, phase) {
    return (
      Math.sin(seed * 0.071 + x * 0.061 + y * 0.133 + z * 0.047 + t * 0.91 + phase) +
      0.55 * Math.sin(seed * 0.117 + x * 0.029 - y * 0.097 + z * 0.083 - t * 0.63 + phase * 1.7) +
      0.33 * Math.sin(seed * 0.191 - x * 0.043 + y * 0.071 - z * 0.059 + t * 1.37 + phase * 2.3)
    ) / 1.88;
  }

  function computeTemperature(altitude) {
    const h = Math.max(0, Number.isFinite(altitude) ? altitude : 0);
    if (h <= 11000) return 288.15 - 0.0065 * h;
    return 216.65;
  }

  function computeRho(altitude) {
    const h = Math.max(0, Number.isFinite(altitude) ? altitude : 0);
    if (h <= 11000) {
      const temp = 288.15 - 0.0065 * h;
      const pressure = 101325 * Math.pow(temp / 288.15, 5.255877);
      return pressure / (287.05 * temp);
    }
    const temp = 216.65;
    const p11 = 22632.06;
    const pressure = p11 * Math.exp(-D.GRAV * 0.0289644 * (h - 11000) / (8.3144598 * temp));
    return pressure / (287.05 * temp);
  }

  function computeMu(altitude) {
    const T = computeTemperature(altitude);
    const T0 = 288.15;
    const S = 110.4;
    return D.MU_AIR * Math.pow(T / T0, 1.5) * (T0 + S) / (T + S);
  }

  function speedOfSound(altitude) {
    const T = computeTemperature(altitude);
    return Math.sqrt(1.4 * 287.05 * T);
  }

  function boxInertia(width, height, depth, mass) {
    return [
      (mass / 12) * (height * height + depth * depth),
      (mass / 12) * (width * width + depth * depth),
      (mass / 12) * (width * width + height * height)
    ];
  }

  function objectScale(cfg) {
    const source = cfg && cfg.objectScale ? cfg.objectScale : {};
    return {
      x: clamp(Number.isFinite(source.x) ? source.x : 1, 0.35, 3.5),
      y: clamp(Number.isFinite(source.y) ? source.y : 1, 0.35, 3.5),
      z: clamp(Number.isFinite(source.z) ? source.z : 1, 0.35, 3.5)
    };
  }

  function resolveObjectDef(objKey, cfg) {
    const base = D.OBJ_DEFS[objKey] || D.OBJ_DEFS.soccer;
    if (base.shape !== 'box' && base.shape !== 'brick') return base;

    const scale = objectScale(cfg);
    if (scale.x === 1 && scale.y === 1 && scale.z === 1) return base;

    const dims = [
      base.dims[0] * scale.x,
      base.dims[1] * scale.y,
      base.dims[2] * scale.z
    ];
    const baseVolume = Math.max(1e-6, base.dims[0] * base.dims[1] * base.dims[2]);
    const volume = Math.max(1e-6, dims[0] * dims[1] * dims[2]);
    const density = base.mass / baseVolume;
    const mass = density * volume;
    const cp = (base.aero.cp || [0, 0, 0]).map(function (value, index) {
      return value * [scale.x, scale.y, scale.z][index];
    });

    return Object.assign({}, base, {
      r: base.r * Math.max(scale.x, scale.y, scale.z),
      mass: mass,
      area: base.area * scale.x * scale.z,
      dims: dims,
      inertia: boxInertia(dims[0], dims[1], dims[2], mass),
      aero: Object.assign({}, base.aero, {
        chord: Math.max(dims[0], dims[1], dims[2]),
        cp: cp
      }),
      objectScale: scale
    });
  }

  function getRestQuaternion(def) {
    if (def.restEuler) return new Q4().setFromEuler(new E3(def.restEuler[0], def.restEuler[1], def.restEuler[2]));
    return new Q4();
  }

  function mountedMode(cfg) {
    return cfg && cfg.testMode === 'mounted';
  }

  function bodyKineticEnergy(def, body) {
    const keTrans = 0.5 * def.mass * body.vel.lengthSq();
    const keRot = 0.5 * (
      def.inertia[0] * body.omegaBody.x * body.omegaBody.x +
      def.inertia[1] * body.omegaBody.y * body.omegaBody.y +
      def.inertia[2] * body.omegaBody.z * body.omegaBody.z
    );
    return keTrans + keRot;
  }

  function createBody(def, cfg) {
    const q = getRestQuaternion(def);
    const support = supportExtentAlong(def, q, AX_Y);
    const pos = new V3(0, Math.max(cfg.launch.h0, support), 0);
    const mounted = mountedMode(cfg);
    const omegaWorld = mounted
      ? new V3()
      : new V3(cfg.launch.omx * D.TAU, cfg.launch.omy * D.TAU, cfg.launch.omz * D.TAU);
    const invQ = tempQuat.copy(q).invert();
    const omegaBody = omegaWorld.clone().applyQuaternion(invQ);

    return {
      pos: pos.clone(),
      q: q,
      prevPos: pos.clone(),
      prevQ: q.clone(),
      renderPos: pos.clone(),
      renderQ: q.clone(),
      mountPos: pos.clone(),
      mountQuat: q.clone(),
      mounted: mounted,
      vel: mounted ? new V3() : new V3(cfg.launch.vx, cfg.launch.vy, cfg.launch.vz),
      omegaBody: omegaBody,
      omegaWorld: omegaWorld,
      acc: new V3(),
      launchPos: pos.clone(),
      supportY: support,
      metrics: {
        rho: computeRho(cfg.altitude),
        mu: computeMu(cfg.altitude),
        mach: 0,
        areaEff: def.area,
        Cd: def.Cd0,
        Cl: 0,
        Cm: 0,
        Re: 0,
        aoa: 0,
        drag: 0,
        lift: 0,
        net: 0,
        aeroPower: 0
      },
      forces: {
        drag: new V3(),
        lift: new V3(),
        magnus: new V3(),
        gravity: new V3(),
        net: new V3()
      },
      torques: {
        aero: new V3(),
        ground: new V3(),
        net: new V3()
      }
    };
  }

  function makeConfigFromPreset(presetLike) {
    const preset = typeof presetLike === 'string' ? D.PRESETS[presetLike] : presetLike;
    const source = preset || D.PRESETS.baseline;
    const camSrc = source.cam || D.PRESETS.baseline.cam;
    const cfg = {
      solverKey: source.solverKey || source.solver || 'sandbox',
      testMode: source.testMode === 'mounted' ? 'mounted' : 'free',
      objKey: source.obj || 'soccer',
      surfKey: source.surf || 'grass',
      altitude: Number.isFinite(source.altitude) ? source.altitude : 0,
      seed: Number.isFinite(source.seed) ? source.seed : 1337,
      simRate: Number.isFinite(source.simRate) ? source.simRate : 1.0,
      wind: deepClone(source.wind || D.PRESETS.baseline.wind),
      launch: deepClone(source.launch || D.PRESETS.baseline.launch),
      visuals: {
        particleCount: source.visuals ? source.visuals.pCount : 320,
        particleSize: source.visuals ? source.visuals.pSize : 0.13,
        trailMax: source.visuals ? source.visuals.trailLen : 700
      },
      world: {
        ceiling: source.world ? source.world.ceiling : D.DEFAULT_WORLD.ceiling,
        halfWidth: source.world ? source.world.halfWidth : D.DEFAULT_WORLD.halfWidth,
        halfDepth: source.world ? source.world.halfDepth : D.DEFAULT_WORLD.halfDepth,
        collision: source.world && typeof source.world.collision === 'boolean' ? source.world.collision : true
      },
      camera: {
        follow: camSrc.follow !== false,
        mode: camSrc.mode || (camSrc.follow === false ? 'free' : 'orbit'),
        distance: Number.isFinite(camSrc.distance) ? camSrc.distance : 3.8,
        yaw: degToRad(Number.isFinite(camSrc.yaw) ? camSrc.yaw : -32),
        pitch: degToRad(Number.isFinite(camSrc.pitch) ? camSrc.pitch : 22),
        fov: Number.isFinite(camSrc.fov) ? camSrc.fov : 50,
        lag: Number.isFinite(camSrc.lag) ? camSrc.lag : 0.08
      },
      env: {
        grav: true,
        part: true,
        trail: true,
        bounce: true,
        force: true,
        magnus: true,
        rotation: true,
        reCd: true,
        spinViz: true
      },
      analysis: deepClone(D.DEFAULT_ANALYSIS)
    };
    cfg.objectScale = deepClone(source.objectScale || { x: 1, y: 1, z: 1 });
    return cfg;
  }

  function defaultScenarioSnapshot(app) {
    return {
      version: 2,
      solver: app.cfg.solverKey || 'sandbox',
      testMode: app.cfg.testMode || 'free',
      obj: app.cfg.objKey,
      surf: app.cfg.surfKey,
      altitude: app.cfg.altitude,
      seed: app.cfg.seed,
      simRate: app.cfg.simRate,
      wind: deepClone(app.cfg.wind),
      launch: deepClone(app.cfg.launch),
      visuals: {
        pCount: app.cfg.visuals.particleCount,
        pSize: app.cfg.visuals.particleSize,
        trailLen: app.cfg.visuals.trailMax
      },
      objectScale: deepClone(app.cfg.objectScale || { x: 1, y: 1, z: 1 }),
      world: deepClone(app.cfg.world),
      analysis: deepClone(app.cfg.analysis),
      env: deepClone(app.cfg.env),
      cam: {
        follow: app.cfg.camera.follow,
        mode: app.cfg.camera.mode || (app.cfg.camera.follow ? 'orbit' : 'free'),
        distance: app.cfg.camera.distance,
        yaw: radToDeg(app.cfg.camera.yaw),
        pitch: radToDeg(app.cfg.camera.pitch),
        fov: app.cfg.camera.fov,
        lag: app.cfg.camera.lag
      }
    };
  }

  function bodyAxisWorld(body, refAxis, out) {
    const target = out || tempA;
    if (refAxis === 'x') return target.copy(AX_X).applyQuaternion(body.q);
    if (refAxis === 'z') return target.copy(AX_Z).applyQuaternion(body.q);
    return target.copy(AX_Y).applyQuaternion(body.q);
  }

  function supportExtentAlong(def, quat, axisWorld) {
    const dir = tempE.copy(axisWorld).normalize();
    const inv = tempQuat.copy(quat).invert();
    const bodyDir = dir.applyQuaternion(inv);
    const hx = def.dims[0] * 0.5;
    const hy = def.dims[1] * 0.5;
    const hz = def.dims[2] * 0.5;

    switch (def.shape) {
      case 'sphere':
      case 'paperball':
        return def.r;
      case 'ellipsoid':
        return Math.sqrt(
          bodyDir.x * bodyDir.x * hx * hx +
          bodyDir.y * bodyDir.y * hy * hy +
          bodyDir.z * bodyDir.z * hz * hz
        );
      case 'disc': {
        const radius = Math.max(hx, hz);
        return hy * Math.abs(bodyDir.y) + radius * Math.hypot(bodyDir.x, bodyDir.z);
      }
      default:
        return Math.abs(bodyDir.x) * hx + Math.abs(bodyDir.y) * hy + Math.abs(bodyDir.z) * hz;
    }
  }

  function projectedArea(def, body, flowDir) {
    const inv = tempQuat.copy(body.q).invert();
    const bodyFlow = tempF.copy(flowDir).applyQuaternion(inv);
    const fx = Math.abs(bodyFlow.x);
    const fy = Math.abs(bodyFlow.y);
    const fz = Math.abs(bodyFlow.z);
    const width = def.dims[0];
    const height = def.dims[1];
    const depth = def.dims[2];

    switch (def.shape) {
      case 'sphere':
      case 'paperball':
        return def.area;
      case 'ellipsoid': {
        const hx = width * 0.5;
        const hy = height * 0.5;
        const hz = depth * 0.5;
        return Math.PI * Math.sqrt(
          (hy * hz * fx) * (hy * hz * fx) +
          (hx * hz * fy) * (hx * hz * fy) +
          (hx * hy * fz) * (hx * hy * fz)
        );
      }
      case 'disc': {
        const face = Math.PI * (width * 0.5) * (depth * 0.5);
        const edge = Math.max(0.0015, width * height);
        const sinT = Math.sqrt(Math.max(0, 1 - fy * fy));
        return face * fy + edge * sinT;
      }
      case 'leaf':
      case 'feather': {
        const face = def.area;
        const edge = Math.max(0.0003, (width + height) * depth);
        const sinT = Math.sqrt(Math.max(0, 1 - fz * fz));
        return face * fz + edge * sinT;
      }
      case 'umbrella': {
        const face = def.area;
        const edge = Math.max(0.02, width * height * 0.35);
        const sinT = Math.sqrt(Math.max(0, 1 - fy * fy));
        return face * fy + edge * sinT;
      }
      case 'shuttlecock': {
        const face = def.area;
        const side = Math.max(0.001, (width + depth) * height * 0.45);
        const sinT = Math.sqrt(Math.max(0, 1 - fy * fy));
        return face * fy + side * sinT;
      }
      default:
        return fy * width * depth + fx * height * depth + fz * width * height;
    }
  }

  function sphereCd(curve, reynolds) {
    reynolds = Math.max(1e-6, reynolds);
    const r5 = reynolds / 5;
    const viscous = 24 / reynolds + 2.6 * r5 / (1 + Math.pow(r5, 1.52));
    if (curve === 'tennis') {
      // Fuzzy felt prevents laminar boundary layer drag crisis; Cd stays ~0.54 at sports Re.
      return viscous + 0.54 * (reynolds / 100) / (1 + reynolds / 100);
    }
    if (curve === 'golf') {
      const crisis = 1 / (1 + Math.exp(-(Math.log10(reynolds) - Math.log10(4.0e4)) * 7));
      return viscous + (0.50 - 0.26 * crisis) * (reynolds / 100) / (1 + reynolds / 100);
    }
    // Morrison (2013) smooth-sphere correlation
    const r263 = reynolds / 263000;
    const r1m = reynolds / 1e6;
    const b = Math.pow(r263, -7.94);
    return viscous + 0.411 * b / (1 + Math.pow(r263, -8)) + 0.25 * r1m / (1 + r1m);
  }

  function aerodynamicCoefficients(def, alpha, axial, reverse, reynolds, useReynoldsDrag, axisDotFlow) {
    const sinA = Math.sin(alpha);
    const cosA = Math.cos(alpha);
    const theta = Math.acos(clamp(Number.isFinite(axisDotFlow) ? axisDotFlow : (reverse ? -axial : axial), -1, 1));
    let Cd = def.Cd0;
    let Cl = 0;
    let Cm = 0;

    switch (def.aero.model) {
      case 'sphere':
        Cd = useReynoldsDrag && def.aero.useCurve ? sphereCd(def.aero.useCurve, reynolds) : def.Cd0;
        break;
      case 'disc':
        Cd = clamp(0.08 + 2.72 * Math.pow(alpha + 0.0698, 2), 0.08, 1.75);
        Cl = clamp(1.4 * alpha, -1.65, 1.65);
        Cm = clamp(-0.22 * Math.sin(alpha), -0.45, 0.45);
        break;
      case 'shuttlecock':
        Cd = clamp(0.55 + 0.08 * (1 - axial) + 0.12 * reverse, 0.50, 0.78);
        Cl = 0.04 * Math.sin(2 * alpha);
        Cm = clamp((0.65 + 0.30 * reverse) * Math.sin(theta), 0, 0.95);
        break;
      case 'umbrella':
        Cd = clamp(0.28 + 1.65 * Math.pow(Math.max(0, axial), 1.35) + 0.65 * reverse, 0.25, 2.25);
        Cl = 0.22 * Math.sin(2 * alpha);
        Cm = clamp(0.52 * Math.sin(theta), 0, 0.65);
        break;
      case 'flat':
        Cd = clamp(0.10 + 1.95 * axial * axial, 0.10, 2.15);
        Cl = clamp(1.15 * sinA * cosA, -0.90, 0.90);
        Cm = clamp(0.28 * Math.sin(2 * alpha), -0.42, 0.42);
        break;
      case 'ellipsoid':
        Cd = clamp(0.18 + 0.45 * Math.pow(Math.abs(sinA), 1.6) + 0.12 * reverse, 0.18, 0.82);
        Cl = 0.10 * Math.sin(2 * alpha);
        Cm = clamp(0.18 * Math.sin(2 * alpha), -0.24, 0.24);
        break;
      case 'box':
        Cd = clamp(0.82 + 0.55 * axial * axial + 0.12 * reverse, 0.80, 1.65);
        Cl = 0.14 * Math.sin(2 * alpha);
        Cm = clamp(0.20 * Math.sin(2 * alpha), -0.32, 0.32);
        break;
      default:
        break;
    }

    return { Cd: Cd, Cl: Cl, Cm: Cm };
  }

  function sampleWindAt(app, pos, out) {
    const result = out || new V3();
    const wind = app.cfg.wind;
    const modeIntensity = clamp((wind.modeStrength || 0) / 100, 0, 1.4);
    const mBlend = clamp(modeIntensity, 0, 1);

    if (wind.speed < 0.05 && modeIntensity === 0 && wind.turb <= 0 && wind.gust <= 0) {
      return result.set(0, 0, 0);
    }

    const dir = vectorFromDeg(wind.azim, wind.elev, tmpDirVec).normalize();
    const base = tempG.copy(dir).multiplyScalar(wind.speed);
    const horizontal = tempH.set(dir.x, 0, dir.z);
    if (horizontal.lengthSq() < 1e-6) horizontal.set(1, 0, 0);
    horizontal.normalize();
    const cross = tempI.set(-horizontal.z, 0, horizontal.x).normalize();
    result.copy(base);
    const t = app.state.time;

    switch (wind.mode) {
      case 'shear': {
        const heightFactor = clamp(pos.y / Math.max(10, app.cfg.world.ceiling), 0, 1);
        const shearScale = 0.65 + 0.75 * heightFactor;
        result.multiplyScalar(1 + mBlend * (shearScale - 1));
        break;
      }
      case 'vortex': {
        const rc = 4.0;
        tmpRadial.set(pos.x, 0, pos.z);
        const distSq = tmpRadial.lengthSq();
        const dist = Math.sqrt(distSq);
        if (dist > 1e-6) {
          tmpTangential.set(-tmpRadial.z / dist, 0, tmpRadial.x / dist);
          const rankine = (2 * dist * rc) / (distSq + rc * rc);
          const swirl = wind.speed * (0.35 + 0.90 * modeIntensity) * rankine * Math.exp(-dist / 95) * mBlend;
          result.addScaledVector(tmpTangential, swirl);
          result.y += wind.speed * 0.16 * modeIntensity * rankine * Math.exp(-dist / 120) * mBlend;
        }
        break;
      }
      case 'gustfront': {
        const period = 140;
        const rawAlong = horizontal.dot(pos) - (18 + wind.speed * 0.35) * t;
        const along = ((rawAlong % period) + period) % period - period * 0.5;
        const front = Math.exp(-(along * along) / 280);
        result.addScaledVector(dir, wind.speed * (0.45 + 1.05 * modeIntensity) * front * mBlend);
        result.addScaledVector(cross, wind.speed * 0.18 * modeIntensity * front * Math.sin(t * 0.7) * mBlend);
        break;
      }
      case 'tunnel': {
        const nx = clamp(Math.abs(pos.x) / Math.max(20, app.cfg.world.halfWidth), 0, 1);
        const nz = clamp(Math.abs(pos.z) / Math.max(20, app.cfg.world.halfDepth), 0, 1);
        const wallLoss = (nx * nx + nz * nz) * 0.75;
        const tunnelScale = clamp(1.10 - wallLoss, 0.20, 1.35);
        result.multiplyScalar(1 + mBlend * (tunnelScale - 1));
        break;
      }
      case 'wake': {
        const along = horizontal.dot(pos);
        const side = cross.dot(pos);
        const wakeWidth = 6 + 22 * modeIntensity;
        const wakeCore = along > 0 ? Math.exp(-(side * side) / (wakeWidth * wakeWidth)) * Math.exp(-along / 80) : 0;
        const deficit = clamp(0.72 * modeIntensity * wakeCore, 0, 0.85);
        result.multiplyScalar(1 - deficit);
        result.addScaledVector(cross, wind.speed * 0.55 * modeIntensity * wakeCore * Math.sin(along * 0.12 + t * 1.3));
        result.y += wind.speed * 0.18 * modeIntensity * wakeCore * Math.cos(along * 0.16 + t * 1.8);
        break;
      }
      default:
        break;
    }

    if (wind.speed > 0.05 && wind.gust > 0) {
      const gust = wind.speed * (wind.gust / 100) * Math.pow(Math.max(0, Math.sin(t * 0.63 + app.cfg.seed * 0.01 + pos.x * 0.01)), 4);
      result.addScaledVector(dir, gust);
    }

    if (wind.turb > 0 && wind.speed > 0.05) {
      const amp = wind.speed * (wind.turb / 100) * 0.22;
      result.x += amp * seededWave(app.cfg.seed + 11, pos.x, pos.y, pos.z, t, 0.0);
      result.y += amp * 0.28 * seededWave(app.cfg.seed + 29, pos.x, pos.y, pos.z, t, 1.1);
      result.z += amp * seededWave(app.cfg.seed + 47, pos.x, pos.y, pos.z, t, 2.4);
    }

    return result;
  }

  function integrateAngular(body, torqueWorld, def, dt, rho, relSpeed) {
    const invQ = tempQuat.copy(body.q).invert();
    const torqueBody = tempA.copy(torqueWorld).applyQuaternion(invQ);
    const inertia = def.inertia;
    const omega = body.omegaBody;
    const minI = 1e-9;
    const Iomega = tempB.set(inertia[0] * omega.x, inertia[1] * omega.y, inertia[2] * omega.z);
    const gyro = tempC.copy(omega).cross(Iomega);
    const omegaDot = tempD.set(
      (torqueBody.x - gyro.x) / Math.max(minI, inertia[0]),
      (torqueBody.y - gyro.y) / Math.max(minI, inertia[1]),
      (torqueBody.z - gyro.z) / Math.max(minI, inertia[2])
    );

    omega.addScaledVector(omegaDot, dt);
    let damping = 0.03 * rho * Math.max(relSpeed, 0.5) * Math.pow(def.aero.chord, 4);
    if (def.aero.model === 'shuttlecock' || def.aero.model === 'umbrella') {
      damping += 0.25 * rho * Math.max(relSpeed, 0.5) * def.area * def.aero.chord * def.aero.chord;
    }
    omega.x *= Math.exp(-damping * dt / Math.max(minI, inertia[0]));
    omega.y *= Math.exp(-damping * dt / Math.max(minI, inertia[1]));
    omega.z *= Math.exp(-damping * dt / Math.max(minI, inertia[2]));
    body.omegaWorld.copy(omega).applyQuaternion(body.q);

    const angSpeed = body.omegaWorld.length();
    if (angSpeed > 1e-5) {
      tempQuat2.setFromAxisAngle(tempE.copy(body.omegaWorld).normalize(), angSpeed * dt);
      body.q.premultiply(tempQuat2).normalize();
    }
  }

  function recordImpact(app, pos, normal, kind, energy, normalSpeed) {
    if (Math.abs(normalSpeed) <= 0.25) return;
    if (app.state.validation && !app.state.validation.result) {
      app.state.validation.totalImpacts += 1;
    }
    if (!app.cfg.analysis.impacts) return;
    app.state.impacts.push({
      pos: pos.clone(),
      normal: normal.clone(),
      kind: kind,
      time: app.state.time,
      energy: energy
    });
    if (app.state.impacts.length > 40) {
      app.state.impacts = app.state.impacts.slice(-40);
    }
  }

  function applyGroundContact(app, def, dt) {
    const body = app.state.body;
    const surf = D.SURFACES[app.cfg.surfKey] || D.SURFACES.grass;
    const ground = def.ground;
    const support = supportExtentAlong(def, body.q, AX_Y);
    body.supportY = support;
    if (body.pos.y > support) return;

    const energyBefore = bodyKineticEnergy(def, body);
    const impactSpeed = -body.vel.y;
    const contactEnergy = 0.5 * def.mass * Math.max(0, body.vel.y * body.vel.y);
    body.pos.y = support;
    const muS = surf.mu_s * ground.muS;
    const muK = surf.mu_k * ground.muK;
    const muR = surf.mu_r * ground.muR;
    const bounce = surf.cr * def.crO * ground.bounce;
    const horiz = Math.hypot(body.vel.x, body.vel.z);
    const normalForce = Math.max(0, -body.forces.net.y);
    const drive = Math.hypot(body.forces.net.x, body.forces.net.z);

    if (impactSpeed > 0.05) {
      recordImpact(app, body.pos, AX_Y, 'floor', contactEnergy, impactSpeed);
    }

    if (app.cfg.env.bounce && body.vel.y < -0.06) body.vel.y = -body.vel.y * bounce;
    else body.vel.y = 0;

    if (ground.mode === 'flat' || ground.mode === 'skid' || ground.mode === 'disc' || ground.mode === 'slide') {
      if (horiz < 0.2 && drive < muS * normalForce * 0.95) {
        body.vel.x = 0;
        body.vel.z = 0;
      } else if (horiz > 1e-4) {
        const dv = Math.min(muK * normalForce / def.mass * dt, horiz);
        body.vel.x -= dv * body.vel.x / horiz;
        body.vel.z -= dv * body.vel.z / horiz;
      }

      // Damp world-frame pitch/roll and yaw while preserving current yaw heading
      body.omegaWorld.copy(body.omegaBody).applyQuaternion(body.q);
      const dampTilt = Math.exp(-ground.yawDamp * dt);
      const dampYaw = ground.mode === 'disc' ? Math.exp(-ground.yawDamp * 0.4 * dt) : dampTilt;
      body.omegaWorld.x *= dampTilt;
      body.omegaWorld.z *= dampTilt;
      body.omegaWorld.y *= dampYaw;
      body.omegaBody.copy(body.omegaWorld).applyQuaternion(tempQuat.copy(body.q).invert());

      // Preserve yaw: align body's rest-up local axis to world +Y without snapping yaw to North
      const restQuat = getRestQuaternion(def);
      tmpLocalUp.copy(AX_Y).applyQuaternion(tempQuat.copy(restQuat).invert());
      tmpCurUp.copy(tmpLocalUp).applyQuaternion(body.q).normalize();
      tempQuatTarget.setFromUnitVectors(tmpCurUp, AX_Y).premultiply(body.q).normalize();
      body.q.slerp(tempQuatTarget, Math.min(1, ground.settle * dt));
    } else {
      const radius = def.shape === 'ellipsoid' ? def.dims[2] * 0.35 : def.r;
      const omegaWorld = tempF.copy(body.omegaBody).applyQuaternion(body.q);
      const slipX = body.vel.x + omegaWorld.z * radius;
      const slipZ = body.vel.z - omegaWorld.x * radius;
      const slip = Math.hypot(slipX, slipZ);
      if (horiz < 0.1 && drive < muS * normalForce * 0.35 && slip < 0.15) {
        body.vel.x = 0;
        body.vel.z = 0;
        body.omegaBody.multiplyScalar(Math.exp(-ground.yawDamp * dt));
      } else if (slip > 0.01) {
        const friction = muK * normalForce;
        const ffx = -friction * slipX / slip;
        const ffz = -friction * slipZ / slip;
        body.vel.x += ffx * dt / def.mass;
        body.vel.z += ffz * dt / def.mass;
        body.torques.ground.set(-radius * ffz, 0, radius * ffx);
      } else if (horiz > 0.001) {
        const rollDrag = Math.min(muR * D.GRAV * dt, horiz);
        const factor = (horiz - rollDrag) / horiz;
        body.vel.x *= factor;
        body.vel.z *= factor;
        // Couple rolling drag directly to rolling spin omega = (vz/R, wy, -vx/R)
        omegaWorld.x = body.vel.z / Math.max(1e-4, radius);
        omegaWorld.z = -body.vel.x / Math.max(1e-4, radius);
        omegaWorld.y *= Math.exp(-ground.yawDamp * 0.5 * dt);
        body.omegaBody.copy(omegaWorld).applyQuaternion(tempQuat.copy(body.q).invert());
      }

      if (ground.mode === 'wobble' && horiz > 0.05) {
        body.omegaBody.x += Math.sin(app.state.time * 10) * ground.wobble * dt;
        body.omegaBody.z += Math.cos(app.state.time * 8.3) * ground.wobble * 0.5 * dt;
      }
    }

    body.omegaWorld.copy(body.omegaBody).applyQuaternion(body.q);

    if (app.state.energy) {
      const energyAfter = bodyKineticEnergy(def, body);
      app.state.energy.contactLoss += Math.max(0, energyBefore - energyAfter);
    }
  }

  function applyWallContact(app, def) {
    const body = app.state.body;
    if (!app.cfg.world.collision) return;
    const energyBefore = bodyKineticEnergy(def, body);

    const ex = supportExtentAlong(def, body.q, AX_X);
    const ey = supportExtentAlong(def, body.q, AX_Y);
    const ez = supportExtentAlong(def, body.q, AX_Z);
    const wallBounce = 0.28 * def.crO;
    const wallFric = 0.22;

    if (body.pos.x + ex > app.cfg.world.halfWidth) {
      body.pos.x = app.cfg.world.halfWidth - ex;
      if (body.vel.x > 0) {
        recordImpact(app, body.pos, AX_X_NEG, 'wall-x+', 0.5 * def.mass * body.vel.x * body.vel.x, body.vel.x);
        body.vel.x *= -wallBounce;
        body.vel.y *= 1 - wallFric * 0.4;
        body.vel.z *= 1 - wallFric;
        body.omegaBody.multiplyScalar(0.86);
      }
    }

    if (body.pos.x - ex < -app.cfg.world.halfWidth) {
      body.pos.x = -app.cfg.world.halfWidth + ex;
      if (body.vel.x < 0) {
        recordImpact(app, body.pos, AX_X, 'wall-x-', 0.5 * def.mass * body.vel.x * body.vel.x, -body.vel.x);
        body.vel.x *= -wallBounce;
        body.vel.y *= 1 - wallFric * 0.4;
        body.vel.z *= 1 - wallFric;
        body.omegaBody.multiplyScalar(0.86);
      }
    }

    if (body.pos.z + ez > app.cfg.world.halfDepth) {
      body.pos.z = app.cfg.world.halfDepth - ez;
      if (body.vel.z > 0) {
        recordImpact(app, body.pos, AX_Z_NEG, 'wall-z+', 0.5 * def.mass * body.vel.z * body.vel.z, body.vel.z);
        body.vel.z *= -wallBounce;
        body.vel.y *= 1 - wallFric * 0.4;
        body.vel.x *= 1 - wallFric;
        body.omegaBody.multiplyScalar(0.86);
      }
    }

    if (body.pos.z - ez < -app.cfg.world.halfDepth) {
      body.pos.z = -app.cfg.world.halfDepth + ez;
      if (body.vel.z < 0) {
        recordImpact(app, body.pos, AX_Z, 'wall-z-', 0.5 * def.mass * body.vel.z * body.vel.z, -body.vel.z);
        body.vel.z *= -wallBounce;
        body.vel.y *= 1 - wallFric * 0.4;
        body.vel.x *= 1 - wallFric;
        body.omegaBody.multiplyScalar(0.86);
      }
    }

    if (body.pos.y + ey > app.cfg.world.ceiling) {
      body.pos.y = app.cfg.world.ceiling - ey;
      if (body.vel.y > 0) {
        recordImpact(app, body.pos, AX_Y_NEG, 'ceiling', 0.5 * def.mass * body.vel.y * body.vel.y, body.vel.y);
        body.vel.y *= -0.22 * def.crO;
        body.vel.x *= 1 - wallFric * 0.4;
        body.vel.z *= 1 - wallFric * 0.4;
        body.omegaBody.multiplyScalar(0.90);
      }
    }

    if (app.state.energy) {
      const energyAfter = bodyKineticEnergy(def, body);
      app.state.energy.contactLoss += Math.max(0, energyBefore - energyAfter);
    }
  }

  function aerodynamicStep(app, dt) {
    const def = resolveObjectDef(app.cfg.objKey, app.cfg);
    const body = app.state.body;
    const rho = computeRho(app.cfg.altitude);
    const mu = computeMu(app.cfg.altitude);
    const wind = sampleWindAt(app, body.pos, tmpWindOut);
    const relWind = tmpRelWind.copy(wind).sub(body.vel);
    const relSpeed = relWind.length();
    const mach = relSpeed / speedOfSound(app.cfg.altitude);

    if (relSpeed > 1e-6) tmpFlowDir.copy(relWind).multiplyScalar(1 / relSpeed);
    else tmpFlowDir.set(0, 0, 0);

    if (relSpeed > 1e-6) bodyAxisWorld(body, def.aero.refAxis, tmpAxis).normalize();
    else tmpAxis.copy(AX_Y);

    const alignAxis = tempB.copy(tmpAxis).cross(tmpFlowDir);
    const mis = alignAxis.length();
    const axisDotFlow = tmpAxis.dot(tmpFlowDir);
    const axial = clamp(Math.abs(axisDotFlow), 0, 1);
    const reverse = axisDotFlow < 0 ? 1 : 0;
    const alpha = Math.atan2(axisDotFlow, mis);
    if (mis > 1e-6) {
      tempC.copy(alignAxis).multiplyScalar(1 / mis);
      tmpLiftDir.copy(tmpFlowDir).cross(tempC).normalize();
    } else {
      tmpLiftDir.set(0, 0, 0);
    }

    const qdyn = 0.5 * rho * relSpeed * relSpeed;
    const areaEff = projectedArea(def, body, tmpFlowDir);
    const reynolds = Math.max(0.1, rho * relSpeed * Math.max(0.02, def.aero.chord) / mu);
    const coeff = aerodynamicCoefficients(def, alpha, axial, reverse, reynolds, app.cfg.env.reCd !== false, axisDotFlow);

    body.metrics.rho = rho;
    body.metrics.mu = mu;
    body.metrics.mach = mach;
    body.metrics.areaEff = areaEff;
    body.metrics.Re = reynolds;
    body.metrics.Cd = coeff.Cd;
    body.metrics.Cl = coeff.Cl;
    body.metrics.Cm = coeff.Cm;
    body.metrics.aoa = relSpeed <= 1e-4
      ? 0
      : (def.aero.model === 'shuttlecock' || def.aero.model === 'umbrella'
        ? radToDeg(Math.acos(clamp(axisDotFlow, -1, 1)))
        : radToDeg(alpha));

    body.forces.drag.set(0, 0, 0);
    body.forces.lift.set(0, 0, 0);
    body.forces.magnus.set(0, 0, 0);
    body.forces.gravity.set(0, app.cfg.env.grav ? -def.mass * D.GRAV : 0, 0);
    body.torques.aero.set(0, 0, 0);
    body.torques.ground.set(0, 0, 0);

    if (relSpeed > 1e-5) {
      body.forces.drag.copy(tmpFlowDir).multiplyScalar(qdyn * areaEff * coeff.Cd);

      if (tmpLiftDir.lengthSq() > 0) {
        body.forces.lift.copy(tmpLiftDir).multiplyScalar(qdyn * areaEff * coeff.Cl);
        if (Math.abs(coeff.Cm) > 1e-9) {
          body.torques.aero.addScaledVector(tempC, qdyn * areaEff * def.aero.chord * coeff.Cm);
        } else if (def.aero.cp) {
          tempE.fromArray(def.aero.cp).applyQuaternion(body.q);
          tempF.copy(body.forces.drag).add(body.forces.lift);
          body.torques.aero.add(tempE.cross(tempF));
        }
      } else if (Math.abs(coeff.Cm) === 0 && def.aero.cp) {
        tempE.fromArray(def.aero.cp).applyQuaternion(body.q);
        body.torques.aero.add(tempE.cross(body.forces.drag));
      }

      if (app.cfg.env.magnus && def.aero.spinLift > 0) {
        const spinWorld = tempD.copy(body.omegaBody).applyQuaternion(body.q);
        const transverseSpin = tempF.copy(spinWorld).cross(tmpFlowDir).length();
        const spinRatio = def.r * transverseSpin / Math.max(relSpeed, 0.5);
        const liftCoefficient = def.aero.spinLift * spinRatio / (spinRatio + 0.1);
        body.forces.magnus.copy(relWind).cross(spinWorld);
        if (body.forces.magnus.lengthSq() > 1e-12) {
          body.forces.magnus.normalize().multiplyScalar(qdyn * areaEff * liftCoefficient);
        }
      }
    }

    body.forces.net.copy(body.forces.drag).add(body.forces.lift).add(body.forces.magnus).add(body.forces.gravity);
    body.metrics.aeroPower = tempH.copy(body.forces.drag).add(body.forces.lift).add(body.forces.magnus).dot(body.vel);
    if (app.state.energy) app.state.energy.aeroWork += body.metrics.aeroPower * dt;

    if (mountedMode(app.cfg)) {
      body.supportY = supportExtentAlong(def, body.mountQuat, AX_Y);
      body.acc.set(0, 0, 0);
      body.vel.set(0, 0, 0);
      body.pos.copy(body.mountPos);
      body.q.copy(body.mountQuat);
      body.omegaBody.set(0, 0, 0);
      body.omegaWorld.set(0, 0, 0);
      body.torques.net.copy(body.torques.aero);
    } else {
      tmpVelBefore.copy(body.vel);
      body.acc.copy(body.forces.net).multiplyScalar(1 / def.mass);
      body.vel.addScaledVector(body.acc, dt);
      body.pos.addScaledVector(body.vel, dt);

      applyWallContact(app, def);
      applyGroundContact(app, def, dt);
      // True post-contact net acceleration
      body.acc.copy(body.vel).sub(tmpVelBefore).multiplyScalar(1 / dt);

      body.torques.net.copy(body.torques.aero).add(body.torques.ground);
      if (app.cfg.env.rotation) integrateAngular(body, body.torques.net, def, dt, rho, relSpeed);
      else {
        body.omegaBody.set(0, 0, 0);
        body.omegaWorld.set(0, 0, 0);
      }
    }

    body.metrics.drag = body.forces.drag.length();
    body.metrics.lift = body.forces.lift.length();
    body.metrics.net = body.forces.net.length();
  }

  function resetSimulationState(app) {
    const def = resolveObjectDef(app.cfg.objKey, app.cfg);
    if (app.state.currentTrail && app.state.currentTrail.length > 2) {
      app.state.comparisonTrail = app.state.currentTrail.slice(-app.cfg.visuals.trailMax);
    }
    app.state.time = 0;
    physicsAccumulator = 0;
    app.state.telemetry = [];
    app.state.lastTelemetry = -1;
    app.state.impacts = [];
    app.state.forceHistory = [];
    app.state.currentTrail = [];
    app.state.body = createBody(def, app.cfg);
    app.state.validation = null;
    app.state.energy = { aeroWork: 0, contactLoss: 0 };
  }

  function recordTelemetry(app) {
    if (app.state.time - app.state.lastTelemetry < 1 / D.TRATE) return;
    app.state.lastTelemetry = app.state.time;

    const def = resolveObjectDef(app.cfg.objKey, app.cfg);
    const body = app.state.body;
    const solver = D.SOLVER_PROFILES[app.cfg.solverKey] || D.SOLVER_PROFILES.sandbox;
    const speed = body.vel.length();
    const accel = body.acc.length();
    const energy = app.state.energy || { aeroWork: 0, contactLoss: 0 };
    const keTrans = 0.5 * def.mass * body.vel.lengthSq();
    const keRot = 0.5 * (
      def.inertia[0] * body.omegaBody.x * body.omegaBody.x +
      def.inertia[1] * body.omegaBody.y * body.omegaBody.y +
      def.inertia[2] * body.omegaBody.z * body.omegaBody.z
    );
    const pe = app.cfg.env.grav ? def.mass * D.GRAV * Math.max(0, body.pos.y - body.supportY) : 0;

    app.state.telemetry.push({
      time_s: +app.state.time.toFixed(3),
      solver_key: app.cfg.solverKey,
      solver_label: solver.label,
      solver_class: solver.classification,
      test_mode: app.cfg.testMode || 'free',
      field_model: solver.fieldModel,
      coupling_model: solver.couplingModel,
      integrator_model: solver.integrator,
      object: def.label,
      surface: app.cfg.surfKey,
      wind_mode: app.cfg.wind.mode,
      seed: app.cfg.seed,
      altitude_m: app.cfg.altitude,
      x_m: +body.pos.x.toFixed(4),
      y_m: +body.pos.y.toFixed(4),
      z_m: +body.pos.z.toFixed(4),
      vx_ms: +body.vel.x.toFixed(4),
      vy_ms: +body.vel.y.toFixed(4),
      vz_ms: +body.vel.z.toFixed(4),
      speed_ms: +speed.toFixed(4),
      ax_ms2: +body.acc.x.toFixed(4),
      ay_ms2: +body.acc.y.toFixed(4),
      az_ms2: +body.acc.z.toFixed(4),
      accel_ms2: +accel.toFixed(4),
      aoa_deg: +body.metrics.aoa.toFixed(4),
      lift_N: +body.metrics.lift.toFixed(6),
      drag_N: +body.metrics.drag.toFixed(6),
      net_force_N: +body.metrics.net.toFixed(6),
      reynolds: +body.metrics.Re.toFixed(0),
      mach: +body.metrics.mach.toFixed(4),
      cd_current: +body.metrics.Cd.toFixed(5),
      cl_current: +body.metrics.Cl.toFixed(5),
      cm_current: +body.metrics.Cm.toFixed(5),
      area_eff_m2: +body.metrics.areaEff.toFixed(5),
      spin_x_rps: +(body.omegaBody.x / D.TAU).toFixed(4),
      spin_y_rps: +(body.omegaBody.y / D.TAU).toFixed(4),
      spin_z_rps: +(body.omegaBody.z / D.TAU).toFixed(4),
      wind_speed_ms: app.cfg.wind.speed,
      wind_heading_deg: app.cfg.wind.azim,
      wind_elev_deg: app.cfg.wind.elev,
      wind_mode_strength: app.cfg.wind.modeStrength,
      rho_kgm3: +body.metrics.rho.toFixed(5),
      mu_pas: +(body.metrics.mu || D.MU_AIR).toExponential(4),
      object_width_m: +def.dims[0].toFixed(4),
      object_height_m: +def.dims[1].toFixed(4),
      object_depth_m: +def.dims[2].toFixed(4),
      ke_trans_J: +keTrans.toFixed(5),
      ke_rot_J: +keRot.toFixed(5),
      pe_J: +pe.toFixed(5),
      aero_work_J: +energy.aeroWork.toFixed(5),
      contact_loss_J: +energy.contactLoss.toFixed(5)
    });

    if (app.state.telemetry.length > 25000) {
      app.state.telemetry = app.state.telemetry.slice(-20000);
    }
    app.state.forceHistory.push({
      time: app.state.time,
      drag: body.metrics.drag,
      lift: body.metrics.lift,
      net: body.metrics.net,
      aoa: body.metrics.aoa
    });
    if (app.state.forceHistory.length > 360) {
      app.state.forceHistory = app.state.forceHistory.slice(-300);
    }
  }

  function startValidation(app, caseId) {
    const validationCase = D.VALIDATION_CASES[caseId];
    if (!validationCase) return null;
    app.applyScenario(validationCase.preset, false);
    app.state.validation = {
      id: caseId,
      label: validationCase.label,
      endTime: validationCase.duration,
      checks: validationCase.checks,
      samples: 0,
      minCd: Infinity,
      maxRe: 0,
      clSum: 0,
      cdSum: 0,
      finalAoA: 0,
      maxX: 0,
      maxZ: 0,
      launchY: app.state.body.pos.y,
      minY: app.state.body.pos.y,
      rollAngle: 0,
      maxSpeed: 0,
      finalSpeed: 0,
      totalImpacts: 0,
      invalidState: 0,
      result: null
    };
    app.state.paused = false;
    return app.state.validation;
  }

  function updateValidation(app) {
    const validation = app.state.validation;
    if (!validation || validation.result) return;

    const body = app.state.body;
    const speed = body.vel.length();
    if (!Number.isFinite(body.pos.x) || !Number.isFinite(body.pos.y) || !Number.isFinite(body.pos.z) ||
      !Number.isFinite(body.vel.x) || !Number.isFinite(body.vel.y) || !Number.isFinite(body.vel.z) ||
      !Number.isFinite(body.q.x) || !Number.isFinite(body.q.y) || !Number.isFinite(body.q.z) || !Number.isFinite(body.q.w) ||
      !Number.isFinite(body.metrics.Cd) || !Number.isFinite(body.metrics.Cl) || !Number.isFinite(body.metrics.Re)) {
      validation.invalidState = 1;
    }
    validation.samples += 1;
    validation.minCd = Math.min(validation.minCd, body.metrics.Cd);
    validation.maxRe = Math.max(validation.maxRe, body.metrics.Re);
    validation.clSum += body.metrics.Cl;
    validation.cdSum += body.metrics.Cd;
    validation.finalAoA = body.metrics.aoa;
    validation.maxX = Math.max(validation.maxX, Math.abs(body.pos.x - body.launchPos.x));
    validation.maxZ = Math.max(validation.maxZ, Math.abs(body.pos.z - body.launchPos.z));
    validation.minY = Math.min(validation.minY, body.pos.y);
    validation.rollAngle = radToDeg(Math.acos(clamp(Math.abs(tempA.copy(AX_Y).applyQuaternion(body.q).dot(AX_Y)), -1, 1)));
    validation.maxSpeed = Math.max(validation.maxSpeed, speed);
    validation.finalSpeed = speed;

    if (app.state.time < validation.endTime) return;

    const glideDrop = Math.max(0.1, validation.launchY - validation.minY);
    const metrics = {
      minCd: validation.minCd,
      maxRe: validation.maxRe,
      meanCl: validation.clSum / Math.max(1, validation.samples),
      meanCd: validation.cdSum / Math.max(1, validation.samples),
      finalAoA: validation.finalAoA,
      glideRatio: validation.maxX / glideDrop,
      rollAngle: validation.rollAngle,
      travel: Math.sqrt(validation.maxX * validation.maxX + validation.maxZ * validation.maxZ),
      maxSpeed: validation.maxSpeed,
      finalSpeed: validation.finalSpeed,
      impactCount: validation.totalImpacts,
      invalidState: validation.invalidState
    };

    const lines = [];
    let passCount = 0;
    validation.checks.forEach(function (check) {
      const value = metrics[check.metric];
      const pass = value >= check.min && value <= check.max;
      if (pass) passCount += 1;
      lines.push((pass ? 'PASS' : 'WARN') + '  ' + check.label + ': ' + value.toFixed(3) + ' (target ' + check.min + ' to ' + check.max + ')');
    });

    validation.result = {
      metrics: metrics,
      passed: passCount,
      total: validation.checks.length,
      text: lines.join('\n')
    };
    app.state.paused = true;
  }

  function step(app, dt) {
    if (app.state.paused) return;
    const elapsed = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    physicsAccumulator = Math.min(
      physicsAccumulator + elapsed * app.cfg.simRate,
      FIXED_DT * MAX_STEPS_PER_FRAME
    );
    let steps = 0;
    while (physicsAccumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
      if (app.state.body) {
        if (app.state.body.prevPos) app.state.body.prevPos.copy(app.state.body.pos);
        if (app.state.body.prevQ) app.state.body.prevQ.copy(app.state.body.q);
      }
      app.state.time += FIXED_DT;
      aerodynamicStep(app, FIXED_DT);
      physicsAccumulator -= FIXED_DT;
      steps += 1;
    }
    // Glenn Fiedler render interpolation: smoothly bridge fractional substeps for 60/120/144/165 Hz & slow-mo
    if (app.state.body && app.state.body.renderPos && app.state.body.prevPos) {
      const alpha = clamp(physicsAccumulator / FIXED_DT, 0, 1);
      app.state.body.renderPos.lerpVectors(app.state.body.prevPos, app.state.body.pos, alpha);
      if (app.state.body.renderQ && app.state.body.prevQ) {
        app.state.body.renderQ.copy(app.state.body.prevQ).slerp(app.state.body.q, alpha);
      }
    }
    if (mountedMode(app.cfg)) {
      app.state.currentTrail = [];
    } else {
      app.state.currentTrail.push(app.state.body.pos.clone());
      if (app.state.currentTrail.length > app.cfg.visuals.trailMax + 200) {
        app.state.currentTrail = app.state.currentTrail.slice(-app.cfg.visuals.trailMax);
      }
    }
    recordTelemetry(app);
    updateValidation(app);
  }

  function sampleMountedLoads(config) {
    const cfg = deepClone(config);
    cfg.testMode = 'mounted';
    const def = resolveObjectDef(cfg.objKey, cfg);
    const tempApp = {
      cfg: cfg,
      state: {
        time: 0,
        body: createBody(def, cfg),
        energy: { aeroWork: 0, contactLoss: 0 },
        impacts: [],
        forceHistory: [],
        currentTrail: [],
        comparisonTrail: [],
        validation: null
      }
    };
    aerodynamicStep(tempApp, 1 / D.TRATE);
    const metrics = tempApp.state.body.metrics;
    const hasDefinedCoefficients = metrics.Re > 1;
    return {
      drag_N: metrics.drag,
      lift_N: metrics.lift,
      net_force_N: metrics.net,
      cd_current: hasDefinedCoefficients ? metrics.Cd : null,
      cl_current: hasDefinedCoefficients ? metrics.Cl : null,
      cm_current: hasDefinedCoefficients ? metrics.Cm : null,
      aoa_deg: hasDefinedCoefficients ? metrics.aoa : null,
      reynolds: metrics.Re,
      rho_kgm3: metrics.rho
    };
  }

  var api = {
    wrap360: wrap360,
    headingSummary: headingSummary,
    beaufort: beaufort,
    computeTemperature: computeTemperature,
    computeRho: computeRho,
    computeMu: computeMu,
    speedOfSound: speedOfSound,
    sphereCd: sphereCd,
    aerodynamicCoefficients: aerodynamicCoefficients,
    createBody: createBody,
    makeConfigFromPreset: makeConfigFromPreset,
    defaultScenarioSnapshot: defaultScenarioSnapshot,
    resetSimulationState: resetSimulationState,
    recordTelemetry: recordTelemetry,
    step: step,
    sampleMountedLoads: sampleMountedLoads,
    sampleWindAt: sampleWindAt,
    supportExtentAlong: supportExtentAlong,
    projectedArea: projectedArea,
    startValidation: startValidation,
    resolveObjectDef: resolveObjectDef
  };

  root.WindSimPhysics = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
}(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self)));
