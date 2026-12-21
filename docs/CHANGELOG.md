# Changelog

All notable changes to WindSim are documented in this file.

## [2.0.0] - 2026-12-21

### Added
- **Unified White-and-Orange Design System (`styles/tokens.css`, `styles/lab-shell.css`)**:
  - Consistent WCAG AA-compliant palette (`#FFFFFF`, `#F7F7F8`, `#C4452B` primary accent, `#181412` ink) and shared topbar/mode-switcher shell across `index.html`, `pages/sandbox.html`, and `pages/cfd.html`.
  - Slide-over responsive drawers (`.ws-drawer--left`, `.ws-drawer--right`, `.ws-scrim`) and `>= 44×44px` touch targets for tablet (`768×1024`) and mobile (`390×844`) viewports.
- **Beginner-Friendly Guided Workflows**:
  - Sandbox: front-and-center Guided Presets (`Baseline Field Test`, `Crosswind Sports Test`, `Frisbee Spin Lab`, `Storm Umbrella`, `High Altitude Thin Air`, `Shuttlecock Wake`, `Heavy Cargo Drop`, `Vortex Lab`) and Primary Controls, with advanced physics/sweep/validation sections tucked inside collapsed `<details>`.
  - CFD Lab: Quick Case Presets (`Sphere in Wind (Quick)`, `NACA 0012 Airfoil (10° Lift)`, `Cube Bluff Body`, `Cylinder Vortex Wake`, `Ahmed Body (Car)`) with 1-click `Setup & Run` (`#btn-setup-run`) and topbar `Quick Run`.
- **Non-Blocking CFD Execution & Expanded Solver Features (`src/cfd/`)**:
  - Web Worker execution (`src/cfd/worker.js`) with `Transferable` field buffers and automatic main-thread fallback.
  - Non-periodic post-stream boundary conditions (regularized velocity inlet, convective fixed-pressure outflow, free-slip lateral tunnel walls).
  - O(N) 6-connected exterior BFS flood-fill voxelizer (`src/cfd/geometry.js`) with `-0` key normalization, AABB-scaled vertex welding, degenerate triangle filtering, auto-flipped negative-volume handling, and pure-JS SHA-256 fallback.
  - Built-in procedural `Ahmed Body` (`car`) geometry, `THREE.GLTFLoader` support with SRI for `.glb`/`.gltf` uploads, isotropic cubic-voxel grid sizing (`computeIsotropicGrid()`), and quadratic local Smagorinsky LES (`tau >= 0.51`).
  - Wired `Export`, `Screenshot`, live convergence graph (`#conv-graph`), rolling FPS (`#sb-fps`), `Max Speed` (`#r-maxvel`), native `<dialog>` session restore modal, and perceptual colormap LUTs / `DataTexture` slices / arc-length RK4 streamlines.
- **Automated Test Suites (`tests/`, `package.json`)**:
  - `tests/sandbox-physics.test.js`: unit & all 6 `VALIDATION_CASES` checks via `node:test`.
  - `tests/sandbox-solvers.test.js`: solver contracts, `WindSimUtils` (`csvCell`, `assetUrl`, `deepClone`), `CONTROL_LIMITS`, and `normalizeScenario` clamping.
  - `tests/cfd-geometry.test.js`: `TriMesh`, `BVH`, O(N) `Voxelizer`, and SHA-256 fallback.
  - `tests/cfd-solver.test.js`: migrated 6 deterministic checks plus isotropic grid, NACA 0012 `10°` lift, Ahmed Body, quadratic LES, and `RegimeManager` gating.
  - `tests/e2e-browser.mjs`: multi-viewport (`1440×900`, `768×1024`, `390×844`) Chromium E2E verification covering console/network errors, horizontal overflow, WCAG AA contrast, navigation transitions, and live simulations.

### Changed
- **Clean Folder Structure**:
  - Moved lab pages to `pages/sandbox.html` and `pages/cfd.html`.
  - Organized CSS into `styles/` (`tokens.css`, `entry.css`, `lab-shell.css`, `sandbox.css`, `cfd.css`) and JS into `src/shared/`, `src/sandbox/`, and `src/cfd/`.
  - Updated `WindSimUtils.assetUrl()` and `CFDEngine.navigateHome()` for `/pages/*` route resolution.
- **Entry Page & Transition Polish (`index.html`, `src/shared/entry-launcher.js`, `src/shared/page-transition.js`)**:
  - Replaced 12,501-node interactive grid DOM with lightweight `<canvas>` grid rendering; removed external Three.js/GSAP/Lucide CDN dependencies from `index.html`.
  - Lazy-started raw WebGL radial portal transition on activation (`prefers-reduced-motion` aware), added mobile vertical scrolling, and fixed keyboard `Enter` / modifier-click behavior.
- **Sandbox Physics & Rendering Remediation (`src/sandbox/`)**:
  - Hollow-sphere inertias (`2/3 m r²`) for `soccer`, `tennis`, `basketball`, `pingpong`, `volleyball`; rough fuzzy `tennis` drag branch; `pingpong` bounce `<= 1.0`; `crate.area` matching `dims[0] * dims[2]`; `SOLVER_PROFILES` metadata fields populated.
  - ISA/Sutherland altitude viscosity `computeMu(altitude)` and Mach metric; smooth zero `Cm` at `alpha -> 0` without `cpOffset × F_aero` double-counting; exact `disc` `supportExtentAlong()` and `projectedArea()`; `t=0` `omegaWorld`/`omegaBody` initialization; Rankine vortex core regularization, `modeStrength = 0` identity, and `wake <= 0.85` clamp; yaw-preserving ground contact and zero `!env.grav` `pe_J`.
  - Cached GLTF template cloning (preventing `OBJ_DEFS.helmet` mutation), `InstancedMesh` impact markers, `PMREMGenerator` HDR environment filtering, unified shadow frustum tracking, pointer-event camera controls, `ResizeObserver` graph sizing, and `WindSimUtils.csvCell` formula-injection escaping.
- **CFD Regime & Calibration Alignment (`src/cfd/coefficients.js`, `src/cfd/regime.js`)**:
  - Dimensionless lattice `Cd`/`Cl`/`Cs` are reported at `Re_actual` after convective settling across `LOW-RE LATTICE`, `NEAR`, and `MATCH` regimes, while physical Newton force output remains strictly gated on `MATCH`.

### Removed
- Retired legacy `js/windsim-entry.js`, `css/windsim-entry.css`, `css/cfd-entry.css`, `css/lab-layout.css`, `js/cfd-tests.js` (migrated to `tests/cfd-solver.test.js`), `scratch/audit_validation.js`, and root `sandbox.html` / `cfd.html`.

## [v2.6] - 2026-04-13

### Added
- Initial modular split of sandbox textures, models, scene, mounted wind-tunnel mode, playback timeline, parameter sweeps, and multi-plane flow probe slices.
