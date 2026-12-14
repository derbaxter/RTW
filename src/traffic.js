import { Vehicle, WheelPool } from './vehicle.js';
import { CELL, HALF, LANE, ROAD, clampNode } from './city.js';
import { clamp, pick, rand, wrapAngle } from './util.js';

function steerTo(v, tx, tz, gain = 2.6) {
  const want = Math.atan2(tx - v.x, tz - v.z);
  const diff = wrapAngle(want - v.heading);
  return { steer: clamp(-diff * gain, -1, 1), diff };
}

function speedControl(v, desired) {
  const err = desired - v.speed;
  let thr = clamp(err * 0.35, -1, 1);
  if (thr < 0 && v.speed < 0.5) thr = 0;
  const hold = desired < 0.3 && v.speed < 0.8;
  v.inputs.throttle = hold ? 0 : thr;
  v.inputs.handbrake = hold;
}

// ------------------------------------------------------------------ traffic
export class TrafficAI {
  constructor(g, v, from, to) {
    this.g = g; this.v = v;
    this.from = from; this.to = to;
    this.queue = [];
    this.cruise = 10 + Math.random() * 4;
    this.stuckT = 0; this.revT = 0; this.blockedT = 0; this.passT = 0; this.panicT = 0; this.hornCd = 0;
    this.build();
  }

  static fromPosition(g, v) {
    const fx = Math.sin(v.heading), fz = Math.cos(v.heading);
    let from, to;
    if (Math.abs(fx) > Math.abs(fz)) {
      const j = clampNode(Math.round((v.z + HALF) / CELL));
      const dir = fx >= 0 ? 1 : -1;
      const u = (v.x + HALF) / CELL;
      const i0 = clampNode(dir > 0 ? Math.floor(u) : Math.ceil(u));
      from = { i: i0, j }; to = { i: i0 + dir, j };
    } else {
      const i = clampNode(Math.round((v.x + HALF) / CELL));
      const dir = fz >= 0 ? 1 : -1;
      const u = (v.z + HALF) / CELL;
      const j0 = clampNode(dir > 0 ? Math.floor(u) : Math.ceil(u));
      from = { i, j: j0 }; to = { i, j: j0 + dir };
    }
    if (!g.city.hasNode(to.i, to.j)) { const tmp = from; from = to; to = tmp; if (!g.city.hasNode(from.i, from.j)) return null; }
    return new TrafficAI(g, v, from, to);
  }

  build() {
    const c = this.g.city;
    const d1 = { x: Math.sign(this.to.i - this.from.i), z: Math.sign(this.to.j - this.from.j) };
    const n = c.nodePos(this.to.i, this.to.j);
    let opts = c.nodeDirs(this.to.i, this.to.j).filter((d) => !(d.x === -d1.x && d.z === -d1.z));
    if (!opts.length) opts = [{ x: -d1.x, z: -d1.z }];
    // prefer going straight a bit more often
    let d2 = pick(opts);
    if (Math.random() < 0.35 && opts.some((d) => d.x === d1.x && d.z === d1.z)) d2 = d1;
    const r1 = { x: -d1.z, z: d1.x }, r2 = { x: -d2.z, z: d2.x };
    const pre = ROAD / 2 + 4.5, post = ROAD / 2 + 2;
    const straight = d1.x === d2.x && d1.z === d2.z;
    this.queue.push({ x: n.x - d1.x * pre + r1.x * LANE, z: n.z - d1.z * pre + r1.z * LANE, stop: true, axis: d1.x !== 0 ? 'ew' : 'ns', turn: !straight });
    if (!straight) this.queue.push({ x: n.x + (r1.x + r2.x) * LANE, z: n.z + (r1.z + r2.z) * LANE, mid: true });
    this.queue.push({ x: n.x + d2.x * post + r2.x * LANE, z: n.z + d2.z * post + r2.z * LANE, end: true });
    this.next = { i: this.to.i + d2.x, j: this.to.j + d2.z };
  }

