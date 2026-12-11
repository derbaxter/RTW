import * as THREE from 'three';
import { clamp } from './util.js';
import { headlightMat, beamMat } from './vehicle.js';

// hour -> values
const KEYS = [
  { h: 0, top: 0x060b1a, hor: 0x1a2340, sun: 0, sunC: 0xffffff, hemi: 0.35, night: 1 },
  { h: 5, top: 0x0b1430, hor: 0x2a2c4a, sun: 0, sunC: 0xffb070, hemi: 0.35, night: 1 },
  { h: 6.2, top: 0x34507f, hor: 0xff9e6b, sun: 0.5, sunC: 0xffa060, hemi: 0.35, night: 0.55 },
  { h: 7.5, top: 0x3f7fcf, hor: 0xc8dcef, sun: 2.4, sunC: 0xffe2b8, hemi: 0.45, night: 0 },
  { h: 12, top: 0x2f78d0, hor: 0xcfe3f5, sun: 3.0, sunC: 0xfff6ea, hemi: 0.5, night: 0 },
  { h: 17, top: 0x4374b8, hor: 0xf2d2a8, sun: 2.5, sunC: 0xffe0b0, hemi: 0.45, night: 0 },
  { h: 18.4, top: 0x2e3f72, hor: 0xff8a5c, sun: 0.9, sunC: 0xff8a50, hemi: 0.35, night: 0.35 },
  { h: 19.4, top: 0x121a3a, hor: 0x3a3050, sun: 0, sunC: 0xff8a50, hemi: 0.3, night: 0.9 },
  { h: 21, top: 0x060b1a, hor: 0x1a2340, sun: 0, sunC: 0xffffff, hemi: 0.35, night: 1 },
  { h: 24, top: 0x060b1a, hor: 0x1a2340, sun: 0, sunC: 0xffffff, hemi: 0.35, night: 1 },
];

const cA = new THREE.Color(), cB = new THREE.Color();
function lerpColor(a, b, t, out) { cA.setHex(a); cB.setHex(b); return out.copy(cA).lerp(cB, t); }

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const SKY_FRAG = /* glsl */`
uniform vec3 top; uniform vec3 hor; uniform vec3 ground;
uniform vec3 sunDir; uniform vec3 sunColor; uniform vec3 moonDir;
uniform float night; uniform float time; uniform float clouds;
varying vec3 vDir;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 c = mix(hor, top, pow(clamp(h, 0.0, 1.0), 0.5));
  float sd = max(dot(d, sunDir), 0.0);
  float day = 1.0 - night;
  c += sunColor * (pow(sd, 6.0) * 0.18 + pow(sd, 64.0) * 0.4) * day;
  c += sunColor * smoothstep(0.9993, 0.9997, sd) * 6.0 * step(0.0, sunDir.y);
  float md = max(dot(d, moonDir), 0.0);
  c += vec3(0.85, 0.9, 1.0) * (smoothstep(0.9994, 0.9996, md) * 1.6 + pow(md, 200.0) * 0.25) * night;
  if (h > 0.0 && clouds > 0.0) {
    vec2 uv = d.xz / (h + 0.12) * 0.9 + vec2(time * 0.004, time * 0.0015);
    float n = fbm(uv * 1.6);
    float cl = smoothstep(0.5, 0.78, n) * smoothstep(0.0, 0.2, h) * clouds;
    vec3 lit = mix(vec3(1.0), sunColor, 0.35) * (0.55 + 0.6 * day) + pow(sd, 8.0) * sunColor * 0.4 * day;
    vec3 cc = mix(hor * 0.6, lit, 0.5 + 0.5 * day);
    cc = mix(cc, vec3(0.08, 0.1, 0.16), night * 0.8);
    c = mix(c, cc, cl * 0.85);
  }
  if (h < 0.0) c = mix(hor, ground, clamp(-h * 6.0, 0.0, 1.0));
  gl_FragColor = vec4(c, 1.0);
}`;

