import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, damp, pick } from './util.js';
import { WORLD_LIMIT } from './city.js';
import { bodyPart } from './humanoid.js';
import { beamTexture } from './textures.js';

// cab: [cabin length fraction, cabin centre offset fraction], ws/rw: windshield / rear window run (m)
export const CAR_TYPES = {
  sedan:   { label: 'Meridian', len: 4.5, wid: 1.9, h: 1.45, accel: 12, top: 34, grip: 9, steer: 2.3, hp: 900, mass: 1.0, cab: [0.52, -0.04], ws: 0.62, rw: 0.55, belt: 0.5, colors: [0x8a1c1c, 0x1f3d6b, 0xd9d9d9, 0x2b2b2b, 0x5e6b4a, 0x9b8b6a, 0x3d6e8c, 0x6b2f5e, 0xb0b4b8] },
  sports:  { label: 'Strix GT', len: 4.4, wid: 2.0, h: 1.18, accel: 21, top: 52, grip: 10.5, steer: 2.6, hp: 750, mass: 0.9, cab: [0.48, -0.06], ws: 0.8, rw: 0.75, belt: 0.52, colors: [0xd11f2f, 0xf2c200, 0x1a1a1a, 0xf5f5f5, 0x1d6fd1, 0xff6a00], spoiler: true },
  muscle:  { label: 'Brawler', len: 4.8, wid: 2.0, h: 1.32, accel: 17, top: 46, grip: 7.5, steer: 2.3, hp: 1000, mass: 1.15, cab: [0.42, -0.1], ws: 0.55, rw: 0.45, belt: 0.55, colors: [0x0f0f0f, 0x7a1010, 0x2f5d2f, 0xc77d1a, 0x264a8a], scoop: true },
  van:     { label: 'Packhorse', len: 5.3, wid: 2.15, h: 2.3, accel: 9, top: 28, grip: 7, steer: 2.0, hp: 1400, mass: 1.7, van: true, belt: 0.32, colors: [0xe8e8e8, 0x2f4f7f, 0x7f6a4f, 0x3c3c3c] },
  taxi:    { label: 'Metro Cab', len: 4.6, wid: 1.9, h: 1.45, accel: 12, top: 34, grip: 9, steer: 2.3, hp: 950, mass: 1.0, cab: [0.52, -0.04], ws: 0.62, rw: 0.55, belt: 0.5, colors: [0xf2c200], taxi: true },
  police:  { label: 'Patrol Cruiser', len: 4.8, wid: 1.95, h: 1.45, accel: 17, top: 46, grip: 10, steer: 2.6, hp: 1300, mass: 1.25, cab: [0.5, -0.04], ws: 0.62, rw: 0.55, belt: 0.5, colors: [0x111418], police: true },
  armored: { label: 'Strongbox', len: 5.6, wid: 2.3, h: 2.5, accel: 9, top: 30, grip: 8, steer: 1.9, hp: 3600, mass: 2.6, van: true, armored: true, belt: 0.34, colors: [0x3a3f44] },
};

const tireMat = new THREE.MeshStandardMaterial({ color: 0x121212, roughness: 0.85, side: THREE.DoubleSide });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xb4b8be, metalness: 0.6, roughness: 0.3 });
const glassMat = new THREE.MeshStandardMaterial({ color: 0x10181f, metalness: 0.9, roughness: 0.06 });
const trimMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }); // trim + plate, coloured per vertex
const whiteMat = new THREE.MeshPhysicalMaterial({ color: 0xf2f2f2, metalness: 0.2, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08 });
export const headlightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff1c4, emissiveIntensity: 0.5, roughness: 0.1 });
const charMat = new THREE.MeshStandardMaterial({ color: 0x161412, roughness: 1 });
const taxiSignMat = new THREE.MeshStandardMaterial({ color: 0xffe27a, emissive: 0xffcc33, emissiveIntensity: 0.6 });
export const beamMat = new THREE.MeshBasicMaterial({ map: beamTexture(), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });

const paintCache = new Map();
function paint(c) {
  let m = paintCache.get(c);
  if (!m) {
    m = new THREE.MeshPhysicalMaterial({ color: c, metalness: 0.5, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.06 });
    paintCache.set(c, m);
  }
  return m;
}

