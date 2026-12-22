# WindSim v3.0

WindSim is a browser-native aerodynamics and computational fluid dynamics (CFD) platform combining an industrial-grade **WebGPU D3Q27 Cumulant LBM Laboratory** with a photorealistic **3D Aerodynamic Proving Ground Sandbox** — running 100% client-side with zero backend server required.

## Highlights

- **CFD Laboratory (`pages/cfd.html`):**
  - **WebGPU WGSL Compute Engine** (with automatic SoA CPU Worker fallback) implementing **D3Q27 Cumulant LBM** (Geier 2015), **FP16C shifted storage**, **WALE SGS** turbulence, **Spalding (1961) Wall-Modeled LES (WMLES)**, **Bouzidi curved-wall boundaries**, **Riemann characteristic non-reflecting outflow**, and optional **2:1 Nested Grid Refinement (Lagrava 2012 AMR)**.
  - **Browser-Native CAD & Parametrics:** Client-side **STEP / IGES / BREP** import via Open CASCADE WASM (`occt-import-js`), plus STL/GLB/OBJ/PLY, explicit CAD unit scaling (`mm/cm/m/in`), interactive 3D `TransformControls` gizmo (AoA, Yaw, Ride Height), and parametric **NACA 4/5-digit wings**, **Ahmed Body (`0°–45°`)**, and **DrivAer Fastback** models.
  - **Ansys / ParaView-Grade Post-Processing & Analytics:** Composable multi-layer 3D viewport (Surface $C_p$ + Surface Oil-Flow LIC + Trilinear Oblique 2D LIC Slice with `fwidth()` isolines + Smooth 3D Q-Criterion Vortex Cores + Lit 3D Streamtubes + 3D Cursor Probe), Pressure vs. Viscous drag decomposition, Moments & CoP, Maskell blockage correction, multi-plot dock (`Res`, `Cd/Cl`, `Cp(x)`, `Wake`, `Strouhal FFT`, `Polar`), A/B $\Delta C_p$ comparison, **ParaView VTK `.vti` export**, CSV/HTML reports, and a **Sandbox Aero-Polar Bridge**.
  - **Photorealistic Wind-Tunnel Studio:** Three.js `r188`, `AgX` tone mapping, HDR GTAO + Selective Bloom + SMAA, `RectAreaLight` overhead studio softboxes, honeycomb intake, rotating aerodynamic balance turntable, moving-belt rolling road, and `MeshPhysicalMaterial` clay/aluminum/clearcoat/carbon finishes.
- **Aerodynamic Sandbox (`pages/sandbox.html`):**
  - 600 Hz rigid-body flight dynamics, Magnus spin coupling, 5-mode critically-damped camera engine, physical atmospheric sky with wind-synced clouds and matching outdoor PMREM IBL, distant valley silhouette, 20,000 hardware-instanced wind-swaying 3D grass blades, and CFD Aero-Polar import.

## Running Locally

```bash
npm install
npm run dev
```

Build static production bundle (deployable to GitHub Pages, Vercel, or Netlify):

```bash
npm run build
npm run preview
```

## Verification & Testing

```bash
npm test       # 48 unit, solver conservation, WMLES, Bouzidi, AMR, FFT & VTK tests
npm run test:e2e  # Multi-viewport Chromium E2E across 1440x900, 768x1024, 390x844
```

See [docs/VALIDATION_REPORT_V3.md](docs/VALIDATION_REPORT_V3.md) for measured verification benchmarks.

## License

MIT — see [LICENSE](LICENSE).
