/**
 * WindSim v3.0 — Architectural Closed-Circuit Subsonic Wind-Tunnel Test Section Studio
 *
 * Replaces v2's empty dark void + wireframe box with a physically grounded CAE studio stage:
 *   - Dynamic brushed-aluminum contraction nozzle + anodized hexagonal honeycomb intake screen
 *   - Overhead acoustic plenum ceiling with 3 diffused RectAreaLight studio softboxes
 *   - Interchangeable test floor:
 *       (A) Matte architectural slate floor + rotating graduated aerodynamic balance turntable
 *           (turns live with model Yaw!) + retractable rear sting mount
 *       (B) Automotive moving-belt rolling road synchronized visually to physical airspeed
 *   - Calibrated Three.js r188 physical key/rim/fill lighting with real 2048px PCFSoft shadows
 */

import { THREE, ensureRectAreaLightUniforms } from '../../render/three-bridge.mjs';

function makeHoneycombTexture() {
  const sz = 256;
  const c = document.createElement('canvas');
  c.width = sz;
  c.height = sz;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, sz, sz);
  ctx.strokeStyle = 'rgba(185, 198, 214, 0.55)';
  ctx.lineWidth = 2.2;

  const r = 12;
  const dx = r * 1.5;
  const dy = r * Math.sqrt(3);
  for (let row = -1; row < sz / dy + 2; row++) {
    for (let col = -1; col < sz / dx + 2; col++) {
      const cx = col * dx;
      const cy = row * dy + (col % 2 === 0 ? 0 : dy * 0.5);
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        const x = cx + r * Math.cos(a);
        const y = cy + r * Math.sin(a);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 4);
  return tex;
}

function makeTurntableTexture() {
  const sz = 512;
  const c = document.createElement('canvas');
  c.width = sz;
  c.height = sz;
  const ctx = c.getContext('2d');
  const cx = sz * 0.5;
  const cy = sz * 0.5;

  // Brushed dark architectural steel turntable disc
  const grad = ctx.createRadialGradient(cx, cy, 12, cx, cy, 248);
  grad.addColorStop(0, '#2a3039');
  grad.addColorStop(0.75, '#20262e');
  grad.addColorStop(1, '#191e25');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, 248, 0, Math.PI * 2);
  ctx.fill();

  // Outer machined stainless bezel ring
  ctx.strokeStyle = 'rgba(210, 220, 232, 0.55)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, 244, 0, Math.PI * 2);
  ctx.stroke();

  // Inner reference rings
  ctx.strokeStyle = 'rgba(210, 220, 232, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, 170, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 96, 0, Math.PI * 2);
  ctx.stroke();

  // 72 degree tick marks (every 5 deg, accented every 30 deg)
  for (let d = 0; d < 360; d += 5) {
    const rad = (d * Math.PI) / 180;
    const major = d % 30 === 0;
    const mid = d % 15 === 0;
    const r0 = major ? 214 : (mid ? 224 : 232);
    const r1 = 242;
    ctx.strokeStyle = d === 0 ? '#C4452B' : (major ? 'rgba(235, 240, 246, 0.72)' : 'rgba(210, 220, 232, 0.28)');
    ctx.lineWidth = d === 0 ? 3.5 : (major ? 2 : 1);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(rad) * r0, cy + Math.sin(rad) * r0);
    ctx.lineTo(cx + Math.cos(rad) * r1, cy + Math.sin(rad) * r1);
    ctx.stroke();
  }

  // Flow axis centerline
  ctx.strokeStyle = 'rgba(196, 69, 43, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - 210, cy);
  ctx.lineTo(cx + 210, cy);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeRollingBeltTexture() {
  const w = 256, h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0f131a';
  ctx.fillRect(0, 0, w, h);

  // Subtle dark brushed carbon-slate road deck + calibrated metric speed ticks (zero loud red stripes!)
  for (let y = 0; y < h; y += 4) {
    ctx.fillStyle = y % 8 === 0 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.08)';
    ctx.fillRect(0, y, w, 1);
  }
  ctx.fillStyle = 'rgba(148, 163, 184, 0.20)';
  ctx.fillRect(0, 0, 3, h);
  ctx.fillRect(w - 3, 0, 3, h);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.13)';
  ctx.lineWidth = 1.5;
  for (let x = 32; x < w; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 1);
  tex.anisotropy = 8;
  return tex;
}

function makeStudioFloorGridTexture() {
  const sz = 256;
  const c = document.createElement('canvas');
  c.width = sz;
  c.height = sz;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0d1117';
  ctx.fillRect(0, 0, sz, sz);
  // Subtle calibrated architectural studio floor grid (0.5 m minor, 1.0 m major)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.065)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= sz; i += 64) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, sz); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(sz, i); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(0, 0, sz, sz);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  tex.anisotropy = 8;
  return tex;
}

