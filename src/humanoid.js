import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { faceTexture } from './textures.js';

const cap = (r, len, ty = 0, segs = 10) => {
  const g = new THREE.CapsuleGeometry(r, len, 4, segs);
  g.translate(0, ty, 0);
  return g;
};

const GEO = (() => {
  const torso = new THREE.CapsuleGeometry(0.19, 0.26, 6, 14);
  torso.scale(1.22, 1, 0.72); torso.translate(0, 0.33, 0);
  const pelvis = new THREE.CapsuleGeometry(0.13, 0.16, 4, 10);
  pelvis.rotateZ(Math.PI / 2); pelvis.scale(1, 1, 0.85); pelvis.translate(0, 0.03, 0);
  const head = new THREE.SphereGeometry(0.135, 20, 14); head.scale(1, 1.13, 1.02); head.translate(0, 0.17, 0);
  const hair = new THREE.SphereGeometry(0.146, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.52);
  hair.scale(1, 1.1, 1.04); hair.rotateX(-0.35); hair.translate(0, 0.19, -0.012);
  const longHair = new THREE.CapsuleGeometry(0.12, 0.18, 4, 10); longHair.scale(1.15, 1, 0.55); longHair.translate(0, 0.05, -0.08);
  const capTop = new THREE.CylinderGeometry(0.15, 0.155, 0.09, 16); capTop.translate(0, 0.31, 0);
  const brim = new RoundedBoxGeometry(0.26, 0.025, 0.14, 2, 0.01); brim.translate(0, 0.27, 0.13);
  const shoe = new RoundedBoxGeometry(0.14, 0.09, 0.27, 2, 0.04); shoe.translate(0, -0.42, 0.05);
  const gun = new RoundedBoxGeometry(0.055, 0.26, 0.1, 2, 0.015); gun.translate(0, -0.36, 0.04);
  const neck = new THREE.CylinderGeometry(0.055, 0.065, 0.12, 10); neck.translate(0, 0.66, 0);
  return {
    upperLeg: cap(0.095, 0.3, -0.22), lowerLeg: cap(0.078, 0.3, -0.22), shoe,
    torso, pelvis, neck, head, hair, longHair, capTop, brim,
    upperArm: cap(0.066, 0.2, -0.14), foreArm: cap(0.056, 0.2, -0.14), hand: new THREE.SphereGeometry(0.062, 10, 8).translate(0, -0.3, 0.01),
    gun,
  };
})();

const FACE = faceTexture();
const mats = new Map();
export function mat(color, face = false) {
  const k = color + (face ? 'f' : '');
  let m = mats.get(k);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: face ? 0.6 : 0.8, map: face ? FACE : null });
    mats.set(k, m);
  }
  return m;
}

