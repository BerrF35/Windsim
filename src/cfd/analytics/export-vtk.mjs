/**
 * WindSim v3.0 — Standards-Compliant VTK (.vti) ParaView Exporter, CSV Exporter & HTML Report
 *
 * Exports full 3D physical flow fields (Velocity m/s, Gauge Pressure Pa, Cp, Vorticity s^-1,
 * Q-Criterion, Solid Mask) in VTK XML ImageData (.vti) format with inline IEEE-754 little-endian
 * base64 binary arrays — opens directly in desktop ParaView, VisIt, and vtk.js!
 */

function float32ToVtkBase64(f32Array) {
  // VTK inline binary format prefixes raw data with a 4-byte UInt32 byte-length header
  const byteLen = f32Array.byteLength;
  const framed = new Uint8Array(4 + byteLen);
  new DataView(framed.buffer).setUint32(0, byteLen, true);
  framed.set(new Uint8Array(f32Array.buffer, f32Array.byteOffset, byteLen), 4);

  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < framed.length; i += chunk) {
    binary += String.fromCharCode.apply(null, framed.subarray(i, i + chunk));
  }
  return typeof btoa === 'function'
    ? btoa(binary)
    : Buffer.from(framed).toString('base64');
}

/**
 * Generate a complete VTK ImageData (.vti) XML string containing physical 3D CFD fields.
 */
export function buildVTKImageDataXML(snapshot, voxel, scaling) {
  const [nx, ny, nz] = voxel.res;
  const [ox, oy, oz] = voxel.origin;
  const dx = voxel.dx;
  const N = nx * ny * nz;

  const velPhys = new Float32Array(N * 3);
  const presPa = new Float32Array(N);
  const cpArr = new Float32Array(N);
  const vortArr = new Float32Array(N);
  const qArr = new Float32Array(N);
  const maskF = new Float32Array(N);

  const macro = snapshot.macro;
  const derived = snapshot.derived;
  const mask = voxel.mask;
  const vScale = scaling.velocityScale;
  const pScale = scaling.pressureScale;
  const omegaScale = 1 / Math.max(1e-9, scaling.dt);
  const qScale = omegaScale * omegaScale;

  for (let i = 0; i < N; i++) {
    const k = i * 4;
    const v3 = i * 3;
    const isSolid = mask && mask[i] > 0;
    velPhys[v3] = isSolid ? 0 : macro[k] * vScale;
    velPhys[v3 + 1] = isSolid ? 0 : macro[k + 1] * vScale;
    velPhys[v3 + 2] = isSolid ? 0 : macro[k + 2] * vScale;
    presPa[i] = isSolid ? 0 : ((macro[k + 3] - 1.0) / 3.0) * pScale;
    cpArr[i] = isSolid || !derived ? 0 : derived[k + 2];
    vortArr[i] = isSolid || !derived ? 0 : derived[k] * omegaScale;
    qArr[i] = isSolid || !derived ? 0 : derived[k + 1] * qScale;
    maskF[i] = mask ? mask[i] : 0;
  }

  return [
    '<?xml version="1.0"?>',
    '<VTKFile type="ImageData" version="0.1" byte_order="LittleEndian">',
    `  <ImageData WholeExtent="0 ${nx - 1} 0 ${ny - 1} 0 ${nz - 1}" Origin="${ox.toFixed(5)} ${oy.toFixed(5)} ${oz.toFixed(5)}" Spacing="${dx.toFixed(6)} ${dx.toFixed(6)} ${dx.toFixed(6)}">`,
    `    <Piece Extent="0 ${nx - 1} 0 ${ny - 1} 0 ${nz - 1}">`,
    '      <PointData Vectors="Velocity_m_s" Scalars="Cp">',
    `        <DataArray type="Float32" Name="Velocity_m_s" NumberOfComponents="3" format="binary">${float32ToVtkBase64(velPhys)}</DataArray>`,
    `        <DataArray type="Float32" Name="Pressure_Pa" NumberOfComponents="1" format="binary">${float32ToVtkBase64(presPa)}</DataArray>`,
    `        <DataArray type="Float32" Name="Cp" NumberOfComponents="1" format="binary">${float32ToVtkBase64(cpArr)}</DataArray>`,
    `        <DataArray type="Float32" Name="Vorticity_mag_1_s" NumberOfComponents="1" format="binary">${float32ToVtkBase64(vortArr)}</DataArray>`,
    `        <DataArray type="Float32" Name="Q_Criterion" NumberOfComponents="1" format="binary">${float32ToVtkBase64(qArr)}</DataArray>`,
    `        <DataArray type="Float32" Name="SolidMask" NumberOfComponents="1" format="binary">${float32ToVtkBase64(maskF)}</DataArray>`,
    '      </PointData>',
    '    </Piece>',
    '  </ImageData>',
    '</VTKFile>'
  ].join('\n');
}

function escapeCsvCell(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '';
  let s = String(val);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function buildCSVTable(headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const r of rows) {
    lines.push(r.map(escapeCsvCell).join(','));
  }
  return lines.join('\n');
}

