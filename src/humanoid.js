import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from './util.js';

// People are sculpted from lofted cross-sections (torso, limbs, skull) that overlap at the joints, so bending
// never opens a gap. Each joint's pieces are merged into one vertex-coloured mesh and cached by look; all of
// them share one material, so a person still costs one draw call per joint.

// ---- per-part surface: an 8x1 lookup texture holds roughness (G) and metalness (B); each piece points its UVs
// at one cell. Eyes are wet and glossy, skin a little shiny, cloth matte.
const CELL = { skin: 0, cloth: 1, leather: 2, hair: 3, eye: 4, metal: 5, lips: 6, rubber: 7 };
const SURF = [[0.55, 0], [0.92, 0], [0.42, 0], [0.5, 0], [0.05, 0], [0.32, 1], [0.38, 0], [0.85, 0]];
const ATLAS = (() => {
  const d = new Uint8Array(8 * 4);
  SURF.forEach(([r, m], i) => { d[i * 4] = 255; d[i * 4 + 1] = r * 255; d[i * 4 + 2] = m * 255; d[i * 4 + 3] = 255; });
  const t = new THREE.DataTexture(d, 8, 1);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
})();
const BODY_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, roughnessMap: ATLAS, metalnessMap: ATLAS });

// ---- geometry helpers
// rings: [y, rx, rz, cz = 0, cx = 0], any order; closed with caps at both ends
function loft(rings, segs = 16, wrinkle = 0, seed = 1) {
  rings = [...rings].sort((a, b) => a[0] - b[0]);
  const rng = mulberry32(seed);
  const pos = [], idx = [];
  for (const [y, rx, rz, cz = 0, cx = 0] of rings) {
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const k = wrinkle ? 1 + (rng() - 0.5) * wrinkle : 1;
      pos.push(cx + Math.sin(a) * rx * k, y, cz + Math.cos(a) * rz * k);
    }
  }
  const n = rings.length;
  for (let r = 0; r < n - 1; r++) for (let s = 0; s < segs; s++) {
    const a = r * segs + s, b = r * segs + ((s + 1) % segs), c = (r + 1) * segs + s, d = (r + 1) * segs + ((s + 1) % segs);
    idx.push(a, b, d, a, d, c);
  }
  const [y0, , , cz0 = 0, cx0 = 0] = rings[0], [y1, rx1, , cz1 = 0, cx1 = 0] = rings[n - 1];
  const bot = pos.length / 3; pos.push(cx0, y0 - Math.min(0.01, rings[0][1] * 0.3), cz0);
  const top = bot + 1; pos.push(cx1, y1 + Math.min(0.01, rx1 * 0.3), cz1);
  for (let s = 0; s < segs; s++) {
    idx.push(bot, (s + 1) % segs, s);
    idx.push(top, (n - 1) * segs + s, (n - 1) * segs + ((s + 1) % segs));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const ball = (rx, ry, rz, x, y, z, w = 12, h = 8) => new THREE.SphereGeometry(1, w, h).scale(rx, ry, rz).translate(x, y, z);
const rbox = (w, h, d, r, x, y, z) => new RoundedBoxGeometry(w, h, d, 2, r).translate(x, y, z);

const _c2 = new THREE.Color(), _c3 = new THREE.Color();
const lum = (hex) => { _c2.setHex(hex); return _c2.r * 0.2126 + _c2.g * 0.7152 + _c2.b * 0.0722; };
const shade = (hex, k) => _c2.setHex(hex).multiplyScalar(k).getHex();
const mix = (a, b, t) => _c2.setHex(a).lerp(_c3.setHex(b), t).getHex();
const hash = (s) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };

