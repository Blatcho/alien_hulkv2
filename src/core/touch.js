// Touch controls: a phone or tablet plays the same game. Squad mode: a tap on the scene points
// the squad at what's under the finger (ui/interact.js tap), a pinch zooms. Lead mode: the
// left part of the screen is a floating stick that walks (all the way is a run, up or down at a
// ladder climbs it); the right part is a stick that aims - push it past the fire ring and he
// fires - and a tap there uses what he's standing at. The buttons (ui/touch.js, and the HUD's
// own bar, grown for thumbs) do the rest. The pure parts - sticks, taps, zones, the device
// test - are functions so tests can run them without a browser; TouchControls is the pointer
// state machine over them, fed into core/input.js poll() like a controller.

export const TOUCH = {
  STICK_R: 56,   // px: the stick's full deflection
  DEADZONE: 0.16,
  FIRE_AT: 0.6,  // the aim stick past this fires
  TAP_MS: 280,   // a touch shorter than this that hardly moved is a tap...
  TAP_PX: 14,    // ...with the finger within this of where it landed
  PICK_PX: 46,   // how close (px) a tap must be to an object in the scene
  SPLIT: 0.45,   // the move stick's share of the width (lead); the rest aims
  ZOOM_MAX: 0.15, // the most one pinch move may zoom by
  HUD_MIN: 0.72, // the HUD's smallest scale on a touchscreen (ui/hud.js fitToScreen)
  ROTATE_W: 820, // portrait screens narrower than this get the "turn it sideways" hint
};

/** The stick's deflection from where the thumb landed: x right, y up, each in -1..1, mag 0..1. */
export function stickVector(anchor, point, radius = TOUCH.STICK_R) {
  const dx = (point.x - anchor.x) / radius;
  const dy = (anchor.y - point.y) / radius;
  const d = Math.hypot(dx, dy);
  if (d <= 1e-9) return { x: 0, y: 0, mag: 0 };
  const mag = Math.min(1, d);
  return { x: (dx / d) * mag, y: (dy / d) * mag, mag };
}

/** A deflection past the dead zone, rescaled so it reaches 1 at the rim (like a pad's axis). */
export function pastDeadzone(mag, dz = TOUCH.DEADZONE) {
  return mag <= dz ? 0 : Math.min(1, (mag - dz) / (1 - dz));
}

/** The move stick -> the sim's moveX/moveY (world.steer): a run needs the rim, a ladder a push up or down. */
export function moveFromStick(v) {
  const m = pastDeadzone(v.mag);
  if (!m) return { moveX: 0, moveY: 0 };
  return { moveX: (v.x / v.mag) * m, moveY: (v.y / v.mag) * m };
}

/** The aim stick -> aimX/aimY (a direction once past the dead zone) and fire (past the ring). */
export function aimFromStick(v) {
  if (v.mag <= TOUCH.DEADZONE) return { aimX: 0, aimY: 0, fire: false };
  return { aimX: v.x / v.mag, aimY: v.y / v.mag, fire: v.mag >= TOUCH.FIRE_AT };
}

/** A touch that ended quickly where it began. */
export function isTap(start, end, ms) {
  return ms <= TOUCH.TAP_MS && Math.hypot(end.x - start.x, end.y - start.y) <= TOUCH.TAP_PX;
}

/** The target (with screen sx, sy) nearest a tap, within the pick radius - or null. */
export function nearest(targets, x, y, radius = TOUCH.PICK_PX) {
  let best = null;
  let bestD = radius;
  for (const t of targets) {
    const d = Math.hypot(t.sx - x, t.sy - y);
    if (d < bestD) { bestD = d; best = t; }
  }
  return best;
}

/** Two fingers' distance before and after a move -> a camera.zoom() delta (fingers apart: closer in). */
export function pinchZoom(before, after) {
  if (!(before > 0) || !(after > 0)) return 0;
  return Math.max(-TOUCH.ZOOM_MAX, Math.min(TOUCH.ZOOM_MAX, before / after - 1));
}

/** Lead mode: which stick a thumb landing at x (of a screen `width` wide) takes. */
export function zoneOf(x, width, split = TOUCH.SPLIT) {
  return x < width * split ? 'move' : 'aim';
}

/**
 * Is this a touchscreen? The coarse-pointer media query, failing that touch points; `forced`
 * (?touch=1 / ?touch=0) overrides either way.
 */
export function isTouchDevice({ matchMedia = null, navigator = null, forced = null } = {}) {
  if (forced !== null && forced !== undefined) return !!forced;
  try {
    if (matchMedia?.('(pointer: coarse)')?.matches) return true;
  } catch { /* no media queries */ }
  return (navigator?.maxTouchPoints ?? 0) > 0;
}

/** A phone held upright: the side-on ship wants it sideways. */
export function wantsRotate(width, height, touch) {
  return !!touch && height > width && width < TOUCH.ROTATE_W;
}

