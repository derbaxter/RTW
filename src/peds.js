import { createHumanoid, animateHumanoid, setDead, humanoidLOD } from './humanoid.js';
import { isSafe } from './safe.js';
import { BLOCKS, CELL, HALF } from './city.js';
import { clamp, damp, dampAngle, rand, randInt, pick } from './util.js';
import { fireWeapon } from './weapons.js';
import { toLocal, pushOutOfVehicle } from './physics.js';

const SKIN = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0x5c3a21, 0xd9a066];
const SHIRT = [0xc0392b, 0x2980b9, 0x27ae60, 0xf1c40f, 0x8e44ad, 0xecf0f1, 0x34495e, 0xe67e22, 0x16a085, 0x7f8c8d, 0xd35400, 0x2c3e50, 0xf5b7b1];
const PANTS = [0x2c3e50, 0x1b2631, 0x5d6d7e, 0x6e2c00, 0x283747, 0xd5c4a1, 0x1c1c1c, 0x4a4a4a];
const HAIR = [0x1b1b1b, 0x3b2414, 0x6b4423, 0xd8c078, 0x888888, 0x8b2a14];

// pedestrian crossing table: corner k -> [di, dj, cornerInNeighbour]
const CROSS = [
  [[-1, 0, 1], [0, -1, 3]],
  [[1, 0, 0], [0, -1, 2]],
  [[1, 0, 3], [0, 1, 1]],
  [[-1, 0, 2], [0, 1, 0]],
];

export class Ped {
  constructor(g, x, z, kind = 'civ', look = null) {
    this.g = g; this.kind = kind;
    this.x = x; this.z = z; this.y = 0;
    this.vx = 0; this.vz = 0;
    this.kvx = 0; this.kvy = 0; this.kvz = 0; this.air = 0;
    this.heading = Math.random() * Math.PI * 2;
    this.health = kind === 'cop' ? 100 : kind === 'gang' ? 90 : 50;
    this.state = 'walk';
    this.speed = 1.25 + Math.random() * 0.5;
    this.phase = Math.random() * 10;
    this.fireCd = rand(0.5, 1.5);
    this.losT = 0; this.los = false;
    this.knockT = 0; this.deadT = 0; this.fleeT = 0;
    this.threat = { x, z };
    this.keep = false; this.hostile = kind === 'gang';
    this.radius = 0.35;
    let o;
    if (kind === 'cop') o = { skin: pick(SKIN), shirt: 0x26467f, pants: 0x151d30, hair: 0x111111, cap: 0x111a2e, belt: 0x111111, badge: true, collar: 0x1d3766, gun: true };
    else if (kind === 'gang') o = { skin: pick(SKIN), shirt: 0x6a1b9a, sleeves: 0x1c1c1c, pants: 0x1a1a1a, hair: pick(HAIR), cap: Math.random() < 0.5 ? 0x6a1b9a : undefined, hood: Math.random() < 0.4, beard: Math.random() < 0.4, gun: true };
    else {
      const shirt = pick(SHIRT);
      const female = Math.random() < 0.45;
      o = {
        skin: pick(SKIN), shirt, pants: pick(PANTS), hair: pick(HAIR),
        shoes: pick([0x1c1c1c, 0xeeeeee, 0x5a3a22, 0x2a3550]),
        shortSleeves: Math.random() < 0.4, female,
        longHair: female ? Math.random() < 0.8 : Math.random() < 0.05,
        bald: !female && Math.random() < 0.08, beard: !female && Math.random() < 0.3,
        hood: Math.random() < 0.12,
        sleeves: Math.random() < 0.2 ? pick(SHIRT) : undefined,
        build: (female ? 0.88 : 0.95) + Math.random() * 0.2, height: (female ? 0.9 : 0.95) + Math.random() * 0.11,
      };
      if (o.shortSleeves || o.hood) o.sleeves = shirt;   // hoodies and T-shirts are one colour
      if (o.hood) o.shortSleeves = false;
    }
    if (look) Object.assign(o, look);
    this.armed = !!o.gun;
    this.model = createHumanoid(o);
    this.model.position.set(x, 0, z);
    g.scene.add(this.model);
  }

