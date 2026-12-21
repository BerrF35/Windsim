# WindSim v2.0 Validation Report

All automated unit, physics, geometry, solver, and multi-viewport browser E2E checks were executed on Node.js `v24.21.0` and headless Chromium against `C:\Users\Admin\Desktop\Windsim`.

---

## 1. Automated Suite Summary

| Suite | Command | Result | Scope Covered |
|---|---|---|---|
| Sandbox Physics (`tests/sandbox-physics.test.js`) | `npm test` | **10 / 10 PASS** | `WindSimData` inertias/curves/profiles, Sutherland `computeMu`, `Cm(0)=0`, `supportExtentAlong`, `projectedArea`, `sampleWindAt`, `applyGroundContact`, and all 6 `VALIDATION_CASES` |
| Sandbox Solvers & Utils (`tests/sandbox-solvers.test.js`) | `npm test` | **7 / 7 PASS** | `WindSimSolvers` contracts (`sandbox`, `kinematic`), kinematic telemetry/forceHistory recording, `csvCell`, `assetUrl`, `deepClone`, `CONTROL_LIMITS`, `normalizeScenario` clamping |
| CFD Geometry (`tests/cfd-geometry.test.js`) | `npm test` | **7 / 7 PASS** | `-0` key welding, AABB-scaled welding, degenerate filtering, negative-volume auto-flip, `BVH`, O(N) `64³` sphere voxelization (`~16–19 ms`), pure-JS SHA-256 fallback |
| CFD LBM Solver (`tests/cfd-solver.test.js`) | `npm test` | **11 / 11 PASS** | Migrated 6 deterministic checks + isotropic grid, NACA 0012 `10°` positive `Cl`, Ahmed Body (`car`) validity, quadratic LES viscosity (`tau >= 0.51`), `RegimeManager` gating |
| Browser E2E (`tests/e2e-browser.mjs`) | `npm run test:e2e` | **PASS** | `index.html`, `pages/sandbox.html`, `pages/cfd.html` across `1440×900`, `768×1024`, `390×844` (0 console/network errors, 0 overflow, WCAG AA contrast, live presets & drawers) |

**Total `npm test` result:** `35 / 35` tests passed.

---

## 2. Sandbox Physics Validation Cases (`VALIDATION_CASES`)

All 6 benchmark cases in `src/sandbox/data.js` were executed at `600 Hz` (`SUB = 10`) via `WindSimPhysics.startValidation()`:

| Case ID | Checks Passed | Key Measured Metrics |
|---|---|---|
| `golf_drag_crisis` | **2 / 2 PASS** | `minCd = 0.257`, `maxRe = 147,329` (target `Cd` `0.18–0.30`, `Re` `70k–500k`) |
| `frisbee_glide` | **2 / 2 PASS** | `glideRatio = 10.602`, `meanCl = 0.246` (target `glideRatio` `2.0–12.0`, `meanCl` `0.15–1.10`) |
| `shuttlecock_stability` | **2 / 2 PASS** | `finalAoA = 0.873°`, `meanCd = 0.551` (target `AoA` `0–18°`, `Cd` `0.50–0.70`) |
| `brick_settle` | **2 / 2 PASS** | `rollAngle = 5.661°`, `travel = 7.241 m` (target `rollAngle` `0–22°`, `travel` `0.5–8.0 m`) |
| `crate_resize_stress` | **4 / 4 PASS** | `invalidState = 0`, `meanCd = 0.865`, `travel = 35.390 m`, `impactCount = 16` |
| `basketball_tunnel_endurance` | **4 / 4 PASS** | `invalidState = 0`, `impactCount = 6`, `maxSpeed = 17.950 m/s`, `finalSpeed = 0.001 m/s` |

---

## 3. CFD D3Q19 LBM Solver Validation

### 3.1 Geometry & O(N) Exterior Flood-Fill Voxelizer (`src/cfd/geometry.js`)
- **`64³` Sphere (`r = 0.6 m` in `6×6×6 m` domain):**
  - Sync voxelization time: **~16–19 ms** (`< 1000 ms` threshold).
  - Voxelized projected frontal area: **`1.1953 m²`** vs analytical $\pi r^2 = 1.1310\text{ m}^2$ (within 5.7%).
- **Manifold & Edge-Case Handling:** `-0` and `+0` vertices weld into a single index (`0` open edges), degenerate triangles are filtered cleanly with warnings, negative-volume meshes auto-flip to solid interiors, and `generateHash()` returns identical 64-char SHA-256 digests with or without `crypto.subtle`.

