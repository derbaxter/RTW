import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, clamp } from './util.js';
import { Colliders } from './physics.js';
import { Breakables } from './props.js';
import {
  asphaltTexture, sidewalkTexture, grassTexture, concreteTexture, facadeTextures,
  storefrontTextures, radialTexture, waterNormalTexture,
} from './textures.js';

export const BLOCKS = 12;         // blocks per side (even; 8 -> 12 cost ~0.5 ms GPU on the M2, 2026-12-14)
export const MID = BLOCKS / 2;    // the central crossroads is node (MID, MID)
const OFF = MID - 4;              // hand-placed blocks below are laid out for 8x8 and kept around the centre
export const ROAD = 14;           // road width
export const BLOCK = 60;          // block size (incl. sidewalk)
export const CELL = BLOCK + ROAD; // 74
export const HALF = (BLOCKS * CELL) / 2;
export const LANE = 3.5;          // lane centre offset from road centre
export const SIDEWALK = 4;
export const WALK_INSET = 2;      // where pedestrians walk inside a block
export const EDGE = HALF + ROAD / 2;   // outer edge of the outer ring road
export const WORLD_LIMIT = EDGE + 22;
export const roadCoord = (i) => -HALF + i * CELL;
export const clampNode = (n) => clamp(n, 0, BLOCKS);

const SPECIAL = Object.fromEntries(Object.entries({
  '1,6': 'hospital',
  '6,6': 'police',
  '6,1': 'garage',
  '3,3': 'park',
  '4,3': 'park',
  '1,1': 'lot',
}).map(([k, v]) => [k.split(',').map((n) => +n + OFF).join(','), v]));

export function districtAt(x, z) {
  if (x > EDGE + 2) return 'The Docks';
  if (Math.max(Math.abs(x), Math.abs(z)) < CELL * 1.3) return 'Midtown';
  if (x < 0 && z < 0) return 'Ironside';
  if (x >= 0 && z < 0) return 'Kessler Heights';
  if (x < 0) return 'Saltmarsh';
  return 'Palm Row';
}

const CITY_COLORS = [0xd8cbb5, 0xb9b0a2, 0x9c7a62, 0xb5634a, 0xe6dccb, 0x8d98a3, 0xa8b2b8, 0x7d6a58, 0xc8b590, 0xd9d2c3, 0xa0584a, 0xc2a88a];
const TOWER_COLORS = [0x9fc0d8, 0xb4c8d6, 0x7f9fb8, 0xc8d4dc, 0x8aa8bc, 0xb8b4aa, 0x9ab8b0];
const AWNING_COLORS = [0x9b2226, 0x1d4e89, 0x2a6f4b, 0xc77d1a, 0x5b3a70, 0x333333, 0xbf4342];

function colorize(geo, color) {
  const c = new THREE.Color(color);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function box(w, h, d, x, y, z, color) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return colorize(g, color);
}

// planar UVs in world space (good for tiled ground surfaces)
function worldUV(g, scale) {
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / scale, p.getZ(i) / scale);
  return g;
}

function solidUV(g) {
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.003, 0.003);
  return g;
}

function signTexture(text, color, bg = '#141414') {
  const c = document.createElement('canvas'); c.width = 512; c.height = 112;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, 512, 112);
  g.strokeStyle = color; g.lineWidth = 6; g.strokeRect(6, 6, 500, 100);
  g.fillStyle = color; g.font = 'bold 64px Impact, Arial Narrow, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 60);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function treeCrownGeo(seed) {
  const rng = mulberry32(seed);
  const parts = [];
  const blobs = [[0, 3.9, 0, 1.6], [0.9, 3.4, 0.4, 1.2], [-0.8, 3.5, -0.5, 1.25], [0.2, 4.6, -0.3, 1.15], [-0.3, 3.3, 0.9, 1.1]];
  for (const [x, y, z, r] of blobs) {
    const ico = new THREE.IcosahedronGeometry(r, 2);
    ico.deleteAttribute('uv');
    ico.deleteAttribute('normal');
    const g = mergeVertices(ico);   // share vertices first so the jitter keeps the surface closed and smooth
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const k = 1 + (rng() - 0.5) * 0.22;
      p.setXYZ(i, p.getX(i) * k + x, p.getY(i) * k * 0.92 + y, p.getZ(i) * k + z);
    }
    parts.push(g);
  }
  const m = mergeGeometries(parts);
  m.computeVertexNormals();   // smooth: the foliage shader adds the leafy detail
  return m;
}