  obstacleAhead(lateral) {
    const v = this.v, g = this.g;
    const fx = Math.sin(v.heading), fz = Math.cos(v.heading), rx = -fz, rz = fx;
    let best = Infinity;
    const check = (ox, oz, half) => {
      const dx = ox - v.x, dz = oz - v.z;
      const a = dx * fx + dz * fz;
      if (a <= 0 || a > 20) return;
      const l = dx * rx + dz * rz;
      if (Math.abs(l) < lateral + half) best = Math.min(best, a - half * 0.5);
    };
    for (const o of g.vehicles.list) {
      if (o === v) continue;
      if (Math.abs(o.x - v.x) > 22 || Math.abs(o.z - v.z) > 22) continue;
      check(o.x, o.z, o.t.wid / 2);
    }
    for (const p of g.peds.list) {
      if (p.state === 'dead') continue;
      if (Math.abs(p.x - v.x) > 22 || Math.abs(p.z - v.z) > 22) continue;
      check(p.x, p.z, 0.4);
    }
    const pl = g.player;
    if (!pl.vehicle && !pl.dead) check(pl.x, pl.z, 0.4);
    return best;
  }

  update(dt) {
    const v = this.v, g = this.g, c = g.city;
    if (this.panicT > 0) this.panicT -= dt;
    this.hornCd -= dt;
    if (!this.queue.length) {
      this.from = this.to; this.to = this.next;
      this.build();
    }
    if (this.revT > 0) {
      this.revT -= dt;
      v.inputs.throttle = -0.8; v.inputs.handbrake = false;
      v.inputs.steer = this.revSteer;
      return;
    }
    let wp = this.queue[0];
    const dx = wp.x - v.x, dz = wp.z - v.z;
    const d = Math.hypot(dx, dz);
    const fx = Math.sin(v.heading), fz = Math.cos(v.heading);
    if (d < 3.5 || (d < 9 && dx * fx + dz * fz < 0)) { this.queue.shift(); return; }

    let tx = wp.x, tz = wp.z;
    if (this.passT > 0) { this.passT -= dt; tx += fz * 3.5; tz -= fx * 3.5; }
    const { steer, diff } = steerTo(v, tx, tz);
    v.inputs.steer = steer;

    const panic = this.panicT > 0;
    let desired = this.cruise * (panic ? 1.9 : 1);
    if (wp.stop && !panic) {
      const st = c.lightState(wp.axis);
      if (st === 'r' || (st === 'y' && d > 7)) desired = Math.min(desired, Math.max(0, (d - 1.5) * 0.8));
    }
    if (wp.turn) desired = Math.min(desired, 6.5 + d * 0.35);
    if (wp.mid) desired = Math.min(desired, 6.5);
    desired *= clamp(1 - Math.abs(diff) * 0.6, 0.35, 1);

    const ob = this.obstacleAhead(this.passT > 0 ? 0.5 : 1.3);
    if (ob < Infinity) {
      const lim = Math.max(0, (ob - 5.5) * 1.2);
      if (lim < desired) {
        desired = lim;
        if (lim < 1) {
          this.blockedT += dt;
          if (this.blockedT > 2.5 && this.hornCd <= 0 && g.distToPlayer(v.x, v.z) < 40) { g.audio.horn(g.distToPlayer(v.x, v.z)); this.hornCd = 3 + Math.random() * 3; }
          if (this.blockedT > 7) { this.blockedT = 0; this.passT = 3; }
        }
      }
    } else this.blockedT = 0;

    speedControl(v, desired);
    if (desired > 2 && Math.abs(v.speed) < 0.4) {
      this.stuckT += dt;
      if (this.stuckT > 2.5) { this.stuckT = 0; this.revT = 1.3; this.revSteer = -steer; }
    } else this.stuckT = 0;
  }
}

// ------------------------------------------------------------------ police
export class PoliceAI {
  constructor(g, v) {
    this.g = g; this.v = v;
    this.node = null; this.prev = null;
    this.deployed = false;
    this.stuckT = 0; this.revT = 0; this.revSteer = 0; this.losT = 0; this.los = false;
    v.siren = true;
  }

