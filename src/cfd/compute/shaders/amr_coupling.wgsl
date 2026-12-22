// WindSim v3.0 — Lagrava (JCP 2012) 2:1 Nested Grid Refinement (AMR) Coupling Shader
//
// Couples a coarse outer D3Q27 domain (dx_c, dt_c) with a 2:1 refined inner box
// around the obstacle & near-wake (dx_f = 0.5*dx_c, dt_f = 0.5*dt_c):
//   - Pass A (coarseToFineBoundary): trilinearly interpolates coarse macroscopic
//     (u, rho) and non-equilibrium populations scaled by (tau_f / tau_c) onto the
//     outer 1-cell halo of the fine box (convective acoustic-preserving scaling).
//   - Pass B (fineToCoarseRestrict): averages 2x2x2 fine cells and injects filtered
//     populations scaled by (tau_c / tau_f) back into the coarse interior overlap.

struct AmrUniforms {
  cNx: u32, cNy: u32, cNz: u32, cCount: u32,
  fNx: u32, fNy: u32, fNz: u32, fCount: u32,
  // Origin of fine box in coarse cell coordinates
  offX: u32, offY: u32, offZ: u32, _pad0: u32,
  // Relaxation-time ratio tau_f / tau_c and its inverse for Lagrava f_neq rescaling
  tauRatioFtoC: f32,
  tauRatioCtoF: f32,
  _pad1: f32,
  _pad2: f32,
};

@group(0) @binding(0) var<uniform> amr: AmrUniforms;
@group(0) @binding(1) var<storage, read_write> coarsePop: array<u32>;
@group(0) @binding(2) var<storage, read_write> finePop: array<u32>;
@group(0) @binding(3) var<storage, read> coarseMacro: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read> fineMacro: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read> fineMask: array<u32>;

const W1D = array<f32, 3>(1.0 / 6.0, 2.0 / 3.0, 1.0 / 6.0);

fn weight27(q: u32) -> f32 {
  return W1D[q % 3u] * W1D[(q / 3u) % 3u] * W1D[q / 9u];
}

fn feq27(q: u32, rho: f32, u: vec3<f32>) -> f32 {
  let cx = f32(i32(q % 3u) - 1);
  let cy = f32(i32((q / 3u) % 3u) - 1);
  let cz = f32(i32(q / 9u) - 1);
  let eu = cx * u.x + cy * u.y + cz * u.z;
  let u2 = dot(u, u);
  return weight27(q) * rho * (1.0 + 3.0 * eu + 4.5 * eu * eu - 1.5 * u2);
}

fn readCoarsePop(cell: u32, q: u32) -> f32 {
  let pair = unpack2x16float(coarsePop[(q >> 1u) * amr.cCount + cell]);
  return select(pair.x, pair.y, (q & 1u) == 1u) + weight27(q);
}

fn readFinePop(cell: u32, q: u32) -> f32 {
  let pair = unpack2x16float(finePop[(q >> 1u) * amr.fCount + cell]);
  return select(pair.x, pair.y, (q & 1u) == 1u) + weight27(q);
}

@compute @workgroup_size(64, 1, 1)
fn coarseToFineHalo(@builtin(global_invocation_id) gid: vec3<u32>) {
  let fIdx = gid.x;
  if (fIdx >= amr.fCount) { return; }

  let fx = fIdx % amr.fNx;
  let fy = (fIdx / amr.fNx) % amr.fNy;
  let fz = fIdx / (amr.fNx * amr.fNy);

  let isHalo = fx == 0u || fx == amr.fNx - 1u || fy == 0u || fy == amr.fNy - 1u || fz == 0u || fz == amr.fNz - 1u;
  if (!isHalo || fineMask[fIdx] > 0u) { return; }

  // Map fine cell coordinate into continuous coarse grid coordinates
  let cxF = f32(amr.offX) + (f32(fx) + 0.5) * 0.5 - 0.5;
  let cyF = f32(amr.offY) + (f32(fy) + 0.5) * 0.5 - 0.5;
  let czF = f32(amr.offZ) + (f32(fz) + 0.5) * 0.5 - 0.5;

  let x0 = u32(clamp(floor(cxF), 0.0, f32(amr.cNx - 2u)));
  let y0 = u32(clamp(floor(cyF), 0.0, f32(amr.cNy - 2u)));
  let z0 = u32(clamp(floor(czF), 0.0, f32(amr.cNz - 2u)));
  let tx = clamp(cxF - f32(x0), 0.0, 1.0);
  let ty = clamp(cyF - f32(y0), 0.0, 1.0);
  let tz = clamp(czF - f32(z0), 0.0, 1.0);

  let cSy = amr.cNx;
  let cSz = amr.cNx * amr.cNy;
  let i000 = x0 + y0 * cSy + z0 * cSz;
  let i100 = i000 + 1u;
  let i010 = i000 + cSy;
  let i110 = i010 + 1u;
  let i001 = i000 + cSz;
  let i101 = i001 + 1u;
  let i011 = i010 + cSz;
  let i111 = i110 + cSz;

  let m00 = mix(coarseMacro[i000], coarseMacro[i100], tx);
  let m10 = mix(coarseMacro[i010], coarseMacro[i110], tx);
  let m01 = mix(coarseMacro[i001], coarseMacro[i101], tx);
  let m11 = mix(coarseMacro[i011], coarseMacro[i111], tx);
  let mInterp = mix(mix(m00, m10, ty), mix(m01, m11, ty), tz);

  let u = mInterp.xyz;
  let rho = clamp(mInterp.w, 0.7, 1.3);

  // Interpolate f_neq from nearest coarse cell & scale by Lagrava (tau_f / tau_c)
  let cNear = u32(clamp(round(cxF), 0.0, f32(amr.cNx - 1u))) +
              u32(clamp(round(cyF), 0.0, f32(amr.cNy - 1u))) * cSy +
              u32(clamp(round(czF), 0.0, f32(amr.cNz - 1u))) * cSz;
  let mNear = coarseMacro[cNear];

  var f: array<f32, 27>;
  for (var q: u32 = 0u; q < 27u; q = q + 1u) {
    let fC = readCoarsePop(cNear, q);
    let fEqC = feq27(q, mNear.w, mNear.xyz);
    let fNeqScaled = (fC - fEqC) * amr.tauRatioCtoF;
    f[q] = feq27(q, rho, u) + fNeqScaled;
  }

  for (var p: u32 = 0u; p < 13u; p = p + 1u) {
    let q0 = p * 2u;
    let q1 = q0 + 1u;
    finePop[p * amr.fCount + fIdx] = pack2x16float(vec2<f32>(f[q0] - weight27(q0), f[q1] - weight27(q1)));
  }
  finePop[13u * amr.fCount + fIdx] = pack2x16float(vec2<f32>(f[26u] - weight27(26u), 0.0));
}

