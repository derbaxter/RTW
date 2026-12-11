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

// ---- PBR helpers. Each surface is painted three times in step: albedo, a height field (turned into a
// tangent-space normal map) and an ORM map (R = ambient occlusion, G = roughness, B = metalness).

function shade(v) { const c = Math.round(Math.max(0, Math.min(1, v)) * 255); return `rgb(${c},${c},${c})`; }
function orm(ao, rough, metal) {
  const f = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `rgb(${f(ao)},${f(rough)},${f(metal)})`;
}

// height canvas -> normal map. Light 3x3 blur first so 1-px edges don't alias.
function normalFromHeight(hc, strength = 2, wrap = true) {
  const w = hc.width, h = hc.height;
  const src = hc.getContext('2d').getImageData(0, 0, w, h).data;
  const H0 = new Float32Array(w * h), H = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) H0[i] = src[i * 4] / 255;
  const at = (x, y) => {
    if (wrap) { x = (x + w) % w; y = (y + h) % h; } else { x = Math.max(0, Math.min(w - 1, x)); y = Math.max(0, Math.min(h - 1, y)); }
    return H0[y * w + x];
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    H[y * w + x] = (at(x, y) * 4 + at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)) / 8;
  }
  const hAt = (x, y) => {
    if (wrap) { x = (x + w) % w; y = (y + h) % h; } else { x = Math.max(0, Math.min(w - 1, x)); y = Math.max(0, Math.min(h - 1, y)); }
    return H[y * w + x];
  };
  const [c, g] = canvas(w, h);
  const img = g.createImageData(w, h), d = img.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = hAt(x + 1, y) - hAt(x - 1, y), dy = hAt(x, y + 1) - hAt(x, y - 1);
    // canvas y grows downwards, texture v grows upwards
    let nx = -dx * strength, ny = dy * strength, nz = 1;
    const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const i = (y * w + x) * 4;
    d[i] = (nx * 0.5 + 0.5) * 255; d[i + 1] = (ny * 0.5 + 0.5) * 255; d[i + 2] = (nz * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return toTex(c, { srgb: false });
}

// per-pixel value noise added to a grayscale canvas (used for height and roughness grit)
function speckle(g, w, h, amp, rng, channel = -1) {
  const img = g.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng() - 0.5) * amp;
    if (channel < 0) { d[i] += n; d[i + 1] += n; d[i + 2] += n; } else d[i + channel] += n;
  }
  g.putImageData(img, 0, 0);
}

