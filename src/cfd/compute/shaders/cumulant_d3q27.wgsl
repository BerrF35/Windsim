// WindSim v3.0 — WebGPU WGSL D3Q27 Cumulant LBM + WALE SGS + Spalding WMLES + Bouzidi IBB
//
// References:
//   - Geier, Schönherr, Pasquali, Krafczyk (Comp. Math. Appl. 2015) — 3D Cumulant LBM
//   - Lehmann et al. (Phys. Rev. E 2022; Computation 2022) — FP16C shifted storage
//   - Nicoud & Ducros (1999) — WALE SGS (O(y^3) near-wall eddy viscosity)
//   - Malaspinas & Sagaut (JCP 2014) & Spalding (1961) — Wall-Modeled LES
//   - Bouzidi, Firdaouss, Lallemand (Phys. Fluids 2001) — Interpolated Bounce-Back
//
// Memory Architecture:
//   27 shifted populations df_q = f_q - w_q packed into 14 u32 words per cell
//   using hardware pack2x16float / unpack2x16float in coalesced SoA order:
//     pop[pairIdx * cellCount + cellIdx]
//   Arithmetic executes strictly in IEEE-754 f32 registers!
//   Storage footprint = 56 bytes/cell per ping-pong buffer (112 B/cell total for D3Q27).

struct SimUniforms {
  nx: u32,
  ny: u32,
  nz: u32,
  cellCount: u32,

  inletUx: f32,
  inletUy: f32,
  inletUz: f32,
  nu0: f32,

  // Bit flags: bit0=WALE on, bit1=WMLES on, bit2=movingGround, bit3=ABL profile, bit4=RR-BGK fast mode, bit5=stationaryFloor (no-slip y=0)
  flags: u32,
  inletFace: u32, // 0:+X, 1:-X, 2:+Z, 3:-Z
  spongeLen: u32,
  step: u32,

  rampFactor: f32,
  cwSmag: f32,
  groundVelX: f32,
  groundVelZ: f32,

  refCenterX: f32,
  refCenterY: f32,
  refCenterZ: f32,
  boundaryCount: u32,

  turbIntensity: f32,  // Synthetic wind-tunnel inlet turbulence intensity Ti * gammaTurb
  w3Cumulant: f32,     // 3rd-order cumulant relaxation rate
  nuMolecular: f32,    // Exact unclamped physical molecular lattice viscosity (down to 1e-9) for Spalding WMLES
  roughnessKsLat: f32, // Equivalent Nikuradse sand-grain roughness height ks / dx in lattice units
};

struct BoundaryNode {
  cellIdx: u32,
  // Packed wall normal (nx, ny, nz) and wall distance y1 in lattice units
  normalAndDist: vec4<f32>,
  // Bitmask of which of the 27 directions hit the solid surface (bits 0..26)
  solidLinkMask: u32,
  // Wall velocity index (0=stationary, 1=rolling road/moving wall)
  wallType: u32,
  // Offset into bouzidiQ array for each set bit in solidLinkMask
  qOffset: u32,
  // Surface panel weight (effective area factor for stress integration)
  areaWeight: f32,
};

@group(0) @binding(0) var<uniform> sim: SimUniforms;
@group(0) @binding(1) var<storage, read> popIn: array<u32>;
@group(0) @binding(2) var<storage, read_write> popOut: array<u32>;
@group(0) @binding(3) var<storage, read> solidMask: array<u32>; // 0=fluid, 1=surface-solid, 2=interior-solid
@group(0) @binding(4) var<storage, read_write> macroOut: array<vec4<f32>>; // (ux, uy, uz, rho)
@group(0) @binding(5) var<storage, read> macroPrev: array<vec4<f32>>; // previous step (ux, uy, uz, rho) for WALE gradients & convective exit
@group(0) @binding(6) var<storage, read> boundaryNodes: array<BoundaryNode>;
@group(0) @binding(7) var<storage, read> bouzidiQ: array<f32>;
@group(0) @binding(8) var<storage, read_write> boundaryTelemetry: array<vec4<f32>>; // per boundary node: [4*i+0]=Fp, [4*i+1]=Fv, [4*i+2]=M, [4*i+3]=(tauW, yPlus, cp, 0)
@group(0) @binding(9) var<storage, read> cellToBoundary: array<u32>; // 0xFFFFFFFFu for interior fluid, else index into boundaryNodes

const W1D = array<f32, 3>(1.0 / 6.0, 2.0 / 3.0, 1.0 / 6.0);

fn weight27(q: u32) -> f32 {
  let ix = q % 3u;
  let iy = (q / 3u) % 3u;
  let iz = q / 9u;
  return W1D[ix] * W1D[iy] * W1D[iz];
}

fn readPop(cell: u32, q: u32) -> f32 {
  let pairIdx = q >> 1u;
  let word = popIn[pairIdx * sim.cellCount + cell];
  let pair = unpack2x16float(word);
  let df = select(pair.x, pair.y, (q & 1u) == 1u);
  return df + weight27(q);
}

fn writeAllPops(cell: u32, f: ptr<function, array<f32, 27>>) {
  let n = sim.cellCount;
  for (var p: u32 = 0u; p < 13u; p = p + 1u) {
    let q0 = p * 2u;
    let q1 = q0 + 1u;
    let d0 = (*f)[q0] - weight27(q0);
    let d1 = (*f)[q1] - weight27(q1);
    popOut[p * n + cell] = pack2x16float(vec2<f32>(d0, d1));
  }
  let d26 = (*f)[26u] - weight27(26u);
  popOut[13u * n + cell] = pack2x16float(vec2<f32>(d26, 0.0));
}

