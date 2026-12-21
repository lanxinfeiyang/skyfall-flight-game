import { clamp } from './config.js';

const PREVENT_CODES = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

export class InputController {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.pressed = new Set();
    this.pointerDown = false;
    this.pointerId = null;
    this.pointerX = 0.5;
    this.pointerY = 0.5;
    this.lastSource = 'keyboard';
    this.bound = false;

    this.onKeyDown = this.onKeyDown.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);
    this.onPointerDown = this.onPointerDown.bind(this);
    this.onPointerMove = this.onPointerMove.bind(this);
    this.onPointerUp = this.onPointerUp.bind(this);
    this.onBlur = this.onBlur.bind(this);
    this.onContextMenu = this.onContextMenu.bind(this);
  }

  attach() {
    if (this.bound) return;
    this.bound = true;
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  detach() {
    if (!this.bound) return;
    this.bound = false;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
  }

  onKeyDown(event) {
    if (PREVENT_CODES.has(event.code)) event.preventDefault();
    this.keys.add(event.code);
    this.lastSource = 'keyboard';
    if (event.repeat) return;

    if (event.code === 'Enter' || event.code === 'NumpadEnter') this.pressed.add('confirm');
    if (event.code === 'KeyR') this.pressed.add('restart');
    if (event.code === 'KeyP' || event.code === 'Escape') this.pressed.add('pause');
    if (event.code === 'KeyM') this.pressed.add('mute');
  }

  onKeyUp(event) {
    this.keys.delete(event.code);
  }

  onPointerDown(event) {
    if (event.button !== undefined && event.button !== 0) return;
    this.pointerDown = true;
    this.pointerId = event.pointerId;
    this.updatePointer(event);
    this.lastSource = 'pointer';
    this.pressed.add('confirm');
    if (this.canvas.setPointerCapture) {
      try {
        this.canvas.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is optional on some embedded browsers.
      }
    }
    event.preventDefault();
  }

  onPointerMove(event) {
    if (!this.pointerDown || event.pointerId !== this.pointerId) return;
    this.updatePointer(event);
  }

  onPointerUp(event) {
    if (event.pointerId !== undefined && this.pointerId !== null && event.pointerId !== this.pointerId) return;
    this.pointerDown = false;
    this.pointerId = null;
  }

  updatePointer(event) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerX = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    this.pointerY = clamp((event.clientY - rect.top) / rect.height, 0, 1);
  }

  onBlur() {
    this.keys.clear();
    this.pointerDown = false;
    this.pointerId = null;
  }

  onContextMenu(event) {
    event.preventDefault();
  }

  consume(action) {
    if (!this.pressed.has(action)) return false;
    this.pressed.delete(action);
    return true;
  }

  clearPressed() {
    this.pressed.clear();
  }

  getFlightInput() {
    let pitch = 0;
    let roll = 0;
    if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) pitch += 1;
    if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) pitch -= 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) roll += 1;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) roll -= 1;

    if (this.pointerDown) {
      const pointerRoll = clamp((this.pointerX - 0.5) * 3.2, -1, 1);
      const pointerPitch = clamp((0.48 - this.pointerY) * 3.6, -1, 1);
      if (Math.abs(pointerRoll) > 0.08) roll = pointerRoll;
      if (Math.abs(pointerPitch) > 0.08) pitch = pointerPitch;
    }

    return {
      pitch: clamp(pitch, -1, 1),
      roll: clamp(roll, -1, 1),
      boost: this.keys.has('Space') || this.keys.has('ShiftLeft'),
    };
  }

  isHeld(...codes) {
    return codes.some((code) => this.keys.has(code));
  }
}