export function asphaltTexture() {
  const S = 512, rng = mulberry32(11);
  const [c, g] = canvas(S), [hc, hg] = canvas(S), [oc, og] = canvas(S);
  g.fillStyle = '#5b5b5c'; g.fillRect(0, 0, S, S);
  hg.fillStyle = shade(0.5); hg.fillRect(0, 0, S, S);
  og.fillStyle = orm(1, 0.86, 0); og.fillRect(0, 0, S, S);
  blotches(g, S, S, 260, 8, 60, ['rgba(0,0,0,0.07)', 'rgba(255,255,255,0.035)', 'rgba(60,45,30,0.05)'], rng);
  // worn tyre tracks: slightly lighter, smoother
  for (const x of [0.22, 0.34, 0.66, 0.78]) {
    const grd = g.createLinearGradient((x - 0.05) * S, 0, (x + 0.05) * S, 0);
    grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(0.5, 'rgba(20,20,20,0.10)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect((x - 0.05) * S, 0, 0.1 * S, S);
    og.fillStyle = 'rgba(255,190,0,0.35)'; og.fillRect((x - 0.025) * S, 0, 0.05 * S, S);
  }
  // tar sealant patches: darker and smoother
  for (let i = 0; i < 7; i++) {
    const x = rng() * S, y = rng() * S, w = 20 + rng() * 80, h = 15 + rng() * 50;
    g.fillStyle = `rgba(10,10,12,${0.18 + rng() * 0.12})`; g.fillRect(x, y, w, h);
    og.fillStyle = orm(1, 0.55, 0); og.fillRect(x, y, w, h);
    hg.fillStyle = shade(0.55); hg.fillRect(x, y, w, h);
  }
  // oil stains
  blotches(g, S, S, 10, 10, 30, ['rgba(15,12,10,0.25)'], rng);
  // cracks (sealed with tar)
  for (let i = 0; i < 16; i++) {
    let x = rng() * S, y = rng() * S;
    const pts = [[x, y]];
    for (let k = 0; k < 12; k++) { x += (rng() - 0.5) * 22; y += (rng() - 0.5) * 22; pts.push([x, y]); }
    for (const [ctx, col, lw] of [[g, 'rgba(12,12,12,0.55)', 1.4], [hg, shade(0.15), 1.6], [og, orm(0.6, 0.6, 0), 1.6]]) {
      ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
      for (const p of pts) ctx.lineTo(p[0], p[1]);
      ctx.stroke();
    }
  }
  // aggregate: stones catch the light and stand proud of the binder
  const img = g.getImageData(0, 0, S, S), d = img.data;
  const himg = hg.getImageData(0, 0, S, S), hd = himg.data;
  const oimg = og.getImageData(0, 0, S, S), od = oimg.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = rng();
    let n = (rng() - 0.5) * 30;
    let hn = (rng() - 0.5) * 50;
    if (r < 0.06) { n += 38; hn += 70; od[i + 1] -= 40; }        // light stone, polished by traffic
    else if (r < 0.14) { n -= 22; hn -= 60; od[i] -= 50; }       // void between stones
    d[i] += n; d[i + 1] += n; d[i + 2] += n * 1.02;
    hd[i] += hn; hd[i + 1] = hd[i]; hd[i + 2] = hd[i];
  }
  g.putImageData(img, 0, 0); hg.putImageData(himg, 0, 0); og.putImageData(oimg, 0, 0);
  return { map: toTex(c), normal: normalFromHeight(hc, 3.2), orm: toTex(oc, { srgb: false }) };
}

export function sidewalkTexture() {
  const S = 512, rng = mulberry32(12), n = 4, cs = S / n;
  const [c, g] = canvas(S), [hc, hg] = canvas(S), [oc, og] = canvas(S);
  og.fillStyle = orm(1, 0.9, 0); og.fillRect(0, 0, S, S);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const v = 150 + Math.floor(rng() * 22);
    g.fillStyle = `rgb(${v + 3},${v + 1},${v - 4})`;
    g.fillRect(i * cs, j * cs, cs, cs);
    // each slab sits at a slightly different level and tilt
    const grd = hg.createLinearGradient(i * cs, j * cs, i * cs + cs * (rng() - 0.5), j * cs + cs);
    const b = 0.55 + (rng() - 0.5) * 0.06;
    grd.addColorStop(0, shade(b + 0.02)); grd.addColorStop(1, shade(b - 0.02));
    hg.fillStyle = grd; hg.fillRect(i * cs, j * cs, cs, cs);
    og.fillStyle = orm(1, 0.82 + rng() * 0.12, 0); og.fillRect(i * cs + 3, j * cs + 3, cs - 6, cs - 6);
  }
  blotches(g, S, S, 120, 6, 40, ['rgba(0,0,0,0.06)', 'rgba(80,60,40,0.06)', 'rgba(255,255,255,0.04)'], rng);
  // chewing gum and stains
  for (let k = 0; k < 90; k++) { g.fillStyle = `rgba(40,40,40,${0.15 + rng() * 0.2})`; g.beginPath(); g.arc(rng() * S, rng() * S, 1 + rng() * 2.2, 0, 6.3); g.fill(); }
  // joints
  g.fillStyle = 'rgba(70,66,60,0.35)';
  hg.fillStyle = shade(0.3);
  og.fillStyle = orm(0.75, 1, 0);
  for (let i = 0; i <= n; i++) {
    for (const ctx of [g, hg, og]) { ctx.fillRect(i * cs - 1, 0, 2, S); ctx.fillRect(0, i * cs - 1, S, 2); }
  }
  grain(g, S, S, 20, rng);
  speckle(hg, S, S, 26, rng);
  speckle(og, S, S, 30, rng, 1);
  return { map: toTex(c), normal: normalFromHeight(hc, 3), orm: toTex(oc, { srgb: false }) };
}

