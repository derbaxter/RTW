// Standard-mapping gamepad buttons -> the keyboard codes the game already understands.
const PAD_KEYS = {
  0: ['Space'],               // A / Cross: jump, handbrake
  1: ['ShiftLeft', 'KeyH'],   // B / Circle: sprint (hold) on foot, horn in a car
  3: ['KeyF'],                // Y / Triangle: enter / exit car
  8: ['KeyM'],                // View / Share: map
  9: ['KeyM'],                // Menu / Options: pause
  10: ['ShiftLeft'],          // left stick click: sprint
  12: ['KeyN'],                // d-pad up: online, ready for the next stand-up
  14: ['KeyR'], 15: ['KeyR'], // d-pad left/right: radio
};
const DEAD = 0.18;
function stick(x, y) {
  const m = Math.hypot(x, y);
  if (m < DEAD) return [0, 0];
  const k = Math.min(1, (m - DEAD) / (1 - DEAD)) / m;
  return [x * k, y * k];
}

export class Input {
  constructor(el) {
    this.el = el;
    this.keys = new Set();
    this.pressed = new Set();
    this.mouse = { dx: 0, dy: 0, left: false, right: false, leftPressed: false, wheel: 0 };
    this.locked = false;
    this.free = false; // fallback when pointer lock is unavailable
    this.onLockChange = null;
    // gamepad state, refreshed by pollPad() once per frame
    this.pad = { connected: false, ps: false, lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 };
    this.padKeys = new Set();
    this.padPressed = new Set();
    this.padPrev = [];
    this.padIndex = -1;
    this.padWeapon = 0;        // -1 / +1 when a bumper is pressed this frame
    this.padFirePressed = false;
    this.padAimPressed = false;
    this.lastDevice = 'kb';
    addEventListener('keydown', () => { this.lastDevice = 'kb'; }, true);
    addEventListener('mousedown', () => { this.lastDevice = 'kb'; }, true);

    addEventListener('keydown', (e) => {
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      this.pressed.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => {
      this.keys.clear();
      this.mouse.left = this.mouse.right = false;
    });
    addEventListener('mousedown', (e) => {
      if (!this.active) return;
      if (e.button === 0) { this.mouse.left = true; this.mouse.leftPressed = true; }
      if (e.button === 2) this.mouse.right = true;
    });
    addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouse.left = false;
      if (e.button === 2) this.mouse.right = false;
    });
    addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousemove', (e) => {
      if (!this.active) return;
      this.mouse.dx += e.movementX || 0;
      this.mouse.dy += e.movementY || 0;
    });
    addEventListener('wheel', (e) => { if (this.active) this.mouse.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.el;
      if (!this.locked) this.mouse.left = this.mouse.right = false;
      this.onLockChange && this.onLockChange(this.locked);
    });
  }

  get active() { return this.locked || this.free; }

  lock() {
    try {
      const p = this.el.requestPointerLock();
      if (p && p.catch) p.catch(() => { this.free = true; this.onLockChange && this.onLockChange(true); });
    } catch {
      this.free = true;
    }
  }

  down(code) { return this.keys.has(code) || this.padKeys.has(code); }
  hit(code) { return this.pressed.has(code) || this.padPressed.has(code); }
  padHit(i) { return !!this.padNow?.[i] && !this.padPrevFrame?.[i]; }

  // combined mouse + controller shortcuts used by the player
  get fireHeld() { return this.mouse.left || this.pad.rt > 0.5; }
  get firePressed() { return this.mouse.leftPressed || this.padFirePressed; }
  get aimHeld() { return this.mouse.right || this.pad.lt > 0.35; }

  pollPad() {
    const P = this.pad;
    this.padKeys.clear();
    this.padWeapon = 0;
    this.padFirePressed = this.padAimPressed = false;
    const list = navigator.getGamepads ? navigator.getGamepads() : [];
    let gp = null;
    for (const p of list) if (p && p.connected) { gp = p; break; }
    if (!gp) { P.connected = false; P.lx = P.ly = P.rx = P.ry = P.lt = P.rt = 0; this.padIndex = -1; return; }
    P.connected = true;
    P.ps = /054c|dualsense|dualshock|playstation/i.test(gp.id);
    this.padIndex = gp.index;
    const ax = gp.axes;
    [P.lx, P.ly] = stick(ax[0] || 0, ax[1] || 0);
    [P.rx, P.ry] = stick(ax[2] || 0, ax[3] || 0);
    const btn = (i) => gp.buttons[i] || { pressed: false, value: 0 };
    P.lt = btn(6).value || (btn(6).pressed ? 1 : 0);
    P.rt = btn(7).value || (btn(7).pressed ? 1 : 0);
    const now = gp.buttons.map((b) => b.pressed);
    now[6] = P.lt > 0.35; now[7] = P.rt > 0.5;
    const prev = this.padPrev;
    let any = Math.hypot(P.lx, P.ly) > 0.3 || Math.hypot(P.rx, P.ry) > 0.3;
    for (let i = 0; i < now.length; i++) {
      if (!now[i]) continue;
      any = true;
      const codes = PAD_KEYS[i];
      if (codes) for (const c of codes) { this.padKeys.add(c); if (!prev[i]) this.padPressed.add(c); }
    }
    if (now[4] && !prev[4]) this.padWeapon = -1;
    if (now[5] && !prev[5]) this.padWeapon = 1;
    if (now[7] && !prev[7]) this.padFirePressed = true;
    if (now[6] && !prev[6]) this.padAimPressed = true;
    if (any) this.lastDevice = 'pad';
    this.padPrevFrame = prev;
    this.padNow = now;
    this.padPrev = now;
  }

  rumble(strong, weak, ms) {
    if (this.lastDevice !== 'pad' || this.padIndex < 0) return;
    const gp = navigator.getGamepads?.()[this.padIndex];
    gp?.vibrationActuator?.playEffect?.('dual-rumble', {
      duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak),
    })?.catch?.(() => {});
  }

  endFrame() {
    this.pressed.clear();
    this.padPressed.clear();
    this.mouse.dx = this.mouse.dy = 0;
    this.mouse.leftPressed = false;
    this.mouse.wheel = 0;
  }
}
