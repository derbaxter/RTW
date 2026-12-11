import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, mulberry32 } from './util.js';
import { headlightMat, beamMat } from './vehicle.js';

// Physically based sky: single Rayleigh + Mie scattering with ozone absorption, integrated per texel into a
// small lat-long LUT every frame, then sampled by the sky dome and by the reflection environment.
// The sun light, ambient ground bounce and aerial-perspective fog colours come from the same model (in JS)
// so the lit scene, the fog and the sky always agree.

const RE = 6360e3, RA = 6420e3, HR = 8000, HM = 1200, G = 0.76, ALT = 100;
const BR = [5.5e-6, 13.0e-6, 22.4e-6], BM = 5e-6, BO = [0.65e-6, 1.881e-6, 0.085e-6];
const SUN_E = 3.3;        // sun illuminance at the top of the atmosphere (scene units)
const SKY_GAIN = 3.4;     // stands in for multiple scattering, which single scattering misses
const MOON_E = 0.02;
const NIGHT_ZEN = [0.0035, 0.0052, 0.0105];   // starlight + airglow
const NIGHT_HOR = [0.022, 0.017, 0.014];   // sodium light pollution near the horizon

const GLSL_ATMO = /* glsl */`
const float RE = ${RE.toFixed(1)}, RA = ${RA.toFixed(1)}, HR = ${HR.toFixed(1)}, HM = ${HM.toFixed(1)}, G = ${G}, ALT = ${ALT.toFixed(1)};
const vec3 BR = vec3(${BR.map((v) => v.toExponential()).join(',')});
const float BM = ${BM.toExponential()};
const vec3 BO = vec3(${BO.map((v) => v.toExponential()).join(',')});
float hitR(vec3 o, vec3 d) { float b = dot(o, d), c = dot(o, o) - RA * RA, k = b * b - c; return k < 0.0 ? -1.0 : -b + sqrt(k); }
float oz(float h) { return max(0.0, 1.0 - abs(h - 25000.0) / 15000.0); }
vec3 scatter(vec3 d, vec3 s) {
  vec3 o = vec3(0.0, RE + ALT, 0.0);
  float t = hitR(o, d), seg = t / 16.0;
  float odR = 0.0, odM = 0.0, odO = 0.0;
  vec3 sR = vec3(0.0), sM = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    vec3 p = o + d * (float(i) + 0.5) * seg;
    float h = length(p) - RE;
    float hr = exp(-h / HR) * seg, hm = exp(-h / HM) * seg;
    odR += hr; odM += hm; odO += oz(h) * seg;
    float tl = hitR(p, s), sl = tl / 6.0;
    float lR = 0.0, lM = 0.0, lO = 0.0; bool lit = true;
    for (int j = 0; j < 6; j++) {
      vec3 q = p + s * (float(j) + 0.5) * sl;
      float hh = length(q) - RE;
      if (hh < 0.0) { lit = false; break; }
      lR += exp(-hh / HR) * sl; lM += exp(-hh / HM) * sl; lO += oz(hh) * sl;
    }
    if (!lit) continue;
    vec3 a = exp(-(BR * (odR + lR) + BM * 1.1 * (odM + lM) + BO * (odO + lO)));
    sR += a * hr; sM += a * hm;
  }
  float mu = dot(d, s);
  float pR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  float pM = 3.0 / (8.0 * PI) * ((1.0 - G * G) * (1.0 + mu * mu)) / ((2.0 + G * G) * pow(1.0 + G * G - 2.0 * G * mu, 1.5));
  return sR * BR * pR + sM * BM * pM;
}`;

