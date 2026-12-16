import { HALF, WORLD_LIMIT } from './city.js';
import { WEAPONS, weaponName } from './weapons.js';
import { PoliceAI } from './traffic.js';

const $ = (id) => document.getElementById(id);

export class HUD {
  constructor(g) {
    this.g = g;
    this.el = {
      root: $('hud'), clock: $('clock'), money: $('money'), wname: $('wname'), wammo: $('wammo'),
      hp: $('hp'), ap: $('ap'), stars: $('stars'), cross: $('crosshair'), timer: $('timer'),
      big: $('bigtext'), bigTitle: $('bigtitle'), bigSub: $('bigsub'), obj: $('objective'),
      toast: $('toast'), zone: $('zone'), radio: $('radio'), prompt: $('prompt'), hurt: $('hurt'),
    };
    this.el.stars.innerHTML = '<span>★</span>'.repeat(5);
    this.starEls = [...this.el.stars.children];
    this.mm = $('minimap').getContext('2d');
    this.shownMoney = 0;
    this.toastT = 0; this.zoneT = 0; this.bigT = 0; this.radioT = 0; this.hurtT = 0;
    this.bigQueue = [];
    this.last = {};
  }

  set(key, el, prop, value) {
    if (this.last[key] === value) return;
    this.last[key] = value;
    el[prop] = value;
  }

