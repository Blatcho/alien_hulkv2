// GameView: everything visual for one World. Subscribes to sim events for effects and reads
// sim state each frame; never mutates the simulation.
import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { Actors } from './actors.js';
import { FollowCamera } from './camera.js';
import { Fx } from './fx.js';
import { LevelView } from './levelView.js';
import { Lights } from './lights.js';
import { Markers } from './markers.js';
import { Renderer } from './renderer.js';
import { makeStarfield } from './starfield.js';
import { DarknessShader, VisMask } from './visMask.js';
import { WORLD } from '../core/config.js';
import { HULL_CLASSES } from '../gen/classes.js';
import { Rng } from '../core/rng.js';
import { PROPS } from '../gen/templates.js';
import { RARITY } from '../sim/loot.js';

export class GameView {
  constructor(container, world, assets, { retro = false, fog = true, onHitStop = null } = {}) {
    this.world = world;
    this.fog = fog;
    this.onHitStop = onHitStop;
    this.renderer = new Renderer(container, { retro });
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);
    this.camera = new FollowCamera(12.5); // visible world height in metres (zooms 8-26)
    this.renderer.onResize = (w, h) => {
      this.camera.resize(w, h);
      this.camera.pixelLines = this.renderer.lines;
    };

    this.level = new LevelView(world.level, assets);
    this.scene.add(this.level.build());
    this.starfield = makeStarfield();
    this.scene.add(this.starfield);
    this.actors = new Actors(this.scene, assets);
    this.lights = new Lights(this.scene, world.marines.length);
    const look = HULL_CLASSES[world.level.cls]?.look;
    if (look?.sky) this.lights.hemi.color.set(look.sky); // the class's cast to the fill light
    this.fx = new Fx(this.scene, world.physics);
    this.fx.setSteam(steamPoints(world.level)); // pipes venting in the engineering spaces
    this.markers = new Markers(this.scene); // what there is to click, glowing faintly
    this.vis = new VisMask(this.renderer, world.level);
    this.flashes = new Map();
    this.damageFlash = 0;
    this.time = 0;

    const darkness = new ShaderPass(new THREE.ShaderMaterial({
      uniforms: this.vis.uniforms,
      vertexShader: DarknessShader.vertexShader,
      fragmentShader: DarknessShader.fragmentShader,
    }));
    this.renderer.setup(this.scene, this.camera.cam, [darkness]);
    this.precompile();

