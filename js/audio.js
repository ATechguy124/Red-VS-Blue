export class SoundFX {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  _tone(type, f0, f1, dur, vol = 0.14) {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.01);
  }

  playLaser(isSelf = true) {
    this._tone('triangle', isSelf ? 720 : 520, 170, 0.11, isSelf ? 0.1 : 0.045);
  }

  playHit(isTargetSelf = false) {
    this._tone('sawtooth', isTargetSelf ? 190 : 940, isTargetSelf ? 90 : 620, 0.09, 0.1);
  }

  playTag() {
    this._tone('square', 520, 1040, 0.12, 0.11);
    setTimeout(() => this._tone('triangle', 780, 1320, 0.15, 0.1), 80);
  }

  playJump(isPad = false) {
    this._tone('sine', isPad ? 220 : 180, isPad ? 760 : 390, isPad ? 0.25 : 0.1, 0.11);
  }

  playFlag(kind) {
    if (kind === 'capture') {
      [523, 659, 784, 1046].forEach((f, i) =>
        setTimeout(() => this._tone('triangle', f, f * 1.04, 0.22, 0.13), i * 85)
      );
    } else if (kind === 'pickup') {
      this._tone('sine', 440, 880, 0.18, 0.12);
    } else if (kind === 'return') {
      this._tone('triangle', 660, 440, 0.16, 0.1);
    } else {
      this._tone('sawtooth', 320, 180, 0.16, 0.09);
    }
  }
}
