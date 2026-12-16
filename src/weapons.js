import { rayCyl, rayVehicle } from './physics.js';
import { isSafe } from './safe.js';

export const WEAPONS = {
  fist:    { name: 'Fists', safeName: 'Shove', melee: true, dmg: 14, rate: 0.42 },
  pistol:  { name: 'Pistol', safeName: 'Foam Blaster', dmg: 34, rate: 0.26, spread: 0.008, pellets: 1, auto: false, range: 160 },
  smg:     { name: 'SMG', safeName: 'Foam Repeater', dmg: 17, rate: 0.075, spread: 0.03, pellets: 1, auto: true, range: 120 },
  shotgun: { name: 'Shotgun', safeName: 'Confetti Cannon', dmg: 16, rate: 0.85, spread: 0.07, pellets: 9, auto: false, range: 50 },
};
export const weaponName = (key) => (isSafe() ? WEAPONS[key].safeName : WEAPONS[key].name);
export const WEAPON_ORDER = ['fist', 'pistol', 'smg', 'shotgun'];

// replay: a remote player's shot re-simulated locally; it only touches the local ambient world.
export function hitscan(g, ox, oy, oz, dx, dy, dz, maxT, shooter, tMin = 0, replay = false) {
  let best = maxT, hit = null;
  const tw = g.colliders.raycast(ox, oy, oz, dx, dy, dz, maxT);
  if (tw < best) { best = tw; hit = { type: 'world' }; }
  if (dy < -1e-4) {
    const tg = -oy / dy;
    if (tg > tMin && tg < best) { best = tg; hit = { type: 'ground' }; }
  }
  for (const p of g.peds.list) {
    if (p === shooter || p.state === 'dead') continue;
    const t = rayCyl(ox, oy, oz, dx, dy, dz, p.x, p.z, 0.38, p.y, p.y + 1.85);
    if (t > tMin && t < best) { best = t; hit = { type: 'ped', ped: p }; }
  }
  for (const v of g.vehicles.list) {
    if (v === shooter || (shooter && shooter.vehicle === v)) continue;
    if (replay && (v.remote || v === g.player.vehicle)) continue;
    if (Math.abs(v.x - ox) > maxT + 5 || Math.abs(v.z - oz) > maxT + 5) continue;
    const t = rayVehicle(ox, oy, oz, dx, dy, dz, v);
    if (t > tMin && t < best) { best = t; hit = { type: 'vehicle', vehicle: v }; }
  }
  const pl = g.player;
  if (shooter === pl && g.net && g.net.online) {
    for (const r of g.net.targets()) {
      const t = rayCyl(ox, oy, oz, dx, dy, dz, r.x, r.z, 0.38, r.y, r.y + 1.85);
      if (t > tMin && t < best) { best = t; hit = { type: 'remote', remote: r }; }
    }
  }
  if (!replay && shooter !== pl && !pl.dead && !pl.vehicle) {
    const t = rayCyl(ox, oy, oz, dx, dy, dz, pl.x, pl.z, 0.38, pl.y, pl.y + 1.85);
    if (t > tMin && t < best) { best = t; hit = { type: 'player' }; }
  }
  if (!hit) hit = { type: 'none' };
  hit.t = best;
  hit.x = ox + dx * best; hit.y = oy + dy * best; hit.z = oz + dz * best;
  return hit;
}

// origin/dir: ray used for hit detection; muzzle: where the tracer starts.
export function fireWeapon(g, shooter, key, origin, dir, muzzle, opts = {}) {
  const w = WEAPONS[key];
  const isPlayer = shooter === g.player;
  const npcScale = opts.npcScale ?? 0.3;
  for (let i = 0; i < w.pellets; i++) {
    let dx = dir.x + (Math.random() - 0.5) * 2 * w.spread;
    let dy = dir.y + (Math.random() - 0.5) * 2 * w.spread;
    let dz = dir.z + (Math.random() - 0.5) * 2 * w.spread;
    const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
    const h = hitscan(g, origin.x, origin.y, origin.z, dx, dy, dz, w.range, shooter, opts.tMin || 0);
    if (i < 3) g.fx.tracer(muzzle.x, muzzle.y, muzzle.z, h.x, h.y, h.z);
    if (h.type === 'ped') {
      const p = h.ped;
      const head = h.y > p.y + 1.5;
      p.takeDamage(w.dmg * (head ? 2.5 : 1) * (isPlayer ? 1 : 0.8), isPlayer, dx, dz);
    } else if (h.type === 'remote') {
      const head = h.y > h.remote.y + 1.5;
      g.net.sendHit(h.remote.id, w.dmg * (head ? 2 : 1), 'p');
      g.fx.blood(h.x, h.y, h.z, dx, dz);
    } else if (h.type === 'vehicle') {
      const v = h.vehicle;
      if (v.remote) { if (isPlayer) g.net.sendHit(v.remote, w.dmg * 0.9, 'c', v.netId); }
      else v.damage(w.dmg * 0.9, isPlayer, g);
      g.fx.sparks(h.x, h.y, h.z, 5);
      if (!isPlayer && g.player.vehicle === v && Math.random() < 0.25) g.player.takeDamage(w.dmg * npcScale * 0.6, 'shot');
    } else if (h.type === 'player') {
      g.player.takeDamage(w.dmg * npcScale, 'shot');
      g.fx.blood(h.x, h.y, h.z, dx, dz);
    } else if (h.type === 'world' || h.type === 'ground') {
      g.fx.sparks(h.x, h.y, h.z, 3);
      g.fx.dust(h.x, h.y, h.z);
    }
  }
  g.fx.muzzle(muzzle.x, muzzle.y, muzzle.z);
  g.audio.shot(key, g.distToListener(muzzle.x, muzzle.z));
  g.peds.gunshot(muzzle.x, muzzle.z, 40, isPlayer, shooter);
  if (isPlayer) {
    g.crime('shots', muzzle.x, muzzle.z);
    g.vehicles.panicNear(muzzle.x, muzzle.z, 50);
  }
}
