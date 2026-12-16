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
// rings: [y, rx, rz, cz = 0, cx = 0, sq = 2], any order; closed with caps at both ends. sq > 2 makes the
// cross-section a squarer superellipse (shoulders, chest). warp > 0 packs the segments towards the front (+z),
// where a face needs the detail.
const spow = (v, p) => Math.sign(v) * Math.abs(v) ** p;
function loft(rings, segs = 16, wrinkle = 0, seed = 1, warp = 0) {
  rings = [...rings].sort((a, b) => a[0] - b[0]);
  const rng = mulberry32(seed);
  const pos = [], idx = [];
  for (const [y, rx, rz, cz = 0, cx = 0, sq = 2] of rings) {
    for (let s = 0; s < segs; s++) {
      const u = (s / segs) * Math.PI * 2, a = u - warp * Math.sin(u);
      const k = wrinkle ? 1 + (rng() - 0.5) * wrinkle : 1;
      pos.push(cx + spow(Math.sin(a), 2 / sq) * rx * k, y, cz + spow(Math.cos(a), 2 / sq) * rz * k);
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
    cap: o.cap ?? o.helmet, brim: o.cap ? shade(o.cap, 0.85) : 0,
    brow: shade(hair, 1.05), lip: _c2.setHex(mix(skin, 0x9a3c3c, 0.35)).multiplyScalar(0.85).getHex(),
    iris: o.eyes ?? EYES[Math.abs(hash(skin + '' + hair)) % EYES.length],
  };
}

// ---- body parts. Joint frames: hips at body (±0.092, 0.9), knees 0.44 below, torso at body 0.88,
// head 0.652 above the torso, shoulders at torso (±(0.18 * build + 0.01), 0.5), elbows 0.3 below.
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
    // trouser leg, filled out a little at the calf
    [loft([[-0.415, 0.05, 0.055, 0.006], [-0.37, 0.05, 0.054, 0.004], [-0.27, 0.052, 0.058, -0.002], [-0.16, 0.056, 0.065, -0.008],
      [-0.07, 0.058, 0.065, -0.006], [0.0, 0.058, 0.063], [0.04, 0.05, 0.056]], 16, 0.06, 12), 'pants'],
    [rbox(0.096, 0.026, 0.265, 0.01, 0, -0.447, 0.04), 'sole', CELL.rubber],
    [upper, 'shoes', CELL.leather],
    [tongue, 'shoes', CELL.leather],
  ];
}

function pelvis(female) {
  const w = female ? 1.07 : 1;
  return [
    // seat: the rings shift back where the buttocks are
    [loft([[0.76, 0.09 * w, 0.075], [0.8, 0.15 * w, 0.104, -0.008], [0.85, 0.166 * w, 0.114, -0.014], [0.9, 0.168 * w, 0.109, -0.01],
      [0.95, 0.163 * w, 0.104], [0.99, 0.155, 0.1]], 18, 0.03, 5), 'pants'],
    [loft([[0.955, 0.168, 0.108], [0.995, 0.161, 0.104]], 18), 'belt', CELL.leather],
    [rbox(0.04, 0.03, 0.012, 0.004, 0, 0.975, 0.106), 0xb8a77a, CELL.metal],   // buckle
  ];
}

function torso(build, f, hood, badge) {
  const sw = f ? 0.88 : 1, ww = f ? 0.86 : 1;
  // the chest squares off into a shoulder line that reaches out over the arm joints, then slopes up to the
  // neck (trapezius), so the arms grow out of the torso instead of hanging beside it
  const rings = [
    [0.08, 0.148 * ww, 0.1], [0.18, 0.142 * ww, 0.097], [0.3, 0.152 * sw, 0.105, 0.006],
    [0.4, 0.164 * sw, f ? 0.123 : 0.112, f ? 0.02 : 0.01, 0, 2.3], [0.47, 0.174 * sw, 0.106, 0, 0, 2.6],
    [0.515, 0.18 * sw, 0.097, -0.006, 0, 2.5], [0.546, 0.174 * sw, 0.086, -0.01, 0, 2.4], [0.568, 0.152 * sw, 0.075, -0.012, 0, 2.2],
    [0.588, 0.118 * sw, 0.067, -0.012], [0.604, 0.082, 0.062, -0.01],
  ];
  const nr = f ? 0.055 : 0.061;
  const pieces = [
    [loft(rings, 22, 0.035, hash('to' + build)), 'shirt', CELL.cloth, build],
    [loft([[0.57, nr, nr - 0.002, -0.008], [0.64, nr - 0.005, nr - 0.005, -0.002], [0.69, nr - 0.007, nr - 0.007, 0.004]], 14), 'skin', CELL.skin],
    // crew-neck band
    [loft([[0.596, 0.09, 0.07, -0.01], [0.612, nr + 0.008, nr + 0.007, -0.008]], 18), 'collar', CELL.cloth],
  ];
  if (hood) pieces.push([ball(0.12, 0.06, 0.06, 0, 0.6, -0.085), 'hood', CELL.cloth]);
  if (badge) pieces.push([rbox(0.035, 0.04, 0.01, 0.004, 0.08, 0.44, 0.12), 0xd6b44a, CELL.metal]);
  return pieces;
}

