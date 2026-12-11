import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { faceTexture } from './textures.js';

import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const cap = (r, len, ty = 0, segs = 8) => {
  const g = new THREE.CapsuleGeometry(r, len, 3, segs);
  g.translate(0, ty, 0);
  return g;
};

const GEO = (() => {
  const torso = new THREE.CapsuleGeometry(0.19, 0.26, 4, 10);
  torso.scale(1.22, 1, 0.72); torso.translate(0, 0.33, 0);
  const pelvis = new THREE.CapsuleGeometry(0.13, 0.16, 3, 8);
  pelvis.rotateZ(Math.PI / 2); pelvis.scale(1, 1, 0.85); pelvis.translate(0, 0.03, 0);
  const head = new THREE.SphereGeometry(0.135, 16, 12); head.scale(1, 1.13, 1.02); head.translate(0, 0.17, 0);
  const hair = new THREE.SphereGeometry(0.146, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.52);
  hair.scale(1, 1.1, 1.04); hair.rotateX(-0.35); hair.translate(0, 0.19, -0.012);
  const longHair = new THREE.CapsuleGeometry(0.12, 0.18, 3, 8); longHair.scale(1.15, 1, 0.55); longHair.translate(0, 0.05, -0.08);
  const capTop = new THREE.CylinderGeometry(0.15, 0.155, 0.09, 14); capTop.translate(0, 0.31, 0);
  const brim = new RoundedBoxGeometry(0.26, 0.025, 0.14, 2, 0.01); brim.translate(0, 0.27, 0.13);
  const shoe = new RoundedBoxGeometry(0.14, 0.09, 0.27, 2, 0.04); shoe.translate(0, -0.42, 0.05);
  const gun = new RoundedBoxGeometry(0.055, 0.26, 0.1, 2, 0.015); gun.translate(0, -0.36, 0.04);
  const neck = new THREE.CylinderGeometry(0.055, 0.065, 0.12, 8); neck.translate(0, 0.66, 0);
  return {
    upperLeg: cap(0.095, 0.3, -0.22), lowerLeg: cap(0.078, 0.3, -0.22), shoe,
    torso, pelvis, neck, head, hair, longHair, capTop, brim,
    upperArm: cap(0.066, 0.2, -0.14), foreArm: cap(0.056, 0.2, -0.14), hand: new THREE.SphereGeometry(0.062, 8, 6).translate(0, -0.3, 0.01),
    gun,
  };
})();

const FACE = faceTexture();
// Every body part shares one material: colours live in the vertices and only the head
// samples the face texture (everything else points its UVs at the texture's white area).
const BODY_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, map: FACE, roughness: 0.75 });
const _c = new THREE.Color();
function painted(geo, color, face, sx = 1) {
  let g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (sx !== 1) g.scale(sx, 1, 1);
  const n = g.attributes.position.count;
  _c.setHex(color);
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (!face) { const uv = g.attributes.uv; for (let i = 0; i < n; i++) uv.setXY(i, 0.75, 0.9); }
  return g;
}
// merged part geometry, cached by its look so it can be shared and never needs disposing
const partCache = new Map();
function part(key, pieces) {
  let g = partCache.get(key);
  if (!g) {
    g = mergeGeometries(pieces.map(([geo, color, face, sx]) => painted(geo, color, !!face, sx)));
    partCache.set(key, g);
  }
  return g;
}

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
// one merged, vertex-coloured mesh from several pieces (used for the in-car driver dummy)
export function bodyPart(key, pieces) { return new THREE.Mesh(part(key, pieces), BODY_MAT); }

export function createHumanoid(o) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const mk = (geo, parent, caster = false) => {
    const m = new THREE.Mesh(geo, BODY_MAT);
    m.castShadow = caster;
    m.userData.caster = caster;
    parent.add(m);
    return m;
  };
  const build = Math.round((o.build ?? 1) * 20) / 20;
  const shoes = o.shoes ?? 0x1c1c1c;
  const legs = [];
  for (const sx of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(sx * 0.105, 0.9, 0); body.add(hip);
    mk(part('ul' + o.pants, [[GEO.upperLeg, o.pants]]), hip, true);
    const knee = new THREE.Group(); knee.position.set(0, -0.44, 0); hip.add(knee);
    mk(part(`ll${o.pants}|${shoes}`, [[GEO.lowerLeg, o.pants], [GEO.shoe, shoes]]), knee, true);
    legs.push({ hip, knee });
  }
  const pelvis = mk(part('pv' + o.pants, [[GEO.pelvis, o.pants]]), body);
  pelvis.position.y = 0.9;
  const torsoG = new THREE.Group(); torsoG.position.set(0, 0.88, 0); body.add(torsoG);
  mk(part(`to${o.shirt}|${o.skin}|${build}`, [[GEO.torso, o.shirt, false, build], [GEO.neck, o.skin]]), torsoG, true);
  const head = new THREE.Group(); head.position.set(0, 0.66, 0); torsoG.add(head);
  const hp = [[GEO.head, o.skin, true]];
  if (o.cap) hp.push([GEO.capTop, o.cap], [GEO.brim, o.cap]);
  else if (!o.bald) hp.push([GEO.hair, o.hair]);
  if (o.longHair && !o.cap) hp.push([GEO.longHair, o.hair]);
  mk(part(`hd${o.skin}|${o.cap ?? ''}|${o.bald ? 1 : 0}|${o.hair}|${o.longHair && !o.cap ? 1 : 0}`, hp), head, true);
  const arms = [];
  const sleeve = o.sleeves ?? o.shirt;
  for (const sx of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(sx * (0.27 * build + 0.03), 0.55, 0); torsoG.add(sh);
    mk(part('ua' + sleeve, [[GEO.upperArm, sleeve]]), sh);
    const elbow = new THREE.Group(); elbow.position.set(0, -0.3, 0); sh.add(elbow);
    const fore = o.shortSleeves ? o.skin : sleeve;
    mk(part(`fa${fore}|${o.skin}`, [[GEO.foreArm, fore], [GEO.hand, o.skin]]), elbow);
    arms.push({ sh, elbow });
  }
  const gun = mk(part('gun', [[GEO.gun, 0x161616]]), arms[1].elbow);
  gun.visible = !!o.gun;
  root.scale.setScalar(o.height ?? 1);
  root.userData = {
    body, torso: torsoG, head, gun, shadows: true,
    legL: legs[0].hip, legR: legs[1].hip, kneeL: legs[0].knee, kneeR: legs[1].knee,
    armL: arms[0].sh, armR: arms[1].sh, foreL: arms[0].elbow, foreR: arms[1].elbow,
  };
  return root;
}

// distance level of detail: hide far-away people, and only let nearby ones cast shadows
export function humanoidLOD(model, dist) {
  const u = model.userData;
  const show = dist < 130;
  if (u.body.visible !== show) u.body.visible = show;
  const sh = dist < 40;
  if (u.shadows !== sh) {
    u.shadows = sh;
    model.traverse((m) => { if (m.isMesh && m.userData.caster) m.castShadow = sh; });
  }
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