  update(dt) {
    const g = this.g, v = this.v, c = g.city, pl = g.player;
    if (g.wanted.level === 0) {
      v.siren = false;
      v.ai = TrafficAI.fromPosition(g, v);
      return;
    }
    v.siren = true;
    const P = pl.getPos();
    const pv = pl.vehicle;
    const dx = P.x - v.x, dz = P.z - v.z, dist = Math.hypot(dx, dz);
    this.losT -= dt;
    if (this.losT <= 0) { this.losT = 0.25; this.los = dist < 60 && g.colliders.lineOfSight(v.x, 1.2, v.z, P.x, 1.2, P.z); }

    if (this.deployed) {
      speedControl(v, 0);
      v.inputs.steer = 0;
      if (pv && dist > 45) this.deployed = false; // suspect drove off, resume pursuit
      return;
    }

    if (this.revT > 0) {
      this.revT -= dt;
      v.inputs.throttle = -1; v.inputs.handbrake = false; v.inputs.steer = this.revSteer;
      return;
    }

    let tx, tz, desired;
    if (this.los && dist < 55) {
      tx = P.x + (pv ? pv.vx * 0.6 : 0);
      tz = P.z + (pv ? pv.vz * 0.6 : 0);
      desired = pv ? 44 : clamp((dist - 7) * 1.4, 0, 26);
      if (!pv && dist < 18 && Math.abs(v.speed) < 4 && !pl.dead) {
        this.deployed = true;
        g.peds.deployCops(v, 2);
      }
      this.node = null;
    } else {
      if (!this.node) {
        const n = c.nearestNode(v.x, v.z);
        this.node = n;
      }
      const np = c.nodePos(this.node.i, this.node.j);
      if (Math.hypot(np.x - v.x, np.z - v.z) < 9) {
        const pn = c.nearestNode(P.x, P.z);
        let opts = c.nodeDirs(this.node.i, this.node.j).map((d) => ({ i: this.node.i + d.x, j: this.node.j + d.z }));
        const noBack = opts.filter((o) => !this.prev || o.i !== this.prev.i || o.j !== this.prev.j);
        if (noBack.length) opts = noBack;
        let best = null, bd = Infinity;
        for (const o of opts) {
          const md = Math.abs(o.i - pn.i) + Math.abs(o.j - pn.j) + Math.random() * 0.5;
          if (md < bd) { bd = md; best = o; }
        }
        this.prev = this.node; this.node = best;
      }
      const tp = c.nodePos(this.node.i, this.node.j);
      tx = tp.x; tz = tp.z;
      desired = 34;
    }
    const { steer, diff } = steerTo(v, tx, tz, 3);
    v.inputs.steer = steer;
    if (Math.abs(diff) > 0.6) desired = Math.min(desired, 13);
    speedControl(v, desired);
    v.inputs.handbrake = v.inputs.handbrake || (Math.abs(diff) > 1.1 && v.speed > 14);
    if (desired > 3 && Math.abs(v.speed) < 0.6) {
      this.stuckT += dt;
      if (this.stuckT > 1.8) { this.stuckT = 0; this.revT = 1.1; this.revSteer = -steer; }
    } else this.stuckT = 0;
  }
}

// ------------------------------------------------------------------ manager
const TRAFFIC_TYPES = [
  ['sedan', 36], ['taxi', 11], ['van', 10], ['sports', 6], ['muscle', 8], ['police', 6],
  ['pickup', 9], ['truck', 6], ['scooter', 6], ['motorbike', 4],
];
function weightedType() {
  const total = TRAFFIC_TYPES.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [t, w] of TRAFFIC_TYPES) { if ((r -= w) <= 0) return t; }
  return 'sedan';
}

export class VehicleManager {
  constructor(g) {
    this.g = g;
    this.list = [];
    this.spawnCd = 0;
    this.wheels = new WheelPool(g.scene);
  }

  add(v) { this.list.push(v); this.g.scene.add(v.mesh); return v; }
  remove(v) {
    const i = this.list.indexOf(v);
    if (i >= 0) this.list.splice(i, 1);
    if (v.mounted) v.dismount(this.g.scene);
    this.g.scene.remove(v.mesh);
    v.removed = true;
  }
  spawnCar(type, x, z, heading, color) { return this.add(new Vehicle(type, x, z, heading, color)); }