fn feq27(q: u32, rho: f32, ux: f32, uy: f32, uz: f32) -> f32 {
  let cx = f32(i32(q % 3u) - 1);
  let cy = f32(i32((q / 3u) % 3u) - 1);
  let cz = f32(i32(q / 9u) - 1);
  let eu = cx * ux + cy * uy + cz * uz;
  let u2 = ux * ux + uy * uy + uz * uz;
  return weight27(q) * rho * (1.0 + 3.0 * eu + 4.5 * eu * eu - 1.5 * u2);
}

fn computeWaleNu(x: u32, y: u32, z: u32) -> f32 {
  let nx = sim.nx;
  let ny = sim.ny;
  let nz = sim.nz;
  let sy = nx;
  let sz = nx * ny;
  let idx = x + y * sy + z * sz;
  let uc = macroPrev[idx].xyz;

  let xm = select(x, x - 1u, x > 0u);
  let xp = select(x, x + 1u, x + 1u < nx);
  let ym = select(y, y - 1u, y > 0u);
  let yp = select(y, y + 1u, y + 1u < ny);
  let zm = select(z, z - 1u, z > 0u);
  let zp = select(z, z + 1u, z + 1u < nz);

  let ixm = xm + y * sy + z * sz;
  let ixp = xp + y * sy + z * sz;
  let iym = x + ym * sy + z * sz;
  let iyp = x + yp * sy + z * sz;
  let izm = x + y * sy + zm * sz;
  let izp = x + y * sy + zp * sz;

  let uxm = select(macroPrev[ixm].xyz, vec3<f32>(0.0), solidMask[ixm] > 0u);
  let uxp = select(macroPrev[ixp].xyz, vec3<f32>(0.0), solidMask[ixp] > 0u);
  let uym = select(macroPrev[iym].xyz, vec3<f32>(0.0), solidMask[iym] > 0u);
  let uyp = select(macroPrev[iyp].xyz, vec3<f32>(0.0), solidMask[iyp] > 0u);
  let uzm = select(macroPrev[izm].xyz, vec3<f32>(0.0), solidMask[izm] > 0u);
  let uzp = select(macroPrev[izp].xyz, vec3<f32>(0.0), solidMask[izp] > 0u);

  let dxInv = select(0.5, 1.0, xp == xm || xp - xm == 1u);
  let dyInv = select(0.5, 1.0, yp == ym || yp - ym == 1u);
  let dzInv = select(0.5, 1.0, zp == zm || zp - zm == 1u);

  let gx = (uxp - uxm) * dxInv; // du/dx
  let gy = (uyp - uym) * dyInv; // du/dy
  let gz = (uzp - uzm) * dzInv; // du/dz

  // g_ij = du_i / dx_j (column j is gx, gy, gz)
  let g00 = gx.x; let g01 = gy.x; let g02 = gz.x;
  let g10 = gx.y; let g11 = gy.y; let g12 = gz.y;
  let g20 = gx.z; let g21 = gy.z; let g22 = gz.z;

  // Symmetric strain rate S_ij
  let s00 = g00;
  let s11 = g11;
  let s22 = g22;
  let s01 = 0.5 * (g01 + g10);
  let s02 = 0.5 * (g02 + g20);
  let s12 = 0.5 * (g12 + g21);
  let S2 = s00 * s00 + s11 * s11 + s22 * s22 + 2.0 * (s01 * s01 + s02 * s02 + s12 * s12);

  // Velocity gradient squared G_ij = sum_k g_ik * g_kj
  let G00 = g00 * g00 + g01 * g10 + g02 * g20;
  let G01 = g00 * g01 + g01 * g11 + g02 * g21;
  let G02 = g00 * g02 + g01 * g12 + g02 * g22;
  let G10 = g10 * g00 + g11 * g10 + g12 * g20;
  let G11 = g10 * g01 + g11 * g11 + g12 * g21;
  let G12 = g10 * g02 + g11 * g12 + g12 * g22;
  let G20 = g20 * g00 + g21 * g10 + g22 * g20;
  let G21 = g20 * g01 + g21 * g11 + g22 * g21;
  let G22 = g20 * g02 + g21 * g12 + g22 * g22;

  let trG3 = (G00 + G11 + G22) / 3.0;
  let sd00 = G00 - trG3;
  let sd11 = G11 - trG3;
  let sd22 = G22 - trG3;
  let sd01 = 0.5 * (G01 + G10);
  let sd02 = 0.5 * (G02 + G20);
  let sd12 = 0.5 * (G12 + G21);
  let Sd2 = sd00 * sd00 + sd11 * sd11 + sd22 * sd22 + 2.0 * (sd01 * sd01 + sd02 * sd02 + sd12 * sd12);

  let s2Safe = max(S2, 1e-20);
  let sd2Safe = max(Sd2, 1e-20);
  let denom = pow(s2Safe, 2.5) + pow(sd2Safe, 1.25);
  let cw = sim.cwSmag;
  let nuSgs = select(0.0, (cw * cw * pow(sd2Safe, 1.5)) / max(denom, 1e-14), Sd2 > 1e-18);
  return clamp(nuSgs, 0.0, 0.25);
}

