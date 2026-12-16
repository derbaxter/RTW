import * as THREE from 'three';
import { rand } from './util.js';
import { weaponName } from './weapons.js';
import { sw } from './safe.js';

const DEFS = {
  health: { color: 0xff3344 },
  armor: { color: 0x3399ff },
  cash: { color: 0x33dd55 },
  pistol: { color: 0xdddddd, weapon: 'pistol', ammo: 34 },
  smg: { color: 0xffaa22, weapon: 'smg', ammo: 90 },
  shotgun: { color: 0xaa66ff, weapon: 'shotgun', ammo: 16 },
};

const geos = {
  health: new THREE.BoxGeometry(0.7, 0.7, 0.25),
  armor: new THREE.OctahedronGeometry(0.45),
  cash: new THREE.BoxGeometry(0.6, 0.18, 0.35),
  weapon: new THREE.BoxGeometry(0.18, 0.3, 0.8),
};
const crossGeo = new THREE.BoxGeometry(0.5, 0.14, 0.27);
const crossGeo2 = new THREE.BoxGeometry(0.14, 0.5, 0.27);
const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.4 });
const mats = {};
for (const [k, d] of Object.entries(DEFS)) mats[k] = new THREE.MeshStandardMaterial({ color: d.color, emissive: d.color, emissiveIntensity: 0.5, roughness: 0.4 });
const ringGeo = new THREE.RingGeometry(0.6, 0.8, 24); ringGeo.rotateX(-Math.PI / 2);

export class Pickups {
  constructor(g) {
    this.g = g;
    this.list = [];
    const c = g.city, L = c.landmarks;
    this.add('health', L.hospital.spawn.x + 4, L.hospital.spawn.z, { respawn: 40 });
    this.add('armor', L.police.spawn.x + 4, L.police.spawn.z, { respawn: 60 });
    this.add('pistol', L.garage.spawn.x - 4, L.garage.spawn.z, { respawn: 45 });
    const park = c.blocks[3][3], park2 = c.blocks[4][3];
    this.add('health', park.cx - 2, park.cz, { respawn: 40 });
    this.add('smg', park2.cx, park2.cz, { respawn: 60 });
    const b = c.blocks[0][7];
    this.add('shotgun', b.x0 + 2, b.z1 - 2, { respawn: 60 });
    const b2 = c.blocks[7][0];
    this.add('armor', b2.x1 - 2, b2.z0 + 2, { respawn: 60 });
    this.add('health', c.blocks[5][5].cx, c.blocks[5][5].z0 + 2, { respawn: 40 });
    this.add('smg', c.landmarks.docks.spawn.x + 4, -150, { respawn: 60 });
  }

  add(type, x, z, opts = {}) {
    const def = DEFS[type];
    const group = new THREE.Group();
    if (type === 'health') {
      group.add(new THREE.Mesh(geos.health, mats.health), new THREE.Mesh(crossGeo, whiteMat), new THREE.Mesh(crossGeo2, whiteMat));
    } else if (def.weapon) {
      group.add(new THREE.Mesh(geos.weapon, mats[type]));
    } else {
      group.add(new THREE.Mesh(geos[type], mats[type]));
    }
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: def.color, transparent: true, opacity: 0.5, depthWrite: false }));
    ring.position.y = -0.85;
    group.add(ring);
    const y = this.g.city.groundHeight(x, z) + 1;
    group.position.set(x, y, z);
    this.g.scene.add(group);
    const p = { type, x, z, y, mesh: group, respawn: opts.respawn || 0, life: opts.life || 0, amount: opts.amount, active: true, timer: 0, phase: Math.random() * 6 };
    this.list.push(p);
    return p;
  }

  dropCash(x, z, amount) { this.add('cash', x, z, { life: 30, amount }); }

  update(dt) {
    const g = this.g, pl = g.player;
    const P = pl.getPos();
    const reach = pl.vehicle ? 2.6 : 1.3;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      if (!p.active) {
        p.timer -= dt;
        if (p.timer <= 0) { p.active = true; p.mesh.visible = true; }
        continue;
      }
      if (p.life) {
        p.life -= dt;
        if (p.life <= 0) { this.g.scene.remove(p.mesh); this.list.splice(i, 1); continue; }
      }
      p.phase += dt;
      p.mesh.rotation.y += dt * 2;
      p.mesh.children[0].position.y = Math.sin(p.phase * 3) * 0.12;
      if (pl.dead) continue;
      if (Math.abs(P.x - p.x) < reach && Math.abs(P.z - p.z) < reach && this.collect(p)) {
        if (p.respawn) { p.active = false; p.timer = p.respawn; p.mesh.visible = false; }
        else { this.g.scene.remove(p.mesh); this.list.splice(i, 1); }
      }
    }
  }

  collect(p) {
    const g = this.g, pl = g.player, def = DEFS[p.type];
    if (p.type === 'health') {
      if (pl.health >= 100) return false;
      pl.health = 100; g.hud.toast('Health');
    } else if (p.type === 'armor') {
      if (pl.armor >= 100) return false;
      pl.armor = 100; g.hud.toast(sw('Padding', 'Body armor'));
    } else if (p.type === 'cash') {
      pl.money += p.amount; g.hud.toast(`+$${p.amount}`, 1.2); g.audio.cash();
      return true;
    } else if (def.weapon) {
      const amt = p.amount || def.ammo;
      pl.giveWeapon(def.weapon, amt);
      g.hud.toast(`${weaponName(def.weapon)} +${amt}`);
    }
    g.audio.pickup();
    return true;
  }

  randomNear(x, z) { return { x: x + rand(-1, 1), z: z + rand(-1, 1) }; }
}