### 3.2 Sphere Convergence & Open-Boundary Mass Drift (`32³`, `U = 0.08`, `τ = 0.60`, `+X`)
Open boundaries use regularized velocity inlet, convective fixed-pressure outflow (`rho = 1.0`), and free-slip lateral walls:

| Iteration | Raw Drag (lu) | Raw Lift (lu) | Lattice `Cd` | Mass Drift |
|---:|---:|---:|---:|---:|
| 1 | 0.00000 | 0.00000 | 0.0000 | 0.0000% |
| 200 | 0.68274 | 0.00000 | 6.2752 | 2.6744% |
| 400 | 0.57521 | 0.00000 | 5.2869 | 0.0720% |
| 600 | 0.58782 | -0.00000 | 5.4028 | 0.0442% |
| 800 | 0.58821 | -0.00000 | 5.4063 | 0.0439% |

At `600` iterations (`Re_actual = 19.2`, `LOW-RE LATTICE`), `Mass Drift` stabilizes at **0.0442%** (`< 5%` limit) and dimensionless `Cd` settles cleanly at `5.40` (consistent with low-Re Stokes/Oseen sphere drag).

### 3.3 Directional Symmetry & Sign Consistency (`20³`, `U = 0.08`, `τ = 0.65`)
Empty-domain Y/transverse symmetry error across `+x`, `-x`, `+z`, `-z` is `< 1e-5` (zero asymmetry). Sphere directional drag checks:

| Inlet Direction | Mapped Drag (lu) | Mapped Lift (lu) | Mapped Side (lu) |
|---|---:|---:|---:|
| `+x` | `+0.13393` | `+0.00008` | `-0.00022` |
| `-x` | `+0.13437` | `-0.00033` | `-0.00003` |
| `+z` | `+0.13496` | `-0.00023` | `+0.00023` |
| `-z` | `+0.13527` | `+0.00001` | `+0.00001` |

### 3.4 Airfoil Lift, Ahmed Body, LES & Stability
- **NACA 0012 (`10°` AoA, isotropic `32`-tier grid):** Produces positive lift (`Cl > 0`) and positive drag (`Cd > 0`) using planform area (`c × b`).
- **Ahmed Body (`25°` rear slant fastback):** Validates watertight (`0` open edges), voxelizes cleanly, and runs stably in LES mode with finite positive `Cd`.
- **Quadratic Smagorinsky LES (`τ0 = 0.51`):** Maintains `tauMin >= 0.51`, raises `tauMax > 0.51` in obstacle shear regions, and produces identical bitwise buffer hashes across repeated deterministic runs.
- **Divergence Handling:** Over-Mach (`u > 0.25 lu/ts`) and `NaN` states halt immediately with `status: 'diverged'` and `isDiverged: true` without silent density/velocity clamping.

---

## 4. Multi-Viewport Browser E2E Verification (`tests/e2e-browser.mjs`)

Verified in headless Chromium across Desktop (`1440×900`), Tablet (`768×1024`), and Mobile (`390×844`):
- **Errors & Assets:** `0` uncaught `pageerror` exceptions, `0` `console.error` messages, and `0` failed local HTTP requests (`4xx`/`5xx`).
- **Layout & Contrast:** `document.documentElement.scrollWidth <= window.innerWidth` on `index.html`, `pages/sandbox.html`, and `pages/cfd.html` across all 3 viewports; `index.html` DOM count `< 250`; WCAG AA contrast (`>= 4.5:1` normal, `>= 3.0:1` large) verified on key headings, labels, navigation, and action buttons.
- **End-to-End Workflows:** Keyboard `Enter` and pointer navigation between `index.html`, `pages/sandbox.html`, and `pages/cfd.html`; mobile `WINDSIM` home link (`>= 44 px` tap target, including `#btn-home` navigation from mobile `pages/cfd.html`) and `.cfd-viz-btn` (`>= 44 px` on tablet/mobile); Sandbox preset selection + live telemetry (`finite` non-`NaN` state, including `kinematic` solver telemetry) + collapsed advanced `<details>`; CFD Lab `Setup & Run` (`Sphere in Wind (Quick)`) executing non-blockingly in the Web Worker (`rAF` gap `< 500 ms`), rendering finite `Cd`/`Cl`/`Cs` and `#conv-graph`, rapid preset switching (`cube_bluff` laminar → reset → `cylinder_wake` LES) preserving `mode === 'les'`, and opening the `Results` drawer cleanly on tablet and mobile.