const BEV = 0.07;
const WHEEL_R = 0.38;

// Extrude a side profile (x = along car length, y = height) across the car's width.
function extrude(shape, width, bevel = BEV, crease = Math.PI / 4) {
  const depth = Math.max(0.01, width - bevel * 2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 10, steps: 1,
  });
  g.rotateY(-Math.PI / 2);
  g.translate(depth / 2, 0, 0);
  return toCreasedNormals(g, crease);
}

function roundRect(z0, z1, y0, y1, r) {
  const s = new THREE.Shape();
  s.moveTo(z0 + r, y0); s.lineTo(z1 - r, y0); s.quadraticCurveTo(z1, y0, z1, y0 + r);
  s.lineTo(z1, y1 - r); s.quadraticCurveTo(z1, y1, z1 - r, y1); s.lineTo(z0 + r, y1);
  s.quadraticCurveTo(z0, y1, z0, y1 - r); s.lineTo(z0, y0 + r); s.quadraticCurveTo(z0, y0, z0 + r, y0);
  return s;
}

function addArches(s, wheelZ, base, ra) {
  const wy = WHEEL_R;
  for (const wz of [-wheelZ, wheelZ]) {
    s.lineTo(wz - ra, base);
    s.lineTo(wz - ra, wy);
    s.absarc(wz, wy, ra, Math.PI, 0, true);
    s.lineTo(wz + ra, base);
  }
}

function lowerShape(L, base, yb, wheelZ) {
  const h = L / 2, s = new THREE.Shape();
  s.moveTo(-h + 0.25, base);
  addArches(s, wheelZ, base, 0.5);
  s.lineTo(h - 0.22, base);
  s.quadraticCurveTo(h, base, h, base + 0.22);
  s.lineTo(h, yb - 0.2);
  s.quadraticCurveTo(h - 0.02, yb - 0.05, h - 0.35, yb - 0.03);
  s.lineTo(-h + 0.35, yb);
  s.quadraticCurveTo(-h + 0.02, yb, -h, yb - 0.16);
  s.lineTo(-h, base + 0.2);
  s.quadraticCurveTo(-h, base, -h + 0.25, base);
  return s;
}

function vanShape(L, H, base, yb, wheelZ) {
  const h = L / 2, s = new THREE.Shape();
  s.moveTo(-h + 0.2, base);
  addArches(s, wheelZ, base, 0.5);
  s.lineTo(h - 0.18, base);
  s.quadraticCurveTo(h, base, h, base + 0.2);
  s.lineTo(h, yb + 0.05);
  s.quadraticCurveTo(h, yb + 0.25, h - 0.4, yb + 0.3);
  s.lineTo(h - 1.05, H - 0.17);
  s.quadraticCurveTo(h - 1.2, H - 0.02, h - 1.45, H - 0.02);
  s.lineTo(-h + 0.15, H - 0.02);
  s.quadraticCurveTo(-h, H - 0.02, -h, H - 0.17);
  s.lineTo(-h, base + 0.15);
  s.quadraticCurveTo(-h, base, -h + 0.2, base);
  return s;
}

// A cabin's window outline: the cabin profile cut off at the roof line and pushed out by `off`, so the glass
// stands just proud of the painted cabin and the roof above the cut stays painted.
function windowShape(shape, yTop, off) {
  const pts = [];
  for (const p of shape.getPoints(12)) if (!pts.length || p.distanceTo(pts[pts.length - 1]) > 1e-4) pts.push(p);
  if (pts[0].distanceTo(pts[pts.length - 1]) < 1e-4) pts.pop();
  const cut = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], ain = a.y <= yTop, bin = b.y <= yTop;
    if (ain) cut.push(a);
    if (ain !== bin) cut.push(new THREE.Vector2(a.x + ((b.x - a.x) * (yTop - a.y)) / (b.y - a.y), yTop));
  }
  let area = 0;
  for (let i = 0; i < cut.length; i++) { const a = cut[i], b = cut[(i + 1) % cut.length]; area += a.x * b.y - b.x * a.y; }
  const sg = area > 0 ? 1 : -1;
  const nrm = (a, b) => { const d = b.clone().sub(a).normalize(); return new THREE.Vector2(d.y * sg, -d.x * sg); };
  return new THREE.Shape(cut.map((p, i) => {
    const n1 = nrm(cut[(i - 1 + cut.length) % cut.length], p), n2 = nrm(p, cut[(i + 1) % cut.length]);
    const m = n1.clone().add(n2).normalize();
    return p.clone().addScaledVector(m, off / Math.max(0.35, m.dot(n1)));
  }));
}

