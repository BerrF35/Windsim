/**
 * WindSim v3.0 — Publication-Grade HiDPI Engineering Chart Renderers
 *
 * Crisp architectural scientific plotting (white ground, hairline grid, JetBrains Mono
 * tabular-nums labels, WindSim terracotta + cobalt series, zero clutter):
 *   - Convergence Residuals (log10 continuity + u_x, u_y, u_z) & Windowed Cd/Cl
 *   - Surface Pressure Cp(x/c) & Skin-Friction Cf(x/c) (XFOIL / Ansys inverted -Cp axis!)
 *   - Downstream Wake Velocity-Deficit u_x(y)/U_inf & Total Pressure Cpt(y)
 *   - Unsteady Vortex Shedding Strouhal FFT Power Spectrum
 *   - Parametric AoA / Yaw Polar Plot (CL, CD, L/D)
 */

function prepCanvas(canvas) {
  if (!canvas) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(180, Math.round(rect.width || canvas.width || 300));
  const h = Math.max(96, Math.round(rect.height || canvas.height || 140));
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  return { ctx, w, h };
}

function drawAxesFrame(ctx, pad, plotW, plotH, xLabel, yLabel, yTicks, xTicks) {
  ctx.strokeStyle = '#E5E7EB';
  ctx.lineWidth = 1;
  ctx.font = '500 9.5px "JetBrains Mono", monospace';
  ctx.fillStyle = '#5C534E';

  // Horizontal grid + Y ticks
  for (const t of yTicks) {
    const y = pad.t + (1 - t.pos) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(pad.l + plotW, y);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(t.label, pad.l - 5, y);
  }

  // Vertical grid + X ticks
  for (const t of xTicks) {
    const x = pad.l + t.pos * plotW;
    ctx.beginPath();
    ctx.moveTo(x, pad.t);
    ctx.lineTo(x, pad.t + plotH);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(t.label, x, pad.t + plotH + 4);
  }

  // Crisp outer frame
  ctx.strokeStyle = '#C9CDD4';
  ctx.strokeRect(pad.l, pad.t, plotW, plotH);

  // Axis captions
  ctx.fillStyle = '#4A433F';
  ctx.font = '600 9.5px "Barlow", sans-serif';
  if (xLabel) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(xLabel, pad.l + plotW * 0.5, pad.t + plotH + 25);
  }
  if (yLabel) {
    ctx.save();
    ctx.translate(10, pad.t + plotH * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();
  }
}

