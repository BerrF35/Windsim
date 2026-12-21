# WindSim

WindSim is a zero-build, browser-native aerodynamics workspace with two dedicated simulation labs:

- `pages/sandbox.html`: Reduced-order 3D Aerodynamic Sandbox with rigid-body flight dynamics, spin/Magnus coupling, ground contact, presets, parameter sweeps, and live telemetry.
- `pages/cfd.html`: CFD Laboratory featuring a deterministic D3Q19 Lattice Boltzmann Method (LBM) solver (CPU / Web Worker), mesh voxelization, regime calibration, and Three.js WebGL post-processing visualization.

The launcher at `index.html` routes between both labs.

## Running Locally

Serve the repository root with any static HTTP server:

```bash
python -m http.server 8080
```

Then open `http://localhost:8080/` in your browser.

## Testing

```bash
npm test
npm run test:e2e
```

## Repository Structure

```text
Windsim/
├── index.html                  # Dual-mode launcher
├── package.json                # Node test & E2E scripts
├── pages/
│   ├── sandbox.html            # Aerodynamic Sandbox surface
│   └── cfd.html                # CFD Laboratory workbench
├── styles/
│   ├── tokens.css              # Design tokens, focus rings & accessibility base
│   ├── entry.css               # Launcher styles
│   ├── lab-shell.css           # Shared lab topbar, drawers & responsive shell
│   ├── sandbox.css             # Sandbox layout & telemetry styles
│   └── cfd.css                 # CFD workbench & results styles
├── src/
│   ├── shared/                 # Cross-surface utilities, portal transition & launcher
│   ├── sandbox/                # Sandbox physics, solvers, 3D scene, models, textures & UI
│   └── cfd/                    # LBM solver, geometry voxelizer, Web Worker, post-proc & UI
├── assets/                     # 3D GLB model & HDR environment assets
├── tests/                      # Node unit/solver tests & Playwright multi-viewport E2E
└── docs/                       # Audit, changelog & validation documentation
```

## License

MIT — see [LICENSE](LICENSE).