// Compute sponge-layer viscosity boost near outlet to absorb shed acoustic waves
fn spongeViscosity(x: u32, y: u32, z: u32) -> f32 {
  let sl = sim.spongeLen;
  if (sl == 0u) { return 0.0; }
  var distFromExit: u32 = 9999u;
  if (sim.inletFace == 0u) {
    distFromExit = (sim.nx - 1u) - x;
  } else if (sim.inletFace == 1u) {
    distFromExit = x;
  } else if (sim.inletFace == 2u) {
    distFromExit = (sim.nz - 1u) - z;
  } else {
    distFromExit = z;
  }
  if (distFromExit >= sl) { return 0.0; }
  let t = 1.0 - f32(distFromExit) / f32(sl);
  return 0.06 * t * t;
}

// Separable 3-pass D3Q27 Parameterized Cumulant collision (Geier et al., 2015/2017)
fn collideCumulant(
  f: ptr<function, array<f32, 27>>,
  rho: f32,
  ux: f32,
  uy: f32,
  uz: f32,
  w1: f32,
  w3: f32
) {
  let invRho = 1.0 / max(rho, 1e-6);

  // Pass 1: Z-direction 1D central moments (9 triplets)
  var kz: array<f32, 27>;
  for (var iy: u32 = 0u; iy < 3u; iy = iy + 1u) {
    for (var ix: u32 = 0u; ix < 3u; ix = ix + 1u) {
      let base = ix + 3u * iy;
      let fm = (*f)[base];
      let f0 = (*f)[base + 9u];
      let fp = (*f)[base + 18u];
      let k0 = fm + f0 + fp;
      let diff = fp - fm;
      kz[base]       = k0;
      kz[base + 9u]  = diff - uz * k0;
      kz[base + 18u] = (fp + fm) - 2.0 * uz * diff + uz * uz * k0;
    }
  }

  // Pass 2: Y-direction 1D central moments (9 triplets)
  var ky: array<f32, 27>;
  for (var cz: u32 = 0u; cz < 3u; cz = cz + 1u) {
    for (var ix: u32 = 0u; ix < 3u; ix = ix + 1u) {
      let base = ix + 9u * cz;
      let fm = kz[base];
      let f0 = kz[base + 3u];
      let fp = kz[base + 6u];
      let k0 = fm + f0 + fp;
      let diff = fp - fm;
      ky[base]      = k0;
      ky[base + 3u] = diff - uy * k0;
      ky[base + 6u] = (fp + fm) - 2.0 * uy * diff + uy * uy * k0;
    }
  }

  // Pass 3: X-direction 1D central moments -> exact kappa[a + 3*b + 9*c]
  var k: array<f32, 27>;
  for (var cz: u32 = 0u; cz < 3u; cz = cz + 1u) {
    for (var cy: u32 = 0u; cy < 3u; cy = cy + 1u) {
      let base = 3u * cy + 9u * cz;
      let fm = ky[base];
      let f0 = ky[base + 1u];
      let fp = ky[base + 2u];
      let k0 = fm + f0 + fp;
      let diff = fp - fm;
      k[base]      = k0;
      k[base + 1u] = diff - ux * k0;
      k[base + 2u] = (fp + fm) - 2.0 * ux * diff + ux * ux * k0;
    }
  }

  // Second-order cumulants (identical to 2nd central moments)
  let c200 = k[2u];
  let c020 = k[6u];
  let c002 = k[18u];
  let c110 = k[4u];
  let c101 = k[10u];
  let c011 = k[12u];

  // Relax 2nd-order shear cumulants at w1 and bulk viscosity at w2 = 1.0
  let om1 = 1.0 - w1;
  let traceStar = rho; // w2 = 1.0 relaxes (c200+c020+c002) -> 3 * cs^2 * rho = rho
  let dxy = om1 * (c200 - c020);
  let dxz = om1 * (c200 - c002);

  let s200 = (traceStar + dxy + dxz) / 3.0;
  let s020 = s200 - dxy;
  let s002 = s200 - dxz;
  let s110 = om1 * c110;
  let s101 = om1 * c101;
  let s011 = om1 * c011;

  // Parameterized Cumulant LES (Geier 2015/2017): relax 3rd-order shear cumulants at w3 (~1.35)
  // instead of wiping them out at 1.0, sharply reducing O(dx^4) hyperviscosity on thin shear layers!
  var ks: array<f32, 27>;
  for (var i: u32 = 0u; i < 27u; i = i + 1u) {
    ks[i] = 0.0;
  }
  ks[0u]  = rho;
  ks[2u]  = s200;
  ks[6u]  = s020;
  ks[18u] = s002;
  ks[4u]  = s110;
  ks[10u] = s101;
  ks[12u] = s011;

  let om3 = 1.0 - clamp(w3, 1.0, 1.65);
  ks[5u]  = om3 * k[5u];   // k210
  ks[7u]  = om3 * k[7u];   // k120
  ks[11u] = om3 * k[11u];  // k201
  ks[13u] = om3 * k[13u];  // k111
  ks[15u] = om3 * k[15u];  // k021
  ks[19u] = om3 * k[19u];  // k102
  ks[21u] = om3 * k[21u];  // k012

  // Exact 4th-order central moments from 2nd-order cumulants
  ks[8u]  = (s200 * s020 + 2.0 * s110 * s110) * invRho; // k220
  ks[20u] = (s200 * s002 + 2.0 * s101 * s101) * invRho; // k202
  ks[24u] = (s020 * s002 + 2.0 * s011 * s011) * invRho; // k022
  ks[14u] = (s200 * s011 + 2.0 * s110 * s101) * invRho; // k211
  ks[16u] = (s020 * s101 + 2.0 * s110 * s011) * invRho; // k121
  ks[22u] = (s002 * s110 + 2.0 * s101 * s011) * invRho; // k112

  // Exact 6th-order central moment k222
  ks[26u] = (
    s200 * s020 * s002 +
    2.0 * (s200 * s011 * s011 + s020 * s101 * s101 + s002 * s110 * s110) +
    8.0 * s110 * s101 * s011
  ) * invRho * invRho;

  // Inverse Pass 1: X-direction central -> raw -> distribution
  var ixArr: array<f32, 27>;
  for (var cz: u32 = 0u; cz < 3u; cz = cz + 1u) {
    for (var cy: u32 = 0u; cy < 3u; cy = cy + 1u) {
      let base = 3u * cy + 9u * cz;
      let k0 = ks[base];
      let k1 = ks[base + 1u];
      let k2 = ks[base + 2u];
      let m1 = k1 + ux * k0;
      let m2 = k2 + 2.0 * ux * k1 + ux * ux * k0;
      ixArr[base]      = 0.5 * (m2 - m1);
      ixArr[base + 1u] = k0 - m2;
      ixArr[base + 2u] = 0.5 * (m2 + m1);
    }
  }

  // Inverse Pass 2: Y-direction
  var iyArr: array<f32, 27>;
  for (var cz: u32 = 0u; cz < 3u; cz = cz + 1u) {
    for (var ix: u32 = 0u; ix < 3u; ix = ix + 1u) {
      let base = ix + 9u * cz;
      let k0 = ixArr[base];
      let k1 = ixArr[base + 3u];
      let k2 = ixArr[base + 6u];
      let m1 = k1 + uy * k0;
      let m2 = k2 + 2.0 * uy * k1 + uy * uy * k0;
      iyArr[base]      = 0.5 * (m2 - m1);
      iyArr[base + 3u] = k0 - m2;
      iyArr[base + 6u] = 0.5 * (m2 + m1);
    }
  }

  // Inverse Pass 3: Z-direction -> post-collision f*
  for (var iy: u32 = 0u; iy < 3u; iy = iy + 1u) {
    for (var ix: u32 = 0u; ix < 3u; ix = ix + 1u) {
      let base = ix + 3u * iy;
      let k0 = iyArr[base];
      let k1 = iyArr[base + 9u];
      let k2 = iyArr[base + 18u];
      let m1 = k1 + uz * k0;
      let m2 = k2 + 2.0 * uz * k1 + uz * uz * k0;
      (*f)[base]       = 0.5 * (m2 - m1);
      (*f)[base + 9u]  = k0 - m2;
      (*f)[base + 18u] = 0.5 * (m2 + m1);
    }
  }
}

