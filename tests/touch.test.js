// Touch controls (core/touch.js): the sticks, taps and pinches as pure functions, the device
// test, and the pointer state machine driven by hand (no browser: the stage is a stub).
import { describe, expect, it } from 'vitest';
import {
  TOUCH, TouchControls, aimFromStick, isTap, isTouchDevice, moveFromStick, nearest, pastDeadzone, pinchZoom, stickVector, wantsRotate, zoneOf,
} from '../src/core/touch.js';

describe('a stick', () => {
  it('reads the thumb\'s deflection from where it landed, y up, clamped to the rim', () => {
    const a = { x: 100, y: 300 };
    expect(stickVector(a, a)).toEqual({ x: 0, y: 0, mag: 0 });
    const half = stickVector(a, { x: 100 + TOUCH.STICK_R / 2, y: 300 });
    expect(half.x).toBeCloseTo(0.5);
    expect(half.y).toBeCloseTo(0);
    expect(half.mag).toBeCloseTo(0.5);
    const up = stickVector(a, { x: 100, y: 300 - TOUCH.STICK_R * 3 });
    expect(up.y).toBeCloseTo(1);
    expect(up.mag).toBe(1);
    const diag = stickVector(a, { x: 100 - 400, y: 300 + 400 });
    expect(Math.hypot(diag.x, diag.y)).toBeCloseTo(1);
    expect(diag.x).toBeLessThan(0);
    expect(diag.y).toBeLessThan(0);
  });

  it('has a dead zone, rescaled to reach 1 at the rim', () => {
    expect(pastDeadzone(0)).toBe(0);
    expect(pastDeadzone(TOUCH.DEADZONE)).toBe(0);
    expect(pastDeadzone(1)).toBe(1);
    expect(pastDeadzone((1 + TOUCH.DEADZONE) / 2)).toBeCloseTo(0.5);
  });

  it('walks by the move stick: a run needs the rim, a ladder a push up or down', () => {
    expect(moveFromStick({ x: 0.1, y: 0, mag: 0.1 })).toEqual({ moveX: 0, moveY: 0 });
    const walk = moveFromStick({ x: 0.5, y: 0, mag: 0.5 });
    expect(walk.moveX).toBeGreaterThan(0.2);
    expect(walk.moveX).toBeLessThan(0.85); // (squad.js: a run wants more than 0.85)
    expect(moveFromStick({ x: 1, y: 0, mag: 1 }).moveX).toBe(1);
    expect(moveFromStick({ x: -1, y: 0, mag: 1 }).moveX).toBe(-1);
    expect(moveFromStick({ x: 0, y: 1, mag: 1 }).moveY).toBe(1); // (a ladder: |moveY| > 0.5)
    expect(moveFromStick({ x: 0, y: -0.9, mag: 0.9 }).moveY).toBeLessThan(-0.5);
  });

  it('aims by the aim stick, a direction past the dead zone, and fires past the ring', () => {
    expect(aimFromStick({ x: 0.1, y: 0, mag: 0.1 })).toEqual({ aimX: 0, aimY: 0, fire: false });
    const aim = aimFromStick({ x: 0.3, y: 0.3, mag: Math.hypot(0.3, 0.3) });
    expect(Math.hypot(aim.aimX, aim.aimY)).toBeCloseTo(1); // (combat.js aims past 0.35: a unit vector always does)
    expect(aim.aimX).toBeCloseTo(Math.SQRT1_2);
    expect(aim.fire).toBe(false);
    const fire = aimFromStick({ x: -TOUCH.FIRE_AT, y: 0, mag: TOUCH.FIRE_AT });
    expect(fire.aimX).toBe(-1);
    expect(fire.fire).toBe(true);
  });
});

