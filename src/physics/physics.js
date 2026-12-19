// Rapier 2D wrapper. Rapier is the authority for "what does a ray hit": line of sight,
// hitscan bullets, and tumbling debris (casings, gibs). Characters are NOT physics-driven -
// they move along the nav graph and just drag kinematic hitboxes around for the raycasts.
//
// Collision groups are 32-bit (membership << 16) | filter.
import RAPIER from '@dimforge/rapier2d-compat';
import { WORLD } from '../core/config.js';

const { DOOR_H } = WORLD;

export const G = { WORLD: 1, MARINE: 2, ALIEN: 4, CRITTER: 8, DEBRIS: 16, PROP: 32, SURVIVOR: 64 };
const groups = (member, filter) => ((member & 0xffff) << 16) | (filter & 0xffff);

let ready = null;
let ray = null; // one Ray for every cast: castRay copies it into WASM, so it is safe to reuse
/** Must resolve before constructing Physics (loads the embedded WASM). */
export function initPhysics() {
  ready ??= RAPIER.init();
  return ready;
}

export class Physics {
  constructor(level) {
    this.world = new RAPIER.World({ x: 0, y: -18 });
    this.doors = new Map();       // portal id -> collider
    this.doorHandles = new Map(); // collider handle -> portal id (a ray that stops at a door says so)
    this.breaches = new Map();    // breach id -> the weak bulkhead's lower collider (gone once blown)
    this.walls = new Map();       // wall id -> {col, s}: a bulkhead that can come down, whole until it does (openBreach)
    this.slabs = new Map();       // slab solid -> collider: the deck plating, swapped for the pieces either side of a hole (openFloor)
    this.fixed = null;
    this.hitboxes = new Map();    // entity id -> {body, collider, entity}
    this.byCollider = new Map();  // collider handle -> entity
    this.debris = [];
    this.maxDebris = 90;

    const fixed = this.fixed = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    for (const s of level.solids) {
      const col = this.solid(s);
      if (s.kind === 'door') { this.doors.set(s.portal, col); this.doorHandles.set(col.handle, s.portal); }
      if (s.kind === 'breach') this.breaches.set(s.breach, col);
      if (s.kind === 'bulkhead' && s.wall !== undefined) this.walls.set(s.wall, { col, s });
      if (s.kind === 'slab') this.slabs.set(s, col);
    }
    // Every floor gets a thin solid lip on the walking line so debris lands on the walkway,
    // even above shaft openings (the openings sit behind the walkway in depth).
    for (const r of level.rooms) {
      const desc = RAPIER.ColliderDesc.cuboid((r.x1 - r.x0) / 2, 0.05)
        .setTranslation((r.x0 + r.x1) / 2, r.y0 - 0.05)
        .setCollisionGroups(groups(G.DEBRIS, G.DEBRIS));
      this.world.createCollider(desc, fixed);
    }
    for (const p of level.portals) if (p.kind === 'door') this.setDoor(p.id, p.open);
  }

  setDoor(portalId, open) {
    this.doors.get(portalId)?.setEnabled(!open);
  }

  /** A fixed box of the ship's structure. */
  solid(s) {
    const desc = RAPIER.ColliderDesc.cuboid((s.x1 - s.x0) / 2, (s.y1 - s.y0) / 2)
      .setTranslation((s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2)
      .setCollisionGroups(groups(G.WORLD, 0xffff))
      .setFriction(0.8)
      .setRestitution(0.15);
    return this.world.createCollider(desc, this.fixed);
  }

  /**
   * A bulkhead blown through (world.breach): a weak one loses its lower collider; any other
   * (gen/populate.js placeWalls) is whole until now, and is swapped for its lintel.
   */
  openBreach(id) {
    const weak = this.breaches.get(id);
    if (weak) { weak.setEnabled(false); return; }
    const wall = this.walls.get(id);
    if (!wall || wall.open) return;
    wall.open = true;
    wall.col.setEnabled(false);
    this.solid({ ...wall.s, y0: wall.s.y0 + DOOR_H });
  }

  /**
   * A floor panel blown through (gen/level.js openFloor): the slab's collider goes, the pieces
   * either side of the hole take its place.
   */
  openFloor(gone, pieces) {
    const col = this.slabs.get(gone);
    if (col) { col.setEnabled(false); this.slabs.delete(gone); }
    for (const s of pieces) this.slabs.set(s, this.solid(s));
  }

  /** Kinematic box that follows an entity (bottom-centre anchored). */
  addHitbox(entity, w, h, group) {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(entity.x, entity.y + h / 2),
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(w / 2, h / 2).setCollisionGroups(groups(group, G.WORLD)).setSensor(true),
      body,
    );
    const hb = { body, collider, entity, h };
    this.hitboxes.set(entity.id, hb);
    this.byCollider.set(collider.handle, entity);
    return hb;
  }

