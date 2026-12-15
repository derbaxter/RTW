import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, damp, pick } from './util.js';
import { WORLD_LIMIT } from './city.js';
import { bodyPart, createHumanoid, poseRider } from './humanoid.js';
import { beamTexture } from './textures.js';

// cab: [cabin length fraction, cabin centre offset fraction], ws/rw: windshield / rear window run (m)
export const CAR_TYPES = {
  sedan:   { label: 'Meridian', len: 4.5, wid: 1.9, h: 1.45, accel: 12, top: 34, grip: 9, steer: 2.3, hp: 900, mass: 1.0, cab: [0.52, -0.04], ws: 0.62, rw: 0.55, belt: 0.5, colors: [0x8a1c1c, 0x1f3d6b, 0xd9d9d9, 0x2b2b2b, 0x5e6b4a, 0x9b8b6a, 0x3d6e8c, 0x6b2f5e, 0xb0b4b8] },
  sports:  { label: 'Strix GT', len: 4.4, wid: 2.0, h: 1.18, accel: 21, top: 52, grip: 10.5, steer: 2.6, hp: 750, mass: 0.9, cab: [0.48, -0.06], ws: 0.8, rw: 0.75, belt: 0.52, colors: [0xd11f2f, 0xf2c200, 0x1a1a1a, 0xf5f5f5, 0x1d6fd1, 0xff6a00], spoiler: true },
  muscle:  { label: 'Brawler', len: 4.8, wid: 2.0, h: 1.32, accel: 17, top: 46, grip: 7.5, steer: 2.3, hp: 1000, mass: 1.15, cab: [0.42, -0.1], ws: 0.55, rw: 0.45, belt: 0.55, colors: [0x0f0f0f, 0x7a1010, 0x2f5d2f, 0xc77d1a, 0x264a8a], scoop: true },
  van:     { label: 'Packhorse', len: 5.3, wid: 2.15, h: 2.3, accel: 9, top: 28, grip: 7, steer: 2.0, hp: 1400, mass: 1.7, van: true, belt: 0.32, colors: [0xe8e8e8, 0x2f4f7f, 0x7f6a4f, 0x3c3c3c] },
  taxi:    { label: 'Metro Cab', len: 4.6, wid: 1.9, h: 1.45, accel: 12, top: 34, grip: 9, steer: 2.3, hp: 950, mass: 1.0, cab: [0.52, -0.04], ws: 0.62, rw: 0.55, belt: 0.5, colors: [0xf2c200], taxi: true },
  police:  { label: 'Patrol Cruiser', len: 4.8, wid: 1.95, h: 1.45, accel: 17, top: 46, grip: 10, steer: 2.6, hp: 1300, mass: 1.25, cab: [0.5, -0.04], ws: 0.62, rw: 0.55, belt: 0.5, colors: [0x111418], police: true },
  // optional per type: base (ground clearance), wheelR, wheelZ (axle distance from the middle), enginePitch,
  // bike ('scooter' | 'moto': two wheels, a visible rider at seatY / seatZ), bed (pickup), boxTruck
  pickup:  { label: 'Ridgeback', len: 5.3, wid: 2.0, h: 1.85, accel: 12, top: 38, grip: 8.5, steer: 2.1, hp: 1500, mass: 1.5, cab: [0.36, 0.1], ws: 0.55, rw: 0.16, belt: 0.49, base: 0.42, wheelR: 0.44, bed: true, enginePitch: 0.85, colors: [0x8a1c1c, 0x2a2d31, 0xd9d9d9, 0x2f4f7f, 0x5e6b4a, 0xb08a4a] },
  truck:   { label: 'Haulmark', len: 7.2, wid: 2.4, h: 3.3, accel: 7, top: 25, grip: 7, steer: 1.6, hp: 2800, mass: 2.6, base: 0.45, wheelR: 0.48, wheelZ: 2.45, boxTruck: true, enginePitch: 0.6, colors: [0x2f4f7f, 0xb3262b, 0xe8e8e8, 0x2f6b3a, 0xd9a21b] },
  scooter: { label: 'Zipper 50', len: 1.95, wid: 0.72, h: 1.25, accel: 10, top: 19, grip: 9.5, steer: 2.9, hp: 300, mass: 0.35, bike: 'scooter', wheelR: 0.25, wheelZ: 0.66, seatY: 0.85, seatZ: -0.42, enginePitch: 2.3, colors: [0xd11f2f, 0x8fd1c8, 0xf2f2f2, 0x1a1a1a, 0xf2c200, 0x3d6e8c] },
  motorbike: { label: 'Kestrel 600', len: 2.15, wid: 0.8, h: 1.2, accel: 19, top: 50, grip: 10, steer: 2.7, hp: 450, mass: 0.45, bike: 'moto', wheelR: 0.32, wheelZ: 0.72, seatY: 0.93, seatZ: -0.3, enginePitch: 1.6, colors: [0xd11f2f, 0x1a1a1a, 0x1d6fd1, 0xf5f5f5, 0x2f6b3a, 0xff6a00] },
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

function addArches(s, wheelZ, base, ra, wy = WHEEL_R) {
  for (const wz of [-wheelZ, wheelZ]) {
    s.lineTo(wz - ra, base);
    s.lineTo(wz - ra, wy);
    s.absarc(wz, wy, ra, Math.PI, 0, true);
    s.lineTo(wz + ra, base);
  }
}

function lowerShape(L, base, yb, wheelZ, wr = WHEEL_R) {
  const h = L / 2, s = new THREE.Shape();
  s.moveTo(-h + 0.25, base);
  addArches(s, wheelZ, base, wr + 0.12, wr);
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

// Glass for a cab with a slanted windscreen from A to B (side profile points {z, y}): the windscreen plus side
// windows back to z = back, pushed past the body's bevel (which grows its outline by BEV) so they show.
function slopeGlass(A, B, back, width) {
  const dz = B.z - A.z, dy = B.y - A.y, dl = Math.hypot(dz, dy);
  const nz = dy / dl, ny = -dz / dl;
  const at = (f, o) => ({ z: A.z + dz * f + nz * o, y: A.y + dy * f + ny * o });
  const p1 = at(0.1, BEV + 0.008), p2 = at(0.9, BEV + 0.008);
  const s = new THREE.Shape();
  s.moveTo(back, p1.y); s.lineTo(p1.z, p1.y); s.lineTo(p2.z, p2.y); s.lineTo(back, p2.y); s.lineTo(back, p1.y);
  return { glass: extrude(s, width + 0.03, 0.012, 0.3), p1, p2 };
}

const typeGeo = new Map();
function geoFor(type, t) {
  let G = typeGeo.get(type);
  if (G) return G;
  const W = t.wid, L = t.len, H = t.h, base = t.base ?? 0.33, wr = t.wheelR ?? WHEEL_R;
  const yb = base + (H - base) * (t.belt ?? 0.5);
  const wheelZ = t.wheelZ ?? L / 2 - 0.88;
  G = { yb, wheelZ };
  if (t.bike || t.boxTruck) {
    typeGeo.set(type, G);
    return G;
  }
  if (t.van) {
    G.lower = extrude(vanShape(L, H, base, yb, wheelZ), W);
    const h = L / 2;
    const A = { z: h - 0.4, y: yb + 0.3 }, B = { z: h - 1.05, y: H - 0.17 };
    const back = t.armored ? h - 1.45 : h - 2.1;
    const { glass, p1, p2 } = slopeGlass(A, B, back, W);
    G.glass = glass;
    if (!t.armored) {
      const sw = new THREE.Shape();
      const y0 = p1.y + 0.05, y1 = p2.y - 0.02;
      sw.moveTo(-h + 0.5, y0); sw.lineTo(back - 0.35, y0); sw.lineTo(back - 0.35, y1); sw.lineTo(-h + 0.5, y1); sw.lineTo(-h + 0.5, y0);
      G.sideGlass = extrude(sw, W + 0.025, 0.01, 0.3);
    }
    G.headY = base + (yb - base) * 0.8;
    G.mirrorZ = A.z - 0.1; G.mirrorY = A.y + 0.05; G.mirrorX = W / 2 + 0.06;
  } else {
    G.lower = extrude(lowerShape(L, base, yb, wheelZ, wr), W);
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
    const archGap = wr + 0.12 + 0.02 + 0.06;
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

// a rod of radius r from (y0, z0) to (y1, z1), at side offset x
function rod(x, y0, z0, y1, z1, r, seg = 8) {
  const len = Math.hypot(y1 - y0, z1 - z0);
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.rotateX(Math.atan2(z1 - z0, y1 - y0));
  return g.translate(x, (y0 + y1) / 2, (z0 + z1) / 2);
}
// a mudguard: an arc of `arc` radians around a wheel at (wy, wz), starting `from` radians behind the top
function guard(wy, wz, r, from, arc, w) {
  const g = new THREE.TorusGeometry(r, 0.03, 5, 12, arc);
  g.rotateZ(Math.PI / 2 - from).rotateY(Math.PI / 2).scale(w / 0.06, 1, 1);
  return g.translate(0, wy, wz);
}
const side = (pts, width, bevel = 0.04) => {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    if (p.length === 4) s.quadraticCurveTo(p[0], p[1], p[2], p[3]); else s.lineTo(p[0], p[1]);
  }
  return extrude(s, width, bevel, Math.PI / 3);
};

// Two-wheelers: everything is merged into the usual per-material layers; the wheels come from WheelPool.
function bikeParts(t, L2) {
  const DARK = 0x1a1a1a, GREY = 0x8c9096, BLACK = 0x101010;
  const wr = t.wheelR, wz = t.wheelZ;
  if (t.bike === 'scooter') {
    // floorboard, the body over the rear wheel and engine, the leg shield and the headset
    L2.paint.push(prep(rb(0.34, 0.07, 0.66, 0.025), 0, 0.31, 0.02));
    L2.trim.push(prep(rb(0.3, 0.012, 0.52, 0.004), 0, 0.352, 0.03, DARK));
    L2.paint.push(prep(side([[-0.14, 0.3], [-0.36, 0.3], [-0.42, 0.58, -0.66, 0.6], [-0.9, 0.6, -1.0, 0.54], [-1.04, 0.68, -0.9, 0.76],
      [-0.22, 0.74], [-0.12, 0.72, -0.14, 0.6], [-0.14, 0.3]], 0.36), 0, 0, 0));
    L2.paint.push(prep(side([[0.26, 0.3], [0.34, 0.3], [0.4, 0.36, 0.4, 0.52], [0.47, 0.8, 0.42, 1.0], [0.3, 1.0], [0.28, 0.6, 0.26, 0.3]], 0.42), 0, 0, 0));
    L2.paint.push(prep(rb(0.22, 0.13, 0.2, 0.05), 0, 1.03, 0.4));
    L2.head.push(prep(rb(0.15, 0.08, 0.05, 0.02), 0, 1.0, 0.5));
    L2.trim.push(prep(rb(0.66, 0.035, 0.04, 0.015), 0, 1.07, 0.35, DARK));
    L2.trim.push(prep(rb(0.3, 0.09, 0.64, 0.04), 0, 0.8, -0.5, DARK));                     // seat
    for (const sx of [-1, 1]) L2.trim.push(prep(rod(sx * 0.07, wr, wz, 0.9, wz - 0.2, 0.022), 0, 0, 0, GREY));   // fork
    L2.paint.push(prep(guard(wr, wz, wr + 0.05, -0.15, 1.5, 0.12), 0, 0, 0));
    L2.trim.push(prep(rb(0.1, 0.14, 0.48, 0.03), 0.12, 0.26, -0.55, 0x2a2a2a));             // engine + swingarm
    L2.trim.push(prep(rod(-0.15, 0.24, -0.4, 0.27, -0.86, 0.04), 0, 0, 0, GREY));           // exhaust
    L2.tail.push(prep(rb(0.16, 0.06, 0.05, 0.02), 0, 0.68, -1.04));
    L2.trim.push(prep(rb(0.18, 0.11, 0.02, 0.005), 0, 0.5, -1.02, 0xe8e4d0));
  } else {
    // tank, seat and tail, engine, frame, forks, swingarm, exhaust, round headlight
    L2.paint.push(prep(new THREE.SphereGeometry(1, 16, 10).scale(0.19, 0.14, 0.33).rotateX(-0.12), 0, 0.98, 0.14));
    L2.trim.push(prep(rb(0.26, 0.08, 0.6, 0.035), 0, 0.89, -0.32, DARK));
    L2.paint.push(prep(rb(0.22, 0.12, 0.44, 0.05).rotateX(-0.22), 0, 0.97, -0.76));
    L2.trim.push(prep(rb(0.3, 0.32, 0.44, 0.06), 0, 0.52, 0.06, 0x3a3c40));
    L2.trim.push(prep(rb(0.26, 0.1, 0.3, 0.03), 0, 0.34, 0.12, 0x2a2a2a));
    for (const sx of [-1, 1]) {
      L2.trim.push(prep(rod(sx * 0.08, 0.98, 0.5, 0.5, -0.22, 0.028), 0, 0, 0, BLACK));     // frame rails
      L2.trim.push(prep(rod(sx * 0.09, wr, wz, 1.02, wz - 0.22, 0.026), 0, 0, 0, GREY));    // forks
      L2.trim.push(prep(rod(sx * 0.12, 0.44, -0.2, wr, -wz, 0.028), 0, 0, 0, BLACK));      // swingarm
    }
    L2.trim.push(prep(rod(0.17, 0.32, 0.18, 0.42, -0.4, 0.04), 0, 0, 0, GREY));
    L2.trim.push(prep(rod(0.17, 0.43, -0.4, 0.5, -0.86, 0.06, 10), 0, 0, 0, GREY));       // muffler
    L2.paint.push(prep(guard(wr, wz, wr + 0.05, -0.1, 1.3, 0.13), 0, 0, 0));
    L2.trim.push(prep(guard(wr, -wz, wr + 0.05, -0.9, 1.2, 0.13), 0, 0, 0, BLACK));
    L2.paint.push(prep(new THREE.CylinderGeometry(0.1, 0.11, 0.09, 14).rotateX(Math.PI / 2), 0, 1.0, wz - 0.12));
    L2.head.push(prep(new THREE.CylinderGeometry(0.085, 0.085, 0.02, 14).rotateX(Math.PI / 2), 0, 1.0, wz - 0.07));
    L2.trim.push(prep(rb(0.74, 0.03, 0.035, 0.012), 0, 1.11, 0.44, DARK));
    L2.tail.push(prep(rb(0.12, 0.05, 0.04, 0.015), 0, 0.96, -0.98));
    L2.trim.push(prep(rb(0.16, 0.1, 0.02, 0.005).rotateX(0.3), 0, 0.72, -0.96, 0xe8e4d0));
  }
  // mirrors on stalks
  for (const sx of [-1, 1]) {
    L2.trim.push(prep(rod(sx * 0.27, 1.08, 0.36, 1.24, 0.32, 0.012), 0, 0, 0, BLACK));
    L2.paint.push(prep(rb(0.09, 0.06, 0.03, 0.012), sx * 0.29, 1.26, 0.32));
  }
}

// Box truck: a cab-over cab with a slanted windscreen, a ladder chassis and a white cargo box.
function truckParts(t, L2, G) {
  const W = t.wid, H = t.h, h = t.len / 2, wr = t.wheelR, wz = t.wheelZ, ra = wr + 0.12, cw = W - 0.1;
  const TRIM = 0x161616, cb = 1.5;   // the cab runs from z = cb to the front
  const cab = new THREE.Shape();
  cab.moveTo(cb, 0.62); cab.lineTo(wz - ra, 0.62); cab.lineTo(wz - ra, wr);
  cab.absarc(wz, wr, ra, Math.PI, 0, true);
  cab.lineTo(wz + ra, 0.62); cab.lineTo(h - 0.15, 0.62); cab.quadraticCurveTo(h, 0.62, h, 0.8);
  cab.lineTo(h, 1.6); cab.quadraticCurveTo(h, 1.72, h - 0.03, 1.78);
  cab.lineTo(h - 0.18, 2.72); cab.quadraticCurveTo(h - 0.22, 2.9, h - 0.42, 2.9);
  cab.lineTo(cb + 0.15, 2.9); cab.quadraticCurveTo(cb, 2.9, cb, 2.75); cab.lineTo(cb, 0.62);
  L2.paint.push(prep(extrude(cab, cw), 0, 0, 0));
  L2.glass.push(prep(slopeGlass({ z: h - 0.03, y: 1.78 }, { z: h - 0.18, y: 2.72 }, wz - 0.25, cw).glass, 0, 0, 0));
  // chassis, cargo box with a base rail and rear door seams, rear bumper
  L2.trim.push(prep(rb(1.1, 0.26, 6.9, 0.04), 0, 0.72, -0.1, TRIM));
  L2.white.push(prep(rb(W, 2.3, 5.0, 0.06), 0, 2.15, -h + 2.5));
  L2.trim.push(prep(rb(W + 0.02, 0.1, 5.02, 0.02), 0, 1.04, -h + 2.5, 0x55585c));
  L2.trim.push(prep(rb(0.03, 2.1, 0.02, 0.005), 0, 2.15, -h - 0.01, 0x55585c));
  for (const y of [1.45, 2.85]) L2.trim.push(prep(rb(W - 0.3, 0.04, 0.02, 0.005), 0, y, -h - 0.01, 0x55585c));
  L2.trim.push(prep(rb(W - 0.1, 0.18, 0.16, 0.04), 0, 0.72, -h + 0.05, TRIM));
  L2.trim.push(prep(PLATE, 0, 0.86, -h - 0.04, 0xe8e4d0));
  // front: bumper, grille, lamps; fuel tank, battery box and cab steps along the chassis
  L2.trim.push(prep(rb(W - 0.06, 0.28, 0.22, 0.06), 0, 0.62, h + BEV - 0.05, TRIM));
  L2.trim.push(prep(rb(1.3, 0.48, 0.06, 0.03), 0, 1.18, h + BEV - 0.01, TRIM));
  L2.trim.push(prep(new THREE.CylinderGeometry(0.26, 0.26, 0.9, 14).rotateX(Math.PI / 2), 0.78, 0.66, 0.3, 0x9a9da2));
  L2.trim.push(prep(rb(0.4, 0.4, 0.6, 0.04), -0.8, 0.66, 0.3, 0x2a2a2a));
  for (const sx of [-1, 1]) {
    L2.head.push(prep(HEAD, sx * (cw / 2 - 0.32), 0.98, h + BEV - 0.03));
    L2.tail.push(prep(TAIL, sx * (W / 2 - 0.3), 0.86, -h - 0.02));
    L2.trim.push(prep(rb(0.36, 0.05, 0.5, 0.02), sx * (cw / 2 - 0.05), 0.5, wz - ra - 0.3, TRIM));
    // big mirrors on arms
    L2.trim.push(prep(rb(0.26, 0.04, 0.04, 0.015), sx * (cw / 2 + 0.13), 2.25, h - 0.35, TRIM));
    L2.trim.push(prep(rb(0.07, 0.34, 0.14, 0.03), sx * (cw / 2 + 0.27), 2.12, h - 0.35, TRIM));
  }
  G.headY = 0.98;
  G.dummy = [cw * 0.22, 1.45, h - 0.85];
}

const mergedCache = new Map();
function mergedFor(type, t) {
  let M = mergedCache.get(type);
  if (M) return M;
  const G = geoFor(type, t);
  const W = t.wid, L = t.len, H = t.h, h = L / 2;
  const L2 = { paint: [], glass: [], trim: [], white: [], head: [], tail: [], red: [], blue: [], taxi: [] };
  const TRIM = 0x161616;
  if (t.bike || t.boxTruck) {
    if (t.bike) bikeParts(t, L2); else truckParts(t, L2, G);
    M = {};
    for (const k in L2) if (L2[k].length) M[k] = mergeGeometries(L2[k]);
    mergedCache.set(type, M);
    return M;
  }
  L2.paint.push(prep(G.lower, 0, 0, 0));
  L2.glass.push(prep(G.glass, 0, 0, 0));
  if (G.sideGlass) L2.glass.push(prep(G.sideGlass, 0, 0, 0));
  if (G.cabin) L2.paint.push(prep(G.cabin, 0, 0, 0));
  for (const p of G.pillars ?? []) L2.paint.push(prep(p, 0, 0, 0));
  if (G.doors) L2.white.push(prep(G.doors, 0, 0, 0));
  const base = t.base ?? 0.33;
  L2.trim.push(prep(G.bumper, 0, base + 0.03, h + BEV - 0.05, TRIM));
  L2.trim.push(prep(G.bumper, 0, base + 0.03, -h - BEV + 0.05, TRIM));
  L2.trim.push(prep(G.grille, 0, G.headY - 0.02, h + BEV - 0.01, TRIM));
  L2.trim.push(prep(PLATE, 0, base + 0.17, -h - BEV - 0.01, 0xe8e4d0));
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
  if (t.bed) {
    // open load bed behind the cab: side walls, a front wall, a tailgate and a dark liner on the floor
    const z0 = -h + 0.04, z1 = G.cab.zr - 0.1, bl = z1 - z0, wy = G.yb + 0.07 + 0.15;
    for (const sx of [-1, 1]) L2.paint.push(prep(rb(0.08, 0.3, bl, 0.03), sx * (W / 2 - 0.04), wy, (z0 + z1) / 2));
    L2.paint.push(prep(rb(W, 0.3, 0.08, 0.03), 0, wy, z1));
    L2.paint.push(prep(rb(W, 0.3, 0.08, 0.03), 0, wy, z0));
    L2.trim.push(prep(rb(W - 0.16, 0.02, bl - 0.08, 0.008), 0, G.yb + 0.08, (z0 + z1) / 2, 0x26282b));
  }
  M = {};
  for (const k in L2) if (L2[k].length) M[k] = mergeGeometries(L2[k]);
  mergedCache.set(type, M);
  return M;
}

const pickc = (a) => a[Math.floor(Math.random() * a.length)];
function riderLook() {
  return {
    skin: pickc([0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0x5c3a21, 0xf6d5c3]),
    shirt: pickc([0x1c1c1c, 0x3a4a6b, 0x6b2f2f, 0x2f4a3a, 0x8a8a8a, 0x4a3a2a]),
    pants: pickc([0x1c2a44, 0x2a2a2a, 0x3b3b3b, 0x4a3a2a]),
    helmet: pickc([0x111111, 0xf2f2f2, 0xd11f2f, 0x1d6fd1, 0xf2c200]),
    female: Math.random() < 0.35,
  };
}
// put a person on a bike's seat (hips on the seat, feet on the floorboard or pegs, hands on the bars)
function seat(model, t) {
  model.position.set(0, t.seatY - 0.8 * model.scale.y, t.seatZ);
  model.rotation.set(0, 0, 0);
  poseRider(model, t.bike === 'moto');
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
  // (the tyre and rim are modelled at WHEEL_R; a spin group's scale sizes them per type)
  const wheels = [];
  const wr = t.wheelR ?? WHEEL_R, ws = wr / WHEEL_R;
  const wx = t.bike ? 0 : W / 2 - (t.boxTruck ? 0.24 : 0.16);
  const layout = t.bike ? [[0, 1], [0, -1]] : [[-1, 1], [1, 1], [-1, -1], [1, -1]];
  for (const [sx, sz] of layout) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * wx, wr, sz * G.wheelZ);
    body.add(pivot);
    const spin = new THREE.Group();
    // bikes run narrow tyres; the box truck's rear wheels are twinned
    spin.scale.set(t.bike === 'scooter' ? 0.6 : t.bike ? 0.62 : t.boxTruck && sz < 0 ? 1.55 : 1, ws, ws);
    pivot.add(spin);
    wheels.push({ pivot, spin, front: sz > 0 });
  }
  // driver: on a bike a whole person in a helmet, riding; in a car a merged dummy in the left seat
  let dummy;
  if (t.bike) {
    dummy = createHumanoid(riderLook());
    seat(dummy, t);
    dummy.traverse((m) => { if (m.isMesh && m.userData.caster) casters.push(m); });
  } else {
    dummy = bodyPart('car-driver', [[DUMMY_TORSO, 0x3d4450], [DUMMY_HEAD, 0xc68642]]);
    if (G.dummy) dummy.position.set(...G.dummy);
    else dummy.position.set(W * 0.22, H - 1.02, (G.cab ? G.cab.cabZ + 0.15 : h - 1.7));
  }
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

  setDriverVisible(v) { this.dummy.visible = v && !this.mounted; }

  // Bikes carry their rider in plain sight: the player's (or a remote player's) own model is seated on the
  // bike instead of being hidden, and put back in the scene when they get off.
  mount(model) {
    this.mounted = model;
    this.dummy.visible = false;
    this.body.add(model);
    seat(model, this.t);
    model.visible = true;
    model.userData.gun.visible = false;
  }
  dismount(scene) {
    const m = this.mounted;
    if (!m) return;
    this.mounted = null;
    scene.add(m);
    m.rotation.set(0, 0, 0);
  }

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
      g.city.props.collide(this, ox, oz, r, g); // knock over street furniture hit hard enough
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
    if (!this.dead && this.t.bike) {
      // lean into turns (more with speed); a riderless bike at rest leans over on its stand
      const sp = Math.abs(this.speed);
      const ridden = this.mounted || this.dummy.visible;
      const lean = !ridden && sp < 0.3 ? -0.14 : clamp(this.steerVis * Math.min(1, sp / 5) * (0.25 + Math.min(1, sp / 18) * 0.4), -0.6, 0.6);
      this.roll = damp(this.roll, lean, 6, dt);
      this.pitch = damp(this.pitch, clamp(-this.accelVis * 0.003, -0.05, 0.05), 6, dt);
    } else if (!this.dead) {
      this.roll = damp(this.roll, clamp(this.yawRate * this.speed * 0.006, -0.1, 0.1), 8, dt);
      this.pitch = damp(this.pitch, clamp(-this.accelVis * 0.004, -0.06, 0.06), 6, dt);
    } else {
      this.roll = damp(this.roll, this.flip, 3, dt);
      this.pitch = damp(this.pitch, 0, 3, dt);
    }
    this.body.rotation.z = this.roll;
    this.body.rotation.x = this.pitch;
    const rot = (this.speed * dt) / (this.t.wheelR ?? WHEEL_R);
    for (const w of this.wheels) {
      w.spin.rotation.x += rot;
      if (w.front) w.pivot.rotation.y = -this.steerVis * (this.t.bike ? 0.3 : 0.45);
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