function upperArm() {
  // the deltoid cap is low and flat so it tucks under the torso's shoulder line
  return [[loft([[-0.31, 0.036, 0.038], [-0.27, 0.039, 0.042], [-0.18, 0.044, 0.047], [-0.08, 0.049, 0.052],
    [0.0, 0.053, 0.055], [0.03, 0.051, 0.053], [0.052, 0.043, 0.046], [0.066, 0.03, 0.033], [0.073, 0.012, 0.014]], 16, 0.05, 13), 'sleeve']];
}

// a relaxed hand: palm, four slightly curled fingers of different lengths and a thumb (+z is forward)
function hand() {
  const pieces = [[rbox(0.03, 0.078, 0.078, 0.012, 0, -0.312, 0.002), 'skin', CELL.skin]];
  [[0.026, 0.052], [0.009, 0.058], [-0.009, 0.054], [-0.025, 0.044]].forEach(([z, len], i) => {
    const f = new THREE.CapsuleGeometry(0.0085 - i * 0.0004, len - 0.017, 2, 6);
    f.translate(0, -len / 2 + 0.0085, 0).rotateX(-0.22 - i * 0.05).translate(0, -0.345, z);
    pieces.push([f, 'skin', CELL.skin]);
  });
  const thumb = new THREE.CapsuleGeometry(0.0105, 0.03, 2, 6);
  thumb.translate(0, -0.024, 0).rotateX(-0.6).translate(0, -0.288, 0.034);
  pieces.push([thumb, 'skin', CELL.skin]);
  return pieces;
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

// ---- head. The skull is one smooth loft through these profile rings ([y, rx, rz, cz]; +z is the face), resampled
// finely so the face can be sculpted (eye sockets, brow, cheekbones, chin) and the hair can follow the skull.
const SKULL = [[0.035, 0.03, 0.022, 0.06], [0.05, 0.053, 0.045, 0.045], [0.075, 0.066, 0.072, 0.028], [0.105, 0.069, 0.088, 0.012],
  [0.14, 0.072, 0.098, 0.0], [0.175, 0.077, 0.102, -0.008], [0.21, 0.076, 0.1, -0.014], [0.24, 0.068, 0.09, -0.018],
  [0.26, 0.052, 0.07, -0.02], [0.273, 0.028, 0.038, -0.02], [0.279, 0.006, 0.008, -0.02]];
// Catmull-Rom through the rings, sampled 8 times per span; skullAt(y) interpolates between the samples
const SKULL_FINE = (() => {
  const out = [], n = SKULL.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = SKULL[Math.max(0, i - 1)], p1 = SKULL[i], p2 = SKULL[i + 1], p3 = SKULL[Math.min(n - 1, i + 2)];
    for (let k = 0; k < 8; k++) {
      const t = k / 8, t2 = t * t, t3 = t2 * t;
      out.push(p1.map((_, j) => 0.5 * (2 * p1[j] + (p2[j] - p0[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2
        + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t3)));
    }
  }
  out.push(SKULL[n - 1]);
  return out;
})();
function skullAt(y) {
  const F = SKULL_FINE;
  let i = 0;
  while (i < F.length - 2 && F[i + 1][0] < y) i++;
  const a = F[i], b = F[i + 1], t = THREE.MathUtils.clamp((y - a[0]) / (b[0] - a[0]), 0, 1);
  return [y, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
}
function skullRings(y0, y1, step) {
  const r = [];
  for (let y = y0; y < y1 - step * 0.5; y += step) r.push(skullAt(y));
  r.push(skullAt(y1));
  return r;
}
const gauss = (a, b) => Math.exp(-0.5 * (a * a + b * b));
// how far the face surface moves out (+) or in (-) at (x, y)
function faceDz(x, y) {
  let dz = 0.004 * gauss(x / 0.045, (y - 0.172) / 0.009)   // brow ridge
    + 0.004 * gauss(x / 0.026, (y - 0.088) / 0.016)        // mouth
    + 0.004 * gauss(x / 0.017, (y - 0.05) / 0.011);        // chin
  for (const s of [-1, 1]) {
    dz += -0.0075 * gauss((x - s * 0.031) / 0.016, (y - 0.151) / 0.012)   // eye sockets
      + 0.003 * gauss((x - s * 0.05) / 0.015, (y - 0.127) / 0.013);      // cheekbones
  }
  return dz;
}
const faceW = (z) => THREE.MathUtils.smoothstep(z, 0.02, 0.07);
// z of the face surface at (x, y)
function faceZ(x, y) {
  const [, rx, rz, cz] = skullAt(y);
  const z = cz + rz * Math.sqrt(Math.max(0, 1 - (x / rx) ** 2));
  return z + faceDz(x, y) * faceW(z);
}
function skull() {
  const g = loft(skullRings(0.035, 0.279, 0.0075), 32, 0, 1, 0.55);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    p.setZ(i, z + faceDz(p.getX(i), p.getY(i)) * faceW(z));
  }
  g.computeVertexNormals();
  return g;
}

// Hair is the bare skull pushed out along its normals above a hairline (high at the forehead, above the ears with
// sideburns in front of them, low at the nape); the part below the hairline is dropped. style 0: short crop,
// 1: fuller on top with a side parting, 2: thick and textured.
function hairShell(style, long) {
  const g = loft(skullRings(0.075, 0.279, 0.0075), 36);
  const p = g.attributes.position, nrm = g.attributes.normal, n = p.count;
  const r = mulberry32(hash('hair' + style)), ph = [r() * 6, r() * 6, r() * 6];
  const keep = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const [, , rz, cz] = skullAt(Math.min(y, 0.279));
    const f = THREE.MathUtils.clamp((z - cz) / rz, -1, 1);   // 1 at the face, 0 at the ears, -1 at the back
    // long hair comes down over the temples and ears to meet the curtain behind
    const line = long ? (f > 0 ? 0.14 + 0.082 * f ** 1.5 : 0.14 + 0.05 * f)
      : (f > 0 ? 0.19 + 0.034 * f ** 0.8 : 0.19 + 0.095 * f) - 0.055 * gauss((f - 0.26) / 0.07, 0);
    const top = THREE.MathUtils.smoothstep(y, 0.2, 0.27), front = Math.max(0, f) * top;
    let th;
    if (style === 0) th = 0.005 + 0.004 * top;
    else if (style === 1) th = 0.008 + 0.011 * top + 0.006 * front - 0.005 * gauss((x - 0.026) / 0.005, 0) * top;
    else th = 0.009 + 0.008 * top + 0.0035 * Math.sin(x * 190 + ph[0]) * Math.sin(z * 170 + ph[1]) * Math.sin(y * 160 + ph[2]);
    const k = THREE.MathUtils.smoothstep(y, line - 0.003, line + 0.006);
    const off = -0.006 + k * (th + 0.006);
    keep[i] = y > line - 0.01 ? 1 : 0;
    p.setXYZ(i, x + nrm.getX(i) * off, y + nrm.getY(i) * off, z + nrm.getZ(i) * off);
  }
  const idx = g.index.array, out = [];
  for (let t = 0; t < idx.length; t += 3) {
    if (keep[idx[t]] || keep[idx[t + 1]] || keep[idx[t + 2]]) out.push(idx[t], idx[t + 1], idx[t + 2]);
  }
  g.setIndex(out);
  g.computeVertexNormals();
  return g;
}

// h: { cap, bald, long, badge, helmet, tuft (0-2: hair style) }
const headKey = (h) => `hd${+h.cap}${+h.bald}${+h.long}${+h.badge}${+h.helmet}${h.tuft}`;
function head(h) {
  const pieces = [[skull(), 'face', CELL.skin]];
  // nose: a lofted wedge standing out of the face, with nostril wings
  const nose = [[0.162, 0.0062, 0.006, 0.002], [0.145, 0.0068, 0.008, 0.008], [0.128, 0.0085, 0.011, 0.016],
    [0.117, 0.011, 0.012, 0.02], [0.108, 0.0125, 0.011, 0.014], [0.102, 0.009, 0.006, 0.004]];
  pieces.push([loft(nose.map(([y, rx, rz, out]) => [y, rx, rz, faceZ(0, y) + out - rz]), 12), 'skin', CELL.skin]);
  // lips
  pieces.push(
    [ball(0.0195, 0.0055, 0.0085, 0, 0.089, faceZ(0, 0.089) - 0.004), 'lip', CELL.lips],
    [ball(0.0175, 0.0065, 0.0085, 0, 0.08, faceZ(0, 0.08) - 0.0035), 'lip', CELL.lips],
  );
  for (const s of [-1, 1]) {
    // the eye sits in its socket: only an almond of it shows between the lids
    const ex = s * 0.031, ey = 0.151, ez = faceZ(ex, ey) - 0.0088;
    pieces.push(
      [ball(0.0118, 0.0118, 0.0118, ex, ey, ez, 12, 8), 0xddd5c8, CELL.eye],
      [ball(0.0062, 0.0062, 0.0028, ex, ey, ez + 0.0104, 10, 6), 'iris', CELL.eye],
      [ball(0.0027, 0.0027, 0.0012, ex, ey, ez + 0.0128, 6, 4), 0x080808, CELL.eye],
      [new THREE.SphereGeometry(0.0128, 12, 5, 0, Math.PI * 2, 0, Math.PI * 0.38).rotateX(0.15).translate(ex, ey, ez), 'skin', CELL.skin],
      [new THREE.SphereGeometry(0.0124, 12, 3, 0, Math.PI * 2, Math.PI * 0.72, Math.PI * 0.28).translate(ex, ey, ez), 'skin', CELL.skin],
      [ball(0.0075, 0.0065, 0.008, s * 0.0115, 0.111, faceZ(s * 0.0115, 0.111) - 0.002, 8, 6), 'skin', CELL.skin],   // nostril wing
      // brow, lying on the brow ridge
      [rbox(0.027, 0.0055, 0.007, 0.0025, 0, 0, 0).rotateZ(-s * 0.12).translate(s * 0.032, 0.171, faceZ(s * 0.032, 0.171) - 0.0015), 'brow', CELL.hair],
      // ear (hidden under long hair)
      ...(h.long ? [] : [[new THREE.SphereGeometry(1, 12, 8).scale(0.011, 0.028, 0.019).rotateX(0.15).translate(s * 0.074, 0.143, -0.012), 'skin', CELL.skin]]),
    );
  }
  if (h.helmet) {
    // open-face helmet: a crown down to the forehead, and a band round the sides and back over the ears
    pieces.push(
      [new THREE.SphereGeometry(1, 22, 6, 0, Math.PI * 2, 0, Math.PI * 0.4).scale(0.098, 0.118, 0.122).translate(0, 0.168, -0.012), 'cap', CELL.leather],
      [new THREE.SphereGeometry(1, 22, 4, Math.PI / 2 + 0.95, Math.PI * 2 - 1.9, Math.PI * 0.4, Math.PI * 0.24).scale(0.098, 0.118, 0.122).translate(0, 0.168, -0.012), 'cap', CELL.leather],
    );
  } else if (h.cap) {
    pieces.push(
      [new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(0.09, 0.08, 0.114).translate(0, 0.205, -0.012), 'cap', CELL.cloth],
      [rbox(0.15, 0.012, 0.085, 0.005, 0, 0.212, 0.115).rotateX(-0.12), 'brim', CELL.cloth],
    );
    if (h.badge) pieces.push([rbox(0.025, 0.028, 0.008, 0.003, 0, 0.245, 0.1), 0xd6b44a, CELL.metal]);
  } else if (!h.bald) {
    pieces.push([hairShell(h.tuft, h.long), 'hairFx', CELL.hair]);
    if (h.long) {
      // a curtain of hair from the crown to the shoulders, framing the face at the sides
      pieces.push([loft([[-0.05, 0.072, 0.034, -0.062], [-0.02, 0.084, 0.05, -0.052], [0.04, 0.09, 0.066, -0.04],
        [0.1, 0.09, 0.08, -0.03], [0.135, 0.084, 0.086, -0.026], [0.16, 0.074, 0.09, -0.022]], 24, 0.04, 7), 'hairFx', CELL.hair]);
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
    [rbox(0.034, 0.026, 0.05, 0.007, 0, -0.493, 0.012), 0x1b1c1e, CELL.metal], // muzzle: a toy's orange tip in work-safe mode
  ];
}
// Every person's gun shares one geometry (it has no palette slots), so recolouring it in place repaints them all:
// in work-safe mode it is a plastic toy, blue with a white grip and an orange tip. No shader changes.
const GUN_LOOK = {
  real: [[0x1b1c1e, CELL.metal], [0x121212, CELL.rubber], [0x1b1c1e, CELL.metal]],
  toy: [[0x2f7dff, CELL.leather], [0xf0f0f0, CELL.leather], [0xff7a1a, CELL.leather]],
};
export function setToyGuns(toy) {
  const s = shapeOf('gun', gun), g = part('gun', gun);
  const col = g.attributes.color.array, uv = g.attributes.uv;
  (toy ? GUN_LOOK.toy : GUN_LOOK.real).forEach(([hex, cell], k) => {
    const [start, n] = s.ranges[k], c = new THREE.Color(hex), u = (cell + 0.5) / 8;
    for (let i = start; i < start + n; i++) {
      col[i * 3] = c.r * s.ao[i]; col[i * 3 + 1] = c.g * s.ao[i]; col[i * 3 + 2] = c.b * s.ao[i];
      uv.setX(i, u);
    }
  });
  g.attributes.color.needsUpdate = true;
  uv.needsUpdate = true;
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
    for (const h of [{ cap: true, badge: true }, { cap: true }, { bald: true }, { long: true }, {}, { helmet: true }]) {
      const hh = { cap: !!h.cap, bald: !!h.bald, long: !!h.long, badge: !!h.badge, helmet: !!h.helmet, tuft: h.helmet ? 0 : tuft };
      shapeOf(headKey(hh), () => head(hh));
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
  const headG = new THREE.Group(); headG.position.set(0, 0.652, 0); torsoG.add(headG);
  const helmet = !o.cap && !!o.helmet, hat = !!o.cap || helmet;
  const h = { cap: !!o.cap, bald: !hat && !!o.bald, long: !hat && !o.bald && !!o.longHair, badge: !!o.cap && !!o.badge, helmet, tuft: helmet ? 0 : Math.abs(hash('' + pal.hair)) % 3 };
  mk(part(headKey(h), () => head(h), pal), headG, true);
  const arms = [];
  const shoulderX = (o.female ? 0.162 : 0.18) * build + 0.01;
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

// sitting astride a bike: thighs forward, hands on the bars; a motorbike rider tucks lower with feet back on the pegs
export function poseRider(model, moto) {
  animateHumanoid(model, 0, 0, null);
  const u = model.userData;
  const spread = moto ? 0.16 : 0.07;
  u.legL.rotation.set(moto ? -1.15 : -1.35, 0, -spread);
  u.legR.rotation.set(moto ? -1.15 : -1.35, 0, spread);
  u.kneeL.rotation.x = u.kneeR.rotation.x = moto ? 1.75 : 1.2;
  u.torso.rotation.set(moto ? 0.38 : 0.1, 0, 0);
  u.head.rotation.set(moto ? -0.3 : -0.08, 0, 0);
  u.armL.rotation.set(moto ? -0.95 : -0.85, 0, -0.22);
  u.armR.rotation.set(moto ? -0.95 : -0.85, 0, 0.22);
  u.foreL.rotation.set(-0.45, 0, 0);
  u.foreR.rotation.set(-0.45, 0, 0);
  u.gun.visible = false;
}

export function setDead(model, dead) {
  const b = model.userData.body;
  b.rotation.set(dead ? -Math.PI / 2 : 0, 0, 0);
  b.position.y = dead ? 0.17 : 0;
}