// A pillar: a band along a quadratic window edge (p0 -> c -> p1), from `inner` to `outer` metres off the
// edge on its outward side (the side `out` points to), extruded `width` wide.
function pillarGeo(p0, c, p1, out, inner, outer, width) {
  const q = (t) => new THREE.Vector2(
    (1 - t) ** 2 * p0.x + 2 * (1 - t) * t * c.x + t * t * p1.x, (1 - t) ** 2 * p0.y + 2 * (1 - t) * t * c.y + t * t * p1.y);
  const a = [], b = [];
  for (let i = 0; i <= 8; i++) {
    const t = 0.03 + (i / 8) * 0.94,   // stop short of the roof so the ends do not poke above it
      d = q(Math.min(1, t + 0.01)).sub(q(Math.max(0, t - 0.01))).normalize();
    const n = new THREE.Vector2(d.y, -d.x);
    if (n.dot(out) < 0) n.negate();
    a.push(q(t).addScaledVector(n, outer)); b.push(q(t).addScaledVector(n, inner));
  }
  return extrude(new THREE.Shape([...a, ...b.reverse()]), width, 0.015, Math.PI / 3);
}

function tireGeo() {
  const pts = [];
  const r0 = 0.22, r1 = WHEEL_R, w = 0.135, c = 0.06;
  pts.push(new THREE.Vector2(r0, -w));
  for (let i = 0; i <= 4; i++) { const a = -Math.PI / 2 + (i / 4) * (Math.PI / 2); pts.push(new THREE.Vector2(r1 - c + Math.cos(a) * c, -w + c + Math.sin(a) * c)); }
  for (let i = 0; i <= 4; i++) { const a = (i / 4) * (Math.PI / 2); pts.push(new THREE.Vector2(r1 - c + Math.cos(a) * c, w - c + Math.sin(a) * c)); }
  pts.push(new THREE.Vector2(r0, w));
  const g = new THREE.LatheGeometry(pts, 20);
  g.rotateZ(Math.PI / 2);
  return g;
}

function rimGeo() {
  const parts = [];
  const disc = new THREE.CylinderGeometry(0.235, 0.235, 0.2, 16); disc.rotateZ(Math.PI / 2); parts.push(disc);
  for (let i = 0; i < 5; i++) {
    const sp = new THREE.BoxGeometry(0.24, 0.05, 0.44);
    sp.rotateX((i / 5) * Math.PI);
    parts.push(sp);
  }
  const hub = new THREE.CylinderGeometry(0.075, 0.075, 0.24, 12); hub.rotateZ(Math.PI / 2); parts.push(hub);
  for (const p of parts) { p.deleteAttribute('uv'); }
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
}

const TIRE = tireGeo(), RIM = rimGeo();
const rb = (w, h, d, r = 0.03) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
const HEAD = rb(0.44, 0.15, 0.1, 0.045), TAIL = rb(0.48, 0.12, 0.08, 0.035), MIRROR = rb(0.18, 0.1, 0.12, 0.035), PLATE = rb(0.44, 0.13, 0.03, 0.01);
const BEAM = new THREE.PlaneGeometry(3.4, 10); BEAM.rotateX(-Math.PI / 2);
const DUMMY_TORSO = new THREE.CapsuleGeometry(0.2, 0.28, 3, 8); DUMMY_TORSO.translate(0, 0.32, 0);
const DUMMY_HEAD = new THREE.SphereGeometry(0.135, 10, 8); DUMMY_HEAD.translate(0, 0.78, 0);

