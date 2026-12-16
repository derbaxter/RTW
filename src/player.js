import { createHumanoid, animateHumanoid, setDead } from './humanoid.js';
import { WEAPONS, WEAPON_ORDER, fireWeapon } from './weapons.js';
import { WORLD_LIMIT } from './city.js';
import { clamp, damp, dampAngle } from './util.js';
import { toLocal, pushOutOfVehicle } from './physics.js';

export class Player {
  constructor(g) {
    this.g = g;
    this.model = createHumanoid({ skin: 0xd9a066, shirt: 0xb3262b, sleeves: 0x8f1d21, pants: 0x1c2a44, hair: 0x1a1a1a, shoes: 0xf2f2f2 });
    g.scene.add(this.model);
    this.x = 0; this.z = 0; this.y = 0;
    this.vx = 0; this.vz = 0; this.vy = 0;
    this.heading = Math.PI;
    this.health = 100; this.armor = 0; this.money = 0;
    this.ammo = { fist: Infinity, pistol: 68, smg: 0, shotgun: 0 };
    this.weapon = 'pistol';
    this.vehicle = null;
    this.dead = false;
    this.fireCd = 0; this.punchT = 0; this.shootPoseT = 0;
    this.phase = 0; this.aiming = false; this.grounded = true;
    this.arrestT = 0; this.knockT = 0; this.carHitCd = 0;
  }

  getPos() { return this.vehicle || this; }
  velocity() { return this.vehicle ? { x: this.vehicle.vx, z: this.vehicle.vz } : { x: this.vx, z: this.vz }; }

  owned(w) { return w === 'fist' || this.ammo[w] > 0; }

  switchWeapon(w) {
    if (!this.owned(w) || w === this.weapon) return;
    this.weapon = w;
    this.g.audio.click();
  }

  cycleWeapon(dir) {
    const own = WEAPON_ORDER.filter((w) => this.owned(w));
    const i = own.indexOf(this.weapon);
    this.switchWeapon(own[(i + dir + own.length) % own.length]);
  }

  giveWeapon(w, ammo) {
    const had = this.owned(w);
    this.ammo[w] += ammo;
    if (!had && w !== 'fist') this.weapon = w;
  }

  placeAt(x, z, heading = this.heading) {
    this.x = x; this.z = z; this.y = this.g.city.groundHeight(x, z);
    this.vx = this.vz = this.vy = 0;
    this.heading = heading;
  }

  reset(spot) {
    this.dead = false;
    this.health = 100;
    this.armor = 0;
    this.arrestT = 0;
    this.knockT = 0;
    setDead(this.model, false);
    this.model.visible = true;
    this.placeAt(spot.x, spot.z, Math.PI);
    if (!this.owned(this.weapon)) this.weapon = 'fist';
  }

  takeDamage(d, cause) {
    if (this.dead) return;
    if (this.armor > 0 && cause !== 'fall') {
      const a = Math.min(this.armor, d * 0.7);
      this.armor -= a; d -= a;
    }
    this.health -= d;
    this.g.hud.hurt();
    this.g.input.rumble(Math.min(1, 0.25 + d / 60), 0.3, 160);
    if (this.health <= 0) { this.health = 0; this.g.playerDown('dead'); }
  }

  arrestHold(dt) {
    if (this.dead) return;
    this.arrestT += dt * 2.4;
    if (this.arrestT > 2.2) this.g.playerDown('busted');
  }

  update(dt) {
    const g = this.g, inp = g.input;
    this.carHitCd -= dt;
    this.arrestT = Math.max(0, this.arrestT - dt * 0.8);
    if (this.dead) {
      if (this.downKind === 'busted') animateHumanoid(this.model, 0, 0, 'hands');
      return;
    }
    for (let k = 0; k < 4; k++) if (inp.hit('Digit' + (k + 1))) this.switchWeapon(WEAPON_ORDER[k]);
    if (inp.mouse.wheel && !this.vehicle) this.cycleWeapon(inp.mouse.wheel > 0 ? 1 : -1);
    if (inp.padWeapon && !this.vehicle) this.cycleWeapon(inp.padWeapon);

    if (this.vehicle) return this.updateDriving(dt);
    this.updateOnFoot(dt);
  }