// A part is built in two steps, so a new look never re-sculpts anything:
//  - its shape (geometry + which colour slot each piece uses) depends only on a few flags and is built once;
//  - its colours come from the person's palette: a new combination only fills a colour buffer and shares the
//    shape's position/normal/uv buffers.
// A piece's colour is a palette slot name or a literal hex. A palette slot is a hex, or a patterned colour
// { key, cols: [hex...], pick(x, y, z) -> index into cols, mul(x, y, z) -> brightness } for faces and hair.
const shapeCache = new Map();
const partCache = new Map();
function shapeOf(key, build) {
  let s = shapeCache.get(key);
  if (!s) {
    const geos = [], ranges = [];
    let start = 0;
    for (const [geo, color, cell = CELL.cloth, sx = 1] of build()) {
      const g = geo.index ? geo.toNonIndexed() : geo.clone();
      if (sx !== 1) g.scale(sx, 1, 1); // applyMatrix4 keeps the normals correct
      const uv = g.attributes.uv, u = (cell + 0.5) / 8, n = g.attributes.position.count;
      for (let i = 0; i < n; i++) uv.setXY(i, u, 0.5); // points at the piece's roughness/metalness cell
      geos.push(g);
      ranges.push([start, n, color]);
      start += n;
    }
    const geo = mergeGeometries(geos);
    geo.computeBoundingSphere();
    // soft baked occlusion: undersides darker
    const nrm = geo.attributes.normal, ao = new Float32Array(start);
    for (let i = 0; i < start; i++) ao[i] = 0.8 + 0.2 * (nrm.getY(i) * 0.5 + 0.5);
    s = { geo, ranges, ao, slots: [...new Set(ranges.map((r) => r[2]).filter((c) => typeof c === 'string'))] };
    shapeCache.set(key, s);
  }
  return s;
}
function part(shapeKey, build, pal = {}) {
  const s = shapeOf(shapeKey, build);
  const key = shapeKey + '|' + s.slots.map((k) => (typeof pal[k] === 'object' ? pal[k].key : pal[k])).join(',');
  let g = partCache.get(key);
  if (!g) {
    g = new THREE.BufferGeometry();
    for (const a of ['position', 'normal', 'uv']) g.setAttribute(a, s.geo.attributes[a]);
    g.boundingSphere = s.geo.boundingSphere;
    const pos = s.geo.attributes.position.array, ao = s.ao, col = new Float32Array(pos.length);
    for (const [start, n, c] of s.ranges) {
      const v = typeof c === 'string' ? pal[c] : c;
      const pat = typeof v === 'object' ? v : { cols: [v ?? 0xff00ff] };
      const lin = pat.cols.map((h) => new THREE.Color(h)); // sRGB hex -> linear, once per colour
      for (let i = start; i < start + n; i++) {
        const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
        const c0 = lin[pat.pick ? pat.pick(x, y, z) : 0];
        const a = ao[i] * (pat.mul ? pat.mul(x, y, z) : 1);
        col[i * 3] = c0.r * a; col[i * 3 + 1] = c0.g * a; col[i * 3 + 2] = c0.b * a;
      }
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    partCache.set(key, g);
  }
  return g;
}
// one merged, vertex-coloured mesh from [geometry, colour] pieces (the in-car driver dummy)
export function bodyPart(key, pieces) { return new THREE.Mesh(part(key, () => pieces.map(([g, c]) => [g, c, CELL.cloth])), BODY_MAT); }

const EYES = [0x3b2414, 0x4a2e1a, 0x2a1a10, 0x3d5a78, 0x4d6b3c, 0x5a4a30];
function palette(o) {
  const skin = o.skin, hair = o.hair ?? 0x1a1a1a, shirt = o.shirt, sleeve = o.sleeves ?? shirt;
  const shoes = o.shoes ?? 0x1c1c1c;
  const blush = mix(skin, 0xb04a40, 0.12), stubble = mix(skin, hair, 0.35), beard = !!o.beard;
  // rosy cheeks, darker jaw where there's stubble
  const face = {
    key: `${skin}/${beard ? hair : ''}`, cols: [skin, blush, stubble],
    pick: (x, y, z) => (z > 0.04 && y > 0.09 && y < 0.14 && Math.abs(x) > 0.03 ? 1 : beard && y < 0.105 && z > -0.01 ? 2 : 0),
  };
  // strands catch the light differently: streaky colour variation
  const hairFx = { key: '' + hair, cols: [hair], mul: (x, y, z) => 0.8 + 0.4 * (0.5 + 0.5 * Math.sin(x * 900 + z * 300)) * (0.6 + 0.4 * Math.sin(y * 500)) };
  return {
    skin, hair, shirt, sleeve, shoes, face, hairFx,
    pants: o.pants, belt: o.belt ?? 0x2a1f16,
    sole: o.sole ?? (lum(shoes) > 0.5 || shoes === 0x2a3550 ? 0xe9e5dd : 0x1a1714),
    collar: o.collar ?? shade(shirt, 0.82), hood: shade(shirt, 0.9),
    cuff: shade(sleeve, 0.85), fore: o.shortSleeves ? skin : sleeve,
    cap: o.cap, brim: o.cap ? shade(o.cap, 0.85) : 0,
    brow: shade(hair, 1.05), lip: _c2.setHex(mix(skin, 0x9a3c3c, 0.35)).multiplyScalar(0.85).getHex(),
    iris: o.eyes ?? EYES[Math.abs(hash(skin + '' + hair)) % EYES.length],
  };
}

// ---- body parts. Joint frames: hips at body (±0.092, 0.9), knees 0.44 below, torso at body 0.88,
// head 0.66 above the torso, shoulders at torso (±(0.188 * build + 0.01), 0.5), elbows 0.3 below.
function thigh() {
  return [[loft([[-0.47, 0.052, 0.056], [-0.44, 0.058, 0.062], [-0.36, 0.064, 0.068], [-0.22, 0.075, 0.08],
    [-0.08, 0.085, 0.09, 0.004], [0.0, 0.088, 0.094], [0.06, 0.08, 0.086], [0.09, 0.045, 0.05]], 16, 0.05, 11), 'pants']];
}

function shin() {
  const upper = new RoundedBoxGeometry(0.09, 0.075, 0.24, 3, 0.03);
  const p = upper.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i), y = p.getY(i);
    if (z > 0.03 && y > -0.01) p.setY(i, y - (z - 0.03) * 0.33);   // toe box slopes down
    if (z < -0.08) p.setX(i, p.getX(i) * 0.9);                       // narrower heel
  }
  upper.computeVertexNormals();
  upper.translate(0, -0.402, 0.036);
  const tongue = rbox(0.06, 0.05, 0.08, 0.015, 0, -0.37, -0.005);
  return [
    [loft([[-0.415, 0.052, 0.057, 0.006], [-0.37, 0.051, 0.055, 0.004], [-0.2, 0.054, 0.059], [-0.08, 0.058, 0.063],
      [0.0, 0.059, 0.064], [0.04, 0.05, 0.056]], 16, 0.06, 12), 'pants'],
    [rbox(0.096, 0.026, 0.265, 0.01, 0, -0.447, 0.04), 'sole', CELL.rubber],
    [upper, 'shoes', CELL.leather],
    [tongue, 'shoes', CELL.leather],
  ];
}