const typeGeo = new Map();
function geoFor(type, t) {
  let G = typeGeo.get(type);
  if (G) return G;
  const W = t.wid, L = t.len, H = t.h, base = 0.33;
  const yb = base + (H - base) * t.belt;
  const wheelZ = L / 2 - 0.88;
  G = { yb, wheelZ };
  if (t.van) {
    G.lower = extrude(vanShape(L, H, base, yb, wheelZ), W);
    const h = L / 2;
    const A = { z: h - 0.4, y: yb + 0.3 }, B = { z: h - 1.05, y: H - 0.17 };
    const dz = B.z - A.z, dy = B.y - A.y, dl = Math.hypot(dz, dy);
    const nz = dy / dl, ny = -dz / dl;
    const at = (f, o) => ({ z: A.z + dz * f + nz * o, y: A.y + dy * f + ny * o });
    const p1 = at(0.1, BEV + 0.008), p2 = at(0.9, BEV + 0.008);   // the body's bevel grows its outline by BEV
    const back = t.armored ? h - 1.45 : h - 2.1;
    const s = new THREE.Shape();
    s.moveTo(back, p1.y); s.lineTo(p1.z, p1.y); s.lineTo(p2.z, p2.y); s.lineTo(back, p2.y); s.lineTo(back, p1.y);
    G.glass = extrude(s, W + 0.03, 0.012, 0.3);
    if (!t.armored) {
      const sw = new THREE.Shape();
      const y0 = p1.y + 0.05, y1 = p2.y - 0.02;
      sw.moveTo(-h + 0.5, y0); sw.lineTo(back - 0.35, y0); sw.lineTo(back - 0.35, y1); sw.lineTo(-h + 0.5, y1); sw.lineTo(-h + 0.5, y0);
      G.sideGlass = extrude(sw, W + 0.025, 0.01, 0.3);
    }
    G.headY = base + (yb - base) * 0.8;
    G.mirrorZ = A.z - 0.1; G.mirrorY = A.y + 0.05; G.mirrorX = W / 2 + 0.06;
  } else {
    G.lower = extrude(lowerShape(L, base, yb, wheelZ), W);
    const cabL = L * t.cab[0], cabZ = L * t.cab[1];
    const zr = cabZ - cabL / 2, zf = cabZ + cabL / 2, y0 = yb - 0.04, y1 = H - 0.1;
    const s = new THREE.Shape();
    s.moveTo(zr, y0); s.lineTo(zf, y0);
    s.quadraticCurveTo(zf - t.ws * 0.45, y0 + (y1 - y0) * 0.62, zf - t.ws, y1);
    s.lineTo(zr + t.rw, y1);
    s.quadraticCurveTo(zr + t.rw * 0.3, y1 - (y1 - y0) * 0.25, zr, y0);
    // the cabin is painted (its roof included); the windows are the same outline cut below the roof line,
    // standing 8 mm proud of it, framed by A-, B- and C-pillars
    const cw = W * 0.86;
    G.cabin = extrude(s, cw, 0.06, Math.PI / 3);
    G.glass = extrude(windowShape(s, y1 - 0.075, 0.056), cw + 0.016, 0.012, Math.PI / 3);
    const V = (z, y) => new THREE.Vector2(z, y), dy = y1 - y0;
    const aP = pillarGeo(V(zf, y0), V(zf - t.ws * 0.45, y0 + dy * 0.62), V(zf - t.ws, y1), V(1, 0.3), -0.01, 0.074, 0.07);
    const cP = pillarGeo(V(zr + t.rw, y1), V(zr + t.rw * 0.3, y1 - dy * 0.25), V(zr, y0), V(-1, 0.3), -0.01, 0.074, 0.15);
    const bP = rb(0.09, dy + 0.02, 0.1, 0.03); bP.translate(0, (y0 + y1) / 2, cabZ + 0.05);
    G.pillars = [];
    for (const sx of [-1, 1]) {
      G.pillars.push(aP.clone().translate(sx * (cw / 2 + 0.012 - 0.035), 0, 0));
      G.pillars.push(cP.clone().translate(sx * (cw / 2 + 0.012 - 0.075), 0, 0));
      G.pillars.push(bP.clone().translate(sx * (cw / 2 + 0.012 - 0.045), 0, 0));
    }
    G.headY = yb - 0.13;
    G.mirrorZ = zf - 0.2; G.mirrorY = yb + 0.1; G.mirrorX = W / 2 + 0.05;
    G.stalk = { x: (cw / 2 + W / 2 - 0.04) / 2, w: W / 2 - 0.04 - cw / 2 + 0.03 };
    G.cab = { zr, zf, y0, y1, cabZ };
    // a decal-thin panel over the doors, kept between the wheel arches (radius 0.5; the bevel adds 0.02)
    const archGap = 0.5 + 0.02 + 0.06;
    if (t.police) G.doors = extrude(roundRect(Math.max(zr - 0.05, -wheelZ + archGap), Math.min(zf + 0.1, wheelZ - archGap),
      base + 0.14, yb - 0.07, 0.06), W + 0.008, 0.02);
  }
  G.bumper = rb(W + 0.02, 0.19, 0.18, 0.06);
  G.grille = rb(W * 0.46, 0.16, 0.06, 0.025);
  typeGeo.set(type, G);
  return G;
}