// ---- JS twin of the GLSL model (used for light, fog and ground colours)
const oz = (h) => Math.max(0, 1 - Math.abs(h - 25000) / 15000);
function hitR(ox, oy, oz_, dx, dy, dz) {
  const b = ox * dx + oy * dy + oz_ * dz, c = ox * ox + oy * oy + oz_ * oz_ - RA * RA, k = b * b - c;
  return k < 0 ? -1 : -b + Math.sqrt(k);
}
function scatterJS(d, s, out) {
  const oy = RE + ALT, t = hitR(0, oy, 0, d.x, d.y, d.z), N = 12, seg = t / N;
  let odR = 0, odM = 0, odO = 0;
  const sR = [0, 0, 0], sM = [0, 0, 0];
  for (let i = 0; i < N; i++) {
    const px = d.x * (i + 0.5) * seg, py = oy + d.y * (i + 0.5) * seg, pz = d.z * (i + 0.5) * seg;
    const h = Math.hypot(px, py, pz) - RE;
    const hr = Math.exp(-h / HR) * seg, hm = Math.exp(-h / HM) * seg;
    odR += hr; odM += hm; odO += oz(h) * seg;
    const tl = hitR(px, py, pz, s.x, s.y, s.z), sl = tl / 6;
    let lR = 0, lM = 0, lO = 0, lit = true;
    for (let j = 0; j < 6; j++) {
      const qx = px + s.x * (j + 0.5) * sl, qy = py + s.y * (j + 0.5) * sl, qz = pz + s.z * (j + 0.5) * sl;
      const hh = Math.hypot(qx, qy, qz) - RE;
      if (hh < 0) { lit = false; break; }
      lR += Math.exp(-hh / HR) * sl; lM += Math.exp(-hh / HM) * sl; lO += oz(hh) * sl;
    }
    if (!lit) continue;
    for (let k = 0; k < 3; k++) {
      const a = Math.exp(-(BR[k] * (odR + lR) + BM * 1.1 * (odM + lM) + BO[k] * (odO + lO)));
      sR[k] += a * hr; sM[k] += a * hm;
    }
  }
  const mu = d.x * s.x + d.y * s.y + d.z * s.z;
  const pR = (3 / (16 * Math.PI)) * (1 + mu * mu);
  const pM = ((3 / (8 * Math.PI)) * ((1 - G * G) * (1 + mu * mu))) / ((2 + G * G) * Math.pow(1 + G * G - 2 * G * mu, 1.5));
  return out.setRGB(sR[0] * BR[0] * pR + sM[0] * BM * pM, sR[1] * BR[1] * pR + sM[1] * BM * pM, sR[2] * BR[2] * pR + sM[2] * BM * pM);
}
// sunlight transmittance from the viewer towards direction s
function transmittance(s, out) {
  if (s.y < -0.03) return out.setRGB(0, 0, 0);
  const oy = RE + ALT, dy = Math.max(s.y, 0), l = Math.hypot(s.x, dy, s.z);
  const dx = s.x / l, dyn = dy / l, dz = s.z / l;
  const t = hitR(0, oy, 0, dx, dyn, dz), N = 24, seg = t / N;
  let R = 0, M = 0, O = 0;
  for (let i = 0; i < N; i++) {
    const px = dx * (i + 0.5) * seg, py = oy + dyn * (i + 0.5) * seg, pz = dz * (i + 0.5) * seg;
    const h = Math.hypot(px, py, pz) - RE;
    R += Math.exp(-h / HR) * seg; M += Math.exp(-h / HM) * seg; O += oz(h) * seg;
  }
  // fade out as the sun's disc sinks below the horizon
  const k = clamp((s.y + 0.03) / 0.04, 0, 1);
  return out.setRGB(
    Math.exp(-(BR[0] * R + BM * 1.1 * M + BO[0] * O)) * k,
    Math.exp(-(BR[1] * R + BM * 1.1 * M + BO[1] * O)) * k,
    Math.exp(-(BR[2] * R + BM * 1.1 * M + BO[2] * O)) * k);
}