function pelvis(female) {
  const w = female ? 1.07 : 1;
  return [
    [loft([[0.76, 0.09 * w, 0.075], [0.8, 0.15 * w, 0.1], [0.88, 0.17 * w, 0.108, -0.006], [0.95, 0.163 * w, 0.104],
      [0.99, 0.155, 0.1]], 18, 0.03, 5), 'pants'],
    [loft([[0.955, 0.168, 0.108], [0.995, 0.161, 0.104]], 18), 'belt', CELL.leather],
    [rbox(0.04, 0.03, 0.012, 0.004, 0, 0.975, 0.106), 0xb8a77a, CELL.metal],   // buckle
  ];
}

function torso(build, f, hood, badge) {
  const sw = f ? 0.88 : 1, ww = f ? 0.86 : 1;
  const rings = [
    [0.08, 0.148 * ww, 0.1], [0.18, 0.142 * ww, 0.097], [0.3, 0.15 * sw, 0.106, 0.008],
    [0.4, 0.16 * sw, f ? 0.125 : 0.116, f ? 0.02 : 0.012], [0.48, 0.166 * sw, 0.108], [0.535, 0.16 * sw, 0.096, -0.008],
    [0.565, 0.14 * sw, 0.084, -0.01], [0.595, 0.1 * sw, 0.07, -0.01], [0.62, 0.066, 0.06, -0.008],
  ];
  const pieces = [
    [loft(rings, 20, 0.035, hash('to' + build)), 'shirt', CELL.cloth, build],
    [loft([[0.58, 0.064, 0.062, -0.006], [0.64, 0.058, 0.059, 0.0], [0.69, 0.056, 0.056, 0.004]], 14), 'skin', CELL.skin],
    [loft([[0.6, 0.082, 0.074, -0.008], [0.638, 0.072, 0.068, -0.006]], 16), 'collar', CELL.cloth],
  ];
  if (hood) pieces.push([ball(0.12, 0.06, 0.06, 0, 0.6, -0.085), 'hood', CELL.cloth]);
  if (badge) pieces.push([rbox(0.035, 0.04, 0.01, 0.004, 0.08, 0.44, 0.12), 0xd6b44a, CELL.metal]);
  return pieces;
}