  get alive() { return this.state !== 'dead'; }

  initNav() {
    const c = this.g.city;
    const i = clamp(Math.floor((this.x + HALF) / CELL), 0, BLOCKS - 1);
    const j = clamp(Math.floor((this.z + HALF) / CELL), 0, BLOCKS - 1);
    let best = 0, bd = Infinity;
    for (let k = 0; k < 4; k++) {
      const p = c.corner(i, j, k);
      const d = Math.hypot(p.x - this.x, p.z - this.z);
      if (d < bd) { bd = d; best = k; }
    }
    this.nav = { i, j, k: best, dir: Math.random() < 0.5 ? 1 : -1 };
  }

  advanceNav() {
    const n = this.nav;
    if (Math.random() < 0.22) {
      const opts = CROSS[n.k].map(([di, dj, k2]) => ({ i: n.i + di, j: n.j + dj, k: k2 }))
        .filter((o) => o.i >= 0 && o.i < BLOCKS && o.j >= 0 && o.j < BLOCKS);
      if (opts.length) { const o = pick(opts); n.i = o.i; n.j = o.j; n.k = o.k; return; }
    }
    n.k = (n.k + n.dir + 4) % 4;
  }

  flee(fromX, fromZ, t = rand(6, 10)) {
    if (this.state === 'dead' || this.state === 'combat' || this.state === 'out') return;
    if (this.state !== 'flee') this.fleeBias = rand(-0.6, 0.6);
    this.state = 'flee';
    this.threat = { x: fromX, z: fromZ };
    this.fleeT = t;
  }

  takeDamage(dmg, byPlayer, dx = 0, dz = 0) {
    if (this.state === 'dead') return;
    const g = this.g;
    if (this.state === 'out') { g.fx.blood(this.x, this.y + 1.2, this.z, dx, dz); return; } // already out of the game
    this.health -= dmg;
    g.fx.blood(this.x, this.y + 1.2, this.z, dx, dz);
    if (this.health <= 0) { this.die(byPlayer); return; }
    if (byPlayer) {
      if (this.kind === 'civ') {
        const P = g.player.getPos();
        this.flee(P.x, P.z);
        g.crime('assault', this.x, this.z);
      } else {
        this.state = 'combat';
        this.hostile = true;
        if (this.kind === 'cop') g.crime('copAssault', this.x, this.z);
      }
    }
  }

  knock(vx, vz, dmg, byPlayer) {
    this.kvx = vx; this.kvz = vz;
    this.kvy = Math.min(7, Math.hypot(vx, vz) * 0.35 + 1.5);
    this.air = 1;
    this.knockT = 1.4;
    setDead(this.model, true);
    this.takeDamage(dmg, byPlayer, vx, vz);
  }

  die(byPlayer) {
    const g = this.g;
    this.state = 'dead';
    this.deadT = 0;
    setDead(this.model, true);
    g.audio.hit(g.distToListener(this.x, this.z));
    if (this.kind !== 'civ' || Math.random() < 0.45) g.pickups.dropCash(this.x + rand(-0.6, 0.6), this.z + rand(-0.6, 0.6), randInt(5, this.kind === 'civ' ? 60 : 120));
    if (this.armed && Math.random() < 0.6) g.pickups.add('pistol', this.x + 0.8, this.z, { life: 25, amount: 12 });
    if (byPlayer) g.crime(this.kind === 'cop' ? 'copKill' : 'murder', this.x, this.z);
  }

  tapOut() {
    this.state = 'out';
    this.hostile = false;
    this.armed = false;
    this.health = 100;
    this.outT = 0;
    this.knockT = 0;
    setDead(this.model, false);
    this.model.userData.body.rotation.y = 0;
    this.model.userData.gun.visible = false;
  }

