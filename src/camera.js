import * as THREE from 'three';
import { clamp, damp, dampAngle } from './util.js';

export class CameraRig {
  constructor(cam) {
    this.cam = cam;
    this.yaw = Math.PI;
    this.pitch = 0.22;
    this.zoom = 1;
    this.mouseT = 10;
    this.curDist = 6;
    this.dir = new THREE.Vector3(0, 0, 1);
    this.shakeAmt = 0;
    this.recoil = 0;
    this.fov = 70;
  }

  shake(a) { this.shakeAmt = Math.min(1.2, this.shakeAmt + a); }
  kick(a) { this.recoil += a; }

  update(dt, g) {
    const inp = g.input, p = g.player;
    const sens = 0.0022;
    if (inp.active) {
      this.yaw -= inp.mouse.dx * sens;
      this.pitch += inp.mouse.dy * sens;
      if (inp.mouse.dx || inp.mouse.dy) this.mouseT = 0;
    }
    const pad = inp.pad;
    if (pad.rx || pad.ry) {
      // right stick: curved response for fine aiming, slower while aiming down sights
      const curve = (v) => Math.sign(v) * Math.pow(Math.abs(v), 1.6);
      const k = (p.aiming ? 1.5 : 3.2) * dt;
      this.yaw -= curve(pad.rx) * k;
      this.pitch += curve(pad.ry) * k * 0.7;
      this.mouseT = 0;
    }
    if (p.vehicle && inp.mouse.wheel) this.zoom = clamp(this.zoom + inp.mouse.wheel * 0.12, 0.6, 1.8);
    this.mouseT += dt;
    this.pitch -= this.recoil;
    this.recoil = damp(this.recoil, 0, 20, dt);
    this.pitch = clamp(this.pitch, -0.55, 1.25);

    let tx, ty, tz, dist, shoulder = 0, fov = 70;
    const v = p.vehicle;
    if (v) {
      tx = v.x; ty = v.y + v.t.h * 0.9 + 0.4; tz = v.z;
      dist = (v.t.len * 1.25 + 3.5) * this.zoom + Math.min(Math.abs(v.speed) * 0.05, 2.5);
      if (this.mouseT > 1.4 && Math.abs(v.speed) > 2) {
        const back = v.speed < -2 ? v.heading + Math.PI : v.heading;
        this.yaw = dampAngle(this.yaw, back, 2.8, dt);
        this.pitch = damp(this.pitch, 0.2, 1.5, dt);
      }
      fov = 70 + clamp(Math.abs(v.speed) - 15, 0, 30) * 0.4;
    } else {
      tx = p.x; ty = p.y + 1.6; tz = p.z;
      dist = p.aiming ? 2.3 : 4.8;
      shoulder = p.aiming ? 0.7 : 0.35;
      fov = p.aiming ? 52 : 70;
      if (p.dead) { dist = 7; shoulder = 0; }
    }
    this.fov = damp(this.fov, fov, 6, dt);
    if (Math.abs(this.cam.fov - this.fov) > 0.05) { this.cam.fov = this.fov; this.cam.updateProjectionMatrix(); }

    const cp = Math.cos(this.pitch);
    const dx = Math.sin(this.yaw) * cp, dy = -Math.sin(this.pitch), dz = Math.cos(this.yaw) * cp;
    this.dir.set(dx, dy, dz);
    const rx = -Math.cos(this.yaw), rz = Math.sin(this.yaw);
    const px = tx + rx * shoulder, py = ty, pz = tz + rz * shoulder;

    // pull the camera in front of walls
    let want = dist;
    const t = g.colliders.raycast(px, py, pz, -dx, -dy, -dz, dist);
    if (t < want) want = Math.max(0.6, t - 0.35);
    this.curDist = want < this.curDist ? want : damp(this.curDist, want, 4, dt);

    let cx = px - dx * this.curDist, cy = py - dy * this.curDist, cz = pz - dz * this.curDist;
    const gy = g.city.groundHeight(cx, cz) + 0.3;
    if (cy < gy) cy = gy;

    if (this.shakeAmt > 0.001) {
      const s = this.shakeAmt * 0.35;
      cx += (Math.random() - 0.5) * s; cy += (Math.random() - 0.5) * s; cz += (Math.random() - 0.5) * s;
      this.shakeAmt = damp(this.shakeAmt, 0, 5, dt);
    }
    this.cam.position.set(cx, cy, cz);
    // aim the camera so the screen centre is exactly along `dir`
    this.cam.lookAt(cx + dx * 10, cy + dy * 10, cz + dz * 10);
    this.dir.set(dx, dy, dz);
  }
}