function upperArm() {
  return [[loft([[-0.31, 0.036, 0.038], [-0.27, 0.039, 0.042], [-0.18, 0.043, 0.046], [-0.08, 0.048, 0.05],
    [0.0, 0.052, 0.054], [0.035, 0.05, 0.052], [0.06, 0.042, 0.045], [0.078, 0.024, 0.028]], 16, 0.05, 13), 'sleeve']];
}

function hand() {
  const fingers = rbox(0.026, 0.075, 0.07, 0.011, 0, -0.035, 0);
  fingers.rotateX(-0.25).translate(0, -0.358, 0.006);
  const thumb = new THREE.CapsuleGeometry(0.011, 0.035, 3, 6);
  thumb.rotateX(0.5).translate(0, -0.31, 0.042);
  return [
    [rbox(0.032, 0.085, 0.076, 0.013, 0, -0.318, 0), 'skin', CELL.skin],
    [fingers, 'skin', CELL.skin],
    [thumb, 'skin', CELL.skin],
  ];
}

function foreArm(longSleeve) {
  const pieces = [[loft([[-0.27, 0.026, 0.022], [-0.24, 0.03, 0.026], [-0.16, 0.037, 0.036], [-0.07, 0.044, 0.045],
    [0.0, 0.042, 0.044], [0.035, 0.034, 0.036]], 12, longSleeve ? 0.06 : 0, 14), 'fore', longSleeve ? CELL.cloth : CELL.skin]];
  if (longSleeve) {
    pieces.push([loft([[-0.25, 0.034, 0.031], [-0.215, 0.036, 0.033]], 12), 'cuff', CELL.cloth]);
    pieces.push([loft([[-0.29, 0.024, 0.021], [-0.24, 0.027, 0.023]], 10), 'skin', CELL.skin]);
  }
  return [...pieces, ...hand()];
}