  occupied(x, z, r) {
    for (const o of this.list) if (Math.abs(o.x - x) < r && Math.abs(o.z - z) < r) return true;
    return false;
  }

  randomRoadSpot(px, pz, minD, maxD, needHidden) {
    const c = this.g.city;
    const pn = c.nearestNode(px, pz);
    const span = Math.ceil(maxD / CELL) + 1;
    for (let k = 0; k < 25; k++) {
      const node = { i: clampNode(pn.i + Math.round(rand(-span, span))), j: clampNode(pn.j + Math.round(rand(-span, span))) };
      const dir = pick(c.nodeDirs(node.i, node.j));
      const t = rand(ROAD / 2 + 8, CELL - ROAD / 2 - 8);
      const a = c.nodePos(node.i, node.j);
      const r = { x: -dir.z, z: dir.x };
      const x = a.x + dir.x * t + r.x * LANE, z = a.z + dir.z * t + r.z * LANE;
      const d = Math.hypot(x - px, z - pz);
      if (d < minD || d > maxD) continue;
      if (needHidden && d < 130 && this.g.isVisible(x, z)) continue;
      if (this.occupied(x, z, 9)) continue;
      return { node, dir, x, z, heading: Math.atan2(dir.x, dir.z) };
    }
    return null;
  }

  spawnTraffic(spot, type) {
    const v = this.spawnCar(type, spot.x, spot.z, spot.heading);
    v.ai = new TrafficAI(this.g, v, spot.node, { i: spot.node.i + spot.dir.x, j: spot.node.j + spot.dir.z });
    v.vx = spot.dir.x * 8; v.vz = spot.dir.z * 8;
    v.setDriverVisible(true);
    return v;
  }

  spawnPolice(spot) {
    const v = this.spawnCar('police', spot.x, spot.z, spot.heading);
    v.ai = new PoliceAI(this.g, v);
    v.vx = spot.dir.x * 12; v.vz = spot.dir.z * 12;
    v.setDriverVisible(true);
    return v;
  }

  spawnParked(x, z, heading, type) {
    const v = this.spawnCar(type || weightedType().replace('police', 'sedan'), x, z, heading);
    v.parked = true;
    return v;
  }

  fill() {
    const P = this.g.player.getPos();
    for (let k = 0; k < 18; k++) {
      const s = this.randomRoadSpot(P.x, P.z, 15, 150, false);
      if (s) this.spawnTraffic(s, weightedType());
    }
    for (let k = 0; k < 14; k++) {
      const s = this.g.city.randomCurb(P.x, P.z, 8, 120);
      if (!this.occupied(s.x, s.z, 5)) this.spawnParked(s.x, s.z, s.heading);
    }
  }

  update(dt) {
    const g = this.g;
    for (const v of this.list) {
      if (v.dead || v.remote) continue;
      if (v.ai) v.ai.update(dt);
      else if (v.driver !== 'player') {
        v.inputs.throttle = 0; v.inputs.steer = 0;
        v.inputs.handbrake = Math.abs(v.speed) < 1.5;
      }
    }
    for (const v of this.list) { if (v.remote) v.updateVisual(dt, g); else v.update(dt, g); }
    this.collidePairs();
    this.manage(dt);
  }

