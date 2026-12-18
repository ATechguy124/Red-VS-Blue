import { clamp } from './config.js';

export class InputManager {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.mouseDown = false;
    this.yaw = 0;
    this.pitch = 0;
    this.draggingLook = false;
    this.lastDrag = { x: 0, y: 0 };

    // Touch state
    this.touchEnabled = window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
    this.joyId = null;
    this.joyOrigin = { x: 0, y: 0 };
    this.joyVec = { x: 0, y: 0 };
    this.lookId = null;
    this.lookLast = { x: 0, y: 0 };
    this.touchFire = false;
    this.touchJump = false;
    this.touchSprint = false;
    this.autoFire = this.touchEnabled;

    this._bindKeyboardMouse();
    this._bindTouch();
  }

  setLook(yaw, pitch) {
    this.yaw = yaw;
    this.pitch = clamp(pitch, -1.15, 1.15);
  }

  _bindKeyboardMouse() {
    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseDown = false;
      this.touchFire = false;
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      this.mouseDown = true;
      if (!this.touchEnabled && document.pointerLockElement !== this.canvas && this.canvas.requestPointerLock) {
        try { this.canvas.requestPointerLock(); } catch {}
      } else {
        this.draggingLook = true;
        this.lastDrag = { x: e.clientX, y: e.clientY };
      }
    });
    window.addEventListener('mouseup', () => {
      this.mouseDown = false;
      this.draggingLook = false;
    });

    window.addEventListener('mousemove', (e) => {
      const sens = 0.0024;
      if (document.pointerLockElement === this.canvas) {
        this.yaw -= e.movementX * sens;
        this.pitch = clamp(this.pitch - e.movementY * sens, -1.15, 1.15);
      } else if (this.draggingLook) {
        const dx = e.clientX - this.lastDrag.x;
        const dy = e.clientY - this.lastDrag.y;
        this.lastDrag = { x: e.clientX, y: e.clientY };
        this.yaw -= dx * 0.005;
        this.pitch = clamp(this.pitch - dy * 0.005, -1.15, 1.15);
      }
    });
  }

  _bindTouch() {
    const joyZone = document.getElementById('joy-zone');
    const joyBase = document.getElementById('joy-base');
    const joyKnob = document.getElementById('joy-knob');
    const lookZone = document.getElementById('look-zone');
    const btnFire = document.getElementById('btn-fire');
    const btnJump = document.getElementById('btn-jump');
    const btnSprint = document.getElementById('btn-sprint');
    const btnAuto = document.getElementById('btn-autofire');

    if (this.autoFire && btnAuto) btnAuto.classList.add('active');

    const maxR = 46;
    const resetJoy = () => {
      this.joyId = null;
      this.joyVec.x = 0;
      this.joyVec.y = 0;
      if (joyKnob) joyKnob.style.transform = 'translate(0px, 0px)';
    };

    joyZone?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.joyId = e.pointerId;
      const r = joyBase.getBoundingClientRect();
      this.joyOrigin = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      joyZone.setPointerCapture?.(e.pointerId);
    }, { passive: false });

    joyZone?.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joyId) return;
      e.preventDefault();
      const dx = e.clientX - this.joyOrigin.x;
      const dy = e.clientY - this.joyOrigin.y;
      const dist = Math.hypot(dx, dy);
      const scale = dist > maxR ? maxR / dist : 1;
      const cx = dx * scale;
      const cy = dy * scale;
      this.joyVec.x = cx / maxR;
      this.joyVec.y = -cy / maxR; // screen up = forward (+1)
      if (joyKnob) joyKnob.style.transform = `translate(${cx}px, ${cy}px)`;
    }, { passive: false });

    joyZone?.addEventListener('pointerup', (e) => { if (e.pointerId === this.joyId) resetJoy(); });
    joyZone?.addEventListener('pointercancel', (e) => { if (e.pointerId === this.joyId) resetJoy(); });

    lookZone?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.lookId = e.pointerId;
      this.lookLast = { x: e.clientX, y: e.clientY };
      lookZone.setPointerCapture?.(e.pointerId);
    }, { passive: false });

    lookZone?.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookId) return;
      e.preventDefault();
      const dx = e.clientX - this.lookLast.x;
      const dy = e.clientY - this.lookLast.y;
      this.lookLast = { x: e.clientX, y: e.clientY };
      const sens = 0.0062;
      this.yaw -= dx * sens;
      this.pitch = clamp(this.pitch - dy * sens, -1.15, 1.15);
    }, { passive: false });

    lookZone?.addEventListener('pointerup', (e) => { if (e.pointerId === this.lookId) this.lookId = null; });
    lookZone?.addEventListener('pointercancel', (e) => { if (e.pointerId === this.lookId) this.lookId = null; });

    const bindHold = (el, onChange) => {
      el?.addEventListener('pointerdown', (e) => { e.preventDefault(); onChange(true); el.classList.add('active'); }, { passive: false });
      el?.addEventListener('pointerup', (e) => { e.preventDefault(); onChange(false); el.classList.remove('active'); }, { passive: false });
      el?.addEventListener('pointercancel', () => { onChange(false); el.classList.remove('active'); });
    };
    bindHold(btnFire, (v) => { this.touchFire = v; });
    bindHold(btnJump, (v) => { this.touchJump = v; });

    btnSprint?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.touchSprint = !this.touchSprint;
      btnSprint.classList.toggle('active', this.touchSprint);
    }, { passive: false });

    btnAuto?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.autoFire = !this.autoFire;
      btnAuto.classList.toggle('active', this.autoFire);
    }, { passive: false });
  }

  sample() {
    let moveX = this.joyVec.x;
    let moveY = this.joyVec.y;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveY += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveY -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
    const len = Math.hypot(moveX, moveY);
    if (len > 1) { moveX /= len; moveY /= len; }

    return {
      moveX,
      moveY,
      yaw: this.yaw,
      pitch: this.pitch,
      jump: this.keys.has('Space') || this.touchJump,
      sprint: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchSprint,
      fire: this.mouseDown || this.keys.has('KeyF') || this.touchFire,
      autoFire: this.autoFire,
    };
  }
}