// Static car parts are merged into one mesh per material (cached per car type), so a car is
// ~6 draw calls instead of ~26. Wheels are drawn for all cars at once by WheelPool.
const _col = new THREE.Color();
function prep(geo, x, y, z, color) {
  let g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  g.translate(x, y, z);
  if (color !== undefined) {
    const n = g.attributes.position.count, a = new Float32Array(n * 3);
    _col.setHex(color);
    for (let i = 0; i < n; i++) { a[i * 3] = _col.r; a[i * 3 + 1] = _col.g; a[i * 3 + 2] = _col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  }
  return g;
}

const mergedCache = new Map();
function mergedFor(type, t) {
  let M = mergedCache.get(type);
  if (M) return M;
  const G = geoFor(type, t);
  const W = t.wid, L = t.len, H = t.h, h = L / 2;
  const L2 = { paint: [], glass: [], trim: [], white: [], head: [], tail: [], red: [], blue: [], taxi: [] };
  const TRIM = 0x161616;
  L2.paint.push(prep(G.lower, 0, 0, 0));
  L2.glass.push(prep(G.glass, 0, 0, 0));
  if (G.sideGlass) L2.glass.push(prep(G.sideGlass, 0, 0, 0));
  if (G.cabin) L2.paint.push(prep(G.cabin, 0, 0, 0));
  for (const p of G.pillars ?? []) L2.paint.push(prep(p, 0, 0, 0));
  if (G.doors) L2.white.push(prep(G.doors, 0, 0, 0));
  L2.trim.push(prep(G.bumper, 0, 0.36, h + BEV - 0.05, TRIM));
  L2.trim.push(prep(G.bumper, 0, 0.36, -h - BEV + 0.05, TRIM));
  L2.trim.push(prep(G.grille, 0, G.headY - 0.02, h + BEV - 0.01, TRIM));
  L2.trim.push(prep(PLATE, 0, 0.5, -h - BEV - 0.01, 0xe8e4d0));
  for (const sx of [-1, 1]) {
    L2.head.push(prep(HEAD, sx * (W / 2 - 0.34), G.headY, h + BEV - 0.03));
    L2.tail.push(prep(TAIL, sx * (W / 2 - 0.32), G.headY + 0.04, -h - BEV + 0.02));
    L2.paint.push(prep(MIRROR, sx * G.mirrorX, G.mirrorY, G.mirrorZ));
    if (G.stalk) L2.trim.push(prep(rb(G.stalk.w, 0.035, 0.06, 0.012), sx * G.stalk.x, G.mirrorY - 0.02, G.mirrorZ, TRIM));
  }
  if (t.police) {
    const c = G.cab;
    L2.trim.push(prep(rb(W * 0.72, 0.08, 0.3, 0.03), 0, H, c.cabZ, TRIM));   // sits on the roof (top at H - 0.04)
    L2.red.push(prep(rb(W * 0.32, 0.12, 0.26, 0.04), -W * 0.18, H + 0.08, c.cabZ));
    L2.blue.push(prep(rb(W * 0.32, 0.12, 0.26, 0.04), W * 0.18, H + 0.08, c.cabZ));
  }
  if (t.taxi) L2.taxi.push(prep(rb(0.75, 0.22, 0.32, 0.05), 0, H + 0.07, G.cab.cabZ));
  if (t.spoiler) {
    L2.paint.push(prep(rb(W * 0.94, 0.05, 0.34, 0.02), 0, G.yb + 0.3, -h + 0.28));
    for (const sx of [-1, 1]) L2.trim.push(prep(rb(0.06, 0.26, 0.12, 0.02), sx * W * 0.35, G.yb + 0.15, -h + 0.28, TRIM));
  }
  if (t.scoop) L2.trim.push(prep(rb(0.62, 0.14, 0.9, 0.05), 0, G.yb + 0.1, L * 0.26, TRIM));
  M = {};
  for (const k in L2) if (L2[k].length) M[k] = mergeGeometries(L2[k]);
  mergedCache.set(type, M);
  return M;
}

function buildCar(type, t, color) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const G = geoFor(type, t), M = mergedFor(type, t);
  const W = t.wid, H = t.h, h = t.len / 2;
  const parts = [], casters = [];
  const add = (geo, m, shadow = false) => {
    if (!geo) return null;
    const mesh = new THREE.Mesh(geo, m);
    mesh.castShadow = shadow;
    body.add(mesh);
    parts.push(mesh);
    if (shadow) casters.push(mesh);
    return mesh;
  };
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1a1a, emissiveIntensity: 0.6, roughness: 0.2 });
  add(M.paint, paint(color), true);
  add(M.glass, glassMat, true);
  add(M.trim, trimMat);
  add(M.white, whiteMat);
  add(M.head, headlightMat);
  add(M.tail, tailMat);
  add(M.taxi, taxiSignMat);
  let bar = null;
  if (t.police) {
    const red = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1010, emissiveIntensity: 0.2, roughness: 0.2 });
    const blue = new THREE.MeshStandardMaterial({ color: 0x000040, emissive: 0x1a4dff, emissiveIntensity: 0.2, roughness: 0.2 });
    add(M.red, red); add(M.blue, blue);
    bar = [red, blue];
  }
  // wheels: transforms only; the tyre and rim meshes are drawn by WheelPool
  const wheels = [];
  const wx = W / 2 - 0.16;
  for (const [sx, sz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * wx, WHEEL_R, sz * G.wheelZ);
    body.add(pivot);
    const spin = new THREE.Group();
    pivot.add(spin);
    wheels.push({ pivot, spin, front: sz > 0 });
  }
  // driver dummy (left seat), one merged mesh
  const dummy = bodyPart('car-driver', [[DUMMY_TORSO, 0x3d4450], [DUMMY_HEAD, 0xc68642]]);
  dummy.position.set(W * 0.22, H - 1.02, (G.cab ? G.cab.cabZ + 0.15 : h - 1.7));
  dummy.visible = false;
  body.add(dummy);
  // fake headlight beam on the ground
  const beam = new THREE.Mesh(BEAM, beamMat);
  beam.position.set(0, 0.04, h + 5.2);
  beam.renderOrder = 1;
  root.add(beam);
  return { root, body, wheels, tailMat, bar, dummy, parts, casters, beam };
}