export function grassTexture() {
  const S = 512, rng = mulberry32(13);
  const [c, g] = canvas(S), [hc, hg] = canvas(S);
  g.fillStyle = '#4a6a2f'; g.fillRect(0, 0, S, S);
  hg.fillStyle = shade(0.4); hg.fillRect(0, 0, S, S);
  blotches(g, S, S, 200, 10, 70, ['rgba(110,120,50,0.22)', 'rgba(25,50,15,0.25)', 'rgba(130,120,70,0.14)'], rng);
  for (let i = 0; i < 16000; i++) {
    const x = rng() * S, y = rng() * S;
    const l = 20 + rng() * 26, len = 2 + rng() * 4;
    g.fillStyle = `hsla(${78 + rng() * 32},${35 + rng() * 20}%,${l}%,0.65)`;
    g.fillRect(x, y, 1, len);
    hg.fillStyle = shade(0.45 + rng() * 0.5); hg.fillRect(x, y, 1, len);
  }
  grain(g, S, S, 14, rng);
  return { map: toTex(c), normal: normalFromHeight(hc, 2.2) };
}

export function concreteTexture() {
  const S = 256, rng = mulberry32(14);
  const [c, g] = canvas(S), [hc, hg] = canvas(S);
  g.fillStyle = '#c9c6c0'; g.fillRect(0, 0, S, S);
  hg.fillStyle = shade(0.5); hg.fillRect(0, 0, S, S);
  blotches(g, S, S, 60, 6, 40, ['rgba(0,0,0,0.06)', 'rgba(255,255,255,0.06)', 'rgba(90,70,50,0.05)'], rng);
  grain(g, S, S, 18, rng);
  speckle(hg, S, S, 40, rng);
  return { map: toTex(c), normal: normalFromHeight(hc, 1.5) };
}

