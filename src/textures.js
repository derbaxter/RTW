// Procedurally generated textures (no image assets).
import * as THREE from 'three';
import { mulberry32 } from './util.js';

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function toTex(c, { repeat = true, srgb = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function grain(g, w, h, amp, rng) {
  const img = g.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng() - 0.5) * amp;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
}

function blotches(g, w, h, n, rMin, rMax, colors, rng) {
  for (let i = 0; i < n; i++) {
    const x = rng() * w, y = rng() * h, r = rMin + rng() * (rMax - rMin);
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    const c = colors[Math.floor(rng() * colors.length)];
    grd.addColorStop(0, c); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

export function asphaltTexture() {
  const S = 512, rng = mulberry32(11);
  const [c, g] = canvas(S);
  g.fillStyle = '#3d3f43'; g.fillRect(0, 0, S, S);
  blotches(g, S, S, 260, 8, 60, ['rgba(0,0,0,0.06)', 'rgba(255,255,255,0.03)', 'rgba(40,30,20,0.05)'], rng);
  // tar patches
  for (let i = 0; i < 6; i++) {
    g.fillStyle = `rgba(0,0,0,${0.08 + rng() * 0.08})`;
    g.fillRect(rng() * S, rng() * S, 20 + rng() * 80, 15 + rng() * 50);
  }
  // cracks
  g.strokeStyle = 'rgba(10,10,10,0.45)'; g.lineWidth = 1;
  for (let i = 0; i < 14; i++) {
    let x = rng() * S, y = rng() * S;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 12; k++) { x += (rng() - 0.5) * 22; y += (rng() - 0.5) * 22; g.lineTo(x, y); }
    g.stroke();
  }
  grain(g, S, S, 26, rng);
  return toTex(c);
}

export function sidewalkTexture() {
  const S = 512, rng = mulberry32(12), n = 4, cs = S / n;
  const [c, g] = canvas(S);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const v = 196 + Math.floor(rng() * 18);
    g.fillStyle = `rgb(${v},${v},${v - 3})`;
    g.fillRect(i * cs, j * cs, cs, cs);
  }
  blotches(g, S, S, 120, 6, 40, ['rgba(0,0,0,0.05)', 'rgba(80,60,40,0.05)', 'rgba(255,255,255,0.05)'], rng);
  g.fillStyle = 'rgba(70,70,70,0.32)';
  for (let i = 0; i <= n; i++) { g.fillRect(i * cs - 1, 0, 2, S); g.fillRect(0, i * cs - 1, S, 2); }
  grain(g, S, S, 22, rng);
  return toTex(c);
}

export function grassTexture() {
  const S = 512, rng = mulberry32(13);
  const [c, g] = canvas(S);
  g.fillStyle = '#4f7a35'; g.fillRect(0, 0, S, S);
  blotches(g, S, S, 200, 10, 70, ['rgba(90,120,40,0.25)', 'rgba(30,60,20,0.25)', 'rgba(120,130,60,0.15)'], rng);
  for (let i = 0; i < 9000; i++) {
    const x = rng() * S, y = rng() * S;
    const l = 25 + rng() * 25;
    g.fillStyle = `hsla(${90 + rng() * 30},45%,${l}%,0.6)`;
    g.fillRect(x, y, 1, 2 + rng() * 3);
  }
  grain(g, S, S, 14, rng);
  return toTex(c);
}

export function concreteTexture() {
  const S = 256, rng = mulberry32(14);
  const [c, g] = canvas(S);
  g.fillStyle = '#e8e8e6'; g.fillRect(0, 0, S, S);
  blotches(g, S, S, 60, 6, 40, ['rgba(0,0,0,0.05)', 'rgba(255,255,255,0.06)'], rng);
  grain(g, S, S, 18, rng);
  return toTex(c);
}

// 8x8 cells, each one floor tall (3.5 m) and one bay wide (3.5 m)
export function facadeTextures(style) {
  const S = 1024, n = 8, cs = S / n;
  const rng = mulberry32(style === 'glass' ? 21 : 22);
  const [a, g] = canvas(S);
  const [b, e] = canvas(S);
  e.fillStyle = '#000'; e.fillRect(0, 0, S, S);
  if (style === 'glass') {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = i * cs, y = j * cs;
      const gy = y, gh = cs * 0.78;
      const grd = g.createLinearGradient(x, gy, x + cs * 0.4, gy + gh);
      const l = 34 + rng() * 14;
      grd.addColorStop(0, `hsl(205,25%,${l + 18}%)`);
      grd.addColorStop(1, `hsl(210,30%,${l - 10}%)`);
      g.fillStyle = grd; g.fillRect(x, gy, cs, gh);
      g.fillStyle = 'rgba(255,255,255,0.10)';
      g.beginPath(); g.moveTo(x + cs * 0.1, gy); g.lineTo(x + cs * 0.35, gy); g.lineTo(x + cs * 0.15, gy + gh); g.lineTo(x - cs * 0.1, gy + gh); g.fill();
      g.fillStyle = '#4a5058'; g.fillRect(x, y + gh, cs, cs - gh);
      g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(x, y + gh, cs, 2);
      g.fillStyle = '#9aa3ab'; g.fillRect(x, y, 3, cs); g.fillRect(x + cs / 2 - 1, y, 2, gh);
      if (rng() < 0.32) {
        const warm = rng() < 0.6;
        e.fillStyle = warm ? `hsl(${38 + rng() * 10},80%,${55 + rng() * 20}%)` : `hsl(195,50%,${70 + rng() * 15}%)`;
        e.fillRect(x + 3, gy, cs - 3, gh);
      }
    }
  } else {
    g.fillStyle = '#f4f2ee'; g.fillRect(0, 0, S, S);
    // masonry courses
    for (let y = 0; y < S; y += 8) {
      g.fillStyle = 'rgba(0,0,0,0.05)'; g.fillRect(0, y, S, 1);
      const off = (y / 8) % 2 ? 0 : 12;
      for (let x = off; x < S; x += 24) { g.fillStyle = 'rgba(0,0,0,0.035)'; g.fillRect(x, y, 1, 8); }
    }
    blotches(g, S, S, 140, 10, 60, ['rgba(0,0,0,0.04)', 'rgba(255,255,255,0.05)'], rng);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = i * cs, y = j * cs;
      const wx = x + cs * 0.22, wy = y + cs * 0.2, ww = cs * 0.56, wh = cs * 0.52;
      // lintel + sill
      g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(wx - 6, wy - 9, ww + 12, 7);
      g.fillStyle = '#ffffff'; g.fillRect(wx - 7, wy + wh + 2, ww + 14, 7);
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(wx - 7, wy + wh + 9, ww + 14, 4);
      // frame
      g.fillStyle = '#e9e6df'; g.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
      // glass
      const grd = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
      const l = 22 + rng() * 14;
      grd.addColorStop(0, `hsl(210,22%,${l + 22}%)`);
      grd.addColorStop(1, `hsl(215,28%,${l}%)`);
      g.fillStyle = grd; g.fillRect(wx, wy, ww, wh);
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.beginPath(); g.moveTo(wx + ww * 0.15, wy); g.lineTo(wx + ww * 0.45, wy); g.lineTo(wx + ww * 0.1, wy + wh); g.lineTo(wx, wy + wh); g.lineTo(wx, wy + wh * 0.6); g.fill();
      const cur = rng();
      let curtain = null;
      if (cur < 0.3) {
        curtain = `hsl(${rng() * 360},${20 + rng() * 30}%,${55 + rng() * 25}%)`;
        g.fillStyle = curtain; g.globalAlpha = 0.75;
        g.fillRect(wx, wy, ww * (0.2 + rng() * 0.2), wh); g.fillRect(wx + ww * (0.65 + rng() * 0.15), wy, ww, wh);
        g.globalAlpha = 1;
      } else if (cur < 0.42) {
        g.fillStyle = 'rgba(230,225,210,0.7)';
        const bl = wh * (0.3 + rng() * 0.6);
        for (let k = 0; k < bl; k += 4) g.fillRect(wx, wy + k, ww, 2);
      }
      // mullions
      g.fillStyle = '#e9e6df'; g.fillRect(wx + ww / 2 - 2, wy, 4, wh); g.fillRect(wx, wy + wh * 0.38, ww, 3);
      g.fillRect(wx, wy + wh * 0.38, ww, 3);
      // AC unit
      if (rng() < 0.08) { g.fillStyle = '#cfcfcf'; g.fillRect(wx + ww * 0.6, wy + wh - 16, 26, 18); g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(wx + ww * 0.6, wy + wh + 2, 26, 3); }
      if (rng() < 0.36) {
        const warm = rng() < 0.78;
        const grdE = e.createLinearGradient(0, wy, 0, wy + wh);
        const hue = warm ? 34 + rng() * 14 : 200 + rng() * 20;
        grdE.addColorStop(0, `hsl(${hue},85%,${62 + rng() * 15}%)`);
        grdE.addColorStop(1, `hsl(${hue},80%,${38 + rng() * 12}%)`);
        e.fillStyle = grdE; e.fillRect(wx, wy, ww, wh);
        if (curtain) { e.fillStyle = 'rgba(0,0,0,0.45)'; e.fillRect(wx, wy, ww * 0.3, wh); e.fillRect(wx + ww * 0.72, wy, ww, wh); }
        e.fillStyle = '#000'; e.fillRect(wx + ww / 2 - 2, wy, 4, wh); e.fillRect(wx, wy + wh * 0.38, ww, 3);
      }
    }
  }
  grain(g, S, S, 10, rng);
  return { map: toTex(a), em: toTex(b) };
}

