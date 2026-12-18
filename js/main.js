import { PulseArenaGame } from './game.js';
import { OllamaCommander } from './ollama.js';
import { randomRoomCode } from './config.js';

const game = new PulseArenaGame();
const tester = new OllamaCommander();
const $ = (id) => document.getElementById(id);

// Pre-fill room code if opened via shared ?room=XXXXX invite link
const params = new URLSearchParams(location.search);
if (params.get('room')) {
  $('inp-room').value = params.get('room').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  $('lobby-status').textContent = `Invite detected for room ${$('inp-room').value} — click Join Room!`;
}

function getOllamaCfg() {
  return {
    enabled: $('chk-ollama').checked,
    url: $('inp-ollama-url').value,
    model: $('inp-ollama-model').value,
  };
}

async function launch(mode) {
  const statusEl = $('lobby-status');
  const roomInput = $('inp-room').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const roomCode = mode === 'host' ? randomRoomCode() : roomInput;
  if (mode === 'join' && roomCode.length < 3) {
    statusEl.textContent = 'Enter a valid room code from the host.';
    return;
  }

  statusEl.textContent = mode === 'solo' ? 'Launching arena...' : 'Connecting...';
  try {
    await game.startMatch({
      mode: mode === 'join' ? 'client' : mode,
      name: $('inp-name').value,
      teamPref: $('sel-team').value,
      teamSize: $('sel-team-size').value,
      roomCode,
      ollamaCfg: getOllamaCfg(),
    });
    statusEl.textContent = '';
  } catch (err) {
    statusEl.textContent = err.message || 'Could not start match.';
  }
}

$('btn-solo').addEventListener('click', () => launch('solo'));
$('btn-host').addEventListener('click', () => launch('host'));
$('btn-join').addEventListener('click', () => launch('join'));

$('btn-ollama-test').addEventListener('click', async () => {
  const out = $('ollama-test-status');
  out.textContent = 'Checking Ollama...';
  tester.configure(getOllamaCfg());
  const res = await tester.checkHealth();
  if (res.ok) {
    out.textContent = `Connected! Found ${res.models.length} model(s).`;
    const list = $('ollama-models-list');
    list.innerHTML = '';
    for (const name of res.models) {
      const opt = document.createElement('option');
      opt.value = name;
      list.appendChild(opt);
    }
    if (res.models.length && !res.models.includes($('inp-ollama-model').value)) {
      $('inp-ollama-model').value = res.models[0];
    }
  } else {
    out.textContent = res.error;
  }
});

// HUD & Overlay buttons
$('btn-pause').addEventListener('click', () => {
  game.paused = !game.paused;
  game.ui.showPause(game.paused);
  if (game.paused && document.pointerLockElement) document.exitPointerLock?.();
});
$('btn-resume').addEventListener('click', () => {
  game.paused = false;
  game.ui.showPause(false);
});
$('btn-leave').addEventListener('click', () => game.leaveToLobby());
$('btn-lobby').addEventListener('click', () => game.leaveToLobby());
$('btn-rematch').addEventListener('click', () => game.rematch());

$('btn-touch-toggle').addEventListener('click', () => {
  game.input.touchEnabled = !game.input.touchEnabled;
  game.ui.setTouchVisible(game.input.touchEnabled);
});

$('btn-mute').addEventListener('click', () => {
  const muted = game.sfx.toggleMute();
  $('btn-mute').classList.toggle('active', muted);
  $('btn-mute').textContent = muted ? 'OFF' : 'SFX';
});

$('btn-copy-link').addEventListener('click', async () => {
  const code = game.net.roomCode;
  const link = code ? `${location.origin}${location.pathname}?room=${code}` : location.href;
  try {
    await navigator.clipboard.writeText(link);
    game.ui.pushFeed(code ? `Copied invite link (${code})` : 'Copied game link', 'gold');
  } catch {
    game.ui.pushFeed(code ? `Share code: ${code}` : 'Copy URL from address bar', 'gold');
  }
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && game.active && !game.state.over) {
    game.paused = !game.paused;
    game.ui.showPause(game.paused);
  }
});

// Main animation loop (using performance.now() instead of deprecated THREE.Clock)
let lastMs = performance.now();
function loop(nowMs) {
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastMs) / 1000));
  lastMs = nowMs;
  game.tick(dt, nowMs / 1000);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