export class Sky {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.time = 9.5;
    this.night = 0;
    this.hemi = new THREE.HemisphereLight(0xdfe8f5, 0x6a5a45, 0.5);
    scene.add(this.hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -80; sc.right = 80; sc.top = 80; sc.bottom = -80; sc.near = 10; sc.far = 450;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.05;
    scene.add(sun, sun.target);
    this.sun = sun;

    this.uniforms = {
      top: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, ground: { value: new THREE.Color(0x3a3d40) },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, moonDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color() },
      night: { value: 0 }, time: { value: 0 }, clouds: { value: 1 },
    };
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 24), mat);
    dome.frustumCulled = false;
    dome.renderOrder = -1;
    this.dome = dome;
    scene.add(dome);

    // environment for reflections: render the sky (without clouds' detail cost) into a PMREM
    this.envScene = new THREE.Scene();
    this.envDome = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), mat);
    this.envScene.add(this.envDome);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;
    this.envT = 0;          // seconds since the reflection map was last rebuilt
    this.envSnap = null;    // sky state it was built from

    const starGeo = new THREE.BufferGeometry();
    const pts = [];
    for (let i = 0; i < 1800; i++) {
      const u = Math.random() * Math.PI * 2, v = Math.random() * 0.92 + 0.06;
      const r = 1400;
      pts.push(Math.cos(u) * Math.sqrt(1 - v * v) * r, v * r, Math.sin(u) * Math.sqrt(1 - v * v) * r);
    }
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.stars.frustumCulled = false;
    scene.add(this.stars);

    scene.fog = new THREE.Fog(0xcfe3f5, 160, 640);
    this.sunDir = new THREE.Vector3();
  }

  sample() {
    const h = this.time;
    let a = KEYS[0], b = KEYS[1];
    for (let i = 0; i < KEYS.length - 1; i++) if (h >= KEYS[i].h && h <= KEYS[i + 1].h) { a = KEYS[i]; b = KEYS[i + 1]; break; }
    return { a, b, t: (h - a.h) / (b.h - a.h || 1) };
  }

  updateEnv() {
    const old = this.envRT;
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 500);
    this.scene.environment = this.envRT.texture;
    if (old) old.dispose();
  }

  update(dt, center, camPos) {
    this.time = (this.time + dt / 60) % 24;
    const { a, b, t } = this.sample();
    const lerp = (x, y) => x + (y - x) * t;
    const U = this.uniforms;
    lerpColor(a.top, b.top, t, U.top.value);
    lerpColor(a.hor, b.hor, t, U.hor.value);
    this.scene.fog.color.copy(U.hor.value);
    this.night = lerp(a.night, b.night);
    U.night.value = this.night;
    U.time.value += dt;
    this.hemi.intensity = lerp(a.hemi, b.hemi);
    this.hemi.color.setHex(0xdfe8f5).lerp(cB.setHex(0x7a8cc0), this.night);
    U.ground.value.setHex(0x45474a).multiplyScalar(1 - this.night * 0.8);

    const ang = ((this.time - 6) / 12) * Math.PI;
    const elev = Math.sin(ang);
    const sunI = lerp(a.sun, b.sun);
    const moonI = this.night * 0.7;
    const realSun = new THREE.Vector3(Math.cos(ang) * 0.8, elev, 0.45).normalize();
    U.sunDir.value.copy(realSun);
    U.moonDir.value.set(-0.4, 0.75, -0.5).normalize();
    lerpColor(a.sunC, b.sunC, t, U.sunColor.value);
    if (elev > 0.02 && sunI >= moonI) {
      this.sunDir.set(realSun.x, Math.max(realSun.y, 0.12), realSun.z).normalize();
      this.sun.intensity = sunI;
      this.sun.color.copy(U.sunColor.value);
    } else {
      this.sunDir.copy(U.moonDir.value);
      this.sun.intensity = moonI;
      this.sun.color.setHex(0x8fa6d9);
    }
    const cx = Math.round(center.x), cz = Math.round(center.z);
    this.sun.position.set(cx + this.sunDir.x * 200, this.sunDir.y * 200, cz + this.sunDir.z * 200);
    this.sun.target.position.set(cx, 0, cz);
    this.dome.position.copy(camPos);
    this.stars.position.copy(camPos);
    this.starMat.opacity = clamp(this.night * 1.2 - 0.2, 0, 1);
    this.scene.fog.near = 160 - this.night * 60;
    this.scene.fog.far = 640 - this.night * 220;
    this.scene.environmentIntensity = 0.5 + (1 - this.night) * 0.35;
    headlightMat.emissiveIntensity = 0.6 + this.night * 4;
    beamMat.opacity = this.night * 0.45;

    // Rebuilding the reflection map costs a noticeable hitch, so only do it when the sky has
    // visibly changed (dawn/dusk), or every minute at most otherwise.
    this.envT += dt;
    const snap = [U.top.value.r, U.top.value.g, U.top.value.b, U.hor.value.r, U.hor.value.g, U.hor.value.b,
      U.sunColor.value.r, U.sunColor.value.g, U.sunColor.value.b, U.sunDir.value.y, this.night];
    let diff = Infinity;
    if (this.envSnap) { diff = 0; for (let i = 0; i < snap.length; i++) diff += Math.abs(snap[i] - this.envSnap[i]); }
    if (!this.envRT || (this.envT > 4 && diff > 0.12) || (this.envT > 60 && diff > 0.01)) {
      this.envT = 0;
      this.envSnap = snap;
      this.updateEnv();
    }
  }

  clockString() {
    const h = Math.floor(this.time), m = Math.floor((this.time - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
}
