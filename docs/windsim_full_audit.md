# WindSim — End-to-End Engineering, Physics, UX & Security Audit (175 Findings)

## Follow-up changes (2026-12-19)

The original findings below describe the audit baseline and are not all current. Follow-up tables record fixes against subsequent commits; unlisted findings remain open. This is a focused continuation, not a re-audit of all 175 findings. After a user correction, the original designed split-panel home page and Sandbox entry presentation were restored; earlier follow-up statements that they had been removed are superseded.

| Finding | Follow-up status |
| --- | --- |
| #001 Navigation dead-end | Fixed: added Home and CFD Lab links to the Sandbox; made the CFD brand link work and added a Sandbox link in the CFD toolbar. |
| #006 WebGPU capability claims | Fixed: UI now describes the CPU LBM solver and WebGL viewport. Removed WebGPU detection from CPU workload-tier selection. |
| #047 Kinematic solver crash | Fixed: solver switching now resets through the app API; the Kinematic solver now uses the current state model for reset, gravity stepping, and ground bounce. |

The WebGPU wording was checked against the [Three.js WebGLRenderer documentation](https://threejs.org/docs/pages/WebGLRenderer) and [Three.js WebGPURenderer guide](https://threejs.org/manual/pages/webgpurenderer). `cfd-engine.js` constructs `THREE.WebGLRenderer`; its LBM work is CPU JavaScript, so the interface no longer presents WebGPU as active.

**Verification (first follow-up):** JavaScript syntax checks were run for the changed JavaScript files. No full browser or numerical regression suite was run; remaining findings in this audit are still open unless explicitly marked above.

## Continued fixes (2026-12-19)

The original split-panel launcher and designed Sandbox entry presentation are restored from the pre-simplification revision at the user's request. Both choices still route to their labs, and the Sandbox entry mounts over the running simulator. The broken, unregistered `grid_2d` solver remains removed. Sandbox toggle controls are native buttons with state exposed through `aria-pressed`; both lab pages have visible keyboard focus styling and stronger secondary text contrast. The audit's launcher and entry-overlay performance findings remain open.

| Finding(s) | Continued status |
| --- | --- |
| #002, #013–#020 | Open: the original home experience has been restored; its earlier launcher performance and hierarchy findings have not been addressed. |
| #025–#038 | Open: the Sandbox entry presentation and its supporting assets have been restored at the user's request. Their original performance and lifecycle findings remain for future work. |
| #039–#044 | Fixed in the Sandbox physics path: corrected relative-wind Magnus direction and bounded lift, signed angle of attack, world-frame quaternion update, angular damping, and ground-contact torque integration. |
| #045–#046 | Removed the unused `grid_2d` module that crashed during load and was not registered. |
| #050 | Fixed for smooth spheres with the continuous Morrison drag correlation; golf-ball drag remains an illustrative roughness curve, not a calibrated object-specific correlation. |
| #051 | Fixed: disabling Reynolds drag now uses the object's constant `Cd0`. |
| #054 | Fixed: scenario application only copies known fields of matching primitive types, validates object/surface/wind keys, bounds numeric inputs, and rejects non-object JSON imports. File read errors are reported. |
| #052 | Fixed in the Sandbox physics path: a fixed 1/600 s substep accumulator advances simulation time before each physics substep and caps catch-up work at 120 steps per frame. |
| #053 | Partially fixed: floor friction now uses the available upward support force (including gravity-off cases), and `slide` objects use the sliding contact path. Resting yaw preservation, rotational rolling drag, and a complete contact energy model remain open. |
| #084, #154–#155 | Fixed in the edited pages: removed the illegal page-transition canvas/shader from `<head>`, added `:focus-visible`, and increased muted text contrast. This does not establish full WCAG conformance. |
| #086 | Fixed at 390×844 in the CFD page: the sidebar remains visible, the viewport remains usable, and the document does not overflow horizontally. |
| #087 | Partially fixed: scenario imports and merges are safer; saved scenarios already in browser storage are not fully schema-migrated or rejected at load. |
| #088 | Fixed: generated sweep identifiers use `crypto.randomUUID()` with a timestamp/random fallback. |
| #089 | Fixed: global shortcuts now ignore focused controls and modifier-key combinations, repeated Space is ignored, and held movement keys clear on window blur. |
| #090 | Fixed: mounted sweeps and validation check optional solver methods before calling them; unsupported validation shows an explanation. |
| #091 | Fixed: summary and point deltas require finite values on both sides, so missing measurements display `n/a`. |
| #092 | Fixed: historical sweep metadata reads `solver`, `obj`, and `surf`, matching the saved scenario schema. |
| #100 | Fixed: saved sweeps are filtered for a valid schema, incomplete runs are rejected, and loading a sweep preserves the current paused state. |
| #156–#157 | Fixed on the CFD page: mesh choices, accordion headers, and the mesh upload control support Enter/Space with exposed pressed/expanded state; form controls now receive accessible names from their visible control captions. |
| #159 | Fixed on the CFD page with header, navigation, sidebar, main, and footer landmarks, one page-level heading, and section headings. |
| #108–#119 | Still open except the parts explicitly noted here. No claim is made that the CFD inlet/outlet boundary scheme, physical coefficient calibration, or full LBM conservation behavior is solved. |
| #113 | Fixed: the NACA 0012 is kept in chord-X / thickness-Y / span-Z orientation, and the closed trailing edge uses the `-0.1036` coefficient without a duplicate trailing-edge point. |
| #115 | Partially fixed: physical force readouts are suppressed unless Reynolds calibration is within tolerance. Calibration anchors are still fixed defaults, so users cannot set their own physical flow conditions and dimensionless coefficients remain gated. |
| #110 | Fixed the audited accounting/rescaling defect: solid cells are excluded from total mass and residual calculations, and the global population rescale was removed. This does not substitute for validating the solver's boundary conditions or long-run conservation. |
| #117 | Fixed for the audited inputs: initialization and snapshot restore validate grid, mask, `tau`, inlet values and population buffers; `deriveScales()` rejects invalid or non-positive physical inputs; init/reset clear residual, velocity and force state. LES tuning-range validation remains separate. |
| #158 | Partially fixed: the active Three.js and Lucide scripts are pinned with SRI. Other third-party references and the old Three.js release still need a coordinated upgrade/bundling review. |

### Research used

- The smooth-sphere drag change follows the Morrison (2013) correlation reproduced in [Michigan Tech's sphere-flow course handout](https://pages.mtu.edu/~fmorriso/cm310/2020Exam4Handout.pdf#page=10). This supports continuity across the Reynolds-number regimes in the implemented smooth-sphere curve; it does not model each sports ball's surface roughness.
- For the unresolved CFD boundary work, the peer-reviewed [LBM inlet/outlet boundary-condition study](https://pmc.ncbi.nlm.nih.gov/articles/PMC7605305/) describes Zou–He nonequilibrium bounce-back and the D3Q19 extension. The present changes do not implement that boundary scheme, so finding #109 remains open.
- For the airfoil geometry, the [AIAA CFD Drag Prediction Workshop NACA 0012 reference](https://pmc.ncbi.nlm.nih.gov/articles/PMC6907020/) documents the closed trailing-edge convention used to avoid a finite gap at the trailing edge.
- Accessibility changes were checked against [WCAG 2.2 Success Criterion 1.4.3](https://www.w3.org/TR/WCAG22/#contrast-minimum), which sets 4.5:1 for normal text and 3:1 for large text. Token adjustments alone do not prove that every rendered text/background pair conforms.

**Verification (continued fixes):** JavaScript parse checks were run on changed scripts. Browser checks confirmed the restored home screen and both lab links, and the Sandbox entry screen mounted over the lab after restoring its React import map. Earlier checks confirmed Sandbox toggle state, Kinematic solver selection, and usable 390×844 layouts for both labs. CFD checks confirmed semantic landmarks and heading levels, named inputs, keyboard activation for mesh and accordion controls, and accurate pressed/expanded state. These checks do not validate long-run CFD numerical accuracy, all saved/imported data cases, or full assistive-technology conformance.

## Interface hierarchy follow-up (2026-12-20)

The launcher and Sandbox onboarding remain unchanged. Inside the labs, Sandbox controls are grouped into Setup, Physics, Analysis, and View tabs; secondary telemetry is collapsed behind a More metrics control. The CFD setup guide has been shortened, technical solver details are collapsible, the results rail appears after a run is prepared, and the status strip shows fewer duplicate configuration values. This is a layout improvement, not a full usability or accessibility re-audit.

| Finding | Interface follow-up |
| --- | --- |
| #007 | Partially addressed inside the labs: grouped Sandbox controls and deferred CFD results reduce the first-view control load. Launcher hierarchy and the separate Sandbox onboarding presentation remain as originally designed. |

**Verification (interface hierarchy):** Browser review at 1280×720 confirmed the CFD setup-first view with the empty results rail hidden, and the Sandbox Setup/Physics categories with secondary telemetry collapsed. Switching to Physics displayed only its grouped controls. The Sandbox onboarding remained intact. Mobile breakpoint and assistive-technology reviews were not performed; no claim of full responsive or accessibility conformance is made.

**Repository:** [Windsim](file:///C:/Users/Admin/Desktop/Windsim) (follow-up based on `main` after `e0a3660`)
**Scope Audited:** 100% line-by-line review of all **28 source files (~15,759 LOC)** + live Playwright runtime, console, network, interactive workflow, and multi-viewport inspection (`1440×900`, `768×1024`, `390×844`) across [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html), and [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html) + Modern Web Guidance automated legacy scan + Node validation script execution.

---

## Executive Verdict

> [!CAUTION]
> **Baseline assessment (before the follow-ups above):** The original audit recorded severe solver, physics, accessibility, performance, and responsive issues. Several are now fixed or obsolete as recorded above; many CFD numerical and workflow findings remain open. The old baseline's claims and measurements below should not be read as a fresh current-state audit.

### Audit Scorecard by Domain & Severity

| Domain | P0 Critical | P1 High | P2 Medium | P3 Low | Total |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 1. Cross-Surface Architecture & Product Cohesion | 2 | 5 | 4 | 1 | **12** |
| 2. Launcher (`index.html`) | 3 | 5 | 4 | 0 | **12** |
| 3. Sandbox Entry Overlay (`windsim-entry.js/css`) | 1 | 8 | 5 | 0 | **14** |
| 4. Sandbox Physics, Aero & Solvers | 10 | 10 | 8 | 1 | **29** |
| 5. Sandbox 3D Rendering, Models & Textures | 3 | 8 | 4 | 1 | **16** |
| 6. Sandbox UI, Workflows, HUD & Responsive | 4 | 9 | 10 | 1 | **24** |
| 7. CFD Lab Physics & D3Q19 LBM Solver | 8 | 6 | 2 | 1 | **17** |
| 8. CFD Lab Geometry, Post-Proc, Persistence & UI | 7 | 18 | 3 | 1 | **29** |
| 9. Accessibility (WCAG 2.1 AA), Modern Web & Security | 5 | 8 | 2 | 0 | **15** |
| 10. Testing, Verification & Engineering Hygiene | 1 | 2 | 4 | 0 | **7** |
| **TOTAL BASELINE FINDINGS** | **44** | **79** | **46** | **6** | **175** |

---

## 1. Cross-Surface Architecture, Navigation & Product Cohesion (`#001`–`#012`)

- **#001 `[P0]` Navigation dead-end in Sandbox & missing Sandbox ↔ CFD switcher** — [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html) (entire file), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L128-L134).
  Entering `sandbox.html` provides **zero** link back to `index.html` or over to `cfd.html`. Inside `cfd.html`, there is no link to `sandbox.html`, and the brand link `<a href="index.html" onclick="return false;">` intentionally sabotages navigation.
  **Fix:** Add a unified persistent top header/mode switcher across both labs: Home link + segmented `[Sandbox | CFD Lab]` switch.
  **Follow-up:** Fixed. Sandbox now links to Home and CFD Lab; CFD now links to Home and Sandbox.

- **#002 `[P0]` Double-gated splash screen traps users after clicking "Enter Sandbox"** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L694), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L680), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js).
  Clicking `ENTER SANDBOX` on `index.html` drops users into a **second** 1,924-line React marketing/onboarding overlay (`#entry-root`) styled by 1,823 lines of CSS before they can touch the simulator.
  **Fix:** Delete the redundant full-page landing gate in `sandbox.html`; land directly in the live simulator with a compact non-blocking quick-start preset bar (or optional tour).

- **#003 `[P1]` Four-way visual theme & design-token schizophrenia** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L17-L26), [windsim-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/windsim-entry.css#L1-L16), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L8-L40), [cfd-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/cfd-entry.css#L3-L29), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L8).
  Four independent visual identities clash: (1) Launcher uses coral `#e8715a` + cream `#f5eee7` + `Outfit`; (2) Sandbox Entry uses `#0d1116` + different coral `#ec725a` + cream ink + implicit `--cyan`; (3) Sandbox uses `#0C1117` + cyan `#5AD1FF` + coral favicon + hardcoded coral/charcoal JS-injected styles; (4) CFD Lab uses `#0a0e13` + cyan `#5ad1ff` + different cyan favicon `#22cded` + hardcoded Tailwind `#ef4444`.
  **Fix:** Create a single authoritative `css/tokens.css` imported by all 3 pages (one color/surface/accent system, one typography pairing, one brand favicon).

- **#004 `[P1]` Contradictory naming across all three surfaces** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L681-L727), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L6), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L6).
  Uses 7 conflicting names: `Module A`, `Live Sandbox`, `Aerodynamic Sandbox`, `WindSim 3D - Aerodynamic Lab`, `Module B`, `Phase D Workbench`, `CFD Laboratory`, `CFD Lab`.
  **Fix:** Standardize canonical product naming everywhere: `WindSim` (brand), `Aerodynamic Sandbox` (or `WindSim Sandbox`), and `CFD Lab` (or `WindSim CFD`).

- **#005 `[P1]` Internal engineering jargon (`Phase D`, `old build`) leaked into production UI** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L7), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L177-L656) (8 occurrences), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L667).
  Public banners, badges, meta descriptions, and status bars expose internal sprint labels (`Phase D active`, `Phase D ready`, `Domain sizing is live in Phase D`, `Much taller test chamber than the old build`).
  **Fix:** Replace all sprint/milestone jargon with clear, user-facing capability labels (e.g., `D3Q19 LBM Solver`, `Chamber height (40–500 m)`).

- **#006 `[P1]` Dishonest hardware/WebGPU framing across Launcher and CFD Lab** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L730), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L7), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L701), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L1343).
  Both pages advertise `"Hardware routing"` and `"WebGPU visualization supported"`, yet `cfd-engine.js:701` creates a Three.js r128 **`WebGLRenderer`** and runs a single-threaded **CPU JS** solver—WebGPU is never actually used to render or compute anything.
  **Fix:** Accurately label the current stack (`CPU LBM + WebGL Viewport`) until genuine WebGPU compute/render pipelines ship.
  **Follow-up:** Fixed. Launcher and CFD labels describe CPU LBM and WebGL; CPU hardware tier selection no longer depends on `navigator.gpu`.

- **#007 `[P1]` 1-to-3 UX hierarchy & severe cognitive overload** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L657-L738), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L127-L674).
  `index.html` gives equal 50/50 weight to an instant interactive toy and a multi-stage technical solver; `cfd.html` dumps ~28 competing chrome regions simultaneously on first paint—including 9 empty `—` metric cards, blank convergence chart, regime advisor, solver info, and "About" panel while the user is still choosing a sphere.
  **Fix:** Give the Launcher a clear primary/secondary recommendation hierarchy; in `cfd.html`, progressively disclose results/post-processing panels when a run begins and collapse reference panels by default.

- **#008 `[P2]` Monolithic inline CSS/JS & copy-pasted transition shader prevent caching and CSP** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html) (1,105L), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L20-L642), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L32-L122).
  ~625 lines of inline CSS + ~360 lines of inline JS in `index.html`, ~485 lines of inline CSS + ~130 lines of inline JS in `sandbox.html`, and ~100 lines of copy-pasted WebGL transition code duplicated verbatim across `sandbox.html` and `cfd.html` (plus 14 inline `onclick="..."` handlers).
  **Fix:** Extract `css/launcher.css`, `css/sandbox.css`, and a single shared `js/page-transition.js`; replace all inline `onclick` handlers with `addEventListener`.

- **#009 `[P2]` God-files & split-brain DOM construction in Sandbox** — [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js) (1,924L), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js) (1,273L), [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L326-L339).
  Half the Sandbox sidebar/HUD lives in `sandbox.html` while the other half is injected as concatenated HTML/CSS strings inside `windsim-ui.js` (`injectUiStyles`, `injectExtraPanels`). `windsim-app.js:326-339` also overwrites `app.ui` with a verbatim duplicate of the object already returned by `UI.install(app)`.
  **Fix:** Move all static HTML/CSS out of JS strings into semantic HTML + CSS files; decompose `windsim-ui.js` and `cfd-engine.js` (1,513L) into focused ES modules; delete duplicate `app.ui` re-assignment.

- **#010 `[P2]` Extensive duplicated utility functions & constants across modules** — [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L12-L65), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L7-L91), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L182-L191), [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L23-L91), [windsim-scene.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-scene.js#L41-L43), [windsim-textures.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-textures.js#L8).
  `clamp()` is copy-pasted **6×**, `JSON.parse(JSON.stringify(...))` deep-clone **4×** (flagged by Modern Web Guidance — silently coerces `NaN`/`Infinity` to `null`), `$(id)` **3×**, `titleize` **2×** (with diverging regexes), `displayBody`/`displayTime` **2×**, `EXPERIMENT_FIELDS` vs `SWEEP_FIELDS` **2×**, and `boxInertia()` **2×**.
  **Fix:** Centralize shared utilities (`clamp`, `structuredClone`, `titleize`, `SWEEP_FIELDS`, inertia helpers) in a single `js/windsim-utils.js` module.

- **#011 `[P2]` `docs/CHANGELOG.md` severely stale & contradicts shipped CFD UI** — [CHANGELOG.md](file:///C:/Users/Admin/Desktop/Windsim/docs/CHANGELOG.md#L5-L20).
  Still describes the CFD lab as `"Phase A CFD workflow gating"` and `"a workbench shell rather than a solved production solver"`, omitting all Phase B–D solver, geometry, coefficient, regime, and post-processing modules.
  **Fix:** Update `CHANGELOG.md` and `README.md` to reflect actual implemented architecture and known limitations accurately.

- **#012 `[P3]` Inconsistent scientific typography, units & accordion patterns across labs** — [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L647-L679), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L200-L673).
  Sandbox uses ASCII approximations (`deg`, `m/s^2`, `kg/m^3`, `r/s`, `dE`, `Pa.s`, `w x vrel`) and native `<details>/<summary>`, while CFD Lab uses Unicode (`×`, `ρ`, `τ`, `ν`, `m²`, `−`, `—`) and inaccessible custom `<div>` accordions.
  **Fix:** Standardize clean Unicode scientific notation (`°`, `m/s²`, `kg/m³`, `rad/s`, `ΔE`, `Pa·s`, `ρ`, `μ`) and native `<details>/<summary>` across both labs.

---

## 2. Launcher (`index.html`) — Visual, Anti-Slop, Performance & Responsive (`#013`–`#024`)

- **#013 `[P0]` Catastrophic DOM bloat: 12,501 DOM nodes & 16,384 event listeners on a 2-button page** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L861-L937) (`createInteractiveGrid`).
  Confirmed live in Playwright (`domNodeCount: 12501`, `igCellCount: 8192`): spawns `64×64` `.ig-cell` divs + `1,024` SVGs × 2 panels plus **16,384** individual `mouseenter`/`mouseleave` closures, then reflows all 12,501 nodes on hover via `transition: flex`!
  **Fix:** Delete the DOM grid completely; replace with pure CSS `repeating-linear-gradient` or a single lightweight `<canvas>` with 1 `pointermove` listener.

- **#014 `[P0]` Always-on hidden 60 FPS WebGL shader loop + GLSL division-by-zero** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L983), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L1047-L1051).
  `TransitionEngine.animate()` compiles and runs a full-screen 12-iteration WebGL fragment shader at 60 FPS permanently while `#transition-canvas` has `opacity: 0`, burning GPU/battery immediately on load (and never pauses on `document.hidden`). Line 983 divides `0.004 / abs(dist - ring_dist)` with zero epsilon guard (`Inf`/`NaN` artifacts on mobile GPUs).
  **Fix:** Lazy-start WebGL only inside `triggerTransition()`, stop cleanly on completion, pause ambient effects on `document.hidden`, and clamp denominators with `max(..., 5e-4)`.

- **#015 `[P0]` Systemic WCAG AA contrast collapse across almost every text element (`1.30:1`–`2.63:1`)** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L21-L24), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L210-L356), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L535-L575).
  Measured contrast ratios: `#f5eee7` on `#e8715a` = **2.63:1** (fails even large text!); `.panel-left .title-accent` (`rgba(255,255,255,.45)`) = **1.67:1**; `.panel-body` = **2.26:1**; `.brand-text` = **1.99:1**; `.panel-right .kicker`/`.title-accent` = **2.63:1**; `.panel-right .cta` white-on-coral = **3.03:1**; `.bottom-hint` `"CHOOSE YOUR LAB"` straddling the coral/cream split = **1.30:1** on coral / **1.89:1** on cream!
  **Fix:** Redesign the launcher palette around the unified high-contrast dark engineering theme (or dark `#141210` ink on saturated accent) enforcing ≥4.5:1 normal text and ≥3.0:1 large text everywhere.

- **#016 `[P1]` Vertical content clipping & unscrollable trap on Mobile and short laptops** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L29-L58), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L594-L619).
  `html, body { height: 100%; overflow: hidden; }` and `.panel { overflow: hidden; }` are never relaxed at `<=860px` or `max-height: 680px`. On 375×667 phones, each stacked panel gets only ~333 px while holding ~382 px of content, clipping/colliding with fixed `.top-bar` (`WINDSIM` colliding into `MODULE A`).
  **Fix:** Switch to `height: auto; min-height: 100svh; overflow-y: auto;` below 860px / short viewports and move `.top-bar`/`.bottom-bar` out of overlapping fixed positioning.

- **#017 `[P1]` Broken tablet/mobile alignment schizophrenia & unreadable dark `GITHUB` link on coral** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L183-L185), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L546-L556), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L611-L614).
  Confirmed visually in Playwright (`768px` & `390px`): (1) `.panel-content` is `display: block`, so `align-items: center` is a no-op leaving `MODULE A` left-aligned above centered text; (2) `.panel-right .panel-content` (`0,2,0`) overrides `@media .panel-content` (`0,1,0`), making the top panel centered and bottom panel left-aligned; (3) stacking puts dark `.top-link` (`#3d3330` @ 0.6 opacity) straight onto the coral top panel (~1.7:1 contrast!).
  **Fix:** Use a clean flex column with uniform alignment across both panels and surface-aware contrast tokens for `.top-bar` links.

- **#018 `[P1]` Anti-Slop 25-Second Kill List violations (Signs #1, #3, #4, #10, #11, #15, #16, #19)** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L21), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L255-L275), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L398-L416), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L629-L638), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L677-L735).
  Cream ground (`#f5eee7`), `→` arrows on every button, double-stacked eyebrows (`MODULE A` + `LIVE SANDBOX` pill above H1), pulsing status dots, blurry hover glows (`.panel-glow`), `filter: blur(8px)` entry fade (`@keyframes contentIn`), and `"Real-time"` filler copy.
  **Fix:** Strip every single AI-slop tell: remove cream ground, remove `→` arrows, delete pills/pulsing dots above headings, delete `.panel-glow` and blur fades, and lead with crisp domain typography.

- **#019 `[P1]` Click hijacking breaks Ctrl/Cmd+Click multi-tab UX & keyboard portal coordinates** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L1054-L1075).
  `panel.addEventListener('click', (e) => { e.preventDefault(); ... })` ignores modifier keys (`ctrlKey`, `metaKey`, `shiftKey`, `altKey`, `button !== 0`) and passes `clientX: 0, clientY: 0` on keyboard `Enter`, anchoring the portal at the top-left corner.
  **Fix:** Return early for modifier/middle clicks; for keyboard triggers (`e.detail === 0`), compute the panel's bounding-box center.

- **#020 `[P1]` Two sibling `<h1>` elements with missing inter-line space (`AerodynamicSandbox.`) & missing `<main>`** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L646-L750).
  Both panels use `<h1>` inside `<a>` tags, `<br>` without whitespace concatenates screen-reader text to `"AerodynamicSandbox."`, and there is no `<main>` or `<footer>` landmark.
  **Fix:** Wrap content in `<main>`, use one page `<h1>` (visually integrated header or sr-only title) and `<h2>` inside each launcher option, and include a space before `<br>`.

- **#021 `[P2]` Four competing decorative background gimmicks create visual noise** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L419-L478), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L662-L829).
  Simultaneously renders faint fake code snippets (`opacity: 0.08`, looks like rendering glitches), connecting-dots particle canvas (`#particles-left`), 3 breathing circles (`.circle-deco`), and generic quadratic SVG waves (`.flow-svg`) behind a simple 2-card choice.
  **Fix:** Strip all 4 gimmick layers; use at most one subtle, purpose-built static aerodynamic visual or clean hairline grid.

- **#022 `[P2]` Layout-thrashing `transition: flex` & `transition: left` on hover** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L60), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L93), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L131).
  Animating `flex` on `.panel:hover` triggers continuous full-page layout recalculation across all child elements.
  **Fix:** Remove `flex` hover resizing; use GPU-composited border/surface/transform micro-feedback (`<=160ms ease-out`).

- **#023 `[P2]` Dead CSS rules & literal back-to-back duplicate `.divider` rule** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L83-L94), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L480-L513), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L603-L609).
  `.divider` and `.center-logo` / `@keyframes logoFloat` do not exist in the DOM, and `.divider { display: none; }` is literally copy-pasted back-to-back on lines 603–605 and 607–609.
  **Fix:** Delete all unused CSS rules and duplicate media-query blocks.

- **#024 `[P2]` Unnecessary 500 KB Three.js r128 & GSAP loaded on static launcher + missing `noreferrer`** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L649), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L943-L945).
  Loads full Three.js r128 + GSAP + unpinned `lucide@latest` solely for a click-transition shader and two icons (`wind`, `microscope`), and the external GitHub link (`50×15px` tiny hit target) omits `noreferrer`.
  **Fix:** Inline the 2 SVG icons directly, replace the WebGL click transition with CSS View Transitions API (`@view-transition`), drop Three.js/GSAP/Lucide from `index.html`, enlarge the GitHub link target to `>=44×44px`, and add `rel="noopener noreferrer"`.

---

## 3. Sandbox Entry Overlay (`windsim-entry.js` & `windsim-entry.css`) (`#025`–`#038`)

> [!TIP]
> **Architectural Recommendation:** If we eliminate the redundant second landing overlay inside `sandbox.html` (#002), items **#025–#038** are resolved in one decisive stroke (saving ~3,750 lines of code and 180+ network requests!). If you decide to keep an onboarding modal/entry flow, every single bug below must be fixed.

- **#025 `[P0]` 222+ unbundled CDN waterfall requests (`esm.sh`) just to render a splash screen** — [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1-L7), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L10-L19).
  Confirmed live in Playwright: `windsim-entry.js` pulls React 18, ReactDOM, HTM, Framer Motion 11 (**180+ individual `.mjs` waterfall files**), a **second copy of GSAP**, ScrollTrigger, and Lenis over `esm.sh` without SRI or bundling — turning a local static app into a massive external dependency tree.
  **Fix:** Remove React/Motion/Lenis/duplicate-GSAP completely from the vanilla JS sandbox (or bundle locally if a modern Vite/React rewrite is chosen).

- **#026 `[P1]` Five GSAP `ScrollTrigger` console warnings on every single load** — [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L5-L6), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L879-L888).
  Confirmed live in Playwright: `[WARNING] Invalid property scrollTrigger set to ... Missing plugin? gsap.registerPlugin()` fires 5× at boot because the ESM `gsap` instance and `ScrollTrigger` plugin fail registration/plugin alignment while UMD GSAP is also loaded in `<head>`.
  **Fix:** Remove duplicate GSAP load and register `ScrollTrigger` properly (or replace with native CSS/IntersectionObserver).

- **#027 `[P1]` Launch transition unpauses physics 1.4 s before overlay closes + double-click timer leak** — [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L15), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1501-L1568), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1614).
  `launchSelection` unpauses the simulator immediately, then holds the blurred veil for `980ms + 420ms exit = 1.4s` — users miss the actual launch and first bounce! Double-clicking has no `isTransitioning` guard and leaks uncancelled `setTimeout` handles.
  **Fix:** Unpause only inside `handleLaunchComplete` after overlay dismissal, guard against double-triggers, clear timers on unmount, and cut transition time to `<=200ms` (`0ms` for reduced motion).

- **#028 `[P1]` Boot race condition injects a phantom soccer-ball `comparisonTrail` on first run** — [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L641-L656), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1855-L1865).
  `windsim-app.js` starts running `baseline` synchronously while `windsim-entry.js` takes 300–1500 ms to download 180+ `esm.sh` modules; mounting `EntryRoot` calls `resetObject()`, copying that boot-time soccer trajectory into `comparisonTrail`, polluting whichever preset the user selects first.
  **Fix:** Boot paused when entry is active, and clear `comparisonTrail` on object/preset changes.

- **#029 `[P1]` Full `EntryApp` React re-render + `JSON.parse(JSON.stringify)` clone on every scroll pixel** — [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L879-L888), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1427-L1429).
  `ScrollTrigger.onUpdate` calls top-level `setStoryProgress()` on every scroll tick, re-rendering the entire tree at 60 FPS while `liveSavedScenarios` deep-clones `app.savedScenarios` via `JSON.parse(JSON.stringify)` every single frame.
  **Fix:** Drive scroll progress via CSS variable / ref outside React state and memoize `liveSavedScenarios`.

- **#030 `[P1]` Multi-WebGL context churn + 72 infinite SVG animations + offscreen `Waves` RAF** — [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L504-L784), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L952-L1079), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1634).
  Spawns and kills a throwaway WebGL context inside `LoadingShell` (120 ms) before spawning another in `PreviewStage`; mounts `BackgroundPaths` **twice** (`72` concurrent infinite Motion SVG animations); runs `Waves` rebuilding 18 SVG `<path d>` strings at 60 FPS even 3,000 px offscreen (calling `getBoundingClientRect` on every `pointermove` and looping forever even under `reducedMotion` when 0×0).
  **Fix:** Remove throwaway WebGL contexts, deduplicate decorative SVGs, gate animations on `IntersectionObserver` + `document.hidden`, and honor `reducedMotion`.

- **#031 `[P1]` `Waves` pointer dot CSS transform math bug pins it to top-left corner** — [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L707-L717), [windsim-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/windsim-entry.css#L1538-L1548).
  Writes `%` values into `--entry-wave-x/y` inside `translate3d(...)`, where CSS `%` resolves against the dot's own `0.46rem` (~7 px) box rather than the parent container.
  **Fix:** Position with `left: var(--entry-wave-x); top: var(--entry-wave-y); transform: translate(-50%, -50%);` or pixel coordinates.

- **#032 `[P1]` `autoSkipRef` race cancels Skip-Intro & `waitForSimulator` lacks unmount cancellation** — [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L206-L222), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1431-L1445), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1838-L1853).
  Setting `autoSkipRef.current = true` before the `180ms` timeout with `drawerView` in deps cancels auto-skip if anything re-renders within 180 ms; `waitForSimulator` cannot cancel on unmount.
  **Fix:** Set the ref inside the timer callback, prune spurious deps, and return a cancel handle from `waitForSimulator`.

- **#033 `[P1]` History Forward (`#sim`) ignored & page refresh on `#sim` forces entry overlay back open** — [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1447-L1457), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1847).
  Unconditionally overwrites `#sim` with `#entry` on reload; `hashchange`/`popstate` ignores `#sim`, and there is no button inside the simulator to reopen mode selection.
  **Fix:** Respect initial `#sim` hash, handle `#sim` in `popstate`/`hashchange`, and add an in-app preset/mode launcher button.

- **#034 `[P1]` High-friction entry UX: forced boot delay, hover-hijacking carousel, clipped fake chips & dishonest `"Live chamber"` preview** — [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1012-L1113), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1471-L1474), [windsim-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/windsim-entry.css#L623-L631).
  Forces a 120–420 ms splash even when `WindSimApp` is ready; `ModeTheater` switches modes and closes drawers on `onMouseEnter`; 5 preview chips look clickable but are static `<div>`s clipped offscreen; badge claims `"Live chamber"` over a hardcoded static SVG; `QuickStart` missing space; 4 jargon micro-cards (`FOCUS: momentum`, `MOTION: layered`).
  **Fix:** Remove hover-switching, artificial delays, fake chips, and decorative micro-cards; show the real 3D chamber directly.

- **#035 `[P2]` Mobile entry-stage vertical clipping (`<=820px`)** — [windsim-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/windsim-entry.css#L386-L395), [windsim-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/windsim-entry.css#L1697-L1752).
  `.entry-preview` locks `min-height: 420px; overflow: hidden;` while `.entry-stage` stays `position: absolute; inset: 78px 16px 16px;` (`326px` tall), brutally clipping static-flow children (`margin-top: 190px` + callout).
  **Fix:** Switch `.entry-stage` to `position: relative; inset: auto;` and allow `.entry-preview` to expand naturally on `<=820px`.

- **#036 `[P2]` `backdrop-filter` traps `position: fixed` pseudo-elements + 8-layer stacked glassmorphism blur** — [windsim-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/windsim-entry.css#L25), [windsim-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/windsim-entry.css#L61-L88), [windsim-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/windsim-entry.css#L118-L1523).
  `backdrop-filter: blur(8px)` on `.entry-scroll` becomes the containing block for its `position: fixed` `::before`/`::after` layers, while 8 nested `backdrop-filter` elements stack on top of an already CSS-blurred WebGL canvas.
  **Fix:** Move fixed backdrop layers outside blurred elements and replace stacked glassmorphism with opaque crisp surfaces.

- **#037 `[P2]` Self-referential internal spec copy, missing pluralization & unguarded `WebGLRenderer`** — [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L24-L58), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L197-L204), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L573), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1647).
  Copy talks about itself (*"Background motion stays slow; interface motion stays medium"*, *"Selections apply real preset or scenario data through the existing simulator APIs"*), `formatTimeAgo` prints `"5 day ago"`, and `new THREE.WebGLRenderer` lacks `try/catch` or a React `ErrorBoundary` (leaving `body.entry-active` stuck blurred on WebGL failure).
  **Fix:** Rewrite copy around aerodynamic workflows, fix pluralization, wrap WebGL init in `try/catch`, and add an `ErrorBoundary`.

- **#038 `[P2]` Dead `ModeCard` component + 85L dead CSS + missing `ScrollTrigger.refresh()` & Lenis conflict** — [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1184-L1217), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1627), [windsim-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/windsim-entry.css#L1237-L1323).
  `ModeCard` and `.entry-mode-grid`/`.entry-mode-card` are completely unused; `"View Full Intro"` calls `wrapperRef.current.scrollTo` bypassing Lenis; `ShaderAnimation` divides by `min(0,0)` if mounted at 0×0 without a `ResizeObserver`.
  **Fix:** Delete dead components/CSS, route scroll through Lenis (or remove Lenis), call `ScrollTrigger.refresh()`, and observe resize via `ResizeObserver`.

---

## 4. Sandbox Physics, Aerodynamics & Solvers (`#039`–`#067`)

- **#039 `[P0]` Scratch-vector `tempA` aliasing destroys Magnus force** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L273-L277), [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L689-L723).
  `relWind` aliases `tempA`, then `bodyAxisWorld()` immediately overwrites `tempA` with the unit body axis before `spinWorld.cross(relWind)` executes! Magnus magnitude becomes airspeed-independent (`1.0`), direction ignores wind/flight velocity, and pure sidespin (`omy`) produces literally zero curve (`axisY × axisY = 0`).
  **Fix:** Allocate dedicated module scratch vectors (`tmpRelWind`, `tmpAxis`) so `bodyAxisWorld` never clobbers `relWind`.

- **#040 `[P0]` Inverted Magnus cross-product sign + unbounded formula contradicting UI** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L689), [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L720-L723), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L662).
  `relWind = wind - vel = -v_ball/air`, so `spinWorld × relWind` has the **opposite sign** of physical Magnus $\boldsymbol{\omega} \times \mathbf{v}_{\text{ball/air}}$ (backspin dives down, topspin climbs!). Also lacks spin-ratio ($S = r|\boldsymbol{\omega}|/v$) lift saturation and contradicts the UI formula `rho * pi * r^3 * (w x vrel)`.
  **Fix:** Reverse cross product (`relWind.cross(spinWorld)`) and implement saturated spin-ratio lift $C_{L,M}(S) = C_{L,\max} S / (S + S_0)$ matching documented equations.

- **#041 `[P0]` Broken Angle-of-Attack (`alpha`): level Frisbee gets 90° AoA & flipped plates invert lift** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L384-L413), [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L691-L718).
  `alpha = asin(|axis × flowDir|)` with `refAxis: 'y'` gives a level flying Frisbee `alpha = 90°`, pinning `Cd = 1.75` (22× too high!) and `Cl = 1.65`; unsigned `asin` gives nose-down discs positive upward lift; a 180° backwards shuttlecock gets `alpha = 0°` (zero restoring torque); flipping a flat plate 180° reverses lift direction.
  **Fix:** Compute signed AoA relative to the disc/plate plane ($\alpha = \text{atan2}(-\mathbf{n}\cdot\mathbf{v}_{\text{rel}}, |\mathbf{v}_\parallel|)$) and axial angle $\in [0,\pi]$ via `atan2` for shuttlecock/umbrella/ellipsoid, with orientation-invariant lift direction for symmetric plates.

- **#042 `[P0]` Dimensionally invalid aero damping causes Explicit Euler `NaN` explosion on Feather & Ping Pong** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L500-L507), [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L728-L729).
  Applies `-0.03 * qdyn * chord^2 * omega` (units $\text{N/s}$, missing $c^2 / v_{\text{rel}}$). Stability ratio $(k/I)\Delta t$ hits **148.6** on Feather and **6.6** on Ping Pong (`highalt` preset) vs Explicit Euler limit `2.0`, diverging to `NaN` in 1–2 frames!
  **Fix:** Correct dimensional scaling to $-C_\omega \rho \max(v_{\text{rel}}, 0.5) c^4 \boldsymbol{\omega}$ and integrate angular damping implicitly via exact exponential decay $\boldsymbol{\omega} \leftarrow \boldsymbol{\omega} e^{-(k/I)\Delta t}$.

- **#043 `[P0]` Quaternion post-multiplication with world-frame angular velocity** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L509-L514).
  Constructs delta quaternion `tempQuat2` from `body.omegaWorld` (world frame) then applies `body.q.multiply(tempQuat2)` (body-frame post-multiply!), twisting spin axes nonlinearly by $q^2 \boldsymbol{\omega}_{\text{body}} q^{-2}$ once rotated.
  **Fix:** Use `body.q.premultiply(tempQuat2).normalize()` for world-frame `omegaWorld` (or construct `tempQuat2` from `body.omegaBody`).

- **#044 `[P0]` Ground friction torque is 100% dead code (wiped before integration)** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L583), [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L709-L762).
  `torques.ground` is zeroed at line 709, summed into `torques.net` at line 733, integrated at line 756, and only populated *afterward* by `applyGroundContact()` at line 762 — then wiped on line 709 of the next substep! Rolling balls never acquire floor-friction spin.
  **Fix:** Apply tangential friction impulse directly to `body.omegaBody` inside `applyGroundContact()`.

- **#045 `[P0]` `windsim-cfd.js` crashes uncaught on page load & never registers `grid_2d`** — [windsim-cfd.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-cfd.js#L147-L235), [windsim-solvers.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-solvers.js#L30-L50).
  Confirmed live in Playwright console: `Error: WindSimSolvers: solver "grid_2d" missing required: supportExtentAlong()` throws on boot before `grid_2d` can register.
  **Fix:** Implement `supportExtentAlong` on `createGridSolver()` (or remove incomplete experimental solver from auto-load until fixed).

- **#046 `[P0]` `grid_2d` calls nonexistent `WindSimPhysics` methods & breaks contract signatures** — [windsim-cfd.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-cfd.js#L151-L227).
  Calls nonexistent `P.initBodyState()` and `P.substepIntegrate()`, breaks `resetSimulationState(app)` (`if (hard)` fails on 1-arg calls), omits `app` in `defaultScenarioSnapshot()`, and drops `cfg` in `resolveObjectDef()`.
  **Fix:** Align every method strictly to `WindSimSolvers` contract and inject `sampleWindFn` into `WindSimPhysics` for real coupling.

- **#047 `[P0]` `kinematic` solver crashes immediately on selection + `setSolver()` throws `ReferenceError`** — [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L270-L276), [windsim-solvers.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-solvers.js#L83-L128).
  `setSolver()` calls nonexistent `resetSimulationState()` (`ReferenceError`) and undefined `app.ui.refreshSolverUi`. Meanwhile `createKinematicSolver()` reads deleted legacy paths (`app.render.body`, `r.v`, `r.w`, `cfg.launch.ox`, `app.sim.t`, `app.telemetry`), ignores `paused`/`simRate`/`grav`/`bounce`/`supportExtentAlong`/walls/trails, and writes `s.solverKey` instead of `s.solver`.
  **Fix:** Call `resetObject()` in `setSolver()`, define `UI.refreshSolverUi`, and rewrite `createKinematicSolver` against the current `app.state.body` API.
  **Follow-up:** Fixed. `setSolver()` now resets using the app's existing reset path; the Kinematic solver now resets and steps `app.state` instead of removed legacy fields.

- **#048 `[P0]` `grid_2d` mixes raw degrees into `Math.cos`/`Math.sin` with swapped axes + `basketball_tunnel_endurance` clamped 6.25× too large** — [windsim-cfd.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-cfd.js#L164-L213), [windsim-data.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-data.js#L474-L495), [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L116-L117).
  Feeds `azim` degrees directly into `cos/sin` (swapped X/Z vs `vectorFromDeg`), sending wind in wrong directions. Separately, `basketball_tunnel_endurance` specifies `halfWidth: 4, halfDepth: 4`, which `normalizeScenario()` silently clamps to `10` (`20×20 m` instead of `8×8 m`), invalidating the validation benchmark.
  **Fix:** Convert `azim * π / 180` with `sin(rad)` for X and `cos(rad)` for Z; lower `normalizeScenario` minimum chamber half-extent to `4 m`.

- **#049 `[P1]` Discontinuous bang-bang `Cm` floor + double-counted `cpOffset` torque** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L384-L413), [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L717-L726).
  Every aero model clamps `Cm` to a strictly positive floor (`0.02–0.56`) at `alpha = 0` and multiplies by unit `alignAxis`, creating perpetual bang-bang angular chatter; line 726 then *also* adds `cpOffset × F_aero`, double-counting pitching moment.
  **Fix:** Make `Cm(alpha) → 0` smoothly as `alpha → 0` (proportional to `sin(alpha)`/`sin(2*alpha)`) and use either `cpOffset × F_aero` or `Cm`, not both.

- **#050 `[P1]` `sphereCd()` supercritical clamp is inverted (`Cd → ∞`) + 2× jump at `Re = 1000` + ignores `def.Cd0`** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L360-L383).
  Line 371 uses `Math.max(0.10, ...)` instead of `Math.min(0.22, ...)`, so `Cd` grows linearly without bound above `Re = 4e5`; `Re = 1000` has a 2× discontinuity (`0.824 → 0.44`); golf curve omits Stokes viscous drag; all spheres (`soccer 0.25`, `tennis 0.47`, `baseball 0.38`) ignore `def.Cd0` and use the same smooth-sphere curve.
  **Fix:** Fix clamp to `Math.min(0.22, ...)`, adopt a $C^0$-continuous Morrison/Clift-Gauvin correlation with roughness/object-specific critical `Re` and subcritical `def.Cd0`.

- **#051 `[P1]` "Reynolds Cd" (`tReCd` / `cfg.env.reCd`) UI toggle is 100% placebo dead code** — [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L671), [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L433), [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L378-L383).
  Toggled in UI and persisted in config, yet **never read anywhere in `windsim-physics.js`**.
  **Fix:** Pass `app.cfg.env.reCd` into `aerodynamicCoefficients()` and fall back to constant `def.Cd0` when `false`.

- **#052 `[P1]` No fixed-timestep accumulator; frame-rate-dependent physics & pre-step `time` increment** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L958-L971).
  `subDt = dt * simRate / 10` varies by 10× between 30 Hz and 240 Hz displays and `simRate`, altering trajectories and stability. Line 961 adds `simDt` to `state.time` *before* substeps so all 10 substeps sample gusts/impacts at the end-of-frame timestamp.
  **Fix:** Implement a fixed-timestep accumulator (`FIXED_DT = 1/480` s, capped steps/frame), advance `time` per substep, and upgrade integration to Symplectic Euler or RK4.

- **#053 `[P1]` Ground contact bugs: hardcoded `m*g` normal force, helmet rolls, yaw erased via `slerp`, uncoupled rolling spin** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L531-L604).
  Ignores `env.grav === false` and lift/updraft when computing friction normal force; `helmet`'s `ground.mode: 'slide'` falls into the rolling sphere branch; `slerp(getRestQuaternion)` forces resting bodies back to yaw = 0° North; damps local Y instead of world Y; rolling drag decelerates `vel` while leaving `omegaBody` spinning forever; `contactLoss` drops rotational KE.
  **Fix:** Use `max(0, -forces.net.y)` for normal force, include `'slide'` in sliding branch, settle pitch/roll while preserving yaw, couple rolling drag to spin, and account for rotational KE loss.

- **#054 `[P1]` `resolveObjectDef()` corrupts `crate`/`brick` base geometry at 1× scale & returns unchecked `null`** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L104-L135).
  Overwrites `crate.area` (`0.13 → 0.1806`, +39%) and `brick.r` (`0.145 → 0.1125`) even at `scale = {1,1,1}`; returns `null` for unknown `objKey`, crashing callers; `source.x || 1` breaks on `0`.
  **Fix:** Scale base `area`/`r` proportionally, fall back to `OBJ_DEFS.soccer` on unknown key, and guard with `Number.isFinite`.

- **#055 `[P1]` `projectedArea()` overstates leaf/feather area 2–4.5× & `supportExtentAlong()` overstates disc clearance +41%** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L287-L358).
  Computes rectangular `width * height` (`0.0135 m²` vs leaf `0.0030 m²`), blends linearly instead of exact $\sqrt{1 - f_y^2}$ cylindrical projection, and uses box support extent for `disc` (+41.4% error at 45° tilt).
  **Fix:** Use `def.area` for face area, exact orthogonal projection, and exact cylinder support extent $h_y|n_y| + R\sqrt{n_x^2 + n_z^2}$ for `disc`.

- **#056 `[P1]` Heavy per-frame `Vector3` GC churn (150k–300k allocations/sec) in `sampleWindAt()` & `aerodynamicStep()`** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L56-L64), [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L419-L441), [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L691-L698).
  `sampleWindAt()` allocates 2–4 `new THREE.Vector3()` per call across 1,200 particles + 49 flow probes + 10 physics substeps every frame.
  **Fix:** Accept a caller-provided `out` target vector in `sampleWindAt()` and `vectorFromDeg()`, eliminating all hot-loop allocations.

- **#057 `[P1]` 2D CFD grid spacing/CFL scaling wrong by ~240× + closed walls & zero obstacle coupling** — [windsim-cfd.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-cfd.js#L12-L183).
  Advects using `dt * N` (assuming a 1 m box instead of the 240 m chamber, 240× too fast); enforces closed reflecting walls on all 4 sides while injecting `envX * 10` on the left edge; never rasterizes the rigid body into the grid; feeds constant uniform wind back to the body (fake `'pressure_field'`/`'wake_shedding'` capabilities); allocates unused `dens`/`dens_prev`.
  **Fix:** Scale by actual physical `dx = 2*halfWidth/N`, add directional inflow + Neumann outflow BCs, rasterize an immersed solid obstacle mask, and sample solved `(u,v)` for body coupling.

- **#058 `[P1]` Significant physical inaccuracies in `OBJ_DEFS` & `sandbox.html` formula card** — [windsim-data.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-data.js#L21-L24), [windsim-data.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-data.js#L119-L401), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L673).
  Hollow balls (`soccer`, `tennis`, `basketball`, `pingpong`, `volleyball`) use solid-sphere $\frac{2}{5}mr^2$ instead of hollow $\frac{2}{3}mr^2$ (40% inertia error); fuzzy `tennis` ball suffers smooth-sphere drag crisis to `0.10`; UI `Cd0` contradicts active physics (`soccer 0.25 vs 0.44`, `rugby 0.50 vs 0.18`, `frisbee 0.18 vs 0.093`); `pingpong` bounce `1.1 > 1.0`; `crate` density `36.5 kg/m³`; `water` modeled as a solid bouncy floor; Physics Params card falsely claims `Euler x8` (actually `10`), `rho pi r^3`, and fixed `mu = 1.81e-5`.
  **Fix:** Add `hollowSphereInertia()`, disable smooth-sphere drag crisis on fuzzy tennis ball, reconcile `Cd0`/`area`/`dims`/densities, clarify water boundary, and render Physics Params dynamically from actual constants.

- **#059 `[P2]` Wall contact records up to 600 spurious micro-impacts/sec** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L607-L671).
  Wind pressing a body continuously against a wall triggers `recordImpact()` 10×/frame (inflating `impactCount` to 1,200–2,200 in 4 s) and clones vectors every substep.
  **Fix:** Require a minimum normal impact speed (`|v_n| > 0.25 m/s`) before logging an impact and stop cloning static unit normals.

- **#060 `[P2]` Wind mode defects: `vortex` origin singularity, one-shot `gustfront`, offsets at `modeStrength = 0`, `wake` reversal** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L416-L489).
  `vortex` is 0 at `(0,y,0)` and jumps discontinuously at `r = 1e-9`; `gustfront` passes once and vanishes after ~1.5 s; `shear`/`tunnel`/`vortex`/`gustfront` alter wind by `-35%` to `+45%` even at `modeStrength = 0`; `wake` reverses wind for `modeIntensity > 1.38`; positive-only `sin^4` gust biases mean speed upward.
  **Fix:** Blend smoothly from identity at `modeStrength = 0`, use a Rankine vortex core, repeat `gustfront` periodically, clamp `wake` deficit `< 0.85`, and use zero-mean gusts along wind direction.

- **#061 `[P2]` Constant sea-level viscosity $\mu$ (27% Re error at 11 km) & missing Mach/compressibility check** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L74-L85), [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L503-L505), [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L700).
  Uses fixed `MU_AIR = 1.81e-5 Pa·s` at all altitudes (Sutherland's law gives `1.42e-5` at 11 km), ignores Mach compressibility above `M > 0.3` during storm gusts, and clamps inertia at `1e-6` (inflating feather $I_y$ 8.2×).
  **Fix:** Compute $\mu(T)$ via Sutherland's law, surface Mach warnings/Prandtl-Glauert correction for `M > 0.3`, and lower inertia floor to `1e-9` once damping is implicit.

- **#062 `[P2]` `createBody()` initializes `omegaBody` in wrong frame & leaves `omegaWorld` zero at $t = 0$** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L155-L156).
  Assigns launch spin straight to `omegaBody` (wrong for `leaf`/`feather` rotated `-90°` around X) and leaves `omegaWorld = (0,0,0)` so spin vectors don't appear when paused at $t = 0$.
  **Fix:** Initialize `omegaWorld` from launch spin and transform to `omegaBody` via `q.invert()`.

- **#063 `[P2]` `sampleMountedLoads()` evaluates only $t = 0$, omits torques & hides Stokes `Re <= 1` coefficients** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L973-L1005).
  Misrepresents unsteady wind modes, omits aerodynamic moments, and hides `Cd/Cl/Cm` whenever `Re <= 1`.
  **Fix:** Support steady-window averaging, return `torque_Nm`, and guard on `relSpeed > 1e-4`.

- **#064 `[P2]` Telemetry CSV exports `undefined,undefined,undefined` solver columns, ignores `env.grav` in `pe_J`, & uses O(N) `.shift()`** — [windsim-physics.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-physics.js#L806-L864), [windsim-data.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-data.js#L85-L101).
  `SOLVER_PROFILES` omits `fieldModel`/`couplingModel`/`integrator` read by `recordTelemetry()`; `pe_J` is non-zero with gravity off; `.shift()` on 25,000-row telemetry and 2,200-point trails causes O(N) memory moves.
  **Fix:** Populate missing `SOLVER_PROFILES` fields, zero `pe_J` when `!env.grav`, and use fixed-capacity ring buffers.

- **#065 `[P2]` `grid_2d.sampleWindAt()` cell-center offset bug** — [windsim-cfd.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-cfd.js#L188-L215).
  Missing `+ 0.5` interior-cell offset drops `-X`/`-Z` edge samples to analytical fallback while reading ghost cell `N+1` on the opposite edge.
  **Fix:** Map `gridX = ((pos.x + hw) / (2 * hw)) * N + 0.5` and clamp to `[1, N]`.

- **#066 `[P2]` Silent fallback in `getSolver()` masks unregistered/broken solvers** — [windsim-solvers.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-solvers.js#L145-L147).
  Silently returns `SOLVERS.sandbox` without warning or UI notification whenever a requested solver fails registration.
  **Fix:** Log `console.warn` and display a UI banner when falling back.

- **#067 `[P3]` `grid_2d.startValidation()` stub falsely advertises validation support** — [windsim-cfd.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-cfd.js#L229-L231).
  Ignores `caseDef` and simply pauses the sim, yet registers `capabilities.startValidation = true`.
  **Fix:** Omit `startValidation` until implemented so capability checks accurately disable validation for `grid_2d`.

---

## 5. Sandbox 3D Rendering, Models & Textures (`#068`–`#083`)

- **#068 `[P0]` GLTF async callback mutates shared `OBJ_DEFS.helmet` in-place, causing hitbox mismatch & double-scaling/squaring on reset** — [windsim-models.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-models.js#L117-L155), [windsim-data.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-data.js#L104-L118).
  `root.scale.set(...def.dims)` runs synchronously before `GLTFLoader` finishes; the callback then overwrites `D.OBJ_DEFS.helmet.dims/area/chord/r` (~`1.98 m`!) without updating `inertia`/`supportY` or UI panels. On load #1, a 1 m visual floats inside a 2 m hitbox; on Reset (`R`), `root` doubles in size and squares non-cubic aspect ratios.
  **Fix:** Define immutable physical `dims` (`~[0.30, 0.32, 0.34]`) on `OBJ_DEFS.helmet` (with `useCurve: false, ground.mode: 'skid'`), fit the loaded mesh inside unit bounds without mutating `D.OBJ_DEFS`, and trigger UI/support refresh on load.

- **#069 `[P0]` Severe GPU VRAM leak in `disposeObjectVisual()`: GLTF PBR textures never disposed + multi-material array crash** — [windsim-models.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-models.js#L165-L170).
  `material.dispose()` does **not** free Three.js textures (`map`, `normalMap`, `roughnessMap`, `metalnessMap`, `aoMap`, `emissiveMap`). Every switch/reset of `DamagedHelmet.glb` permanently leaks ~60–100 MB of uncompressed GPU textures, and `Array.isArray(child.material)` throws `TypeError`.
  **Fix:** Cache parsed GLTF templates (share GPU resources across clones), support material arrays, and explicitly dispose all texture slots when tearing down uncached assets.

- **#070 `[P0]` Async GLTF race condition leaks orphaned models + zero caching, progress, or error fallback** — [windsim-models.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-models.js#L106-L148).
  Re-downloads and re-parses the 3.77 MB GLB on every switch/reset with no cancellation flag (`userData.disposed`), leaking orphaned geometry/textures if switched mid-load, and silently leaves a grey wireframe placeholder cube forever on 404/offline errors.
  **Fix:** Add a promise-backed GLTF cache, abort/dispose late callbacks on disposed roots, and implement `onProgress`/`onError` UI states.

- **#071 `[P1]` Shuttlecock skirt `CylinderGeometry` is built upside-down** — [windsim-models.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-models.js#L94-L103).
  Uses `CylinderGeometry(0.16, 0.5, 0.94, ...)` (`radiusTop=0.16, radiusBottom=0.50`), placing the wide flare around the cork and pinching the tail closed!
  **Fix:** Swap radii to `CylinderGeometry(0.5, 0.16, 0.94, 18, 1, true)`.

- **#072 `[P1]` Wrong sign on ground texture `offset.x` causes jarring 120 m floor jumps** — [windsim-scene.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-scene.js#L79-L87).
  Lines 85–86 negate `gx` (`-gx / TILE`) instead of `+gx / TILE`, shifting UVs opposite to the `groundGroup` snap every 60 m along X.
  **Fix:** Use `offset.set(gx / TILE, -gz / TILE)` for both `groundMat.map` and `overlayMat.map`.

- **#073 `[P1]` Continuous `BoxGeometry` GPU memory leak in `updateChamber()`** — [windsim-scene.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-scene.js#L89-L101).
  Passes an undisposed `new THREE.BoxGeometry(...)` into `EdgesGeometry` on every ceiling/chamber slider drag.
  **Fix:** Reuse a single unit `EdgesGeometry` and update `chamberLines.scale.set(2*halfWidth, ceiling, 2*halfDepth)` with zero allocations.

- **#074 `[P1]` `syncImpactMarkers()` destroys and allocates up to 80 separate meshes/160 GPU objects EVERY FRAME** — [windsim-scene.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-scene.js#L608-L634).
  Rebuilds up to 40 `OctahedronGeometry` + 40 `MeshStandardMaterial` + 40 `BufferGeometry` + 40 `LineBasicMaterial` (80 unbatched draw calls) whenever impacts update.
  **Fix:** Replace with 1 preallocated `THREE.InstancedMesh` (capacity 40) + 1 preallocated `THREE.LineSegments` buffer (2 draw calls, 0 allocations).

- **#075 `[P1]` 5× per-frame forced synchronous reflows in `refreshForceLabels()`** — [windsim-scene.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-scene.js#L542-L546), [windsim-scene.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-scene.js#L720-L745).
  Interleaves DOM style writes (`color`/`borderColor`), DOM layout reads (`mainEl.clientWidth`/`clientHeight` inside `projectPoint`), and position writes 5× per frame (~300 forced reflows/sec).
  **Fix:** Cache viewport dimensions in `resizeRenderer()`, set static label colors once at init, and reuse one scratch projection object.

- **#076 `[P1]` Unhandled WebGL context loss, unprefiltered HDR IBL in r128 & background/fog horizon seam** — [windsim-scene.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-scene.js#L115-L147).
  No `webglcontextlost`/`webglcontextrestored` handlers; loads `./assets/studio_small_09_1k.hdr` directly to `scene.environment` without `PMREMGenerator.fromEquirectangular()` (required in r128 for roughness-filtered PBR reflections), leaks the raw equirectangular texture, lacks `onError`, and mismatches `scene.background` (`0x0C1117`) against `scene.fog` (`0x091019`).
  **Fix:** Handle WebGL context loss/restore, filter HDR through `PMREMGenerator` and dispose intermediates, add `onError`, and match background and fog colors.

- **#077 `[P1]` Fixed ±40 m directional shadow frustum abandons moving objects + zero shadow bias causes acne** — [windsim-scene.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-scene.js#L129-L138), [windsim-scene.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-scene.js#L681-L693).
  Shadows vanish completely once objects fly >40 m inside the 240 m chamber (visible on the default 20 m/s soccer ball within ~4 s!), and zero `shadow.bias`/`normalBias` causes self-shadowing artifacts on complex meshes.
  **Fix:** Follow `body.pos` with `dir.target` + `dir.position` (texel-snapped to prevent shimmer) and set `shadow.bias = -0.0004`, `shadow.normalBias = 0.02`.

- **#078 `[P1]` `updateParticles()` & `syncTrails()` burn full CPU/GPU work when hidden or paused + blocky untextured points** — [windsim-scene.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-scene.js#L526-L582).
  Integrates 1,200 particles and re-uploads GPU buffers even when `env.part === false` or `dt === 0`; `syncTrails()` allocates `new THREE.Color()` and `playback.frames.slice().map()` every frame; untextured `AdditiveBlending` particles render as harsh white squares.
  **Fix:** Early-return when hidden or `dt === 0`, cache `THREE.Color`, iterate playback ring buffer directly without `.slice().map()`, dirty-flag trail uploads, and add a radial soft-particle sprite texture.

- **#079 `[P1]` Synchronous 512×512 trig loops + 786k `mixRgb` allocations stall main thread at startup** — [windsim-textures.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-textures.js#L36-L42), [windsim-textures.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-textures.js#L85-L167).
  Runs ~2.6M trig ops and up to 786,432 `{r,g,b}` allocations synchronously on the UI thread on boot and every surface switch (80–250 ms freeze).
  **Fix:** Inline scalar RGB interpolation directly into `Uint8ClampedArray` with zero object allocations, precompute LUTs or offload via Web Worker/`OffscreenCanvas`.

- **#080 `[P2]` Hard visible tiling seams on all 6 ground surfaces + cross-grain hardwood bug** — [windsim-textures.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-textures.js#L85-L92), [windsim-textures.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-textures.js#L121-L249).
  Non-integer `v * 0.35` frequency in `layeredNoise()` introduces a 126° phase tear across tile edges; `u = x / (size - 1)` duplicates border pixels; stroke loops step by `10/12/14/18` (none divide 512); `hardwood` draws wood grain perpendicular across vertical planks.
  **Fix:** Use `x / size`, strictly integer periodic frequencies, divisor step sizes that wrap seamlessly, and align hardwood grain parallel to planks.

- **#081 `[P2]` Umbrella sinks 35 cm underground, 10 cm thick leaves, dead roughness profile table & broken ball/brick textures** — [windsim-models.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-models.js#L8-L90), [windsim-models.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-models.js#L154), [windsim-textures.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-textures.js#L56-L73), [windsim-textures.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-textures.js#L353-L557).
  Umbrella pivot is off-center (`y ∈ [-1.04, 0.53]`), sinking the handle 35 cm below floor; `leaf`/`feather` leave `root.scale.z = 1` making 10 cm deep curves; inline `roughness` overrides kill the `objectMaterial()` profile table; golf dimples misalign due to `(gy/24)%2 = 0.75/1.75`; rugby laces overflow patch; `96px` brick courses don't divide 512; `'40'` bakes fallback font before `Barlow` loads; texture caches never expose `dispose()` or context-restore.
  **Fix:** Center umbrella in `[-0.5, 0.5]`, scale leaf bend proportionally, honor the PBR roughness table, fix dimple/lace/brick math, draw vector numerals for pingpong `'40'`, and add texture cache disposal/restore hooks.

- **#082 `[P2]` `GridHelper` Z-fighting, `T.init()` ordering bug, missing Lift arrow, 4.2× arrow distortion & underground camera clip** — [windsim-scene.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-scene.js#L105), [windsim-scene.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-scene.js#L156-L171), [windsim-scene.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-scene.js#L662-L715).
  `GridHelper` Z-fights with `ground` at `y = 0` while `overlay` at `y = 0.02` clips thin objects; `T.init(renderer)` runs *after* ground textures are cached (stuck at anisotropy 4); `resizeRenderer` doesn't clamp `width >= 1`; camera can pan underground; **no Lift vector arrow** is rendered; gravity arrow scales at `0.3×` vs drag `1.25×` (4.2× distortion!) and drag points along `relWind` instead of `forces.drag`; no `Number.isFinite` guard before writing transforms; `FLOW_PROBE_GRID = 7` is decoupled from hardcoded `49` in `windsim-app.js`.
  **Fix:** Call `T.init()` first, use `polygonOffset` / remove duplicate `GridHelper`, lower overlay to `0.002`, clamp `width >= 1` and `camera.y >= 0.25`, add Lift arrow with unified force scale, guard finite transforms, and share one `FLOW_PROBE_SAMPLES` constant.

- **#083 `[P3]` Procedural textures lack `bumpMap`/`normalMap` and `roughnessMap` channels** — [windsim-textures.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-textures.js#L110-L575), [windsim-models.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-models.js#L20-L28).
  All surfaces and objects render with flat scalar roughness and zero normal/bump relief despite having HDR environment lighting.
  **Fix:** Generate lightweight paired bump/roughness maps from existing noise buffers and bind them in `objectMaterial()` and `groundMat`.

---

## 6. Sandbox UI, Workflows, HUD & Responsive (`#084`–`#107`)

- **#084 `[P0]` CRITICAL HTML5 PARSE ERROR: `<canvas>` & transition `<script>` illegally inside `<head>`** — [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L502-L643).
  Placing `<canvas id="page-transition-canvas">` inside `<head>` forces HTML5 parsers to close `<head>` and open `<body>` early, turning `</head><body>` into parse errors. Its shader also divides by raw `d_star`/`abs(star_uv.x)` without epsilon, spawns an unclamped-DPR WebGL context, and never calls `forceContextLoss()` or disposes its geometry/material.
  **Fix:** Move transition canvas/script inside `<body>` (or drop it for CSS View Transitions), clamp GLSL denominators, and dispose GPU objects cleanly.

- **#085 `[P0]` Main `loop()` burns 60 FPS WebGL, 40+ DOM writes & forced reflow EVEN when paused or hidden** — [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L569-L597), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L594-L974).
  Every RAF tick while paused or obscured behind the entry overlay, `loop()` runs `updateParticles(0)`, 25 HUD `.textContent` writes, `canvas.getBoundingClientRect()` inside `drawGraph()` (forcing synchronous layout reflow every frame!), overwrites `#sFlowSliceH` slider `.value`/`.max` at 60 Hz, and renders the full 2048×2048 shadow-mapped 3D scene.
  **Fix:** Suspend/throttle `loop()` on `document.hidden` and while overlay is active, use dirty flags to skip rendering when paused & static, move graph sizing to `ResizeObserver`, and throttle telemetry/graph updates to 15–20 Hz.

- **#086 `[P0]` Total Tablet (`768px`) & Mobile (`390px`) viewport collapse + floating label bleed** — [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L340-L500), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L162-L177).
  Confirmed visually in Playwright: at `<=980px`, `#sidebar` takes `48vh` and `#main` gets `52vh`, where full-width `#graphPanel` **smashes straight over** `#legend-panel` (slicing off its header) and covers almost the entire 3D viewport; 3D `Velocity` label bleeds onto the `SPEED` HUD card; desktop inline `width` on `#energy-panel`/`#legend-panel` overflows 390px phones; and even on desktop, `Drag`/`Gravity` 3D labels collide directly on top of each other.
  **Fix:** Turn `#sidebar` into a slide-over drawer at `<=980px` so the 3D canvas keeps 100% height; collapse `#energy-panel`/`#legend-panel`/`#graphPanel` into toggleable compact drawers/tabs; clear inline desktop sizes in compact mode; clip 3D labels strictly inside `#main` bounds with basic label-repulsion spacing.

- **#087 `[P0]` `normalizeScenario()` lacks allow-list validation — corrupt JSON/storage crashes the render loop** — [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L67-L130), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L1084-L1098).
  Accepts unverified `obj`/`surf`/`wind.mode` keys (causing `currentDef() === null` -> frame-loop crash) and merges untrusted sub-objects via `Object.assign` without validating `Number.isFinite` or bounds (crashing `.toFixed(2)` on non-numeric values); importing `"123"` silently resets with no error and `FileReader` lacks `onerror`.
  **Fix:** Whitelist membership in `D.OBJ_DEFS`/`D.SURFACES`/`D.WIND_MODES`, validate and clamp every numeric field explicitly, reject invalid JSON shapes, and handle `reader.onerror`.

- **#088 `[P1]` Reloading page resets `nextSweepOrdinal = 1` -> duplicate sweep IDs & multi-delete data loss** — [windsim-workflows.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-workflows.js#L44), [windsim-workflows.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-workflows.js#L252-L256), [windsim-workflows.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-workflows.js#L432-L442).
  Saving a sweep after reload generates duplicate `'sweep-0001'`, breaking selection/comparison and causing `deleteSavedSweep()` to wipe **all** runs sharing the collided ID.
  **Fix:** Generate IDs via `crypto.randomUUID()` (with timestamp+random fallback).

- **#089 `[P1]` Global keyboard shortcuts hijack buttons, run behind entry overlay, intercept `Ctrl+R`, & stick WASD on blur** — [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L532-L565).
  `Space` hijacks `<button>`/`<summary>` activation and unpauses the hidden sim during entry; `KeyR` intercepts `Ctrl+R`/`Cmd+R`; missing `window.blur` leaves `keysDown` stuck forever.
  **Fix:** Ignore shortcuts when `entry-active`, when modifier keys are held, or when focused on interactive elements; clear `keysDown` on `window.blur`.

- **#090 `[P1]` Missing capability guards crash `runMountedSweep()` & `startValidation()` on non-sandbox solvers** — [windsim-workflows.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-workflows.js#L382), [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L401-L402).
  Unconditionally calls optional solver methods (`sampleMountedLoads`, `startValidation`), throwing `TypeError` when a solver doesn't implement them.
  **Fix:** Guard `typeof app.solver.<method> === 'function'` and disable unsupported buttons in `refreshSolverUi`.

- **#091 `[P1]` `buildSweepComparison()` JS `null` coercion fabricates fake numerical deltas** — [windsim-workflows.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-workflows.js#L326-L329).
  Computes `null - 0.44 === -0.44` and `null - null === 0`, displaying fake deltas (`-0.440` / `+0.000`) instead of `'n/a'`.
  **Fix:** Use `diffFinite(a, b)` requiring `Number.isFinite(a) && Number.isFinite(b)`.

- **#092 `[P1]` `currentSweepRecord()` reads wrong scenario keys (`solverKey`/`objKey`/`surfKey`)** — [windsim-workflows.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-workflows.js#L207-L222).
  `defaultScenarioSnapshot()` writes `solver`/`obj`/`surf`, so `currentSweepRecord()` always gets `undefined` and silently stamps live app settings onto historical sweeps.
  **Fix:** Standardize schema keys (`solver`/`obj`/`surf`) across all snapshot producers and readers.

- **#093 `[P1]` `toRad()` heuristic corrupts camera angles in `[-6.44°, +6.44°]` + unwrapped orbit yaw desyncs slider** — [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L28-L31), [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L497-L522).
  Treats `yaw: 5` (5°) as `5 rad` (`286°`) while `yaw: 7` becomes `7°`; dragging orbit >180° desyncs `#sCamYaw` (`-180..180`) from `#vCamYaw` (`-312 deg`).
  **Fix:** Remove heuristic guessing (use explicit degrees vs radians fields) and wrap `camera.yaw` into `[-π, π]` after orbiting.

- **#094 `[P1]` Touch orbit never clears `dragMode` on `touchend`/`touchcancel` & misses edge drag capture** — [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L490-L526).
  Lifting a finger leaves `dragMode = 'orbit'` permanently armed on hybrid devices; lacks `touches.length` guard and snaps off drags at canvas edges.
  **Fix:** Migrate orbit/pan/pinch-zoom to Pointer Events with `setPointerCapture`.

- **#095 `[P1]` 12 slider `min`/`max` bounds contradict presets, validation cases & `normalizeScenario()` clamps** — [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L657-L675), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L293-L608), [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L113-L126).
  Examples: `sVX` caps at `±30` while `golf_drag_crisis` uses `52`; `sCeil` starts at `40` while `brick_settle` uses `20` and `basketball_tunnel_endurance` uses `7`; `sFlowSliceH` fights the user's thumb when `ceiling < 20`.
  **Fix:** Drive both slider attributes and clamps from one shared `CONTROL_LIMITS` table in `windsim-data.js`.

- **#096 `[P1]` Missing null guards in `windsim-ui.js` panel updaters & 60 DOM bindings** — [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L705-L824), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L976-L1218).
  Dereferences `body.vel`, `def.mass`, `surface.mu_s`, and ~60 `$(id)` handles without null checks.
  **Fix:** Guard `if (!body || !def) return;` and check element existence before attaching listeners.

- **#097 `[P2]` Adjacent 2-column buttons have mismatched heights (`36px` vs `42px`) + injected coral/charcoal CSS clashes with navy/cyan theme** — [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L252-L279), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L165-L185).
  Confirmed live in Playwright: `.btn + .btn { margin-top: 6px }` inside 2-column `.btn-row` grids stretches the second button to `42px` beside a `36px` sibling (`playbackEnterBtn/ExitBtn`, `runSweepBtn/exportSweepBtn`, `saveScenarioBtn/loadScenarioBtn`), while `injectUiStyles()` hardcodes `#262D33` + coral `rgba(236,114,90,...)` onto `.graph-panel`, `.num-input`, and bright red/orange `//` resize handles over a cyan/navy UI.
  **Fix:** Reset `margin-top: 0` inside grid/flex button rows (`gap: 6px`), and replace all hardcoded coral/charcoal styles with shared design tokens.

- **#098 `[P2]` 14 cramped HUD cards duplicate sidebar metrics, report `ACCEL: 9.97 m/s²` at rest & mix CoM vs clearance datums** — [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L679), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L780-L810).
  Confirmed live in Playwright: 14 bordered cards with glowing cyan top bars duplicate `HEIGHT Y`, `HEADING`, and `AIR RHO`; resting soccer ball (`Y = 0.11 m`) displays `ACCEL: 9.97 m/s²` (pre-contact gravity acceleration rather than true net acceleration!) while `#hH` shows CoM `0.11 m` and `#ePe` uses floor clearance `0.000 J`.
  **Fix:** Consolidate HUD into a clean hairline-divided tabular telemetry strip (no card-everything clutter), display true post-contact net acceleration, remove duplicated readouts, and unify clearance vs CoM labeling.

- **#099 `[P2]` `applyScenario()` ignores 2nd arg, leaves camera pan stale, mislabels `#presetSelect` as `"Baseline"` & mangles preset names (`Highalt`, `Spinlab`)** — [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L343-L362), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L429-L453), [windsim-data.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-data.js#L404-L413).
  `D.PRESETS` omits `.label`, so `titleizeKey()` overwrites readable names with `Highalt`, `Spinlab`, `Vortexlab`, `Waketest`; loading a saved/custom scenario leaves `#presetSelect` displaying `"Baseline"`; changing dropdown mutates `currentPresetName` before clicking Apply.
  **Fix:** Add explicit `.label` strings to all `D.PRESETS`, add a `"Custom"` option to `#presetSelect`, reset `app.render.pan` on scenario switch, and only commit `currentPresetName` on Apply.

- **#100 `[P2]` `useSavedSweep()` unpauses live sim, crashes on missing `run.sweep`, & mis-pairs missing `baseScenario`** — [windsim-workflows.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-workflows.js#L444-L463), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L239-L250).
  **Fix:** Validate `entry.sweep` & `entry.baseScenario` in `loadExperimentList()`, preserve paused state when loading a sweep, and warn if `baseScenario` is missing.

- **#101 `[P2]` `runMountedSweep()` permits physically invalid negative/huge sweep bounds & lacks unit suffixes** — [windsim-workflows.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-workflows.js#L366-L406), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L327), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L1149-L1166).
  Allows sweeping `wind_speed` from `-50` to `5000` or `altitude` to `-10000`; `#sweepStartInput`/`#sweepEndInput` display no unit labels.
  **Fix:** Define `{ min, max, defaultStart, defaultEnd, unit }` per sweep variable, clamp inputs, write clamped values back, and show active units.

- **#102 `[P2]` `updateObjectScale()` clamps inside walls when collisions are OFF & desyncs active playback** — [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L382-L399).
  **Fix:** Guard wall clamping with `if (app.cfg.world.collision)` and exit/block geometry scaling while viewing historical playback.

- **#103 `[P2]` `drawGraph()` propagates `NaN` across entire chart, overlaps `0` label with resize handle & hardcodes `"Live 10s"`** — [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L367), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L886-L912).
  Confirmed visually in Playwright: the bottom-left diagonal resize handle `//` sits directly over the `0` Y-axis label, there is no Y-axis unit (`N`), any `NaN` sample breaks all 3 traces, and `.graph-meta` says `"Live 10s"` even while paused or scrubbing playback.
  **Fix:** Filter finite values, add Y-axis units (`N`) + intermediate ticks, keep resize handle clear of axis text, and update `.graph-meta` dynamically (`Live 10s` / `Paused` / `Playback`).

- **#104 `[P2]` `updatePlayback()` ignores `simRate` & slow-motion drops recording rate** — [windsim-workflows.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-workflows.js#L71), [windsim-workflows.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-workflows.js#L185-L197).
  **Fix:** Multiply `cursorTime += dt * app.cfg.simRate` and add a dedicated playback speed selector.

- **#105 `[P2]` Playback mode allocates up to 24,000 objects/frame via `.slice().map()` + O(N) `.shift()`** — [windsim-workflows.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-workflows.js#L67-L120).
  Every RAF tick slices and maps up to 6,000 frames for both graph and trail, and `.shift()` moves 6,000 entries every 50 ms once capped.
  **Fix:** Switch `playback.frames` to a ring buffer and iterate backward over only the visible time/trail window directly.

- **#106 `[P2]` `startDrag()` lacks pointer capture/blur cleanup + `window`/`document` listeners never disposed** — [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L184-L206), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L758-L761), [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L504-L564).
  Dragging off-window can stick `body.layout-dragging` (`user-select: none`); neither module exposes a `dispose()` teardown.
  **Fix:** Use `setPointerCapture` + `window.blur` cleanup in `startDrag()` and add a clean `dispose()` lifecycle.

- **#107 `[P3]` Blocking `window.alert`/`window.prompt`, one-click destructive deletes, sentinel `"__none__"` collision, 1-frame validation flicker & missing unit/undo/share UX** — [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L451), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L393-L399), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L1046-L1194), [windsim-workflows.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-workflows.js#L408-L483).
  9 flows freeze WebGL with `alert()`/`prompt()`; Delete erases experiments with zero confirm/undo; saving `"__none__"` collides with empty-list sentinel; `windsim-ui.js:1104` overwrites live validation header with `'Validation running...'`; no SI/km·h⁻¹/Imperial unit toggle or URL-shareable scenarios.
  **Fix:** Replace `alert`/`prompt` with inline inputs & toast notifications with Undo, disable Load/Delete when empty, use `<option value="" disabled>` instead of `'__none__'`, remove redundant line 1104, and add unit switcher + URL-hash scenario sharing.

---

## 7. CFD Lab Physics & D3Q19 LBM Solver (`#108`–`#124`)

- **#108 `[P0]` No outlet or tunnel-wall BCs — all 3 axes wrap periodically** — [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L272-L598).
  Every unrolled direction 1–18 wraps `x`, `y`, and `z` periodically. Exiting wake vortices re-enter the inlet plane, backward inlet populations wrap into the outlet, and periodic Y/Z model an infinite array of mirror bodies rather than a wind tunnel (explaining the 12% `+X` vs `-X` asymmetry in `VALIDATION_REPORT.md`!).
  **Fix:** Break periodic wrapping on the flow axis and tunnel walls; implement convective/zero-gradient pressure outlet (`rho = 1`) and selectable free-slip/no-slip lateral walls.

- **#109 `[P0]` Broken inlet BC: partial BGK overwrite leaks wrapped wake & `setBoundaryConditions()` is dead code** — [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L129-L131), [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L209-L220), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L397-L399).
  Overwrites macroscopic `u, rho` *before* BGK collision, leaking `(1 - omega) * f_q` (`-0.667 * f_q` at `tau = 0.6`) from the wrapped outlet into the inlet; `this.bc` stored by `setBoundaryConditions()` is never read anywhere.
  **Fix:** Implement proper Zou-He velocity (or regularized non-equilibrium extrapolation) inlet BC driven directly by `this.bc`.

- **#110 `[P0]` Ping-pong solid-cell corruption + global `normalizeMass()` cause violent pressure oscillation & mask divergence** — [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L108-L120), [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L160-L189), [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L618-L620), [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L712-L759).
  `init()` sets `f[solid] = eq(1.0)` while `f_tmp[solid] = 0`; streaming skips solids, so odd iterations lose all solid mass and `normalizeMass()` rescales **every fluid population** up by `N_total / N_fluid`, then compresses them back on even steps! `updateTelemetry()` includes solid cells (injecting `~1.0` MADD spikes), and running `normalizeMass()` right before `updateTelemetry()` forces `massDrift` to `0.0000%` (confirmed live in Playwright!), permanently disabling divergence detection!
  **Fix:** Exclude solid voxels (`mask[i] > 0`) from `init()`, `calculateTotalMass()`, and `updateTelemetry()`, and remove artificial global `normalizeMass()` rescaling.

- **#111 `[P0]` Silent `rho` & `speed` clamping inside collision breaks conservation & hides blow-up** — [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L205-L228), [cfd-regime.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-regime.js#L89).
  Clamps `rho ∈ [0.7, 1.3]` and `speed <= 0.2` (Mach `0.346`) before computing `feq`, violating local mass/momentum conservation and making `maxVelocity > 0.25` instability checks unreachable. When `rho <= 0`, skips normalizing momentum by `rho` then clamps `rho` to `0.7`.
  **Fix:** Remove silent collision clamps; detect `rho <= 0`, non-finite values, or `speed > 0.25` and halt cleanly with a divergence diagnostic.

- **#112 `[P0]` Flawed Smagorinsky LES: 7× redundant sums, periodic-wrap eddy-viscosity spikes & `tauMin = 0.500001`** — [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L28), [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L234-L251), [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L650-L707).
  Calls `sampleVelocityInto()` 6× per fluid cell (re-summing 19 populations 7×/cell), wraps across the inlet/outlet discontinuity creating huge fake viscosity spikes, treats half-way bounce-back walls at `delta = 1.0`, and permits unstable `tauMin = 0.500001`.
  **Fix:** Compute local strain rate $|S|$ in $O(1)$ from the non-equilibrium stress tensor $\Pi_{\alpha\beta}^{(1)} = \sum_q e_{q\alpha} e_{q\beta}(f_q - f_q^{eq})$ with zero neighbor reads and raise `tauMin >= 0.51`.

- **#113 `[P0]` NACA 0012 airfoil rotated 90° into a vertical rudder — lift acts on Side Force `Fz`** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L726-L744), [audit_validation.js](file:///C:/Users/Admin/Desktop/Windsim/scratch/audit_validation.js#L18-L38), [cfd-coefficients.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-coefficients.js#L214).
  `geo.rotateX(Math.PI / 2)` flips span onto vertical Y and thickness onto horizontal Z, turning the wing into a vertical fin so aerodynamic lift pushes along `Fz` (Side) while `mapForces()` reads vertical `Fy` (`Cl ≈ 0` at 10° AoA!). Also duplicates the leading-edge vertex before `closePath()`.
  **Fix:** Remove `rotateX(Math.PI/2)` (chord=X, lift/thickness=Y, span=Z), apply AoA via `rotateZ(-aoaRad)`, and use the closed-TE NACA coefficient `-0.1036` without duplicate vertices.

- **#114 `[P0]` Anisotropic grids (`dx ≠ dy ≠ dz`) allowed without guard — breaks D3Q19 isotropy & corrupts `cf`** — [cfd-coefficients.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-coefficients.js#L55-L68), [cfd-coefficients.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-coefficients.js#L149-L169), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L271-L338).
  Allowing independent `Span X/Y/Z` (`3..18 m`) with `128x64x64` produces non-cubic voxels (invalid for standard D3Q19), lets `charLengthPhys` and `charLengthLat` pick *different* axes when computing `dx`, and scales `cf` by `dx^2` even when projected area uses `dy * dz`.
  **Fix:** Enforce isotropic cubic voxels (`dx = dy = dz`) by deriving grid counts from domain aspect ratio + cell size `dx`, and compute `dx` directly from domain/resolution.

- **#115 `[P0]` Hardcoded physical anchors (`u=10, nu=1.5e-5`) permanently lock `Cd/Cl/Cs` to `UNAVAILABLE` while showing bogus `376 N` drag** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L380-L383), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L1260-L1262), [cfd-coefficients.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-coefficients.js#L28-L51), [cfd-coefficients.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-coefficients.js#L256-L286).
  Confirmed live in Playwright: default sphere demands `Re_target = 800,000–1,000,000` while UI max achievable `Re_actual ≈ 3,000` (`19.2` at 32³), making `cal.status === 'MATCH'` (within 5%) **mathematically unreachable**! Every default run shows `CD/CL/CS: UNAVAILABLE` while still printing an invalid **376 N** (11.5× higher than real 32.6 N air drag!).
  **Fix:** Always display dimensionless lattice $C_d(Re_{\text{actual}}) = 2 F_{\text{lat}} / (\rho_{\text{lat}} u_{\text{lat}}^2 A_{\text{lat}})$ clearly tagged with `Re_actual`; expose physical velocity/fluid viscosity inputs for true Re matching; suppress or warn on physical Newtons when `status !== 'MATCH'`.

- **#116 `[P1]` Wrong reference areas: sphere `1.8281 m²` (+61.6% error) & airfoil frontal instead of planform (+8.3× error)** — [cfd-coefficients.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-coefficients.js#L155-L204).
  Confirmed live in Playwright: default `r = 0.6 m` sphere reports `Ref Area: 1.8281 m²` instead of $\pi r^2 = 1.1310\text{ m}^2$ (inflated by coarse voxelization + surface-shell inflation), and NACA 0012 uses frontal thickness area instead of planform area ($c \times b$) while mislabeling span as chord on `±z` flow.
  **Fix:** Distinguish `planform` (airfoils/wings) vs `frontal` (bluff bodies) reference areas, verify voxelized projection against analytical/mesh projected area, and measure chord along the mesh's true chord axis.

- **#117 `[P1]` Missing input validation & stale `stats.rho_prev` on `LBMSolver.init()` / `deriveScales()`** — [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L99-L126), [cfd-coefficients.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-coefficients.js#L28-L68).
  Accepts `tau <= 0.5` or `NaN`, ignores `voxelMask.length !== nx*ny*nz`, leaves stale `rho_prev` from prior grid sizes (producing `NaN` residuals!), and divides by zero in `deriveScales()`.
  **Fix:** Validate `tau > 0.501`, `uLattice > 0`, `nuPhysical > 0`, and mask length; reset all `this.stats` fields and `rho_prev = null` in `init()` and `reset()`.

- **#118 `[P1]` Premature `iter >= 100` settling gate, unaveraged MEM forces & `stepsPerFrame`-dependent residual** — [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L154-L161), [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L602-L758), [cfd-regime.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-regime.js#L103-L105).
  At iteration 100, the flow front has only moved ~4 voxels (hasn't even reached the obstacle!), yet settling completes; `step(n)` discards all but the last substep's MEM force; MADD residual scales arbitrarily with `stepsPerFrame`.
  **Fix:** Gate convergence on convective flow-through time ($t \ge 2 N_{\text{flow}}/u_{\text{inlet}}$) + rolling drag tolerance, time-average MEM forces, and normalize MADD per single step.

- **#119 `[P1]` Permanent `totalTauClampCount` coefficient lockout & mismatched divergence predicates** — [cfd-regime.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-regime.js#L85-L107), [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L797).
  A single transient startup clamp permanently bans coefficients even after `stable === true`, while `LBMSolver.getDiagnostics().isDiverged` fails to check `maxVelocity > 0.25` or `NaN` forces.
  **Fix:** Use a sliding recent-clamp window and unify divergence predicates across `LBMSolver` and `RegimeManager`.

- **#120 `[P1]` Broken WebGPU detection, contradictory tier caps (`64³` vs `32³` lockouts) & 2× understated RAM estimates** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L181-L195), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L1312-L1378), [cfd-regime.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-regime.js#L153-L199), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L336-L339).
  Never calls `navigator.gpu.requestAdapter()`; demotes Firefox/Safari users to `demo` tier for a CPU solver; `enforceTierLimits()` caps `demo` at `64³` while `CapabilityAdvisor` caps `demo` at `32³` (silently locking out `Run` on default `64³`!); `128³` claims `159 MB` when actual footprint (`f` + `f_tmp` + fields + `Array.from`) exceeds `380–640+ MB`.
  **Fix:** Decouple CPU tier from `navigator.gpu`, unify tier caps in one place, auto-select a valid grid on cap enforcement, and compute exact RAM `(2*19 + 6) * N * 4`.

- **#121 `[P1]` Cache-hostile `x → y → z` loop nesting causes 100% cache misses across all 4 hot 3D loops** — [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L183-L186), [cfd-geometry.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-geometry.js#L306-L341), [cfd-coefficients.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-coefficients.js#L118-L121), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L1208).
  Index is `x + nx*(y + ny*z)` (contiguous along `x`), yet loops iterate `z` innermost, jumping `311 KB–1.25 MB` per inner step!
  **Fix:** Invert loop order to `for (z) for (y) for (x)` across all 3D grid traversals (immediate 2–4× speedup!).

- **#122 `[P2]` Incomplete multi-axis boundary validation & hardcoded `+X` inlet plane visual** — [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L212-L220), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L843-L853).
  Unknown `inletDir` silently yields `area = 0, drag = 0`, and the translucent inlet plane visual stays pinned at `x = -sx/2` even when flow is `-x`, `+z`, or `-z`.
  **Fix:** Validate `inletDir` explicitly and reposition/orient the inlet indicator dynamically.

- **#123 `[P2]` Float32 cancellation in full `f_q` storage + dead `OPP` table & 340 lines of copy-pasted directions** — [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L17), [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L108-L109), [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L272-L598).
  Full `f_q` in `Float32Array` loses ~3–4 digits of precision on small pressure perturbations `(rho - 1)/3 ~ 1e-5`; `OPP` is dead while 18 hand-unrolled branches repeat unreachable bounds checks.
  **Fix:** Store shifted $\delta f_q = f_q - w_q$ in Structure-of-Arrays layout (`f[q * count + idx]`) and clean up redundant bounds checks.

- **#124 `[P3]` `computeCapability()` `'detecting'` fallback recommends `128³` & dead `getCapabilityFor()`** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L186-L243).
  **Fix:** Map `'detecting'` conservatively to `32³` and wire `getCapabilityFor()` into live grid/mode change handlers.

---

## 8. CFD Lab Geometry, Post-Processing, Persistence & Workbench UI (`#125`–`#153`)

- **#125 `[P0]` Synchronous main-thread CPU LBM solver inside `requestAnimationFrame` freezes the browser** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L1415-L1420), [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L142-L168).
  Runs up to 159M cell updates/frame synchronously on the UI thread (7× worse in LES), blocking Pause/Reset clicks and triggering browser "Page Unresponsive" kills.
  **Fix:** Move `LBMSolver` and `Voxelizer` into a Web Worker using transferable `ArrayBuffer` snapshots (with roadmap to WASM SIMD / WebGPU compute shaders).

- **#126 `[P0]` O(N × T) unculled brute-force winding number + broken `idx % 10000` modulo causes 28-second browser freeze** — [cfd-geometry.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-geometry.js#L301-L360), [cfd-geometry.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-geometry.js#L425-L446).
  Confirmed live in Playwright (31 s execution for a simple 32³ sphere!): Pass 2 runs full triangle-mesh winding number over **every empty exterior voxel** without AABB culling or BVH, and because `gcd(64*64, 10000) = 16`, `idx % 10000 === 0` is **never true** for 15 of 16 `i`-slices—never yielding!
  **Fix:** Replace Pass 2 with $O(N)$ exterior BFS flood-fill (or AABB-culled BVH winding number), run in a Web Worker, and yield on a monotonic counter (`++processed % 4096 === 0`).

- **#127 `[P0]` `getStateSnapshot()` drops `this.mask` (solid vanishes on restore!) & serializes 39.8M floats via `Array.from(f)` crashing IDB** — [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L844-L871), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L604-L624).
  Allocates ~320–640 MB plain JS array at `128³` crashing IndexedDB; omits `this.mask`, so restored simulations have **zero solid obstacle** and `stats.mass = 0` (triggering immediate false divergence!); custom STL meshes vanish on restore.
  **Fix:** Store native `Float32Array` (or macroscopic `rho/u`) + `Uint8Array` mask directly in IDB without `Array.from()`, persist custom mesh buffers, and run `updateTelemetry()` inside `loadStateSnapshot()`.

- **#128 `[P0]` Guaranteed `TypeError` crash on EVERY session restore** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L126-L168), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L635-L640).
  Saved `state.capability` omits `.recommendedModes`, so `applyPendingSession()` calls `updateRegimeUI()` -> `oldCap.recommendedModes.join(', ')` -> guaranteed `TypeError`, aborting restore before `syncCFDUI()` or `applyVizMode()` run!
  **Fix:** Recompute fresh regime/capability assessment on restore and guard `Array.isArray(...)` in `updateRegimeUI()`.

- **#129 `[P0]` Workflow invalidation feeds mismatched `voxelMask` out-of-bounds & traps unstoppable running solver** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L342-L393), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L978-L1012).
  Changing Domain, Inlet Direction, or Grid Resolution leaves `workflow.geometry = true`, passing a `64³` mask into a `128³` solver (out-of-bounds garbage stripes + stale `refArea`). Worse, `invalidateWorkflowFrom()` disables Run/Pause while leaving `state.solver.running = true`, trapping the solver running forever!
  **Fix:** Stop `state.solver.running = false` inside `invalidateWorkflowFrom()`, auto-revoxelize on domain/grid changes, and recompute geometry metadata on `inletDir` changes.

- **#130 `[P0]` IndexedDB transaction races, unhandled rejections, missing auto-save & reset debounce re-save bug** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L444-L545), [cfd-observability.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-observability.js#L15-L110).
  Debounced `saveSimulationState()` has no `try/catch` (unhandled rejections in Private Mode / quota full); `saveSession()` resolves before `transaction.oncomplete`; `resetSimulation()` never calls `clearTimeout(saveTimer)` — re-saving the deleted session 1 s later! No periodic checkpoint saves exist despite UI claims.
  **Fix:** Clear `saveTimer` in `resetSimulation()`, resolve IDB writes/deletes on `transaction.oncomplete` with `onerror`/`onabort`/`onblocked`, wrap saves in `try/catch`, and add periodic checkpoints.

- **#131 `[P0]` Total Mobile & Tablet annihilation in CFD Lab + `<canvas>` illegally inside `<head>`** — [cfd-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/cfd-entry.css#L56-L65), [cfd-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/cfd-entry.css#L665-L675), [cfd-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/cfd-entry.css#L756-L764), [cfd-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/cfd-entry.css#L874-L881), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L14).
  Confirmed visually in Playwright: `display: none` permanently hides `.cfd-results` (`<=1024px`) and `.cfd-sidebar` (`<=768px`) with **zero drawer toggle**, making the gated workflow 100% unusable on tablets and phones! Top toolbar and bottom statusbar clip off the right edge; viz pill bar smashes over the viewport info box; 3D sphere squishes horizontally off-screen; `.cfd-modal` (`min-width: 380px`) overflows 375px phones; and `<canvas id="page-transition-canvas">` is illegally placed inside `<head>`.
  **Fix:** Build responsive slide-over drawers / bottom tabs (`Setup | Viewport | Results`) at `<=1024px`/`<=768px`, make toolbar/statusbar responsive/scrollable, fix modal width to `min(440px, calc(100vw - 32px))`, fix ResizeObserver aspect ratio sync, and move `#page-transition-canvas` inside `<body>`.

- **#132 `[P1]` Built-in "Ahmed Body" (`data-mesh="car"`) missing from `MESHES` — clicking it blanks the viewport** — [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L234-L240), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L721-L766).
  `setMesh('car')` removes the active 3D mesh, sets `active = 'car'`, then returns early on `if (!def) return;`, leaving an empty scene!
  **Fix:** Check `if (!MESHES[key]) return;` *before* mutating state/scene, and implement the Ahmed Body procedural mesh in `MESHES.car`.

- **#133 `[P1]` Custom upload lies about GLB, lacks size/triangle caps & auto-centering, rejects minor CAD degeneracies, & hard-logs `Open edges: 0`** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L768-L837), [cfd-geometry.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-geometry.js#L113-L177), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L244-L247).
  Advertises `STL, GLB` (`accept=".glb,.gltf,.stl"`), yet `GLTFLoader` is never loaded and `.glb` files are silently dropped; no file-size or triangle limits; no centering/scaling into domain; `file-upload.value` never cleared (can't re-upload same file); hard-aborts on 1 degenerate triangle while unconditionally logging `Open edges: 0` even when warnings found open edges; allows confirming empty (`refArea === 0`) meshes.
  **Fix:** Load `GLTFLoader` (or restrict strictly to `.stl`), enforce size/triangle limits, auto-center & bounds-check meshes, filter degenerate triangles, log actual report edge counts, reset input `.value`, and block empty-voxel confirmation.

- **#134 `[P1]` `TriMesh` welding (`toFixed(5)`) splits `-0` seams & inside-out meshes voxelize completely hollow** — [cfd-geometry.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-geometry.js#L38-L159), [cfd-geometry.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-geometry.js#L352-L446).
  `(-1e-9).toFixed(5)` gives `"-0.00000" !== "0.00000"`; fixed `1e-5` fails across mm/m scales; negative-volume meshes pass validation but yield `wn = -1.0`, failing `wn > 0.5` and turning the interior into fluid!
  **Fix:** Normalize `-0` to `0`, scale weld epsilon to bounding-box diagonal, and auto-flip or accept `Math.abs(wn) > 0.5` with a warning on inverted normals.

- **#135 `[P1]` Massive per-frame & per-sample GC thrashing (up to 42 MB/viz-tick & 15M objects/streamline rebuild)** — [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L734), [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L801-L806), [cfd-post.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-post.js#L88-L167), [cfd-geometry.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-geometry.js#L367-L446).
  `updateTelemetry()` allocates an 8.4 MB `Float32Array` every frame; `getFieldBuffers()` allocates 3 new Float32Arrays (42 MB) per viz update; `sampleField()` allocates 13 `Vector3`s + 10 arrays per sample!
  **Fix:** Reuse preallocated typed arrays and scratch vectors everywhere.

- **#136 `[P1]` Broken colormaps in `cfd-post.js` directly contradict the UI legend** — [cfd-post.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-post.js#L6-L25), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L1185-L1197).
  `viridis` actually renders a violet-to-red HSL rainbow (legend shows true Viridis); `coolwarm` overflows RGB `> 1.0` at `t=0.5` with a jump and ends pale pink; `jet` produces a white band at `t=0.6–0.7`.
  **Fix:** Use accurate perceptual LUT stop tables shared identically by both `cfd-post.js` and the CSS legend bar.

- **#137 `[P1]` Div-by-zero `NaN` colors, broken `0` max input, saturated streamlines & fake `"Auto"` range** — [cfd-post.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-post.js#L227-L448), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L970-L1197), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L448).
  `min === max` yields `NaN` black pixels; `|| 0.1` makes `max = 0` impossible; streamlines override field to `velocity_mag` while keeping pressure range `[-0.005, 0.005]` (100% saturated solid color!) and legend still says `'Pressure'`; `"Auto"` range doesn't exist.
  **Fix:** Guard `span >= 1e-12`, parse via `Number.isFinite`, share one `{ activeField, activeRange }` between renderer and legend, and compute real auto min/max.

- **#138 `[P1]` Streamline RK4 mixes raw lattice velocity with world meters via hardcoded `stepSize = 1.0`** — [cfd-post.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-post.js#L276-L360).
  Unused `h = Math.min(...vSize)`; raw `u_lu` jumps 3.2 voxels/step on small domains (tunneling straight through airfoils!) and crawls 11% across large domains; flat-colors both ends of each segment identically.
  **Fix:** Integrate with voxel-scaled arc-length steps (`ds = 0.5 * h`) along normalized velocity and color start/end vertices independently.

- **#139 `[P1]` Idle mesh auto-rotation misaligns visible 3D mesh from voxels, slices, streamlines & `mapSurface()`** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L801-L817), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L1486-L1489), [cfd-post.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-post.js#L439-L445).
  Voxelizer reads unrotated raw vertex positions while idle `loop()` spins `mesh.object.rotation.y`, leaving the rendered mesh rotated differently from the voxel obstacle and distorting `mapSurface()`.
  **Fix:** Never rotate the physical obstacle mesh during idle preview (orbit camera instead) and bake/apply `matrixWorld` consistently.

- **#140 `[P1]` Three.js GPU memory leaks across mesh switch, domain resize, voxel rebuild & reset + no context-loss handler** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L444-L500), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L701-L1202).
  Removes meshes/wireframes/domain boxes/voxel points without ever calling `.dispose()`; `resetSimulation()` leaves `voxelPoints` orphaned.
  **Fix:** Add a recursive `disposeObject3D()` helper invoked on every scene removal/rebuild and attach `webglcontextlost`/`restored` handlers.

- **#141 `[P1]` Slice plane hardcodes `64×64` CPU vertex grid, smears fluid into solids & underflows at `nx === 1`** — [cfd-post.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-post.js#L83-L242).
  Undersamples `128³` by 2×, paints solid interior as `0` (mid-colormap green/white instead of masked silhouette), blurs boundary voxels, and produces `i0 = -1` when `nx === 1`.
  **Fix:** Switch slices to a `THREE.DataTexture` matching native solver resolution with crisp solid-voxel masking/alpha and safe bounds clamping.

- **#142 `[P1]` `handleDivergence()` writes `'HALTED'` only to be overwritten with `'Ready'` in the exact same frame** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L524-L534), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L1306), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L1479).
  **Fix:** Check `state.solver.divergenceHalt` first inside `updateStatusBar()`.

- **#143 `[P1]` `initSolver()` fails to reset `iteration` + `workflow.inspect` never unlocks for 25 of 32 `stepsPerFrame` values + runaway iterations** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L334-L423), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L1436-L1474).
  Confirmed live in Playwright: solver ran past **5,024 iterations** with `inspect` STILL locked because `syncCFDUI()` only fires on exact `diag.iteration === 200` (skipped whenever `stepsPerFrame` doesn't divide 200!), `% 50` is nested inside `% 100`, there is no max-iteration stop/progress bar, and re-locking solver retains old `state.solver.iteration`.
  **Fix:** Reset `iteration = 0` in `initSolver()`, replace `===`/`%` with monotonic threshold crossings (`>=`), and add an explicit target-iterations progress bar + auto-stop/continue option.

- **#144 `[P1]` 8 dead/unwired UI controls, raw unrendered LaTeX `$C_F$` & negative-zero `-0.000` readouts** — [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L153-L672), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L245-L1490).
  Confirmed live in Playwright: `btn-export` (never bound; `exportCurrentRun()` dead), `btn-screenshot` (zero handler + missing capture hook), `#conv-graph` (permanently blank canvas!), `sb-fps` (permanently `—`), `mesh-badge-name` (stuck on `"Sphere"`), `r-maxvel` (missing DOM element), `gpu-error-overlay` (never toggled), literal `$C_F$` at `cfd.html:559`, and ugly `-0.000` floating-point zeros.
  **Fix:** Wire Export and Screenshot cleanly, plot real convergence residual/force curves on `#conv-graph`, compute rolling FPS into `sb-fps`, sync `mesh-badge-name`, add `r-maxvel`, render `C<sub>F</sub>`, and normalize `-0` (`Math.abs(v) < 1e-9 ? 0 : v`).

- **#145 `[P1]` Both `btn-run` & `btn-pause` wire to `toggleSimulation()` without divergence/capability guards** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L425-L439), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L920-L921).
  Clicking `Run` while running pauses; clicking `Pause` starts; ignores `divergenceHalt` and `!capability.canRun`.
  **Fix:** Split into explicit `startSimulation()` and `pauseSimulation()` handlers with mutually exclusive states and guard checks.

- **#146 `[P1]` `resetSimulation()` breaks `state.results` schema & leaves orphaned state/DOM readouts** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L444-L501).
  Drops 8 keys from `state.results`, fails to clear `voxelMask`/`voxelHash`/`regime`/`obs.logs`/`rotation.y`, leaves stale red `HALTED` DOM numbers, and forces green `'ready'` dot even on GPU error.
  **Fix:** Use a `createInitialResults()` factory, clear all transient state + DOM nodes/styles, and preserve actual renderer status.

- **#147 `[P1]` Clicking locked viz mode highlights button as active anyway; pre-confirm `Voxel` blanks viewport** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L881-L905), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L1018-L1035).
  Confirmed live in Playwright: clicking `STREAMLINES` toggles `.is-active` even while the log prints `"Visualization requires reaching the inspect stage."`!
  **Fix:** Validate stage & mask availability *before* mutating `.is-active`/`state.viz.mode`, and mark locked viz buttons `disabled` with clear tooltips in `syncCFDUI()`.

- **#148 `[P1]` False-positive `"INTEGRITY VIOLATION"` alerts on viz switch + `crypto.subtle` crash on HTTP/`file://`** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L888-L902), [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L763-L767), [cfd-geometry.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-geometry.js#L450-L458).
  `_lastSolverHash` is never refreshed after solver steps, so switching viz modes always triggers a false integrity alarm; unconditional `crypto.subtle.digest` throws on non-HTTPS LAN/file origins, blocking geometry confirmation completely.
  **Fix:** Compare hashes captured immediately before/after a viz update, and add a pure-JS hash fallback when `crypto.subtle` is absent.

- **#149 `[P1]` 1-frame-stale observability logs, unrevoked export Blob URL & deprecated `substr()`** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L1436-L1479), [cfd-observability.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-observability.js#L29-L31), [cfd-observability.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-observability.js#L112-L120).
  Logs old `state.results`/`regime`/`capability` before `updateRegimeState()`/`updateStatusBar()` update them; leaks download Blob URLs; uses deprecated `.substr()`.
  **Fix:** Update results/regime *before* logging, revoke Blob URLs cleanly, and use `crypto.randomUUID()` / `.slice()`.

- **#150 `[P1]` `applyPendingSession()` fails to sync controls + unchecked `$()` DOM dereferences + 6-click setup friction** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L532-L644), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L946-L1413).
  Restoring a session leaves UI sliders out of sync and skips re-voxelizing missing masks; multiple `$('...')` lookups omit null guards; running a default sphere requires 5 separate stage clicks (`Confirm Geometry` -> `Domain` -> `Boundary` -> `Solver` -> `Run`).
  **Fix:** Add `syncControlsFromState()`, guard all DOM queries, and offer a 1-click **"Quick Run (Default Pipeline)"** button alongside step-by-step staging.

- **#151 `[P1]` CSS Grid `span 3` overflow in 2-col results grid, 9× undefined `var(--cfd-bg2)`, 16 `!important` hacks, 38 inline styles & 2px CLS** — [cfd-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/cfd-entry.css#L463-L977), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L241-L690).
  9 items arranged as 3×3 triplets sit in a 2-column `.cfd-result-grid` (leaving orphan blank cells), `grid-column: span 3` creates an overflowing implicit 3rd column, `var(--cfd-bg2)` doesn't exist (9 invisible borders), active borders cause 2 px layout shifts, and 16 `!important` overrides + 38 inline `style="..."` fight the stylesheet.
  **Fix:** Use a 3-column grid modifier + `grid-column: 1 / -1`, replace `var(--cfd-bg2)` with `var(--cfd-bdr)`, add `border: 1px solid transparent` on default toggle states, use CSS `@layer` to eliminate all `!important`, and strip all 38 inline styles into semantic classes.

- **#152 `[P2]` Camera blocks underside inspection, lacks touch/pan/auto-framing & has zero-height `NaN` / unclamped `dt`** — [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L699), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L1389-L1487).
  `pitch >= 0.05` forbids inspecting airfoil undersides; fixed `distance = 8` puts camera *inside* an `18 m` domain; zero touch or pan support; `clientHeight === 0` produces `NaN` aspect; tab switch produces giant `dt`.
  **Fix:** Allow `pitch ∈ [-π/2+0.05, π/2-0.05]`, add pointer/touch/pan + auto-framing on domain change, guard `clientHeight || 1`, and clamp `dt <= 0.1`.

- **#153 `[P2]` Recursive `BVH.build()` O(T log T) object churn, repeated `enforceTierLimits()` text duplication & dead stubs** — [cfd-geometry.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-geometry.js#L218-L266), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L8-L1373), [cfd-solver.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-solver.js#L834-L835).
  `BVH.build()` allocates objects/slices on every recursion with no depth cap; `enforceTierLimits()` appends `'(Unavailable...)'` repeatedly and checks only `nx`; dead stubs (`pause/resume`, `phaseLabel`, duplicate `needsUpdate = false`, unused `settling`/`count`).
  **Fix:** Partition flat `Int32Array` indices in-place with depth cap, check `Math.max(...dims)` with `dataset.baseLabel`, and prune dead stubs.

---

## 9. Accessibility (WCAG 2.1 AA), Modern Web Standards & Security (`#154`–`#168`)

- **#154 `[P0]` ZERO `:focus-visible` rules across all 5,335 lines of HTML/CSS + active `outline: none` suppression** — [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L138-L162), [cfd-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/cfd-entry.css#L417-L817), [windsim-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/windsim-entry.css#L1445).
  Range sliders, selects, mini inputs, and hidden checkboxes strip focus outlines with zero replacement, leaving keyboard users completely blind.
  **Fix:** Remove bare `outline: none` and define a high-contrast global `:focus-visible { outline: 2px solid var(--accent-focus); outline-offset: 2px; }` across all interactive primitives.

- **#155 `[P0]` Systemic WCAG AA contrast failures on muted text tokens across both labs** — [cfd-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/cfd-entry.css#L20) (`--cfd-txt3`: **2.75:1**), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L38) (`--txt3`: **3.29:1**), [windsim-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/windsim-entry.css#L4) (`--entry-ink-soft`: **3.71:1**).
  **Fix:** Raise secondary/muted text tokens to `#8FA4B8` / `#7E95AB` so every label and telemetry caption exceeds `4.5:1`.

- **#156 `[P0]` 29 keyboard-inaccessible clickable `<div>` controls across both labs** — [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L671-L675) (10 `.tgl` divs), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L295-L308) (8 `.tgl` divs), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L200-L379) (5 accordion headers, 5 mesh selectors, 1 upload zone).
  Zero `role="switch"`, `aria-checked`, `aria-expanded`, `tabindex`, or `Enter`/`Space` handling.
  **Fix:** Convert all switches to `<button type="button" role="switch" aria-checked>` (or `<input type="checkbox">`), accordions to `<details>/<summary>` or `<button aria-expanded>`, mesh items to `<button aria-pressed>`, and upload zone to `<label for="file-upload">`.

- **#157 `[P0]` 64 form inputs/selects missing `<label for="...">` or `aria-label`** — [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L647-L675) + [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L285-L359) (47 unlabeled controls verified live in Playwright), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L247-L452) (17 unlabeled controls verified live in Playwright).
  **Fix:** Replace every visual `<span class="ctl-lbl">` / `<span class="cfd-ctl-lbl">` with `<label for="...">` and add explicit accessible names to range/select/file/min-max inputs.

- **#158 `[P0]` Supply-chain risk: unpinned `lucide@latest` (302 redirect), zero SRI across 11 CDN scripts & 5-year-old Three.js r128** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L943-L945), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L511-L683), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L24-L677).
  Verified by Modern Web Guidance `legacy-scan` & Playwright network audit: mutable `@latest` JS + zero `integrity`/`crossorigin`/`referrerpolicy` across 4 different CDNs + 40+ versions obsolete Three.js r128 (2021).
  **Fix:** Self-host/bundle via Vite (or pin exact versions with `integrity="sha384-..." crossorigin="anonymous" referrerpolicy="no-referrer"`), inline the ~12 tiny Lucide SVGs directly, and upgrade Three.js to a modern release (`r170+`, `SRGBColorSpace`).

- **#159 `[P1]` Missing semantic landmarks & heading hierarchy on both lab pages** — [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L644-L680), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L127-L674).
  Confirmed live in Playwright: `main: 0, nav: 0, header: 0, aside: 0`, and zero `<h1>–<h6>` tags.
  **Fix:** Structure both apps with `<header>`, `<nav>`, `<aside>`, `<main>`, `<footer>`, one `<h1>`, and proper `<h2>`/`<h3>` section headings.

- **#160 `[P1]` `#entry-root` `aria-live="polite"` speech storm, focus escaping behind overlay & missing `aria-live` on real status/alerts** — [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L679-L680), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L163-L585), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L1089-L1318).
  Putting `aria-live="polite"` on the entire React root floods screen readers on scroll; background controls remain tabbable without `inert`; off-axis `opacity: 0` carousel cards stay in Tab order; `LaunchDrawer` tabs lack `role="tablist"`/`aria-selected`; meanwhile actual status/validation/GPU errors lack `role="status"` / `role="alert"`.
  **Fix:** Remove `aria-live` from `#entry-root`, apply `inert` to background app when overlays open, set `tabIndex=-1`/`aria-hidden` on offscreen cards, add ARIA tablist roles, and add `role="status"`/`role="alert"` on status/error surfaces.

- **#161 `[P1]` Inaccessible custom `#session-modal` in `cfd.html` (no `<dialog>`, no focus trap, no Escape close)** — [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L690-L706).
  **Fix:** Migrate to native `<dialog>` opened with `.showModal()` for automatic focus trapping, `Escape` handling, `::backdrop`, and `aria-modal`.

- **#162 `[P1]` Icon-only `#btn-home` lacks `aria-label`, 14 unhidden icons, 27 buttons missing `type="button"` & broken `onclick="return false;"` link** — [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L128-L473), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L644-L680), [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L680-L719).
  **Fix:** Add `aria-label` to `#btn-home`, `aria-hidden="true"` to decorative icons, `type="button"` to all 27 non-submit buttons, and fix `.cfd-brand` navigation.

- **#163 `[P1]` Microscopic sub-10px typography across 35 CSS rules + sub-24px/44px touch targets** — [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L96-L469), [cfd-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/cfd-entry.css#L81-L937).
  Critical labels shrink down to `7px–9px`; toggles are `16px` tall, slider thumbs `14px`, viz buttons `24px`.
  **Fix:** Enforce `>=11px` floor for micro-telemetry (`12px–14px` body/controls) and `>=36px` desktop / `>=44px` coarse-pointer touch targets.

- **#164 `[P1]` Missing `prefers-reduced-motion` in `index.html` & `sandbox.html` + render-blocking `<head>` scripts** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L9), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L9-L641), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L24-L25).
  **Fix:** Add `@media (prefers-reduced-motion: reduce)` CSS & JS guards everywhere, add Google Fonts `preconnect`, and `defer`/lazy-load scripts out of `<head>`.

- **#165 `[P1]` Unprotected `localStorage.setItem` crashes, unvalidated `JSON.parse` schema poisoning & prototype pollution** — [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L218-L250), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L163-L1386), [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L79-L84).
  `saveScenarioList()` has zero `try/catch`; corrupted `localStorage` crashes boot (`savedScenarios.map is not a function`); `Object.assign` copies untrusted keys (`__proto__`/`constructor`) from imported JSON.
  **Fix:** Wrap all storage writes in `try/catch` with user feedback, validate parsed schemas strictly, and use allow-list property copying with a `JSON.parse` key reviver.

- **#166 `[P1]` CSV formula injection (DDE/spreadsheet injection) & premature `URL.revokeObjectURL`** — [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L454-L462), [windsim-workflows.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-workflows.js#L486-L495), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L1076).
  Raw `.join(',')` has no RFC 4180 quoting or `[=+\-@\t\r]` neutralization, and synchronous `revokeObjectURL` immediately after `a.click()` races with downloads in Firefox/Safari.
  **Fix:** Add a shared RFC-4180 + formula-safe `csvCell()` serializer and defer `URL.revokeObjectURL()` by `1000ms`.

- **#167 `[P2]` Modern Web Guidance findings: Firefox-broken sliders/scrollbars, `innerHTML = ''` & child-removal loops** — [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L50-L150), [cfd-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/cfd-entry.css#L51-L429), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L694), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L493), [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L382).
  Verified by Modern Web Guidance `legacy-scan`: vendor-only `::-webkit-scrollbar` and `::-webkit-slider-thumb` break styling in Firefox; empty `.innerHTML = ''` and `while (svg.firstChild) svg.removeChild(...)` fail Trusted Types CSP and cause redundant DOM ops.
  **Fix:** Add standard `scrollbar-width`/`scrollbar-color` and `::-moz-range-thumb`/`track`, replace empty `.innerHTML = ''` and removal loops with `.replaceChildren()`, and migrate `JSON.parse(JSON.stringify(...))` clones to `structuredClone()`.

- **#168 `[P2]` Missing SEO/OG/Twitter/CSP metadata & obsolete Chrome `#enable-unsafe-webgpu` flag text** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L3-L10), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L3-L10), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L3-L12), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L476).
  **Fix:** Add complete OG/Twitter/canonical/`theme-color` metadata, prepare strict CSP headers once inline code is extracted, and update the outdated Chrome flag prompt.

---

## 10. Testing, Verification & Engineering Hygiene (`#169`–`#175`)

- **#169 `[P0]` `scratch/audit_validation.js` crashes immediately in Node, has zero assertions & freezes browsers** — [audit_validation.js](file:///C:/Users/Admin/Desktop/Windsim/scratch/audit_validation.js#L10-L123).
  Executed live (`node scratch/audit_validation.js`) -> instant `ReferenceError: THREE is not defined`; skips `mesh.validate()` and `setBoundaryConditions()`; tests a vertically rotated airfoil; prints tables with zero pass/fail assertions even when every case returns `MISMATCH`.
  **Fix:** Remove `scratch/` from the repo and replace with a real headless Node/Vitest physics & CFD validation suite with strict numerical assertions.

- **#170 `[P1]` `cfd-tests.js` is unloaded, tests only empty domains (`mask = null`), fakes divergence & has 2× symmetry bug** — [cfd-tests.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-tests.js#L2-L162).
  Not wired into `cfd.html` or any test runner; Cases 1–5 never pass a solid `voxelMask` (so solid ping-pong corruption and dropped-mask restore are completely untested!); Case 2B passes even if LES eddy viscosity is 0; Case 5 divides symmetry error by `2×` too large denominator; Case 6 fakes divergence by setting `stats.mass = NaN` manually.
  **Fix:** Wire real unit + integration tests covering solid obstacles, pause/resume bit-equivalence with mask, non-zero LES eddy viscosity, true numerical divergence, and half-domain symmetry.

- **#171 `[P1]` Zero automated tests for Sandbox physics, solvers, workflows, or E2E visual regression** — entire repo.
  No Vitest tests verifying Magnus sign, Frisbee AoA, Euler/RK4 stability on Feather/Ping Pong, solver contracts, or Playwright responsive checks.
  **Fix:** Add Vitest suites for `windsim-physics`, `windsim-solvers`, `windsim-workflows`, and `cfd-solver`, plus Playwright E2E/viewport checks across 390px / 768px / 1440px.

- **#172 `[P2]` No build system, bundler, type checking, or linter (`package.json` absent)** — entire repo.
  Zero ESLint/Stylelint/TypeScript checking allows dead variables (`refreshSolverUi`, `resetSimulationState`, `initBodyState`, `substepIntegrate`, `var(--cfd-bg2)`), duplicate helpers, and broken imports to ship unnoticed.
  **Fix:** Introduce a lean Vite + TypeScript (or JSDoc `checkJs`) + ESLint + Vitest setup so bundling, local Three.js/dependencies, SRI/offline resilience, and static analysis are guaranteed on every build.

- **#173 `[P2]` Uncontrolled `window.*` global namespace pollution (16+ raw mutable globals)** — [windsim-app.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-app.js#L647-L654), [cfd-engine.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-engine.js#L1512), [cfd-tests.js](file:///C:/Users/Admin/Desktop/Windsim/js/cfd-tests.js#L160).
  Exposes 7 legacy `onclick` globals (`toggleEnv`, `resetObject`, etc.) plus 9 separate CFD globals including raw mutable `CFDEngine.state`.
  **Fix:** Migrate to native ES modules (`type="module"`) with zero global leakage (or one frozen debug facade).

- **#174 `[P2]` Silent empty `catch (err) {}` blocks hide quota, storage & runtime failures** — [windsim-ui.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-ui.js#L143-L246), [windsim-entry.js](file:///C:/Users/Admin/Desktop/Windsim/js/windsim-entry.js#L169-L177).
  7 empty `catch` blocks silently swallow `localStorage` quota exhaustion and JSON parse errors while UI pretends actions succeeded.
  **Fix:** Log structured warnings and surface user-facing error toasts on persistence failures.

- **#175 `[P2]` Uncoordinated z-index magic numbers, 19 border-radius values & font-weight bloat** — [index.html](file:///C:/Users/Admin/Desktop/Windsim/index.html#L9), [sandbox.html](file:///C:/Users/Admin/Desktop/Windsim/sandbox.html#L9), [cfd.html](file:///C:/Users/Admin/Desktop/Windsim/cfd.html#L11), [windsim-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/windsim-entry.css), [cfd-entry.css](file:///C:/Users/Admin/Desktop/Windsim/css/cfd-entry.css).
  Z-index values jump arbitrarily (`0..10000`, with transition canvas above modal), `windsim-entry.css` uses 19 distinct border radii, `sandbox.html` omits `Barlow 800` (faux-bolding buttons), and `cfd-entry.css` declares unloaded `'Inter'`.
  **Fix:** Lock 3 radius tokens (`4px / 8px / 12px`), 6 semantic `--z-*` layers, and one consistent font stack (`Barlow 400;500;600;700` + `JetBrains Mono 400;500;600`) in `css/tokens.css`.

---

## Recommended Revamp Execution Roadmap

```mermaid
flowchart LR
    S1["Sprint 1: Stop the Bleeding\n(Boot crashes, Physics P0s,\nLBM/Voxelizer Worker, Restore Fix)"] --> S2["Sprint 2: Unified Design System\n(1 Theme, Kill 2nd Splash,\nKill 12.5k DOM Grid, Full Responsive)"]
    S2 --> S3["Sprint 3: Feature Completeness\n(Wire CFD Export/Chart/FPS/Ahmed,\nFix Colormaps, GLTF/GPU Disposal)"]
    S3 --> S4["Sprint 4: Accessibility & Hardening\n(WCAG AA, Keyboard/Focus, Security,\nVite + Vitest + Playwright CI)"]
```

1. **Sprint 1 — Stop the Bleeding (P0 Stability & Physics Truth):** Fix the 6 Sandbox P0 physics bugs (Magnus aliasing+sign, Frisbee AoA, implicit damping, quaternion premultiply, ground friction torque), fix `setSolver` + `kinematic` + `grid_2d` (or cleanly gate `grid_2d`), fix the 8 CFD P0 solver bugs (real outlet/wall/Zou-He BCs, remove solid-cell ping-pong & `normalizeMass`, NACA 0012 orientation, reachable `Cd/Cl/Cs`, move LBM & O(N) flood-fill voxelizer into a Web Worker, fix session restore mask+crash).
2. **Sprint 2 — Unified Brand, Anti-Slop Overhaul & Real Responsive UX:** Build one `css/tokens.css` dark precision engineering theme across all 3 pages; rebuild `index.html` cleanly (drop 12,501 DOM nodes, cream/coral contrast failures, and hidden WebGL loop); kill the redundant 180-request React splash in `sandbox.html`; add a persistent top switcher (`Home | Sandbox | CFD Lab`); make both labs genuinely usable at `390px`, `768px`, and `1440px` with slide-over drawers and uncluttered HUDs.
3. **Sprint 3 — 3D Rendering, Post-Processing & Feature Wiring:** Fix GLTF mutation/VRAM leaks, shuttlecock/umbrella geometry, floor UV sign, InstancedMesh impacts, moving shadow frustum, and seamless procedural textures; wire CFD's Export, Screenshot, `#conv-graph`, `sb-fps`, Ahmed Body, true Viridis/Coolwarm LUTs, `DataTexture` slices, arc-length streamlines, and 1-click Quick Run.
4. **Sprint 4 — Accessibility, Security & Automated Verification:** Full WCAG 2.1 AA pass (`:focus-visible`, ≥4.5:1 contrast, `<label for>`, `<button role="switch">`, `<dialog>`, `prefers-reduced-motion`, ≥44px touch targets), Vite bundling (eliminating `@latest` CDNs & inline scripts for strict CSP), CSV/JSON sanitization, and automated Vitest + Playwright verification suites.
