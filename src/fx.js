import * as THREE from 'three';
import { rand, pick } from './util.js';
import { isSafe } from './safe.js';

const CONFETTI = [0xff4f8b, 0xffd23a, 0x3fd2ff, 0x7dff6a, 0xb47dff, 0xff8a3a];

function softTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.4, 'rgba(255,255,255,0.6)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class FX {
  constructor(scene) {
    this.scene = scene;
    const tex = softTexture();
    this.pool = [];
    this.active = [];
    for (let i = 0; i < 420; i++) {
      const m = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: true });
      const s = new THREE.Sprite(m);
      s.visible = false;
      s.renderOrder = 2;
      scene.add(s);
      this.pool.push({ s, vx: 0, vy: 0, vz: 0, life: 0, max: 1, s0: 1, s1: 1, a: 1, grav: 0, drag: 0 });
    }
    this.light = new THREE.PointLight(0xffa050, 0, 40, 1.6);
    scene.add(this.light);
    this.tracers = [];
    for (let i = 0; i < 24; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 1], 3));
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffe9a0, transparent: true, opacity: 0 }));
      line.frustumCulled = false;
      scene.add(line);
      this.tracers.push({ line, life: 0 });
    }
    this.tracerIdx = 0;
  }

  emit(x, y, z, o) {
    const p = this.pool.pop();
    if (!p) return;
    p.s.position.set(x, y, z);
    p.vx = o.vx || 0; p.vy = o.vy || 0; p.vz = o.vz || 0;
    p.life = p.max = o.life || 1;
    p.s0 = o.size || 1; p.s1 = o.size1 ?? p.s0;
    p.a = o.alpha ?? 1;
    p.grav = o.grav || 0; p.drag = o.drag || 0;
    const m = p.s.material;
    m.color.setHex(o.color ?? 0xffffff);
    m.blending = o.add ? THREE.AdditiveBlending : THREE.NormalBlending;
    m.opacity = p.a;
    p.s.scale.setScalar(p.s0);
    p.s.visible = true;
    this.active.push(p);
  }

  flash(x, y, z, intensity) {
    this.light.position.set(x, y, z);
    this.light.intensity = Math.max(this.light.intensity, intensity);
  }

  sparks(x, y, z, n = 6) {
    for (let i = 0; i < n; i++) this.emit(x, y, z, { vx: rand(-4, 4), vy: rand(0, 5), vz: rand(-4, 4), life: rand(0.15, 0.35), size: 0.18, size1: 0.05, color: 0xffd27a, add: true, grav: 14 });
  }
  dust(x, y, z) {
    for (let i = 0; i < 3; i++) this.emit(x, y, z, { vx: rand(-0.6, 0.6), vy: rand(0.3, 1.2), vz: rand(-0.6, 0.6), life: 0.6, size: 0.3, size1: 0.9, color: 0x9a9080, alpha: 0.5 });
  }
  // a hit on a person: a burst of confetti in work-safe mode
  blood(x, y, z, dx = 0, dz = 0) {
    if (isSafe()) {
      for (let i = 0; i < 9; i++) this.emit(x, y, z, { vx: dx * 1.5 + rand(-2, 2), vy: rand(1, 3.5), vz: dz * 1.5 + rand(-2, 2), life: rand(0.6, 1.1), size: 0.12, size1: 0.09, color: pick(CONFETTI), grav: 4, drag: 2.5 });
      return;
    }
    for (let i = 0; i < 7; i++) this.emit(x, y, z, { vx: dx * 2 + rand(-1.5, 1.5), vy: rand(0, 2.5), vz: dz * 2 + rand(-1.5, 1.5), life: rand(0.3, 0.6), size: 0.22, size1: 0.12, color: 0x8a0000, alpha: 0.9, grav: 9 });
  }
  smoke(x, y, z, dark) {
    this.emit(x + rand(-0.2, 0.2), y, z + rand(-0.2, 0.2), { vx: rand(-0.3, 0.3), vy: rand(1.2, 2.2), vz: rand(-0.3, 0.3), life: rand(1.2, 2), size: 0.7, size1: 3, color: dark ? 0x222222 : 0x8a8a8a, alpha: dark ? 0.55 : 0.35, drag: 0.5 });
  }
  fire(x, y, z) {
    this.emit(x + rand(-0.4, 0.4), y, z + rand(-0.4, 0.4), { vx: rand(-0.3, 0.3), vy: rand(1.5, 3), vz: rand(-0.3, 0.3), life: rand(0.35, 0.6), size: 1.1, size1: 0.2, color: Math.random() < 0.5 ? 0xff7a1a : 0xffb02e, add: true });
    if (Math.random() < 0.3) this.smoke(x, y + 0.8, z, true);
    this.flash(x, y + 1, z, 6);
  }
  // knocked out in work-safe mode: little stars circling the head
  dizzy(x, y, z, t) {
    const a = t * 5 + rand(-0.2, 0.2);
    this.emit(x + Math.cos(a) * 0.32, y, z + Math.sin(a) * 0.32, { vy: 0.15, life: 0.45, size: 0.1, size1: 0.04, color: 0xffe066, add: true });
  }
  muzzle(x, y, z) {
    if (isSafe()) { // a puff of air, no flash
      this.emit(x, y, z, { vx: rand(-0.3, 0.3), vy: rand(0.2, 0.6), vz: rand(-0.3, 0.3), life: 0.25, size: 0.12, size1: 0.35, color: 0xffffff, alpha: 0.5 });
      return;
    }
    this.emit(x, y, z, { life: 0.05, size: 0.55, size1: 0.3, color: 0xffd27a, add: true });
    this.flash(x, y, z, 5);
  }
  explosion(x, y, z) {
    for (let i = 0; i < 34; i++) this.emit(x, y, z, { vx: rand(-7, 7), vy: rand(1, 9), vz: rand(-7, 7), life: rand(0.4, 0.9), size: rand(1.5, 3), size1: 0.4, color: Math.random() < 0.5 ? 0xff6a10 : 0xffc040, add: true, drag: 2.5 });
    for (let i = 0; i < 22; i++) this.emit(x, y + 1, z, { vx: rand(-3, 3), vy: rand(2, 5), vz: rand(-3, 3), life: rand(1.5, 3), size: 2, size1: 6, color: 0x1e1e1e, alpha: 0.7, drag: 1.2 });
    this.sparks(x, y, z, 18);
    this.flash(x, y + 1.5, z, 80);
  }

  tracer(ax, ay, az, bx, by, bz) {
    const t = this.tracers[this.tracerIdx++ % this.tracers.length];
    const p = t.line.geometry.attributes.position;
    p.setXYZ(0, ax, ay, az); p.setXYZ(1, bx, by, bz); p.needsUpdate = true;
    t.life = 0.06;
    t.line.material.opacity = 0.9;
    t.line.material.color.setHex(isSafe() ? 0xff8a3a : 0xffe9a0); // foam darts are orange
  }

  update(dt) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.s.visible = false;
        this.active[i] = this.active[this.active.length - 1];
        this.active.pop();
        this.pool.push(p);
        continue;
      }
      const k = 1 - p.life / p.max;
      p.vy -= p.grav * dt;
      if (p.drag) { const f = Math.exp(-p.drag * dt); p.vx *= f; p.vy *= f; p.vz *= f; }
      p.s.position.x += p.vx * dt; p.s.position.y += p.vy * dt; p.s.position.z += p.vz * dt;
      p.s.scale.setScalar(p.s0 + (p.s1 - p.s0) * k);
      p.s.material.opacity = p.a * (1 - k);
    }
    for (const t of this.tracers) {
      if (t.life > 0) { t.life -= dt; t.line.material.opacity = Math.max(0, t.life / 0.06) * 0.9; }
    }
    this.light.intensity *= Math.exp(-14 * dt);
  }
}