const FS_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const LUT_FRAG = /* glsl */`
uniform vec3 sunDir; uniform vec3 moonDir; uniform float sunE; uniform float moonE;
uniform vec3 nightZen; uniform vec3 nightHor;
varying vec2 vUv;
${GLSL_ATMO}
void main() {
  float phi = vUv.x * 2.0 * PI, el = vUv.y * vUv.y * 0.5 * PI;
  vec3 d = vec3(cos(el) * sin(phi), sin(el), cos(el) * cos(phi));
  vec3 c = scatter(d, sunDir) * sunE;
  if (moonE > 0.0) c += scatter(d, moonDir) * moonE;
  c += mix(nightHor, nightZen, sqrt(vUv.y));
  gl_FragColor = vec4(c, 1.0);
}`;

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const SKY_FRAG = /* glsl */`
uniform sampler2D lut;
uniform vec3 sunDir; uniform vec3 moonDir; uniform vec3 sunLight; uniform vec3 zenith; uniform vec3 ground;
uniform float night; uniform float time; uniform float clouds; uniform float discs;
varying vec3 vDir;
#define PI 3.141592653589793
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return v; }
vec3 skyLUT(vec3 d) {
  float u = atan(d.x, d.z) / (2.0 * PI);
  float v = sqrt(clamp(asin(clamp(d.y, 0.0, 1.0)) / (0.5 * PI), 0.0, 1.0));
  return texture2D(lut, vec2(fract(u), clamp(v, 0.004, 0.996))).rgb;
}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 c = skyLUT(d);
  float mu = dot(d, sunDir);
  // sun and moon discs (left out of the reflection environment)
  c += sunLight * 60.0 * smoothstep(0.99994, 0.99997, mu) * discs;
  float md = dot(d, moonDir);
  c += vec3(0.9, 0.93, 1.0) * (smoothstep(0.99985, 0.99992, md) * 0.35 + pow(max(md, 0.0), 400.0) * 0.01) * night * discs;
  if (h > 0.0 && clouds > 0.0) {
    vec2 uv = d.xz / (h + 0.08) * 0.75 + vec2(time * 0.004, time * 0.0015);
    vec2 w = vec2(fbm(uv * 0.7), fbm(uv * 0.7 + 5.2));
    float n = fbm(uv * 1.5 + w * 0.6);
    float cov = smoothstep(0.48, 0.8, n);
    float horizonFade = smoothstep(0.0, 0.22, h);
    if (cov > 0.0) {
      // light reaching the cloud: march a little towards the sun for self-shadowing
      vec2 toSun = normalize(sunDir.xz + 1e-4) * 0.08;
      float n2 = fbm((uv + toSun) * 1.5 + w * 0.6);
      float shade = clamp(1.0 - (n2 - n) * 6.0, 0.25, 1.25);
      float silver = pow(max(mu, 0.0), 10.0) * 2.0;
      vec3 lit = sunLight * (0.22 * shade + 0.12 * silver) + zenith * 2.4;
      vec3 base = zenith * 1.4 + sunLight * 0.05;
      vec3 cc = mix(base, lit, smoothstep(0.0, 0.6, cov));
      cc = mix(cc, c, 1.0 - horizonFade);   // distant clouds dissolve into the haze
      c = mix(c, cc, cov * 0.9 * horizonFade);
    }
  }
  if (h < 0.0) c = mix(c, ground, smoothstep(0.0, 0.04, -h));
  gl_FragColor = vec4(c, 1.0);
}`;

export class Sky {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.time = 9.5;
    this.night = 0;
    this.exposure = 1;

    // light bounced between sunlit facades and the street: the reflection environment can't see the city
    // around the player, so this fill stands in for that inter-reflection
    this.bounce = new THREE.HemisphereLight(0xffffff, 0xffffff, 0);
    scene.add(this.bounce);
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -80; sc.right = 80; sc.top = 80; sc.bottom = -80; sc.near = 10; sc.far = 450;
    sun.shadow.bias = -0.0002;
    sun.shadow.normalBias = 0.04;
    sun.shadow.radius = 2;
    scene.add(sun, sun.target);
    this.sun = sun;