@compute @workgroup_size(64, 1, 1)
fn fineToCoarseRestrict(@builtin(global_invocation_id) gid: vec3<u32>) {
  // Runs over interior coarse cells strictly inside the fine box (1-cell margin inside fine halo)
  let innerNx = (amr.fNx / 2u) - 2u;
  let innerNy = (amr.fNy / 2u) - 2u;
  let innerNz = (amr.fNz / 2u) - 2u;
  let total = innerNx * innerNy * innerNz;
  let id = gid.x;
  if (id >= total) { return; }

  let lx = id % innerNx;
  let ly = (id / innerNx) % innerNy;
  let lz = id / (innerNx * innerNy);

  let cx = amr.offX + lx + 1u;
  let cy = amr.offY + ly + 1u;
  let cz = amr.offZ + lz + 1u;
  if (cx >= amr.cNx - 1u || cy >= amr.cNy - 1u || cz >= amr.cNz - 1u) { return; }

  let fx0 = (lx + 1u) * 2u;
  let fy0 = (ly + 1u) * 2u;
  let fz0 = (lz + 1u) * 2u;
  let fSy = amr.fNx;
  let fSz = amr.fNx * amr.fNy;

  // Box-filter 2x2x2 fine fluid cells
  var mSum = vec4<f32>(0.0);
  var fluidCnt: f32 = 0.0;
  var fAvg: array<f32, 27>;
  for (var q: u32 = 0u; q < 27u; q = q + 1u) { fAvg[q] = 0.0; }

  for (var dz: u32 = 0u; dz < 2u; dz = dz + 1u) {
    for (var dy: u32 = 0u; dy < 2u; dy = dy + 1u) {
      for (var dx: u32 = 0u; dx < 2u; dx = dx + 1u) {
        let fIdx = (fx0 + dx) + (fy0 + dy) * fSy + (fz0 + dz) * fSz;
        if (fineMask[fIdx] == 0u) {
          mSum = mSum + fineMacro[fIdx];
          fluidCnt = fluidCnt + 1.0;
          for (var q: u32 = 0u; q < 27u; q = q + 1u) {
            fAvg[q] = fAvg[q] + readFinePop(fIdx, q);
          }
        }
      }
    }
  }
  if (fluidCnt < 4.0) { return; }

  let invCnt = 1.0 / fluidCnt;
  let mC = mSum * invCnt;
  let cIdx = cx + cy * amr.cNx + cz * amr.cNx * amr.cNy;

  var fOut: array<f32, 27>;
  for (var q: u32 = 0u; q < 27u; q = q + 1u) {
    let fEq = feq27(q, mC.w, mC.xyz);
    let fNeq = (fAvg[q] * invCnt - fEq) * amr.tauRatioFtoC;
    fOut[q] = fEq + fNeq;
  }

  for (var p: u32 = 0u; p < 13u; p = p + 1u) {
    let q0 = p * 2u;
    let q1 = q0 + 1u;
    coarsePop[p * amr.cCount + cIdx] = pack2x16float(vec2<f32>(fOut[q0] - weight27(q0), fOut[q1] - weight27(q1)));
  }
  coarsePop[13u * amr.cCount + cIdx] = pack2x16float(vec2<f32>(fOut[26u] - weight27(26u), 0.0));
}