// All tyres and rims in the city as two instanced meshes (2 draw calls in total).
export class WheelPool {
  constructor(scene, max = 320) {
    this.max = max;
    this.tires = new THREE.InstancedMesh(TIRE, tireMat, max);
    this.rims = new THREE.InstancedMesh(RIM, rimMat, max);
    for (const m of [this.tires, this.rims]) {
      m.frustumCulled = false;
      m.count = 0;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(m);
    }
    this.tires.castShadow = true;
  }

  // copy every visible wheel's transform; also switches car shadows by distance
  sync(list, cam) {
    let i = 0;
    for (const v of list) {
      if (v.removed) continue;
      const d = Math.max(Math.abs(v.x - cam.x), Math.abs(v.z - cam.z));
      const sh = d < 70;
      if (v.shadowOn !== sh) { v.shadowOn = sh; for (const m of v.casters) m.castShadow = sh; }
      if (d > 170) continue;
      v.mesh.updateMatrixWorld(true);
      for (const w of v.wheels) {
        if (!w.spin.visible || i >= this.max) continue;
        this.tires.setMatrixAt(i, w.spin.matrixWorld);
        this.rims.setMatrixAt(i, w.spin.matrixWorld);
        i++;
      }
    }
    this.tires.count = this.rims.count = i;
    this.tires.instanceMatrix.needsUpdate = this.rims.instanceMatrix.needsUpdate = true;
  }
}

