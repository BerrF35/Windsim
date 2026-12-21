(function (root) {
  'use strict';

  var CELL_W = 56;
  var CELL_H = 28;
  var SKEW_X = -0.62;
  var SKEW_Y = 0.16;
  var SCALE = 0.82;
  var FADE_MS = 900;

  function prefersReducedMotion() {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  function createGridController(panel) {
    var bg = panel.querySelector('.panel-bg');
    if (!bg) return null;

    var canvas = bg.querySelector('canvas.entry-grid-canvas');
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.className = 'entry-grid-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      bg.appendChild(canvas);
    }

    var ctx = canvas.getContext('2d');
    if (!ctx) return null;

    var isLeft = panel.classList.contains('panel-left');
    var width = 0;
    var height = 0;
    var dpr = 1;
    var rafId = null;
    var activeCells = new Map();

    // Inverse 2x2 transform matrix for mapping pointer (px, py) -> skewed grid (gx, gy)
    // Forward transform from grid center:
    //   x' = SCALE * (gx + SKEW_X * gy) + width * 0.5
    //   y' = SCALE * (SKEW_Y * gx + gy) + height * 0.5
    var det = SCALE * SCALE * (1 - SKEW_X * SKEW_Y);

    function screenToCell(px, py) {
      var dx = px - width * 0.5;
      var dy = py - height * 0.5;
      var gx = (SCALE * (dy * -SKEW_X + dx)) / det;
      var gy = (SCALE * (dy - SKEW_Y * dx)) / det;
      return {
        col: Math.floor(gx / CELL_W),
        row: Math.floor(gy / CELL_H)
      };
    }

    function pickHighlight(col, row) {
      if (isLeft) {
        return ((col + row) & 1) === 0
          ? 'rgba(255, 255, 255, 0.22)'
          : 'rgba(255, 243, 238, 0.16)';
      }
      var idx = Math.abs(col * 3 + row) % 3;
      if (idx === 0) return 'rgba(196, 69, 43, 0.12)';
      if (idx === 1) return 'rgba(232, 113, 90, 0.10)';
      return 'rgba(24, 20, 18, 0.06)';
    }

    function resize() {
      var rect = bg.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      drawFrame(performance.now());
    }

    function drawFrame(now) {
      rafId = null;
      if (!width || !height) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // Apply skewed engineering grid transform centered on the panel
      ctx.save();
      ctx.translate(width * 0.5, height * 0.5);
      ctx.transform(SCALE, SCALE * SKEW_Y, SCALE * SKEW_X, SCALE, 0, 0);

      // Compute visible grid bounds by transforming the 4 viewport corners
      var corners = [
        screenToCell(0, 0),
        screenToCell(width, 0),
        screenToCell(0, height),
        screenToCell(width, height)
      ];
      var minCol = corners[0].col;
      var maxCol = corners[0].col;
      var minRow = corners[0].row;
      var maxRow = corners[0].row;
      for (var c = 1; c < corners.length; c++) {
        if (corners[c].col < minCol) minCol = corners[c].col;
        if (corners[c].col > maxCol) maxCol = corners[c].col;
        if (corners[c].row < minRow) minRow = corners[c].row;
        if (corners[c].row > maxRow) maxRow = corners[c].row;
      }
      minCol -= 1;
      maxCol += 1;
      minRow -= 1;
      maxRow += 1;

      // Active pointer cell highlights
      var stillAnimating = false;
      if (activeCells.size > 0 && !prefersReducedMotion() && !document.hidden) {
        activeCells.forEach(function (entry, key) {
          var age = now - entry.ts;
          if (age >= FADE_MS) {
            activeCells.delete(key);
            return;
          }
          var alpha = 1 - age / FADE_MS;
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.fillStyle = entry.color;
          ctx.fillRect(entry.col * CELL_W, entry.row * CELL_H, CELL_W, CELL_H);
          ctx.restore();
          stillAnimating = true;
        });
      } else if (activeCells.size > 0) {
        activeCells.clear();
      }

      // Grid hairlines
      ctx.strokeStyle = isLeft ? 'rgba(255, 255, 255, 0.14)' : 'rgba(24, 20, 18, 0.065)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      var xStart = minCol * CELL_W;
      var xEnd = (maxCol + 1) * CELL_W;
      var yStart = minRow * CELL_H;
      var yEnd = (maxRow + 1) * CELL_H;

      for (var col = minCol; col <= maxCol + 1; col++) {
        var x = col * CELL_W;
        ctx.moveTo(x, yStart);
        ctx.lineTo(x, yEnd);
      }
      for (var row = minRow; row <= maxRow + 1; row++) {
        var y = row * CELL_H;
        ctx.moveTo(xStart, y);
        ctx.lineTo(xEnd, y);
      }
      ctx.stroke();

      // Subtle cross-ticks on alternating grid intersections
      ctx.strokeStyle = isLeft ? 'rgba(255, 255, 255, 0.24)' : 'rgba(196, 69, 43, 0.18)';
      ctx.beginPath();
      for (var tc = minCol; tc <= maxCol; tc++) {
        if ((tc & 1) !== 0) continue;
        for (var tr = minRow; tr <= maxRow; tr++) {
          if ((tr & 1) !== 0) continue;
          var cx = tc * CELL_W;
          var cy = tr * CELL_H;
          ctx.moveTo(cx - 4, cy);
          ctx.lineTo(cx + 4, cy);
          ctx.moveTo(cx, cy - 4);
          ctx.lineTo(cx, cy + 4);
        }
      }
      ctx.stroke();
      ctx.restore();

      // Subtle laminar contour curves on the CFD right panel
      if (!isLeft) {
        ctx.save();
        ctx.strokeStyle = 'rgba(196, 69, 43, 0.14)';
        ctx.lineWidth = 1.2;
        var lanes = 5;
        for (var l = 0; l < lanes; l++) {
          var baseY = height * (0.18 + l * 0.16);
          var amp = 14 + (l % 2) * 8;
          ctx.beginPath();
          ctx.moveTo(0, baseY);
          ctx.bezierCurveTo(
            width * 0.3,
            baseY - amp,
            width * 0.65,
            baseY + amp,
            width,
            baseY - amp * 0.4
          );
          ctx.stroke();
        }
        ctx.restore();
      }

      if (stillAnimating) {
        scheduleDraw();
      }
    }

    function scheduleDraw() {
      if (rafId !== null || document.hidden) return;
      rafId = requestAnimationFrame(drawFrame);
    }

    function onPointerMove(e) {
      if (prefersReducedMotion() || document.hidden) return;
      if (e.pointerType === 'touch') return;
      var rect = bg.getBoundingClientRect();
      var cell = screenToCell(e.clientX - rect.left, e.clientY - rect.top);
      var key = cell.col + ':' + cell.row;
      activeCells.set(key, {
        col: cell.col,
        row: cell.row,
        color: pickHighlight(cell.col, cell.row),
        ts: performance.now()
      });
      if (activeCells.size > 48) {
        var firstKey = activeCells.keys().next().value;
        activeCells.delete(firstKey);
      }
      scheduleDraw();
    }

    panel.addEventListener('pointermove', onPointerMove, { passive: true });
    panel.addEventListener('pointerleave', function () {
      if (activeCells.size > 0) scheduleDraw();
    }, { passive: true });

    return {
      resize: resize,
      redrawStatic: function () {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        activeCells.clear();
        drawFrame(performance.now());
      },
      pause: function () {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      }
    };
  }

  function getPanelOrigin(panel, event) {
    var rect = panel.getBoundingClientRect();
    var isKeyboardOrSynthetic =
      !event ||
      event.type === 'keydown' ||
      event.detail === 0 ||
      (event.clientX === 0 && event.clientY === 0);

    if (isKeyboardOrSynthetic) {
      return {
        x: rect.left + rect.width * 0.5,
        y: rect.top + rect.height * 0.5
      };
    }

    return {
      x: event.clientX,
      y: event.clientY
    };
  }

  function launchPanel(panel, event) {
    var href = panel.getAttribute('href');
    if (!href) return;

    var theme =
      panel.getAttribute('data-transition-theme') ||
      (panel.classList.contains('panel-left') ? 'orange' : 'light');

    var origin = getPanelOrigin(panel, event);

    if (root.WindSimTransition && typeof root.WindSimTransition.trigger === 'function') {
      root.WindSimTransition.trigger(origin.x, origin.y, theme, href);
    } else {
      window.location.href = href;
    }
  }

  function initEntryLauncher() {
    var panels = Array.prototype.slice.call(document.querySelectorAll('.panel[href]'));
    if (!panels.length) return;

    var controllers = panels
      .map(function (panel) {
        return createGridController(panel);
      })
      .filter(Boolean);

    function resizeAll() {
      for (var i = 0; i < controllers.length; i++) {
        controllers[i].resize();
      }
    }

    resizeAll();

    var resizeTimer = null;
    window.addEventListener('resize', function () {
      if (resizeTimer !== null) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(resizeAll, 60);
    });

    if (typeof ResizeObserver === 'function') {
      var split = document.getElementById('landing-split');
      if (split) {
        var ro = new ResizeObserver(function () {
          resizeAll();
        });
        for (var p = 0; p < panels.length; p++) {
          ro.observe(panels[p]);
        }
      }
    }

    document.addEventListener('visibilitychange', function () {
      for (var i = 0; i < controllers.length; i++) {
        if (document.hidden) {
          controllers[i].pause();
        } else {
          controllers[i].redrawStatic();
        }
      }
    });

    panels.forEach(function (panel) {
      panel.addEventListener('click', function (e) {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) {
          return;
        }
        e.preventDefault();
        launchPanel(panel, e);
      });

      panel.addEventListener('keydown', function (e) {
        if (e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          launchPanel(panel, e);
        }
      });
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initEntryLauncher, { once: true });
    } else {
      initEntryLauncher();
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self));