// Foliage detail without extra geometry: 3D noise in the crown's own space darkens the gaps between leaf
// clumps, bumps the normal per clump and shades the underside of the crown.
function foliageMaterial() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLeafP;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vLeafP = position;
#ifdef USE_INSTANCING
vLeafP.xz += instanceMatrix[3].xz * 0.37;   // a different pattern on every tree
#endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vLeafP;
float lh(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float ln(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(lh(i), lh(i + vec3(1,0,0)), f.x), mix(lh(i + vec3(0,1,0)), lh(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(lh(i + vec3(0,0,1)), lh(i + vec3(1,0,1)), f.x), mix(lh(i + vec3(0,1,1)), lh(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float leafH(vec3 p) { return ln(p * 2.4) * 0.65 + ln(p * 6.1) * 0.35; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float leafHeight = leafH(vLeafP);
diffuseColor.rgb *= mix(0.3, 1.15, smoothstep(0.3, 0.75, leafHeight));
diffuseColor.rgb *= 0.62 + 0.38 * smoothstep(2.4, 4.6, vLeafP.y);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  vec2 dh = vec2(dFdx(leafHeight), dFdy(leafHeight)) * 0.6;
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
  vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
  float det = dot(sx, r1) * faceDirection;
  normal = normalize(abs(det) * normal - sign(det) * (dh.x * r1 + dh.y * r2));
}`);
  };
  return mat;
}

function coniferGeo() {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const g = new THREE.ConeGeometry(1.7 - i * 0.4, 2.4, 9);
    g.translate(0, 2.6 + i * 1.25, 0);
    g.deleteAttribute('uv');
    parts.push(g);
  }
  const m = mergeGeometries(parts);
  m.computeVertexNormals();
  return m;
}

export class City {
  constructor(scene) {
    this.scene = scene;
    this.colliders = new Colliders(16);
    this.props = new Breakables(this.colliders);
    this.rng = mulberry32(20261211);
    this.blocks = [];
    this.mapRects = [];
    this.lamps = [];
    this.benches = [];
    this.curbSpots = [];
    this.lotSpots = [];
    this.landmarks = {};
    this.lightClock = 0;
    this.build();
    this.drawMap();
  }

  // ---------- queries ----------
  nodePos(i, j) { return { x: roadCoord(i), z: roadCoord(j) }; }
  hasNode(i, j) { return i >= 0 && j >= 0 && i <= BLOCKS && j <= BLOCKS; }
  nodeDirs(i, j) {
    const out = [];
    for (const d of [{ x: 1, z: 0 }, { x: -1, z: 0 }, { x: 0, z: 1 }, { x: 0, z: -1 }]) {
      if (this.hasNode(i + d.x, j + d.z)) out.push(d);
    }
    return out;
  }
  nearestNode(x, z) {
    return { i: clamp(Math.round((x + HALF) / CELL), 0, BLOCKS), j: clamp(Math.round((z + HALF) / CELL), 0, BLOCKS) };
  }
  blockIndex(x, z) {
    return { i: clamp(Math.floor((x + HALF) / CELL), 0, BLOCKS - 1), j: clamp(Math.floor((z + HALF) / CELL), 0, BLOCKS - 1) };
  }
  corner(i, j, k) {
    const b = this.blocks[i][j];
    return {
      x: k === 0 || k === 3 ? b.x0 + WALK_INSET : b.x1 - WALK_INSET,
      z: k < 2 ? b.z0 + WALK_INSET : b.z1 - WALK_INSET,
    };
  }
  sidewalkMid(i, j, side) {
    const b = this.blocks[i][j];
    if (side === 'n') return { x: b.cx, z: b.z0 + WALK_INSET };
    if (side === 's') return { x: b.cx, z: b.z1 - WALK_INSET };
    if (side === 'w') return { x: b.x0 + WALK_INSET, z: b.cz };
    return { x: b.x1 - WALK_INSET, z: b.cz };
  }
  groundHeight(x, z) {
    const u = x + HALF, v = z + HALF;
    if (u < 0 || v < 0 || u > BLOCKS * CELL || v > BLOCKS * CELL) return 0;
    const lu = u % CELL, lv = v % CELL;
    return lu > ROAD / 2 && lu < CELL - ROAD / 2 && lv > ROAD / 2 && lv < CELL - ROAD / 2 ? 0.15 : 0;
  }
  lightState(axis) {
    const t = this.lightClock % 22;
    if (axis === 'ns') return t < 8 ? 'g' : t < 10.5 ? 'y' : 'r';
    return t >= 11 && t < 19 ? 'g' : t >= 19 && t < 21.5 ? 'y' : 'r';
  }
  randomCurb(px, pz, minD, maxD) {
    for (let k = 0; k < 400; k++) {
      const s = this.curbSpots[Math.floor(Math.random() * this.curbSpots.length)];
      const d = Math.hypot(s.x - px, s.z - pz);
      if (d >= minD && d <= maxD) return s;
    }
    return this.curbSpots[Math.floor(Math.random() * this.curbSpots.length)];
  }

  // ---------- construction ----------
  build() {
    const scene = this.scene, rng = this.rng;
    const R = (a, b) => a + rng() * (b - a);
    const L = { walk: [], grass: [], plain: [], lot: [], classic: [], glass: [], shop: [] };
    this.L = L;
    this.trees = [];
    this.conifers = [];

    // ---- materials
    const asphalt = asphaltTexture();
    const grass = grassTexture();
    const walk = sidewalkTexture();
    const conc = concreteTexture();
    const rep = (set, n) => { for (const t of Object.values(set)) t.repeat.set(n, n); return set; };
    const cloneSet = (set) => { const o = {}; for (const [k, t] of Object.entries(set)) o[k] = t.clone(); return o; };
    rep(asphalt, (EDGE * 2) / 14);
    this.classicTex = facadeTextures('classic');
    this.glassTex = facadeTextures('glass');
    this.shopTex = storefrontTextures();

    // ---- island, water, asphalt
    const islandGrass = rep(cloneSet(grass), 70);
    const wall = new THREE.MeshStandardMaterial({ color: 0x8a8680, roughness: 0.9, map: conc.map, normalMap: conc.normal });
    const island = new THREE.Mesh(
      new THREE.BoxGeometry(WORLD_LIMIT * 2 + 40, 2, WORLD_LIMIT * 2 + 40),
      [wall, wall, new THREE.MeshStandardMaterial({ map: islandGrass.map, normalMap: islandGrass.normal, roughness: 1 }), wall, wall, wall]
    );
    island.position.y = -1.02; island.receiveShadow = true; scene.add(island);
    this.waterNormal = waterNormalTexture(); this.waterNormal.repeat.set(160, 160);
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(5000, 5000),
      new THREE.MeshPhysicalMaterial({ color: 0x0c2230, roughness: 0.04, metalness: 0, ior: 1.33, normalMap: this.waterNormal, normalScale: new THREE.Vector2(0.35, 0.35) })
    );
    water.rotation.x = -Math.PI / 2; water.position.y = -1.4; scene.add(water);
    const asph = new THREE.Mesh(
      new THREE.PlaneGeometry(EDGE * 2, EDGE * 2),
      new THREE.MeshStandardMaterial({
        map: asphalt.map, normalMap: asphalt.normal, roughnessMap: asphalt.orm, aoMap: asphalt.orm,
        roughness: 1, normalScale: new THREE.Vector2(0.8, 0.8),
      })
    );
    asph.rotation.x = -Math.PI / 2; asph.receiveShadow = true; scene.add(asph);

    // ---- blocks
    for (let i = 0; i < BLOCKS; i++) {
      this.blocks[i] = [];
      for (let j = 0; j < BLOCKS; j++) {
        const x0 = roadCoord(i) + ROAD / 2, x1 = roadCoord(i + 1) - ROAD / 2;
        const z0 = roadCoord(j) + ROAD / 2, z1 = roadCoord(j + 1) - ROAD / 2;
        const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
        let type = SPECIAL[`${i},${j}`];
        if (!type) { const r = rng(); type = r < 0.07 ? 'park' : r < 0.13 ? 'lot' : 'city'; }
        const b = { i, j, x0, x1, z0, z1, cx, cz, type };
        this.blocks[i][j] = b;

        // curb ring + tiled sidewalk
        L.walk.push(worldUV(box(BLOCK, 0.15, BLOCK, cx, 0.075, cz, 0xb5b3ad), 6));
        L.walk.push(worldUV(box(BLOCK - 0.7, 0.153, BLOCK - 0.7, cx, 0.0765, cz, 0xffffff), 6));

        if (type === 'park') this.park(b, L, R);
        else if (type === 'lot') this.lot(b, L, R);
        else if (type === 'city') this.cityBlock(b, L, R);
        else this.landmark(b, L, R);

        for (let t = 10; t <= BLOCK - 10; t += 17) {
          this.lamps.push({ x: x0 + t, z: z0 + 0.7, nx: 0, nz: -1 });
          this.lamps.push({ x: x0 + t, z: z1 - 0.7, nx: 0, nz: 1 });
          this.lamps.push({ x: x0 + 0.7, z: z0 + t, nx: -1, nz: 0 });
          this.lamps.push({ x: x1 - 0.7, z: z0 + t, nx: 1, nz: 0 });
        }
      }
    }
    this.docks(L, R);

    // ---- merged meshes
    const mesh = (list, mat, cast = true) => {
      if (!list.length) return null;
      const m = new THREE.Mesh(mergeGeometries(list), mat);
      m.castShadow = cast; m.receiveShadow = true;
      scene.add(m);
      return m;
    };
    // facades: roughness, metalness and AO come from one ORM texture (R = AO, G = roughness, B = metal)
    const pbr = (t) => ({ map: t.map, emissiveMap: t.em, normalMap: t.normal, roughnessMap: t.orm, metalnessMap: t.orm, aoMap: t.orm, roughness: 1, metalness: 1 });
    this.classicMat = new THREE.MeshStandardMaterial({
      vertexColors: true, ...pbr(this.classicTex), emissive: 0xffffff, emissiveIntensity: 0, normalScale: new THREE.Vector2(1, 1),
    });
    this.glassMat = new THREE.MeshStandardMaterial({
      vertexColors: true, ...pbr(this.glassTex), emissive: 0xffffff, emissiveIntensity: 0,
    });
    this.shopMat = new THREE.MeshStandardMaterial({ ...pbr(this.shopTex), emissive: 0xffffff, emissiveIntensity: 0.15 });
    mesh(L.classic, this.classicMat);
    mesh(L.glass, this.glassMat);
    mesh(L.shop, this.shopMat);
    mesh(L.walk, new THREE.MeshStandardMaterial({
      vertexColors: true, map: walk.map, normalMap: walk.normal, roughnessMap: walk.orm, aoMap: walk.orm, roughness: 1, color: 0xf2ece2,
    }), false);
    mesh(L.grass, new THREE.MeshStandardMaterial({ vertexColors: true, map: grass.map, normalMap: grass.normal, roughness: 1 }), false);
    const lotTex = cloneSet(asphalt);
    mesh(L.lot, new THREE.MeshStandardMaterial({
      vertexColors: true, map: lotTex.map, normalMap: lotTex.normal, roughnessMap: lotTex.orm, aoMap: lotTex.orm, roughness: 1,
    }), false);
    this.plainMat = new THREE.MeshStandardMaterial({ vertexColors: true, normalMap: conc.normal, normalScale: new THREE.Vector2(0.5, 0.5), roughness: 0.85 });
    mesh(L.plain, this.plainMat);

    this.buildTrees();
    this.buildLamps();
    this.buildMarkings();
    this.buildTrafficLights();
    this.buildBenches();
    this.buildCurbSpots();
  }

  // facade box with UVs mapped to floors/bays; roof faces use a plain wall pixel
  facade(list, cx, cz, w, d, y0, h, color) {
    const rng = this.rng;
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(cx, y0 + h / 2, cz);
    const uv = g.attributes.uv;
    const offU = Math.floor(rng() * 8) / 8, offV = Math.floor(rng() * 8) / 8;
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 4; k++) {
        const idx = f * 4 + k;
        if (f === 2 || f === 3) { uv.setXY(idx, 0.003, 0.003); continue; }
        const fw = f < 2 ? d : w;
        uv.setXY(idx, offU + (uv.getX(idx) * fw) / 3.5 / 8, offV + (uv.getY(idx) * h) / 3.5 / 8);
      }
    }
    list.push(colorize(g, color));
  }

  storefront(cx, cz, w, d, h) {
    const rng = this.rng;
    const g = new THREE.BoxGeometry(w + 0.08, h, d + 0.08);
    g.translate(cx, h / 2, cz);
    const uv = g.attributes.uv;
    const off = Math.floor(rng() * 4) / 4;
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 4; k++) {
        const idx = f * 4 + k;
        if (f === 2 || f === 3) { uv.setXY(idx, 0.01, 0.99); continue; }
        const fw = f < 2 ? d : w;
        uv.setXY(idx, off + (uv.getX(idx) * fw) / 16, uv.getY(idx));
      }
    }
    this.L.shop.push(g);
    // awnings on each face
    const faces = [[0, -1, w], [0, 1, w], [-1, 0, d], [1, 0, d]];
    for (const [nx, nz, len] of faces) {
      if (rng() < 0.35) continue;
      const a = new THREE.BoxGeometry(len * R01(rng, 0.5, 0.85), 0.08, 1.5);
      a.translate(0, 0, 0.75);
      a.rotateX(0.32);
      a.rotateY(Math.atan2(nx, nz));
      a.translate(cx + nx * (w / 2 + 0.05), h - 0.55, cz + nz * (d / 2 + 0.05));
      this.L.plain.push(colorize(a, AWNING_COLORS[Math.floor(rng() * AWNING_COLORS.length)]));
    }
  }

  building(o) {
    const { cx, cz, w, d, h, color, style } = o;
    const rng = this.rng, L = this.L;
    const shopH = o.shop ? 4.2 : 0;
    if (o.shop) {
      this.storefront(cx, cz, w, d, shopH);
      L.plain.push(box(w + 0.45, 0.32, d + 0.45, cx, shopH + 0.12, cz, 0x6d6a66));
    }
    const list = style === 'glass' ? L.glass : L.classic;
    this.facade(list, cx, cz, w, d, shopH, h - shopH, color);
    const dark = new THREE.Color(color).multiplyScalar(0.72).getHex();
    if (style === 'glass') {
      L.plain.push(box(w + 0.25, 1.4, d + 0.25, cx, h + 0.5, cz, 0x3d4248));
      if (rng() < 0.6) L.plain.push(box(w * 0.45, 3.5, d * 0.45, cx, h + 2.9, cz, 0x55595e));
      if (rng() < 0.4) L.plain.push(box(0.25, 10, 0.25, cx, h + 8, cz, 0x2a2a2a));
    } else {
      // cornice + parapet + roof
      L.plain.push(box(w + 0.6, 0.55, d + 0.6, cx, h + 0.12, cz, dark));
      const pw = 0.25, ph = 0.9;
      L.plain.push(box(w, ph, pw, cx, h + 0.5, cz - d / 2 + pw / 2, dark));
      L.plain.push(box(w, ph, pw, cx, h + 0.5, cz + d / 2 - pw / 2, dark));
      L.plain.push(box(pw, ph, d, cx - w / 2 + pw / 2, h + 0.5, cz, dark));
      L.plain.push(box(pw, ph, d, cx + w / 2 - pw / 2, h + 0.5, cz, dark));
      L.plain.push(box(w - 0.5, 0.06, d - 0.5, cx, h + 0.42, cz, 0x4a4a4c));
      // ledges every few floors
      const every = 3.5 * (3 + Math.floor(rng() * 3));
      for (let y = shopH + every; y < h - 3; y += every) L.plain.push(box(w + 0.2, 0.22, d + 0.2, cx, y, cz, dark));
      // rooftop clutter
      if (h < 50 && rng() < 0.35) this.waterTank(cx + R01(rng, -w / 4, w / 4), cz + R01(rng, -d / 4, d / 4), h + 0.4);
      const ac = Math.floor(rng() * 3);
      for (let k = 0; k < ac; k++) L.plain.push(box(1.4, 0.9, 1.0, cx + R01(rng, -w / 3, w / 3), h + 0.9, cz + R01(rng, -d / 3, d / 3), 0xb8b8b8));
      if (rng() < 0.25) L.plain.push(box(0.12, 4, 0.12, cx + w / 4, h + 2.4, cz - d / 4, 0x333333));
    }
    if (o.collide !== false) {
      this.colliders.add({ minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2, h: h + 1 });
      this.mapRects.push({ x: cx - w / 2, z: cz - d / 2, w, d, c: style === 'glass' ? '#5f6f7d' : '#5a5d63' });
    }
  }

  waterTank(x, z, y) {
    const L = this.L;
    for (const [dx, dz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) L.plain.push(box(0.15, 1.6, 0.15, x + dx, y + 0.8, z + dz, 0x3a2f26));
    const t = new THREE.CylinderGeometry(1.2, 1.2, 2.4, 14); t.translate(x, y + 2.8, z); L.plain.push(colorize(t, 0x7a5638));
    const c = new THREE.ConeGeometry(1.3, 0.9, 14); c.translate(x, y + 4.45, z); L.plain.push(colorize(c, 0x4e3a2a));
  }

  cityBlock(b, L, R) {
    const rng = this.rng;
    const f = clamp(1 - Math.hypot(b.cx, b.cz) / (HALF * 0.95), 0, 1);
    const inset = SIDEWALK + 1;
    const ix0 = b.x0 + inset, ix1 = b.x1 - inset, iz0 = b.z0 + inset, iz1 = b.z1 - inset;
    const W = ix1 - ix0, D = iz1 - iz0;
    const nx = f > 0.6 ? 1 + Math.floor(rng() * 2) : 1 + Math.floor(rng() * 3);
    const nz = f > 0.6 ? 1 + Math.floor(rng() * 2) : 1 + Math.floor(rng() * 2) + (rng() < 0.3 ? 1 : 0);
    const lw = W / nx, ld = D / nz;
    // concrete plaza under buildings
    L.walk.push(worldUV(box(W + 2, 0.02, D + 2, b.cx, 0.16, b.cz, 0xd8d6d0), 6));
    for (let a = 0; a < nx; a++) {
      for (let c = 0; c < nz; c++) {
        if (rng() < 0.06) continue;
        const gap = 1.5 + rng() * 2.5;
        const w = lw - gap - rng() * 3, d = ld - gap - rng() * 3;
        const cx = ix0 + lw * (a + 0.5) + R(-1, 1), cz = iz0 + ld * (c + 0.5) + R(-1, 1);
        let h = R(7, 16) + f * f * R(20, 85);
        if (rng() < 0.08) h += R(15, 35);
        h = Math.max(10.5, Math.round(h / 3.5) * 3.5 + 0.7);
        const glass = f > 0.45 && rng() < 0.6;
        const color = glass ? TOWER_COLORS[Math.floor(rng() * TOWER_COLORS.length)] : CITY_COLORS[Math.floor(rng() * CITY_COLORS.length)];
        this.building({ cx, cz, w, d, h, color, style: glass ? 'glass' : 'classic', shop: rng() < (glass ? 0.5 : 0.7) });
        if (glass && h > 40 && rng() < 0.5) {
          const h2 = Math.round(R(10, 28) / 3.5) * 3.5;
          this.facade(L.glass, cx, cz, w * 0.68, d * 0.68, h + 1.2, h2, color);
          L.plain.push(box(w * 0.68 + 0.2, 1, d * 0.68 + 0.2, cx, h + 1.2 + h2 + 0.4, cz, 0x3d4248));
        }
      }
    }
    // street trees on the quieter blocks
    if (f < 0.55 && rng() < 0.6) {
      for (const t of [18.5, 35.5]) {
        for (const [x, z] of [[b.x0 + t, b.z0 + 1.25], [b.x0 + t, b.z1 - 1.25], [b.x0 + 1.25, b.z0 + t], [b.x1 - 1.25, b.z0 + t]]) {
          this.addTree(x, z, R(0.75, 0.95), false);
          L.plain.push(box(1.3, 0.03, 1.3, x, 0.16, z, 0x4a3a2c));
        }
      }
    }
  }

  addTree(x, z, s, conifer) {
    (conifer ? this.conifers : this.trees).push({ x, z, s, r: this.rng() * 6.28 });
    this.colliders.add({ minX: x - 0.3, maxX: x + 0.3, minZ: z - 0.3, maxZ: z + 0.3, h: 4 });
    this.mapRects.push({ x: x - 1.5, z: z - 1.5, w: 3, d: 3, c: '#3a6a2a' });
  }

  park(b, L, R) {
    const { cx, cz, x0, x1, z0, z1, i, j } = b;
    L.grass.push(worldUV(box(BLOCK - 8, 0.06, BLOCK - 8, cx, 0.17, cz, 0xffffff), 8));
    L.walk.push(worldUV(box(BLOCK - 8, 0.07, 3, cx, 0.175, cz, 0xe8dcc4), 4));
    L.walk.push(worldUV(box(3, 0.07, BLOCK - 8, cx, 0.175, cz, 0xe8dcc4), 4));
    const pond = i === 3 + OFF && j === 3 + OFF;
    if (pond) {
      const rim = new THREE.CylinderGeometry(9.6, 9.6, 0.25, 36); rim.translate(cx + 13, 0.2, cz + 13);
      L.plain.push(colorize(rim, 0x9a958c));
      const g = new THREE.CylinderGeometry(9, 9, 0.1, 36); g.translate(cx + 13, 0.3, cz + 13);
      L.plain.push(colorize(g, 0x2a5f7a));
    }
    // benches along paths
    for (const [bx, bz, rot] of [[cx - 10, cz + 2.4, 0], [cx + 10, cz - 2.4, 0], [cx + 2.4, cz - 10, 1], [cx - 2.4, cz + 10, 1]]) {
      this.benches.push({ x: bx, z: bz, yaw: rot ? Math.PI / 2 : 0 });
    }
    const n = Math.floor(R(14, 22));
    for (let k = 0; k < n; k++) {
      const tx = R(x0 + 7, x1 - 7), tz = R(z0 + 7, z1 - 7);
      if (Math.abs(tx - cx) < 3 || Math.abs(tz - cz) < 3) continue;
      if (pond && Math.hypot(tx - cx - 13, tz - cz - 13) < 11) continue;
      this.addTree(tx, tz, R(0.85, 1.35), this.rng() < 0.3);
    }
  }

  lot(b, L, R) {
    const { cx, cz, x0, x1, z1 } = b;
    L.lot.push(worldUV(box(BLOCK - 8, 0.06, BLOCK - 8, cx, 0.17, cz, 0x9a9a9a), 14));
    for (const row of [-11, 11]) {
      for (let x = x0 + 8; x <= x1 - 8; x += 3.4) {
        L.plain.push(box(0.12, 0.065, 5, x - 1.7, 0.175, cz + row, 0xdddddd));
        if (x + 1.7 <= x1 - 6) this.lotSpots.push({ x, z: cz + row, heading: row < 0 ? 0 : Math.PI });
      }
    }
    this.building({ cx, cz: z1 - 7, w: 10, d: 4, h: 4.2, color: 0x9a8f80, style: 'classic' });
    void R;
  }

  landmark(b, L, R) {
    const specs = {
      hospital: { w: 40, d: 26, h: 24.5, color: 0xeeebe4, sign: 'HOSPITAL', sc: '#ff3b3b', style: 'classic' },
      police: { w: 38, d: 24, h: 17.5, color: 0x8ea0bb, sign: 'POLICE', sc: '#4f8dff', style: 'classic' },
      garage: { w: 34, d: 22, h: 8, color: 0xa8957a, sign: 'DEX AUTO', sc: '#ffb21a', style: 'classic' },
    };
    const s = specs[b.type];
    const cz = b.z0 + 9 + s.d / 2;
    L.walk.push(worldUV(box(BLOCK - 10, 0.02, BLOCK - 10, b.cx, 0.16, b.cz, 0xd8d6d0), 6));
    this.building({ cx: b.cx, cz, w: s.w, d: s.d, h: s.h, color: s.color, style: s.style });
    const backD = b.z1 - 5 - (cz + s.d / 2) - 2;
    if (backD > 6) this.building({ cx: b.cx, cz: cz + s.d / 2 + 2 + backD / 2, w: s.w + 4, d: backD, h: Math.round(R(10, 20) / 3.5) * 3.5 + 0.7, color: 0xb3ab9e, style: 'classic' });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(s.w * 0.55, s.w * 0.55 * 0.22), new THREE.MeshBasicMaterial({ map: signTexture(s.sign, s.sc) }));
    sign.position.set(b.cx, Math.min(s.h - 2, 6.2), cz - s.d / 2 - 0.1);
    sign.rotation.y = Math.PI;
    this.scene.add(sign);
    if (b.type === 'garage') {
      const door = new THREE.Mesh(new THREE.PlaneGeometry(10, 4), new THREE.MeshStandardMaterial({ color: 0x3a3a3a, metalness: 0.6, roughness: 0.4 }));
      door.position.set(b.cx - 8, 2, cz - s.d / 2 - 0.08); door.rotation.y = Math.PI;
      this.scene.add(door);
    }
    if (b.type === 'hospital') {
      const cross = new THREE.MeshBasicMaterial({ color: 0xff3030 });
      const c1 = new THREE.Mesh(new THREE.PlaneGeometry(4, 1.2), cross), c2 = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 4), cross);
      for (const c of [c1, c2]) { c.position.set(b.cx + 14, s.h - 4, cz - s.d / 2 - 0.1); c.rotation.y = Math.PI; this.scene.add(c); }
    }
    this.landmarks[b.type] = {
      block: b,
      spawn: { x: b.cx, z: b.z0 + 3 },
      contact: { x: b.cx + 12, z: b.z0 + WALK_INSET + 1 },
      door: { x: b.cx - 8, z: b.z0 - 3.5 },
    };
    this.mapRects.push({ x: b.cx - s.w / 2, z: cz - s.d / 2, w: s.w, d: s.d, c: b.type === 'hospital' ? '#e8e8e8' : b.type === 'police' ? '#4a6aa0' : '#a07c40' });
  }

  docks(L, R) {
    const rng = this.rng;
    const cols = [0xb5452b, 0x2b6cb5, 0x2b8c4a, 0xc9a227, 0x777777, 0x8c2b8c, 0xd06a1f];
    for (const x of [EDGE + 7, EDGE + 11]) {
      for (let z = -270; z <= 80; z += 7) {
        if (rng() < 0.3) continue;
        const stack = 1 + Math.floor(rng() * 3);
        for (let s = 0; s < stack; s++) {
          const c = cols[Math.floor(rng() * cols.length)];
          L.plain.push(box(2.5, 2.6, 6, x, 1.3 + s * 2.6, z, c));
          for (let k = -2; k <= 2; k++) L.plain.push(box(2.56, 2.3, 0.12, x, 1.3 + s * 2.6, z + k * 1.2, new THREE.Color(c).multiplyScalar(0.8).getHex()));
        }
        this.colliders.add({ minX: x - 1.25, maxX: x + 1.25, minZ: z - 3, maxZ: z + 3, h: stack * 2.6 });
        this.mapRects.push({ x: x - 1.25, z: z - 3, w: 2.5, d: 6, c: '#8a5a3a' });
      }
    }
    L.plain.push(box(60, 0.4, 16, EDGE + 40, -0.2, 150, 0x6b5640));
    for (let z = 143; z <= 157; z += 2) L.plain.push(box(60, 0.05, 0.08, EDGE + 40, 0.01, z, 0x4a3a2a));
    for (const [lx, lz] of [[EDGE + 12, 142], [EDGE + 12, 158], [EDGE + 20, 142], [EDGE + 20, 158]]) {
      L.plain.push(box(1, 24, 1, lx, 12, lz, 0xe0a800));
      this.colliders.add({ minX: lx - 0.5, maxX: lx + 0.5, minZ: lz - 0.5, maxZ: lz + 0.5, h: 24 });
    }
    L.plain.push(box(40, 1.6, 2, EDGE + 26, 24, 150, 0xe0a800));
    L.plain.push(box(9, 2.4, 17, EDGE + 16, 23, 150, 0xe0a800));
    this.landmarks.docks = { spawn: { x: EDGE + 14, z: 150 }, target: { x: EDGE + 15, z: 150 } };
    void R;
  }

  buildTrees() {
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.26, 3.2, 7); trunkGeo.translate(0, 1.6, 0);
    const crown = treeCrownGeo(5);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5b4332, roughness: 1 });
    const leafMat = foliageMaterial();
    const m = new THREE.Object3D(), col = new THREE.Color();
    const make = (list, geo, hue) => {
      const trunk = new THREE.InstancedMesh(trunkGeo, trunkMat, list.length);
      const leaves = new THREE.InstancedMesh(geo, leafMat, list.length);
      list.forEach((t, k) => {
        m.position.set(t.x, 0.15, t.z); m.rotation.set(0, t.r, 0); m.scale.setScalar(t.s); m.updateMatrix();
        trunk.setMatrixAt(k, m.matrix); leaves.setMatrixAt(k, m.matrix);
        col.setHSL(hue + Math.random() * 0.07, 0.42 + Math.random() * 0.15, 0.26 + Math.random() * 0.1);
        leaves.setColorAt(k, col);
      });
      trunk.castShadow = leaves.castShadow = true;
      leaves.receiveShadow = true;
      this.scene.add(trunk, leaves);
    };
    make(this.trees, crown, 0.23);
    make(this.conifers, coniferGeo(), 0.3);
  }

  buildLamps() {
    const poleGeo = new THREE.CylinderGeometry(0.06, 0.1, 5.6, 8); poleGeo.translate(0, 2.8, 0);
    const baseGeo = new THREE.CylinderGeometry(0.16, 0.2, 0.5, 8); baseGeo.translate(0, 0.25, 0);
    const armGeo = new THREE.CylinderGeometry(0.04, 0.04, 1.3, 6); armGeo.rotateX(Math.PI / 2); armGeo.translate(0, 5.5, 0.6);
    const headGeo = new THREE.CylinderGeometry(0.12, 0.3, 0.22, 12); headGeo.translate(0, 5.42, 1.2);
    const bulbGeo = new THREE.CylinderGeometry(0.26, 0.26, 0.04, 12); bulbGeo.translate(0, 5.3, 1.2);
    const binGeo = new THREE.CylinderGeometry(0.28, 0.24, 0.9, 10); binGeo.translate(0, 0.45, 0);
    const metal = new THREE.MeshStandardMaterial({ color: 0x2e3238, metalness: 0.7, roughness: 0.45 });
    const binMat = new THREE.MeshStandardMaterial({ color: 0x2f4a36, roughness: 0.6, metalness: 0.3 });
    this.bulbMat = new THREE.MeshStandardMaterial({ color: 0xfff2d0, emissive: 0xffcf80, emissiveIntensity: 0 });
    this.poolMat = new THREE.MeshBasicMaterial({ map: radialTexture(), color: 0xffb86a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4 });
    const n = this.lamps.length;
    const inst = (geo, mat, cnt = n) => { const im = new THREE.InstancedMesh(geo, mat, cnt); this.scene.add(im); return im; };
    const pole = inst(poleGeo, metal), base = inst(baseGeo, metal), arm = inst(armGeo, metal), head = inst(headGeo, metal), bulb = inst(bulbGeo, this.bulbMat);
    const poolGeo = new THREE.PlaneGeometry(10, 10); poolGeo.rotateX(-Math.PI / 2);
    const pool = inst(poolGeo, this.poolMat);
    pool.renderOrder = 1;
    const bins = inst(binGeo, binMat, Math.ceil(n / 3));
    const m = new THREE.Object3D();
    let bi = 0;
    this.lamps.forEach((l, k) => {
      m.position.set(l.x, 0.15, l.z); m.rotation.set(0, Math.atan2(l.nx, l.nz), 0); m.scale.setScalar(1); m.updateMatrix();
      for (const im of [pole, base, arm, head, bulb]) im.setMatrixAt(k, m.matrix);
      m.position.set(l.x + l.nx * 1.2, 0.165, l.z + l.nz * 1.2); m.rotation.set(0, 0, 0); m.updateMatrix();
      pool.setMatrixAt(k, m.matrix);
      const col = this.colliders.add({ minX: l.x - 0.18, maxX: l.x + 0.18, minZ: l.z - 0.18, maxZ: l.z + 0.18, h: 5.5 });
      this.props.add({
        kind: 'pole', type: 'lamp', x: l.x, z: l.z, col, pivotY: 0.65, len: 5.6, r: 0.09, arm: Math.atan2(l.nx, l.nz),
        move: [[pole, k], [arm, k], [head, k]], hide: [[bulb, k], [pool, k]],
      });
      if (k % 3 === 0 && bi < bins.count) {
        const bx = l.x - l.nz * 1.6, bz = l.z + l.nx * 1.6;
        m.position.set(bx, 0.15, bz); m.updateMatrix();
        const col = this.colliders.add({ minX: bx - 0.26, maxX: bx + 0.26, minZ: bz - 0.26, maxZ: bz + 0.26, h: 1.05 });
        this.props.add({ kind: 'tumble', type: 'bin', x: bx, z: bz, col, cy: 0.45, lieY: 0.28, yaw0: 0, rolls: true, rad: 0.3, move: [[bins, bi]], hide: [] });
        bins.setMatrixAt(bi++, m.matrix);
      }
    });
    bins.count = bi;
    pole.castShadow = head.castShadow = true;
  }

  // park benches: one InstancedMesh so they can be knocked over (props.js)
  buildBenches() {
    const wood = 0x6b4a2e, iron = 0x2a2a2a;
    const geo = mergeGeometries([
      box(1.8, 0.08, 0.5, 0, 0.47, 0, wood),            // seat
      box(1.8, 0.45, 0.08, 0, 0.75, 0.24, wood),        // back
      box(0.08, 0.45, 0.4, -0.7, 0.225, 0, iron),       // legs
      box(0.08, 0.45, 0.4, 0.7, 0.225, 0, iron),
    ]);
    const im = new THREE.InstancedMesh(geo, this.plainMat, this.benches.length);
    im.castShadow = im.receiveShadow = true;
    const m = new THREE.Object3D();
    this.benches.forEach((b, k) => {
      m.position.set(b.x, 0.15, b.z); m.rotation.set(0, b.yaw, 0); m.updateMatrix();
      im.setMatrixAt(k, m.matrix);
      const hw = b.yaw ? 0.3 : 0.95, hd = b.yaw ? 0.95 : 0.3;
      const col = this.colliders.add({ minX: b.x - hw, maxX: b.x + hw, minZ: b.z - hd, maxZ: b.z + hd, h: 1.05 });
      this.props.add({ kind: 'tumble', type: 'bench', x: b.x, z: b.z, col, cy: 0.45, lieY: 0.28, yaw0: b.yaw, rolls: false, rad: 0.6, move: [[im, k]], hide: [] });
    });
    this.scene.add(im);
  }

  buildMarkings() {
    const mk = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const dashes = [], zebras = [], edges = [], stops = [];
    const segLen = CELL - ROAD - 2;
    for (let i = 0; i <= BLOCKS; i++) {
      for (let j = 0; j <= BLOCKS; j++) {
        const n = this.nodePos(i, j);
        if (j < BLOCKS) {
          for (let t = ROAD / 2 + 4; t < CELL - ROAD / 2 - 4; t += 6) dashes.push([n.x, n.z + t + 1.5, 0]);
          for (const s of [-1, 1]) edges.push([n.x + s * (ROAD / 2 - 0.5), n.z + CELL / 2, 0]);
        }
        if (i < BLOCKS) {
          for (let t = ROAD / 2 + 4; t < CELL - ROAD / 2 - 4; t += 6) dashes.push([n.x + t + 1.5, n.z, Math.PI / 2]);
          for (const s of [-1, 1]) edges.push([n.x + CELL / 2, n.z + s * (ROAD / 2 - 0.5), Math.PI / 2]);
        }
        for (const s of [1, -1]) {
          if (this.hasNode(i, j + s)) for (let k = 0; k < 10; k++) zebras.push([n.x - 5.4 + k * 1.2, n.z + s * (ROAD / 2 + 2), 0]);
          if (this.hasNode(i + s, j)) for (let k = 0; k < 10; k++) zebras.push([n.x + s * (ROAD / 2 + 2), n.z - 5.4 + k * 1.2, Math.PI / 2]);
        }
        // stop lines for traffic approaching this node
        for (const d of [{ x: 1, z: 0 }, { x: -1, z: 0 }, { x: 0, z: 1 }, { x: 0, z: -1 }]) {
          if (!this.hasNode(i - d.x, j - d.z)) continue;
          const r = { x: -d.z, z: d.x };
          const o = ROAD / 2 + 4;
          stops.push([n.x - d.x * o + r.x * 3.25, n.z - d.z * o + r.z * 3.25, d.x !== 0 ? 0 : Math.PI / 2]);
        }
      }
    }
    const m = new THREE.Object3D();
    const inst = (geo, mat, list, sz = 1) => {
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach(([x, z, r], k) => { m.position.set(x, 0.012, z); m.rotation.set(0, r, 0); m.scale.set(1, 1, sz); m.updateMatrix(); im.setMatrixAt(k, m.matrix); });
      im.receiveShadow = true;
      this.scene.add(im);
    };
    const flat = (w, d) => { const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2); return g; };
    const white = mk(0xdedede);
    inst(flat(0.22, 3), mk(0xd9b520), dashes);
    inst(flat(0.6, 3), white, zebras);
    inst(flat(0.18, segLen), white, edges);
    inst(flat(0.45, 6), white, stops);
  }

  buildTrafficLights() {
    const poles = [], heads = { ns: [], ew: [] }, signals = [];
    for (let i = 0; i <= BLOCKS; i++) {
      for (let j = 0; j <= BLOCKS; j++) {
        const n = this.nodePos(i, j);
        for (const d of [{ x: 1, z: 0 }, { x: -1, z: 0 }, { x: 0, z: 1 }, { x: 0, z: -1 }]) {
          if (!this.hasNode(i - d.x, j - d.z)) continue;
          if (this.nodeDirs(i, j).length < 3) continue;
          const r = { x: -d.z, z: d.x };
          const o = ROAD / 2 + 0.9;
          const x = n.x - d.x * o + r.x * o, z = n.z - d.z * o + r.z * o;
          const rot = Math.atan2(-d.x, -d.z);
          const axis = d.x !== 0 ? 'ew' : 'ns';
          poles.push([x, z, rot]);
          heads[axis].push([x, z, rot]);
          const col = this.colliders.add({ minX: x - 0.15, maxX: x + 0.15, minZ: z - 0.15, maxZ: z + 0.15, h: 5 });
          signals.push(this.props.add({ kind: 'pole', type: 'signal', x, z, col, pivotY: 0.45, len: 4.9, r: 0.18, axis, hi: heads[axis].length - 1, move: [], hide: [] }));
        }
      }
    }
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.11, 4.4, 8); poleGeo.translate(0, 2.2, 0);
    const headGeo = new THREE.BoxGeometry(0.36, 1.05, 0.28); headGeo.translate(0, 4.55, 0);
    const visorGeo = new THREE.BoxGeometry(0.3, 0.04, 0.16); visorGeo.translate(0, 4.55, 0.2);
    const dark = new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.5, metalness: 0.4 });
    const m = new THREE.Object3D();
    const inst = (geo, mat, list, oy = 0) => {
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach(([x, z, r], k) => { m.position.set(x, 0.15 + oy, z); m.rotation.set(0, r, 0); m.updateMatrix(); im.setMatrixAt(k, m.matrix); });
      this.scene.add(im);
      return im;
    };
    const parts = [inst(poleGeo, dark, poles), inst(headGeo, dark, poles)];
    for (const im of parts) im.castShadow = true;
    for (const oy of [0.33, 0, -0.33]) parts.push(inst(visorGeo, dark, poles, oy + 0.1));
    signals.forEach((p, k) => { for (const im of parts) p.move.push([im, k]); });
    const bulbGeo = new THREE.CircleGeometry(0.11, 14); bulbGeo.translate(0, 4.55, 0.145);
    this.signalMats = {};
    for (const axis of ['ns', 'ew']) {
      this.signalMats[axis] = {};
      [['r', 0xff2a2a, 0.33], ['y', 0xffb31a, 0], ['g', 0x2aff6a, -0.33]].forEach(([k, c, oy]) => {
        const mat = new THREE.MeshStandardMaterial({ color: 0x151515, emissive: c, emissiveIntensity: 0.05 });
        this.signalMats[axis][k] = mat;
        const im = inst(bulbGeo, mat, heads[axis], oy);
        for (const p of signals) if (p.axis === axis) p.hide.push([im, p.hi]);
      });
    }
  }

  buildCurbSpots() {
    for (let i = 0; i <= BLOCKS; i++) {
      for (let j = 0; j <= BLOCKS; j++) {
        const n = this.nodePos(i, j);
        for (let t = ROAD / 2 + 8; t <= CELL - ROAD / 2 - 8; t += 7.5) {
          if (j < BLOCKS) {
            this.curbSpots.push({ x: n.x - 5.6, z: n.z + t, heading: 0 });
            this.curbSpots.push({ x: n.x + 5.6, z: n.z + t, heading: Math.PI });
          }
          if (i < BLOCKS) {
            this.curbSpots.push({ x: n.x + t, z: n.z + 5.6, heading: Math.PI / 2 });
            this.curbSpots.push({ x: n.x + t, z: n.z - 5.6, heading: -Math.PI / 2 });
          }
        }
      }
    }
  }

  drawMap() {
    const S = Math.ceil(WORLD_LIMIT * 2), o = WORLD_LIMIT;
    const c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d');
    g.fillStyle = '#4a6634'; g.fillRect(0, 0, S, S);
    g.fillStyle = '#2f3237'; g.fillRect(o - EDGE, o - EDGE, EDGE * 2, EDGE * 2);
    for (const row of this.blocks) for (const b of row) {
      g.fillStyle = b.type === 'park' ? '#4f8a3a' : b.type === 'lot' ? '#45474c' : '#7a7c78';
      g.fillRect(b.x0 + o, b.z0 + o, BLOCK, BLOCK);
    }
    for (const r of this.mapRects) { g.fillStyle = r.c; g.fillRect(r.x + o, r.z + o, r.w, r.d); }
    g.fillStyle = '#6b5640'; g.fillRect(EDGE + 10 + o, 142 + o, 60, 16);
    this.mapCanvas = c;
  }

  update(dt, night) {
    this.lightClock += dt;
    for (const axis of ['ns', 'ew']) {
      const st = this.lightState(axis), m = this.signalMats[axis];
      m.r.emissiveIntensity = st === 'r' ? 4 : 0.04;
      m.y.emissiveIntensity = st === 'y' ? 4 : 0.04;
      m.g.emissiveIntensity = st === 'g' ? 4 : 0.04;
    }
    this.classicMat.emissiveIntensity = night * 0.6;
    this.glassMat.emissiveIntensity = night * 0.3;
    this.shopMat.emissiveIntensity = 0.1 + night * 0.9;
    this.bulbMat.emissiveIntensity = night * 6;
    this.poolMat.opacity = night * 0.4;
    this.waterNormal.offset.x += dt * 0.004;
    this.waterNormal.offset.y += dt * 0.0025;
  }
}

function R01(rng, a, b) { return a + rng() * (b - a); }
