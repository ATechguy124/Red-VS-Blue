import { CONFIG } from './config.js';

export class OllamaCommander {
  constructor() {
    this.enabled = true;
    this.url = CONFIG.OLLAMA_URL;
    this.model = CONFIG.OLLAMA_MODEL;
    this.online = false;
    this.inFlight = false;
    this.lastCallAt = 0;
    this.consecutiveFails = 0;
    this.backoffUntil = 0;
    this.orders = new Map(); // botId -> { role, target }
    this.lastCallout = '';
  }

  configure({ enabled, url, model }) {
    this.enabled = Boolean(enabled);
    this.url = (url || CONFIG.OLLAMA_URL).trim().replace(/\/+$/, '');
    this.model = (model || CONFIG.OLLAMA_MODEL).trim();
    this.consecutiveFails = 0;
    this.backoffUntil = 0;
  }

  async checkHealth() {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 2500);
    try {
      const res = await fetch(`${this.url}/api/tags`, { signal: ac.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const models = Array.isArray(data.models) ? data.models.map((m) => m.name) : [];
      this.online = true;
      return { ok: true, models };
    } catch (err) {
      this.online = false;
      const hint = err.name === 'AbortError'
        ? 'Timed out — is Ollama running?'
        : `Cannot reach Ollama (check OLLAMA_ORIGINS for ${location.origin})`;
      return { ok: false, models: [], error: hint };
    } finally {
      clearTimeout(timer);
    }
  }

  maybeUpdate(snapshot, onCallout) {
    if (!this.enabled || this.inFlight) return;
    const now = performance.now();
    if (now < this.backoffUntil) return;
    if (now - this.lastCallAt < CONFIG.OLLAMA_THINK_MS) return;

    const botList = snapshot.players
      .filter((p) => p.isBot)
      .map((p) => ({
        id: p.id,
        team: p.team,
        x: Math.round(p.x),
        z: Math.round(p.z),
        hasFlag: p.id === snapshot.flags.red.carrierId || p.id === snapshot.flags.blue.carrierId,
      }));
    if (botList.length === 0) return;

    this.lastCallAt = now;
    this.inFlight = true;
    this._query(snapshot, botList, onCallout).finally(() => {
      this.inFlight = false;
    });
  }

  async _query(snapshot, botList, onCallout) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), CONFIG.OLLAMA_TIMEOUT_MS);

    const compactState = {
      score: snapshot.score,
      timeLeft: Math.round(snapshot.timeLeft),
      redFlag: snapshot.flags.red.state,
      blueFlag: snapshot.flags.blue.state,
      bots: botList,
    };

    const sys = [
      'You are the tactical AI coach for a 3D Capture the Flag laser-tag match.',
      'Assign each bot a role from: capture, attack, defend, flank, escort.',
      'Assign each bot a target from: red_base, blue_base, mid, west_flank, east_flank.',
      'Respond strictly as JSON: {"callout":"short 5-8 word tip","orders":{"BOT_ID":{"role":"...","target":"..."}}}',
    ].join(' ');

    try {
      const res = await fetch(`${this.url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ac.signal,
        body: JSON.stringify({
          model: this.model,
          stream: false,
          format: 'json',
          options: { temperature: 0.35, num_predict: 180 },
          messages: [
            { role: 'system', content: sys },
            { role: 'user', content: JSON.stringify(compactState) },
          ],
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      const raw = (payload?.message?.content || '').trim();
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error('Bad JSON');
      const parsed = JSON.parse(jsonMatch[0]);

      if (parsed.orders && typeof parsed.orders === 'object') {
        for (const [id, ord] of Object.entries(parsed.orders)) {
          const role = CONFIG.VALID_ROLES.includes(ord?.role) ? ord.role : 'attack';
          const target = CONFIG.VALID_TARGETS.includes(ord?.target) ? ord.target : 'mid';
          this.orders.set(id, { role, target });
        }
      }
      if (typeof parsed.callout === 'string' && parsed.callout.trim()) {
        this.lastCallout = parsed.callout.trim().slice(0, 68);
        onCallout?.(this.lastCallout);
      }

      this.online = true;
      this.consecutiveFails = 0;
    } catch {
      this.consecutiveFails += 1;
      if (this.consecutiveFails >= 2) {
        this.online = false;
        this.backoffUntil = performance.now() + 25000;
      }
    } finally {
      clearTimeout(timer);
    }
  }
}
