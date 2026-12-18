import * as THREE from 'three';
import { CONFIG } from './config.js';

function makeNameplateSprite(name, team) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const spriteMat = new THREE.SpriteMaterial({
    map: new THREE.CanvasTexture(canvas),
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.scale.set(2.3, 0.58, 1);
  sprite.position.y = 2.65;

  function redraw(shield) {
    ctx.clearRect(0, 0, 256, 64);
    ctx.fillStyle = 'rgba(7, 11, 22, 0.72)';
    ctx.fillRect(18, 6, 220, 48);
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = team === 'red' ? '#ff6480' : '#5eb3ff';
    ctx.fillText(name.slice(0, 14), 128, 30);
    // Shield bar
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(48, 39, 160, 8);
    const pct = Math.max(0, Math.min(1, shield / CONFIG.MAX_SHIELD));
    ctx.fillStyle = pct > 0.35 ? '#38e59d' : '#ffd166';
    ctx.fillRect(48, 39, 160 * pct, 8);
    spriteMat.map.needsUpdate = true;
  }

  redraw(CONFIG.MAX_SHIELD);
  return { sprite, redraw };
}

export class PlayerVisual {
  constructor(team, name, isLocal = false) {
    this.isLocal = isLocal;
    this.group = new THREE.Group();
    const color = CONFIG.COLORS[team];
    const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.25 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1b2338, roughness: 0.6 });
    const visorMat = new THREE.MeshBasicMaterial({ color: 0xe6f9ff });

    // Ground ring for clarity
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.62, 0.78, 24),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;
    this.group.add(ring);

    // Legs
    this.legL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.68, 0.3), darkMat);
    this.legR = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.68, 0.3), darkMat);
    this.legL.position.set(-0.2, 0.34, 0);
    this.legR.position.set(0.2, 0.34, 0);
    this.legL.castShadow = this.legR.castShadow = true;
    this.group.add(this.legL, this.legR);

    // Torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.78, 0.46), bodyMat);
    torso.position.y = 1.06;
    torso.castShadow = true;
    this.group.add(torso);

    // Helmet & visor pointing toward -Z (shared facing convention)
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.5, 0.56), bodyMat);
    head.position.y = 1.72;
    head.castShadow = true;
    this.group.add(head);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.18, 0.06), visorMat);
    visor.position.set(0, 1.74, -0.29);
    this.group.add(visor);

    // Pulse blaster
    const blaster = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.76), darkMat);
    blaster.position.set(0.48, 1.1, -0.35);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), new THREE.MeshBasicMaterial({ color }));
    tip.position.set(0.48, 1.1, -0.76);
    this.group.add(blaster, tip);

    this.label = makeNameplateSprite(name, team);
    this.group.add(this.label.sprite);

    this.walkPhase = Math.random() * Math.PI * 2;
    this.lastShield = CONFIG.MAX_SHIELD;
    if (isLocal) this.group.visible = false;
  }

  update(player, dt) {
    if (this.isLocal) {
      this.group.visible = false;
      return;
    }
    this.group.visible = player.alive;
    if (!player.alive) return;
    this.group.position.set(player.x, player.y, player.z);
    this.group.rotation.y = player.yaw;

    const speed = Math.hypot(player.vx, player.vz);
    if (speed > 0.6 && player.grounded) {
      this.walkPhase += dt * speed * 1.15;
      this.legL.rotation.x = Math.sin(this.walkPhase) * 0.55;
      this.legR.rotation.x = -Math.sin(this.walkPhase) * 0.55;
    } else {
      this.legL.rotation.x *= 0.8;
      this.legR.rotation.x *= 0.8;
    }

    if (Math.round(player.shield) !== Math.round(this.lastShield)) {
      this.lastShield = player.shield;
      this.label.redraw(player.shield);
    }
  }
}

export class FlagVisual {
  constructor(team) {
    this.group = new THREE.Group();
    const color = CONFIG.COLORS[team];

    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.07, 4.0, 10),
      new THREE.MeshStandardMaterial({ color: 0xe6eeff, metalness: 0.7, roughness: 0.25 })
    );
    pole.position.y = 2.0;
    this.group.add(pole);

    this.banner = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 0.9, 0.08),
      new THREE.MeshBasicMaterial({ color })
    );
    this.banner.position.set(0.78, 3.35, 0);
    this.group.add(this.banner);

    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.4, 24, 12, 1, true),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.16, side: THREE.DoubleSide })
    );
    beam.position.y = 12;
    this.group.add(beam);
  }

  update(flagState, playersMap, nowSec) {
    if (flagState.carrierId) {
      const c = playersMap.get(flagState.carrierId);
      if (c) {
        this.group.position.set(c.x, c.y + 1.4, c.z);
        this.group.rotation.y = nowSec * 2.2;
        return;
      }
    }
    this.group.position.set(flagState.x, flagState.y + Math.sin(nowSec * 3) * 0.12, flagState.z);
    this.group.rotation.y = Math.sin(nowSec * 1.4) * 0.35;
  }
}

export function createBoltMesh(team) {
  const mat = new THREE.MeshBasicMaterial({ color: CONFIG.COLORS[team] });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 10), mat);
  mesh.scale.set(0.85, 0.85, 2.2);
  return mesh;
}

export class ParticleSystem {
  constructor(scene) {
    this.scene = scene;
    this.particles = [];
    this.geo = new THREE.BoxGeometry(0.22, 0.22, 0.22);
  }

  burst(x, y, z, colorHex, count = 12) {
    const mat = new THREE.MeshBasicMaterial({ color: colorHex });
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.position.set(x, y, z);
      const a = Math.random() * Math.PI * 2;
      const sp = 2.5 + Math.random() * 8.5;
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vx: Math.cos(a) * sp,
        vy: 2 + Math.random() * 7.5,
        vz: Math.sin(a) * sp,
        life: 0.45 + Math.random() * 0.35,
        maxLife: 0.8,
      });
    }
  }

  update(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      p.vy -= 18 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y = Math.max(0.1, p.mesh.position.y + p.vy * dt);
      p.mesh.position.z += p.vz * dt;
      p.mesh.scale.setScalar(Math.max(0.1, p.life / p.maxLife));
    }
  }
}