  updateDriving(dt) {
    const g = this.g, inp = g.input, v = this.vehicle;
    const pad = inp.pad;
    const thr = (inp.down('KeyW') || inp.down('ArrowUp') ? 1 : 0) - (inp.down('KeyS') || inp.down('ArrowDown') ? 1 : 0) + pad.rt - pad.lt;
    const steer = (inp.down('KeyD') || inp.down('ArrowRight') ? 1 : 0) - (inp.down('KeyA') || inp.down('ArrowLeft') ? 1 : 0) + pad.lx;
    v.inputs.throttle = clamp(thr, -1, 1);
    v.inputs.steer = clamp(steer, -1, 1);
    v.inputs.handbrake = inp.down('Space');
    this.x = v.x; this.z = v.z; this.y = v.y; this.heading = v.heading;
    if (inp.hit('KeyH')) {
      g.audio.horn(0);
      for (const p of g.peds.list) if (p.kind === 'civ' && p.state === 'walk' && Math.hypot(p.x - v.x, p.z - v.z) < 12) p.flee(v.x, v.z, 2.5);
    }
    if (inp.hit('KeyF')) this.exitVehicle();
  }

  updateOnFoot(dt) {
    const g = this.g, inp = g.input, cam = g.camRig;
    const wep = WEAPONS[this.weapon];
    const fx = Math.sin(cam.yaw), fz = Math.cos(cam.yaw);
    const rx = -fz, rz = fx;
    let mx = 0, mz = 0;
    if (inp.down('KeyW') || inp.down('ArrowUp')) { mx += fx; mz += fz; }
    if (inp.down('KeyS') || inp.down('ArrowDown')) { mx -= fx; mz -= fz; }
    if (inp.down('KeyD') || inp.down('ArrowRight')) { mx += rx; mz += rz; }
    if (inp.down('KeyA') || inp.down('ArrowLeft')) { mx -= rx; mz -= rz; }
    // analog stick: direction plus how far it is pushed (gentle push = walk)
    let mag = 1;
    if (!mx && !mz && (inp.pad.lx || inp.pad.ly)) {
      const sx = inp.pad.lx, sy = -inp.pad.ly;
      mx = fx * sy + rx * sx; mz = fz * sy + rz * sx;
      mag = Math.min(1, Math.hypot(sx, sy));
    }
    const len = Math.hypot(mx, mz);
    this.aiming = inp.aimHeld && !wep.melee;
    if (inp.padAimPressed && this.aiming) this.aimAssist();
    const sprint = inp.down('ShiftLeft') || inp.down('ShiftRight');
    const spd = (this.aiming ? 2.6 : sprint ? 7.8 : 4.2) * (mag < 0.55 && !sprint ? Math.max(0.35, mag / 0.55) : 1);
    let tvx = 0, tvz = 0;
    if (len > 0) { tvx = (mx / len) * spd; tvz = (mz / len) * spd; }
    if (this.knockT > 0) { this.knockT -= dt; tvx = this.vx; tvz = this.vz; }
    this.vx = damp(this.vx, tvx, this.knockT > 0 ? 2 : 12, dt);
    this.vz = damp(this.vz, tvz, this.knockT > 0 ? 2 : 12, dt);

    if (inp.hit('Space') && this.grounded) { this.vy = 6.5; this.grounded = false; }
    this.vy -= 22 * dt;
    this.y += this.vy * dt;
    const gy = g.city.groundHeight(this.x, this.z);
    if (this.y <= gy) { this.y = gy; this.vy = 0; this.grounded = true; }

    this.x += this.vx * dt;
    this.z += this.vz * dt;
    g.colliders.resolveCircle(this, 0.35);
    this.collideVehicles();
    const L = WORLD_LIMIT - 1;
    this.x = clamp(this.x, -L, L); this.z = clamp(this.z, -L, L);

    const shooting = inp.fireHeld && !wep.melee;
    if (this.aiming || shooting || this.shootPoseT > 0) this.heading = dampAngle(this.heading, cam.yaw, 25, dt);
    else if (len > 0) this.heading = dampAngle(this.heading, Math.atan2(tvx, tvz), 12, dt);

    this.fireCd -= dt;
    this.punchT -= dt;
    this.shootPoseT -= dt;
    if (inp.fireHeld && this.fireCd <= 0 && (wep.auto || inp.firePressed)) this.fire();

    // stop here once aboard: on a bike the model is now seated in the bike's frame, and the on-foot
    // pose and world position below would throw it off the seat
    if (inp.hit('KeyF')) { this.tryEnter(); if (this.vehicle) return; }

    const s = Math.hypot(this.vx, this.vz);
    this.phase += dt * s * (sprint ? 2.3 : 3.0);
    const pose = this.punchT > 0 ? 'punch' : this.aiming || this.shootPoseT > 0 ? 'aim' : null;
    animateHumanoid(this.model, this.phase, Math.min(1, s / 3), pose, -cam.pitch * 0.8);
    this.model.userData.gun.visible = !wep.melee;
    this.model.position.set(this.x, this.y, this.z);
    this.model.rotation.y = this.heading;
  }