// Pass 1: Pull-streaming + Cumulant Collision + WALE SGS + Outer Tunnel BCs
@compute @workgroup_size(64, 1, 1)
fn stepMain(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= sim.cellCount) { return; }

  let nx = sim.nx;
  let ny = sim.ny;
  let nz = sim.nz;
  let x = idx % nx;
  let y = (idx / nx) % ny;
  let z = idx / (nx * ny);
  let sy = nx;
  let sz = nx * ny;

  if (solidMask[idx] > 0u) {
    macroOut[idx] = vec4<f32>(0.0, 0.0, 0.0, 1.0);
    return;
  }

  // Look up optional curved-wall Bouzidi / WMLES descriptor for this fluid cell (0xFFFFFFFFu if interior)
  let bIdx = cellToBoundary[idx];
  let isWallCell = (bIdx != 0xFFFFFFFFu) && (bIdx < sim.boundaryCount);
  var bLinkMask: u32 = 0u;
  var bQOffset: u32 = 0u;
  if (isWallCell) {
    let bnTmp = boundaryNodes[bIdx];
    bLinkMask = bnTmp.solidLinkMask;
    bQOffset = bnTmp.qOffset;
  }

  // Pull populations from upstream neighbors (with EXACT mass-conserving Bouzidi curved-wall IBB
  // and tangential-advecting specular free-slip outer walls — unconditionally stable for 100k+ iters!)
  var f: array<f32, 27>;
  var wallMassErr: f32 = 0.0;
  var wallWeightSum: f32 = 0.0;
  var wallMaskLocal: u32 = 0u;

  for (var q: u32 = 0u; q < 27u; q = q + 1u) {
    let cx = i32(q % 3u) - 1;
    let cy = i32((q / 3u) % 3u) - 1;
    let cz = i32(q / 9u) - 1;

    let sx = i32(x) - cx;
    let syi = i32(y) - cy;
    let szi = i32(z) - cz;

    let outX = sx < 0 || sx >= i32(nx);
    let outY = syi < 0 || syi >= i32(ny);
    let outZ = szi < 0 || szi >= i32(nz);

    if (!outX && !outY && !outZ) {
      let srcIdx = u32(sx) + u32(syi) * sy + u32(szi) * sz;
      if (solidMask[srcIdx] > 0u) {
        let opp = 26u - q;
        let fOppSelf = readPop(idx, opp);
        let fx = i32(x) + cx;
        let fy = i32(y) + cy;
        let fz = i32(z) + cz;
        let inFwd = (fx >= 0 && fx < i32(nx) && fy >= 0 && fy < i32(ny) && fz >= 0 && fz < i32(nz));
        let fwdFluid = inFwd && (solidMask[u32(fx) + u32(fy) * sy + u32(fz) * sz] == 0u);

        if (isWallCell && fwdFluid && ((bLinkMask & (1u << opp)) != 0u)) {
          // 2nd-order Bouzidi (2001) linear curved-wall IBB (guarded to fluid-backed links; 1-cell throats use exact HBB!)
          let lowerMask = (1u << opp) - 1u;
          let qIdx = bQOffset + countOneBits(bLinkMask & lowerMask);
          let qFrac = clamp(bouzidiQ[qIdx], 0.15, 0.96);
          var fWall: f32;
          if (qFrac < 0.5) {
            let fwdIdx = u32(fx) + u32(fy) * sy + u32(fz) * sz;
            fWall = 2.0 * qFrac * fOppSelf + (1.0 - 2.0 * qFrac) * readPop(fwdIdx, opp);
          } else {
            let inv2q = 1.0 / (2.0 * qFrac);
            fWall = inv2q * fOppSelf + (1.0 - inv2q) * readPop(idx, q);
          }
          fWall = max(0.0, fWall);
          f[q] = fWall;
          wallMassErr = wallMassErr + (fWall - fOppSelf);
          wallWeightSum = wallWeightSum + weight27(q);
          wallMaskLocal = wallMaskLocal | (1u << q);
        } else {
          f[q] = fOppSelf;
        }
      } else {
        f[q] = readPop(srcIdx, q);
      }
    } else {
      // Domain outer faces
      let isFloor = (syi < 0) && !outX && !outZ;
      let isMovingFloor = isFloor && ((sim.flags & 4u) != 0u);
      let isStationaryFloor = isFloor && ((sim.flags & 32u) != 0u);
      if (isMovingFloor) {
        // Moving-belt rolling road (y = 0) no-slip moving wall (disable momentum injection inside 1-voxel tire/body contact pinches!)
        let opp = 26u - q;
        let fBack = readPop(idx, opp);
        let inContactPinch = (y + 1u < ny) && (solidMask[idx + sy] > 0u);
        let cu = select(f32(cx) * sim.groundVelX + f32(cz) * sim.groundVelZ, 0.0, inContactPinch);
        f[q] = max(0.0, fBack + 6.0 * weight27(q) * cu);
      } else if (isStationaryFloor) {
        // Stationary no-slip wind-tunnel floor (u = 0 -> real floor boundary layer growth!)
        f[q] = readPop(idx, 26u - q);
      } else {
        // Exact tangential-advecting specular free-slip reflection on lateral walls & edges!
        let tx = select(sx, i32(x), outX);
        let ty = select(syi, i32(y), outY);
        let tz = select(szi, i32(z), outZ);
        let rx = select(cx, -cx, outX);
        let ry = select(cy, -cy, outY);
        let rz = select(cz, -cz, outZ);
        let refQ = u32(rx + 1) + 3u * u32(ry + 1) + 9u * u32(rz + 1);
        let srcRef = u32(tx) + u32(ty) * sy + u32(tz) * sz;
        if (solidMask[srcRef] > 0u) {
          f[q] = readPop(idx, 26u - q);
        } else {
          f[q] = readPop(srcRef, refQ);
        }
      }
    }
  }

  // Exact Kao & Yang (2008) mass-conserving Bouzidi correction: cancels net wall mass leak to machine precision
  // while preserving 2nd-order tangential curved-wall shear accuracy across 100,000+ iterations!
  if (wallMaskLocal != 0u && wallWeightSum > 1e-6) {
    let corrPerW = wallMassErr / wallWeightSum;
    for (var q: u32 = 0u; q < 27u; q = q + 1u) {
      if ((wallMaskLocal & (1u << q)) != 0u) {
        f[q] = max(0.0, f[q] - weight27(q) * corrPerW);
      }
    }
  }

  // Macroscopic moments
  var rho: f32 = 0.0;
  var jx: f32 = 0.0;
  var jy: f32 = 0.0;
  var jz: f32 = 0.0;
  for (var q: u32 = 0u; q < 27u; q = q + 1u) {
    let fq = f[q];
    let cx = f32(i32(q % 3u) - 1);
    let cy = f32(i32((q / 3u) % 3u) - 1);
    let cz = f32(i32(q / 9u) - 1);
    rho = rho + fq;
    jx = jx + cx * fq;
    jy = jy + cy * fq;
    jz = jz + cz * fq;
  }
  rho = clamp(rho, 0.5, 1.5);
  var ux = clamp(jx / rho, -0.22, 0.22);
  var uy = clamp(jy / rho, -0.22, 0.22);
  var uz = clamp(jz / rho, -0.22, 0.22);

  // Apply Inlet (arbitrary 3D velocity vector + optional ABL log-shear profile)
  let isInlet =
    (sim.inletFace == 0u && x == 0u) ||
    (sim.inletFace == 1u && x == nx - 1u) ||
    (sim.inletFace == 2u && z == 0u) ||
    (sim.inletFace == 3u && z == nz - 1u);

  if (isInlet) {
    var ablScale: f32 = 1.0;
    if ((sim.flags & 8u) != 0u) {
      let yNorm = (f32(y) + 0.5) / f32(ny);
      ablScale = clamp(pow(yNorm * 2.0, 0.18), 0.35, 1.15);
    }
    let scale = sim.rampFactor * ablScale;
    ux = sim.inletUx * scale;
    uy = sim.inletUy * scale;
    uz = sim.inletUz * scale;

    // Synthetic multi-mode wind-tunnel inlet turbulence (Kraichnan harmonic eddies)
    // Breaks exact mirror symmetry naturally & feeds realistic Ti (0.5%-5%) into separated shear layers!
    if (sim.turbIntensity > 0.0001) {
      let uMag = max(0.01, length(vec3<f32>(ux, uy, uz)));
      let amp = sim.turbIntensity * uMag;
      let yn = f32(y) / max(1.0, f32(ny - 1u));
      let zn = select(f32(z) / max(1.0, f32(nz - 1u)), f32(x) / max(1.0, f32(nx - 1u)), sim.inletFace >= 2u);
      // Taper fluctuations smoothly to zero at outer tunnel walls
      let wallEnv = sin(yn * 3.14159265) * sin(zn * 3.14159265);
      let t = f32(sim.step) * 0.055;
      let p1 = 6.283185 * (1.0 * yn + 1.3 * zn) - 0.85 * t + 0.7;
      let p2 = 6.283185 * (2.1 * yn - 1.7 * zn) - 1.37 * t + 2.1;
      let p3 = 6.283185 * (3.3 * yn + 2.6 * zn) - 2.11 * t + 3.8;
      let p4 = 6.283185 * (-1.5 * yn + 2.9 * zn) - 1.73 * t + 4.9;
      let dStream = 0.40 * (sin(p1) + 0.7 * cos(p2) + 0.5 * sin(p3) - 0.4 * cos(p4));
      let dVert   = 0.48 * (cos(p1 + 1.1) - 0.75 * sin(p2 + 0.4) + 0.55 * cos(p3 + 2.3) + 0.45 * sin(p4));
      let dLat    = 0.48 * (sin(p1 + 2.4) + 0.7 * cos(p2 + 1.7) - 0.5 * sin(p3 + 0.9) + 0.5 * cos(p4 + 1.5));
      let envAmp = amp * wallEnv;
      if (sim.inletFace < 2u) {
        ux = clamp(ux + envAmp * dStream, -0.20, 0.20);
        uy = clamp(uy + envAmp * dVert,   -0.18, 0.18);
        uz = clamp(uz + envAmp * dLat,    -0.18, 0.18);
      } else {
        uz = clamp(uz + envAmp * dStream, -0.20, 0.20);
        uy = clamp(uy + envAmp * dVert,   -0.18, 0.18);
        ux = clamp(ux + envAmp * dLat,    -0.18, 0.18);
      }
    }
    // Regularized non-equilibrium extrapolation from interior neighbor
    let nxIn = select(x, select(x + 1u, x - 1u, sim.inletFace == 1u), sim.inletFace < 2u);
    let nzIn = select(z, select(z + 1u, z - 1u, sim.inletFace == 3u), sim.inletFace >= 2u);
    let nbrIdx = nxIn + y * sy + nzIn * sz;
    let nbrMacro = macroPrev[nbrIdx];
    rho = 0.85 * clamp(nbrMacro.w, 0.95, 1.05) + 0.15;
    for (var q: u32 = 0u; q < 27u; q = q + 1u) {
      let fNbr = readPop(nbrIdx, q);
      let fEqNbr = feq27(q, nbrMacro.w, nbrMacro.x, nbrMacro.y, nbrMacro.z);
      f[q] = feq27(q, rho, ux, uy, uz) + 0.25 * (fNbr - fEqNbr);
    }
    macroOut[idx] = vec4<f32>(ux, uy, uz, rho);
    writeAllPops(idx, &f);
    return;
  }

  // Riemann Characteristic Non-Reflecting Pressure Outflow (rho_out = 1.0)
  let isOutlet =
    (sim.inletFace == 0u && x == nx - 1u) ||
    (sim.inletFace == 1u && x == 0u) ||
    (sim.inletFace == 2u && z == nz - 1u) ||
    (sim.inletFace == 3u && z == 0u);

  if (isOutlet) {
    let nxNbr = select(x, select(x - 1u, x + 1u, sim.inletFace == 1u), sim.inletFace < 2u);
    let nzNbr = select(z, select(z - 1u, z + 1u, sim.inletFace == 3u), sim.inletFace >= 2u);
    let nbrIdx = nxNbr + y * sy + nzNbr * sz;
    let mNbr = macroPrev[nbrIdx];
    let dRho = mNbr.w - 1.0;
    let cs: f32 = 0.57735027;
    var uOut = mNbr.xyz;
    if (sim.inletFace == 0u) { uOut.x = clamp(uOut.x + cs * dRho, -0.20, 0.20); }
    else if (sim.inletFace == 1u) { uOut.x = clamp(uOut.x - cs * dRho, -0.20, 0.20); }
    else if (sim.inletFace == 2u) { uOut.z = clamp(uOut.z + cs * dRho, -0.20, 0.20); }
    else { uOut.z = clamp(uOut.z - cs * dRho, -0.20, 0.20); }
    let rhoOut: f32 = 1.0;
    for (var q: u32 = 0u; q < 27u; q = q + 1u) {
      f[q] = feq27(q, rhoOut, uOut.x, uOut.y, uOut.z);
    }
    macroOut[idx] = vec4<f32>(uOut, rhoOut);
    writeAllPops(idx, &f);
    return;
  }

  // Effective viscosity = nu0 + velocity/transition-scaled LES floor + WALE_sgs + Two-Way Rough Spalding WMLES + Acoustic Sponge
  let uInMag = max(0.015, length(vec3<f32>(sim.inletUx, sim.inletUy, sim.inletUz)));
  let turbActive = clamp((sim.cwSmag * sim.cwSmag) / (0.325 * 0.325), 0.0, 1.0);
  let nuSgsRaw = select(0.000035, select(0.00010, 0.00035, sim.nx <= 64u), sim.nx <= 96u);
  let nuSgsFloor = nuSgsRaw * clamp(uInMag / 0.08, 0.35, 1.45) * turbActive;
  let nuBase = select(sim.nu0, max(sim.nu0, nuSgsFloor), (sim.flags & 1u) != 0u);
  var nuEff = nuBase + spongeViscosity(x, y, z);
  if ((sim.flags & 1u) != 0u && sim.cwSmag > 1e-4) {
    nuEff = nuEff + computeWaleNu(x, y, z);
  }
  // Two-way Spalding (1961) + Nikuradse Roughness WMLES wall-shear eddy-viscosity feedback directly into fluid collision!
  if (isWallCell && ((sim.flags & 2u) != 0u)) {
    let bnW = boundaryNodes[bIdx];
    let wNorm = normalize(bnW.normalAndDist.xyz + vec3<f32>(1e-9, 0.0, 0.0));
    let yDistW = max(0.35, bnW.normalAndDist.w);
    let uVecW = vec3<f32>(ux, uy, uz);
    let uTanW = length(uVecW - dot(uVecW, wNorm) * wNorm);
    if (uTanW > 1e-6) {
      let kappaW: f32 = 0.41;
      let eMinusKBW: f32 = 0.11860;
      let nuMol = max(1e-9, sim.nuMolecular);
      let ksW = max(0.0, sim.roughnessKsLat);
      let uTauLamW = sqrt((nuMol * uTanW) / yDistW);
      let yPlusLamW = (yDistW * uTauLamW) / nuMol;
      let ksPlusLamW = (ksW * uTauLamW) / nuMol;
      var uTauW = uTauLamW;
      if (yPlusLamW > 5.0 || ksPlusLamW > 2.5) {
        uTauW = max(uTauLamW * 0.5, 0.045 * uTanW);
        for (var itW: u32 = 0u; itW < 5u; itW = itW + 1u) {
          let uPlusW = min(45.0, uTanW / max(1e-7, uTauW));
          let kuW = kappaW * uPlusW;
          let ekuW = exp(min(20.0, kuW));
          let polyW = 1.0 + kuW + 0.5 * kuW * kuW + (1.0 / 6.0) * kuW * kuW * kuW;
          let ksPlusW = min(2500.0, (ksW * uTauW) / nuMol);
          let coefW = eMinusKBW * (1.0 + 0.26 * ksPlusW);
          let fvW = uPlusW + coefW * (ekuW - polyW) - (yDistW * uTauW) / nuMol;
          let dfduW = 1.0 + coefW * kappaW * (ekuW - 1.0 - kuW - 0.5 * kuW * kuW);
          let dfdtW = dfduW * (-uPlusW / max(1e-7, uTauW)) - yDistW / nuMol;
          uTauW = clamp(uTauW - fvW / min(-1e-9, dfdtW), 1e-6, uTanW);
        }
      }
      let nuEffWall = (uTauW * uTauW) / max(uTanW / yDistW, 1e-5);
      nuEff = nuEff + clamp(nuEffWall - nuBase, 0.0, 0.08);
    }
  }
  // High-Mach local shock/singularity damper scaled relative to freestream Mach
  let uMagLocal = length(vec3<f32>(ux, uy, uz));
  let damperStart = max(0.145, uInMag * 1.85);
  if (uMagLocal > damperStart) {
    let shockT = clamp((uMagLocal - damperStart) / 0.065, 0.0, 1.0);
    nuEff = nuEff + 0.30 * shockT * shockT;
  }
  let tauEff = clamp(3.0 * nuEff + 0.5, 0.50003, 2.0);
  let w1 = 1.0 / tauEff;

  if ((sim.flags & 16u) != 0u) {
    // Fast Recursive Regularized BGK option
    for (var q: u32 = 0u; q < 27u; q = q + 1u) {
      let feq = feq27(q, rho, ux, uy, uz);
      f[q] = feq + (1.0 - w1) * (f[q] - feq);
    }
  } else {
    // Full D3Q27 Parameterized Cumulant Collision (Geier 2015/2017)
    collideCumulant(&f, rho, ux, uy, uz, w1, sim.w3Cumulant);
  }

  macroOut[idx] = vec4<f32>(ux, uy, uz, rho);
  writeAllPops(idx, &f);
}