describe('taps, pinches and zones', () => {
  it('a tap is quick and stays put', () => {
    expect(isTap({ x: 10, y: 10 }, { x: 14, y: 8 }, 120)).toBe(true);
    expect(isTap({ x: 10, y: 10 }, { x: 14, y: 8 }, TOUCH.TAP_MS + 1)).toBe(false);
    expect(isTap({ x: 10, y: 10 }, { x: 40, y: 10 }, 120)).toBe(false);
  });

  it('picks the nearest target within a finger\'s reach', () => {
    const ts = [{ id: 'a', sx: 100, sy: 100 }, { id: 'b', sx: 130, sy: 100 }, { id: 'c', sx: 400, sy: 100 }];
    expect(nearest(ts, 118, 104).id).toBe('b');
    expect(nearest(ts, 102, 99).id).toBe('a');
    expect(nearest(ts, 250, 100)).toBe(null);
    expect(nearest(ts, 250, 100, 200).id).toBe('b');
    expect(nearest([], 0, 0)).toBe(null);
  });

  it('pinches: fingers apart zoom in (a smaller view), together zoom out, clamped and safe', () => {
    expect(pinchZoom(100, 200)).toBeLessThan(0);
    expect(pinchZoom(200, 100)).toBeGreaterThan(0);
    expect(pinchZoom(100, 100)).toBe(0);
    expect(pinchZoom(100, 1000)).toBe(-TOUCH.ZOOM_MAX);
    expect(pinchZoom(1000, 100)).toBe(TOUCH.ZOOM_MAX);
    expect(pinchZoom(0, 100)).toBe(0);
    expect(pinchZoom(100, 0)).toBe(0);
  });

  it('lead mode: the left of the screen moves, the right aims', () => {
    expect(zoneOf(10, 800)).toBe('move');
    expect(zoneOf(800 * TOUCH.SPLIT - 1, 800)).toBe('move');
    expect(zoneOf(800 * TOUCH.SPLIT + 1, 800)).toBe('aim');
    expect(zoneOf(790, 800)).toBe('aim');
  });
});

describe('the device', () => {
  it('is a touchscreen by the coarse-pointer query, else by touch points; ?touch= overrides', () => {
    const coarse = (q) => ({ matches: q === '(pointer: coarse)' });
    const fine = () => ({ matches: false });
    expect(isTouchDevice({ matchMedia: coarse, navigator: { maxTouchPoints: 0 } })).toBe(true);
    expect(isTouchDevice({ matchMedia: fine, navigator: { maxTouchPoints: 5 } })).toBe(true);
    expect(isTouchDevice({ matchMedia: fine, navigator: { maxTouchPoints: 0 } })).toBe(false);
    expect(isTouchDevice({ matchMedia: () => { throw new Error('no'); }, navigator: {} })).toBe(false);
    expect(isTouchDevice({})).toBe(false);
    expect(isTouchDevice({ matchMedia: coarse, forced: false })).toBe(false);
    expect(isTouchDevice({ matchMedia: fine, forced: true })).toBe(true);
  });

  it('asks a phone held upright to turn sideways, not a tablet or a desktop', () => {
    expect(wantsRotate(390, 844, true)).toBe(true);
    expect(wantsRotate(844, 390, true)).toBe(false);
    expect(wantsRotate(390, 844, false)).toBe(false);
    expect(wantsRotate(1024, 1366, true)).toBe(false);
  });
});

