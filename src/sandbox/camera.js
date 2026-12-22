(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.WindSimCamera = api;
}(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self), function (root) {
  'use strict';

  var DEG2RAD = Math.PI / 180;
  var RAD2DEG = 180 / Math.PI;
  var TAU = Math.PI * 2;

  var MODES = ['orbit', 'chase', 'track', 'arc', 'free'];
  var MODE_LABELS = {
    orbit: 'Orbit',
    chase: 'Chase',
    track: 'Track',
    arc: 'Arc',
    free: 'Free'
  };

  function clamp(v, lo, hi) {
    if (!Number.isFinite(v)) return lo;
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function shortestAngleDelta(current, target) {
    var diff = (target - current) % TAU;
    if (diff > Math.PI) diff -= TAU;
    if (diff < -Math.PI) diff += TAU;
    return diff;
  }

  function wrapAngle(a) {
    return Math.atan2(Math.sin(a), Math.cos(a));
  }

  // Exact framerate-independent exponential decay (Freya Holmer)
  function expDecay(current, target, lambda, dt) {
    if (!(dt > 0) || !(lambda > 0)) return current;
    return target + (current - target) * Math.exp(-lambda * dt);
  }

  function expDecayAngle(current, target, lambda, dt) {
    if (!(dt > 0) || !(lambda > 0)) return current;
    var delta = shortestAngleDelta(current, target);
    return current + delta * (1 - Math.exp(-lambda * dt));
  }

  // Exact analytical critically damped spring (Thomas Lowe, Game Programming Gems 4 Ch 1.10)
  function smoothDampScalar(current, target, velRef, smoothTime, maxSpeed, dt) {
    if (!(dt > 0)) return current;
    var st = Math.max(0.0001, smoothTime);
    var omega = 2.0 / st;
    var x = omega * dt;
    var exp = 1.0 / (1.0 + x + 0.48 * x * x + 0.235 * x * x * x);
    var change = current - target;
    var originalTo = target;
    var maxChange = (Number.isFinite(maxSpeed) ? maxSpeed : 1e9) * st;
    change = clamp(change, -maxChange, maxChange);
    var clampedTarget = current - change;
    var temp = (velRef.v + omega * change) * dt;
    velRef.v = (velRef.v - omega * temp) * exp;
    var output = clampedTarget + (change + temp) * exp;
    if ((originalTo - current > 0) === (output > originalTo)) {
      output = originalTo;
      velRef.v = (output - originalTo) / dt;
    }
    return output;
  }

  function smoothDampVec3(current, target, velocity, smoothTime, maxSpeed, dt) {
    if (!(dt > 0)) return current;
    var st = Math.max(0.0001, smoothTime);
    var omega = 2.0 / st;
    var x = omega * dt;
    var exp = 1.0 / (1.0 + x + 0.48 * x * x + 0.235 * x * x * x);

    var cx = current.x - target.x;
    var cy = current.y - target.y;
    var cz = current.z - target.z;
    var ox = target.x, oy = target.y, oz = target.z;

    if (Number.isFinite(maxSpeed)) {
      var maxChange = maxSpeed * st;
      var sq = cx * cx + cy * cy + cz * cz;
      if (sq > maxChange * maxChange) {
        var inv = maxChange / Math.sqrt(sq);
        cx *= inv; cy *= inv; cz *= inv;
      }
    }

    var tx = current.x - cx;
    var ty = current.y - cy;
    var tz = current.z - cz;

    var tempx = (velocity.x + omega * cx) * dt;
    var tempy = (velocity.y + omega * cy) * dt;
    var tempz = (velocity.z + omega * cz) * dt;

    velocity.x = (velocity.x - omega * tempx) * exp;
    velocity.y = (velocity.y - omega * tempy) * exp;
    velocity.z = (velocity.z - omega * tempz) * exp;

    var outx = tx + (cx + tempx) * exp;
    var outy = ty + (cy + tempy) * exp;
    var outz = tz + (cz + tempz) * exp;

    var origMinusCurX = ox - current.x;
    var origMinusCurY = oy - current.y;
    var origMinusCurZ = oz - current.z;
    var outMinusOrigX = outx - ox;
    var outMinusOrigY = outy - oy;
    var outMinusOrigZ = outz - oz;
    if (origMinusCurX * outMinusOrigX + origMinusCurY * outMinusOrigY + origMinusCurZ * outMinusOrigZ > 0) {
      outx = ox; outy = oy; outz = oz;
      velocity.x = 0; velocity.y = 0; velocity.z = 0;
    }

    current.x = outx;
    current.y = outy;
    current.z = outz;
    return current;
  }

  function computeObjectBoundingRadius(def) {
    if (!def) return 0.11;
    if (Array.isArray(def.dims) && def.dims.length === 3) {
      var maxDim = Math.max(def.dims[0] || 0, def.dims[1] || 0, def.dims[2] || 0);
      if (maxDim > 0) return maxDim * 0.5;
    }
    return Number.isFinite(def.r) && def.r > 0 ? def.r : 0.11;
  }

  function computeZoomBounds(def, world) {
    var R = computeObjectBoundingRadius(def);
    var minDist = clamp(R * 2.5, 0.08, 4.0);
    var hw = (world && world.halfWidth) || 120;
    var hd = (world && world.halfDepth) || 120;
    var ceil = (world && world.ceiling) || 220;
    var diag = Math.hypot(hw * 2, hd * 2, ceil * 0.5);
    var maxDist = clamp(Math.max(140, diag * 0.45), 140, 220);
    return { min: minDist, max: maxDist, radius: R };
  }

  // Bounding-sphere solid-angle framing so any object (4 cm ping pong -> 68 cm umbrella) reads cleanly
  function computeIdealFramingDistance(def, fovDeg, kind) {
    var R = computeObjectBoundingRadius(def);
    var fov = clamp(Number.isFinite(fovDeg) ? fovDeg : 50, 25, 95);
    var halfSin = Math.sin((fov * 0.5) * DEG2RAD);
    // Inspection frames object at ~18% viewport height; flight leaves generous ground/range context
    var pad = kind === 'inspect' ? 5.2 : 11.5;
    var raw = (R / Math.max(0.15, halfSin)) * pad;
    if (kind === 'inspect') {
      return clamp(raw, Math.max(0.16, R * 4.5), 12.0);
    }
    return clamp(raw, Math.max(0.85, R * 9.0), 16.0);
  }

  // Cross-browser normalized logarithmic scroll zoom (fixes Chrome px vs Firefox line 33x discrepancy)
  function applyLogZoom(currentDist, deltaY, deltaMode, minDist, maxDist) {
    var d = Number.isFinite(currentDist) ? currentDist : 4.0;
    var raw = Number.isFinite(deltaY) ? deltaY : 0;
    if (raw === 0) return clamp(d, minDist, maxDist);
    var normPx = raw;
    if (deltaMode === 1) normPx = raw * 20;
    else if (deltaMode === 2) normPx = raw * 160;
    normPx = clamp(normPx, -240, 240);
    var factor = Math.exp(normPx * 0.00145);
    return clamp(d * factor, minDist, maxDist);
  }

  // Exact world meters per vertical screen pixel at the camera focus distance
  function computeMetersPerPixel(distance, fovDeg, viewportHeight) {
    var d = Math.max(0.05, Number.isFinite(distance) ? distance : 1);
    var fov = clamp(Number.isFinite(fovDeg) ? fovDeg : 50, 20, 110);
    var vh = Math.max(1, Number.isFinite(viewportHeight) ? viewportHeight : 600);
    return (2 * d * Math.tan((fov * 0.5) * DEG2RAD)) / vh;
  }

  // Snap a human-readable metric scale bar width (1-2-5 x 10^n) near targetPx
  var SCALE_STEPS = [
    0.01, 0.02, 0.05,
    0.1, 0.2, 0.5,
    1, 2, 5,
    10, 20, 50,
    100, 200, 500
  ];

  function formatMetricLength(meters) {
    if (meters < 0.999) {
      var cm = Math.round(meters * 100);
      return cm + ' cm';
    }
    if (meters >= 1000) {
      return (meters / 1000).toFixed(1) + ' km';
    }
    return (meters < 10 && Math.abs(meters - Math.round(meters)) > 0.05 ? meters.toFixed(1) : Math.round(meters)) + ' m';
  }

  function computeScaleBarSpec(metersPerPixel, targetPx) {
    var mpp = Math.max(1e-5, metersPerPixel || 0.01);
    var goal = clamp(targetPx || 96, 48, 160);
    var idealMeters = mpp * goal;
    var best = SCALE_STEPS[0];
    var bestErr = Infinity;
    for (var i = 0; i < SCALE_STEPS.length; i += 1) {
      var step = SCALE_STEPS[i];
      var px = step / mpp;
      if (px < 44 || px > 152) continue;
      var err = Math.abs(Math.log(step / idealMeters));
      if (err < bestErr) {
        bestErr = err;
        best = step;
      }
    }
    var widthPx = clamp(Math.round(best / mpp), 44, 152);
    return {
      meters: best,
      widthPx: widthPx,
      label: formatMetricLength(best)
    };
  }

  function computeActiveGridStep(distance) {
    var d = Math.max(0.05, Number.isFinite(distance) ? distance : 1);
    if (d < 4.5) return { minor: 0.1, major: 1.0, label: '0.1 m / 1 m' };
    if (d < 42) return { minor: 1.0, major: 10.0, label: '1 m / 10 m' };
    return { minor: 10.0, major: 100.0, label: '10 m / 100 m' };
  }

  function computeAdaptivePlanes(distance, world) {
    var d = Math.max(0.05, Number.isFinite(distance) ? distance : 5);
    var near = clamp(d * 0.014, 0.004, 0.75);
    var worldSpan = world ? Math.hypot(world.halfWidth * 2, world.halfDepth * 2, world.ceiling) : 400;
    var far = Math.max(2200, d * 24, worldSpan * 6);
    return { near: near, far: far };
  }

  function vec3Like(x, y, z) {
    return { x: x || 0, y: y || 0, z: z || 0 };
  }

  function copyVec(dst, src) {
    dst.x = src.x; dst.y = src.y; dst.z = src.z;
    return dst;
  }

  function distSqVec(a, b) {
    var dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
    return dx * dx + dy * dy + dz * dz;
  }

  function createController(initialCfg) {
    var cfg = initialCfg || {};
    var ctrl = {
      mode: MODES.indexOf(cfg.mode) >= 0 ? cfg.mode : (cfg.follow === false ? 'free' : 'orbit'),
      // Smooth actual state rendered to Three.js camera
      focus: vec3Like(0, 1.0, 0),
      focusVel: vec3Like(0, 0, 0),
      camPos: vec3Like(2, 2, 4),
      camPosVel: vec3Like(0, 0, 0),
      yaw: Number.isFinite(cfg.yaw) ? cfg.yaw : -0.45,
      pitch: Number.isFinite(cfg.pitch) ? cfg.pitch : 0.42, // Elevation above horizon (rad)
      distance: Number.isFinite(cfg.distance) ? cfg.distance : 4.0,
      distVel: { v: 0 },
      fov: Number.isFinite(cfg.fov) ? cfg.fov : 50,
      // Desired target state driven by user / mode
      targetFocus: vec3Like(0, 1.0, 0),
      targetYaw: Number.isFinite(cfg.yaw) ? cfg.yaw : -0.45,
      targetPitch: Number.isFinite(cfg.pitch) ? cfg.pitch : 0.42,
      targetDistance: Number.isFinite(cfg.distance) ? cfg.distance : 4.0,
      targetFov: Number.isFinite(cfg.fov) ? cfg.fov : 50,
      // Free-mode / orbit-override / broadcast tripod state
      freeFocus: vec3Like(0, 1.0, 0),
      lookAhead: vec3Like(0, 0, 0),
      manualOverrideTimer: 0,
      isDragging: false,
      recenterDelay: 2.0,
      chaseYawHeading: Number.isFinite(cfg.yaw) ? cfg.yaw : -0.45,
      tripodPos: vec3Like(-4.5, 1.85, 5.5),
      modeBlend: 1.0,
      settling: false,
      // Reusable camera basis vectors (updated every frame)
      basisRight: vec3Like(1, 0, 0),
      basisUp: vec3Like(0, 1, 0),
      basisForward: vec3Like(0, 0, -1)
    };

    function getSmoothTime(lagSetting) {
      // Map UI lag [0.02..0.40] (where higher = snappier historically or softer?)
      // Historically lag=0.08 was balanced; map so lag=0.02..0.25 -> smoothTime 0.36..0.06 s
      var lag = clamp(Number.isFinite(lagSetting) ? lagSetting : 0.08, 0.01, 0.40);
      return clamp(0.014 / Math.sqrt(lag), 0.04, 0.42);
    }

    function bodyPosOf(body) {
      if (!body) return vec3Like(0, 0.5, 0);
      if (body.renderPos) return body.renderPos;
      return body.pos || vec3Like(0, 0.5, 0);
    }

    function setMode(nextMode, context) {
      if (MODES.indexOf(nextMode) < 0) return ctrl.mode;
      var prev = ctrl.mode;
      ctrl.mode = nextMode;
      var ctx = context || {};
      var body = ctx.body;
      var def = ctx.def;
      var world = ctx.world;
      var bounds = computeZoomBounds(def, world);
      var bPos = bodyPosOf(body);

      if (nextMode === 'free') {
        // Zero-teleport transition: preserve exact current focus!
        copyVec(ctrl.freeFocus, ctrl.focus);
        copyVec(ctrl.targetFocus, ctrl.focus);
      } else if (nextMode === 'track') {
        // Place stationary tripod near launch with clean lateral offset away from (-2.2, -2.2) height pole
        var windAz = ((ctx.wind && ctx.wind.azim) || 90) * DEG2RAD;
        var wx = Math.sin(windAz);
        var wz = Math.cos(windAz);
        // Pick lateral side favoring +Z/+X open range quadrant
        var lx = -wz;
        var lz = wx;
        if (lz < 0) { lx = -lx; lz = -lz; }
        var baseDist = clamp(computeIdealFramingDistance(def, ctrl.targetFov, 'flight') * 1.15, 2.4, 9.5);
        var launchY = (body && body.launchPos ? body.launchPos.y : bPos.y);
        ctrl.tripodPos.x = (body && body.launchPos ? body.launchPos.x : 0) - wx * baseDist * 0.35 + lx * baseDist * 0.95;
        ctrl.tripodPos.y = clamp(Math.max(1.65, launchY * 0.72), 1.4, 7.5);
        ctrl.tripodPos.z = (body && body.launchPos ? body.launchPos.z : 0) - wz * baseDist * 0.35 + lz * baseDist * 0.95;
      } else if (nextMode === 'chase') {
        ctrl.manualOverrideTimer = 0;
        var vel = body && body.vel;
        var hSpd = vel ? Math.hypot(vel.x, vel.z) : 0;
        if (hSpd > 1.0) {
          ctrl.chaseYawHeading = Math.atan2(-vel.x, -vel.z);
        } else {
          var az = ((ctx.wind && ctx.wind.azim) || 90) * DEG2RAD;
          ctrl.chaseYawHeading = Math.atan2(-Math.sin(az), -Math.cos(az));
        }
        ctrl.targetYaw = ctrl.chaseYawHeading;
        ctrl.targetPitch = clamp(ctrl.targetPitch, 10 * DEG2RAD, 38 * DEG2RAD);
      } else if (nextMode === 'arc') {
        ctrl.targetPitch = clamp(ctrl.targetPitch, 14 * DEG2RAD, 42 * DEG2RAD);
      } else if (nextMode === 'orbit') {
        if (prev === 'track') {
          // Restore sensible orbit distance when leaving telephoto tripod
          ctrl.targetDistance = clamp(ctrl.targetDistance, bounds.min, bounds.max);
        }
      }

      ctrl.targetDistance = clamp(ctrl.targetDistance, bounds.min, bounds.max);
      ctrl.modeBlend = 0;
      ctrl.settling = true;
      return ctrl.mode;
    }

    function frameObject(context, kind, immediate) {
      var ctx = context || {};
      var body = ctx.body;
      var def = ctx.def;
      var world = ctx.world;
      var bounds = computeZoomBounds(def, world);
      var bPos = bodyPosOf(body);
      var idealDist = clamp(computeIdealFramingDistance(def, ctrl.targetFov, kind || 'inspect'), bounds.min, bounds.max);

      if (ctrl.mode === 'free' || ctrl.mode === 'track') {
        ctrl.mode = 'orbit';
      }
      ctrl.targetDistance = idealDist;
      ctrl.targetFocus.x = bPos.x;
      ctrl.targetFocus.y = bPos.y;
      ctrl.targetFocus.z = bPos.z;
      ctrl.freeFocus.x = bPos.x;
      ctrl.freeFocus.y = bPos.y;
      ctrl.freeFocus.z = bPos.z;
      ctrl.manualOverrideTimer = 0;
      ctrl.lookAhead.x = 0; ctrl.lookAhead.y = 0; ctrl.lookAhead.z = 0;

      if (immediate) {
        snap(context);
      } else {
        ctrl.settling = true;
      }
      return idealDist;
    }

    function snapView(presetName, context) {
      var presets = {
        iso: { yaw: -32 * DEG2RAD, pitch: 24 * DEG2RAD },
        side: { yaw: 0, pitch: 10 * DEG2RAD },
        front: { yaw: -90 * DEG2RAD, pitch: 12 * DEG2RAD },
        top: { yaw: 0, pitch: 84 * DEG2RAD }
      };
      var p = presets[presetName];
      if (!p) return;
      ctrl.targetYaw = p.yaw;
      ctrl.targetPitch = p.pitch;
      if (ctrl.mode === 'chase') ctrl.manualOverrideTimer = ctrl.recenterDelay;
      if (ctrl.mode === 'track') setMode('orbit', context);
      ctrl.settling = true;
    }

    function orbit(dx, dy, sensitivity) {
      var sens = sensitivity || 0.0055;
      // Matches Three.js OrbitControls & Blender: drag right spins object right (camera moves screen-left)
      ctrl.targetYaw = wrapAngle(ctrl.targetYaw - dx * sens);
      // Drag down raises camera elevation above horizon
      ctrl.targetPitch = clamp(ctrl.targetPitch + dy * sens, 2 * DEG2RAD, 88 * DEG2RAD);
      if (ctrl.mode === 'chase') {
        ctrl.manualOverrideTimer = ctrl.recenterDelay;
      }
      if (ctrl.mode === 'track') {
        ctrl.mode = 'orbit';
      }
      ctrl.settling = true;
    }

    function zoom(deltaY, deltaMode, def, world) {
      var bounds = computeZoomBounds(def, world);
      ctrl.targetDistance = applyLogZoom(ctrl.targetDistance, deltaY, deltaMode, bounds.min, bounds.max);
      ctrl.settling = true;
      return ctrl.targetDistance;
    }

    function pan(dx, dy, viewportHeight, context) {
      // Transition cleanly into Free Fly without teleporting focus!
      if (ctrl.mode !== 'free') {
        copyVec(ctrl.freeFocus, ctrl.focus);
        ctrl.mode = 'free';
      }
      var mpp = computeMetersPerPixel(ctrl.distance, ctrl.fov, viewportHeight);
      // True 1:1 screen-plane grab pan
      ctrl.freeFocus.x += (-dx * ctrl.basisRight.x + dy * ctrl.basisUp.x) * mpp;
      ctrl.freeFocus.y = Math.max(0.02, ctrl.freeFocus.y + (-dx * ctrl.basisRight.y + dy * ctrl.basisUp.y) * mpp);
      ctrl.freeFocus.z += (-dx * ctrl.basisRight.z + dy * ctrl.basisUp.z) * mpp;
      copyVec(ctrl.targetFocus, ctrl.freeFocus);
      ctrl.settling = true;
    }

    function applyFlyKeys(keysDown, dt, boost) {
      if (!keysDown || !keysDown.size) return false;
      var moved = false;
      var moveSpeed = Math.max(1.2, ctrl.distance * 0.65) * (boost ? 2.4 : 1.0) * dt;
      var fx = ctrl.basisForward.x, fz = ctrl.basisForward.z;
      var flen = Math.hypot(fx, fz) || 1;
      fx /= flen; fz /= flen;
      var rx = ctrl.basisRight.x, rz = ctrl.basisRight.z;
      var rlen = Math.hypot(rx, rz) || 1;
      rx /= rlen; rz /= rlen;

      var mx = 0, my = 0, mz = 0;
      if (keysDown.has('KeyW')) { mx += fx * moveSpeed; mz += fz * moveSpeed; moved = true; }
      if (keysDown.has('KeyS')) { mx -= fx * moveSpeed; mz -= fz * moveSpeed; moved = true; }
      if (keysDown.has('KeyD')) { mx += rx * moveSpeed; mz += rz * moveSpeed; moved = true; }
      if (keysDown.has('KeyA')) { mx -= rx * moveSpeed; mz -= rz * moveSpeed; moved = true; }
      if (keysDown.has('KeyQ') || keysDown.has('KeyE')) {
        if (keysDown.has('KeyE')) { my += moveSpeed; moved = true; }
        if (keysDown.has('KeyQ')) { my -= moveSpeed; moved = true; }
      }
      if (!moved) return false;

      if (ctrl.mode !== 'free') {
        copyVec(ctrl.freeFocus, ctrl.focus);
        ctrl.mode = 'free';
      }
      ctrl.freeFocus.x += mx;
      ctrl.freeFocus.y = Math.max(0.02, ctrl.freeFocus.y + my);
      ctrl.freeFocus.z += mz;
      copyVec(ctrl.targetFocus, ctrl.freeFocus);
      ctrl.settling = true;
      return true;
    }

    function computeSphericalPosition(focus, yaw, pitch, dist, out) {
      var cosP = Math.cos(pitch);
      var sinP = Math.sin(pitch);
      out.x = focus.x + dist * cosP * Math.sin(yaw);
      out.y = focus.y + dist * sinP;
      out.z = focus.z + dist * cosP * Math.cos(yaw);
      return out;
    }

    function updateBasis(camPos, focus) {
      var fx = focus.x - camPos.x;
      var fy = focus.y - camPos.y;
      var fz = focus.z - camPos.z;
      var flen = Math.hypot(fx, fy, fz) || 1;
      fx /= flen; fy /= flen; fz /= flen;
      ctrl.basisForward.x = fx; ctrl.basisForward.y = fy; ctrl.basisForward.z = fz;

      // right = forward x worldUp(0,1,0) = (-fz, 0, fx)
      var rx = -fz, ry = 0, rz = fx;
      var rlen = Math.hypot(rx, rz);
      if (rlen < 1e-5) {
        rx = Math.cos(ctrl.yaw); rz = -Math.sin(ctrl.yaw);
        rlen = Math.hypot(rx, rz) || 1;
      }
      rx /= rlen; rz /= rlen;
      ctrl.basisRight.x = rx; ctrl.basisRight.y = 0; ctrl.basisRight.z = rz;

      // up = right x forward
      ctrl.basisUp.x = ry * fz - rz * fy;
      ctrl.basisUp.y = rz * fx - rx * fz;
      ctrl.basisUp.z = rx * fy - ry * fx;
    }

    function snap(context) {
      var ctx = context || {};
      var body = ctx.body;
      var def = ctx.def;
      var world = ctx.world;
      var bounds = computeZoomBounds(def, world);
      var bPos = bodyPosOf(body);

      ctrl.targetDistance = clamp(ctrl.targetDistance, bounds.min, bounds.max);
      ctrl.distance = ctrl.targetDistance;
      ctrl.distVel.v = 0;
      ctrl.yaw = wrapAngle(ctrl.targetYaw);
      ctrl.pitch = clamp(ctrl.targetPitch, 2 * DEG2RAD, 88 * DEG2RAD);
      ctrl.fov = ctrl.targetFov;

      if (ctrl.mode === 'free') {
        copyVec(ctrl.focus, ctrl.freeFocus);
      } else if (ctrl.mode === 'arc') {
        ctrl.focus.x = bPos.x;
        ctrl.focus.y = bPos.y * 0.5;
        ctrl.focus.z = bPos.z;
      } else {
        copyVec(ctrl.focus, bPos);
      }
      copyVec(ctrl.targetFocus, ctrl.focus);
      ctrl.focusVel.x = 0; ctrl.focusVel.y = 0; ctrl.focusVel.z = 0;
      ctrl.camPosVel.x = 0; ctrl.camPosVel.y = 0; ctrl.camPosVel.z = 0;
      ctrl.lookAhead.x = 0; ctrl.lookAhead.y = 0; ctrl.lookAhead.z = 0;

      if (ctrl.mode === 'track') {
        copyVec(ctrl.camPos, ctrl.tripodPos);
      } else {
        computeSphericalPosition(ctrl.focus, ctrl.yaw, ctrl.pitch, ctrl.distance, ctrl.camPos);
      }
      var planes = computeAdaptivePlanes(ctrl.distance, world);
      var minGroundY = Math.max(0.04, planes.near * 3.0);
      if (ctrl.camPos.y < minGroundY) ctrl.camPos.y = minGroundY;
      updateBasis(ctrl.camPos, ctrl.focus);
      ctrl.modeBlend = 1.0;
      ctrl.settling = false;
    }

    function update(dt, context) {
      var stepDt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 0.0001, 0.05);
      var ctx = context || {};
      var body = ctx.body;
      var def = ctx.def;
      var world = ctx.world;
      var camCfg = ctx.camCfg || {};
      var bounds = computeZoomBounds(def, world);
      var bPos = bodyPosOf(body);
      var vel = (body && body.vel) ? body.vel : vec3Like(0, 0, 0);
      var speed = Math.hypot(vel.x, vel.y, vel.z);
      var hSpeed = Math.hypot(vel.x, vel.z);
      var baseFov = clamp(Number.isFinite(camCfg.fov) ? camCfg.fov : 50, 25, 100);
      var smoothTime = getSmoothTime(camCfg.lag);

      ctrl.targetDistance = clamp(ctrl.targetDistance, bounds.min, bounds.max);
      ctrl.targetPitch = clamp(ctrl.targetPitch, 2 * DEG2RAD, 88 * DEG2RAD);

      // 1. MODE EVALUATOR — compute desired focus, yaw, pitch, distance, fov
      var desiredFocus = vec3Like(bPos.x, bPos.y, bPos.z);
      var desiredDist = ctrl.targetDistance;
      var desiredFov = baseFov;
      var desiredCamPos = null;

      if (ctrl.mode === 'free') {
        copyVec(desiredFocus, ctrl.freeFocus);
      } else if (ctrl.mode === 'orbit') {
        // Subtle capped velocity look-ahead (Cinemachine framing principle — never pushes object off center)
        var leadMax = Math.min(ctrl.distance * 0.22, 6.0);
        var leadScale = speed > 0.6 ? clamp(0.10, 0, leadMax / Math.max(speed, 1e-4)) : 0;
        var laX = clamp(vel.x * leadScale, -leadMax, leadMax);
        var laY = clamp(vel.y * leadScale * 0.45, -leadMax * 0.5, leadMax * 0.5);
        var laZ = clamp(vel.z * leadScale, -leadMax, leadMax);
        ctrl.lookAhead.x = expDecay(ctrl.lookAhead.x, laX, 6.0, stepDt);
        ctrl.lookAhead.y = expDecay(ctrl.lookAhead.y, laY, 6.0, stepDt);
        ctrl.lookAhead.z = expDecay(ctrl.lookAhead.z, laZ, 6.0, stepDt);
        desiredFocus.x = bPos.x + ctrl.lookAhead.x;
        desiredFocus.y = Math.max(bounds.radius * 0.5, bPos.y + ctrl.lookAhead.y);
        desiredFocus.z = bPos.z + ctrl.lookAhead.z;
      } else if (ctrl.mode === 'chase') {
        // Prograde velocity-aligned chase camera with hysteresis & manual orbit override cooldown
        if (ctrl.manualOverrideTimer > 0 && !ctrl.isDragging) {
          ctrl.manualOverrideTimer = Math.max(0, ctrl.manualOverrideTimer - stepDt);
        }
        if (hSpeed > 1.5) {
          // Behind horizontal velocity vector (+v points forward -> camera sits at -v)
          ctrl.chaseYawHeading = Math.atan2(-vel.x, -vel.z);
        }
        if (!ctrl.isDragging && ctrl.manualOverrideTimer <= 0 && hSpeed > 1.5) {
          var alignRate = clamp(1.8 + hSpeed * 0.14, 1.8, 6.5);
          ctrl.targetYaw = expDecayAngle(ctrl.targetYaw, ctrl.chaseYawHeading, alignRate, stepDt);
        }
        var chaseLead = Math.min(ctrl.distance * 0.25, 5.0);
        var cScale = hSpeed > 0.5 ? Math.min(0.14, chaseLead / hSpeed) : 0;
        ctrl.lookAhead.x = expDecay(ctrl.lookAhead.x, vel.x * cScale, 5.5, stepDt);
        ctrl.lookAhead.y = expDecay(ctrl.lookAhead.y, clamp(vel.y * cScale * 0.35, -2.5, 2.5), 5.5, stepDt);
        ctrl.lookAhead.z = expDecay(ctrl.lookAhead.z, vel.z * cScale, 5.5, stepDt);
        desiredFocus.x = bPos.x + ctrl.lookAhead.x;
        desiredFocus.y = Math.max(bounds.radius * 0.5, bPos.y + ctrl.lookAhead.y);
        desiredFocus.z = bPos.z + ctrl.lookAhead.z;
        // Subtle speed FOV sensation (BeamNG / Forza)
        desiredFov = clamp(baseFov + clamp((speed - 6) * 0.22, 0, 8), 25, 100);
      } else if (ctrl.mode === 'arc') {
        // Dual-Anchor Framing (Super Smash Bros / PGA Tour): frames BOTH body.pos AND ground shadow (x, 0, z)
        var groundY = 0;
        var spanY = Math.max(bounds.radius * 2, bPos.y - groundY);
        var midY = (bPos.y + groundY) * 0.52;
        var leadArc = clamp(hSpeed * 0.08, 0, Math.max(2.0, spanY * 0.4));
        var hx = hSpeed > 0.2 ? (vel.x / hSpeed) * leadArc : 0;
        var hz = hSpeed > 0.2 ? (vel.z / hSpeed) * leadArc : 0;
        desiredFocus.x = bPos.x + hx;
        desiredFocus.y = Math.max(bounds.radius, midY);
        desiredFocus.z = bPos.z + hz;

        var groupRadius = Math.max(bounds.radius * 2.2, spanY * 0.58 + bounds.radius);
        var halfSin = Math.sin((baseFov * 0.5) * DEG2RAD);
        var arcDist = (groupRadius / Math.max(0.18, halfSin)) * 1.45;
        desiredDist = clamp(Math.max(ctrl.targetDistance, arcDist), bounds.min, bounds.max);
      } else if (ctrl.mode === 'track') {
        // Broadcast Sideline Tripod: fixed world tripod smoothly tracking object + gentle telephoto zoom
        desiredFocus.x = bPos.x;
        desiredFocus.y = Math.max(bounds.radius * 0.5, bPos.y);
        desiredFocus.z = bPos.z;
        desiredCamPos = ctrl.tripodPos;
        var rangeToBall = Math.hypot(
          bPos.x - ctrl.tripodPos.x,
          bPos.y - ctrl.tripodPos.y,
          bPos.z - ctrl.tripodPos.z
        );
        // Gentle telephoto compression as ball flies downrange so it stays readable against the field
        var teleFactor = clamp(rangeToBall / Math.max(3.5, bounds.radius * 35), 1, 2.35);
        desiredFov = clamp(baseFov / Math.pow(teleFactor, 0.55), 24, baseFov);
      }

      copyVec(ctrl.targetFocus, desiredFocus);

      // 2. CRITICALLY-DAMPED SPRING & EXPONENTIAL INTEGRATOR
      var focusSmooth = ctrl.mode === 'free' ? 0.065 : smoothTime;
      smoothDampVec3(ctrl.focus, desiredFocus, ctrl.focusVel, focusSmooth, Infinity, stepDt);

      // Decouple vertical smoothing slightly during fast ground bounces to filter jitter (John Nesky)
      var angleLambda = ctrl.isDragging ? 26.0 : 12.0;
      ctrl.yaw = wrapAngle(expDecayAngle(ctrl.yaw, ctrl.targetYaw, angleLambda, stepDt));
      ctrl.pitch = clamp(expDecay(ctrl.pitch, ctrl.targetPitch, angleLambda, stepDt), 2 * DEG2RAD, 88 * DEG2RAD);
      ctrl.distance = smoothDampScalar(ctrl.distance, desiredDist, ctrl.distVel, ctrl.mode === 'arc' ? 0.24 : 0.10, Infinity, stepDt);
      ctrl.fov = expDecay(ctrl.fov, desiredFov, 7.5, stepDt);

      // Compute ideal camera world position
      var computedCam = vec3Like(0, 0, 0);
      if (desiredCamPos) {
        copyVec(computedCam, desiredCamPos);
        smoothDampVec3(ctrl.camPos, computedCam, ctrl.camPosVel, 0.14, Infinity, stepDt);
      } else {
        computeSphericalPosition(ctrl.focus, ctrl.yaw, ctrl.pitch, ctrl.distance, computedCam);
        // Smooth camera position subtly during mode blends, tight otherwise to prevent orbit wobble
        if (ctrl.modeBlend < 0.995) {
          ctrl.modeBlend = Math.min(1.0, ctrl.modeBlend + stepDt / 0.34);
          var blendLambda = 10.0 + ctrl.modeBlend * 18.0;
          ctrl.camPos.x = expDecay(ctrl.camPos.x, computedCam.x, blendLambda, stepDt);
          ctrl.camPos.y = expDecay(ctrl.camPos.y, computedCam.y, blendLambda, stepDt);
          ctrl.camPos.z = expDecay(ctrl.camPos.z, computedCam.z, blendLambda, stepDt);
        } else {
          copyVec(ctrl.camPos, computedCam);
        }
      }

      // 3. GROUND CLEARANCE & CHAMBER SAFETY SOLVER (Asymmetric collision pull-in)
      var effectiveDist = Math.hypot(
        ctrl.camPos.x - ctrl.focus.x,
        ctrl.camPos.y - ctrl.focus.y,
        ctrl.camPos.z - ctrl.focus.z
      );
      var planes = computeAdaptivePlanes(effectiveDist, world);
      var minGroundClearance = Math.max(0.05, planes.near * 3.0);
      if (ctrl.camPos.y < minGroundClearance) {
        ctrl.camPos.y = minGroundClearance;
      }

      updateBasis(ctrl.camPos, ctrl.focus);

      // Determine whether camera is still actively settling (fixes paused 1-frame freeze bug!)
      var focusErrSq = distSqVec(ctrl.focus, desiredFocus);
      var velSq = ctrl.focusVel.x * ctrl.focusVel.x + ctrl.focusVel.y * ctrl.focusVel.y + ctrl.focusVel.z * ctrl.focusVel.z;
      var yawErr = Math.abs(shortestAngleDelta(ctrl.yaw, ctrl.targetYaw));
      var pitchErr = Math.abs(ctrl.pitch - ctrl.targetPitch);
      var distErr = Math.abs(ctrl.distance - desiredDist);
      var fovErr = Math.abs(ctrl.fov - desiredFov);
      ctrl.settling = (
        focusErrSq > 1e-6 ||
        velSq > 1e-5 ||
        yawErr > 1e-4 ||
        pitchErr > 1e-4 ||
        distErr > 1e-3 ||
        fovErr > 0.02 ||
        ctrl.modeBlend < 0.995
      );

      return {
        camPos: ctrl.camPos,
        focus: ctrl.focus,
        fov: ctrl.fov,
        near: planes.near,
        far: planes.far,
        distance: effectiveDist,
        yaw: ctrl.yaw,
        pitch: ctrl.pitch,
        settling: ctrl.settling
      };
    }

    ctrl.setMode = setMode;
    ctrl.frameObject = frameObject;
    ctrl.snapView = snapView;
    ctrl.orbit = orbit;
    ctrl.zoom = zoom;
    ctrl.pan = pan;
    ctrl.applyFlyKeys = applyFlyKeys;
    ctrl.snap = snap;
    ctrl.update = update;
    return ctrl;
  }

  return {
    MODES: MODES,
    MODE_LABELS: MODE_LABELS,
    clamp: clamp,
    wrapAngle: wrapAngle,
    shortestAngleDelta: shortestAngleDelta,
    expDecay: expDecay,
    expDecayAngle: expDecayAngle,
    smoothDampScalar: smoothDampScalar,
    smoothDampVec3: smoothDampVec3,
    computeObjectBoundingRadius: computeObjectBoundingRadius,
    computeZoomBounds: computeZoomBounds,
    computeIdealFramingDistance: computeIdealFramingDistance,
    applyLogZoom: applyLogZoom,
    computeMetersPerPixel: computeMetersPerPixel,
    computeScaleBarSpec: computeScaleBarSpec,
    computeActiveGridStep: computeActiveGridStep,
    computeAdaptivePlanes: computeAdaptivePlanes,
    formatMetricLength: formatMetricLength,
    createController: createController
  };
}));
