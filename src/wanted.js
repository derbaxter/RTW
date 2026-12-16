import { PoliceAI } from './traffic.js';

const HEAT_FOR_LEVEL = [0, 0, 3, 7, 12, 18];

export class Wanted {
  constructor(g) {
    this.g = g;
    this.level = 0;
    this.heat = 0;
    this.unseen = 0;
    this.checkT = 0;
    this.seen = false;
  }

  clear() { this.level = 0; this.heat = 0; this.unseen = 0; }

  copSees(x, z, r) {
    const g = this.g, col = g.colliders;
    for (const p of g.peds.list) {
      if (p.kind !== 'cop' || p.state === 'dead' || p.state === 'out') continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < r && col.lineOfSight(p.x, 1.6, p.z, x, 1.4, z)) return true;
    }
    for (const v of g.vehicles.list) {
      if (v.type !== 'police' || v.dead || !v.ai) continue;
      const d = Math.hypot(v.x - x, v.z - z);
      if (d < r && col.lineOfSight(v.x, 1.5, v.z, x, 1.4, z)) return true;
    }
    return false;
  }

  crime(kind, x, z) {
    const sees = this.level > 0 || this.copSees(x, z, 45);
    switch (kind) {
      case 'shots': if (sees) this.raise(1, 0.15); break;
      case 'assault': if (sees) this.raise(1, 0.5); break;
      case 'carjack': if (sees) this.raise(1, 0.5); break;
      case 'murder': if (sees || Math.random() < 0.3) this.raise(1, 1); break;
      case 'policeCar': this.raise(1, 1); break;
      case 'hitPolice': this.raise(1, 0.5); break;
      case 'copAssault': this.raise(1, 0.8); break;
      case 'copKill': this.raise(2, 2.5); break;
      case 'vehicleDestroyed': if (sees) this.raise(1, 1); break;
      case 'policeDestroyed': this.raise(2, 3); break;
    }
  }

  raise(min, heat) {
    if (this.g.player.dead) return;
    const before = this.level;
    this.heat += heat;
    let l = Math.max(this.level, min);
    for (let i = 5; i >= 1; i--) if (this.heat >= HEAT_FOR_LEVEL[i]) { l = Math.max(l, i); break; }
    this.level = Math.min(5, l);
    this.unseen = 0;
    if (this.level > before) this.g.hud.starsPulse();
  }

  get evading() { return this.level > 0 && this.unseen > 1.5; }

  update(dt) {
    if (this.level === 0) return;
    this.checkT -= dt;
    if (this.checkT <= 0) {
      this.checkT = 0.3;
      const P = this.g.player.getPos();
      this.seen = this.copSees(P.x, P.z, 55 + this.level * 10);
    }
    if (this.seen) this.unseen = 0;
    else this.unseen += dt;
    if (this.unseen > 8 + this.level * 4) {
      this.clear();
      this.g.hud.toast('Lost the cops');
      for (const v of this.g.vehicles.list) if (v.ai instanceof PoliceAI) v.siren = false;
    }
  }
}
