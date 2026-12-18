import * as THREE from 'three';
import { CONFIG } from './config.js';

function createFloorTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#11192e';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = 'rgba(130, 170, 255, 0.18)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 252);
  ctx.strokeStyle = 'rgba(130, 170, 255, 0.07)';
  ctx.lineWidth = 2;
  for (let i = 64; i < 256; i += 64) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 256); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(256, i); ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 28);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildArena(scene) {
  scene.background = new THREE.Color(0x0c1326);
  scene.fog = new THREE.FogExp2(0x0c1326, 0.0085);

  const hemi = new THREE.HemisphereLight(0xaecbff, 0x1c2540, 1.05);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffffff, 1.55);
  sun.position.set(28, 52, 24);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 160;
  const d = 66;
  sun.shadow.camera.left = -d;
  sun.shadow.camera.right = d;
  sun.shadow.camera.top = d;
  sun.shadow.camera.bottom = -d;
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  const floorMat = new THREE.MeshStandardMaterial({
    map: createFloorTexture(),
    roughness: 0.78,
    metalness: 0.14,
  });
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(CONFIG.ARENA_HALF_W * 2, CONFIG.ARENA_HALF_L * 2),
    floorMat
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // Subtle midline stripe & team territory glows
  const midStripe = new THREE.Mesh(
    new THREE.PlaneGeometry(CONFIG.ARENA_HALF_W * 2, 0.7),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 })
  );
  midStripe.rotation.x = -Math.PI / 2;
  midStripe.position.y = 0.02;
  scene.add(midStripe);

  for (const team of ['red', 'blue']) {
    const zSign = team === 'red' ? -1 : 1;
    const tint = new THREE.Mesh(
      new THREE.PlaneGeometry(CONFIG.ARENA_HALF_W * 2, 16),
      new THREE.MeshBasicMaterial({
        color: CONFIG.COLORS[team],
        transparent: true,
        opacity: 0.12,
      })
    );
    tint.rotation.x = -Math.PI / 2;
    tint.position.set(0, 0.015, zSign * 44);
    scene.add(tint);
  }

  const colliders = [];
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x223052, roughness: 0.65, metalness: 0.25 });
  const redMat = new THREE.MeshStandardMaterial({ color: 0x5c1f30, emissive: 0xff3b5c, emissiveIntensity: 0.18, roughness: 0.55 });
  const blueMat = new THREE.MeshStandardMaterial({ color: 0x1a3963, emissive: 0x2997ff, emissiveIntensity: 0.18, roughness: 0.55 });
  const coverMat = new THREE.MeshStandardMaterial({ color: 0x33456e, roughness: 0.6, metalness: 0.2 });

  function addBox(x, y, z, w, h, l, mat = coverMat, castShadow = true) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), mat);
    mesh.position.set(x, y + h / 2, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    scene.add(mesh);
    colliders.push({
      minX: x - w / 2,
      maxX: x + w / 2,
      minZ: z - l / 2,
      maxZ: z + l / 2,
      minY: y,
      maxY: y + h,
      height: h,
    });
    return mesh;
  }

  const hw = CONFIG.ARENA_HALF_W;
  const hl = CONFIG.ARENA_HALF_L;
  const wh = CONFIG.WALL_H;

  // Perimeter walls
  addBox(0, 0, -hl - 1, hw * 2 + 4, wh, 2, redMat, false);
  addBox(0, 0, hl + 1, hw * 2 + 4, wh, 2, blueMat, false);
  addBox(-hw - 1, 0, 0, 2, wh, hl * 2 + 4, wallMat, false);
  addBox(hw + 1, 0, 0, 2, wh, hl * 2 + 4, wallMat, false);

  // Center raised platform & ring cover (players can jump onto low boxes!)
  addBox(0, 0, 0, 8, 1.4, 8, coverMat);
  addBox(0, 1.4, 0, 2.8, 3.6, 2.8, wallMat);

  // Symmetrical mid-lane & base bunker walls
  for (const s of [-1, 1]) {
    const baseMat = s < 0 ? redMat : blueMat;
    // Front shield wall protecting base lane (with wide left/right flanks)
    addBox(0, 0, s * 32, 14, 3.2, 1.8, baseMat);
    // Side bunker walls creating a courtyard around each flag
    addBox(-14, 0, s * 42, 1.8, 3.6, 12, baseMat);
    addBox(14, 0, s * 42, 1.8, 3.6, 12, baseMat);
    // Mid-field angled lane blocks
    addBox(-18, 0, s * 16, 7.5, 2.8, 2.2, coverMat);
    addBox(18, 0, s * 16, 7.5, 2.8, 2.2, coverMat);
    addBox(-29, 0, s * 6, 2.6, 4.0, 9, wallMat);
    addBox(29, 0, s * 6, 2.6, 4.0, 9, wallMat);
    // Low climbable crates
    addBox(-8, 0, s * 10, 3.6, 1.35, 3.6, coverMat);
    addBox(8, 0, s * 10, 3.6, 1.35, 3.6, coverMat);
  }

  // glowing side pillars for landmark readability
  for (const s of [-1, 1]) {
    const col = s < 0 ? CONFIG.COLORS.red : CONFIG.COLORS.blue;
    for (const px of [-hw + 1.5, hw - 1.5]) {
      const pillar = new THREE.Mesh(
        new THREE.BoxGeometry(0.6, 9, 0.6),
        new THREE.MeshBasicMaterial({ color: col })
      );
      pillar.position.set(px, 4.5, s * 40);
      scene.add(pillar);
    }
  }

  // Jump pads (4 symmetric launchers)
  const jumpPads = [];
  const padCoords = [
    [-22, -26], [22, -26],
    [-22, 26], [22, 26],
  ];
  for (const [px, pz] of padCoords) {
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(2.1, 2.3, 0.25, 24),
      new THREE.MeshStandardMaterial({
        color: 0x1b2b4a,
        emissive: 0x38e59d,
        emissiveIntensity: 0.9,
      })
    );
    ring.position.set(px, 0.12, pz);
    scene.add(ring);

    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(1.75, 0.1, 10, 28),
      new THREE.MeshBasicMaterial({ color: 0x38e59d })
    );
    halo.rotation.x = Math.PI / 2;
    halo.position.set(px, 0.3, pz);
    scene.add(halo);

    jumpPads.push({ x: px, z: pz, radius: 2.3, boostY: CONFIG.PAD_BOOST_Y, halo });
  }

  const flagZones = {
    red: { x: 0, y: 0, z: -45 },
    blue: { x: 0, y: 0, z: 45 },
  };

  for (const team of ['red', 'blue']) {
    const fz = flagZones[team];
    const baseRing = new THREE.Mesh(
      new THREE.RingGeometry(2.0, 2.6, 32),
      new THREE.MeshBasicMaterial({ color: CONFIG.COLORS[team], side: THREE.DoubleSide })
    );
    baseRing.rotation.x = -Math.PI / 2;
    baseRing.position.set(fz.x, 0.04, fz.z);
    scene.add(baseRing);
  }

  const spawnPoints = {
    red: [
      { x: -8, z: -50, yaw: Math.PI },
      { x: 8, z: -50, yaw: Math.PI },
      { x: -18, z: -48, yaw: Math.PI },
      { x: 18, z: -48, yaw: Math.PI },
    ],
    blue: [
      { x: -8, z: 50, yaw: 0 },
      { x: 8, z: 50, yaw: 0 },
      { x: -18, z: 48, yaw: 0 },
      { x: 18, z: 48, yaw: 0 },
    ],
  };

  const waypoints = {
    red_base: { x: 0, z: -45 },
    blue_base: { x: 0, z: 45 },
    mid: { x: 0, z: 0 },
    west_flank: { x: -34, z: 0 },
    east_flank: { x: 34, z: 0 },
  };

  return { colliders, jumpPads, flagZones, spawnPoints, waypoints };
}

// Fast 2D segment-vs-AABB test for bot line-of-sight checks
export function hasLineOfSight(ax, az, bx, bz, colliders, minHeight = 1.6) {
  const dx = bx - ax;
  const dz = bz - az;
  const steps = Math.max(4, Math.ceil(Math.hypot(dx, dz) / 1.4));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const px = ax + dx * t;
    const pz = az + dz * t;
    for (const c of colliders) {
      if (c.maxY < minHeight) continue;
      if (px >= c.minX && px <= c.maxX && pz >= c.minZ && pz <= c.maxZ) {
        return false;
      }
    }
  }
  return true;
}
