// Post-processing for the realistic look, in one full-screen pass after bloom: ambient occlusion, aerial
// perspective (height fog lit by the sky model), lens effects, tone mapping and grading.
// Nothing here re-renders the scene: AO and fog read the depth buffer of the main render pass, so draw calls
// stay where the performance pass left them.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

const AO_MAX_WIDTH = 900;   // AO is soft; past this it only costs GPU time

const VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const FRAG = /* glsl */`
uniform sampler2D tDiffuse;
uniform highp sampler2D tDepth;
uniform sampler2D tAO;
uniform sampler2D tBloom;
uniform float bloomOn;
uniform float aoOn;
uniform float aoStrength;
uniform float debugAO;
uniform mat4 projInv;
uniform mat4 camWorld;
uniform vec3 camPos;
uniform vec3 fogSun;
uniform vec3 fogAway;
uniform vec3 fogLight;
uniform vec3 sunDir;
uniform float density;
uniform float falloff;
uniform vec2 resolution;
uniform float time;
uniform float grain;
uniform float vignette;
uniform float aberration;
uniform float saturation;
uniform float contrast;
uniform vec3 lift;
uniform vec3 gain;
#include <tonemapping_pars_fragment>
varying vec2 vUv;
float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main() {
  vec2 c = vUv - 0.5;
  // slight lateral chromatic aberration towards the corners, as from a real lens
  vec2 off = c * dot(c, c) * aberration;
  vec3 col = vec3(texture2D(tDiffuse, vUv - off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv + off).b);
  float d = texture2D(tDepth, vUv).x;
  if (d < 1.0) {   // the sky has its own atmosphere
    vec4 v = projInv * vec4(vec3(vUv, d) * 2.0 - 1.0, 1.0);
    v /= v.w;
    vec3 wp = (camWorld * vec4(v.xyz, 1.0)).xyz;
    vec3 ray = wp - camPos;
    float dist = length(ray);
    vec3 dir = ray / max(dist, 1e-4);
    if (aoOn > 0.5) {
      float ao = texture2D(tAO, vUv).r;
      // fade AO out in the distance, where its radius is sub-pixel and only adds noise
      ao = mix(1.0, ao, aoStrength * (1.0 - smoothstep(60.0, 160.0, dist)));
      col *= ao;
      if (debugAO > 0.5) col = vec3(ao * ao * 0.3);
    }
    // exponential height fog, integrated analytically along the view ray
    float y0 = max(camPos.y, 0.0), y1 = max(wp.y, 0.0);
    float e0 = exp(-falloff * y0), e1 = exp(-falloff * y1);
    float dy = y1 - y0;
    float od = abs(dy) > 0.05 ? density * dist * (e0 - e1) / (falloff * dy) : density * dist * e0;
    vec3 ext = exp(-od * vec3(0.9, 1.0, 1.1));      // blue scatters out first
    float az = dot(normalize(dir.xz + 1e-5), normalize(sunDir.xz + 1e-5)) * 0.5 + 0.5;
    float mu = dot(dir, sunDir);
    float g = 0.72;
    float hg = (1.0 - g * g) / (4.0 * 3.14159 * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
    vec3 inscatter = mix(fogAway, fogSun, az * az * az) + fogLight * hg * 0.05;
    col = col * ext + inscatter * (1.0 - ext);
  }
  if (bloomOn > 0.5) col += texture2D(tBloom, vUv).rgb;
  col = AgXToneMapping(col);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3(l), col, saturation), 0.0);
  col = sRGBTransferOETF(vec4(col, 1.0)).rgb;
  // gentle S-curve, then split toning (cool shadows, warm highlights)
  col = mix(col, col * col * (3.0 - 2.0 * col), contrast);
  float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col += lift * (1.0 - L) * (1.0 - L) + gain * L * L;
  // natural optical vignette
  float r = length(c * vec2(resolution.x / resolution.y, 1.0));
  col *= mix(1.0, 1.0 - smoothstep(0.35, 1.1, r), vignette);
  // fine film grain, stronger in the shadows
  float n = hash(gl_FragCoord.xy + fract(time * 13.37) * 413.0) - 0.5;
  col += n * grain * (1.15 - L);
  gl_FragColor = vec4(col, 1.0);
}`;

