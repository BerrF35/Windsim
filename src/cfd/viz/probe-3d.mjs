/**
 * WindSim v3.0 — Interactive 3D Raycast Cursor Probe & Persistent Virtual Pitot Monitors
 *
 * Hovering over the CAD surface or active cut slice projects a glowing 3D probe reticle
 * and streams exact physical quantities (x, y, z, |u| m/s, ux/uy/uz, Δp Pa, Cp, |ω| s⁻¹, Q)
 * into a crisp floating HUD badge. Shift+Click pins a persistent virtual Pitot marker!
 */

import { THREE } from '../../render/three-bridge.mjs';
import { sampleField3D } from '../analytics/telemetry.mjs';

export class CursorProbe3D {
  constructor(scene, camera, domElement) {
    this.scene = scene;
    this.camera = camera;
    this.domElement = domElement;
    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.enabled = true;

    // Hover reticle sphere
    const geo = new THREE.SphereGeometry(0.045, 16, 12);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.55, 0.35) });
    this.reticle = new THREE.Mesh(geo, mat);
    this.reticle.visible = false;
    this.reticle.renderOrder = 10;
    this.scene.add(this.reticle);

    // Pinned virtual Pitot probes
    this.pinnedGroup = new THREE.Group();
    this.scene.add(this.pinnedGroup);
    this.pinnedProbes = [];
  }

  raycastAtClient(clientX, clientY, targets, snapshot, voxel, scaling) {
    if (!this.enabled || !snapshot || !snapshot.macro || !voxel || !scaling) {
      this.reticle.visible = false;
      return null;
    }
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.ndc, this.camera);
    const validTargets = (targets || []).filter(Boolean);
    if (validTargets.length === 0) {
      this.reticle.visible = false;
      return null;
    }
    const hits = this.raycaster.intersectObjects(validTargets, false);
    if (!hits.length) {
      this.reticle.visible = false;
      return null;
    }

    const hit = hits[0];
    const p = hit.point.clone();
    // If hitting CAD surface, offset 1.25 voxels outward along normal so we read fluid value, not solid interior!
    if (hit.object.userData?.isSpecimenMesh && hit.face) {
      const worldNormal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
      p.addScaledVector(worldNormal, voxel.dx * 1.25);
    }

    const s = sampleField3D(snapshot.macro, snapshot.derived, voxel.res, voxel.origin, voxel.dx, p.x, p.y, p.z);
    const vScale = scaling.velocityScale;
    const pScale = scaling.pressureScale;
    const omegaScale = 1 / Math.max(1e-9, scaling.dt);

    const uxMs = s.ux * vScale;
    const uyMs = s.uy * vScale;
    const uzMs = s.uz * vScale;
    const speedMs = Math.hypot(uxMs, uyMs, uzMs);
    const deltaPa = s.cp * scaling.dynamicPressure;

    this.reticle.position.copy(hit.point);
    const rScale = Math.max(0.5, Math.min(2.2, Math.min(...voxel.domainSize) * 0.25));
    this.reticle.scale.setScalar(rScale);
    this.reticle.visible = true;

    return {
      worldPos: [hit.point.x, hit.point.y, hit.point.z],
      samplePos: [p.x, p.y, p.z],
      uxMs, uyMs, uzMs, speedMs,
      speedRatio: s.speedRatio,
      deltaPa,
      cp: s.cp,
      vorticity: s.omega * omegaScale,
      qCrit: s.q * omegaScale * omegaScale,
      clientX: clientX - rect.left,
      clientY: clientY - rect.top
    };
  }

  pinProbe(probeReading) {
    if (!probeReading) return null;
    const id = this.pinnedProbes.length + 1;
    const pin = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.065, 0),
      new THREE.MeshBasicMaterial({ color: 0x0284c7 })
    );
    pin.position.set(probeReading.worldPos[0], probeReading.worldPos[1], probeReading.worldPos[2]);
    this.pinnedGroup.add(pin);
    const rec = { id, mesh: pin, pos: probeReading.samplePos.slice(), last: probeReading };
    this.pinnedProbes.push(rec);
    return rec;
  }

  clearPins() {
    while (this.pinnedGroup.children.length > 0) {
      const c = this.pinnedGroup.children.pop();
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    }
    this.pinnedProbes = [];
  }

  dispose() {
    this.clearPins();
    this.reticle.geometry.dispose();
    this.reticle.material.dispose();
    this.scene.remove(this.reticle);
    this.scene.remove(this.pinnedGroup);
  }
}