  toast(text, t = 2.5) { this.el.toast.textContent = text; this.el.toast.style.opacity = 1; this.toastT = t; }
  zone(text) { this.el.zone.textContent = text; this.el.zone.style.opacity = 1; this.zoneT = 3; }
  radio(text) { this.el.radio.textContent = text; this.el.radio.style.opacity = 1; this.radioT = 2.5; }
  hurt() { this.el.hurt.style.opacity = 0.8; this.hurtT = 0.25; }
  big(title, sub = '', t = 4, color = '#ffd23a') {
    this.el.bigTitle.textContent = title;
    this.el.bigTitle.style.color = color;
    this.el.bigSub.innerHTML = sub;
    this.el.big.classList.add('show');
    this.bigT = t;
  }
  objective(html) { this.set('obj', this.el.obj, 'innerHTML', html || ''); }
  timer(sec) {
    if (sec == null) { this.set('timer', this.el.timer, 'textContent', ''); return; }
    const s = Math.max(0, Math.ceil(sec));
    this.set('timer', this.el.timer, 'textContent', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
    this.el.timer.classList.toggle('low', s <= 10);
  }
  prompt(text) {
    this.set('prompt', this.el.prompt, 'textContent', text || '');
    this.el.prompt.classList.toggle('show', !!text);
  }
  starsPulse() {
    this.el.stars.classList.remove('pulse');
    void this.el.stars.offsetWidth;
    this.el.stars.classList.add('pulse');
  }

  update(dt) {
    const g = this.g, p = g.player, e = this.el;
    this.set('clock', e.clock, 'textContent', g.sky.clockString());
    this.shownMoney += (p.money - this.shownMoney) * Math.min(1, dt * 6);
    if (Math.abs(p.money - this.shownMoney) < 1) this.shownMoney = p.money;
    this.set('money', e.money, 'textContent', '$' + Math.round(this.shownMoney).toLocaleString('en-US'));
    const w = WEAPONS[p.weapon];
    this.set('wname', e.wname, 'textContent', weaponName(p.weapon));
    this.set('wammo', e.wammo, 'textContent', w.melee ? '' : String(p.ammo[p.weapon]));
    this.set('hp', e.hp.style, 'width', Math.max(0, p.health) + '%');
    this.set('ap', e.ap.style, 'width', p.armor + '%');
    this.set('apv', e.ap.parentElement.style, 'visibility', p.armor > 0 ? 'visible' : 'hidden');
    const lvl = g.wanted.level;
    if (this.last.lvl !== lvl) { this.last.lvl = lvl; this.starEls.forEach((s, i) => s.classList.toggle('on', i < lvl)); }
    e.stars.classList.toggle('flash', g.wanted.evading);
    const showCross = !p.vehicle && !p.dead && !w.melee;
    this.set('cross', e.cross.style, 'display', showCross ? 'block' : 'none');
    e.cross.classList.toggle('aim', p.aiming);

    if (this.toastT > 0 && (this.toastT -= dt) <= 0) e.toast.style.opacity = 0;
    if (this.zoneT > 0 && (this.zoneT -= dt) <= 0) e.zone.style.opacity = 0;
    if (this.radioT > 0 && (this.radioT -= dt) <= 0) e.radio.style.opacity = 0;
    if (this.bigT > 0 && (this.bigT -= dt) <= 0) e.big.classList.remove('show');
    if (this.hurtT > 0 && (this.hurtT -= dt) <= 0) e.hurt.style.opacity = 0;

    this.drawMinimap();
  }

  blips() {
    const g = this.g, out = [];
    for (const v of g.vehicles.list) {
      if (v.ai instanceof PoliceAI) out.push({ x: v.x, z: v.z, c: Math.sin(g.time * 10) > 0 ? '#ff3b3b' : '#3b7bff', r: 4 });
    }
    for (const p of g.peds.list) {
      if (p.kind === 'cop' && p.state === 'combat') out.push({ x: p.x, z: p.z, c: '#ff5a5a', r: 2.5 });
    }
    out.push(...g.missions.blips());
    if (g.net) out.push(...g.net.blips());
    if (g.standup) out.push(...g.standup.blips());
    return out;
  }

  drawMinimap() {
    const g = this.g, ctx = this.mm, P = g.player.getPos();
    const S = 220, R = 110;
    const scale = g.player.vehicle ? 0.55 + 0.35 / (1 + Math.abs(g.player.vehicle.speed) * 0.05) : 0.9;
    const th = g.camRig.yaw - Math.PI;
    ctx.save();
    ctx.clearRect(0, 0, S, S);
    ctx.beginPath(); ctx.arc(R, R, R, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = '#24506b'; ctx.fillRect(0, 0, S, S);
    ctx.translate(R, R);
    ctx.rotate(th);
    ctx.scale(scale, scale);
    ctx.translate(-(P.x + WORLD_LIMIT), -(P.z + WORLD_LIMIT));
    ctx.drawImage(g.city.mapCanvas, 0, 0);
    ctx.restore();

    const c = Math.cos(th), s = Math.sin(th);
    for (const b of this.blips()) {
      const dx = (b.x - P.x) * scale, dz = (b.z - P.z) * scale;
      let sx = dx * c - dz * s, sy = dx * s + dz * c;
      const d = Math.hypot(sx, sy);
      const edge = d > R - 8;
      if (edge) { if (!b.sticky) continue; sx *= (R - 8) / d; sy *= (R - 8) / d; }
      ctx.beginPath();
      ctx.arc(R + sx, R + sy, b.r || 4, 0, Math.PI * 2);
      ctx.fillStyle = b.c; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#000'; ctx.stroke();
      if (b.label) {
        ctx.fillStyle = '#000'; ctx.font = 'bold 9px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(b.label, R + sx, R + sy + 0.5);
      }
    }
    // player arrow
    const h = g.player.vehicle ? g.player.vehicle.heading : g.player.heading;
    ctx.save();
    ctx.translate(R, R);
    ctx.rotate(Math.PI - h + th);
    ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(6, 7); ctx.lineTo(0, 3); ctx.lineTo(-6, 7); ctx.closePath();
    ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();
    // north marker
    ctx.save();
    ctx.translate(R, R);
    ctx.rotate(th);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('N', 0, -R + 12);
    ctx.restore();
  }

  drawBigMap(canvas) {
    const g = this.g, ctx = canvas.getContext('2d');
    const S = canvas.width, k = S / (WORLD_LIMIT * 2);
    ctx.fillStyle = '#24506b'; ctx.fillRect(0, 0, S, S);
    ctx.drawImage(g.city.mapCanvas, 0, 0, S, S);
    const toS = (x, z) => [(x + WORLD_LIMIT) * k, (z + WORLD_LIMIT) * k];
    for (const b of this.blips()) {
      const [x, y] = toS(b.x, b.z);
      ctx.beginPath(); ctx.arc(x, y, (b.r || 4) * 1.4, 0, Math.PI * 2);
      ctx.fillStyle = b.c; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.stroke();
      if (b.label) { ctx.fillStyle = '#000'; ctx.font = 'bold 11px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(b.label, x, y + 0.5); }
    }
    const P = g.player.getPos();
    const [px, py] = toS(P.x, P.z);
    const h = g.player.vehicle ? g.player.vehicle.heading : g.player.heading;
    ctx.save(); ctx.translate(px, py); ctx.rotate(Math.PI - h);
    ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(7, 8); ctx.lineTo(0, 4); ctx.lineTo(-7, 8); ctx.closePath();
    ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
    ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.font = 'italic 16px Georgia';
    ctx.textAlign = 'center';
    const q = HALF * 0.575; // the middle of each quarter
    for (const [name, x, z] of [['Ironside', -q, -q], ['Kessler Heights', q, -q], ['Saltmarsh', -q, q], ['Palm Row', q, q], ['Midtown', 0, 0], ['Docks', WORLD_LIMIT - 2, 200]]) {
      const [sx, sy] = toS(x, z);
      ctx.textAlign = name === 'Docks' ? 'right' : 'center'; // the docks strip is too narrow to centre on
      ctx.fillText(name, sx, sy);
    }
  }
}