// 4 shops per 16 m strip, 4 m tall
export function storefrontTextures() {
  const W = 1024, H = 256, rng = mulberry32(31);
  const [a, g] = canvas(W, H);
  const [b, e] = canvas(W, H);
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H);
  const sw = W / 4;
  for (let i = 0; i < 4; i++) {
    const x = i * sw;
    const hue = Math.floor(rng() * 360);
    g.fillStyle = '#d9d4ca'; g.fillRect(x, 0, sw, H);
    // sign band
    g.fillStyle = `hsl(${hue},55%,35%)`; g.fillRect(x + 6, 10, sw - 12, 44);
    e.fillStyle = `hsl(${hue},70%,45%)`; e.fillRect(x + 6, 10, sw - 12, 44);
    g.fillStyle = '#f5f0e6'; e.fillStyle = '#fff6d8';
    let tx = x + 22;
    const words = 1 + Math.floor(rng() * 2);
    for (let w = 0; w < words; w++) {
      const letters = 3 + Math.floor(rng() * 4);
      for (let l = 0; l < letters && tx < x + sw - 26; l++) { g.fillRect(tx, 22, 10, 20); e.fillRect(tx, 22, 10, 20); tx += 14; }
      tx += 14;
    }
    // window + door
    const doorLeft = rng() < 0.5;
    const dx = doorLeft ? x + 14 : x + sw - 14 - 46;
    const wx0 = doorLeft ? x + 70 : x + 14, wx1 = doorLeft ? x + sw - 14 : x + sw - 74;
    g.fillStyle = '#2b2b2b'; g.fillRect(wx0 - 4, 68, wx1 - wx0 + 8, H - 68 - 10);
    const grd = g.createLinearGradient(wx0, 70, wx1, H);
    grd.addColorStop(0, '#5d7286'); grd.addColorStop(1, '#1f2832');
    g.fillStyle = grd; g.fillRect(wx0, 72, wx1 - wx0, H - 72 - 26);
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.beginPath(); g.moveTo(wx0 + 20, 72); g.lineTo(wx0 + 70, 72); g.lineTo(wx0 + 20, H - 26); g.lineTo(wx0 - 10, H - 26); g.fill();
    // goods silhouettes
    for (let k = 0; k < 5; k++) {
      g.fillStyle = `hsla(${rng() * 360},40%,${40 + rng() * 30}%,0.55)`;
      g.fillRect(wx0 + 10 + rng() * (wx1 - wx0 - 40), H - 26 - 20 - rng() * 60, 14 + rng() * 20, 20 + rng() * 40);
    }
    const ge = e.createLinearGradient(0, 72, 0, H);
    ge.addColorStop(0, `hsl(${40 + rng() * 15},90%,70%)`); ge.addColorStop(1, `hsl(35,85%,45%)`);
    e.fillStyle = ge; e.fillRect(wx0, 72, wx1 - wx0, H - 72 - 26);
    g.fillStyle = '#1e1e1e'; g.fillRect(dx, 76, 46, H - 76);
    g.fillStyle = '#3f4f5f'; g.fillRect(dx + 5, 82, 36, H - 92);
    e.fillStyle = '#7a5a2a'; e.fillRect(dx + 5, 82, 36, H - 92);
    g.fillStyle = '#9a958c'; g.fillRect(x, H - 10, sw, 10);
    g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x, 0, 4, H);
  }
  grain(g, W, H, 10, rng);
  return { map: toTex(a), em: toTex(b) };
}

