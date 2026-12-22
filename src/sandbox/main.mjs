/**
 * WindSim v3.0 — Aerodynamic Sandbox ESM Entrypoint
 * Bootstraps Three.js r188 (AgX, SRGBColorSpace, Sky, CSM, GTAO+SMAA pipeline),
 * mounts the photorealistic Proving Ground enhancements, and loads Sandbox modules
 * in strict deterministic order.
 */

import '../render/three-bridge.mjs';
import { createRenderPipeline } from '../render/postprocess.mjs';

window.WindSimRenderPipeline = { createRenderPipeline };

await import('../shared/utils.js');
await import('../shared/page-transition.js');
await import('./data.js');
await import('./physics.js');
await import('./solvers.js');
await import('./textures.js');
await import('./models.js');
await import('./camera.js');
await import('./environment.js');
await import('./ui.js');
await import('./scene.js');
await import('./workflows.js');
await import('./app.js');