  update(dt) {
    const g = this.g;
    if (this.air > 0) {
      // ragdoll-ish flight after being hit
      this.x += this.kvx * dt; this.z += this.kvz * dt;
      this.kvy -= 20 * dt;
      this.y += this.kvy * dt;
      const gy = g.city.groundHeight(this.x, this.z);
      if (this.y <= gy) { this.y = gy; this.kvy = 0; this.kvx *= Math.exp(-6 * dt); this.kvz *= Math.exp(-6 * dt); }
      g.colliders.resolveCircle(this, this.radius);
      this.model.userData.body.rotation.y += dt * Math.hypot(this.kvx, this.kvz) * 0.6;
      this.model.position.set(this.x, this.y, this.z);
      if (Math.hypot(this.kvx, this.kvz) < 0.3 && this.y <= gy + 0.01) this.air = 0;
    }
    if (this.state === 'dead') {
      this.deadT += dt;
      // work-safe: nobody dies. After a few seconds seeing stars they get up and wander off, out of the game
      if (isSafe() && this.air <= 0) {
        const cam = g.camera.position;
        if (Math.random() < dt * 14 && Math.hypot(cam.x - this.x, cam.z - this.z) < 60) g.fx.dizzy(this.x, this.y + 0.45, this.z, this.deadT);
        if (this.deadT > 5) this.tapOut();
      }
      return;
    }
    if (this.knockT > 0) {
      this.knockT -= dt;
      if (this.knockT <= 0) {
        setDead(this.model, false);
        this.model.userData.body.rotation.y = 0;
        this.air = 0;
        if (this.kind === 'civ') { const P = g.player.getPos(); this.flee(P.x, P.z); }
      }
      return;
    }

    const pl = g.player, P = pl.getPos();
    const dP = Math.hypot(P.x - this.x, P.z - this.z);

    switch (this.state) {
      case 'walk': {
        if (this.kind === 'cop' && g.wanted.level > 0 && dP < 70) { this.state = 'combat'; break; }
        if (this.hostile && this.kind === 'gang' && dP < 20 && !pl.dead) { this.state = 'combat'; break; }
        const t = g.city.corner(this.nav.i, this.nav.j, this.nav.k);
        if (Math.hypot(t.x - this.x, t.z - this.z) < 0.7) this.advanceNav();
        return this.move(dt, t.x, t.z, this.speed);
      }
      case 'idle': {
        if (this.hostile && dP < 22 && !pl.dead) {
          this.losT -= dt;
          if (this.losT <= 0) { this.losT = 0.4; this.los = g.colliders.lineOfSight(this.x, 1.5, this.z, P.x, 1.5, P.z); }
          if (this.los) this.state = 'combat';
        }
        return this.move(dt, this.x, this.z, 0);
      }
      case 'flee': {
        this.fleeT -= dt;
        if (this.fleeT <= 0) { this.state = 'walk'; this.initNav(); return; }
        const dx = this.x - this.threat.x, dz = this.z - this.threat.z;
        const a = Math.atan2(dx, dz) + this.fleeBias;
        return this.move(dt, this.x + Math.sin(a) * 5, this.z + Math.cos(a) * 5, 5.4);
      }
      case 'combat':
        return this.combat(dt, pl, P, dP);
      case 'out': {
        // a slow, slightly wobbly walk away from the player, still seeing stars for a moment
        this.outT += dt;
        const cam = g.camera.position;
        if (this.outT < 3 && Math.random() < dt * 10 && Math.hypot(cam.x - this.x, cam.z - this.z) < 60) g.fx.dizzy(this.x, this.y + 2, this.z, this.outT);
        const a = Math.atan2(this.x - P.x, this.z - P.z) + Math.sin(this.outT * 2.3) * 0.5;
        return this.move(dt, this.x + Math.sin(a) * 5, this.z + Math.cos(a) * 5, this.outT < 3 ? 0.9 : this.speed);
      }
    }
  }