  // controller aim assist: when the aim trigger is pulled, snap to the closest target near the crosshair
  aimAssist() {
    const g = this.g, cam = g.camRig;
    const eye = { x: this.x, y: this.y + 1.5, z: this.z };
    const cands = [];
    for (const p of g.peds.list) if (p.state !== 'dead' && p.state !== 'out') cands.push({ x: p.x, y: p.y + 1.2, z: p.z, pri: p.kind === 'civ' ? 1 : 0 });
    if (g.net && g.net.online) for (const r of g.net.targets()) cands.push({ x: r.x, y: r.y + 1.2, z: r.z, pri: 0 });
    let best = null, bestScore = Infinity;
    for (const c of cands) {
      const dx = c.x - eye.x, dy = c.y - eye.y, dz = c.z - eye.z, d = Math.hypot(dx, dy, dz);
      if (d < 1.5 || d > 45) continue;
      const ang = Math.acos(Math.min(1, (dx * cam.dir.x + dy * cam.dir.y + dz * cam.dir.z) / d));
      if (ang > 0.4) continue;
      if (!g.colliders.lineOfSight(eye.x, eye.y, eye.z, c.x, c.y, c.z)) continue;
      const score = ang * 2 + d / 45 + c.pri * 0.6; // prefer cops and gangs over bystanders
      if (score < bestScore) { bestScore = score; best = c; }
    }
    if (!best) return;
    const dx = best.x - eye.x, dy = best.y - eye.y, dz = best.z - eye.z;
    cam.yaw = Math.atan2(dx, dz);
    cam.pitch = -Math.atan2(dy, Math.hypot(dx, dz));
    cam.mouseT = 0;
  }

  collideVehicles() {
    const g = this.g;
    for (const v of g.vehicles.list) {
      if (Math.abs(v.x - this.x) > 5 || Math.abs(v.z - this.z) > 5) continue;
      const [lx, lz] = toLocal(v, this.x, this.z);
      if (Math.abs(lx) > v.t.wid / 2 + 0.35 || Math.abs(lz) > v.t.len / 2 + 0.35) continue;
      const spd = Math.hypot(v.vx, v.vz);
      // another player's car: their client decides the hit (net.js runOver), this only keeps us out of it
      if (spd > 5 && !v.remote && this.carHitCd <= 0 && this.y < v.y + 0.8) {
        this.carHitCd = 0.8;
        this.takeDamage(spd * 2.2, 'car');
        this.vx = v.vx * 1.2; this.vz = v.vz * 1.2; this.vy = 4; this.grounded = false;
        this.knockT = 0.7;
        g.fx.blood(this.x, this.y + 1, this.z, v.vx, v.vz);
        g.audio.thud(0);
      }
      // standing on a roof?
      if (this.y > v.y + v.t.h - 0.4) { this.y = Math.max(this.y, v.y + v.t.h); this.vy = Math.max(this.vy, 0); this.grounded = true; continue; }
      pushOutOfVehicle(this, v, 0.35);
    }
  }