export class LookPass extends Pass {
  constructor(scene, camera, sky, bloom, width, height) {
    super();
    this.camera = camera;
    this.sky = sky;
    // the bloom pass is driven from here (not added to the composer) so its result is added in this shader
    // instead of being blended back into the multisampled scene buffer, which would force a second resolve
    this.bloom = bloom;
    this.aoEnabled = true;
    this.uniforms = {
      tDiffuse: { value: null }, tDepth: { value: null }, tAO: { value: null }, tBloom: { value: null }, bloomOn: { value: 0 },
      aoOn: { value: 1 }, aoStrength: { value: 0.9 }, debugAO: { value: 0 },
      projInv: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() }, camPos: { value: new THREE.Vector3() },
      fogSun: { value: new THREE.Color() }, fogAway: { value: new THREE.Color() }, fogLight: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3() }, density: { value: 0.001 }, falloff: { value: 1 / 140 },
      toneMappingExposure: { value: 1 }, resolution: { value: new THREE.Vector2(1, 1) },
      time: { value: 0 }, grain: { value: 0.035 }, vignette: { value: 0.32 }, aberration: { value: 0.006 },
      saturation: { value: 1.08 }, contrast: { value: 0.22 },
      lift: { value: new THREE.Vector3(0.002, 0.0, 0.006) }, gain: { value: new THREE.Vector3(0.012, 0.004, -0.01) },
    };
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG,
      depthTest: false, depthWrite: false, toneMapped: false,
    }));

    // GTAO at reduced resolution, normals reconstructed from depth (no normal pre-pass)
    const [aw, ah] = this.aoSize(width, height);
    this.gtao = new GTAOPass(scene, camera, aw, ah);
    this.gtao.output = GTAOPass.OUTPUT.Off;
    this.gtao._renderGBuffer = false;
    this.gtao.normalRenderTarget.dispose();
    for (const m of [this.gtao.gtaoMaterial, this.gtao.pdMaterial]) {
      m.defines.NORMAL_VECTOR_TYPE = 0;
      m.defines.DEPTH_SWIZZLING = 'x';
      m.uniforms.tNormal.value = null;
      m.needsUpdate = true;
    }
    this.gtao.gtaoMaterial.defines.SAMPLES = 8;
    this.gtao.updateGtaoMaterial({ radius: 2.5, distanceExponent: 1.5, thickness: 2.5, scale: 2, distanceFallOff: 1 });
    this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, rings: 2, samples: 8 });
    this.uniforms.tAO.value = this.gtao.pdRenderTarget.texture;
  }

  aoSize(w, h) {
    const k = Math.min(0.5, AO_MAX_WIDTH / Math.max(1, w));
    return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
  }

  setSize(w, h) {
    this.uniforms.resolution.value.set(w, h);
    // UnrealBloomPass starts at half the size it is given: quarter resolution overall
    this.bloom.setSize(Math.max(2, Math.round(w / 2)), Math.max(2, Math.round(h / 2)));
    const [aw, ah] = this.aoSize(w, h);
    this.gtao.setSize(aw, ah);
  }

  render(renderer, writeBuffer, readBuffer) {
    const U = this.uniforms, cam = this.camera, sky = this.sky;
    const depth = readBuffer.depthTexture;
    if (this.aoEnabled) {
      this.gtao.gtaoMaterial.uniforms.tDepth.value = depth;
      this.gtao.pdMaterial.uniforms.tDepth.value = depth;
      this.gtao.render(renderer, null, readBuffer);
    }
    U.aoOn.value = this.aoEnabled ? 1 : 0;
    U.bloomOn.value = this.bloom.enabled ? 1 : 0;
    if (this.bloom.enabled) U.tBloom.value = this.renderBloom(renderer, readBuffer.texture);
    U.tDiffuse.value = readBuffer.texture;
    U.tDepth.value = depth;
    U.projInv.value.copy(cam.projectionMatrixInverse);
    U.camWorld.value.copy(cam.matrixWorld);
    U.camPos.value.setFromMatrixPosition(cam.matrixWorld);
    U.fogSun.value.copy(sky.fog.sun);
    U.fogAway.value.copy(sky.fog.away);
    U.fogLight.value.copy(sky.fog.light);
    U.sunDir.value.copy(sky.realSun);
    U.density.value = sky.fog.density;
    U.falloff.value = sky.fog.falloff;
    U.toneMappingExposure.value = renderer.toneMappingExposure;
    U.time.value = performance.now() / 1000;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  // UnrealBloomPass.render without its final blend onto the input
  renderBloom(renderer, input) {
    const b = this.bloom;
    const oldClear = renderer.getClearColor(new THREE.Color()), oldAlpha = renderer.getClearAlpha(), oldAuto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setClearColor(b.clearColor, 0);
    b.highPassUniforms.tDiffuse.value = input;
    b.highPassUniforms.luminosityThreshold.value = b.threshold;
    b.fsQuad.material = b.materialHighPassFilter;
    renderer.setRenderTarget(b.renderTargetBright);
    renderer.clear();
    b.fsQuad.render(renderer);
    let src = b.renderTargetBright;
    for (let i = 0; i < b.nMips; i++) {
      const m = b.separableBlurMaterials[i];
      b.fsQuad.material = m;
      m.uniforms.colorTexture.value = src.texture;
      m.uniforms.direction.value = b.constructor.BlurDirectionX;
      renderer.setRenderTarget(b.renderTargetsHorizontal[i]); renderer.clear(); b.fsQuad.render(renderer);
      m.uniforms.colorTexture.value = b.renderTargetsHorizontal[i].texture;
      m.uniforms.direction.value = b.constructor.BlurDirectionY;
      renderer.setRenderTarget(b.renderTargetsVertical[i]); renderer.clear(); b.fsQuad.render(renderer);
      src = b.renderTargetsVertical[i];
    }
    b.fsQuad.material = b.compositeMaterial;
    b.compositeMaterial.uniforms.bloomStrength.value = b.strength;
    b.compositeMaterial.uniforms.bloomRadius.value = b.radius;
    b.compositeMaterial.uniforms.bloomTintColors.value = b.bloomTintColors;
    renderer.setRenderTarget(b.renderTargetsHorizontal[0]); renderer.clear(); b.fsQuad.render(renderer);
    renderer.setClearColor(oldClear, oldAlpha);
    renderer.autoClear = oldAuto;
    return b.renderTargetsHorizontal[0].texture;
  }

  dispose() { this.gtao.dispose(); this.quad.dispose(); }
}