/**
 * Generates a realistic studio HDR-like procedural PMREM environment with 3 overhead
 * softbox panels so PBR clearcoat/aluminum models have crisp automotive highlight strips!
 */
export function buildWindTunnelStudioEnv(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x11151b);

  // Matte dark architectural room shell
  const room = new THREE.Mesh(
    new THREE.BoxGeometry(24, 12, 24),
    new THREE.MeshBasicMaterial({ color: 0x1a2029, side: THREE.BackSide })
  );
  envScene.add(room);

  // 3 Overhead bright studio linear softboxes (crucial for car/airfoil specular highlights!)
  const stripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 3.55, 3.45) });
  for (const zOff of [-4.2, 0, 4.2]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(16, 1.4), stripMat);
    strip.position.set(0, 5.7, zOff);
    strip.rotation.x = Math.PI * 0.5;
    envScene.add(strip);
  }
  // Subtle warm key bounce on one side & cool sky bounce on opposite side
  const warmBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 4),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 1.15, 0.95) })
  );
  warmBounce.position.set(-11.5, 1.0, 0);
  warmBounce.rotation.y = Math.PI * 0.5;
  envScene.add(warmBounce);

  const coolBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 4),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.85, 1.1, 1.45) })
  );
  coolBounce.position.set(11.5, 1.0, 0);
  coolBounce.rotation.y = -Math.PI * 0.5;
  envScene.add(coolBounce);

  const rt = pmrem.fromScene(envScene, 0.03);
  pmrem.dispose();
  return rt;
}

export class WindTunnelStage {
  constructor(scene, renderer) {
    ensureRectAreaLightUniforms();
    this.scene = scene;
    this.renderer = renderer;
    this.root = new THREE.Group();
    this.root.name = 'WindTunnelStudioStage';
    this.scene.add(this.root);

    this.honeycombTex = makeHoneycombTexture();
    this.turntableTex = makeTurntableTexture();
    this.beltTex = makeRollingBeltTexture();
    this.floorGridTex = makeStudioFloorGridTexture();

    this.domainSize = [8, 4, 4];
    this.inletDir = '+x';
    this.movingGround = false;
    this.showSting = true;
    this.beltScroll = 0;

    this._setupLights();
    this.rebuild(this.domainSize, this.inletDir, false);
  }

  _setupLights() {
    this.lightGroup = new THREE.Group();
    this.scene.add(this.lightGroup);

    // Physical r188 calibrated lighting with real 2048px PCFSoft shadows
    this.hemiLight = new THREE.HemisphereLight(0xdce8f8, 0x262b33, 0.85);
    this.lightGroup.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff7ee, 2.35);
    this.keyLight.position.set(6, 11, 7);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 45;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.015;
    this.lightGroup.add(this.keyLight);
    this.lightGroup.add(this.keyLight.target);

    this.rimLight = new THREE.DirectionalLight(0x9ec4f0, 0.95);
    this.rimLight.position.set(-7, 6, -6);
    this.lightGroup.add(this.rimLight);