export function renderConvergenceChart(canvas, history, mode = 'residuals') {
  const prep = prepCanvas(canvas);
  if (!prep) return;
  const { ctx, w, h } = prep;
  const pad = { l: 42, r: 10, t: 18, b: 28 };
  const plotW = w - pad.l - pad.r;
  const plotH = h - pad.t - pad.b;

  if (!history || history.length < 2) {
    ctx.fillStyle = '#5C534E';
    ctx.font = '500 11px "Barlow", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Run solver to monitor live residuals & force convergence', w * 0.5, h * 0.5);
    return;
  }

  const it0 = history[0].iteration;
  const it1 = Math.max(it0 + 1, history[history.length - 1].iteration);
  const xTicks = [
    { pos: 0, label: String(it0) },
    { pos: 0.5, label: String(Math.round(0.5 * (it0 + it1))) },
    { pos: 1, label: String(it1) }
  ];

  if (mode === 'residuals') {
    const minLog = -6;
    const maxLog = -1;
    const yTicks = [
      { pos: 0, label: '1e-6' },
      { pos: 0.4, label: '1e-4' },
      { pos: 0.8, label: '1e-2' },
      { pos: 1, label: '1e-1' }
    ];
    drawAxesFrame(ctx, pad, plotW, plotH, 'Iteration', 'log₁₀ Res', yTicks, xTicks);

    // 1e-4 target convergence reference line
    const yTarget = pad.t + (1 - (-4 - minLog) / (maxLog - minLog)) * plotH;
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = '#15803D';
    ctx.beginPath();
    ctx.moveTo(pad.l, yTarget);
    ctx.lineTo(pad.l + plotW, yTarget);
    ctx.stroke();
    ctx.restore();

    const series = [
      { key: 'continuity', color: '#C4452B', label: 'ρ' },
      { key: 'ux', color: '#0284C7', label: 'Ux' },
      { key: 'uy', color: '#059669', label: 'Uy' },
      { key: 'uz', color: '#7C3AED', label: 'Uz' }
    ];

    for (const s of series) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i < history.length; i++) {
        const val = Math.max(1e-7, history[i].residuals[s.key] || 1e-7);
        const lv = Math.max(minLog, Math.min(maxLog, Math.log10(val)));
        const x = pad.l + ((history[i].iteration - it0) / (it1 - it0)) * plotW;
        const y = pad.t + (1 - (lv - minLog) / (maxLog - minLog)) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Compact legend at top-right
    let lx = pad.l + plotW;
    ctx.font = '600 9.5px "JetBrains Mono", monospace';
    ctx.textBaseline = 'top';
    for (let i = series.length - 1; i >= 0; i--) {
      const s = series[i];
      ctx.fillStyle = s.color;
      ctx.textAlign = 'right';
      ctx.fillText(s.label, lx, 3);
      lx -= ctx.measureText(s.label).width + 10;
    }
  } else {
    // Force coefficients Cd & Cl with running-mean window band
    let lo = Infinity, hi = -Infinity;
    for (const hItem of history) {
      if (Number.isFinite(hItem.cd)) { lo = Math.min(lo, hItem.cd); hi = Math.max(hi, hItem.cd); }
      if (Number.isFinite(hItem.cl)) { lo = Math.min(lo, hItem.cl); hi = Math.max(hi, hItem.cl); }
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = -0.5; hi = 1.5; }
    const span = Math.max(0.2, hi - lo);
    lo -= span * 0.12;
    hi += span * 0.12;
    const yTicks = [
      { pos: 0, label: lo.toFixed(2) },
      { pos: 0.5, label: (0.5 * (lo + hi)).toFixed(2) },
      { pos: 1, label: hi.toFixed(2) }
    ];
    drawAxesFrame(ctx, pad, plotW, plotH, 'Iteration', 'Coeff', yTicks, xTicks);

    // Draw Cd (terracotta) and Cl (cobalt)
    const drawCurve = (getter, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      for (let i = 0; i < history.length; i++) {
        const v = getter(history[i]);
        const x = pad.l + ((history[i].iteration - it0) / (it1 - it0)) * plotW;
        const y = pad.t + (1 - (v - lo) / (hi - lo)) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    drawCurve((d) => d.cd, '#C4452B');
    drawCurve((d) => d.cl, '#0284C7');

    ctx.font = '600 9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0284C7';
    ctx.fillText('Cl', pad.l + plotW, 3);
    ctx.fillStyle = '#C4452B';
    ctx.fillText('Cd', pad.l + plotW - 22, 3);
  }
}

export function renderCpCurveChart(canvas, cpProfile) {
  const prep = prepCanvas(canvas);
  if (!prep) return;
  const { ctx, w, h } = prep;
  const pad = { l: 42, r: 10, t: 18, b: 28 };
  const plotW = w - pad.l - pad.r;
  const plotH = h - pad.t - pad.b;

  const upper = cpProfile?.upper || [];
  const lower = cpProfile?.lower || [];
  if (upper.length < 2 && lower.length < 2) {
    ctx.fillStyle = '#5C534E';
    ctx.font = '500 11px "Barlow", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Surface Cp(x/c) populates once flow develops', w * 0.5, h * 0.5);
    return;
  }

  // Standard aerospace convention: -Cp on vertical axis (suction peak upward!)
  let minNegCp = -1.2, maxNegCp = 1.6;
  for (const pt of [...upper, ...lower]) {
    minNegCp = Math.min(minNegCp, -pt.cp - 0.15);
    maxNegCp = Math.max(maxNegCp, -pt.cp + 0.15);
  }
  minNegCp = Math.max(-2.5, minNegCp);
  maxNegCp = Math.min(6.0, maxNegCp);

  const yTicks = [
    { pos: 0, label: (-minNegCp).toFixed(1) },
    { pos: (0 - minNegCp) / (maxNegCp - minNegCp), label: '0.0' },
    { pos: 1, label: (-maxNegCp).toFixed(1) }
  ];
  const xTicks = [
    { pos: 0, label: '0.0' },
    { pos: 0.5, label: '0.5' },
    { pos: 1, label: '1.0' }
  ];
  drawAxesFrame(ctx, pad, plotW, plotH, 'x / L (Chord)', 'Cp (inv)', yTicks, xTicks);

  // Zero pressure line
  const yZero = pad.t + (1 - (0 - minNegCp) / (maxNegCp - minNegCp)) * plotH;
  ctx.strokeStyle = '#94A3B8';
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(pad.l, yZero);
  ctx.lineTo(pad.l + plotW, yZero);
  ctx.stroke();
  ctx.setLineDash([]);

  const plotSeries = (pts, color) => {
    if (pts.length < 2) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = pad.l + pts[i].xc * plotW;
      const v = Math.max(minNegCp, Math.min(maxNegCp, -pts[i].cp));
      const y = pad.t + (1 - (v - minNegCp) / (maxNegCp - minNegCp)) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  };

  plotSeries(upper, '#C4452B');
  plotSeries(lower, '#0284C7');

  ctx.font = '600 9.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0284C7';
  ctx.fillText('Lower', pad.l + plotW, 3);
  ctx.fillStyle = '#C4452B';
  ctx.fillText('Upper', pad.l + plotW - 40, 3);
}

