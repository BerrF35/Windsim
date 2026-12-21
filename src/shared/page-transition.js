(function (root) {
  'use strict';

  var STORAGE_X = 'windsim_transition_x';
  var STORAGE_Y = 'windsim_transition_y';
  var STORAGE_COLOR = 'windsim_transition_color';

  var DEFAULT_DURATION_MS = 420;

  var VERTEX_SRC = [
    'attribute vec2 aPos;',
    'void main(void) {',
    '  gl_Position = vec4(aPos, 0.0, 1.0);',
    '}'
  ].join('\n');

  var FRAGMENT_SRC = [
    'precision highp float;',
    'uniform vec2 uResolution;',
    'uniform vec2 uOrigin;',
    'uniform float uRadius;',
    'uniform float uMode;',
    'uniform vec3 uFillColor;',
    'uniform vec3 uRimColor;',
    'void main(void) {',
    '  float minDim = max(min(uResolution.x, uResolution.y), 1.0);',
    '  vec2 uv = (gl_FragCoord.xy * 2.0 - uResolution) / minDim;',
    '  vec2 m = (uOrigin * 2.0 - uResolution) / minDim;',
    '  float dist = length(uv - m);',
    '  float edge = 0.015;',
    '  float mask = uMode < 1.5',
    '    ? smoothstep(uRadius + edge, uRadius - edge, dist)',
    '    : smoothstep(uRadius - edge, uRadius + edge, dist);',
    '  float ring = clamp(0.004 / max(abs(dist - uRadius), 5e-4), 0.0, 1.0) * 0.55;',
    '  vec3 col = mix(uRimColor, uFillColor, mask);',
    '  float alpha = clamp(max(mask, ring), 0.0, 1.0);',
    '  gl_FragColor = vec4(col, alpha);',
    '}'
  ].join('\n');

  var activeState = null;

  function prefersReducedMotion() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function resolveTheme(theme) {
    if (theme === 'orange' || theme === 'coral') {
      return {
        key: 'orange',
        cssFill: '#CC4B30',
        fill: [0.800, 0.294, 0.188],
        rim: [0.910, 0.443, 0.353]
      };
    }
    return {
      key: 'light',
      cssFill: '#FFFFFF',
      fill: [1.0, 1.0, 1.0],
      rim: [0.769, 0.271, 0.169]
    };
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function computeMaxRadius(x, y, width, height) {
    var minDim = Math.max(Math.min(width, height), 1);
    var dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    var rx = width * dpr;
    var ry = height * dpr;
    var ox = x * dpr;
    var oy = (height - y) * dpr;

    function normDist(px, py) {
      var ux = (px * 2 - rx) / (minDim * dpr);
      var uy = (py * 2 - ry) / (minDim * dpr);
      var mx = (ox * 2 - rx) / (minDim * dpr);
      var my = (oy * 2 - ry) / (minDim * dpr);
      return Math.hypot(ux - mx, uy - my);
    }

    return Math.max(
      normDist(0, 0),
      normDist(rx, 0),
      normDist(0, ry),
      normDist(rx, ry)
    ) + 0.16;
  }

  function cleanup() {
    if (!activeState) {
      return;
    }
    var st = activeState;
    activeState = null;

    if (st.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(st.rafId);
    }
    if (st.resizeHandler && typeof window !== 'undefined') {
      window.removeEventListener('resize', st.resizeHandler);
    }
    if (st.gl) {
      var gl = st.gl;
      if (st.buffer) gl.deleteBuffer(st.buffer);
      if (st.program) gl.deleteProgram(st.program);
      if (st.vShader) gl.deleteShader(st.vShader);
      if (st.fShader) gl.deleteShader(st.fShader);
    }
    if (st.canvas && st.canvas.parentNode) {
      st.canvas.parentNode.removeChild(st.canvas);
    }
    if (st.fallbackEl && st.fallbackEl.parentNode) {
      st.fallbackEl.parentNode.removeChild(st.fallbackEl);
    }
  }

  function compileShader(gl, type, source) {
    var shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function initWebGL(canvas) {
    var gl = null;
    try {
      gl = canvas.getContext('webgl', {
        alpha: true,
        antialias: true,
        depth: false,
        stencil: false,
        premultipliedAlpha: false
      }) || canvas.getContext('experimental-webgl', {
        alpha: true,
        antialias: true,
        premultipliedAlpha: false
      });
    } catch (_err) {
      gl = null;
    }
    if (!gl) return null;

    var vShader = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SRC);
    var fShader = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SRC);
    if (!vShader || !fShader) {
      if (vShader) gl.deleteShader(vShader);
      if (fShader) gl.deleteShader(fShader);
      return null;
    }

    var program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vShader);
      gl.deleteShader(fShader);
      return null;
    }
    gl.attachShader(program, vShader);
    gl.attachShader(program, fShader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      gl.deleteShader(vShader);
      gl.deleteShader(fShader);
      return null;
    }

    var buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );

    var aPos = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    gl.useProgram(program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);

    return {
      gl: gl,
      program: program,
      vShader: vShader,
      fShader: fShader,
      buffer: buffer,
      uniforms: {
        resolution: gl.getUniformLocation(program, 'uResolution'),
        origin: gl.getUniformLocation(program, 'uOrigin'),
        radius: gl.getUniformLocation(program, 'uRadius'),
        mode: gl.getUniformLocation(program, 'uMode'),
        fillColor: gl.getUniformLocation(program, 'uFillColor'),
        rimColor: gl.getUniformLocation(program, 'uRimColor')
      }
    };
  }

  function createOverlayCanvas(interactive) {
    var canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.position = 'fixed';
    canvas.style.inset = '0';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.zIndex = 'var(--ws-z-transition, 50)';
    canvas.style.pointerEvents = interactive ? 'auto' : 'none';
    document.body.appendChild(canvas);
    return canvas;
  }

  function runCssFallback(x, y, palette, mode, durationMs, onComplete) {
    var el = document.createElement('div');
    el.setAttribute('aria-hidden', 'true');
    el.style.position = 'fixed';
    el.style.inset = '0';
    el.style.zIndex = 'var(--ws-z-transition, 50)';
    el.style.pointerEvents = mode < 1.5 ? 'auto' : 'none';
    el.style.backgroundColor = palette.cssFill;

    var maxPx = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    ) + 24;

    if (mode < 1.5) {
      el.style.clipPath = 'circle(0px at ' + x + 'px ' + y + 'px)';
    } else {
      el.style.opacity = '1';
    }
    document.body.appendChild(el);

    activeState = { rafId: null, fallbackEl: el };

    var start = null;
    function step(now) {
      if (!activeState || activeState.fallbackEl !== el) return;
      if (start === null) start = now;
      var t = Math.min(1, (now - start) / durationMs);
      var eased = easeInOutCubic(t);
      if (mode < 1.5) {
        el.style.clipPath = 'circle(' + (eased * maxPx).toFixed(1) + 'px at ' + x + 'px ' + y + 'px)';
      } else {
        el.style.opacity = String(1 - eased);
      }
      if (t < 1) {
        activeState.rafId = requestAnimationFrame(step);
      } else {
        onComplete();
      }
    }

    activeState.rafId = requestAnimationFrame(step);
  }

  function runTransition(x, y, theme, mode, durationMs, keepOnComplete, onComplete) {
    cleanup();
    if (typeof document === 'undefined' || !document.body) {
      onComplete();
      return;
    }

    var palette = resolveTheme(theme);
    var width = window.innerWidth || 1;
    var height = window.innerHeight || 1;
    var originX = Number.isFinite(x) ? x : width * 0.5;
    var originY = Number.isFinite(y) ? y : height * 0.5;

    var canvas = createOverlayCanvas(mode < 1.5);
    var glCtx = initWebGL(canvas);

    if (!glCtx) {
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      runCssFallback(originX, originY, palette, mode, durationMs, function () {
        if (!keepOnComplete) cleanup();
        onComplete();
      });
      return;
    }

    var gl = glCtx.gl;
    var uniforms = glCtx.uniforms;
    var dpr = window.devicePixelRatio || 1;

    function syncSize() {
      width = window.innerWidth || 1;
      height = window.innerHeight || 1;
      dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      gl.viewport(0, 0, canvas.width, canvas.height);
    }

    syncSize();
    var maxRadius = computeMaxRadius(originX, originY, width, height);

    activeState = {
      rafId: null,
      canvas: canvas,
      gl: gl,
      program: glCtx.program,
      vShader: glCtx.vShader,
      fShader: glCtx.fShader,
      buffer: glCtx.buffer,
      resizeHandler: syncSize
    };
    window.addEventListener('resize', syncSize);

    gl.uniform1f(uniforms.mode, mode);
    gl.uniform3f(uniforms.fillColor, palette.fill[0], palette.fill[1], palette.fill[2]);
    gl.uniform3f(uniforms.rimColor, palette.rim[0], palette.rim[1], palette.rim[2]);

    var start = null;
    function frame(now) {
      if (!activeState || activeState.canvas !== canvas) return;
      if (start === null) start = now;
      var t = Math.min(1, (now - start) / durationMs);
      var radius = easeInOutCubic(t) * maxRadius;

      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
      gl.uniform2f(uniforms.origin, originX * dpr, (height - originY) * dpr);
      gl.uniform1f(uniforms.radius, radius);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      if (t < 1) {
        activeState.rafId = requestAnimationFrame(frame);
      } else {
        if (!keepOnComplete) {
          cleanup();
        }
        onComplete();
      }
    }

    activeState.rafId = requestAnimationFrame(frame);
  }

  /**
   * Trigger an exit radial portal transition and navigate to targetUrl.
   */
  function trigger(x, y, theme, targetUrl, options) {
    var opts = options || {};
    var durationMs = typeof opts.durationMs === 'number' ? opts.durationMs : DEFAULT_DURATION_MS;
    var palette = resolveTheme(theme);

    if (prefersReducedMotion() || typeof document === 'undefined' || !document.body) {
      if (targetUrl && typeof window !== 'undefined') {
        window.location.href = targetUrl;
      }
      return Promise.resolve();
    }

    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(STORAGE_X, String(x));
        sessionStorage.setItem(STORAGE_Y, String(y));
        sessionStorage.setItem(STORAGE_COLOR, palette.key);
      }
    } catch (_err) {
      // Ignore restricted sessionStorage
    }

    return new Promise(function (resolve) {
      runTransition(x, y, palette.key, 1.0, durationMs, true, function () {
        if (targetUrl && typeof window !== 'undefined') {
          window.location.href = targetUrl;
        }
        resolve();
      });
    });
  }

  /**
   * Play the arrival reveal on destination lab pages if transition state exists.
   * Immediately clears sessionStorage keys on read.
   */
  function playArrival(options) {
    var rawX = null;
    var rawY = null;
    var rawColor = null;

    try {
      if (typeof sessionStorage !== 'undefined') {
        rawX = sessionStorage.getItem(STORAGE_X);
        rawY = sessionStorage.getItem(STORAGE_Y);
        rawColor = sessionStorage.getItem(STORAGE_COLOR);
        sessionStorage.removeItem(STORAGE_X);
        sessionStorage.removeItem(STORAGE_Y);
        sessionStorage.removeItem(STORAGE_COLOR);
      }
    } catch (_err) {
      return Promise.resolve(false);
    }

    if (rawX === null || rawY === null || !rawColor) {
      return Promise.resolve(false);
    }
    if (prefersReducedMotion() || typeof document === 'undefined' || !document.body) {
      return Promise.resolve(false);
    }

    var x = Number(rawX);
    var y = Number(rawY);
    var opts = options || {};
    var durationMs = typeof opts.durationMs === 'number' ? opts.durationMs : DEFAULT_DURATION_MS;

    return new Promise(function (resolve) {
      runTransition(x, y, rawColor, 2.0, durationMs, false, function () {
        resolve(true);
      });
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        playArrival();
      }, { once: true });
    } else if (document.body) {
      playArrival();
    }
  }

  var api = {
    trigger: trigger,
    playArrival: playArrival,
    cleanup: cleanup,
    STORAGE_KEYS: {
      x: STORAGE_X,
      y: STORAGE_Y,
      color: STORAGE_COLOR
    }
  };

  root.WindSimTransition = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self));
