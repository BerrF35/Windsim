// WindSim v3.0 — WebGPU Derived Aerodynamic Fields Shader
// Computes full 3D velocity-gradient derived quantities on the GPU in one pass:
//   - Vorticity vector omega = curl(u) and magnitude |omega|
//   - Q-Criterion = 0.5 * (||Omega||^2 - ||S||^2) for 3D vortex core extraction
//   - Pressure coefficient Cp = (p - p_inf) / q_inf

struct DerivedUniforms {
  nx: u32,
  ny: u32,
  nz: u32,
  cellCount: u32,
  qLat: f32,
  rhoInf: f32,
  uInfLat: f32,
  _pad: f32,
};

@group(0) @binding(0) var<uniform> params: DerivedUniforms;
@group(0) @binding(1) var<storage, read> macroField: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> solidMask: array<u32>;
@group(0) @binding(3) var<storage, read_write> derivedOut: array<vec4<f32>>; // (|omega|, Q_crit, Cp, speedRatio)

@compute @workgroup_size(64, 1, 1)
fn computeDerived(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= params.cellCount) { return; }

  if (solidMask[idx] > 0u) {
    derivedOut[idx] = vec4<f32>(0.0, 0.0, 0.0, 0.0);
    return;
  }

  let nx = params.nx;
  let ny = params.ny;
  let nz = params.nz;
  let sy = nx;
  let sz = nx * ny;
  let x = idx % nx;
  let y = (idx / nx) % ny;
  let z = idx / (nx * ny);

  let xm = select(x, x - 1u, x > 0u);
  let xp = select(x, x + 1u, x + 1u < nx);
  let ym = select(y, y - 1u, y > 0u);
  let yp = select(y, y + 1u, y + 1u < ny);
  let zm = select(z, z - 1u, z > 0u);
  let zp = select(z, z + 1u, z + 1u < nz);

  let uxm = macroField[xm + y * sy + z * sz].xyz;
  let uxp = macroField[xp + y * sy + z * sz].xyz;
  let uym = macroField[x + ym * sy + z * sz].xyz;
  let uyp = macroField[x + yp * sy + z * sz].xyz;
  let uzm = macroField[x + y * sy + zm * sz].xyz;
  let uzp = macroField[x + y * sy + zp * sz].xyz;

  let dx = select(0.5, 1.0, xp == xm || xp - xm == 1u);
  let dy = select(0.5, 1.0, yp == ym || yp - ym == 1u);
  let dz = select(0.5, 1.0, zp == zm || zp - zm == 1u);

  let gx = (uxp - uxm) * dx;
  let gy = (uyp - uym) * dy;
  let gz = (uzp - uzm) * dz;

  // Vorticity omega = (dw/dy - dv/dz, du/dz - dw/dx, dv/dx - du/dy)
  let wx = gy.z - gz.y;
  let wy = gz.x - gx.z;
  let wz = gx.y - gy.x;
  let omegaMag = sqrt(wx * wx + wy * wy + wz * wz);

  // Symmetric strain rate ||S||^2 and antisymmetric rotation rate ||Omega||^2
  let s00 = gx.x; let s11 = gy.y; let s22 = gz.z;
  let s01 = 0.5 * (gy.x + gx.y);
  let s02 = 0.5 * (gz.x + gx.z);
  let s12 = 0.5 * (gz.y + gy.z);
  let sNorm2 = s00 * s00 + s11 * s11 + s22 * s22 + 2.0 * (s01 * s01 + s02 * s02 + s12 * s12);
  let omegaNorm2 = 0.5 * (wx * wx + wy * wy + wz * wz);
  let qCrit = 0.5 * (omegaNorm2 - sNorm2);

  let m = macroField[idx];
  let pGauge = (m.w - params.rhoInf) / 3.0;
  let cp = clamp(pGauge / max(params.qLat, 1e-6), -6.0, 2.5);
  let speedRatio = length(m.xyz) / max(params.uInfLat, 1e-5);

  derivedOut[idx] = vec4<f32>(omegaMag, qCrit, cp, speedRatio);
}