export function renderWakeRakeChart(canvas, wakeProfile) {
  const prep = prepCanvas(canvas);
  if (!prep) return;
  const { ctx, w, h } = prep;
  const pad = { l: 42, r: 10, t: 18, b: 28 };
  const plotW = w - pad.l - pad.r;
  const plotH = h - pad.t - pad.b;

  const pts = wakeProfile?.points || [];
  if (pts.length < 4) {
    ctx.fillStyle = '#5C534E';
    ctx.font = '500 11px "Barlow", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Downstream wake profile awaits solver snapshot', w * 0.5, h * 0.5);
    return;
  }

  let yMin = pts[0].yRel, yMax = pts[pts.length - 1].yRel;
  const uMin = -0.3, uMax = 1.35;
  const yTicks = [
    { pos: 0, label: yMin.toFixed(1) },
    { pos: 0.5, label: '0.0' },
    { pos: 1, label: yMax.toFixed(1) }
  ];
  const xTicks = [
    { pos: (0 - uMin) / (uMax - uMin), label: '0.0' },
    { pos: (0.5 - uMin) / (uMax - uMin), label: '0.5' },
    { pos: (1.0 - uMin) / (uMax - uMin), label: '1.0' }
  ];
  drawAxesFrame(ctx, pad, plotW, plotH, 'u / U∞ (Wake)', 'y / L', yTicks, xTicks);

  // Reference freestream u/U = 1.0 line
  const xRef = pad.l + ((1.0 - uMin) / (uMax - uMin)) * plotW;
  ctx.strokeStyle = '#94A3B8';
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(xRef, pad.t);
  ctx.lineTo(xRef, pad.t + plotH);
  ctx.stroke();
  ctx.setLineDash([]);

  // Shaded wake velocity deficit region
  ctx.fillStyle = 'rgba(196, 69, 43, 0.14)';
  ctx.beginPath();
  ctx.moveTo(xRef, pad.t + plotH);
  for (let i = 0; i < pts.length; i++) {
    const uClamped = Math.max(uMin, Math.min(uMax, pts[i].uRatio));
    const x = pad.l + ((uClamped - uMin) / (uMax - uMin)) * plotW;
    const y = pad.t + (1 - (pts[i].yRel - yMin) / Math.max(1e-4, yMax - yMin)) * plotH;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(xRef, pad.t);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#C4452B';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const uClamped = Math.max(uMin, Math.min(uMax, pts[i].uRatio));
    const x = pad.l + ((uClamped - uMin) / (uMax - uMin)) * plotW;
    const y = pad.t + (1 - (pts[i].yRel - yMin) / Math.max(1e-4, yMax - yMin)) * plotH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  ctx.font = '600 9.5px "JetBrains Mono", monospace';
  ctx.fillStyle = '#4A433F';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(`x/L = ${(wakeProfile.stationXL || 0.75).toFixed(2)}`, pad.l + plotW, 3);
}