  combat(dt, pl, P, d) {
    const g = this.g;
    if (this.kind === 'cop' && g.wanted.level === 0) { this.state = 'walk'; this.initNav(); return; }
    if (pl.dead) return this.move(dt, this.x, this.z, 0);
    if (this.kind === 'civ') { this.flee(P.x, P.z); return; }
    this.losT -= dt;
    if (this.losT <= 0) { this.losT = 0.3; this.los = g.colliders.lineOfSight(this.x, 1.5, this.z, P.x, 1.5, P.z); }

    const arrestMode = this.kind === 'cop' && g.wanted.level <= 1;
    if (arrestMode) {
      const pv = pl.vehicle;
      const reach = pv ? pv.t.wid / 2 + 1.6 : 1.4;
      if (d > reach) return this.move(dt, P.x, P.z, 5.2);
      if (!pv || Math.abs(pv.speed) < 1.5) pl.arrestHold(dt);
      return this.move(dt, this.x, this.z, 0, 'aim', P.x, P.z);
    }
    const range = this.kind === 'cop' ? 24 : 18;
    if (d > range || !this.los) return this.move(dt, P.x, P.z, 5);
    this.fireCd -= dt;
    if (this.fireCd <= 0) {
      this.fireCd = rand(0.7, 1.4) * (this.kind === 'gang' ? 1.2 : 1);
      this.shoot(pl, P, d);
    }
    return this.move(dt, this.x, this.z, 0, 'aim', P.x, P.z);
  }

  shoot(pl, P, d) {
    const g = this.g;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const muzzle = { x: this.x + fx * 0.55 + fz * -0.3, y: this.y + 1.42, z: this.z + fz * 0.55 - fx * -0.3 };
    const pv = pl.vehicle;
    const ty = pv ? pv.y + 1.0 : pl.y + 1.2;
    const vel = pl.velocity();
    const acc = clamp(0.62 - d * 0.016 - Math.hypot(vel.x, vel.z) * 0.025, 0.12, 0.62);
    let tx = P.x, tz = P.z, tty = ty;
    if (Math.random() > acc) { tx += rand(-1.6, 1.6); tz += rand(-1.6, 1.6); tty += rand(-0.4, 1.4); }
    let dx = tx - muzzle.x, dy = tty - muzzle.y, dz = tz - muzzle.z;
    const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
    fireWeapon(g, this, 'pistol', muzzle, { x: dx, y: dy, z: dz }, muzzle, { npcScale: this.kind === 'gang' ? 0.32 : 0.3 });
  }

  move(dt, tx, tz, spd, pose = null, faceX, faceZ) {
    const g = this.g;
    const dx = tx - this.x, dz = tz - this.z, d = Math.hypot(dx, dz);
    let vx = 0, vz = 0;
    if (d > 0.05 && spd > 0) { vx = (dx / d) * spd; vz = (dz / d) * spd; }
    this.vx = damp(this.vx, vx, 8, dt); this.vz = damp(this.vz, vz, 8, dt);
    this.x += this.vx * dt; this.z += this.vz * dt;
    g.colliders.resolveCircle(this, this.radius);
    this.y = g.city.groundHeight(this.x, this.z);
    const s = Math.hypot(this.vx, this.vz);
    if (faceX !== undefined) this.heading = dampAngle(this.heading, Math.atan2(faceX - this.x, faceZ - this.z), 12, dt);
    else if (s > 0.2) this.heading = dampAngle(this.heading, Math.atan2(this.vx, this.vz), 10, dt);
    this.phase += dt * s * 3.1;
    animateHumanoid(this.model, this.phase, Math.min(1, s / 2.5), pose);
    this.model.position.set(this.x, this.y, this.z);
    this.model.rotation.y = this.heading;
  }
}

export class PedManager {
  constructor(g) {
    this.g = g;
    this.list = [];
    this.spawnCd = 0;
  }

  spawn(x, z, kind = 'civ', look = null) {
    const p = new Ped(this.g, x, z, kind, look);
    p.initNav();
    this.list.push(p);
    return p;
  }

  remove(p) {
    const i = this.list.indexOf(p);
    if (i >= 0) this.list.splice(i, 1);
    this.g.scene.remove(p.model);
    p.removed = true;
  }

  spawnEjected(v, kind) {
    const lx = Math.cos(v.heading), lz = -Math.sin(v.heading);
    const p = this.spawn(v.x + lx * (v.t.wid / 2 + 0.7), v.z + lz * (v.t.wid / 2 + 0.7), kind);
    if (kind === 'cop') { p.state = 'combat'; p.hostile = true; }
    else { const P = this.g.player; p.flee(P.x, P.z); }
    return p;
  }

