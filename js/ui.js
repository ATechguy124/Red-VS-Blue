import { CONFIG } from './config.js';

export class UIManager {
  constructor() {
    this.$ = (id) => document.getElementById(id);
    this.minimapCtx = this.$('minimap').getContext('2d');
    this.feedItems = [];
    this.calloutTimeout = null;
  }

  showLobby(visible) { this.$('lobby').classList.toggle('hidden', !visible); }
  showHud(visible) { this.$('hud').classList.toggle('hidden', !visible); }
  showPause(visible) { this.$('pause-overlay').classList.toggle('hidden', !visible); }
  showEnd(visible) { this.$('end-overlay').classList.toggle('hidden', !visible); }
  setTouchVisible(visible) {
    this.$('touch-controls').classList.toggle('hidden', !visible);
    this.$('btn-touch-toggle').classList.toggle('active', visible);
  }

  setRoomBadge(text) { this.$('room-badge').textContent = text; }

  setAIStatus(online, model) {
    const el = this.$('ai-status-pill');
    if (online) {
      el.textContent = `AI: Ollama (${model})`;
      el.classList.add('ok');
    } else {
      el.textContent = 'AI: Built-in';
      el.classList.remove('ok');
    }
  }

  showCallout(text) {
    const el = this.$('callout-banner');
    el.textContent = `COACH: ${text}`;
    el.classList.remove('hidden');
    clearTimeout(this.calloutTimeout);
    this.calloutTimeout = setTimeout(() => el.classList.add('hidden'), 4800);
  }

  pushFeed(text, cls = '') {
    this.feedItems.unshift({ text, cls });
    if (this.feedItems.length > 4) this.feedItems.pop();
    const el = this.$('tag-feed');
    el.innerHTML = '';
    for (const item of this.feedItems) {
      const div = document.createElement('div');
      div.className = `feed-item ${item.cls}`;
      div.textContent = item.text;
      el.appendChild(div);
    }
  }

  flashHit() {
    const el = this.$('hit-flash');
    el.style.opacity = '0.9';
    setTimeout(() => { el.style.opacity = '0'; }, 130);
  }

  flashHitMarker() {
    const el = this.$('hit-marker');
    el.style.opacity = '1';
    setTimeout(() => { el.style.opacity = '0'; }, 90);
  }

  updateHUD(state, localPlayer) {
    this.$('score-red').textContent = state.score.red;
    this.$('score-blue').textContent = state.score.blue;

    const secs = Math.max(0, Math.ceil(state.timeLeft));
    const mm = String(Math.floor(secs / 60)).padStart(2, '0');
    const ss = String(secs % 60).padStart(2, '0');
    this.$('match-timer').textContent = `${mm}:${ss}`;

    const rf = this.$('red-flag-state');
    const bf = this.$('blue-flag-state');
    rf.className = `flag-dot ${state.flags.red.state}`;
    bf.className = `flag-dot ${state.flags.blue.state}`;

    if (localPlayer) {
      const pct = Math.max(0, Math.min(100, Math.round(localPlayer.shield)));
      this.$('shield-bar').style.width = `${pct}%`;
      this.$('shield-text').textContent = `${pct}%`;
      this.$('respawn-overlay').classList.toggle('hidden', localPlayer.alive);
      if (!localPlayer.alive) {
        this.$('respawn-timer').textContent = Math.max(0, localPlayer.respawnTimer).toFixed(1);
      }
      const carrying =
        state.flags.red.carrierId === localPlayer.id ||
        state.flags.blue.carrierId === localPlayer.id;
      this.$('carrying-badge').classList.toggle('hidden', !carrying);
    }
  }

  drawMinimap(state, arena, localId) {
    const ctx = this.minimapCtx;
    const W = ctx.canvas.width;
    const H = ctx.canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(10, 18, 36, 0.9)';
    ctx.fillRect(0, 0, W, H);

    const mx = (x) => ((x + CONFIG.ARENA_HALF_W) / (CONFIG.ARENA_HALF_W * 2)) * W;
    const mz = (z) => ((z + CONFIG.ARENA_HALF_L) / (CONFIG.ARENA_HALF_L * 2)) * H;

    // Cover blocks
    ctx.fillStyle = 'rgba(130, 160, 220, 0.32)';
    for (const c of arena.colliders) {
      if (Math.abs(c.minX) > CONFIG.ARENA_HALF_W || Math.abs(c.minZ) > CONFIG.ARENA_HALF_L) continue;
      ctx.fillRect(mx(c.minX), mz(c.minZ), Math.max(2, mx(c.maxX) - mx(c.minX)), Math.max(2, mz(c.maxZ) - mz(c.minZ)));
    }

    // Flags
    for (const team of ['red', 'blue']) {
      const f = state.flags[team];
      ctx.fillStyle = team === 'red' ? '#ff3b5c' : '#2997ff';
      ctx.fillRect(mx(f.x) - 4, mz(f.z) - 4, 8, 8);
      ctx.strokeStyle = '#ffd166';
      ctx.strokeRect(mx(f.x) - 4, mz(f.z) - 4, 8, 8);
    }

    // Players
    for (const p of state.players.values()) {
      if (!p.alive) continue;
      ctx.beginPath();
      ctx.arc(mx(p.x), mz(p.z), p.id === localId ? 4.5 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = p.id === localId ? '#ffd166' : p.team === 'red' ? '#ff5c78' : '#4daaff';
      ctx.fill();
    }
  }

  showEndScreen(winner, state) {
    this.$('end-title').textContent =
      winner === 'draw' ? 'MATCH DRAW!' : `${winner.toUpperCase()} TEAM WINS!`;
    this.$('end-score').textContent = `Red ${state.score.red} — ${state.score.blue} Blue`;
    const tbody = this.$('end-stats').querySelector('tbody');
    tbody.innerHTML = '';
    const sorted = [...state.players.values()].sort(
      (a, b) => b.captures * 3 + b.tags - (a.captures * 3 + a.tags)
    );
    for (const p of sorted) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${p.name}${p.isBot ? ' [BOT]' : ''}</td>
        <td class="team-${p.team}">${p.team.toUpperCase()}</td>
        <td>${p.tags}</td>
        <td>${p.captures}</td>
        <td>${p.returns}</td>
      `;
      tbody.appendChild(tr);
    }
    this.showEnd(true);
  }
}
