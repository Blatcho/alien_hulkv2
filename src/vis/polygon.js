// 2D visibility polygon (classic angular sweep). Given an eye point and wall segments,
// returns the polygon of everything visible, as points sorted by angle. Rooms here are
// axis-aligned boxes, so segments come straight from the level's solid boxes.
//
// The sweep runs for every marine every frame (render/visMask.js), so the hot path works on
// flat typed arrays: no per-segment objects, a numeric typed-array sort, and an axis-aligned
// fast path for the ray/segment test (a general one remains for any other segment).

const EPS = 1e-4;   // the two extra rays either side of every endpoint, so corners cast shadows
const TOL = 1e-7;   // a hit just off a segment's end still counts (shared corners)

let angBuf = new Float64Array(2048);
let outBuf = new Float64Array(2048);
let segBuf = new Float64Array(1024);

/**
 * Four edges of each box within `range` of (x, y), plus the range box so every ray terminates,
 * written flat into `out` as [x1,y1,x2,y2,...]. Returns the segment count (grow `out` via the
 * returned object when it is too small: pass the result's `.buf` next time).
 * @returns {{buf: Float64Array, count: number}}
 */
export function segmentsNearFlat(boxes, x, y, range, buf = segBuf) {
  let n = 0;
  const need = (boxes.length + 1) * 16;
  if (buf.length < need) buf = new Float64Array(need * 2);
  for (const b of boxes) {
    if (b.x1 < x - range || b.x0 > x + range || b.y1 < y - range || b.y0 > y + range) continue;
    const { x0, y0, x1, y1 } = b;
    buf[n++] = x0; buf[n++] = y0; buf[n++] = x1; buf[n++] = y0;
    buf[n++] = x1; buf[n++] = y0; buf[n++] = x1; buf[n++] = y1;
    buf[n++] = x1; buf[n++] = y1; buf[n++] = x0; buf[n++] = y1;
    buf[n++] = x0; buf[n++] = y1; buf[n++] = x0; buf[n++] = y0;
  }
  const r = range;
  buf[n++] = x - r; buf[n++] = y - r; buf[n++] = x + r; buf[n++] = y - r;
  buf[n++] = x + r; buf[n++] = y - r; buf[n++] = x + r; buf[n++] = y + r;
  buf[n++] = x + r; buf[n++] = y + r; buf[n++] = x - r; buf[n++] = y + r;
  buf[n++] = x - r; buf[n++] = y + r; buf[n++] = x - r; buf[n++] = y - r;
  segBuf = buf;
  return { buf, count: n / 4 };
}

/** Four edges of each box that lies within `range` of (x, y), as [x1,y1,x2,y2] tuples. */
export function segmentsNear(boxes, x, y, range) {
  const { buf, count } = segmentsNearFlat(boxes, x, y, range);
  const segs = [];
  for (let i = 0; i < count; i++) segs.push([buf[i * 4], buf[i * 4 + 1], buf[i * 4 + 2], buf[i * 4 + 3]]);
  return segs;
}

/** Distance along the ray (ox,oy)+t*(dx,dy) to the nearest of `count` flat segments, or Infinity. */
function nearest(ox, oy, dx, dy, segs, count) {
  let best = Infinity;
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const x1 = segs[o];
    const y1 = segs[o + 1];
    const x2 = segs[o + 2];
    const y2 = segs[o + 3];
    if (y1 === y2) {
      // Horizontal edge: one division, then a span check.
      if (x1 === x2 || dy === 0) continue;
      const t = (y1 - oy) / dy;
      if (t < 0 || t >= best) continue;
      const hx = ox + dx * t;
      if (x1 < x2 ? hx < x1 - TOL || hx > x2 + TOL : hx < x2 - TOL || hx > x1 + TOL) continue;
      best = t;
    } else if (x1 === x2) {
      if (dx === 0) continue;
      const t = (x1 - ox) / dx;
      if (t < 0 || t >= best) continue;
      const hy = oy + dy * t;
      if (y1 < y2 ? hy < y1 - TOL || hy > y2 + TOL : hy < y2 - TOL || hy > y1 + TOL) continue;
      best = t;
    } else {
      const ex = x2 - x1;
      const ey = y2 - y1;
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((x1 - ox) * ey - (y1 - oy) * ex) / den;
      if (t < 0 || t >= best) continue;
      const u = ((x1 - ox) * dy - (y1 - oy) * dx) / den;
      if (u < -1e-9 || u > 1 + 1e-9) continue;
      best = t;
    }
  }
  return best;
}

/**
 * The sweep over flat segments [x1,y1,x2,y2,...] (`count` of them).
 * @returns {Float32Array} flat [x0,y0,x1,y1,...] polygon, angle-sorted
 */
export function visibilityPolygonFlat(x, y, segs, count) {
  const n = count * 6;
  if (angBuf.length < n) angBuf = new Float64Array(n * 2);
  let k = 0;
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const a = Math.atan2(segs[o + 1] - y, segs[o] - x);
    const b = Math.atan2(segs[o + 3] - y, segs[o + 2] - x);
    angBuf[k++] = a - EPS; angBuf[k++] = a; angBuf[k++] = a + EPS;
    angBuf[k++] = b - EPS; angBuf[k++] = b; angBuf[k++] = b + EPS;
  }
  const angles = angBuf.subarray(0, k);
  angles.sort(); // (numeric on a typed array)
  if (outBuf.length < k * 2) outBuf = new Float64Array(k * 2);
  let m = 0;
  let lastA = -Infinity;
  for (let i = 0; i < k; i++) {
    const a = angles[i];
    if (a - lastA < 1e-7) continue;
    lastA = a;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const best = nearest(x, y, dx, dy, segs, count);
    if (best < Infinity) { outBuf[m++] = x + dx * best; outBuf[m++] = y + dy * best; }
  }
  return new Float32Array(outBuf.subarray(0, m));
}

/**
 * @param {number} x @param {number} y  eye position
 * @param {Array<[number,number,number,number]>} segs
 * @returns {Float32Array} flat [x0,y0,x1,y1,...] polygon, angle-sorted
 */
export function visibilityPolygon(x, y, segs) {
  const flat = new Float64Array(segs.length * 4);
  for (let i = 0; i < segs.length; i++) { const s = segs[i]; flat[i * 4] = s[0]; flat[i * 4 + 1] = s[1]; flat[i * 4 + 2] = s[2]; flat[i * 4 + 3] = s[3]; }
  return visibilityPolygonFlat(x, y, flat, segs.length);
}

/** Point-in-polygon (even-odd), for tests. */
export function inside(poly, px, py) {
  let c = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i]; const yi = poly[i + 1]; const xj = poly[j]; const yj = poly[j + 1];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