export function faceTexture() {
  const W = 256, H = 128;
  const [c, g] = canvas(W, H);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  const cx = W * 0.25;
  g.fillStyle = 'rgba(0,0,0,0.08)'; g.beginPath(); g.ellipse(cx, H * 0.55, 4, 7, 0, 0, Math.PI * 2); g.fill();
  for (const s of [-1, 1]) {
    g.fillStyle = '#f4f4f4'; g.beginPath(); g.ellipse(cx + s * 11, H * 0.45, 6, 4.5, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#1d140e'; g.beginPath(); g.ellipse(cx + s * 11, H * 0.455, 3.2, 3.8, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(40,25,15,0.75)'; g.fillRect(cx + s * 11 - 7, H * 0.36, 14, 2.5);
  }
  g.strokeStyle = 'rgba(110,45,35,0.8)'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(cx - 7, H * 0.665); g.quadraticCurveTo(cx, H * 0.69, cx + 7, H * 0.665); g.stroke();
  const t = toTex(c, { repeat: false });
  return t;
}

export function radialTexture(inner = 'rgba(255,255,255,1)', stretch = 1) {
  const S = 128;
  const [c, g] = canvas(S, S * stretch);
  const grd = g.createRadialGradient(S / 2, (S * stretch) / 2, 0, S / 2, (S * stretch) / 2, S / 2);
  grd.addColorStop(0, inner); grd.addColorStop(0.5, 'rgba(255,255,255,0.35)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, S, S * stretch);
  return toTex(c, { repeat: false });
}

export function beamTexture() {
  const W = 128, H = 256;
  const [c, g] = canvas(W, H);
  for (let y = 0; y < H; y++) {
    const t = y / H; // 0 = far end, 1 = car end
    const half = (W / 2) * (0.25 + 0.75 * (1 - t));
    const a = Math.pow(t, 0.7) * (1 - Math.pow(t, 6));
    const grd = g.createLinearGradient(W / 2 - half, 0, W / 2 + half, 0);
    grd.addColorStop(0, 'rgba(255,240,200,0)'); grd.addColorStop(0.5, `rgba(255,240,200,${a})`); grd.addColorStop(1, 'rgba(255,240,200,0)');
    g.fillStyle = grd; g.fillRect(W / 2 - half, y, half * 2, 1);
  }
  return toTex(c, { repeat: false });
}

export function waterNormalTexture() {
  const S = 256, rng = mulberry32(41);
  const h = new Float32Array(S * S);
  const waves = [];
  for (let i = 0; i < 14; i++) waves.push({ fx: Math.round((rng() - 0.5) * 12), fy: Math.round((rng() - 0.5) * 12), p: rng() * 6.28, a: 0.3 + rng() });
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let v = 0;
    for (const w of waves) v += Math.sin(((x * w.fx + y * w.fy) / S) * Math.PI * 2 + w.p) * w.a;
    h[y * S + x] = v;
  }
  const [c, g] = canvas(S);
  const img = g.createImageData(S, S), d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = h[y * S + ((x + 1) % S)] - h[y * S + ((x - 1 + S) % S)];
    const dy = h[((y + 1) % S) * S + x] - h[((y - 1 + S) % S) * S + x];
    let nx = -dx * 0.35, ny = -dy * 0.35, nz = 1;
    const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const i = (y * S + x) * 4;
    d[i] = (nx * 0.5 + 0.5) * 255; d[i + 1] = (ny * 0.5 + 0.5) * 255; d[i + 2] = (nz * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return toTex(c, { srgb: false });
}