  /** Follow the entity: box standing on its feet, or centred on `center` (aliens on walls/ceilings). */
  moveHitbox(entity, height, center = null) {
    const hb = this.hitboxes.get(entity.id);
    if (!hb) return;
    if (height && Math.abs(height - hb.h) > 0.01) {
      hb.collider.setHalfExtents({ x: hb.collider.halfExtents().x, y: height / 2 });
      hb.h = height;
    }
    hb.body.setNextKinematicTranslation(center ?? { x: entity.x, y: entity.y + hb.h / 2 });
  }

  setHitboxEnabled(entity, on) { this.hitboxes.get(entity.id)?.collider.setEnabled(on); }

  removeHitbox(entity) {
    const hb = this.hitboxes.get(entity.id);
    if (!hb) return;
    this.byCollider.delete(hb.collider.handle);
    this.world.removeRigidBody(hb.body);
    this.hitboxes.delete(entity.id);
  }

  step(dt) {
    this.world.timestep = dt;
    this.world.step();
  }

  /**
   * First thing hit along a ray. `mask` = which groups can be hit (default: world only).
   * @returns {{x:number,y:number,dist:number,entity:object|null,door:number|null}|null} (`door`: the portal
   *   whose shut panel stopped the ray)
   */
  raycast(x, y, dx, dy, maxDist, mask = G.WORLD) {
    const len = Math.hypot(dx, dy) || 1;
    const nx = dx / len;
    const ny = dy / len;
    ray ??= new RAPIER.Ray({ x: 0, y: 0 }, { x: 0, y: 0 });
    ray.origin.x = x; ray.origin.y = y; ray.dir.x = nx; ray.dir.y = ny;
    // (Sensors are only ever entity hitboxes, which the group mask already admits or excludes,
    // so no per-candidate predicate: each one was a WASM -> JS call.)
    const hit = this.world.castRay(ray, maxDist, true, undefined, groups(0xffff, mask));
    if (!hit) return null;
    const d = hit.timeOfImpact;
    return { x: x + nx * d, y: y + ny * d, dist: d, entity: this.byCollider.get(hit.collider.handle) ?? null, door: this.doorHandles.get(hit.collider.handle) ?? null };
  }

  /** Clear line between two points (walls and closed doors block). */
  los(x0, y0, x1, y1) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const d = Math.hypot(dx, dy);
    if (d < 1e-3) return true;
    ray ??= new RAPIER.Ray({ x: 0, y: 0 }, { x: 0, y: 0 });
    ray.origin.x = x0; ray.origin.y = y0; ray.dir.x = dx / d; ray.dir.y = dy / d;
    return !this.world.castRay(ray, d - 0.05, true, undefined, groups(0xffff, G.WORLD));
  }

  /** Spawn a tumbling debris piece (casing, gib). Oldest pieces are recycled. */
  spawnDebris(kind, x, y, vx, vy, spin, size = 0.06) {
    if (this.debris.length >= this.maxDebris) {
      const old = this.debris.shift();
      this.world.removeRigidBody(old.body);
    }
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y).setLinvel(vx, vy).setAngvel(spin).setCcdEnabled(true),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(size, size * 0.6).setDensity(2).setRestitution(0.35).setFriction(0.7)
        .setCollisionGroups(groups(G.DEBRIS, G.WORLD | G.DEBRIS)),
      body,
    );
    const d = { kind, body, born: performance.now?.() ?? 0, size };
    this.debris.push(d);
    return d;
  }

  dispose() {
    this.world.free();
  }
}