    // 3 Overhead linear studio RectAreaLight softboxes (automotive/aerospace wind-tunnel studio feel!)
    this.rectLights = [];
    for (let i = 0; i < 3; i++) {
      const rl = new THREE.RectAreaLight(0xf6f8fc, 2.6, 5.0, 0.65);
      rl.rotation.x = -Math.PI * 0.5;
      this.lightGroup.add(rl);
      this.rectLights.push(rl);
    }
  }

  _clearGroup(group) {
    while (group.children.length > 0) {
      const c = group.children.pop();
      c.traverse((n) => {
        if (n.geometry) n.geometry.dispose();
        if (n.material && !n.userData?.sharedMat) {
          if (Array.isArray(n.material)) n.material.forEach((m) => m.dispose());
          else n.material.dispose();
        }
      });
    }
  }

  rebuild(domainSize, inletDir = '+x', movingGround = false, showSting = true) {
    this.domainSize = domainSize.slice();
    this.inletDir = inletDir;
    this.movingGround = !!movingGround;
    this.showSting = showSting;

    this._clearGroup(this.root);

    const [Lx, Ly, Lz] = domainSize;
    const floorY = -Ly * 0.5;
    const ceilY = Ly * 0.5;

    // Fit shadow frustum snugly to domain
    const shadowHalf = Math.max(Lx, Lz) * 0.65;
    this.keyLight.shadow.camera.left = -shadowHalf;
    this.keyLight.shadow.camera.right = shadowHalf;
    this.keyLight.shadow.camera.top = shadowHalf;
    this.keyLight.shadow.camera.bottom = -shadowHalf;
    this.keyLight.shadow.camera.updateProjectionMatrix();

    // Position overhead RectAreaLights along ceiling
    const flowZ = inletDir === '+z' || inletDir === '-z';
    const rlOffsets = [-0.28, 0, 0.28];
    this.rectLights.forEach((rl, i) => {
      rl.width = (flowZ ? Lz : Lx) * 0.72;
      rl.height = Math.max(0.35, (flowZ ? Lx : Lz) * 0.12);
      if (flowZ) {
        rl.position.set(rlOffsets[i] * Lx, ceilY - 0.04, 0);
        rl.rotation.set(-Math.PI * 0.5, 0, Math.PI * 0.5);
      } else {
        rl.position.set(0, ceilY - 0.04, rlOffsets[i] * Lz);
        rl.rotation.set(-Math.PI * 0.5, 0, 0);
      }
    });

    // 1. Sleek Ansys / SimScale satin obsidian reflective floor with calibrated metric studio grid
    const floorMat = new THREE.MeshStandardMaterial({
      map: this.floorGridTex,
      color: 0xffffff,
      roughness: 0.44,
      metalness: 0.24,
      envMapIntensity: 0.95
    });
    const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(Lx * 4.5, Lz * 4.5), floorMat);
    floorMesh.rotation.x = -Math.PI * 0.5;
    floorMesh.position.y = floorY - 0.012;
    floorMesh.receiveShadow = true;
    this.root.add(floorMesh);

    // 2. Test-section active floor plate (subtle reflective dark graphite deck inside domain bounds)
    const testDeckMat = new THREE.MeshStandardMaterial({
      color: 0x131820,
      roughness: 0.38,
      metalness: 0.30,
      envMapIntensity: 1.05
    });
    const testDeck = new THREE.Mesh(new THREE.PlaneGeometry(Lx, Lz), testDeckMat);
    testDeck.rotation.x = -Math.PI * 0.5;
    testDeck.position.y = floorY - 0.004;
    testDeck.receiveShadow = true;
    this.root.add(testDeck);

    // 3. Either Moving-Belt Rolling Road OR Flush Rotating Aerodynamic Balance Turntable
    this.turntableMesh = null;
    this.beltMesh = null;
    if (this.movingGround) {
      const beltW = flowZ ? Lx * 0.62 : Lx * 0.88;
      const beltD = flowZ ? Lz * 0.88 : Lz * 0.62;
      const beltMat = new THREE.MeshStandardMaterial({
        map: this.beltTex,
        roughness: 0.42,
        metalness: 0.38,
        envMapIntensity: 1.0
      });
      this.beltMesh = new THREE.Mesh(new THREE.PlaneGeometry(beltW, beltD), beltMat);
      this.beltMesh.rotation.x = -Math.PI * 0.5;
      if (flowZ) this.beltMesh.rotation.z = Math.PI * 0.5;
      this.beltMesh.position.y = floorY + 0.002;
      this.beltMesh.receiveShadow = true;
      this.root.add(this.beltMesh);
    } else {
      const radius = Math.min(Lx, Lz) * 0.34;
      const ttMat = new THREE.MeshStandardMaterial({
        map: this.turntableTex,
        roughness: 0.44,
        metalness: 0.42,
        envMapIntensity: 1.05
      });
      this.turntableMesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 64), ttMat);
      this.turntableMesh.rotation.x = -Math.PI * 0.5;
      this.turntableMesh.position.y = floorY + 0.003;
      this.turntableMesh.receiveShadow = true;
      this.root.add(this.turntableMesh);
    }

    // 4. Minimalist test-section boundary hairline wireframe (clean CAE bounding reference without obstructing camera!)
    const edgeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(Lx, Ly, Lz));
    const edgeLines = new THREE.LineSegments(
      edgeGeo,
      new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.22 })
    );
    this.root.add(edgeLines);

    // 5. Subtle Upstream Honeycomb Intake Screen (low-opacity so flow streamlines dominate!)
    const screenW = flowZ ? Lx : Lz;
    const screenH = Ly;
    const honeycombMat = new THREE.MeshBasicMaterial({
      map: this.honeycombTex,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const inletMesh = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH), honeycombMat);
    const inletRimMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.42 });
    const inletRim = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(screenW, screenH)), inletRimMat);

    if (inletDir === '+x') {
      inletMesh.position.set(-Lx * 0.5, 0, 0);
      inletMesh.rotation.y = Math.PI * 0.5;
    } else if (inletDir === '-x') {
      inletMesh.position.set(Lx * 0.5, 0, 0);
      inletMesh.rotation.y = -Math.PI * 0.5;
    } else if (inletDir === '+z') {
      inletMesh.position.set(0, 0, -Lz * 0.5);
    } else {
      inletMesh.position.set(0, 0, Lz * 0.5);
    }
    inletRim.position.copy(inletMesh.position);
    inletRim.rotation.copy(inletMesh.rotation);
    this.root.add(inletMesh, inletRim);

    // 6. Overhead Glowing Studio Softbox Fixture Strips (placed above camera sightline for metallic car reflections)
    const stripGeo = new THREE.PlaneGeometry((flowZ ? Lz : Lx) * 0.72, Math.max(0.18, (flowZ ? Lx : Lz) * 0.065));
    const stripMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.45, 1.48, 1.55),
      side: THREE.DoubleSide
    });
    for (const off of rlOffsets) {
      const sMesh = new THREE.Mesh(stripGeo, stripMat);
      sMesh.rotation.x = Math.PI * 0.5;
      if (flowZ) {
        sMesh.rotation.z = Math.PI * 0.5;
        sMesh.position.set(off * Lx, ceilY + 0.02, 0);
      } else {
        sMesh.position.set(0, ceilY + 0.02, off * Lz);
      }
      this.root.add(sMesh);
    }

    // 7. Subtle Floor-Edge Airflow Direction Chevrons (never floating in front of the model!)
    const arrowGroup = new THREE.Group();
    const arrowMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.68
    });
    const coneLen = Math.min(Lx, Ly, Lz) * 0.055;
    const shaftLen = coneLen * 1.8;
    const dirVec = inletDir === '-x' ? new THREE.Vector3(-1, 0, 0)
      : (inletDir === '+z' ? new THREE.Vector3(0, 0, 1)
        : (inletDir === '-z' ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(1, 0, 0)));
    const qRot = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirVec);

    for (const u of [-0.26, 0, 0.26]) {
      const g = new THREE.Group();
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(coneLen * 0.12, coneLen * 0.12, shaftLen, 8), arrowMat);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(coneLen * 0.34, coneLen, 10), arrowMat);
      cone.position.y = shaftLen * 0.5 + coneLen * 0.5;
      g.add(shaft, cone);
      g.quaternion.copy(qRot);
      if (!flowZ) {
        g.position.set((inletDir === '+x' ? -Lx * 0.5 - shaftLen : Lx * 0.5 + shaftLen), floorY + 0.08, u * Lz);
      } else {
        g.position.set(u * Lx, floorY + 0.08, (inletDir === '+z' ? -Lz * 0.5 - shaftLen : Lz * 0.5 + shaftLen));
      }
      arrowGroup.add(g);
    }
    this.root.add(arrowGroup);

    // 8. Optional Sleek Aerodynamic Floor Pylon Mount (offset slightly off z=0 so centerline slice never Z-fights!)
    this.stingGroup = new THREE.Group();
    if (this.showSting && !this.movingGround) {
      const pylonMat = new THREE.MeshStandardMaterial({ color: 0x2a313c, roughness: 0.34, metalness: 0.78 });
      const pylonH = Math.max(0.2, Ly * 0.42);
      const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.042, pylonH, 12), pylonMat);
      pylon.scale.set(2.2, 1.0, 0.55); // streamlined airfoil strut section
      pylon.position.set(0, floorY + pylonH * 0.5, -0.08);
      pylon.castShadow = true;
      this.stingGroup.add(pylon);
    }
    this.root.add(this.stingGroup);
  }

  setYawAngle(yawDeg) {
    if (this.turntableMesh) {
      this.turntableMesh.rotation.z = -(yawDeg * Math.PI) / 180;
    }
  }

  setStingVisible(visible) {
    if (this.stingGroup) this.stingGroup.visible = !!visible && !this.movingGround;
  }

  update(dt, airspeedMs = 15, isRunning = false) {
    if (this.movingGround && this.beltTex && isRunning) {
      const dir = (this.inletDir === '-x' || this.inletDir === '-z') ? -1 : 1;
      this.beltScroll = (this.beltScroll - dir * airspeedMs * dt * 0.22) % 1;
      this.beltTex.offset.x = this.beltScroll;
    }
  }

  dispose() {
    this._clearGroup(this.root);
    this.honeycombTex.dispose();
    this.turntableTex.dispose();
    this.beltTex.dispose();
    if (this.floorGridTex) this.floorGridTex.dispose();
  }
}