// h: { cap, bald, long, badge, tuft (0-2: which clump pattern the hair has) }
function head(h) {
  const pieces = [
    [loft([[0.035, 0.03, 0.022, 0.06], [0.05, 0.05, 0.045, 0.045], [0.075, 0.063, 0.072, 0.028], [0.105, 0.069, 0.088, 0.012],
      [0.14, 0.072, 0.098, 0.0], [0.175, 0.077, 0.102, -0.008], [0.21, 0.076, 0.1, -0.014], [0.24, 0.064, 0.085, -0.018],
      [0.262, 0.04, 0.055, -0.02], [0.274, 0.012, 0.016, -0.02]], 22), 'face', CELL.skin],
    // nose: bridge + tip
    [new THREE.ConeGeometry(0.0145, 0.04, 8).translate(0, -0.02, 0).rotateX(-0.52).translate(0, 0.152, 0.088), 'skin', CELL.skin],
    [ball(0.012, 0.01, 0.011, 0, 0.118, 0.104), 'skin', CELL.skin],
    // lips
    [ball(0.02, 0.0055, 0.009, 0, 0.088, 0.092), 'lip', CELL.lips],
    [ball(0.018, 0.0065, 0.009, 0, 0.079, 0.09), 'lip', CELL.lips],
  ];
  for (const s of [-1, 1]) {
    pieces.push(
      [ball(0.0115, 0.0115, 0.0115, s * 0.03, 0.153, 0.078, 10, 8), 0xe8e2d8, CELL.eye],
      [ball(0.006, 0.006, 0.0035, s * 0.03, 0.153, 0.0885, 10, 6), 'iris', CELL.eye],
      [ball(0.0026, 0.0026, 0.0015, s * 0.03, 0.153, 0.0915, 6, 4), 0x080808, CELL.eye],
      // upper eyelid
      [new THREE.SphereGeometry(0.0124, 10, 5, 0, Math.PI * 2, 0, Math.PI * 0.36).rotateX(0.12).translate(s * 0.03, 0.153, 0.078), 'skin', CELL.skin],
      // brow, lying on the brow ridge
      [rbox(0.024, 0.0045, 0.006, 0.002, 0, 0, 0).rotateZ(-s * 0.1).translate(s * 0.031, 0.17, 0.087), 'brow', CELL.hair],
      // ear
      [ball(0.01, 0.028, 0.019, s * 0.075, 0.143, -0.01), 'skin', CELL.skin],
    );
  }
  if (h.cap) {
    pieces.push(
      [new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(0.086, 0.075, 0.11).translate(0, 0.205, -0.012), 'cap', CELL.cloth],
      [rbox(0.15, 0.012, 0.085, 0.005, 0, 0.212, 0.115).rotateX(-0.12), 'brim', CELL.cloth],
    );
    if (h.badge) pieces.push([rbox(0.025, 0.028, 0.008, 0.003, 0, 0.24, 0.1), 0xd6b44a, CELL.metal]);
  } else if (!h.bald) {
    // hair: a shell around the skull, tucked inside the head below a hairline that is high at the front,
    // above the ears at the sides and low at the nape
    const cap = new THREE.SphereGeometry(1, 36, 22);
    const cp = cap.attributes.position;
    const hr = mulberry32(hash('hair' + h.tuft));
    const tufts = Array.from({ length: 9 }, () => new THREE.Vector3(hr() - 0.5, hr() * 0.8 + 0.2, hr() - 0.5).normalize());
    for (let i = 0; i < cp.count; i++) {
      const x = cp.getX(i), y = cp.getY(i), z = cp.getZ(i);
      const line = -0.62 + (z * 0.5 + 0.5) * 1.05 + Math.abs(x) * 0.05;   // hairline height on the unit sphere
      const k = THREE.MathUtils.smoothstep(y, line - 0.06, line + 0.06);
      // clumps of hair: a few soft bumps plus fine strand ridges running front to back
      let bump = 0;
      for (const t of tufts) bump += Math.max(0, x * t.x + y * t.y + z * t.z - 0.82) * 0.35;
      bump += Math.sin(Math.atan2(x, y) * 40) * 0.006;
      const sc = (0.82 + 0.18 * k) * (1 + bump * k);
      cp.setXYZ(i, x * sc, y * sc, z * sc);
    }
    cap.computeVertexNormals();
    cap.scale(0.087, 0.116, 0.111).translate(0, 0.17, -0.014);
    pieces.push([cap, 'hairFx', CELL.hair]);
    if (h.long) {
      const back = new THREE.CapsuleGeometry(0.075, 0.16, 4, 12);
      back.scale(1.05, 1, 0.5).translate(0, 0.1, -0.075);
      pieces.push([back, 'hair', CELL.hair]);
    }
  }
  for (const p of pieces) p[0].translate(0, -0.015, 0);
  return pieces;
}

function gun() {
  const grip = rbox(0.026, 0.046, 0.085, 0.008, 0, 0, 0).rotateX(0.2).translate(0, -0.34, -0.03);
  return [
    [rbox(0.03, 0.17, 0.046, 0.007, 0, -0.41, 0.012), 0x1b1c1e, CELL.metal],
    [grip, 0x121212, CELL.rubber],
  ];
}