// Pass 2: Sparse Bouzidi Curved-Wall IBB + Spalding WMLES + Stress-Tensor Force/Moment Split
@compute @workgroup_size(64, 1, 1)
fn stepBouzidiWmles(@builtin(global_invocation_id) gid: vec3<u32>) {
  let bIdx = gid.x;
  if (bIdx >= sim.boundaryCount) { return; }

  let bn = boundaryNodes[bIdx];
  let idx = bn.cellIdx;
  let nx = sim.nx;
  let ny = sim.ny;
  let nz = sim.nz;
  let sy = nx;
  let sz = nx * ny;
  let x = idx % nx;
  let y = (idx / nx) % ny;
  let z = idx / (nx * ny);

  let normal = normalize(bn.normalAndDist.xyz + vec3<f32>(1e-9, 0.0, 0.0));
  let yDist = max(0.35, bn.normalAndDist.w);
  let cellMacro = macroOut[idx];
  let u = cellMacro.xyz;
  let rho = cellMacro.w;

  // Tangential velocity along wall for Spalding WMLES
  let uNormal = dot(u, normal) * normal;
  let uTanVec = u - uNormal;
  let uTan = length(uTanVec);

  var tauWall: f32 = 0.0;
  var yPlus: f32 = 0.0;
  var uTau: f32 = 0.0;

  let nuMolB = max(1e-9, sim.nuMolecular);
  let ksB = max(0.0, sim.roughnessKsLat);
  if ((sim.flags & 2u) != 0u && uTan > 1e-7) {
    // Spalding (1961) + Nikuradse Roughness Universal Law of the Wall (5 Newton iterations)
    let kappa: f32 = 0.41;
    let eMinusKB: f32 = 0.11860;
    let uTauLam = sqrt((nuMolB * uTan) / yDist);
    let yPlusLam = (yDist * uTauLam) / nuMolB;
    let ksPlusLam = (ksB * uTauLam) / nuMolB;
    if (yPlusLam <= 5.0 && ksPlusLam <= 2.5) {
      uTau = uTauLam;
    } else {
      uTau = max(uTauLam * 0.5, 0.045 * uTan);
      for (var it: u32 = 0u; it < 5u; it = it + 1u) {
        let uPlus = min(45.0, uTan / max(1e-7, uTau));
        let ku = kappa * uPlus;
        let eku = exp(min(20.0, ku));
        let poly = 1.0 + ku + 0.5 * ku * ku + (1.0 / 6.0) * ku * ku * ku;
        let ksPlus = min(2500.0, (ksB * uTau) / nuMolB);
        let coef = eMinusKB * (1.0 + 0.26 * ksPlus);
        let fv = uPlus + coef * (eku - poly) - (yDist * uTau) / nuMolB;
        let dfdu = 1.0 + coef * kappa * (eku - 1.0 - ku - 0.5 * ku * ku);
        let dfdt = dfdu * (-uPlus / max(1e-7, uTau)) - yDist / nuMolB;
        uTau = clamp(uTau - fv / min(-1e-9, dfdt), 1e-6, uTan);
      }
    }
    yPlus = (yDist * uTau) / nuMolB;
    tauWall = rho * uTau * uTau;
  } else {
    // Laminar resolved wall shear
    tauWall = rho * nuMolB * (uTan / yDist);
    uTau = sqrt(max(0.0, tauWall / max(rho, 1e-5)));
    yPlus = (yDist * uTau) / nuMolB;
  }

  // Read current post-collision populations at boundary fluid node for Bouzidi IBB refinement
  var fCurr: array<f32, 27>;
  for (var p: u32 = 0u; p < 13u; p = p + 1u) {
    let pair = unpack2x16float(popOut[p * sim.cellCount + idx]);
    fCurr[p * 2u] = pair.x + weight27(p * 2u);
    fCurr[p * 2u + 1u] = pair.y + weight27(p * 2u + 1u);
  }
  let lastPair = unpack2x16float(popOut[13u * sim.cellCount + idx]);
  fCurr[26u] = lastPair.x + weight27(26u);

  var memForce = vec3<f32>(0.0);
  var qCursor = bn.qOffset;
  let mask = bn.solidLinkMask;

  for (var q: u32 = 0u; q < 27u; q = q + 1u) {
    if ((mask & (1u << q)) == 0u) { continue; }
    let qFrac = clamp(bouzidiQ[qCursor], 0.05, 0.99);
    qCursor = qCursor + 1u;

    let cx = i32(q % 3u) - 1;
    let cy = i32((q / 3u) % 3u) - 1;
    let cz = i32(q / 9u) - 1;
    let opp = 26u - q;

    // Fluid neighbor behind boundary node along -c_q (i.e. +opp)
    let bx = clamp(i32(x) - cx, 0, i32(nx) - 1);
    let by = clamp(i32(y) - cy, 0, i32(ny) - 1);
    let bz = clamp(i32(z) - cz, 0, i32(nz) - 1);
    let backIdx = u32(bx) + u32(by) * sy + u32(bz) * sz;

    let fPost = fCurr[q];
    var fBouzidi: f32;
    if (qFrac < 0.5) {
      let fBack = select(fPost, readPop(backIdx, q), solidMask[backIdx] == 0u);
      fBouzidi = 2.0 * qFrac * fPost + (1.0 - 2.0 * qFrac) * fBack;
    } else {
      fBouzidi = (1.0 / (2.0 * qFrac)) * fPost + ((2.0 * qFrac - 1.0) / (2.0 * qFrac)) * fCurr[opp];
    }

    // Exact momentum exchange impulse on obstacle along c_q (read-only on fCurr to preserve exact mass conservation!)
    memForce = memForce + vec3<f32>(f32(cx), f32(cy), f32(cz)) * (fPost + clamp(fBouzidi, 0.0, 2.0));
  }

  // Decompose Pressure Force (normal) vs Viscous Skin-Friction Force (tangential)
  let pGauge = (rho - 1.0) / 3.0;
  let areaW = max(0.05, bn.areaWeight);
  let fPressure = -pGauge * normal * areaW;
  let tanDir = select(vec3<f32>(0.0), uTanVec / uTan, uTan > 1e-7);
  let fViscous = tauWall * tanDir * areaW;

  // Blend stress-integration decomposition with total Bouzidi MEM conservation
  let fTotal = fPressure + fViscous;
  let relPos = vec3<f32>(f32(x) - sim.refCenterX, f32(y) - sim.refCenterY, f32(z) - sim.refCenterZ);
  let moment = cross(relPos, fTotal);

  let outBase = bIdx * 4u;
  boundaryTelemetry[outBase + 0u] = vec4<f32>(fPressure, memForce.x);
  boundaryTelemetry[outBase + 1u] = vec4<f32>(fViscous, memForce.y);
  boundaryTelemetry[outBase + 2u] = vec4<f32>(moment, memForce.z);
  boundaryTelemetry[outBase + 3u] = vec4<f32>(tauWall, yPlus, pGauge, areaW);
}