export function buildEngineeringReportHTML(meta, telemetry, scaling, screenshotDataUrl = '') {
  const t = telemetry || {};
  const s = scaling || {};
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>WindSim v3.0 — Aerodynamic Engineering Report</title>
<style>
  body { font-family: 'Barlow', system-ui, sans-serif; color: #181412; margin: 32px auto; max-width: 860px; line-height: 1.5; }
  h1 { font-size: 24px; margin: 0 0 4px; letter-spacing: -0.02em; }
  .sub { color: #5C534E; font-size: 13px; margin-bottom: 24px; border-bottom: 2px solid #C4452B; padding-bottom: 12px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 16px 0 24px; }
  .box { border: 1px solid #E2E4E8; border-radius: 6px; padding: 12px; background: #F7F7F8; }
  .lbl { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #5C534E; }
  .val { font-family: 'JetBrains Mono', monospace; font-size: 18px; font-weight: 700; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px; }
  th, td { border-bottom: 1px solid #E2E4E8; padding: 8px 10px; text-align: left; }
  th { background: #F7F7F8; font-weight: 600; }
  .num { font-family: 'JetBrains Mono', monospace; text-align: right; }
  img { width: 100%; border-radius: 8px; border: 1px solid #E2E4E8; margin: 16px 0; }
</style>
</head>
<body>
  <h1>WindSim v3.0 — CFD Aerodynamic Analysis Report</h1>
  <div class="sub">Geometry: ${meta.label || 'Custom CAD'} | Backend: ${meta.backend || 'WebGPU D3Q27 Cumulant + WALE + WMLES'} | Generated: ${new Date().toISOString()}</div>
  ${screenshotDataUrl ? `<img src="${screenshotDataUrl}" alt="WindSim 3D CFD Viewport Snapshot" />` : ''}
  <div class="grid">
    <div class="box"><div class="lbl">Total Drag Cd (Pressure / Viscous)</div><div class="val">${(t.cd ?? 0).toFixed(4)} (${(t.pressurePct ?? 0).toFixed(0)}% / ${(t.viscousPct ?? 0).toFixed(0)}%)</div></div>
    <div class="box"><div class="lbl">Lift Cl &amp; Efficiency L/D</div><div class="val">${(t.cl ?? 0).toFixed(4)} (L/D ${(t.ldRatio ?? 0).toFixed(2)})</div></div>
    <div class="box"><div class="lbl">Reynolds Number &amp; Airspeed</div><div class="val">Re ${(s.reActual ?? 0).toExponential(2)} @ ${(s.uPhysical ?? 0).toFixed(1)} m/s</div></div>
  </div>
  <table>
    <thead><tr><th>Quantity</th><th class="num">Value</th><th>Notes</th></tr></thead>
    <tbody>
      <tr><td>Drag Force (Total / Pressure / Viscous)</td><td class="num">${(t.dragN ?? 0).toFixed(3)} N</td><td>Pressure: ${(t.dragPressureN ?? 0).toFixed(3)} N, Viscous: ${(t.dragViscousN ?? 0).toFixed(3)} N</td></tr>
      <tr><td>Lift Force / Side Force</td><td class="num">${(t.liftN ?? 0).toFixed(3)} N / ${(t.sideN ?? 0).toFixed(3)} N</td><td>Dynamic pressure q = ${(s.dynamicPressure ?? 0).toFixed(2)} Pa</td></tr>
      <tr><td>Pitching / Rolling / Yawing Moments</td><td class="num">${(t.cmPitch ?? 0).toFixed(4)} / ${(t.cmRoll ?? 0).toFixed(4)} / ${(t.cmYaw ?? 0).toFixed(4)}</td><td>Physical pitch moment: ${(t.pitchNm ?? 0).toFixed(3)} N·m</td></tr>
      <tr><td>Maskell Blockage-Corrected Cd</td><td class="num">${(t.blockage?.cdCorrected ?? t.cd ?? 0).toFixed(4)}</td><td>Tunnel blockage ratio: ${(t.blockage?.blockagePct ?? 0).toFixed(2)}%</td></tr>
      <tr><td>Wall Resolution (Mean / Max y+)</td><td class="num">${(t.wallStats?.yPlusMean ?? 0).toFixed(1)} / ${(t.wallStats?.yPlusMax ?? 0).toFixed(1)}</td><td>Spalding WMLES wall shear: ${(t.wallStats?.tauWallPa ?? 0).toFixed(3)} Pa</td></tr>
      <tr><td>Dominant Vortex Shedding Strouhal</td><td class="num">${(t.fft?.peakStrouhal ?? 0).toFixed(3)}</td><td>Peak frequency: ${(t.fft?.peakFreq ?? 0).toFixed(2)} Hz</td></tr>
    </tbody>
  </table>
</body>
</html>`;
}

export function triggerFileDownload(content, filename, mimeType = 'application/octet-stream') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