let VID = 0;

export class Vehicle {
  constructor(type, x, z, heading, color) {
    this.id = ++VID;
    this.type = type;
    this.t = CAR_TYPES[type];
    this.x = x; this.z = z; this.y = 0; this.vy = 0;
    this.heading = heading;
    this.vx = 0; this.vz = 0; this.speed = 0; this.slip = 0; this.yawRate = 0;
    this.health = this.t.hp;
    this.dead = false; this.burnT = -1; this.deadT = 0;
    this.driver = null; this.ai = null; this.keep = false; this.siren = false;
    this.inputs = { throttle: 0, steer: 0, handbrake: false };
    this.steerVis = 0; this.roll = 0; this.pitch = 0; this.accelVis = 0;
    this.smokeT = 0; this.flip = 0;
    this.color = color ?? pick(this.t.colors);
    const b = buildCar(type, this.t, this.color);
    this.mesh = b.root; this.body = b.body; this.wheels = b.wheels; this.tailMat = b.tailMat;
    this.bar = b.bar; this.dummy = b.dummy; this.parts = b.parts; this.beam = b.beam; this.casters = b.casters;
    this.mesh.position.set(x, 0, z);
    this.mesh.rotation.y = heading;
  }

  setDriverVisible(v) { this.dummy.visible = v; }

  damage(n, byPlayer, g) {
    if (this.dead || this.remote) return;
    this.health -= n;
    if (byPlayer && this.type === 'police' && g) g.crime('copAssault', this.x, this.z);
    if (byPlayer) this.lastByPlayer = true;
    if (this.health <= 0 && this.burnT < 0) this.burnT = 2.8 + Math.random() * 1.5;
  }

  update(dt, g) {
    const t = this.t, inp = this.inputs;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading), rx = -fz, rz = fx;
    let vF = this.vx * fx + this.vz * fz;
    let vR = this.vx * rx + this.vz * rz;
    const prevVF = vF;
    const thr = this.dead ? 0 : inp.throttle;
    const hb = this.dead || inp.handbrake;

    if (thr > 0) {
      if (vF < -0.5) vF += 24 * thr * dt;
      else vF += t.accel * thr * Math.max(0, 1 - (vF / t.top) ** 2) * dt;
    } else if (thr < 0) {
      if (vF > 0.5) vF += 24 * thr * dt;
      else vF = Math.max(-12, vF + t.accel * 0.6 * thr * dt);
    } else {
      const dec = 2.2 * dt;
      vF = Math.abs(vF) <= dec ? 0 : vF - Math.sign(vF) * dec;
    }
    if (hb) {
      const dec = 7 * dt;
      vF = Math.abs(vF) <= dec ? 0 : vF - Math.sign(vF) * dec;
    }
    const grip = hb ? 1.6 : t.grip * (this.dead ? 0.5 : 1);
    vR *= Math.exp(-grip * dt);

    this.steerVis = damp(this.steerVis, this.dead ? 0 : inp.steer, 8, dt);
    const sp = Math.abs(vF);
    let yaw = (-this.steerVis * t.steer * Math.min(1, sp / 5)) / (1 + sp * 0.022) * Math.sign(vF);
    if (hb && sp > 5) yaw *= 1.5;
    this.yawRate = yaw;

    this.vx = fx * vF + rx * vR;
    this.vz = fz * vF + rz * vR;
    this.heading += yaw * dt;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.speed = vF;
    this.slip = vR;
    this.accelVis = damp(this.accelVis, (vF - prevVF) / Math.max(dt, 1e-4), 6, dt);

    const gy = g.city.groundHeight(this.x, this.z);
    this.vy -= 25 * dt;
    this.y += this.vy * dt;
    if (this.y <= gy) { this.y = gy; this.vy = 0; }

    this.collideWorld(g);
    const L = WORLD_LIMIT - 2;
    if (Math.abs(this.x) > L) { this.x = Math.sign(this.x) * L; this.vx *= -0.3; }
    if (Math.abs(this.z) > L) { this.z = Math.sign(this.z) * L; this.vz *= -0.3; }