    const lead = world.squad.leader;
    this.camera.teleport(lead.x + 3 * (world.level.heading ?? 1), lead.y + 2.3);
    this.subscribe();
    this.tmp = new THREE.Vector3();
  }

  subscribe() {
    const w = this.world;
    w.on('shot', ({ marine, weapon, rays }) => {
      const p = this.actors.socket(marine, 'muzzle', this.tmp);
      rays.forEach((r, i) => {
        this.fx.shot(p.x, p.y, p.z, r.x1, r.y1, { weapon, flash: i === 0, casing: i === 0 });
        if (r.wall) this.fx.wallHit(r.x1, r.y1, Math.sign(r.x1 - p.x), rays.length > 1 ? 2 : 6, i === 0 || this.fx.rng() < 0.3);
      });
      this.lights.flash(p.x, p.y, p.z, marine.facing);
      this.flashes.set(marine.id, 1);
      if (weapon === 'breacher' || weapon === 'marksman' || weapon === 'pistol') this.camera.shake(0.05);
      this.camera.push(-marine.facing * 0.012, 0);
    });
    w.on('hit', ({ entity, x, y, dx, fall, spores, plated }) => {
      const dir = Math.sign(dx) || 1;
      if (plated) { this.fx.sparksAt(x, y, -dir, 7); return; } // off the praetorian's plates: sparks, no blood
      if (entity.kind === 'prop' || entity.kind === 'lamp') { this.fx.sparksAt(x, y, -dir, 5); return; }
      if (fall) { this.camera.shake(0.25); this.damageFlash = Math.max(this.damageFlash, 0.5); return; } // a hard landing: no blood
      if (spores) { this.fx.sporesAt(x, y); this.damageFlash = Math.max(this.damageFlash, 0.6); return; } // a lungful of a husk
      if (entity.kind === 'alien') { this.fx.bloodAt(x, y, dir, true, 6); this.fx.sparksAt(x, y, -dir, 2); }
      else if (entity.kind === 'critter') this.fx.bloodAt(x, y, dir, true, 4);
      else if (entity.kind === 'marine') { this.fx.bloodAt(x, y, dir, false, 10); this.camera.shake(0.3); this.damageFlash = 1; }
      else this.fx.bloodAt(x, y, dir, false, 6); // a survivor: blood, but not our flinch
    });
    w.on('kill', ({ entity }) => {
      if (entity.kind === 'alien') {
        this.fx.gibs(entity.x, entity.y, entity.facing * -1);
        this.camera.shake(0.18);
        this.onHitStop?.(0.045);
      } else if (entity.kind === 'critter') this.fx.bloodAt(entity.x, entity.y + 0.2, 1, true, 8);
      else if (entity.kind === 'marine') { this.camera.shake(0.6); this.onHitStop?.(0.12); }
      else this.fx.bloodAt(entity.x, entity.y + 0.2, 1, false, 8); // a survivor
    });
    w.on('strike', () => this.camera.shake(0.2));
    // The praetorian: the plates come off in a shower of sparks; the bulkhead it runs into shakes the deck.
    w.on('plate-cracked', ({ x, y, dx }) => { this.fx.sparksAt(x, y, -(Math.sign(dx) || 1), 18); this.camera.shake(0.12); });
    w.on('praetorian-charge', () => this.camera.shake(0.15));
    w.on('praetorian-hit', () => { this.camera.shake(0.45); this.onHitStop?.(0.05); });
    w.on('praetorian-stunned', ({ x, y, dx }) => { this.fx.sparksAt(x, y, -dx, 24); this.fx.sparksAt(x, y - 0.8, -dx, 12); this.camera.shake(0.55); this.onHitStop?.(0.06); });
    w.on('husk-burst', ({ x, y }) => { this.fx.spores(x, y); this.camera.shake(0.3); this.onHitStop?.(0.06); });
    w.on('equip', ({ marine, item }) => {
      this.actors.refreshLoadout(marine, item.rarity === 'common' ? null : RARITY[item.rarity].color);
    });
    w.on('explosion', ({ x, y, r, grenade }) => {
      this.fx.explosion(x, y, r, { grenade });
      this.lights.explosion(x, y);
      this.camera.shake(0.75);
      this.onHitStop?.(0.06);
      this.damageFlash = Math.max(this.damageFlash, 0.35);
    });
    // Ore dust lit (sim/hazards.js igniteDust): a sheet of flame the length of the room, smoke off the deck.
    w.on('dust-flash', ({ x0, x1, x, y }) => {
      const n = Math.max(2, Math.round((x1 - x0) / 3));
      for (let i = 0; i < n; i++) {
        const fx = x0 + ((i + 0.5) * (x1 - x0)) / n;
        this.fx.bigFlash(fx, y + 1.6, 4.5, 0.16);
        this.fx.plume(fx, y, 1.6);
      }
      this.lights.explosion(x, y + 0.5);
      this.camera.shake(0.9);
      this.onHitStop?.(0.08);
      this.damageFlash = Math.max(this.damageFlash, 0.5);
    });
    w.on('prop-destroyed', ({ entity, prop }) => {
      this.level.destroyProp(prop);
      const def = PROPS[prop.kind] ?? {};
      if (!entity.explosive) { this.fx.propBreak(entity.x, entity.y, def.h ?? 1, Math.sign(entity.x - (entity.lastHitBy?.x ?? entity.x - 1)) || 1); this.camera.shake(0.06); }
      // A console's guts, a shot-out fuse box: it keeps sparking.
      if (prop.kind === 'console' || def.fuse) this.fx.addSparker(prop.id, entity.x, entity.y + (def.h ?? 1) * 0.6);
    });
    // A door off its rails (world.destroyDoor): the panel buckles, metal flies, the lights jump.
    w.on('door-hit', ({ x, y, dx, source }) => { if (source?.kind === 'alien') this.fx.sparksAt(x, y, dx, 3); });
    w.on('door-destroyed', ({ portal, x, y, dx }) => {
      this.level.wreckDoor(portal);
      this.fx.doorBurst(x, y, dx || 1);
      this.lights.explosion(x, y - 0.4);
      this.camera.shake(0.45);
      this.onHitStop?.(0.03);
    });
    w.on('vent-emerge', ({ alien }) => { if (alien.visible) this.camera.shake(0.1); });
    // Ship events: a doorway on fire (the deck going dark is read from the rooms every frame).
    const fireAt = (p) => Math.min(w.level.rooms[p.a].y0, w.level.rooms[p.b].y0);
    w.on('fire', ({ portal }) => { this.level.addFireLight(portal); this.fx.addFire(portal.id, portal.x, fireAt(portal)); });
    w.on('fire-out', ({ portal }) => { this.level.removeFireLight(portal); this.fx.removeFire(portal.id); });
    // Kit: flares light a room for good; grenades are drawn from the sim each frame.
    w.on('flare', ({ room, x, y }) => { this.level.addFlareLight(room, x, y); this.fx.addFlare(room.id, x, y); });
    w.on('shove', ({ alien }) => { this.fx.shove(alien.x, alien.y + 1); this.camera.shake(0.12); });
    // Squad abilities (sim/abilities.js): a flash on the man for the call; the big ones shake the deck.
    w.on('ability', ({ marine, key, x, y, r }) => {
      this.lights.flash(marine.x, marine.y + 1.4, 0.6, 0);
      if (key === 'breach') { this.fx.explosion(x, y, r * 0.6, { grenade: true }); this.lights.explosion(x, y); this.camera.shake(0.55); }
      else if (key === 'overload') {
        this.fx.bigFlash(x, y + 0.6, 3.2, 0.22);
        for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; this.fx.sparksAt(x + Math.cos(a) * r * 0.5, y + 0.4 + Math.abs(Math.sin(a)) * 1.6, Math.cos(a), 4); }
        this.camera.shake(0.3);
      } else if (key === 'pound') { this.fx.plume(x, y, 3); this.fx.shove(x - 1.4, y + 0.5); this.fx.shove(x + 1.4, y + 0.5); this.camera.shake(0.5); }
      else if (key === 'rally' || key === 'triage') this.fx.bigFlash(marine.x, marine.y + 1.2, 1.6, 0.16);
    });
    w.on('called-shot', ({ x, y }) => this.fx.bigFlash(x, y, 1.2, 0.12));
    // Power weapons landing (sim/melee.js): the field discharges.
    w.on('melee-hit', ({ x, y, dir, weapon }) => {
      this.fx.power(x, y, dir, weapon);
      this.lights.flash(x, y, 0.4, dir);
      this.camera.shake(weapon === 'fists' ? 0.2 : 0.12);
    });
    // Set pieces: a hacked sentry firing, eggs burnt or shot, a cryo pod opening, a door cut open.
    w.on('sentry-shot', ({ sentry, x0, y0, x1, y1, hit }) => {
      const z = sentry.prop.z;
      const head = this.level.props.get(sentry.prop.id)?.obj.getObjectByName('turret_head');
      if (head) head.scale.x = sentry.facing; // the guns swing round to it
      this.fx.shot(x0, y0, z + 0.3, x1, y1, { weapon: 'carbine', casing: false });
      this.lights.flash(x0, y0, z + 0.4, sentry.facing);
      if (!hit) this.fx.sparksAt(x1, y1, -sentry.facing, 3);
    });
    w.on('eggs-burnt', ({ prop }) => { this.fx.burn(prop.x, this.world.level.rooms[prop.room].y0); this.level.destroyProp(prop); });
    w.on('eggs-shot', ({ prop }) => {
      const y = this.world.level.rooms[prop.room].y0;
      this.fx.bloodAt(prop.x, y + 0.5, 1, true, 16);
      this.fx.splat(prop.x, y + 0.05, 1.8);
      this.level.destroyProp(prop);
    });
    w.on('hatch', ({ prop }) => this.fx.bloodAt(prop.x, this.world.level.rooms[prop.room].y0 + 0.5, -1, true, 10));
    w.on('pod-opened', ({ prop }) => this.fx.vapour(prop.x, this.world.level.rooms[prop.room].y0));
    w.on('unlocked', ({ portal, cut }) => { if (cut) this.fx.sparksAt(portal.x, this.world.level.rooms[portal.a].y0 + 1.2, 1, 30); });
    w.on('power-out', () => this.camera.shake(0.15));
    // The Defend guns going down either side of the squad (they fire through 'sentry-shot').
    w.on('defend', ({ guns }) => {
      for (const g of guns) {
        this.level.addProp(this.world.level.rooms[g.room], g.prop);
        const head = this.level.props.get(g.prop.id)?.obj.getObjectByName('turret_head');
        if (head) head.scale.x = g.facing; // each covers its own side
      }
      this.camera.shake(0.08);
    });
    // A barricade on the walking line coming apart.
    w.on('barricade-down', ({ prop, room }) => {
      this.level.destroyProp(prop);
      this.fx.sparksAt(prop.x, room.y0 + 0.8, 1, 30);
      this.camera.shake(0.2);
    });
    w.on('acid', ({ x, y }) => this.fx.acidSplash(x, y));
    // Breakables (sim/hazards.js): a weak bulkhead blown open, fires where blasts were, a fuse box going.
    w.on('breach', ({ breach, wall }) => {
      const y = w.level.rooms[breach.a].y0;
      this.level.openBreach(breach.id);
      this.fx.explosion(breach.x, y + 1.3, wall ? 3 : 2.4);
      this.fx.sparksAt(breach.x, y + 1.5, 1, 30);
      if (wall) { this.fx.chunks(breach.x, y, 1, 7, 1.1); this.fx.chunks(breach.x, y, -1, 7, 1.1); }
      this.lights.explosion(breach.x, y + 1.3);
      this.camera.shake(wall ? 0.65 : 0.5);
      this.onHitStop?.(wall ? 0.06 : 0.04);
    });
    // A bulkhead under a blast (world.damageWall): plating rings, dust and chips come off it.
    w.on('wall-hit', ({ x, y, dx }) => {
      const dir = Math.sign(dx) || 1;
      this.fx.wallHit(x, y, -dir, 12, false);
      this.fx.wallHit(x, y - 0.8, -dir, 4, false);
      this.fx.chunks(x, y - 1, dir, 3, 0.6);
      this.camera.shake(0.12);
    });
    // The deck plating under a blast (world.damageFloor): chips off it.
    w.on('floor-hit', ({ x, y }) => { this.fx.chunks(x, y, 1, 2, 0.5); this.fx.chunks(x, y, -1, 2, 0.5); });
    // A floor panel blown through (world.holeFloor): the hole opens; plating and smoke pour into the room below.
    w.on('floor-hole', ({ floor, x, y }) => {
      this.level.openFloor(floor);
      this.fx.explosion(x, y + 0.4, 2.2);
      this.fx.plume(x, y - 1.2, 1.4);
      for (const dir of [-1, 1]) { this.fx.chunks(x, y, dir, 5, 1.0); this.fx.chunks(x, y - WORLD.DECK_H + 0.3, dir, 7, 1.2); }
      this.lights.explosion(x, y - 1.5);
      this.camera.shake(0.7);
      this.onHitStop?.(0.06);
    });
    // Someone down through it (world.landed): dust off the deck where he lands.
    w.on('landed', ({ x, y }) => { this.fx.chunks(x, y - 0.3, 1, 2, 0.35); this.fx.chunks(x, y - 0.3, -1, 2, 0.35); this.camera.shake(0.18); });
    // A lamp shot out (sim/hazards.js breakLamp): a pop of light, glass and sparks, the fixture dark.
    w.on('lamp-out', ({ lamp, x, y, by, last }) => {
      const dir = Math.sign(x - (by?.x ?? x - 1)) || 1;
      this.level.breakLamp(lamp.id);
      this.fx.bigFlash(x, y + 0.3, 0.7, 0.07);
      this.fx.sparksAt(x, y + 0.2, -dir, 18);
      this.fx.sparksAt(x, y + 0.2, dir, 6);
      this.fx.chunks(x, y - 0.3, dir, 3, 0.45);
      this.camera.shake(last ? 0.14 : 0.05);
    });
    w.on('blast-fire', ({ id, x, y, room }) => { this.level.addBlastLight(id, x, y, room); this.fx.addFire(id, x, y); });
    w.on('blast-fire-out', ({ id }) => { this.level.removeBlastLight(id); this.fx.removeFire(id); });
    w.on('fuse-blown', ({ x, y, prop }) => { this.fx.sparksAt(x, y + 1.6, 1, 28); if (prop) this.fx.addSparker(`fuse${prop.id}`, x, y + 1.5); this.camera.shake(0.08); });
    // Welds (door controls, vents): a glowing bead that cools; cutting a door burns it away.
    w.on('welded', ({ portal }) => {
      const y = fireAt(portal);
      this.level.weld(`d${portal.id}`, portal.x, y + 1.5, 0.14, 2.9, 1.05);
      this.fx.sparksAt(portal.x, y + 1.2, 1, 30);
    });
    w.on('cut', ({ portal }) => {
      this.level.unweld(`d${portal.id}`);
      this.fx.sparksAt(portal.x, fireAt(portal) + 1.2, -1, 40);
      this.camera.shake(0.2);
    });
    w.on('vent-welded', ({ vent }) => {
      const room = w.level.rooms[vent.room];
      const y = vent.ceiling ? room.y1 - 0.08 : room.y0 + 0.45;
      this.level.weld(`v${vent.id}`, vent.x, y, 1.05, vent.ceiling ? 0.12 : 0.62, WORLD.BACK_Z + 0.25);
      this.fx.sparksAt(vent.x, y, 1, 24);
    });
  }

  /**
   * Compile every shader the level can need now, instead of on first sight (which stalls
   * frames mid-game: the camera then jumps - it looked like flicker). Hidden objects are
   * made visible for the compile pass.
   */
  precompile() {
    const hidden = [];
    this.scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
    try { this.renderer.gl.compile(this.scene, this.camera.cam); } catch (err) { console.warn('[game] precompile', err); }
    for (const o of hidden) o.visible = false;
  }

  setRetro(on) { this.renderer.setRetro(on); }

  render(alpha, dt) {
    const w = this.world;
    this.time += dt;
    this.level.update(dt, this.time);
    const entities = [...w.marines, ...w.aliens, ...w.critters, ...w.survivors];
    this.actors.update(dt, alpha, entities);

    // Camera: squad centre with look-ahead in the heading, a little above the floor.
    const sq = w.squad;
    const alive = sq.order.length ? sq.order : w.marines;
    // Follow the same interpolated positions the actors are drawn at - using raw sim
    // positions (which advance in whole steps) makes the whole scene judder by a pixel.
    const lerp = (a, b) => a + (b - a) * alpha;
    // Lead: the player's marine, looking the way he faces (gently - he turns a lot in a fight).
    const you = w.lead && w.player?.alive ? w.player : null;
    const cx = you ? lerp(you.prevX, you.x) : alive.reduce((s, m) => s + lerp(m.prevX, m.x), 0) / alive.length;
    const lead = you ?? alive[0];
    const ahead = you ? you.facing * 2.2 : sq.heading * 3.2;
    this.lookAhead = (this.lookAhead ?? ahead) + (ahead - (this.lookAhead ?? 0)) * Math.min(1, dt * (you ? 1.1 : 1.5));
    this.camera.update(dt, cx + this.lookAhead, lerp(lead.prevY, lead.y) + 2.3);
    this.starfield.userData.update(this.camera, dt);

    for (const [id, v] of this.flashes) this.flashes.set(id, Math.max(0, v - dt * 14));
    this.updateRig(dt);
    this.lights.update(dt, w.marines, (m) => this.actors.socket(m, 'light', this.tmp), w.settings.flashlight, this.level.lamps, this.camera.center, this.rig);

    this.vis.update(w, this.flashes, this.rig);
    this.vis.setView(this.camera.bounds(), this.fog);
    this.fx.syncAcid(w.projectiles, w.pools);
    this.fx.syncGrenades(w.gear.grenades);
    this.fx.update(dt, this.camera.center);
    this.markers.update(w, dt);

    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.5);
    this.renderer.grade.uniforms.damage.value = this.damageFlash * 0.8 + (w.uplink ? 0.25 + 0.15 * Math.sin(this.time * 6) : 0);
    this.renderer.render(dt);
  }

  /**
   * Flashlight rig, shared by the spotlight, the beam sprite and the fog-of-war cone so they
   * always agree and never snap:
   *   fx     signed beam direction along x. Turning sweeps it through 0 (beam pointing at the
   *          camera - foreshortened to nothing) to the other side over ~0.2 s.
   *   climb  0..1 fade while on a LADDER (facing the wall; stair steps don't count).
   *   reach  eased distance to the first wall, cast from the body (a muzzle poking into a door
   *          used to start the ray inside it and blink the beam on and off).
   */
  updateRig(dt) {
    this.rig ??= new Map();
    for (const m of this.world.marines) {
      let r = this.rig.get(m.id);
      if (!r) { r = { fx: m.facing, climb: 0, reach: 20 }; this.rig.set(m.id, r); }
      const climbing = m.mode === 'climb' || (m.mode === 'step' && Math.abs(m.z) > 1.25);
      const step = dt / 0.2 * 2;
      r.fx += Math.sign(m.facing - r.fx) * Math.min(Math.abs(m.facing - r.fx), step);
      r.climb += ((climbing ? 1 : 0) - r.climb) * Math.min(1, dt * 6);
      const side = Math.sign(r.fx) || m.facing;
      const pitch = m.pitch ?? -0.05;
      const hit = this.world.physics.raycast(m.x, m.y + 1.35 * (m.scale ?? 1), side * Math.cos(pitch), Math.sin(pitch), 30);
      const want = Math.max(0.2, (hit?.dist ?? 30) - 0.85);
      r.reach += (want - r.reach) * Math.min(1, dt * 10);
    }
  }

  /** World -> CSS pixel coordinates (for DOM barks and markers). */
  toScreen(x, y, z = 0) {
    const v = this.tmp.set(x, y, z).project(this.camera.cam);
    return { x: (v.x + 1) / 2 * this.renderer.width, y: (1 - v.y) / 2 * this.renderer.height };
  }
}

/** Where the ship vents: a pipe or two in each engineering space, from the seed. */
function steamPoints(level) {
  const rng = new Rng(level.seed, 'steam');
  const out = [];
  for (const r of level.rooms) {
    if (r.exterior) continue;
    const n = r.type === 'engineering' || r.type === 'reactor' ? 2 : r.type === 'corridor' && rng.chance(0.35) ? 1 : 0;
    for (let i = 0; i < n && r.x1 - r.x0 > 5; i++) {
      out.push({ x: rng.float(r.x0 + 1.5, r.x1 - 1.5), y: r.y0 + rng.float(1.4, 3.4), dir: rng.chance(0.5) ? 1 : -1 });
    }
  }
  return out;
}