// Sculpt every body shape a person can have (called behind the loading screen), so a pedestrian with an
// unseen build or haircut never stalls a frame. A new colour combination after that costs well under a millisecond.
export function prebuildShapes() {
  for (let b = 17; b <= 24; b++) {
    const build = b / 20;
    for (const f of [0, 1]) for (const hood of [0, 1]) shapeOf(`to${build}|${f}|${hood}|0`, () => torso(build, f, hood, 0));
  }
  shapeOf('to1|0|0|1', () => torso(1, 0, 0, 1));
  for (const f of [0, 1]) shapeOf('pv' + f, () => pelvis(f));
  for (const ls of [0, 1]) shapeOf('fa' + ls, () => foreArm(ls));
  for (const [k, b] of [['ul', thigh], ['ll', shin], ['ua', upperArm], ['gun', gun]]) shapeOf(k, b);
  for (let tuft = 0; tuft < 3; tuft++) {
    for (const h of [{ cap: true, badge: true }, { cap: true }, { bald: true }, { long: true }, {}]) {
      const hh = { cap: !!h.cap, bald: !!h.bald, long: !!h.long, badge: !!h.badge, tuft };
      shapeOf(`hd${+hh.cap}${+hh.bald}${+hh.long}${+hh.badge}${tuft}`, () => head(hh));
    }
  }
}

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
  const pal = palette(o);
  const build = Math.round((o.build ?? 1) * 20) / 20;
  const f = o.female ? 1 : 0;
  const legs = [];
  for (const sx of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(sx * 0.092, 0.9, 0); body.add(hip);
    mk(part('ul', thigh, pal), hip, true);
    const knee = new THREE.Group(); knee.position.set(0, -0.44, 0); hip.add(knee);
    mk(part('ll', shin, pal), knee, true);
    legs.push({ hip, knee });
  }
  mk(part('pv' + f, () => pelvis(f), pal), body);
  const torsoG = new THREE.Group(); torsoG.position.set(0, 0.88, 0); body.add(torsoG);
  const hood = o.hood ? 1 : 0, badge = o.badge ? 1 : 0;
  mk(part(`to${build}|${f}|${hood}|${badge}`, () => torso(build, f, hood, badge), pal), torsoG, true);
  const headG = new THREE.Group(); headG.position.set(0, 0.66, 0); torsoG.add(headG);
  const h = { cap: !!o.cap, bald: !o.cap && !!o.bald, long: !o.cap && !o.bald && !!o.longHair, badge: !!o.cap && !!o.badge, tuft: Math.abs(hash('' + pal.hair)) % 3 };
  mk(part(`hd${+h.cap}${+h.bald}${+h.long}${+h.badge}${h.tuft}`, () => head(h), pal), headG, true);
  const arms = [];
  const shoulderX = (o.female ? 0.17 : 0.188) * build + 0.01;
  for (const sx of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(sx * shoulderX, 0.5, 0); torsoG.add(sh);
    mk(part('ua', upperArm, pal), sh);
    const elbow = new THREE.Group(); elbow.position.set(0, -0.3, 0); sh.add(elbow);
    const ls = o.shortSleeves ? 0 : 1;
    mk(part('fa' + ls, () => foreArm(ls), pal), elbow);
    arms.push({ sh, elbow });
  }
  const gunM = mk(part('gun', gun), arms[1].elbow);
  gunM.visible = !!o.gun;
  root.scale.setScalar(o.height ?? 1);
  root.userData = {
    body, torso: torsoG, head: headG, gun: gunM, shadows: true,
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
  // arms hang slightly out from the hips and bend more on the forward swing
  u.armL.rotation.set(-s * 0.6, 0, 0.09);
  u.armR.rotation.set(s * 0.6, 0, -0.09);
  u.foreL.rotation.set(-0.18 - amount * 0.35 - Math.max(0, s) * 0.35, 0, 0);
  u.foreR.rotation.set(-0.18 - amount * 0.35 - Math.max(0, -s) * 0.35, 0, 0);
  u.body.position.y = Math.abs(Math.cos(phase)) * 0.04 * amount;
  // hips and shoulders counter-rotate, the head stays level
  u.body.rotation.y = -Math.sin(phase) * 0.05 * amount;
  u.torso.rotation.set(amount * 0.07, Math.sin(phase) * 0.12 * amount, Math.cos(phase) * 0.015 * amount);
  u.head.rotation.set(-amount * 0.05, -Math.sin(phase) * 0.07 * amount, 0);
  if (pose === 'aim') {
    u.body.rotation.y = 0;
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