    if (!this.dead) {
      if (this.health < t.hp * 0.35) {
        this.smokeT -= dt;
        if (this.smokeT <= 0) {
          this.smokeT = this.health <= 0 ? 0.04 : 0.12;
          g.fx.smoke(this.x + fx * t.len * 0.35, this.y + t.h * 0.7, this.z + fz * t.len * 0.35, this.health < t.hp * 0.15);
        }
      }
      if (this.burnT >= 0) {
        this.burnT -= dt;
        g.fx.fire(this.x + fx * t.len * 0.3, this.y + t.h * 0.6, this.z + fz * t.len * 0.3);
        if (this.burnT <= 0) this.explode(g);
      }
    } else {
      this.deadT += dt;
      if (this.deadT < 12) {
        this.smokeT -= dt;
        if (this.smokeT <= 0) { this.smokeT = 0.15; g.fx.smoke(this.x, this.y + 1.2, this.z, true); }
      }
    }
    this.updateVisual(dt, g);
  }

  collideWorld(g) {
    const t = this.t, r = t.wid / 2;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const offs = [t.len / 2 - r, 0, -(t.len / 2 - r)];
    for (const o of offs) {
      const ox = this.x + fx * o, oz = this.z + fz * o;
      const p = { x: ox, z: oz };
      const hit = g.colliders.resolveCircle(p, r);
      if (!hit) continue;
      this.x += p.x - ox;
      this.z += p.z - oz;
      const vn = this.vx * hit.nx + this.vz * hit.nz;
      if (vn < 0) {
        this.vx -= 1.3 * vn * hit.nx;
        this.vz -= 1.3 * vn * hit.nz;
        this.vx *= 0.94; this.vz *= 0.94;
        const imp = -vn;
        this.heading += o * (fz * hit.nx - fx * hit.nz) * imp * 0.012;
        if (imp > 4) {
          this.damage(imp * imp * 0.9, false, g);
          g.onVehicleImpact(this, imp, p.x - hit.nx * r, p.z - hit.nz * r);
        }
      }
    }
  }

  explode(g, fromNet = false) {
    if (this.dead) return;
    if (!fromNet && this.netId && g.net) g.net.sendBoom(this);
    this.dead = true;
    this.health = 0;
    this.burnT = -1;
    for (const m of this.parts) m.material = charMat;
    for (const w of this.wheels) w.spin.visible = Math.random() < 0.5;
    this.vy = 7;
    this.flip = (Math.random() - 0.5) * 0.8;
    this.siren = false;
    this.dummy.visible = false;
    this.beam.visible = false;
    const wasAI = !!this.ai;
    this.ai = null;
    g.explode(this.x, this.y + 0.8, this.z, this, wasAI);
  }

  updateVisual(dt, g) {
    this.mesh.position.set(this.x, this.y, this.z);
    this.mesh.rotation.y = this.heading;
    if (!this.dead) {
      this.roll = damp(this.roll, clamp(this.yawRate * this.speed * 0.006, -0.1, 0.1), 8, dt);
      this.pitch = damp(this.pitch, clamp(-this.accelVis * 0.004, -0.06, 0.06), 6, dt);
    } else {
      this.roll = damp(this.roll, this.flip, 3, dt);
      this.pitch = damp(this.pitch, 0, 3, dt);
    }
    this.body.rotation.z = this.roll;
    this.body.rotation.x = this.pitch;
    const rot = (this.speed * dt) / 0.38;
    for (const w of this.wheels) {
      w.spin.rotation.x += rot;
      if (w.front) w.pivot.rotation.y = -this.steerVis * 0.45;
    }
    const braking = (this.inputs.throttle < 0 && this.speed > 0.5) || this.inputs.handbrake;
    this.tailMat.emissiveIntensity = this.dead ? 0 : braking ? 3 : 0.4 + g.sky.night * 0.8;
    if (this.bar) {
      if (this.siren && !this.dead) {
        const on = Math.sin(g.time * 14) > 0;
        this.bar[0].emissiveIntensity = on ? 4 : 0.1;
        this.bar[1].emissiveIntensity = on ? 0.1 : 4;
      } else {
        this.bar[0].emissiveIntensity = this.bar[1].emissiveIntensity = 0.15;
      }
    }
  }
}
