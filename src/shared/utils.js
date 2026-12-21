(function (root) {
  'use strict';

  /**
   * Clamp a numeric value into [min, max].
   * Non-finite inputs fall back to min.
   */
  function clamp(value, min, max) {
    var lo = min;
    var hi = max;
    if (lo > hi) {
      lo = max;
      hi = min;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return lo;
    }
    return value < lo ? lo : (value > hi ? hi : value);
  }

  /**
   * Deep clone values cleanly using structuredClone when available,
   * falling back to recursive cloning for plain objects, arrays, Dates, and TypedArrays.
   */
  function deepClone(value) {
    if (value === null || typeof value !== 'object') {
      return value;
    }
    if (typeof globalThis.structuredClone === 'function') {
      try {
        return globalThis.structuredClone(value);
      } catch (_err) {
        // Fallback for objects containing non-cloneable properties (e.g., functions)
      }
    }
    if (value instanceof Date) {
      return new Date(value.getTime());
    }
    if (ArrayBuffer.isView(value)) {
      if (value instanceof DataView) {
        return new DataView(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
      }
      return new value.constructor(value);
    }
    if (value instanceof ArrayBuffer) {
      return value.slice(0);
    }
    if (Array.isArray(value)) {
      var arr = new Array(value.length);
      for (var i = 0; i < value.length; i++) {
        arr[i] = deepClone(value[i]);
      }
      return arr;
    }
    if (value instanceof Set) {
      var s = new Set();
      value.forEach(function (v) { s.add(deepClone(v)); });
      return s;
    }
    if (value instanceof Map) {
      var m = new Map();
      value.forEach(function (v, k) { m.set(deepClone(k), deepClone(v)); });
      return m;
    }
    var out = {};
    var keys = Object.keys(value);
    for (var j = 0; j < keys.length; j++) {
      var key = keys[j];
      var prop = value[key];
      if (typeof prop !== 'function') {
        out[key] = deepClone(prop);
      }
    }
    return out;
  }

  /**
   * Convert snake_case, kebab-case, or camelCase identifiers to Title Case.
   */
  function titleize(input) {
    if (input === null || input === undefined) {
      return '';
    }
    var normalized = String(input)
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .trim();
    if (!normalized) {
      return '';
    }
    return normalized
      .split(/\s+/)
      .map(function (word) {
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      })
      .join(' ');
  }

  /**
   * Serialize a CSV cell per RFC 4180 with spreadsheet formula-injection neutralization
   * for leading =, +, -, @, \t, or \r characters.
   */
  function csvCell(value) {
    if (value === null || value === undefined) {
      return '';
    }
    if (typeof value === 'number') {
      return Number.isFinite(value) ? String(value) : '';
    }
    var str = String(value);
    if (/^[=+\-@\t\r]/.test(str)) {
      str = "'" + str;
    }
    if (/[",\r\n]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  /**
   * Resolve asset paths consistently from root (/) or /pages/* routes.
   */
  function assetUrl(name) {
    var cleanName = String(name || '').replace(/^\/+/, '');
    var base = '';
    if (typeof globalThis.WINDSIM_ASSETS_BASE === 'string' && globalThis.WINDSIM_ASSETS_BASE) {
      base = globalThis.WINDSIM_ASSETS_BASE;
    } else {
      var pathname = '';
      if (typeof globalThis.location === 'object' && globalThis.location && typeof globalThis.location.pathname === 'string') {
        pathname = globalThis.location.pathname;
      }
      base = pathname.indexOf('/pages/') !== -1 ? '../assets/' : './assets/';
    }
    if (base.charAt(base.length - 1) !== '/') {
      base += '/';
    }
    return base + cleanName;
  }

  /**
   * Safe localStorage wrapper that swallows QuotaExceededError / SecurityError.
   */
  var safeStorage = {
    get: function (key, fallback) {
      var def = arguments.length > 1 ? fallback : null;
      try {
        if (typeof globalThis.localStorage === 'undefined') {
          return def;
        }
        var raw = globalThis.localStorage.getItem(String(key));
        return raw === null ? def : raw;
      } catch (_err) {
        return def;
      }
    },
    set: function (key, value) {
      try {
        if (typeof globalThis.localStorage === 'undefined') {
          return false;
        }
        globalThis.localStorage.setItem(String(key), String(value));
        return true;
      } catch (_err) {
        return false;
      }
    },
    remove: function (key) {
      try {
        if (typeof globalThis.localStorage === 'undefined') {
          return false;
        }
        globalThis.localStorage.removeItem(String(key));
        return true;
      } catch (_err) {
        return false;
      }
    }
  };

  /**
   * Display a non-blocking, accessible live-region toast notification.
   */
  function showToast(message, type, durationMs) {
    if (typeof document === 'undefined' || !document.body) {
      return null;
    }
    var kind = type || 'info';
    var ttl = typeof durationMs === 'number' && durationMs >= 0 ? durationMs : 3600;

    var region = document.getElementById('ws-toast-region');
    if (!region) {
      region = document.createElement('div');
      region.id = 'ws-toast-region';
      region.className = 'ws-toast-region';
      region.setAttribute('role', 'region');
      region.setAttribute('aria-label', 'Notifications');
      region.setAttribute('aria-live', 'polite');
      document.body.appendChild(region);
    }

    while (region.children.length >= 4) {
      region.removeChild(region.firstElementChild);
    }

    var toast = document.createElement('div');
    toast.className = 'ws-toast ws-toast--' + String(kind).replace(/[^a-z0-9_-]/gi, '');
    toast.setAttribute('role', kind === 'err' || kind === 'error' ? 'alert' : 'status');

    var text = document.createElement('span');
    text.textContent = String(message || '');
    toast.appendChild(text);

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ws-toast-close';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    closeBtn.textContent = '×';
    toast.appendChild(closeBtn);

    var timerId = null;
    function dismiss() {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    }

    closeBtn.addEventListener('click', dismiss);
    region.appendChild(toast);

    if (ttl > 0) {
      timerId = setTimeout(dismiss, ttl);
    }
    return toast;
  }

  /**
   * Standard cancellable debounce utility.
   */
  function debounce(fn, waitMs) {
    var delay = typeof waitMs === 'number' && waitMs >= 0 ? waitMs : 150;
    var timer = null;
    function debounced() {
      var ctx = this;
      var args = arguments;
      if (timer !== null) {
        clearTimeout(timer);
      }
      timer = setTimeout(function () {
        timer = null;
        fn.apply(ctx, args);
      }, delay);
    }
    debounced.cancel = function () {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    return debounced;
  }

  var api = {
    clamp: clamp,
    deepClone: deepClone,
    titleize: titleize,
    csvCell: csvCell,
    assetUrl: assetUrl,
    safeStorage: safeStorage,
    showToast: showToast,
    debounce: debounce
  };

  root.WindSimUtils = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self));