/**
 * The pointer state machine. Listens on the stage (touch pointers only; the mouse keeps its own
 * handlers), tracks each finger, and keeps `state` - the sticks' moveX/moveY/aimX/aimY/fire,
 * with `move`/`aim` true while a thumb holds that stick - for Input.poll via apply(). Callbacks:
 * onTap(x, y) (squad mode: a tap on the scene), onUse() (lead: a tap in the aim zone),
 * onPinch(delta), onStick(role, {anchor, point, mag, fire} | null) for the visuals, and
 * onFirst() the first time a finger lands (the HUD switches to its touch layout).
 */
export class TouchControls {
  constructor(stage, { onTap = null, onUse = null, onPinch = null, onStick = null, onFirst = null } = {}) {
    this.stage = stage;
    this.cb = { onTap, onUse, onPinch, onStick, onFirst };
    this.mode = 'squad';
    this.fingers = new Map(); // pointerId -> { x0, y0, x, y, t0, role }
    this.state = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, move: false, aim: false };
    this.seen = false;
    this.pinch = null; // the last distance between two fingers
    if (!stage || typeof window === 'undefined') return;
    stage.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', (e) => this.up(e));
    // No browser gestures on the scene, and no mouse events faked from the touches: the
    // HUD's buttons take their own taps (they sit over the stage, not in it).
    for (const t of ['touchstart', 'touchmove', 'touchend']) stage.addEventListener(t, (e) => e.preventDefault(), { passive: false });
    window.addEventListener('blur', () => this.clear());
  }

  setMode(mode) {
    this.mode = mode;
    this.clear();
  }

  clear() {
    for (const role of ['move', 'aim']) if (this.fingers.size) this.cb.onStick?.(role, null);
    this.fingers.clear();
    this.pinch = null;
    this.refresh();
  }

  down(e) {
    if (e.pointerType !== 'touch') return;
    if (!this.seen) { this.seen = true; this.cb.onFirst?.(); }
    const f = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t0: performance.now(), role: 'tap' };
    if (this.mode === 'lead') {
      const rect = this.stage.getBoundingClientRect();
      const want = zoneOf(e.clientX - rect.left, rect.width);
      const taken = [...this.fingers.values()].some((q) => q.role === want);
      f.role = taken ? 'tap' : want;
    }
    this.fingers.set(e.pointerId, f);
    if (this.mode !== 'lead' && this.fingers.size === 2) {
      const [a, b] = [...this.fingers.values()];
      a.role = b.role = 'pinch';
      this.pinch = Math.hypot(a.x - b.x, a.y - b.y);
    }
    this.refresh();
  }

  move(e) {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    f.x = e.clientX;
    f.y = e.clientY;
    if (f.role === 'pinch') {
      const pair = [...this.fingers.values()].filter((q) => q.role === 'pinch');
      if (pair.length === 2) {
        const d = Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y);
        const dz = pinchZoom(this.pinch, d);
        this.pinch = d;
        if (dz) this.cb.onPinch?.(dz);
      }
    }
    this.refresh();
  }

  up(e) {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    this.fingers.delete(e.pointerId);
    const tap = isTap({ x: f.x0, y: f.y0 }, { x: f.x, y: f.y }, performance.now() - f.t0);
    if (f.role === 'move' || f.role === 'aim') this.cb.onStick?.(f.role, null);
    if (tap) {
      if (this.mode === 'lead') { if (f.role !== 'move') this.cb.onUse?.(); } else if (f.role === 'tap') this.cb.onTap?.(f.x, f.y);
    }
    // The finger left after a pinch is spent: lifting it is not a tap.
    if (f.role === 'pinch') { for (const q of this.fingers.values()) if (q.role === 'pinch') q.role = 'spent'; this.pinch = null; }
    this.refresh();
  }

  /** Recompute the sticks from the fingers on them, and tell the visuals. */
  refresh() {
    const s = this.state;
    s.moveX = s.moveY = s.aimX = s.aimY = 0;
    s.fire = s.move = s.aim = false;
    if (this.mode !== 'lead') return;
    for (const f of this.fingers.values()) {
      if (f.role !== 'move' && f.role !== 'aim') continue;
      const v = stickVector({ x: f.x0, y: f.y0 }, { x: f.x, y: f.y });
      if (f.role === 'move') {
        Object.assign(s, moveFromStick(v));
        s.move = true;
        this.cb.onStick?.('move', { anchor: { x: f.x0, y: f.y0 }, point: { x: f.x, y: f.y }, mag: v.mag, fire: false });
      } else {
        Object.assign(s, aimFromStick(v));
        s.aim = true;
        this.cb.onStick?.('aim', { anchor: { x: f.x0, y: f.y0 }, point: { x: f.x, y: f.y }, mag: v.mag, fire: s.fire });
      }
    }
  }

  /** Lead mode, once a frame (core/input.js poll): the sticks have the marine while a thumb holds them. */
  apply(st) {
    const s = this.state;
    if (s.move) { st.moveX = s.moveX; st.moveY = s.moveY; }
    if (s.aim) { st.aimX = s.aimX; st.aimY = s.aimY; st.fire = s.fire; }
    return st;
  }
}
