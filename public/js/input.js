// Keyboard + mouse (pointer lock) input.
export class Input {
  constructor(target) {
    this.target = target;
    this.keys = new Set();
    this.mouseX = 0;
    this.mouseDown = false;
    this.wheel = 0;
    this.pressed = new Set(); // edge-triggered keys this frame
    this.sensitivity = Number(localStorage.getItem('brewtal.sens') || 1) || 1;
    this.alwaysRun = localStorage.getItem('brewtal.run') !== '0';
    this.enabled = false;
    const game = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'KeyE', 'KeyQ']);
    addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (document.querySelector('dialog[open]')) return; // 2FA checkpoint owns the keyboard
      if (game.has(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.mouseDown = false; });
    target.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      if (document.pointerLockElement !== target) { this.lock(); return; }
      if (e.button === 0) this.mouseDown = true;
      if (e.button === 2) this.pressed.add('Use');
    });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.mouseDown = false; });
    target.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === target) this.mouseX += e.movementX;
    });
    target.addEventListener('wheel', (e) => { if (this.enabled) { this.wheel += Math.sign(e.deltaY); e.preventDefault(); } }, { passive: false });
  }

  lock() {
    try {
      const p = this.target.requestPointerLock?.({ unadjustedMovement: true });
      if (p?.catch) p.catch(() => this.target.requestPointerLock?.());
    } catch {
      this.target.requestPointerLock?.();
    }
  }
  get locked() {
    return document.pointerLockElement === this.target;
  }

  /** Snapshot for one frame, then reset per-frame accumulators. */
  frame() {
    const k = this.keys;
    const run = this.alwaysRun !== (k.has('ShiftLeft') || k.has('ShiftRight'));
    let slot = 0;
    for (const d of [1, 2, 3, 4]) if (this.pressed.has('Digit' + d)) slot = d;
    const s = {
      forward: (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0),
      strafe: (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0),
      turn: (k.has('ArrowRight') ? 1 : 0) - (k.has('ArrowLeft') ? 1 : 0),
      mouseX: this.mouseX,
      sensitivity: this.sensitivity,
      run,
      fire: this.mouseDown || k.has('ControlLeft') || k.has('KeyF'),
      use: this.pressed.has('KeyE') || this.pressed.has('Space') || this.pressed.has('Use'),
      weaponSlot: slot,
      weaponCycle: this.wheel > 0 ? 1 : this.wheel < 0 ? -1 : this.pressed.has('KeyQ') ? 1 : 0,
      map: this.pressed.has('Tab') || this.pressed.has('KeyM'),
      talk: k.has('KeyT'),
      pause: this.pressed.has('Escape') || this.pressed.has('KeyP'),
    };
    this.mouseX = 0;
    this.wheel = 0;
    this.pressed.clear();
    return s;
  }
}