  collidePairs() {
    const L = this.list, g = this.g;
    for (let a = 0; a < L.length; a++) {
      const A = L[a];
      for (let b = a + 1; b < L.length; b++) {
        const B = L[b];
        const reach = (A.t.len + B.t.len) / 2;
        const dx0 = B.x - A.x, dz0 = B.z - A.z;
        if (dx0 * dx0 + dz0 * dz0 > reach * reach) continue;
        const ra = A.t.wid / 2, rb = B.t.wid / 2;
        const afx = Math.sin(A.heading), afz = Math.cos(A.heading);
        const bfx = Math.sin(B.heading), bfz = Math.cos(B.heading);
        const ao = [A.t.len / 2 - ra, 0, -(A.t.len / 2 - ra)];
        const bo = [B.t.len / 2 - rb, 0, -(B.t.len / 2 - rb)];
        let maxImp = 0, hx = 0, hz = 0;
        for (const oa of ao) {
          for (const ob of bo) {
            const ax = A.x + afx * oa, az = A.z + afz * oa;
            const bx = B.x + bfx * ob, bz = B.z + bfz * ob;
            const dx = bx - ax, dz = bz - az;
            const d = Math.hypot(dx, dz), min = ra + rb;
            if (d >= min || d < 1e-4) continue;
            const nx = dx / d, nz = dz / d, pen = min - d;
            // a remote player's car can't be pushed here: its owner simulates it
            const ma = A.remote ? 1e6 : A.t.mass * (A.dead ? 1.5 : 1), mb = B.remote ? 1e6 : B.t.mass * (B.dead ? 1.5 : 1);
            const sa = mb / (ma + mb), sb = ma / (ma + mb);
            A.x -= nx * pen * sa; A.z -= nz * pen * sa;
            B.x += nx * pen * sb; B.z += nz * pen * sb;
            const rel = (B.vx - A.vx) * nx + (B.vz - A.vz) * nz;
            if (rel < 0) {
              const j = (-(1.25) * rel) / (1 / ma + 1 / mb);
              A.vx -= (j / ma) * nx; A.vz -= (j / ma) * nz;
              B.vx += (j / mb) * nx; B.vz += (j / mb) * nz;
              if (-rel > maxImp) { maxImp = -rel; hx = (ax + bx) / 2; hz = (az + bz) / 2; }
            }
          }
        }
        if (maxImp > 3.5) {
          const dmg = maxImp * maxImp * 0.8;
          A.damage(dmg, B.driver === 'player', g);
          B.damage(dmg, A.driver === 'player', g);
          g.onVehicleImpact(A, maxImp, hx, hz, B);
        }
      }
    }
  }

  manage(dt) {
    this.spawnCd -= dt;
    if (this.spawnCd > 0) return;
    this.spawnCd = 0.25;
    const g = this.g, P = g.player.getPos();
    let traffic = 0, parked = 0, chasing = 0;
    for (const v of [...this.list]) {
      if (v === g.player.vehicle || v.keep) continue;
      const d = Math.hypot(v.x - P.x, v.z - P.z);
      const isChase = v.ai instanceof PoliceAI;
      if ((d > (isChase ? 260 : 200) && !g.isVisible(v.x, v.z)) || d > 320 || (v.dead && v.deadT > 45 && d > 60)) {
        this.remove(v);
        continue;
      }
      if (isChase) chasing++;
      else if (v.ai) traffic++;
      else if (!v.dead) parked++;
    }
    const night = g.sky.night;
    if (traffic < Math.round(20 - night * 7)) {
      const s = this.randomRoadSpot(P.x, P.z, 70, 175, true);
      if (s) this.spawnTraffic(s, weightedType());
    }
    if (parked < 14) {
      const s = g.city.randomCurb(P.x, P.z, 50, 150);
      if (!this.occupied(s.x, s.z, 5) && !g.isVisible(s.x, s.z)) this.spawnParked(s.x, s.z, s.heading);
    }
    const lvl = g.wanted.level;
    if (lvl > 0) {
      const want = [0, 1, 2, 3, 4, 6][lvl];
      if (chasing < want) {
        // recruit a nearby patrol car first
        const patrol = this.list.find((v) => v.type === 'police' && v.ai instanceof TrafficAI && !v.dead && Math.hypot(v.x - P.x, v.z - P.z) < 160);
        if (patrol) patrol.ai = new PoliceAI(g, patrol);
        else {
          const s = this.randomRoadSpot(P.x, P.z, 90, 170, true);
          if (s) this.spawnPolice(s);
        }
      }
    }
  }

  panicNear(x, z, r) {
    for (const v of this.list) {
      if (v.ai instanceof TrafficAI && Math.hypot(v.x - x, v.z - z) < r) v.ai.panicT = 6;
    }
  }
}

