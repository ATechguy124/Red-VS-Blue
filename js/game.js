import * as THREE from 'three';
import { CONFIG, clamp, oppositeTeam, yawToForward } from './config.js';
import { buildArena, hasLineOfSight } from './arena.js';
import { PlayerVisual, FlagVisual, ParticleSystem, createBoltMesh } from './entities.js';
import { SoundFX } from './audio.js';
import { InputManager } from './controls.js';
import { BotController } from './bots.js';
import { OllamaCommander } from './ollama.js';
import { NetworkManager } from './network.js';
import { UIManager } from './ui.js';

const BOT_NAMES = ['Nova', 'Byte', 'Echo', 'Pulse', 'Vex', 'Kilo', 'Zeta', 'Orbit'];

export class PulseArenaGame {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // r186+ soft shadow standard

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 220);
    this.camera.rotation.order = 'YXZ';

    this.arena = buildArena(this.scene);
    this.particles = new ParticleSystem(this.scene);
    this.sfx = new SoundFX();
    this.input = new InputManager(this.canvas);
    this.bots = new BotController();
    this.ollama = new OllamaCommander();
    this.net = new NetworkManager();
    this.ui = new UIManager();

    this.flagVisuals = {
      red: new FlagVisual('red'),
      blue: new FlagVisual('blue'),
    };
    this.scene.add(this.flagVisuals.red.group, this.flagVisuals.blue.group);

    this.playerVisuals = new Map(); // id -> PlayerVisual
    this.boltMeshes = new Map();    // id -> Mesh

    this.active = false;
    this.paused = false;
    this.teamSize = 3;
    this.localId = 'local';
    this.localTeamPref = 'auto';
    this.localName = 'Player';
    this.nextBoltId = 1;
    this.netAccum = 0;
    this.remoteInputs = new Map();

    this.state = this._freshState();
    this._bindResize();
    this._bindNetworkEvents();
    this.ui.setTouchVisible(this.input.touchEnabled);
  }

  _freshState() {
    return {
      score: { red: 0, blue: 0 },
      timeLeft: CONFIG.MATCH_SECONDS,
      over: false,
      flags: {
        red: { team: 'red', state: 'home', carrierId: null, x: this.arena.flagZones.red.x, y: 0, z: this.arena.flagZones.red.z },
        blue: { team: 'blue', state: 'home', carrierId: null, x: this.arena.flagZones.blue.x, y: 0, z: this.arena.flagZones.blue.z },
      },
      players: new Map(),
      bolts: [],
    };
  }

  _bindResize() {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });
  }

  _bindNetworkEvents() {
    this.net.on('hostMessage', (peerId, msg) => {
      if (!msg) return;
      if (msg.t === 'join') {
        this._addRemoteHuman(peerId, msg.name || 'Guest', msg.team || 'auto');
      } else if (msg.t === 'input') {
        this.remoteInputs.set(peerId, msg);
      }
    });

    this.net.on('peerLeft', (peerId) => {
      this.remoteInputs.delete(peerId);
      const p = this.state.players.get(peerId);
      if (p) {
        this._dropFlagIfCarrying(peerId);
        this._removePlayer(peerId);
        this._balanceBots();
        this.ui.pushFeed(`${p.name} left — bot stepped in`);
      }
    });

    this.net.on('clientMessage', (msg) => {
      if (!msg) return;
      if (msg.t === 'welcome') {
        this.localId = msg.youId;
        this.ui.setRoomBadge(`ROOM ${this.net.roomCode}`);
      } else if (msg.t === 'state') {
        this._applyHostSnapshot(msg);
      } else if (msg.t === 'event') {
        this._handleEvent(msg);
      }
    });

    this.net.on('hostDisconnected', () => {
      this.leaveToLobby('Host disconnected.');
    });
  }

  _spawnCoords(team, idx = 0) {
    const arr = this.arena.spawnPoints[team];
    return arr[idx % arr.length];
  }

  _makePlayer(id, name, team, isBot) {
    const sp = this._spawnCoords(team, this.state.players.size);
    return {
      id, name, team, isBot,
      x: sp.x, y: 0, z: sp.z,
      vx: 0, vy: 0, vz: 0,
      yaw: sp.yaw, pitch: 0,
      grounded: true,
      shield: CONFIG.MAX_SHIELD,
      alive: true,
      respawnTimer: 0,
      cooldown: 0,
      lastHitAt: -10,
      tags: 0, captures: 0, returns: 0,
    };
  }

  _clearVisuals() {
    for (const v of this.playerVisuals.values()) this.scene.remove(v.group);
    this.playerVisuals.clear();
    for (const m of this.boltMeshes.values()) this.scene.remove(m);
    this.boltMeshes.clear();
  }

  _ensurePlayerVisual(p) {
    if (!this.playerVisuals.has(p.id)) {
      const pv = new PlayerVisual(p.team, p.name, p.id === this.localId);
      this.playerVisuals.set(p.id, pv);
      this.scene.add(pv.group);
    }
  }

  _removePlayer(id) {
    this.state.players.delete(id);
    const pv = this.playerVisuals.get(id);
    if (pv) {
      this.scene.remove(pv.group);
      this.playerVisuals.delete(id);
    }
  }

  _pickTeam(pref) {
    if (pref === 'red' || pref === 'blue') return pref;
    let r = 0, b = 0;
    for (const p of this.state.players.values()) {
      if (!p.isBot) p.team === 'red' ? r++ : b++;
    }
    return r <= b ? 'red' : 'blue';
  }

  _addRemoteHuman(peerId, name, pref) {
    const team = this._pickTeam(pref);
    // Replace one bot on that team if team is already full
    const botToReplace = [...this.state.players.values()].find((p) => p.isBot && p.team === team);
    if (botToReplace) this._removePlayer(botToReplace.id);

    const p = this._makePlayer(peerId, name, team, false);
    this.state.players.set(peerId, p);
    this._ensurePlayerVisual(p);

    const conn = this.net.clients.get(peerId);
    if (conn && conn.open) conn.send({ t: 'welcome', youId: peerId });
    this._balanceBots();
    this._emitEvent({ kind: 'feed', text: `${name} joined ${team.toUpperCase()}`, cls: team });
  }

  _balanceBots() {
    for (const team of ['red', 'blue']) {
      let count = 0;
      const bots = [];
      for (const p of this.state.players.values()) {
        if (p.team === team) {
          count++;
          if (p.isBot) bots.push(p);
        }
      }
      while (count > this.teamSize && bots.length > 0) {
        const b = bots.pop();
        this._removePlayer(b.id);
        count--;
      }
      let idx = 0;
      while (count < this.teamSize) {
        const id = `bot_${team}_${Date.now()}_${idx++}`;
        const nm = BOT_NAMES[(this.state.players.size + idx) % BOT_NAMES.length];
        const b = this._makePlayer(id, nm, team, true);
        this.state.players.set(id, b);
        this._ensurePlayerVisual(b);
        count++;
      }
    }
  }

  async startMatch({ mode, name, teamPref, teamSize, roomCode, ollamaCfg }) {
    this.sfx.unlock();
    this.ollama.configure(ollamaCfg);
    this.localName = (name || 'Player').trim().slice(0, 16) || 'Player';
    this.localTeamPref = teamPref || 'auto';
    this.teamSize = Math.max(2, Math.min(4, Number(teamSize) || 3));

    this._clearVisuals();
    this.state = this._freshState();
    this.remoteInputs.clear();
    this.paused = false;

    if (mode === 'solo') {
      this.net.close();
      this.localId = 'host_player';
      this.ui.setRoomBadge('SOLO');
      this._initLocalHostMatch();
    } else if (mode === 'host') {
      this.localId = 'host_player';
      await this.net.host(roomCode);
      this.ui.setRoomBadge(`ROOM ${roomCode}`);
      this._initLocalHostMatch();
    } else if (mode === 'client') {
      const id = await this.net.join(roomCode, { name: this.localName, team: this.localTeamPref });
      this.localId = id;
      this.ui.setRoomBadge(`ROOM ${roomCode}`);
    }

    this.active = true;
    this.ui.showLobby(false);
    this.ui.showEnd(false);
    this.ui.showPause(false);
    this.ui.showHud(true);

    if (this.ollama.enabled && this.net.mode !== 'client') {
      this.ollama.checkHealth().then((res) => {
        this.ui.setAIStatus(res.ok, this.ollama.model);
      });
    } else {
      this.ui.setAIStatus(false, this.ollama.model);
    }
  }

  _initLocalHostMatch() {
    const team = this._pickTeam(this.localTeamPref);
    const localP = this._makePlayer(this.localId, this.localName, team, false);
    this.state.players.set(localP.id, localP);
    this._ensurePlayerVisual(localP);
    this.input.setLook(localP.yaw, 0);
    this._balanceBots();
    this.ui.pushFeed(`Match live — first to ${CONFIG.SCORE_TO_WIN} captures!`, 'gold');
  }

  rematch() {
    if (this.net.mode === 'client') return;
    this.state.score = { red: 0, blue: 0 };
    this.state.timeLeft = CONFIG.MATCH_SECONDS;
    this.state.over = false;
    this.state.bolts = [];
    for (const m of this.boltMeshes.values()) this.scene.remove(m);
    this.boltMeshes.clear();
    for (const team of ['red', 'blue']) {
      const f = this.state.flags[team];
      f.state = 'home'; f.carrierId = null;
      f.x = this.arena.flagZones[team].x; f.y = 0; f.z = this.arena.flagZones[team].z;
    }
    let idx = 0;
    for (const p of this.state.players.values()) {
      const sp = this._spawnCoords(p.team, idx++);
      Object.assign(p, {
        x: sp.x, y: 0, z: sp.z, vx: 0, vy: 0, vz: 0,
        yaw: sp.yaw, pitch: 0, shield: CONFIG.MAX_SHIELD,
        alive: true, respawnTimer: 0, tags: 0, captures: 0, returns: 0,
      });
      if (p.id === this.localId) this.input.setLook(p.yaw, 0);
    }
    this.ui.showEnd(false);
    this._emitEvent({ kind: 'rematch' });
  }

  leaveToLobby(statusMsg = '') {
    this.active = false;
    this.paused = false;
    if (document.pointerLockElement) document.exitPointerLock?.();
    this.net.close();
    this._clearVisuals();
    this.ui.showHud(false);
    this.ui.showPause(false);
    this.ui.showEnd(false);
    this.ui.showLobby(true);
    if (statusMsg) document.getElementById('lobby-status').textContent = statusMsg;
  }

  _emitEvent(ev) {
    this._handleEvent(ev);
    if (this.net.mode === 'host') this.net.broadcast({ t: 'event', ...ev });
  }

  _handleEvent(ev) {
    if (ev.kind === 'feed') this.ui.pushFeed(ev.text, ev.cls);
    else if (ev.kind === 'callout') this.ui.showCallout(ev.text);
    else if (ev.kind === 'sfx') {
      if (ev.name === 'flag') this.sfx.playFlag(ev.sub);
      else if (ev.name === 'tag') this.sfx.playTag();
    } else if (ev.kind === 'hit') {
      this.particles.burst(ev.x, ev.y, ev.z, CONFIG.COLORS[ev.colorTeam] || 0xffd166, ev.count || 10);
      if (ev.targetId === this.localId) {
        this.ui.flashHit();
        this.sfx.playHit(true);
      } else if (ev.shooterId === this.localId) {
        this.ui.flashHitMarker();
        this.sfx.playHit(false);
      }
    } else if (ev.kind === 'end') {
      this.state.over = true;
      if (document.pointerLockElement) document.exitPointerLock?.();
      this.ui.showEndScreen(ev.winner, this.state);
    } else if (ev.kind === 'rematch') {
      this.state.over = false;
      this.ui.showEnd(false);
    }
  }

  _dropFlagIfCarrying(playerId) {
    for (const team of ['red', 'blue']) {
      const f = this.state.flags[team];
      if (f.carrierId === playerId) {
        const carrier = this.state.players.get(playerId);
        f.carrierId = null;
        f.state = 'dropped';
        if (carrier) { f.x = carrier.x; f.y = 0; f.z = carrier.z; }
        this._emitEvent({ kind: 'sfx', name: 'flag', sub: 'drop' });
        this._emitEvent({ kind: 'feed', text: `${team.toUpperCase()} flag dropped!`, cls: 'gold' });
      }
    }
  }

  _aimedAtEnemy(player) {
    const fwd = yawToForward(player.yaw);
    for (const o of this.state.players.values()) {
      if (!o.alive || o.team === player.team) continue;
      const dx = o.x - player.x;
      const dz = o.z - player.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 44 || dist < 1) continue;
      const dot = (dx * fwd.x + dz * fwd.z) / dist;
      if (dot > 0.992 && hasLineOfSight(player.x, player.z, o.x, o.z, this.arena.colliders)) {
        return true;
      }
    }
    return false;
  }

  _stepPlayer(p, inp, dt, nowSec) {
    if (!p.alive) {
      p.respawnTimer -= dt;
      if (p.respawnTimer <= 0) {
        const sp = this._spawnCoords(p.team, Math.floor(Math.random() * 4));
        p.x = sp.x; p.y = 0; p.z = sp.z;
        p.vx = p.vy = p.vz = 0;
        p.shield = CONFIG.MAX_SHIELD;
        p.alive = true;
      }
      return;
    }

    p.yaw = inp.yaw ?? p.yaw;
    p.pitch = clamp(inp.pitch ?? p.pitch, -1.15, 1.15);
    p.cooldown = Math.max(0, p.cooldown - dt);

    // Shield regen
    if (nowSec - p.lastHitAt > CONFIG.SHIELD_REGEN_DELAY && p.shield < CONFIG.MAX_SHIELD) {
      p.shield = Math.min(CONFIG.MAX_SHIELD, p.shield + CONFIG.SHIELD_REGEN_RATE * dt);
    }

    const fwd = yawToForward(p.yaw);
    const rightX = Math.cos(p.yaw);
    const rightZ = -Math.sin(p.yaw);
    const speed = CONFIG.MOVE_SPEED * (inp.sprint ? CONFIG.SPRINT_MULT : 1);

    p.vx = (fwd.x * (inp.moveY || 0) + rightX * (inp.moveX || 0)) * speed;
    p.vz = (fwd.z * (inp.moveY || 0) + rightZ * (inp.moveX || 0)) * speed;

    if (inp.jump && p.grounded) {
      p.vy = CONFIG.JUMP_VEL;
      p.grounded = false;
      if (p.id === this.localId) this.sfx.playJump(false);
    }
    p.vy -= CONFIG.GRAVITY * dt;

    // Horizontal slide collision (X then Z)
    const r = CONFIG.PLAYER_RADIUS;
    const prevY = p.y;
    p.x += p.vx * dt;
    for (const c of this.arena.colliders) {
      if (p.y >= c.maxY - 0.1 || p.y + CONFIG.PLAYER_HEIGHT <= c.minY) continue;
      if (p.x + r > c.minX && p.x - r < c.maxX && p.z + r > c.minZ && p.z - r < c.maxZ) {
        if (p.vx > 0) p.x = c.minX - r;
        else if (p.vx < 0) p.x = c.maxX + r;
      }
    }
    p.z += p.vz * dt;
    for (const c of this.arena.colliders) {
      if (p.y >= c.maxY - 0.1 || p.y + CONFIG.PLAYER_HEIGHT <= c.minY) continue;
      if (p.x + r > c.minX && p.x - r < c.maxX && p.z + r > c.minZ && p.z - r < c.maxZ) {
        if (p.vz > 0) p.z = c.minZ - r;
        else if (p.vz < 0) p.z = c.maxZ + r;
      }
    }

    // Vertical floor / crate landing
    p.y += p.vy * dt;
    let groundY = 0;
    for (const c of this.arena.colliders) {
      if (p.x + r * 0.7 > c.minX && p.x - r * 0.7 < c.maxX && p.z + r * 0.7 > c.minZ && p.z - r * 0.7 < c.maxZ) {
        if (prevY >= c.maxY - 0.4 && c.maxY > groundY) groundY = c.maxY;
      }
    }
    if (p.y <= groundY) {
      p.y = groundY;
      p.vy = 0;
      p.grounded = true;
    } else {
      p.grounded = false;
    }

    // Jump pads
    for (const pad of this.arena.jumpPads) {
      if (Math.hypot(p.x - pad.x, p.z - pad.z) < pad.radius && p.y < 0.8) {
        p.vy = pad.boostY;
        p.grounded = false;
        if (p.id === this.localId) this.sfx.playJump(true);
      }
    }

    // Shooting
    const wantsFire = inp.fire || (inp.autoFire && this._aimedAtEnemy(p));
    if (wantsFire && p.cooldown <= 0) {
      p.cooldown = CONFIG.FIRE_COOLDOWN;
      const cosP = Math.cos(p.pitch);
      const dx = fwd.x * cosP;
      const dy = Math.sin(p.pitch);
      const dz = fwd.z * cosP;
      const bolt = {
        id: this.nextBoltId++,
        ownerId: p.id,
        team: p.team,
        x: p.x + dx * 1.0,
        y: p.y + CONFIG.EYE_HEIGHT - 0.15 + dy * 0.6,
        z: p.z + dz * 1.0,
        vx: dx * CONFIG.BOLT_SPEED,
        vy: dy * CONFIG.BOLT_SPEED,
        vz: dz * CONFIG.BOLT_SPEED,
        life: CONFIG.BOLT_LIFE,
      };
      this.state.bolts.push(bolt);
      if (p.id === this.localId || Math.hypot(p.x - this.camera.position.x, p.z - this.camera.position.z) < 26) {
        this.sfx.playLaser(p.id === this.localId);
      }
    }
  }

  _stepBolts(dt, nowSec) {
    for (let i = this.state.bolts.length - 1; i >= 0; i--) {
      const b = this.state.bolts[i];
      b.life -= dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;

      let remove = b.life <= 0 || b.y < 0.1;
      if (!remove) {
        for (const c of this.arena.colliders) {
          if (b.x > c.minX && b.x < c.maxX && b.z > c.minZ && b.z < c.maxZ && b.y > c.minY && b.y < c.maxY) {
            this.particles.burst(b.x, b.y, b.z, CONFIG.COLORS[b.team], 5);
            remove = true;
            break;
          }
        }
      }

      if (!remove) {
        for (const p of this.state.players.values()) {
          if (!p.alive || p.team === b.team || p.id === b.ownerId) continue;
          const hitXZ = Math.hypot(b.x - p.x, b.z - p.z) < CONFIG.PLAYER_RADIUS + 0.38;
          const hitY = b.y >= p.y && b.y <= p.y + CONFIG.PLAYER_HEIGHT + 0.15;
          if (hitXZ && hitY) {
            p.shield -= CONFIG.BOLT_DAMAGE;
            p.lastHitAt = nowSec;
            this._emitEvent({
              kind: 'hit', targetId: p.id, shooterId: b.ownerId,
              x: b.x, y: b.y, z: b.z, colorTeam: b.team, count: p.shield <= 0 ? 18 : 7,
            });
            if (p.shield <= 0) {
              p.alive = false;
              p.respawnTimer = CONFIG.RESPAWN_TIME;
              const shooter = this.state.players.get(b.ownerId);
              if (shooter) shooter.tags += 1;
              this._dropFlagIfCarrying(p.id);
              this._emitEvent({ kind: 'sfx', name: 'tag' });
              this._emitEvent({
                kind: 'feed',
                text: `${shooter ? shooter.name : 'Blaster'} tagged ${p.name}!`,
                cls: b.team,
              });
            }
            remove = true;
            break;
          }
        }
      }

      if (remove) this.state.bolts.splice(i, 1);
    }
  }

  _stepFlags() {
    for (const flagTeam of ['red', 'blue']) {
      const f = this.state.flags[flagTeam];
      const home = this.arena.flagZones[flagTeam];

      if (f.carrierId) {
        const c = this.state.players.get(f.carrierId);
        if (!c || !c.alive) {
          this._dropFlagIfCarrying(f.carrierId);
          continue;
        }
        f.x = c.x; f.y = c.y; f.z = c.z;
        const enemyHome = this.arena.flagZones[oppositeTeam(flagTeam)];
        const ownHomeFlag = this.state.flags[oppositeTeam(flagTeam)];
        if (
          Math.hypot(c.x - enemyHome.x, c.z - enemyHome.z) < CONFIG.FLAG_CAPTURE_DIST &&
          ownHomeFlag.state === 'home'
        ) {
          const scoringTeam = c.team;
          this.state.score[scoringTeam] += 1;
          c.captures += 1;
          f.state = 'home'; f.carrierId = null; f.x = home.x; f.y = 0; f.z = home.z;
          this._emitEvent({ kind: 'sfx', name: 'flag', sub: 'capture' });
          this._emitEvent({
            kind: 'feed',
            text: `${c.name} CAPTURED the ${flagTeam.toUpperCase()} flag!`,
            cls: scoringTeam,
          });
          this.particles.burst(enemyHome.x, 2, enemyHome.z, CONFIG.COLORS[scoringTeam], 28);
          if (this.state.score[scoringTeam] >= CONFIG.SCORE_TO_WIN) {
            this.state.over = true;
            this._emitEvent({ kind: 'end', winner: scoringTeam });
          }
        }
        continue;
      }

      for (const p of this.state.players.values()) {
        if (!p.alive) continue;
        if (Math.hypot(p.x - f.x, p.z - f.z) > CONFIG.FLAG_PICKUP_DIST) continue;
        if (p.team !== flagTeam) {
          f.state = 'taken';
          f.carrierId = p.id;
          this._emitEvent({ kind: 'sfx', name: 'flag', sub: 'pickup' });
          this._emitEvent({ kind: 'feed', text: `${p.name} took ${flagTeam.toUpperCase()} flag!`, cls: p.team });
          break;
        } else if (f.state === 'dropped') {
          f.state = 'home'; f.x = home.x; f.y = 0; f.z = home.z;
          p.returns += 1;
          this._emitEvent({ kind: 'sfx', name: 'flag', sub: 'return' });
          this._emitEvent({ kind: 'feed', text: `${p.name} returned ${flagTeam.toUpperCase()} flag!`, cls: flagTeam });
          break;
        }
      }
    }
  }

  _sendHostSnapshot() {
    this.net.broadcast({
      t: 'state',
      score: this.state.score,
      timeLeft: this.state.timeLeft,
      flags: this.state.flags,
      players: [...this.state.players.values()],
      bolts: this.state.bolts,
    });
  }

  _applyHostSnapshot(snap) {
    this.state.score = snap.score;
    this.state.timeLeft = snap.timeLeft;
    this.state.flags = snap.flags;

    const seen = new Set();
    for (const np of snap.players) {
      seen.add(np.id);
      if (!this.state.players.has(np.id)) {
        this.state.players.set(np.id, { ...np });
        this._ensurePlayerVisual(np);
      } else {
        const cur = this.state.players.get(np.id);
        // Smooth position interpolation to avoid jitter between 20 Hz updates
        cur.x += (np.x - cur.x) * 0.45;
        cur.y += (np.y - cur.y) * 0.45;
        cur.z += (np.z - cur.z) * 0.45;
        cur.vx = np.vx; cur.vy = np.vy; cur.vz = np.vz;
        cur.yaw = np.id === this.localId ? this.input.yaw : np.yaw;
        cur.pitch = np.id === this.localId ? this.input.pitch : np.pitch;
        cur.shield = np.shield; cur.alive = np.alive;
        cur.respawnTimer = np.respawnTimer; cur.grounded = np.grounded;
        cur.tags = np.tags; cur.captures = np.captures; cur.returns = np.returns;
      }
    }
    for (const id of [...this.state.players.keys()]) {
      if (!seen.has(id)) this._removePlayer(id);
    }
    this.state.bolts = snap.bolts;
  }

  _syncVisuals(dt, nowSec) {
    for (const p of this.state.players.values()) {
      this._ensurePlayerVisual(p);
      this.playerVisuals.get(p.id).update(p, dt);
    }

    this.flagVisuals.red.update(this.state.flags.red, this.state.players, nowSec);
    this.flagVisuals.blue.update(this.state.flags.blue, this.state.players, nowSec);

    // Sync bolt meshes
    const activeBoltIds = new Set();
    for (const b of this.state.bolts) {
      activeBoltIds.add(b.id);
      let m = this.boltMeshes.get(b.id);
      if (!m) {
        m = createBoltMesh(b.team);
        this.boltMeshes.set(b.id, m);
        this.scene.add(m);
      }
      m.position.set(b.x, b.y, b.z);
      m.lookAt(b.x + b.vx, b.y + b.vy, b.z + b.vz);
    }
    for (const [id, m] of this.boltMeshes.entries()) {
      if (!activeBoltIds.has(id)) {
        this.scene.remove(m);
        this.boltMeshes.delete(id);
      }
    }

    // Spin jump pad rings
    for (const pad of this.arena.jumpPads) {
      pad.halo.position.y = 0.28 + Math.sin(nowSec * 5) * 0.14;
    }

    // First-person camera on local player
    const lp = this.state.players.get(this.localId);
    if (lp) {
      this.camera.position.set(lp.x, lp.y + CONFIG.EYE_HEIGHT, lp.z);
      this.camera.rotation.y = this.input.yaw;
      this.camera.rotation.x = this.input.pitch;
    }
    this.particles.update(dt);
    this.ui.updateHUD(this.state, lp);
    this.ui.drawMinimap(this.state, this.arena, this.localId);
  }

  tick(dt, nowSec) {
    if (!this.active) {
      // Gentle lobby fly-through camera
      const a = nowSec * 0.18;
      this.camera.position.set(Math.sin(a) * 38, 22, Math.cos(a) * 44);
      this.camera.lookAt(0, 2, 0);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (!this.paused && !this.state.over) {
      const localInp = this.input.sample();
      if (this.net.mode === 'client') {
        this.netAccum += dt;
        if (this.netAccum >= 1 / CONFIG.NET_SEND_HZ) {
          this.netAccum = 0;
          this.net.sendToHost({ t: 'input', ...localInp });
        }
      } else {
        this.state.timeLeft = Math.max(0, this.state.timeLeft - dt);
        if (this.state.timeLeft <= 0) {
          this.state.over = true;
          const winner =
            this.state.score.red > this.state.score.blue ? 'red'
            : this.state.score.blue > this.state.score.red ? 'blue' : 'draw';
          this._emitEvent({ kind: 'end', winner });
        }

        // Ask Ollama Tactical Commander asynchronously
        this.ollama.maybeUpdate(
          {
            score: this.state.score,
            timeLeft: this.state.timeLeft,
            flags: this.state.flags,
            players: [...this.state.players.values()],
          },
          (msg) => this._emitEvent({ kind: 'callout', text: msg })
        );
        this.ui.setAIStatus(this.ollama.online && this.ollama.enabled, this.ollama.model);

        let botSlot = 0;
        for (const p of this.state.players.values()) {
          let inp;
          if (p.id === this.localId) inp = localInp;
          else if (p.isBot) inp = this.bots.computeInput(p, botSlot++, this.state, this.arena, this.ollama.orders, dt);
          else inp = this.remoteInputs.get(p.id) || { moveX: 0, moveY: 0, yaw: p.yaw, pitch: p.pitch };
          this._stepPlayer(p, inp, dt, nowSec);
        }
        this._stepBolts(dt, nowSec);
        this._stepFlags();

        if (this.net.mode === 'host') {
          this.netAccum += dt;
          if (this.netAccum >= 1 / CONFIG.NET_SEND_HZ) {
            this.netAccum = 0;
            this._sendHostSnapshot();
          }
        }
      }
    }

    this._syncVisuals(dt, nowSec);
    this.renderer.render(this.scene, this.camera);
  }
}