    // ---- sky LUT
    this.lutRT = new THREE.WebGLRenderTarget(256, 96, { type: THREE.HalfFloatType, depthBuffer: false });
    this.lutRT.texture.wrapS = THREE.RepeatWrapping;
    this.lutU = {
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, moonDir: { value: new THREE.Vector3(0, 1, 0) },
      sunE: { value: SUN_E * SKY_GAIN }, moonE: { value: 0 },
      nightZen: { value: new THREE.Vector3(...NIGHT_ZEN) }, nightHor: { value: new THREE.Vector3(...NIGHT_HOR) },
    };
    this.lutMat = new THREE.ShaderMaterial({ uniforms: this.lutU, vertexShader: FS_VERT, fragmentShader: LUT_FRAG, depthTest: false, depthWrite: false });
    this.lutMat.defines = { PI: '3.141592653589793' };
    this.lutScene = new THREE.Scene();
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.lutMat);
    quad.frustumCulled = false;
    this.lutScene.add(quad);
    this.lutCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.uniforms = {
      lut: { value: this.lutRT.texture },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, moonDir: { value: new THREE.Vector3(0, 1, 0) },
      sunLight: { value: new THREE.Color() }, zenith: { value: new THREE.Color() }, ground: { value: new THREE.Color() },
      night: { value: 0 }, time: { value: 0 }, clouds: { value: 1 }, discs: { value: 1 },
    };
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 24), mat);
    dome.frustumCulled = false;
    dome.renderOrder = -1;
    this.dome = dome;
    scene.add(dome);

    // ---- reflection environment: the sky (without sun/moon discs) plus a ring of distant buildings,
    // so glass and paint reflect a skyline instead of open sky
    this.envScene = new THREE.Scene();
    const envMat = mat.clone();
    envMat.uniforms = { ...this.uniforms, discs: { value: 0 } };
    this.envDome = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), envMat);
    this.envScene.add(this.envDome);
    this.skylineMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide });
    this.envScene.add(new THREE.Mesh(skylineGeometry(), this.skylineMat));
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;
    this.envT = 0;
    this.envSnap = null;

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

    // fog is applied in post-processing (see post.js) from these values
    scene.fog = null;
    this.fog = {
      sun: new THREE.Color(), away: new THREE.Color(), light: new THREE.Color(),
      density: 0.0011, falloff: 1 / 140,
    };
    this.sunDir = new THREE.Vector3();
    this.realSun = new THREE.Vector3();
    this._t = new THREE.Color(); this._c = new THREE.Color(); this._v = new THREE.Vector3();
  }

  updateEnv() {
    const old = this.envRT;
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 500);
    this.scene.environment = this.envRT.texture;
    if (old) old.dispose();
  }

  // sky radiance in a direction (sun + moon + night glow), matching the LUT
  radiance(d, out) {
    const U = this.lutU;
    scatterJS(d, U.sunDir.value, out).multiplyScalar(U.sunE.value);
    if (U.moonE.value > 0) out.add(scatterJS(d, U.moonDir.value, this._c).multiplyScalar(U.moonE.value));
    const v = Math.sqrt(clamp(Math.asin(clamp(d.y, 0, 1)) / (Math.PI / 2), 0, 1)), k = Math.sqrt(v);
    out.r += NIGHT_HOR[0] + (NIGHT_ZEN[0] - NIGHT_HOR[0]) * k;
    out.g += NIGHT_HOR[1] + (NIGHT_ZEN[1] - NIGHT_HOR[1]) * k;
    out.b += NIGHT_HOR[2] + (NIGHT_ZEN[2] - NIGHT_HOR[2]) * k;
    return out;
  }

  update(dt, center, camPos) {
    this.time = (this.time + dt / 60) % 24;
    const U = this.uniforms;
    U.time.value += dt;

    const ang = ((this.time - 6) / 12) * Math.PI;
    const elev = Math.sin(ang);
    const realSun = this.realSun.set(Math.cos(ang) * 0.8, elev, 0.45).normalize();
    const moon = U.moonDir.value.set(-0.4, 0.75, -0.5).normalize();
    this.night = clamp((0.1 - realSun.y) / 0.26, 0, 1);
    const night = this.night;
    U.night.value = night;
    U.sunDir.value.copy(realSun);
    this.lutU.sunDir.value.copy(realSun);
    this.lutU.moonDir.value.copy(moon);
    this.lutU.moonE.value = MOON_E * SKY_GAIN * night;

    // sunlight at the ground
    const T = transmittance(realSun, this._t);
    U.sunLight.value.copy(T).multiplyScalar(SUN_E);
    this.radiance(this._v.set(0, 1, 0), U.zenith.value);

    // sky LUT (tiny: 256x96)
    const r = this.renderer, prev = r.getRenderTarget();
    r.setRenderTarget(this.lutRT);
    r.render(this.lutScene, this.lutCam);
    r.setRenderTarget(prev);

    // key light: the sun while it is up, otherwise the moon
    const sunI = SUN_E * Math.max(T.r, T.g, T.b);
    const moonI = 0.45 * night;
    if (realSun.y > -0.01 && sunI > moonI) {
      this.sunDir.set(realSun.x, Math.max(realSun.y, 0.1), realSun.z).normalize();
      this.sun.intensity = sunI;
      this.sun.color.copy(T).multiplyScalar(1 / Math.max(T.r, T.g, T.b, 1e-4));
    } else {
      this.sunDir.copy(moon);
      this.sun.intensity = moonI;
      this.sun.color.setHex(0xa9bde8);
    }
    const cx = Math.round(center.x), cz = Math.round(center.z);
    this.sun.position.set(cx + this.sunDir.x * 200, this.sunDir.y * 200, cz + this.sunDir.z * 200);
    this.sun.target.position.set(cx, 0, cz);
    this.dome.position.copy(camPos);
    this.stars.position.copy(camPos);
    this.starMat.opacity = clamp(night * 1.3 - 0.3, 0, 1);

    // ground seen below the horizon (and bounce light in the environment): a grey, sun- and sky-lit surface
    const sunY = Math.max(realSun.y, 0);
    U.ground.value.copy(U.sunLight.value).multiplyScalar(sunY / Math.PI).add(this._c.copy(U.zenith.value).multiplyScalar(1.3)).multiplyScalar(0.16);
    if (realSun.y > -0.01 && sunI > moonI) {
      this.bounce.color.copy(this.sun.color).lerp(this._c.setRGB(0.75, 0.82, 1), 0.35);
      this.bounce.groundColor.copy(this.sun.color).multiplyScalar(0.8);
      this.bounce.intensity = sunI * Math.min(1, sunY * 3) * 0.16;
    } else {
      // night: street lights bounce sodium-orange light off the pavement, the sky glows dull blue
      this.bounce.color.setRGB(0.42, 0.48, 0.66);
      this.bounce.groundColor.setRGB(1.0, 0.68, 0.42);
      this.bounce.intensity = 0.2 * night;
    }

    // aerial perspective colours: the horizon towards and away from the sun
    const F = this.fog;
    const hx = realSun.x, hz = realSun.z, hl = Math.hypot(hx, hz) || 1;
    this.radiance(this._v.set((hx / hl) * 0.995, 0.03, (hz / hl) * 0.995).normalize(), F.sun);
    this.radiance(this._v.set((-hx / hl) * 0.995, 0.03, (-hz / hl) * 0.995).normalize(), F.away);
    F.light.copy(U.sunLight.value);
    // distant buildings in the reflections: lit like the ground, hazed towards the horizon colour
    this.skylineMat.color.copy(U.ground.value).multiplyScalar(1.6).add(this._c.setRGB(0.012, 0.008, 0.005).multiplyScalar(night))
      .lerp(this._c.copy(F.sun).add(F.away).multiplyScalar(0.5), 0.5);
    F.density = 0.0011 + night * 0.0004;

    // exposure: partial adaptation to the scene's light level (eyes adjust, but night still reads as night)
    const key = U.zenith.value.r * 0.2126 + U.zenith.value.g * 0.7152 + U.zenith.value.b * 0.0722
      + (U.sunLight.value.g * sunY) * 0.08 + this.sun.intensity * 0.004 * night;
    this.exposure = clamp(Math.pow(0.32 / Math.max(key, 1e-4), 0.62), 0.85, 5 - night * 2.9);

    this.scene.environmentIntensity = 1;
    headlightMat.emissiveIntensity = 0.6 + night * 4;
    beamMat.opacity = night * 0.45;

    // Rebuilding the reflection map costs a hitch, so only do it when the sky has visibly changed.
    this.envT += dt;
    const z = U.zenith.value, gr = U.ground.value;
    const snap = [z.r * 10, z.g * 10, z.b * 10, F.sun.r * 10, F.sun.g * 10, F.sun.b * 10, gr.r * 10, gr.g * 10, gr.b * 10, realSun.y, night];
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

// a ring of boxes around the origin, seen from the reflection probe as a distant skyline
function skylineGeometry() {
  const rng = mulberry32(77), parts = [];
  // a continuous low band so no gaps of bright sky show in reflections near the horizon
  const band = new THREE.CylinderGeometry(78, 78, 9, 48, 1, true);
  band.translate(0, 2.5, 0);
  band.setAttribute('color', new THREE.Float32BufferAttribute(new Array(band.attributes.position.count * 3).fill(0.85), 3));
  parts.push(band);
  for (let i = 0; i < 70; i++) {
    const a = (i / 70) * Math.PI * 2 + rng() * 0.05;
    const r = 70 + rng() * 20, w = 6 + rng() * 9, h = 4 + rng() * rng() * 38;
    const g = new THREE.BoxGeometry(w, h, w);
    g.rotateY(a);
    g.translate(Math.sin(a) * r, h / 2 - 2, Math.cos(a) * r);
    const k = 0.7 + rng() * 0.6, n = g.attributes.position.count;
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(n * 3).fill(k), 3));
    parts.push(g);
  }
  return mergeGeometries(parts);
}