  fire() {
    const g = this.g, wep = WEAPONS[this.weapon], cam = g.camRig;
    this.fireCd = wep.rate;
    if (wep.melee) {
      this.punchT = 0.18;
      g.audio.punch();
      const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
      for (const p of g.peds.list) {
        if (p.state === 'dead') continue;
        const dx = p.x - this.x, dz = p.z - this.z, d = Math.hypot(dx, dz);
        if (d < 1.7 && (dx * fx + dz * fz) / (d || 1) > 0.4) {
          p.takeDamage(wep.dmg, true, fx, fz);
          if (p.state !== 'dead') { p.x += fx * 0.4; p.z += fz * 0.4; }
          break;
        }
      }
      if (g.net && g.net.online) {
        g.net.sendShot('fist', this, { x: fx, y: 0, z: fz }, this, 0);
        for (const r of g.net.targets()) {
          const dx = r.x - this.x, dz = r.z - this.z, d = Math.hypot(dx, dz);
          if (d < 1.7 && (dx * fx + dz * fz) / (d || 1) > 0.4) { g.net.sendHit(r.id, wep.dmg, 'p'); break; }
        }
      }
      return;
    }
    if (this.ammo[this.weapon] <= 0) { g.audio.click(); this.cycleWeapon(-1); return; }
    this.ammo[this.weapon]--;
    this.shootPoseT = 0.6;
    this.heading = cam.yaw;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const muzzle = { x: this.x + fx * 0.75 - fz * 0.33, y: this.y + 1.42, z: this.z + fz * 0.75 + fx * 0.33 };
    const o = cam.cam.position, dir = cam.dir;
    const tMin = cam.curDist + 0.4;
    fireWeapon(g, this, this.weapon, { x: o.x, y: o.y, z: o.z }, dir, muzzle, { tMin });
    if (g.net) g.net.sendShot(this.weapon, o, dir, muzzle, tMin);
    cam.kick(this.weapon === 'shotgun' ? 0.035 : this.weapon === 'smg' ? 0.006 : 0.015);
    if (this.weapon === 'shotgun') g.input.rumble(0.7, 0.5, 140);
    else g.input.rumble(0.1, this.weapon === 'smg' ? 0.25 : 0.4, this.weapon === 'smg' ? 45 : 80);
    if (this.ammo[this.weapon] <= 0) this.cycleWeapon(-1);
  }

  tryEnter() {
    const g = this.g;
    let best = null, bd = 4.2;
    for (const v of g.vehicles.list) {
      if (v.dead || v.remote) continue;
      const d = Math.hypot(v.x - this.x, v.z - this.z) - v.t.len * 0.25;
      if (d < bd) { bd = d; best = v; }
    }
    if (!best) return;
    if (best.ai) {
      const isCop = best.type === 'police';
      const deployed = best.ai.deployed;
      if (!deployed) g.peds.spawnEjected(best, isCop ? 'cop' : 'civ');
      g.crime(isCop ? 'copAssault' : 'carjack', best.x, best.z);
      best.ai = null;
      best.siren = false;
    } else if (best.type === 'police') {
      g.crime('policeCar', best.x, best.z);
    }
    this.vehicle = best;
    best.driver = 'player';
    best.parked = false;
    if (best.t.bike) best.mount(this.model);   // riders stay visible
    else { best.setDriverVisible(true); this.model.visible = false; }
    this.aiming = false;
    g.audio.door();
    g.hud.toast(best.t.label);
    g.onEnterVehicle(best);
  }

  exitVehicle(force = false) {
    const g = this.g, v = this.vehicle;
    if (!v) return;
    const lx = Math.cos(v.heading), lz = -Math.sin(v.heading);
    const off = v.t.wid / 2 + 0.8;
    let x = v.x + lx * off, z = v.z + lz * off;
    const probe = { x, z };
    g.colliders.resolveCircle(probe, 0.35);
    if (Math.hypot(probe.x - x, probe.z - z) > 0.2) { x = v.x - lx * off; z = v.z - lz * off; }
    const spd = Math.hypot(v.vx, v.vz);
    v.driver = null;
    v.setDriverVisible(false);
    if (v.mounted === this.model) v.dismount(g.scene);
    v.inputs.throttle = 0; v.inputs.steer = 0; v.inputs.handbrake = false;
    this.vehicle = null;
    this.model.visible = true;
    this.placeAt(x, z, v.heading);
    if (spd > 9 && !force) {
      this.vx = v.vx * 0.6; this.vz = v.vz * 0.6; this.knockT = 0.6;
      this.takeDamage(Math.min(25, spd), 'fall');
    }
    if (!force) g.audio.door();
    g.onExitVehicle(v);
  }
}
