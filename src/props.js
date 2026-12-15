import * as THREE from 'three';

// Street furniture a vehicle can knock over: lamp posts, traffic signals, bins and park benches.
// Every prop is a few instances in the city's shared InstancedMeshes, so knocking one down only rewrites
// instance matrices (no new meshes, draw calls, lights or materials). A prop's collider is switched off
// while it is down; it is put back once it has been down a while and nobody local is near.
//
// kind 'pole' (type lamp | signal): snaps at pivotY and topples, leaning on a wall if one is in the way.
// kind 'tumble' (type bin | bench): thrown and comes to rest on its side; cy = centre height above its base,
// lieY = centre height lying down, yaw0 = its heading, rolls = it rolls the way it slides, rad = wall radius.
// move: [[instancedMesh, index], ...] parts that fall; hide: parts that vanish (bulbs, light pools).

const STRENGTH = { lamp: 5, signal: 6.5, bin: 0, bench: 1.5 };      // impact speed (m/s) x vehicle mass needed
const SLOW = { lamp: 0.22, signal: 0.28, bin: 0.03, bench: 0.07 };  // share of the car's speed it costs (for mass 1)
const RESTORE_AFTER = 45, RESTORE_DIST = 120;
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const _m = new THREE.Matrix4(), _r = new THREE.Matrix4(), _t = new THREE.Matrix4(), _w = new THREE.Matrix4();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _a = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class Breakables {
  constructor(colliders) {
    this.colliders = colliders;
    this.list = [];
    this.active = new Set();   // props being animated
    this.down = new Set();     // props knocked over, waiting to be put back
    this.dirty = new Map();    // InstancedMesh -> instance indices to re-upload this frame
    this.hits = [];
    this.onKnock = null;       // (prop, vx, vz, imp) for a knock caused locally (set by the game: net sync)
  }

  add(p) {
    p.id = this.list.length;
    p.state = 'up';
    p.col.prop = p;
    this.list.push(p);
    return p;
  }

  // Called for each of a vehicle's collision circles before the solid-world push-out. Props hit hard
  // enough fall and stop being solid; the rest are left to block the car like any other collider.
  collide(v, ox, oz, r, g) {
    const boxes = this.colliders.query(ox - r, oz - r, ox + r, oz + r);
    const hits = this.hits;
    hits.length = 0;
    for (const b of boxes) {
      const p = b.prop;
      if (!p || b.off) continue;
      const cx = ox < b.minX ? b.minX : ox > b.maxX ? b.maxX : ox;
      const cz = oz < b.minZ ? b.minZ : oz > b.maxZ ? b.maxZ : oz;
      let nx = ox - cx, nz = oz - cz;
      const d = Math.hypot(nx, nz);
      if (d >= r) continue;
      if (d > 1e-6) { nx /= d; nz /= d; } else {
        const s = Math.hypot(v.vx, v.vz) || 1;
        nx = -v.vx / s; nz = -v.vz / s;
      }
      const imp = -(v.vx * nx + v.vz * nz);
      if (imp < 0.5 || imp * v.t.mass < STRENGTH[p.type]) continue;
      hits.push(p, imp);
    }
    for (let i = 0; i < hits.length; i += 2) {
      const p = hits[i], imp = hits[i + 1];
      if (p.state !== 'up') continue;
      const slow = Math.min(0.6, SLOW[p.type] / v.t.mass);
      const vx = v.vx, vz = v.vz;
      v.vx *= 1 - slow; v.vz *= 1 - slow;
      this.knock(p, vx, vz, imp, g);
      if (p.kind === 'tumble') {
        g.audio.thud(g.distToListener(p.x, p.z));
      } else {
        v.damage(imp * imp * 0.2, false, g);
        g.onVehicleImpact(v, imp * 0.5, p.x, p.z);
        g.fx.dust(p.x, 0.4, p.z);
      }
      if (this.onKnock && (v === g.player.vehicle)) this.onKnock(p, vx, vz, imp);
    }
  }

  // Knock a prop over, pushed by velocity (vx, vz). Also used for knocks reported by other players.
  knock(p, vx, vz, imp, g) {
    if (p.state !== 'up') return;
    p.col.off = true;
    p.state = 'moving';
    p.t = 0;
    const sp = Math.hypot(vx, vz) || 1;
    const dx = vx / sp, dz = vz / sp;
    const get = ([im, k]) => { const m = new THREE.Matrix4(); im.getMatrixAt(k, m); return m; };
    p.rest = p.move.map(get);
    p.restHide = p.hide.map(get);
    for (const [im, k] of p.hide) { im.setMatrixAt(k, ZERO); this.mark(im, k); }
    if (p.kind === 'pole') {
      p.dx = dx; p.dz = dz;
      p.ang = 0; p.w = 1 + Math.min(imp, 30) * 0.12;
      p.sx = 0; p.sz = 0; p.svx = vx * 0.25; p.svz = vz * 0.25;
      // lean on whatever stands in the way (walls, containers), else lie flat
      const hit = this.colliders.raycast(p.x, 1.2, p.z, dx, 0, dz, p.len);
      p.maxAng = hit < p.len ? Math.asin(Math.max(0.35, hit / p.len)) : Math.PI / 2 - 0.02;
      // turn a lamp's arm sideways as it falls, so the head doesn't end up in the ground
      p.twist = 0;
      if (p.arm !== undefined) {
        const fall = Math.atan2(dx, dz);
        const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
        const a = wrap(fall + Math.PI / 2 - p.arm), b = wrap(fall - Math.PI / 2 - p.arm);
        p.twist = Math.abs(a) < Math.abs(b) ? a : b;
      }
      p.groundY = g.city.groundHeight(p.x, p.z) + p.r;
    } else {
      p.pos = new THREE.Vector3(p.x, g.city.groundHeight(p.x, p.z) + p.cy, p.z);
      const k = Math.min(1, imp / 6);
      p.vel = new THREE.Vector3(vx * 0.85 + (Math.random() - 0.5) * 2 * k, 0.5 + Math.min(imp, 25) * 0.2, vz * 0.85 + (Math.random() - 0.5) * 2 * k);
      p.quat = new THREE.Quaternion().setFromAxisAngle(UP, p.yaw0);
      p.yaw = p.yaw0;
      p.spin = new THREE.Vector3(dz, 0, -dx).multiplyScalar(4 + Math.min(imp, 25) * 0.4).add(new THREE.Vector3(0, (Math.random() - 0.5) * 6, 0));
    }
    this.active.add(p);
    this.down.add(p);
  }

  update(dt, g) {
    for (const p of this.active) {
      p.t += dt;
      if (p.kind === 'pole') this.updatePole(p, dt); else this.updateTumble(p, dt, g);
    }
    if (this.down.size) {
      const cam = g.camera.position;
      for (const p of this.down) {
        if (p.state !== 'still' || (p.t += dt) < RESTORE_AFTER) continue;
        if (Math.hypot(p.x - cam.x, p.z - cam.z) < RESTORE_DIST || Math.hypot(p.x - g.player.x, p.z - g.player.z) < RESTORE_DIST) continue;
        this.restore(p);
      }
    }
    // upload only the changed instances (a lamp mesh holds ~1,700)
    for (const [im, ks] of this.dirty) {
      const a = im.instanceMatrix;
      a.clearUpdateRanges();
      for (const k of ks) a.addUpdateRange(k * 16, 16);
      a.needsUpdate = true;
    }
    this.dirty.clear();
  }

  updatePole(p, dt) {
    p.w += 2.6 * Math.sin(Math.max(p.ang, 0.05)) * dt;
    p.ang += p.w * dt;
    if (p.ang >= p.maxAng) {
      p.ang = p.maxAng;
      if (p.w > 1.2) p.w *= -0.22;
      else { p.w = 0; this.settle(p); }
    }
    const e = Math.exp(-5 * dt);
    p.svx *= e; p.svz *= e;
    p.sx += p.svx * dt; p.sz += p.svz * dt;
    const f = p.ang / (Math.PI / 2);
    // as it lies down the broken end drops from the stump to the ground
    const py = p.pivotY + (p.groundY - p.pivotY) * f * f * (p.maxAng > 1.5 ? 1 : 0.3);
    _a.set(p.dz, 0, -p.dx);
    _r.makeRotationAxis(_a, p.ang);
    _w.makeRotationY(p.twist * Math.min(1, f * 1.6));
    _t.makeTranslation(-p.x, -p.pivotY, -p.z);
    _m.makeTranslation(p.x + p.sx, py, p.z + p.sz).multiply(_r).multiply(_w).multiply(_t);
    p.move.forEach(([im, k], i) => {
      _t.multiplyMatrices(_m, p.rest[i]);
      im.setMatrixAt(k, _t);
      this.mark(im, k);
    });
  }

  updateTumble(p, dt, g) {
    const v = p.vel, pos = p.pos;
    v.y -= 22 * dt;
    pos.addScaledVector(v, dt);
    const gy = g.city.groundHeight(pos.x, pos.z) + p.lieY;
    let still = false;
    if (pos.y <= gy) {
      pos.y = gy;
      if (v.y < -2.5) { v.y *= -0.3; p.spin.multiplyScalar(0.6); } else v.y = 0;
      const e = Math.exp(-3.5 * dt);
      v.x *= e; v.z *= e;
      // settle onto its side (a bench onto its back); a bin rolls the way it slides
      if (p.rolls && Math.hypot(v.x, v.z) > 0.3) p.yaw = Math.atan2(v.x, v.z) + Math.PI / 2;
      _q2.setFromAxisAngle(UP, p.yaw).multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), Math.PI / 2));
      p.quat.slerp(_q2, Math.min(1, 6 * dt));
      p.spin.multiplyScalar(Math.exp(-6 * dt));
      still = p.t > 1.2 && Math.hypot(v.x, v.z) < 0.25 && v.y === 0;
    } else {
      const w = p.spin.length();
      if (w > 1e-4) p.quat.premultiply(_q.setFromAxisAngle(_v.copy(p.spin).divideScalar(w), w * dt));
      p.yaw += p.spin.y * dt;
    }
    const c = { x: pos.x, z: pos.z };
    const hit = this.colliders.resolveCircle(c, p.rad);
    if (hit && pos.y < 3) {
      pos.x = c.x; pos.z = c.z;
      const vn = v.x * hit.nx + v.z * hit.nz;
      if (vn < 0) { v.x -= 1.5 * vn * hit.nx; v.z -= 1.5 * vn * hit.nz; }
    }
    _m.compose(pos, p.quat, _v.set(1, 1, 1)).multiply(_t.makeTranslation(0, -p.cy, 0));
    const [im, k] = p.move[0];
    im.setMatrixAt(k, _m);
    this.mark(im, k);
    if (still) this.settle(p);
  }

  mark(im, k) {
    let ks = this.dirty.get(im);
    if (!ks) { ks = []; this.dirty.set(im, ks); }
    ks.push(k);
  }

  settle(p) {
    p.state = 'still';
    p.t = 0;
    this.active.delete(p);
  }

  restore(p) {
    p.move.forEach(([im, k], i) => { im.setMatrixAt(k, p.rest[i]); this.mark(im, k); });
    p.hide.forEach(([im, k], i) => { im.setMatrixAt(k, p.restHide[i]); this.mark(im, k); });
    p.rest = p.restHide = null;
    p.col.off = false;
    p.state = 'up';
    this.down.delete(p);
  }
}
