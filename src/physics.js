// Static collision world (axis-aligned boxes on the XZ plane with a height) + ray helpers.
// A box with `off` set (a knocked-over prop) is ignored.

export class Colliders {
  constructor(cell = 16) {
    this.cell = cell;
    this.grid = new Map();
    this.list = [];
    this.stamp = 0;
    this.out = [];
  }

  key(i, j) { return (i + 512) * 1024 + (j + 512); }

  add(b) {
    b._s = 0;
    if (b.h === undefined) b.h = 100;
    this.list.push(b);
    const c = this.cell;
    for (let i = Math.floor(b.minX / c); i <= Math.floor(b.maxX / c); i++) {
      for (let j = Math.floor(b.minZ / c); j <= Math.floor(b.maxZ / c); j++) {
        const k = this.key(i, j);
        let a = this.grid.get(k);
        if (!a) { a = []; this.grid.set(k, a); }
        a.push(b);
      }
    }
    return b;
  }

  // NOTE: returns a shared array; consume before calling query again.
  query(minX, minZ, maxX, maxZ) {
    const s = ++this.stamp, out = this.out, c = this.cell;
    out.length = 0;
    const i0 = Math.floor(minX / c), i1 = Math.floor(maxX / c);
    const j0 = Math.floor(minZ / c), j1 = Math.floor(maxZ / c);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const a = this.grid.get(this.key(i, j));
        if (!a) continue;
        for (const b of a) if (b._s !== s) { b._s = s; out.push(b); }
      }
    }
    return out;
  }

  // Push a circle (p.x, p.z, radius r) out of any boxes. Mutates p. Returns last hit normal or null.
  resolveCircle(p, r) {
    const boxes = this.query(p.x - r, p.z - r, p.x + r, p.z + r);
    let hit = null;
    for (const b of boxes) {
      if (b.off) continue;
      const cx = p.x < b.minX ? b.minX : p.x > b.maxX ? b.maxX : p.x;
      const cz = p.z < b.minZ ? b.minZ : p.z > b.maxZ ? b.maxZ : p.z;
      const dx = p.x - cx, dz = p.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      let nx, nz, pen;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        nx = dx / d; nz = dz / d; pen = r - d;
      } else {
        const l = p.x - b.minX, rr = b.maxX - p.x, t = p.z - b.minZ, bt = b.maxZ - p.z;
        const m = Math.min(l, rr, t, bt);
        if (m === l) { nx = -1; nz = 0; pen = l + r; }
        else if (m === rr) { nx = 1; nz = 0; pen = rr + r; }
        else if (m === t) { nx = 0; nz = -1; pen = t + r; }
        else { nx = 0; nz = 1; pen = bt + r; }
      }
      p.x += nx * pen; p.z += nz * pen;
      hit = { nx, nz, pen };
    }
    return hit;
  }

  raycast(ox, oy, oz, dx, dy, dz, maxT) {
    const ex = ox + dx * maxT, ez = oz + dz * maxT;
    const boxes = this.query(Math.min(ox, ex), Math.min(oz, ez), Math.max(ox, ex), Math.max(oz, ez));
    let best = Infinity;
    for (const b of boxes) {
      if (b.off) continue;
      const t = rayBox(ox, oy, oz, dx, dy, dz, b.minX, 0, b.minZ, b.maxX, b.h, b.maxZ);
      if (t < best) best = t;
    }
    return best <= maxT ? best : Infinity;
  }

  lineOfSight(x1, y1, z1, x2, y2, z2) {
    const dx = x2 - x1, dy = y2 - y1, dz = z2 - z1;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.01) return true;
    return this.raycast(x1, y1, z1, dx / len, dy / len, dz / len, len) === Infinity;
  }
}

export function rayBox(ox, oy, oz, dx, dy, dz, minX, minY, minZ, maxX, maxY, maxZ) {
  let tmin = 0, tmax = Infinity, t1, t2, tt;
  if (Math.abs(dx) < 1e-9) { if (ox < minX || ox > maxX) return Infinity; }
  else {
    t1 = (minX - ox) / dx; t2 = (maxX - ox) / dx;
    if (t1 > t2) { tt = t1; t1 = t2; t2 = tt; }
    if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return Infinity;
  }
  if (Math.abs(dy) < 1e-9) { if (oy < minY || oy > maxY) return Infinity; }
  else {
    t1 = (minY - oy) / dy; t2 = (maxY - oy) / dy;
    if (t1 > t2) { tt = t1; t1 = t2; t2 = tt; }
    if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return Infinity;
  }
  if (Math.abs(dz) < 1e-9) { if (oz < minZ || oz > maxZ) return Infinity; }
  else {
    t1 = (minZ - oz) / dz; t2 = (maxZ - oz) / dz;
    if (t1 > t2) { tt = t1; t1 = t2; t2 = tt; }
    if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return Infinity;
  }
  return tmin;
}

// Ray vs vertical cylinder (no caps).
export function rayCyl(ox, oy, oz, dx, dy, dz, cx, cz, r, y0, y1) {
  const px = ox - cx, pz = oz - cz;
  const a = dx * dx + dz * dz;
  if (a < 1e-9) return Infinity;
  const b = 2 * (px * dx + pz * dz), c = px * px + pz * pz - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return Infinity;
  const s = Math.sqrt(disc);
  let t = (-b - s) / (2 * a);
  if (t < 0) t = (-b + s) / (2 * a);
  if (t < 0) return Infinity;
  const y = oy + dy * t;
  if (y < y0 || y > y1) return Infinity;
  return t;
}

// Ray vs a vehicle's oriented box.
export function rayVehicle(ox, oy, oz, dx, dy, dz, v) {
  const c = Math.cos(v.heading), s = Math.sin(v.heading);
  const px = ox - v.x, pz = oz - v.z;
  const lox = px * c - pz * s, loz = px * s + pz * c;
  const ldx = dx * c - dz * s, ldz = dx * s + dz * c;
  const hw = v.t.wid / 2, hl = v.t.len / 2;
  return rayBox(lox, oy, loz, ldx, dy, ldz, -hw, v.y + 0.25, -hl, hw, v.y + v.t.h, hl);
}

// World -> vehicle local (x = left/right, z = forward).
export function toLocal(v, x, z) {
  const c = Math.cos(v.heading), s = Math.sin(v.heading);
  const dx = x - v.x, dz = z - v.z;
  return [dx * c - dz * s, dx * s + dz * c];
}

export function toWorld(v, lx, lz) {
  const c = Math.cos(v.heading), s = Math.sin(v.heading);
  return [v.x + lx * c + lz * s, v.z - lx * s + lz * c];
}

// Push an entity (with x,z) of radius r out of a vehicle's box. Returns true if overlapping.
export function pushOutOfVehicle(ent, v, r) {
  const [lx, lz] = toLocal(v, ent.x, ent.z);
  const hw = v.t.wid / 2 + r, hl = v.t.len / 2 + r;
  if (Math.abs(lx) >= hw || Math.abs(lz) >= hl) return false;
  let nx = lx, nz = lz;
  if (hw - Math.abs(lx) < hl - Math.abs(lz)) nx = Math.sign(lx || 1) * hw;
  else nz = Math.sign(lz || 1) * hl;
  const [wx, wz] = toWorld(v, nx, nz);
  ent.x = wx; ent.z = wz;
  return true;
}