// 8x8 cells, each one floor tall (3.5 m) and one bay wide (3.5 m)
export function facadeTextures(style) {
  const S = 1024, n = 8, cs = S / n;
  const rng = mulberry32(style === 'glass' ? 21 : 22);
  const [a, g] = canvas(S);
  const [b, e] = canvas(S);
  const [hc, hg] = canvas(S);
  const [oc, og] = canvas(S);
  e.fillStyle = '#000'; e.fillRect(0, 0, S, S);
  if (style === 'glass') {
    // curtain wall: coated glass panels (mirror-like), spandrel panels, aluminium mullions
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S);
    hg.fillStyle = shade(0.5); hg.fillRect(0, 0, S, S);
    og.fillStyle = orm(1, 0.35, 1); og.fillRect(0, 0, S, S);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = i * cs, y = j * cs;
      const gy = y, gh = cs * 0.78;
      // panels are never perfectly flat: each one tilts a touch, which breaks up the reflections
      const l = 42 + rng() * 10;
      g.fillStyle = `hsl(${200 + rng() * 14},${18 + rng() * 10}%,${l}%)`; g.fillRect(x, gy, cs, gh);
      const hgrd = hg.createLinearGradient(x, gy, x + cs * (rng() - 0.5), gy + gh * (rng() - 0.5));
      const t = (rng() - 0.5) * 0.08;
      hgrd.addColorStop(0, shade(0.45 + t)); hgrd.addColorStop(1, shade(0.45 - t));
      hg.fillStyle = hgrd; hg.fillRect(x, gy, cs, gh);
      og.fillStyle = orm(1, 0.03 + rng() * 0.05, 0.95); og.fillRect(x, gy, cs, gh);
      // spandrel
      g.fillStyle = '#3b4148'; g.fillRect(x, y + gh, cs, cs - gh);
      hg.fillStyle = shade(0.5); hg.fillRect(x, y + gh, cs, cs - gh);
      og.fillStyle = orm(1, 0.3, 0.6); og.fillRect(x, y + gh, cs, cs - gh);
      // mullions + transoms (raised)
      for (const [mx, my, mw, mh] of [[x, y, 4, cs], [x + cs / 2 - 1.5, y, 3, gh], [x, y + gh - 2, cs, 4]]) {
        g.fillStyle = '#a3abb3'; g.fillRect(mx, my, mw, mh);
        hg.fillStyle = shade(0.8); hg.fillRect(mx, my, mw, mh);
        og.fillStyle = orm(1, 0.38, 1); og.fillRect(mx, my, mw, mh);
      }
      if (rng() < 0.32) {
        const warm = rng() < 0.6;
        e.fillStyle = warm ? `hsl(${38 + rng() * 10},80%,${55 + rng() * 20}%)` : `hsl(195,50%,${70 + rng() * 15}%)`;
        e.fillRect(x + 4, gy, cs - 4, gh - 2);
        // a lit office is see-through: less mirror
        og.fillStyle = orm(1, 0.06, 0.55); og.fillRect(x + 4, gy, cs - 4, gh - 2);
      }
    }
  } else {
    g.fillStyle = '#f4f2ee'; g.fillRect(0, 0, S, S);
    hg.fillStyle = shade(0.6); hg.fillRect(0, 0, S, S);
    og.fillStyle = orm(1, 0.9, 0); og.fillRect(0, 0, S, S);
    // masonry courses (recessed mortar)
    for (let y = 0; y < S; y += 8) {
      g.fillStyle = 'rgba(0,0,0,0.06)'; g.fillRect(0, y, S, 1);
      hg.fillStyle = shade(0.48); hg.fillRect(0, y, S, 1.5);
      const off = (y / 8) % 2 ? 0 : 12;
      for (let x = off; x < S; x += 24) {
        g.fillStyle = 'rgba(0,0,0,0.04)'; g.fillRect(x, y, 1, 8);
        hg.fillStyle = shade(0.5); hg.fillRect(x, y, 1.2, 8);
        // every brick a little different
        g.fillStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,255,255'},${rng() * 0.05})`; g.fillRect(x + 1, y + 1, 23, 7);
      }
    }
    blotches(g, S, S, 140, 10, 60, ['rgba(0,0,0,0.05)', 'rgba(255,255,255,0.05)'], rng);
    // rain streaks below sills
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = i * cs, y = j * cs;
      const wx = x + cs * 0.22, wy = y + cs * 0.2, ww = cs * 0.56, wh = cs * 0.52;
      const sg = g.createLinearGradient(0, wy + wh + 10, 0, wy + wh + 10 + cs * 0.4);
      sg.addColorStop(0, 'rgba(40,35,30,0.12)'); sg.addColorStop(1, 'rgba(40,35,30,0)');
      g.fillStyle = sg; g.fillRect(wx - 4 + rng() * 6, wy + wh + 10, ww + 4, cs * 0.4);
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = i * cs, y = j * cs;
      const wx = x + cs * 0.22, wy = y + cs * 0.2, ww = cs * 0.56, wh = cs * 0.52;
      // lintel + sill (raised)
      g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(wx - 6, wy - 9, ww + 12, 7);
      hg.fillStyle = shade(0.72); hg.fillRect(wx - 6, wy - 9, ww + 12, 7);
      g.fillStyle = '#ffffff'; g.fillRect(wx - 7, wy + wh + 2, ww + 14, 7);
      hg.fillStyle = shade(0.8); hg.fillRect(wx - 7, wy + wh + 2, ww + 14, 7);
      og.fillStyle = orm(1, 0.75, 0); og.fillRect(wx - 7, wy + wh + 2, ww + 14, 7);
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(wx - 7, wy + wh + 9, ww + 14, 4);
      // reveal: the window sits deep in the wall, shadowed inside
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(wx - 8, wy - 2, ww + 16, wh + 4);
      hg.fillStyle = shade(0.2); hg.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
      og.fillStyle = orm(0.55, 0.85, 0); og.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
      // painted frame
      g.fillStyle = '#e9e6df'; g.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
      og.fillStyle = orm(0.7, 0.55, 0); og.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
      hg.fillStyle = shade(0.3); hg.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
      // glass: dark, nearly a mirror; what you see in it is the real environment reflection
      const l = 9 + rng() * 9;
      const grd = g.createLinearGradient(wx, wy, wx, wy + wh);
      grd.addColorStop(0, `hsl(210,12%,${l + 4}%)`); grd.addColorStop(1, `hsl(215,16%,${l}%)`);
      g.fillStyle = grd; g.fillRect(wx, wy, ww, wh);
      hg.fillStyle = shade(0.25); hg.fillRect(wx, wy, ww, wh);
      og.fillStyle = orm(0.8, 0.02 + rng() * 0.04, 0); og.fillRect(wx, wy, ww, wh);
      const cur = rng();
      let curtain = null;
      if (cur < 0.3) {
        curtain = `hsl(${rng() * 360},${20 + rng() * 30}%,${45 + rng() * 25}%)`;
        g.fillStyle = curtain; g.globalAlpha = 0.45;
        g.fillRect(wx, wy, ww * (0.2 + rng() * 0.2), wh); g.fillRect(wx + ww * (0.65 + rng() * 0.15), wy, ww, wh);
        g.globalAlpha = 1;
      } else if (cur < 0.42) {
        g.fillStyle = 'rgba(200,195,180,0.45)';
        const bl = wh * (0.3 + rng() * 0.6);
        for (let k = 0; k < bl; k += 4) g.fillRect(wx, wy + k, ww, 2);
      }
      // mullions
      g.fillStyle = '#e9e6df'; g.fillRect(wx + ww / 2 - 2, wy, 4, wh); g.fillRect(wx, wy + wh * 0.38, ww, 3);
      hg.fillStyle = shade(0.32); hg.fillRect(wx + ww / 2 - 2, wy, 4, wh); hg.fillRect(wx, wy + wh * 0.38, ww, 3);
      og.fillStyle = orm(0.8, 0.5, 0); og.fillRect(wx + ww / 2 - 2, wy, 4, wh); og.fillRect(wx, wy + wh * 0.38, ww, 3);
      // AC unit
      if (rng() < 0.08) {
        g.fillStyle = '#c4c4c0'; g.fillRect(wx + ww * 0.6, wy + wh - 16, 26, 18);
        hg.fillStyle = shade(0.9); hg.fillRect(wx + ww * 0.6, wy + wh - 16, 26, 18);
        og.fillStyle = orm(1, 0.5, 0.6); og.fillRect(wx + ww * 0.6, wy + wh - 16, 26, 18);
        g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(wx + ww * 0.6, wy + wh + 2, 26, 3);
      }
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
    speckle(hg, S, S, 10, rng);
  }
  grain(g, S, S, 10, rng);
  speckle(og, S, S, 12, rng, 1);
  return { map: toTex(a), em: toTex(b), normal: normalFromHeight(hc, style === 'glass' ? 2.5 : 4), orm: toTex(oc, { srgb: false }) };
}