export function createHumanoid(o) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const mk = (geo, color, parent, shadow = false, face = false) => {
    const m = new THREE.Mesh(geo, mat(color, face));
    m.castShadow = shadow;
    parent.add(m);
    return m;
  };
  const build = o.build ?? 1;
  const legs = [];
  for (const sx of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(sx * 0.105, 0.9, 0); body.add(hip);
    mk(GEO.upperLeg, o.pants, hip, true);
    const knee = new THREE.Group(); knee.position.set(0, -0.44, 0); hip.add(knee);
    mk(GEO.lowerLeg, o.pants, knee, true);
    mk(GEO.shoe, o.shoes ?? 0x1c1c1c, knee);
    legs.push({ hip, knee });
  }
  const pelvis = mk(GEO.pelvis, o.pants, body);
  pelvis.position.y = 0.9;
  const torsoG = new THREE.Group(); torsoG.position.set(0, 0.88, 0); body.add(torsoG);
  const torso = mk(GEO.torso, o.shirt, torsoG, true);
  torso.scale.x = build;
  mk(GEO.neck, o.skin, torsoG);
  const head = new THREE.Group(); head.position.set(0, 0.66, 0); torsoG.add(head);
  mk(GEO.head, o.skin, head, true, true);
  if (o.cap) { mk(GEO.capTop, o.cap, head); mk(GEO.brim, o.cap, head); }
  else if (!o.bald) mk(GEO.hair, o.hair, head);
  if (o.longHair && !o.cap) mk(GEO.longHair, o.hair, head);
  const arms = [];
  for (const sx of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(sx * (0.27 * build + 0.03), 0.55, 0); torsoG.add(sh);
    mk(GEO.upperArm, o.sleeves ?? o.shirt, sh);
    const elbow = new THREE.Group(); elbow.position.set(0, -0.3, 0); sh.add(elbow);
    mk(o.shortSleeves ? GEO.foreArm : GEO.foreArm, o.shortSleeves ? o.skin : o.sleeves ?? o.shirt, elbow);
    mk(GEO.hand, o.skin, elbow);
    arms.push({ sh, elbow });
  }
  const gun = mk(GEO.gun, 0x161616, arms[1].elbow);
  gun.visible = !!o.gun;
  root.scale.setScalar(o.height ?? 1);
  root.userData = {
    body, torso: torsoG, head, gun,
    legL: legs[0].hip, legR: legs[1].hip, kneeL: legs[0].knee, kneeR: legs[1].knee,
    armL: arms[0].sh, armR: arms[1].sh, foreL: arms[0].elbow, foreR: arms[1].elbow,
  };
  return root;
}

// pose: null | 'aim' | 'punch' | 'hands'
export function animateHumanoid(model, phase, amount, pose, aimPitch = 0) {
  const u = model.userData;
  const s = Math.sin(phase) * amount;
  u.legL.rotation.x = s * 0.75;
  u.legR.rotation.x = -s * 0.75;
  u.kneeL.rotation.x = amount * (0.08 + 1.0 * Math.max(0, Math.sin(phase - 0.6)));
  u.kneeR.rotation.x = amount * (0.08 + 1.0 * Math.max(0, -Math.sin(phase - 0.6)));
  u.armL.rotation.set(-s * 0.65, 0, 0.07);
  u.armR.rotation.set(s * 0.65, 0, -0.07);
  u.foreL.rotation.set(-0.25 - amount * 0.45, 0, 0);
  u.foreR.rotation.set(-0.25 - amount * 0.45, 0, 0);
  u.body.position.y = Math.abs(Math.cos(phase)) * 0.045 * amount;
  u.torso.rotation.set(amount * 0.08, Math.sin(phase) * 0.08 * amount, 0);
  u.head.rotation.set(-amount * 0.05, 0, 0);
  if (pose === 'aim') {
    u.armR.rotation.set(-Math.PI / 2 - aimPitch, 0, 0);
    u.foreR.rotation.set(0, 0, 0);
    u.armL.rotation.set(-Math.PI / 2 - aimPitch + 0.15, 0.6, 0);
    u.foreL.rotation.set(-0.5, 0, 0);
    u.torso.rotation.set(0, 0, 0);
    u.head.rotation.set(aimPitch * 0.5, 0, 0);
  } else if (pose === 'punch') {
    u.armR.rotation.set(-Math.PI / 2, 0, 0);
    u.foreR.rotation.set(0, 0, 0);
    u.armL.rotation.set(-0.8, 0, 0.2);
    u.foreL.rotation.set(-1.6, 0, 0);
    u.torso.rotation.set(0.05, -0.3, 0);
  } else if (pose === 'hands') {
    u.armL.rotation.set(Math.PI - 0.2, 0, 0.5);
    u.armR.rotation.set(Math.PI - 0.2, 0, -0.5);
    u.foreL.rotation.set(-0.6, 0, 0);
    u.foreR.rotation.set(-0.6, 0, 0);
  }
}

export function setDead(model, dead) {
  const b = model.userData.body;
  b.rotation.set(dead ? -Math.PI / 2 : 0, 0, 0);
  b.position.y = dead ? 0.17 : 0;
}