  deployCops(v, n) {
    const cops = this.list.filter((p) => p.kind === 'cop' && p.state === 'combat').length;
    const max = this.g.wanted.level * 2 + 2;
    const lx = Math.cos(v.heading), lz = -Math.sin(v.heading);
    for (let k = 0; k < n && cops + k < max; k++) {
      const side = k === 0 ? 1 : -1;
      const p = this.spawn(v.x + lx * side * (v.t.wid / 2 + 0.7), v.z + lz * side * (v.t.wid / 2 + 0.7), 'cop');
      p.state = 'combat';
    }
    v.setDriverVisible(false);
  }

  gunshot(x, z, r, byPlayer, shooter) {
    for (const p of this.list) {
      if (p === shooter || p.state === 'dead' || p.state === 'out') continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d > r) continue;
      if (p.kind === 'civ') p.flee(x, z);
      else if (byPlayer && (p.kind === 'gang' && p.hostile)) p.state = 'combat';
    }
  }

  fill() {
    const P = this.g.player.getPos();
    let n = 0;
    for (let k = 0; k < 300 && n < 30; k++) if (this.trySpawn(P, 10, 110, false)) n++;
  }

  trySpawn(P, minD, maxD, hidden) {
    const c = this.g.city;
    const bi = c.blockIndex(P.x, P.z);
    const i = clamp(bi.i + randInt(-2, 2), 0, BLOCKS - 1), j = clamp(bi.j + randInt(-2, 2), 0, BLOCKS - 1);
    const k = randInt(0, 3);
    const a = c.corner(i, j, k), b = c.corner(i, j, (k + 1) % 4);
    const t = Math.random();
    const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
    const d = Math.hypot(x - P.x, z - P.z);
    if (d < minD || d > maxD) return null;
    if (hidden && d < 90 && this.g.isVisible(x, z)) return null;
    const p = this.spawn(x, z, Math.random() < 0.07 ? 'cop' : 'civ');
    p.nav = { i, j, k: (k + 1) % 4, dir: 1 };
    return p;
  }

  update(dt) {
    for (const p of this.list) p.update(dt);
    const cam = this.g.camera.position;
    for (const p of this.list) humanoidLOD(p.model, Math.hypot(p.x - cam.x, p.z - cam.z));
    this.vehicleHits();
    this.manage(dt);
  }

  vehicleHits() {
    const g = this.g;
    for (const p of this.list) {
      if (p.air > 0 && p.state === 'dead') continue;
      for (const v of g.vehicles.list) {
        if (Math.abs(v.x - p.x) > 4 || Math.abs(v.z - p.z) > 4) continue;
        const [lx, lz] = toLocal(v, p.x, p.z);
        if (Math.abs(lx) > v.t.wid / 2 + 0.3 || Math.abs(lz) > v.t.len / 2 + 0.3) continue;
        const spd = Math.hypot(v.vx, v.vz);
        const byPlayer = v.driver === 'player';
        if (spd > 4.5 && p.state !== 'dead' && p.knockT <= 0) {
          p.knock(v.vx * 1.1, v.vz * 1.1, spd * 7, byPlayer);
          g.audio.thud(g.distToListener(p.x, p.z));
          v.vx *= 0.92; v.vz *= 0.92;
        } else if (p.state !== 'dead' || p.air <= 0) {
          pushOutOfVehicle(p, v, 0.3);
          if (p.kind === 'civ' && p.state === 'walk' && spd > 1) p.flee(v.x, v.z, 3);
        }
      }
    }
  }

  manage(dt) {
    this.spawnCd -= dt;
    if (this.spawnCd > 0) return;
    this.spawnCd = 0.2;
    const g = this.g, P = g.player.getPos();
    let alive = 0;
    for (const p of [...this.list]) {
      const d = Math.hypot(p.x - P.x, p.z - P.z);
      if (p.keep) { alive++; continue; }
      if ((d > 150 && !g.isVisible(p.x, p.z)) || d > 220 || (p.state === 'dead' && p.deadT > 30)) { this.remove(p); continue; }
      if (p.state !== 'dead') alive++;
    }
    const target = Math.round(34 - g.sky.night * 14);
    for (let k = 0; k < 6 && alive < target; k++) if (this.trySpawn(P, 40, 120, true)) alive++;
  }
}
