import { CONFIG, oppositeTeam, vecToYaw } from './config.js';
import { hasLineOfSight } from './arena.js';

export class BotController {
  constructor() {
    this.mem = new Map(); // botId -> { lastX, lastZ, stuckT, dodgeDir, strafeDir, strafeT }
  }

  _getMem(id) {
    if (!this.mem.has(id)) {
      this.mem.set(id, {
        lastX: 0, lastZ: 0, stuckT: 0,
        dodgeDir: Math.random() > 0.5 ? 1 : -1,
        strafeDir: Math.random() > 0.5 ? 1 : -1,
        strafeT: 1.5,
      });
    }
    return this.mem.get(id);
  }

  computeInput(bot, slotIdx, state, arena, ollamaOrders, dt) {
    if (!bot.alive) {
      return { moveX: 0, moveY: 0, yaw: bot.yaw, pitch: 0, jump: false, sprint: false, fire: false };
    }

    const mem = this._getMem(bot.id);
    mem.strafeT -= dt;
    if (mem.strafeT <= 0) {
      mem.strafeT = 1.0 + Math.random() * 1.4;
      mem.strafeDir = -mem.strafeDir;
    }

    const ownTeam = bot.team;
    const enemyTeam = oppositeTeam(ownTeam);
    const ownFlag = state.flags[ownTeam];
    const enemyFlag = state.flags[enemyTeam];
    const carryingEnemy = enemyFlag.carrierId === bot.id;

    // 1. Tactical role (Ollama order if available, otherwise balanced JS fallback)
    const fallbackRoles = ['defend', 'capture', 'flank', 'attack'];
    const order = ollamaOrders.get(bot.id) || {
      role: fallbackRoles[slotIdx % fallbackRoles.length],
      target: slotIdx % 2 === 0 ? 'west_flank' : 'east_flank',
    };

    // 2. Pick navigation destination
    let tx = 0;
    let tz = 0;
    if (carryingEnemy) {
      tx = arena.flagZones[ownTeam].x;
      tz = arena.flagZones[ownTeam].z;
    } else if (ownFlag.state === 'dropped') {
      tx = ownFlag.x;
      tz = ownFlag.z;
    } else if (enemyFlag.state === 'dropped' && Math.hypot(enemyFlag.x - bot.x, enemyFlag.z - bot.z) < 28) {
      tx = enemyFlag.x;
      tz = enemyFlag.z;
    } else if (order.role === 'defend') {
      const fz = arena.flagZones[ownTeam];
      tx = fz.x + Math.sin(performance.now() * 0.0008 + slotIdx) * 8;
      tz = fz.z + (ownTeam === 'red' ? 9 : -9);
    } else if (order.role === 'capture') {
      tx = enemyFlag.state === 'home' ? arena.flagZones[enemyTeam].x : enemyFlag.x;
      tz = enemyFlag.state === 'home' ? arena.flagZones[enemyTeam].z : enemyFlag.z;
    } else if (order.role === 'escort' && enemyFlag.carrierId) {
      const ally = state.players.get(enemyFlag.carrierId);
      tx = ally ? ally.x + 3 : 0;
      tz = ally ? ally.z : 0;
    } else {
      const wp = arena.waypoints[order.target] || arena.waypoints.mid;
      const dWp = Math.hypot(wp.x - bot.x, wp.z - bot.z);
      if (dWp < 9 && order.role === 'flank') {
        tx = arena.flagZones[enemyTeam].x;
        tz = arena.flagZones[enemyTeam].z;
      } else {
        tx = wp.x;
        tz = wp.z;
      }
    }

    // 3. Nearest visible enemy check
    let bestEnemy = null;
    let bestDist = 38;
    for (const other of state.players.values()) {
      if (!other.alive || other.team === ownTeam) continue;
      const d = Math.hypot(other.x - bot.x, other.z - bot.z);
      if (d < bestDist && hasLineOfSight(bot.x, bot.z, other.x, other.z, arena.colliders)) {
        bestDist = d;
        bestEnemy = other;
      }
    }

    // 4. Stuck detection + obstacle dodge
    const moved = Math.hypot(bot.x - mem.lastX, bot.z - mem.lastZ);
    mem.lastX = bot.x;
    mem.lastZ = bot.z;
    let jump = false;
    if (moved < 0.04) {
      mem.stuckT += dt;
      if (mem.stuckT > 0.35) {
        jump = true;
        mem.dodgeDir = -mem.dodgeDir;
        mem.stuckT = 0;
      }
    } else {
      mem.stuckT = Math.max(0, mem.stuckT - dt * 2);
    }

    // 5. Compute movement & aim
    const toTargetX = tx - bot.x;
    const toTargetZ = tz - bot.z;
    const moveYaw = vecToYaw(toTargetX, toTargetZ);

    let yaw = moveYaw;
    let pitch = 0;
    let fire = false;
    let moveX = mem.stuckT > 0.15 ? mem.dodgeDir : 0;
    let moveY = 1;
    let sprint = carryingEnemy || Math.hypot(toTargetX, toTargetZ) > 14;

    if (bestEnemy) {
      const lead = bestDist / CONFIG.BOLT_SPEED;
      const aimX = bestEnemy.x + bestEnemy.vx * lead * 0.55 - bot.x;
      const aimZ = bestEnemy.z + bestEnemy.vz * lead * 0.55 - bot.z;
      const aimY = bestEnemy.y - bot.y;
      const jitter = Math.sin(performance.now() * 0.004 + slotIdx * 3) * 0.055;
      yaw = vecToYaw(aimX, aimZ) + jitter;
      pitch = Math.atan2(aimY, Math.max(1, bestDist)) * 0.7;
      fire = true;
      moveX = mem.strafeDir * 0.85;
      moveY = carryingEnemy ? 0.9 : bestDist > 16 ? 0.75 : -0.25;
      sprint = carryingEnemy;
    }

    return { moveX, moveY, yaw, pitch, jump, sprint, fire };
  }
}