// 4 shops per 16 m strip, 4 m tall
export function storefrontTextures() {
  const W = 1024, H = 256, rng = mulberry32(31);
  const [a, g] = canvas(W, H);
  const [b, e] = canvas(W, H);
  const [hc, hg] = canvas(W, H);
  const [oc, og] = canvas(W, H);
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H);
  hg.fillStyle = shade(0.6); hg.fillRect(0, 0, W, H);
  og.fillStyle = orm(1, 0.8, 0); og.fillRect(0, 0, W, H);
  const sw = W / 4;
  for (let i = 0; i < 4; i++) {
    const x = i * sw;
    const hue = Math.floor(rng() * 360);
    g.fillStyle = '#cfc9be'; g.fillRect(x, 0, sw, H);
    // sign band
    g.fillStyle = `hsl(${hue},55%,35%)`; g.fillRect(x + 6, 10, sw - 12, 44);
    e.fillStyle = `hsl(${hue},70%,45%)`; e.fillRect(x + 6, 10, sw - 12, 44);
    hg.fillStyle = shade(0.75); hg.fillRect(x + 6, 10, sw - 12, 44);
    og.fillStyle = orm(1, 0.35, 0); og.fillRect(x + 6, 10, sw - 12, 44);
    g.fillStyle = '#f5f0e6'; e.fillStyle = '#fff6d8'; hg.fillStyle = shade(0.9);
    let tx = x + 22;
    const words = 1 + Math.floor(rng() * 2);
    for (let w = 0; w < words; w++) {
      const letters = 3 + Math.floor(rng() * 4);
      for (let l = 0; l < letters && tx < x + sw - 26; l++) { g.fillRect(tx, 22, 10, 20); e.fillRect(tx, 22, 10, 20); hg.fillRect(tx, 22, 10, 20); tx += 14; }
      tx += 14;
    }
    // window + door
    const doorLeft = rng() < 0.5;
    const dx = doorLeft ? x + 14 : x + sw - 14 - 46;
    const wx0 = doorLeft ? x + 70 : x + 14, wx1 = doorLeft ? x + sw - 14 : x + sw - 74;
    g.fillStyle = '#2b2b2b'; g.fillRect(wx0 - 4, 68, wx1 - wx0 + 8, H - 68 - 10);
    og.fillStyle = orm(1, 0.4, 0.8); og.fillRect(wx0 - 4, 68, wx1 - wx0 + 8, H - 68 - 10);
    const grd = g.createLinearGradient(wx0, 70, wx1, H);
    grd.addColorStop(0, '#2c3742'); grd.addColorStop(1, '#141a20');
    g.fillStyle = grd; g.fillRect(wx0, 72, wx1 - wx0, H - 72 - 26);
    hg.fillStyle = shade(0.4); hg.fillRect(wx0, 72, wx1 - wx0, H - 72 - 26);
    og.fillStyle = orm(0.85, 0.03, 0); og.fillRect(wx0, 72, wx1 - wx0, H - 72 - 26);
    // goods silhouettes behind the glass
    for (let k = 0; k < 5; k++) {
      g.fillStyle = `hsla(${rng() * 360},40%,${30 + rng() * 30}%,0.5)`;
      g.fillRect(wx0 + 10 + rng() * (wx1 - wx0 - 40), H - 26 - 20 - rng() * 60, 14 + rng() * 20, 20 + rng() * 40);
    }
    const ge = e.createLinearGradient(0, 72, 0, H);
    ge.addColorStop(0, `hsl(${40 + rng() * 15},90%,70%)`); ge.addColorStop(1, `hsl(35,85%,45%)`);
    e.fillStyle = ge; e.fillRect(wx0, 72, wx1 - wx0, H - 72 - 26);
    g.fillStyle = '#1e1e1e'; g.fillRect(dx, 76, 46, H - 76);
    hg.fillStyle = shade(0.3); hg.fillRect(dx, 76, 46, H - 76);
    g.fillStyle = '#26313b'; g.fillRect(dx + 5, 82, 36, H - 92);
    og.fillStyle = orm(0.8, 0.04, 0); og.fillRect(dx + 5, 82, 36, H - 92);
    e.fillStyle = '#7a5a2a'; e.fillRect(dx + 5, 82, 36, H - 92);
    g.fillStyle = '#8f8a81'; g.fillRect(x, H - 10, sw, 10);
    hg.fillStyle = shade(0.7); hg.fillRect(x, H - 10, sw, 10);
    g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x, 0, 4, H);
    hg.fillStyle = shade(0.4); hg.fillRect(x, 0, 4, H);
  }
  grain(g, W, H, 10, rng);
  return { map: toTex(a), em: toTex(b), normal: normalFromHeight(hc, 3), orm: toTex(oc, { srgb: false }) };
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