describe('the fingers', () => {
  // A stage 800 wide at the origin; pointer events as the browser would send them.
  const stage = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 400 }), addEventListener() {} };
  const ev = (id, x, y) => ({ pointerId: id, pointerType: 'touch', clientX: x, clientY: y });
  const make = (cb = {}) => {
    const c = new TouchControls(stage, cb);
    c.setMode('lead');
    return c;
  };

  it('lead: the left thumb walks, the right aims and fires past the ring, each drawn, and lets go', () => {
    const drawn = [];
    const c = make({ onStick: (role, s) => drawn.push([role, s && +s.mag.toFixed(2), s?.fire ?? null]) });
    c.down(ev(1, 100, 300));
    expect(c.state.move).toBe(true);
    expect(c.state.moveX).toBe(0);
    c.move(ev(1, 100 + TOUCH.STICK_R, 300));
    expect(c.state.moveX).toBe(1);
    c.down(ev(2, 600, 300));
    c.move(ev(2, 600, 300 - TOUCH.STICK_R * 0.4));
    expect(c.state.aim).toBe(true);
    expect(c.state.aimY).toBe(1);
    expect(c.state.fire).toBe(false);
    c.move(ev(2, 600, 300 - TOUCH.STICK_R));
    expect(c.state.fire).toBe(true);
    const st = c.apply({ moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, cover: true });
    expect(st).toMatchObject({ moveX: 1, aimY: 1, fire: true, cover: true });
    expect(drawn.some(([r, m, f]) => r === 'move' && m === 1 && f === false)).toBe(true);
    expect(drawn.some(([r, , f]) => r === 'aim' && f === true)).toBe(true);
    const n = drawn.length;
    c.up(ev(2, 600, 244));
    expect(c.state.aim).toBe(false);
    expect(c.state.fire).toBe(false);
    expect(drawn.slice(n)).toContainEqual(['aim', null, null]); // (the move stick, still held, is drawn again)
    expect(c.apply({ moveX: 0, aimX: 0.5, fire: false }).aimX).toBe(0.5); // (the mouse's aim stands when no thumb aims)
    c.up(ev(1, 156, 300));
    expect(c.state.move).toBe(false);
    expect(c.fingers.size).toBe(0);
  });

  it('lead: a tap on the aim side uses, a tap on the move side does not; a second thumb on a taken side is just a tap', () => {
    let used = 0;
    const c = make({ onUse: () => used++ });
    c.down(ev(1, 600, 300)); c.up(ev(1, 602, 301));
    expect(used).toBe(1);
    c.down(ev(2, 100, 300)); c.up(ev(2, 100, 300));
    expect(used).toBe(1);
    c.down(ev(3, 600, 300));
    c.down(ev(4, 700, 300)); // the aim stick is taken: this one is a tap
    expect(c.fingers.get(4).role).toBe('tap');
    c.up(ev(4, 700, 300));
    expect(used).toBe(2);
    c.move(ev(3, 650, 300)); c.up(ev(3, 650, 300)); // a drag, not a tap
    expect(used).toBe(2);
  });

  it('squad: a tap points the squad, a second finger makes a pinch that zooms, and a mouse is ignored', () => {
    const taps = [];
    const zooms = [];
    const c = new TouchControls(stage, { onTap: (x, y) => taps.push([x, y]), onPinch: (d) => zooms.push(d) });
    c.down(ev(1, 300, 200)); c.up(ev(1, 300, 200));
    expect(taps).toEqual([[300, 200]]);
    c.down(ev(1, 300, 200));
    c.down(ev(2, 400, 200));
    expect([...c.fingers.values()].map((f) => f.role)).toEqual(['pinch', 'pinch']);
    c.move(ev(2, 500, 200)); // apart: closer in
    expect(zooms.length).toBe(1);
    expect(zooms[0]).toBeLessThan(0);
    c.up(ev(2, 500, 200)); c.up(ev(1, 300, 200));
    expect(taps.length).toBe(1); // (a pinch's fingers are not taps, the one left over included)
    expect(c.state.move).toBe(false);
    c.down({ pointerId: 9, pointerType: 'mouse', clientX: 1, clientY: 1 });
    expect(c.fingers.size).toBe(0);
  });

  it('tells the game the first time a finger lands, and forgets every finger on a mode change', () => {
    let first = 0;
    const c = new TouchControls(stage, { onFirst: () => first++ });
    c.down(ev(1, 10, 10)); c.down(ev(2, 20, 20));
    expect(first).toBe(1);
    c.setMode('lead');
    expect(c.fingers.size).toBe(0);
    expect(c.state.move).toBe(false);
  });
});