export function renderStrouhalFFTChart(canvas, fft) {
  const prep = prepCanvas(canvas);
  if (!prep) return;
  const { ctx, w, h } = prep;
  const pad = { l: 42, r: 10, t: 18, b: 28 };
  const plotW = w - pad.l - pad.r;
  const plotH = h - pad.t - pad.b;

  if (!fft || !fft.strouhal || fft.strouhal.length < 4) {
    ctx.fillStyle = '#5C534E';
    ctx.font = '500 11px "Barlow", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Need 16+ lift samples for Strouhal vortex FFT', w * 0.5, h * 0.5);
    return;
  }

  const maxSt = 0.8;
  let maxP = 1e-9;
  for (let i = 0; i < fft.strouhal.length; i++) {
    if (fft.strouhal[i] <= maxSt && fft.psd[i] > maxP) maxP = fft.psd[i];
  }

  const yTicks = [
    { pos: 0, label: '0' },
    { pos: 0.5, label: '0.5' },
    { pos: 1, label: '1.0' }
  ];
  const xTicks = [
    { pos: 0, label: '0.0' },
    { pos: 0.25, label: '0.2' },
    { pos: 0.5, label: '0.4' },
    { pos: 1, label: '0.8' }
  ];
  drawAxesFrame(ctx, pad, plotW, plotH, 'Strouhal St = fL/U', 'Norm PSD', yTicks, xTicks);

  ctx.fillStyle = 'rgba(2, 132, 199, 0.16)';
  ctx.strokeStyle = '#0284C7';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  let started = false;
  for (let i = 0; i < fft.strouhal.length; i++) {
    if (fft.strouhal[i] > maxSt) break;
    const x = pad.l + (fft.strouhal[i] / maxSt) * plotW;
    const y = pad.t + (1 - fft.psd[i] / maxP) * plotH;
    if (!started) { ctx.moveTo(x, pad.t + plotH); ctx.lineTo(x, y); started = true; }
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  if (fft.peakStrouhal > 0 && fft.peakStrouhal <= maxSt) {
    const px = pad.l + (fft.peakStrouhal / maxSt) * plotW;
    ctx.strokeStyle = '#C4452B';
    ctx.setLineDash([3, 2]);
    ctx.beginPath();
    ctx.moveTo(px, pad.t);
    ctx.lineTo(px, pad.t + plotH);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = '600 9.5px "JetBrains Mono", monospace';
    ctx.fillStyle = '#C4452B';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(`Peak St = ${fft.peakStrouhal.toFixed(3)} (${fft.peakFreq.toFixed(1)} Hz)`, pad.l + plotW, 3);
  }
}

export function renderPolarChart(canvas, polarPoints, xName = 'AoA (°)') {
  const prep = prepCanvas(canvas);
  if (!prep) return;
  const { ctx, w, h } = prep;
  const pad = { l: 42, r: 10, t: 18, b: 28 };
  const plotW = w - pad.l - pad.r;
  const plotH = h - pad.t - pad.b;

  if (!polarPoints || polarPoints.length < 2) {
    ctx.fillStyle = '#5C534E';
    ctx.font = '500 11px "Barlow", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Run Parametric Polar Sweep to plot CL & CD curves', w * 0.5, h * 0.5);
    return;
  }

  const x0 = polarPoints[0].param;
  const x1 = Math.max(x0 + 1e-4, polarPoints[polarPoints.length - 1].param);
  let lo = Infinity, hi = -Infinity;
  for (const pt of polarPoints) {
    lo = Math.min(lo, pt.cd, pt.cl);
    hi = Math.max(hi, pt.cd, pt.cl);
  }
  const span = Math.max(0.2, hi - lo);
  lo -= span * 0.1;
  hi += span * 0.1;

  drawAxesFrame(
    ctx, pad, plotW, plotH, xName, 'CL / CD',
    [{ pos: 0, label: lo.toFixed(2) }, { pos: 0.5, label: (0.5 * (lo + hi)).toFixed(2) }, { pos: 1, label: hi.toFixed(2) }],
    [{ pos: 0, label: x0.toFixed(0) }, { pos: 0.5, label: (0.5 * (x0 + x1)).toFixed(0) }, { pos: 1, label: x1.toFixed(0) }]
  );

  const draw = (getter, color) => {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let i = 0; i < polarPoints.length; i++) {
      const x = pad.l + ((polarPoints[i].param - x0) / (x1 - x0)) * plotW;
      const y = pad.t + (1 - (getter(polarPoints[i]) - lo) / (hi - lo)) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    for (const pt of polarPoints) {
      const x = pad.l + ((pt.param - x0) / (x1 - x0)) * plotW;
      const y = pad.t + (1 - (getter(pt) - lo) / (hi - lo)) * plotH;
      ctx.beginPath();
      ctx.arc(x, y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  };
  draw((p) => p.cl, '#0284C7');
  draw((p) => p.cd, '#C4452B');

  ctx.font = '600 9.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0284C7';
  ctx.fillText('CL', pad.l + plotW, 3);
  ctx.fillStyle = '#C4452B';
  ctx.fillText('CD', pad.l + plotW - 24, 3);
}
