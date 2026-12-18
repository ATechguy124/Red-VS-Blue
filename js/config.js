export const CONFIG = {
  // Arena dimensions (Red sits at -Z, Blue sits at +Z)
  ARENA_HALF_W: 42,
  ARENA_HALF_L: 56,
  WALL_H: 6,

  // Player physics & laser-tag combat
  PLAYER_RADIUS: 0.72,
  PLAYER_HEIGHT: 2.0,
  EYE_HEIGHT: 1.62,
  MOVE_SPEED: 11.8,
  SPRINT_MULT: 1.42,
  JUMP_VEL: 11.2,
  GRAVITY: 26.5,
  PAD_BOOST_Y: 19.5,

  // Shield & blaster
  MAX_SHIELD: 100,
  BOLT_DAMAGE: 34,
  BOLT_SPEED: 54,
  BOLT_LIFE: 1.5,
  FIRE_COOLDOWN: 0.24,
  SHIELD_REGEN_DELAY: 3.4,
  SHIELD_REGEN_RATE: 22,
  RESPAWN_TIME: 2.8,

  // Capture the Flag match rules
  SCORE_TO_WIN: 3,
  MATCH_SECONDS: 300,
  FLAG_PICKUP_DIST: 2.4,
  FLAG_CAPTURE_DIST: 2.9,

  // Multiplayer (PeerJS WebRTC)
  ROOM_PREFIX: 'pulse-rvb-v1-',
  NET_SEND_HZ: 20,
  ICE_SERVERS: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],

  // Local Ollama defaults (llama3.2:1b is fast and avoids thinking-mode JSON bugs)
  OLLAMA_URL: 'http://localhost:11434',
  OLLAMA_MODEL: 'llama3.2:1b',
  OLLAMA_THINK_MS: 6500,
  OLLAMA_TIMEOUT_MS: 4500,

  VALID_ROLES: ['capture', 'attack', 'defend', 'flank', 'escort'],
  VALID_TARGETS: ['red_base', 'blue_base', 'mid', 'west_flank', 'east_flank'],

  COLORS: {
    red: 0xff3b5c,
    blue: 0x2997ff,
    gold: 0xffd166,
  },
};

// Shared facing convention across camera, avatars, and bots:
// yaw = 0 faces -Z; increasing yaw turns left (CCW from above).
export function yawToForward(yaw) {
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
}

export function vecToYaw(dx, dz) {
  return Math.atan2(-dx, -dz);
}

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export function oppositeTeam(team) {
  return team === 'red' ? 'blue' : 'red';
}

export function randomRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 5; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}
