// Online multiplayer. Rooms go through the RTW relay server (src/relay.js, server/relay.mjs) when
// VITE_RELAY_URL is set, otherwise (or if it can't be reached) peer-to-peer over WebRTC (Trystero,
// Nostr relays for signalling only). Both expose the same room API, so the rest of this file doesn't care.
// Model: every client owns its own player and the car it drives. Ambient traffic,
// pedestrians, police and missions stay local. Damage is applied by the victim.
import * as THREE from 'three';
import { joinRoom } from 'trystero';
import { joinRelay } from './relay.js';
import { createHumanoid, animateHumanoid, setDead, humanoidLOD } from './humanoid.js';
import { Vehicle } from './vehicle.js';
import { WEAPONS, hitscan } from './weapons.js';
import { wrapAngle } from './util.js';
import { toLocal } from './physics.js';
import { sw } from './safe.js';

const APP_ID = 'run-this-world-rtw-v1';

// TURN relay for players whose networks block direct connections (phone hotspots, CGNAT,
// office/school Wi-Fi). Credentials come from VITE_TURN_* at build time (.env.local / CI secrets).
function turnServers() {
  const env = import.meta.env;
  const host = env.VITE_TURN_HOST, username = env.VITE_TURN_USERNAME, credential = env.VITE_TURN_CREDENTIAL;
  if (!host || !username || !credential) return [];
  return [
    `turn:${host}:80`,
    `turn:${host}:80?transport=tcp`,
    `turn:${host}:443`,
    `turns:${host}:443?transport=tcp`,
  ].map((urls) => ({ urls, username, credential }));
}
const params = new URLSearchParams(location.search);
// ?relay forces every WebRTC connection through TURN (for testing TURN).
const FORCE_RELAY = params.has('relay');
// The relay server: VITE_RELAY_URL at build time. ?p2p skips it; ?server=ws://localhost:PORT points
// at a local one (local addresses only, so a shared link can't send players somewhere else).
function relayUrl() {
  if (params.has('p2p')) return null;
  const s = params.get('server');
  if (s && /^wss?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(s)) return s;
  return import.meta.env.VITE_RELAY_URL || null;
}
const SEND_DT = 1 / 15;     // state packets per second
const DELAY = 0.12;         // remote entities are drawn this far in the past (s)
const COLORS = ['#2f7bd9', '#2fae5a', '#e0a020', '#8e44c9', '#16a5a5', '#d94f8a', '#e8e8e8', '#ff7a1a'];
const RUN_MIN = 4.5;        // m/s: a car this fast knocks a player down (same as pedestrians)
const RUN_DMG = 7;          // damage per m/s of the car, as for pedestrians
const SKINS = [0xf1c27d, 0xd9a066, 0xa66a3f, 0x7a4a2a, 0xe8b996];

const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function randomRoomCode() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}
export function newNetId() { return Math.random().toString(36).slice(2, 10); }
export function cleanName(n) { return String(n || '').replace(/[^\w .'-]/g, '').trim().slice(0, 16) || 'Player'; }

function tagTexture(name, stars, color) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 72;
  const g = c.getContext('2d');
  g.font = 'bold 30px Arial, sans-serif';
  const w = Math.min(248, g.measureText(name).width + 30);
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.beginPath(); g.roundRect(128 - w / 2, 4, w, 40, 10); g.fill();
  g.fillStyle = color; g.fillRect(128 - w / 2 + 8, 16, 6, 16);
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(name, 132, 25);
  if (stars > 0) { g.font = 'bold 22px Arial'; g.fillStyle = '#ffd23a'; g.fillText('★'.repeat(stars), 128, 60); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

class Remote {
  constructor(net, id) {
    this.net = net; this.id = id;
    this.name = 'Player'; this.since = Infinity; this.greeted = false;
    const h = hashStr(id);
    this.css = COLORS[h % COLORS.length];
    const col = new THREE.Color(this.css).getHex();
    this.snaps = []; this.off = null; this.hasState = false;
    this.lastRx = performance.now() / 1000; this.stale = false;
    this.x = 0; this.y = 0; this.z = 0; this.h = 0; this.phase = 0;
    this.onFoot = false; this.dead = 0; this.wl = 0;
    this.runCd = 0;          // s until our car can knock them down again
    this.car = null; this.carId = null;
    this.model = createHumanoid({ skin: SKINS[(h >> 4) % SKINS.length], shirt: col, sleeves: col, pants: 0x23262d, hair: 0x18120e, shoes: 0xeeeeee });
    this.model.visible = false;
    this.tagMat = new THREE.SpriteMaterial({ depthWrite: false, transparent: true });
    this.tag = new THREE.Sprite(this.tagMat);
    this.tag.scale.set(2.6, 0.73, 1);
    this.tag.renderOrder = 5;
    this.tag.visible = false;
    this.drawTag();
    net.g.scene.add(this.model, this.tag);
  }
  drawTag() {
    if (this.tagMat.map) this.tagMat.map.dispose();
    this.tagMat.map = tagTexture(this.name, this.wl, this.css);
    this.tagMat.needsUpdate = true;
    this.tagKey = this.name + this.wl;
  }
  dispose() {
    this.net.g.scene.remove(this.model, this.tag);
    if (this.tagMat.map) this.tagMat.map.dispose();
    this.tagMat.dispose();
  }
}

export class Net {
  constructor(g) {
    this.g = g;
    this.room = null;
    this.code = null;
    this.selfId = null;
    this.since = Date.now();
    this.remotes = new Map();
    this.sendT = 0; this.clockT = 0;
    this.lastHitBy = null; this.lastHitT = -99;
    this.failed = new Set();
    this.name = cleanName(localStorage.getItem('rtw-name') || 'Player' + Math.floor(10 + Math.random() * 90));
    this.statusEl = document.getElementById('netbar');
    this.feedEl = document.getElementById('feed');
  }

  get online() { return !!this.room; }

  setName(n) {
    this.name = cleanName(n);
    try { localStorage.setItem('rtw-name', this.name); } catch { /* storage unavailable */ }
    if (this.room) this.tx(this.aHi, this.hello());
  }

  inviteLink() { return `${location.origin}${location.pathname}#room=${this.code}`; }

  join(code) {
    if (this.room) return;
    this.code = code;
    const url = relayUrl();
    this.connect(url ? joinRelay(url, APP_ID, code) : this.p2pRoom(code));
  }

  p2pRoom(code) {
    const turn = turnServers();
    const config = { appId: APP_ID };
    if (turn.length) config.turnConfig = turn;
    if (FORCE_RELAY) config.rtcConfig = { iceTransportPolicy: 'relay' };
    const room = joinRoom(config, 'rtw-' + code);
    room.transport = 'p2p';
    return room;
  }

  connect(room) {
    this.room = room;
    this.transport = room.transport;
    const mk = (ns, fn) => {
      const a = room.makeAction(ns);
      a.onMessage((data, ctx) => {
        try { fn.call(this, data, ctx.peerId); } catch (e) { console.warn('[net]', ns, e); }
      });
      return a;
    };
    this.aHi = mk('hi', this.onHi);
    this.aSt = mk('st', this.onState);
    this.aShot = mk('shot', this.onShot);
    this.aHit = mk('hit', this.onHit);
    this.aBoom = mk('boom', this.onBoom);
    this.aProp = mk('prop', this.onProp);
    this.aDown = mk('down', this.onDown);
    this.aClk = mk('clk', this.onClock);
    const su = this.g.standup;
    this.aRnd = mk('rnd', (d, id) => su.onRound(d, id));
    this.aArr = mk('arr', (d, id) => su.onArrive(d, id));
    this.aVote = mk('vote', (d, id) => su.onVote(d, id));
    room.onPeerJoin(({ peerId }) => {
      this.failed.delete(peerId);
      this.remote(peerId);
      this.tx(this.aHi, this.hello(), peerId);
      if (this.isHost()) this.tx(this.aClk, this.clock(), peerId);
      this.g.standup.peerJoined(peerId);
      this.status();
    });
    room.onPeerLeave(({ peerId }) => this.drop(peerId));
    room.onError?.((e) => {
      console.warn('[net] room error', e?.code, e?.message);
      if (room !== this.room) return;
      if (e?.code === 'relay-unreachable') {
        // game server down or blocked: everyone in this situation meets peer-to-peer instead
        this.feed("Couldn't reach the game server: connecting players directly");
        room.leave();
        this.room = null;
        this.connect(this.p2pRoom(this.code));
        return;
      }
      if (e?.code === 'room-full') {
        this.feed(`Room ${this.code} is full (${e.max} players). Start a new room from the title screen.`);
        return;
      }
      if (e?.code === 'peer-connect-failed' && e.peerId && !this.failed.has(e.peerId)) {
        this.failed.add(e.peerId);
        this.feed("Couldn't connect to a player: a network is blocking the connection");
      }
    });
    room.getSelf().then((s) => { if (room === this.room) this.selfId = s.peerId; }).catch(() => {});
    // relay: a tab that loses its id to a duplicate of itself rejoins under a new one
    room.onSelf?.((id) => { if (room === this.room) { this.selfId = id; this.status(); } });
    // tell the others right away instead of waiting for the connection to time out
    if (!this.pagehide) {
      this.pagehide = true;
      addEventListener('pagehide', () => { this.room?.leave().catch(() => {}); });
    }
    this.status();
  }

  tx(action, data, target) {
    if (!action) return;
    action.send(data, target ? { target } : undefined).catch(() => { /* peer gone */ });
  }

  hello() { return { n: this.name, s: this.since }; }
  clock() { return { s: this.g.sky.time, l: this.g.city.lightClock }; }

  remote(id) {
    let r = this.remotes.get(id);
    if (!r) { r = new Remote(this, id); this.remotes.set(id, r); }
    return r;
  }

  drop(id) {
    const r = this.remotes.get(id);
    if (!r) return;
    if (r.car) this.releaseCar(r);
    r.dispose();
    this.remotes.delete(id);
    if (r.greeted) this.feed(`${r.name} left`);
    this.status();
  }

  hostId() {
    let best = { id: this.selfId || '', s: this.since };
    for (const r of this.remotes.values()) {
      if (r.since < best.s || (r.since === best.s && r.id < best.id)) best = { id: r.id, s: r.since };
    }
    return best.id;
  }
  isHost() { return this.hostId() === (this.selfId || ''); }

  // ---------------------------------------------------------------- UI
  status() {
    const el = this.statusEl;
    if (!el) return;
    if (!this.room) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const live = [...this.remotes.values()].filter((r) => r.greeted && !r.stale);
    const n = live.length + 1;
    el.innerHTML = `<i></i>ONLINE · ROOM <b>${this.code}</b> · ${n} player${n === 1 ? '' : 's'}`;
    el.classList.toggle('alone', n === 1);
    const list = document.getElementById('netplayers');
    if (list) {
      const names = [this.name + ' (you)', ...live.map((r) => r.name)];
      list.textContent = names.join(' · ');
    }
  }

  feed(text) {
    if (!this.feedEl) return;
    const d = document.createElement('div');
    d.textContent = text;
    this.feedEl.appendChild(d);
    while (this.feedEl.children.length > 5) this.feedEl.firstChild.remove();
    setTimeout(() => { d.classList.add('fade'); setTimeout(() => d.remove(), 600); }, 6000);
  }

  blips() {
    const out = [];
    for (const r of this.remotes.values()) {
      if (r.hasState) out.push({ x: r.x, z: r.z, c: r.css, r: 4.5, sticky: true });
    }
    return out;
  }

  // ---------------------------------------------------------------- outgoing
  update(dt) {
    if (!this.room) return;
    const g = this.g;
    this.sendT += dt;
    if (this.sendT >= SEND_DT) {
      this.sendT = 0;
      if (this.remotes.size) this.tx(this.aSt, this.state());
    }
    this.clockT += dt;
    if (this.clockT > 3) {
      this.clockT = 0;
      if (this.isHost() && this.remotes.size) { this.tx(this.aClk, this.clock()); this.g.standup.sendRound(); }
    }
    const now = performance.now() / 1000;
    for (const r of [...this.remotes.values()]) {
      const quiet = now - r.lastRx;
      if (quiet > 60) { this.drop(r.id); continue; }
      if (quiet > 15) {
        // tab in the background or connection lost: hide them until they speak again
        if (!r.stale) {
          r.stale = true; r.hasState = false; r.snaps.length = 0;
          r.model.visible = false; r.tag.visible = false;
          if (r.car) this.releaseCar(r);
          this.status();
        }
        continue;
      }
      this.render(r, now, dt);
    }

    this.runOver(dt);
    // keep the local player from walking through remote players
    const p = g.player;
    if (!p.vehicle && !p.dead) {
      for (const r of this.remotes.values()) {
        if (!r.onFoot || r.dead) continue;
        const dx = p.x - r.x, dz = p.z - r.z, d = Math.hypot(dx, dz);
        if (d < 0.7 && d > 1e-4) { p.x = r.x + (dx / d) * 0.7; p.z = r.z + (dz / d) * 0.7; }
      }
    }
  }

  // the driver decides run-overs, as the shooter decides shots: what hits on their screen counts, and the
  // victim applies it (onHit 'v'). Otherwise lag on both sides lets a car pass straight through people.
  runOver(dt) {
    const g = this.g, v = g.player.vehicle;
    for (const r of this.remotes.values()) if (r.runCd > 0) r.runCd -= dt;
    if (!v || v.dead) return;
    const spd = Math.hypot(v.vx, v.vz);
    if (spd < RUN_MIN) return;
    for (const r of this.remotes.values()) {
      if (!r.hasState || r.stale || !r.onFoot || r.dead || r.runCd > 0) continue;
      if (Math.abs(v.x - r.x) > 5 || Math.abs(v.z - r.z) > 5 || r.y > v.y + 0.8) continue;
      const [lx, lz] = toLocal(v, r.x, r.z);
      if (Math.abs(lx) > v.t.wid / 2 + 0.35 || Math.abs(lz) > v.t.len / 2 + 0.35) continue;
      r.runCd = 1;
      this.tx(this.aHit, { d: r2(spd * RUN_DMG), k: 'v', v: [r2(v.vx), r2(v.vz)] }, r.id);
      g.fx.blood(r.x, r.y + 1, r.z, v.vx, v.vz);
      g.audio.thud(0);
      v.vx *= 0.92; v.vz *= 0.92;
    }
  }

  state() {
    const g = this.g, p = g.player, v = p.vehicle;
    const s = {
      t: r3(performance.now() / 1000),
      p: [r2(p.x), r2(p.y), r2(p.z)], h: r3(p.heading), v: [r2(p.vx), r2(p.vz)],
      po: p.punchT > 0 ? 2 : p.aiming || p.shootPoseT > 0 ? 1 : 0,
      w: p.weapon, d: p.dead ? (p.downKind === 'busted' ? 2 : 1) : 0,
      pt: r2(-g.camRig.pitch * 0.8), wl: g.wanted.level,
    };
    if (v) {
      if (!v.netId) v.netId = newNetId();
      s.c = {
        id: v.netId, ty: v.type, co: v.color,
        p: [r2(v.x), r2(v.y), r2(v.z)], h: r3(v.heading), v: [r2(v.vx), r2(v.vz)],
        sp: r2(v.speed), st: r2(v.steerVis), th: v.inputs.throttle, hb: v.inputs.handbrake ? 1 : 0,
        si: v.siren ? 1 : 0, hp: r2(Math.max(0, v.health) / v.t.hp),
      };
    }
    return s;
  }

  sendShot(w, o, d, m, tMin) {
    if (!this.room) return;
    this.tx(this.aShot, { w, o: [r2(o.x), r2(o.y), r2(o.z)], d: [r3(d.x), r3(d.y), r3(d.z)], m: [r2(m.x), r2(m.y), r2(m.z)], tm: r2(tMin || 0) });
  }
  sendHit(peerId, dmg, kind, netId) {
    if (!this.room) return;
    this.tx(this.aHit, { d: r2(dmg), k: kind, n: netId || null }, peerId);
  }
  sendBoom(v) {
    if (!this.room || !v.netId) return;
    this.tx(this.aBoom, { n: v.netId, p: [r2(v.x), r2(v.y + 0.8), r2(v.z)] });
  }
  // a lamp post, signal or bin the local player knocked over (props are numbered the same on every client)
  sendProp(p, vx, vz, imp) {
    if (!this.room) return;
    this.tx(this.aProp, { i: p.id, v: [r2(vx), r2(vz)], m: r2(imp) });
  }
  sendDown(kind) {
    if (!this.room) return;
    const by = this.g.time - this.lastHitT < 6 ? this.lastHitBy : null;
    this.tx(this.aDown, { k: kind, by });
    const killer = by && this.remotes.get(by);
    if (killer && kind === 'dead') this.feed(sw(`${killer.name} tapped you out`, `${killer.name} flatlined you`));
  }

  // targets for the local player's hitscan
  targets() {
    const out = [];
    for (const r of this.remotes.values()) if (r.hasState && r.onFoot && !r.dead) out.push(r);
    return out;
  }

  // ---------------------------------------------------------------- incoming
  onHi(d, id) {
    const r = this.remote(id);
    const first = !r.greeted;
    const since = typeof d.s === 'number' ? d.s : Infinity;
    // same id, new page: they reloaded and the relay gave them their place back before anyone saw them
    // leave. Their new page knows nobody yet, so greet them again as if they had just joined.
    const rejoined = !first && since !== r.since;
    r.name = cleanName(d.n);
    r.since = since;
    r.greeted = true;
    if (r.tagKey !== r.name + r.wl) r.drawTag();
    if (first) {
      this.feed(`${r.name} joined`);
      this.g.audio.pickup();
    }
    if (rejoined) {
      r.snaps.length = 0; r.off = null; r.hasState = false; r.stale = false;
      if (r.car) this.releaseCar(r);
      this.g.standup.peerReset(id);
      this.tx(this.aHi, this.hello(), id);
      if (this.isHost()) this.tx(this.aClk, this.clock(), id);
      this.g.standup.peerJoined(id);
    }
    this.status();
  }

  onState(d, id) {
    const r = this.remote(id);
    if (typeof d.t !== 'number' || !Array.isArray(d.p)) return;
    const now = performance.now() / 1000;
    r.lastRx = now;
    if (r.stale) { r.stale = false; this.status(); }
    let last = r.snaps[r.snaps.length - 1];
    // their clock jumped back: a reloaded page (its clock starts at 0 again), so start over
    if (last && d.t < last.t - 2) { r.snaps.length = 0; r.off = null; last = null; }
    const off = now - d.t;
    if (r.off === null || off < r.off) r.off = off;
    else r.off += (off - r.off) * 0.02;
    if (last && d.t <= last.t) return;
    r.snaps.push(d);
    if (r.snaps.length > 40) r.snaps.shift();
    if (d.wl !== r.wl) { r.wl = d.wl | 0; r.drawTag(); }
  }

  onShot(d, id) {
    const g = this.g, r = this.remotes.get(id);
    if (!r || !WEAPONS[d.w]) return;
    const m = { x: d.m[0], y: d.m[1], z: d.m[2] };
    const dist = g.distToListener(m.x, m.z);
    if (d.w === 'fist') { if (dist < 25) g.audio.punch(); return; }
    const w = WEAPONS[d.w];
    for (let i = 0; i < w.pellets; i++) {
      let dx = d.d[0] + (Math.random() - 0.5) * 2 * w.spread;
      let dy = d.d[1] + (Math.random() - 0.5) * 2 * w.spread;
      let dz = d.d[2] + (Math.random() - 0.5) * 2 * w.spread;
      const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      // replays only touch the local ambient world; players are damaged by explicit hit messages
      const h = hitscan(g, d.o[0], d.o[1], d.o[2], dx, dy, dz, w.range, null, d.tm || 0, true);
      if (i < 3) g.fx.tracer(m.x, m.y, m.z, h.x, h.y, h.z);
      if (h.type === 'ped') h.ped.takeDamage(w.dmg, false, dx, dz);
      else if (h.type === 'vehicle') { h.vehicle.damage(w.dmg * 0.9, false, g); g.fx.sparks(h.x, h.y, h.z, 5); }
      else if (h.type === 'world' || h.type === 'ground') { g.fx.sparks(h.x, h.y, h.z, 3); g.fx.dust(h.x, h.y, h.z); }
    }
    g.fx.muzzle(m.x, m.y, m.z);
    g.audio.shot(d.w, dist);
    g.peds.gunshot(m.x, m.z, 40, false, null);
    g.vehicles.panicNear(m.x, m.z, 40);
  }

  onHit(d, id) {
    const g = this.g, p = g.player;
    const dmg = Math.min(200, Math.max(0, +d.d || 0));
    this.lastHitBy = id; this.lastHitT = g.time;
    if (d.k === 'p') {
      if (p.vehicle || p.dead) return;
      p.takeDamage(dmg, 'shot');
      g.fx.blood(p.x, p.y + 1.2, p.z, 0, 0);
    } else if (d.k === 'v') {
      // run over by their car (see runOver)
      if (p.vehicle || p.dead || p.carHitCd > 0) return;
      const vx = +d.v?.[0] || 0, vz = +d.v?.[1] || 0;
      p.carHitCd = 0.8;
      p.takeDamage(dmg, 'car');
      p.vx = vx * 1.2; p.vz = vz * 1.2; p.vy = 4; p.grounded = false; p.knockT = 0.7;
      g.fx.blood(p.x, p.y + 1, p.z, vx, vz);
      g.audio.thud(0);
    } else if (d.k === 'c') {
      const v = g.vehicles.list.find((x) => x.netId === d.n && !x.remote);
      if (!v) return;
      v.damage(dmg, false, g);
      g.fx.sparks(v.x, v.y + 0.8, v.z, 4);
      if (v === p.vehicle && Math.random() < 0.25) p.takeDamage(dmg * 0.5, 'shot');
    }
  }

  onBoom(d) {
    const g = this.g;
    const v = d.n && g.vehicles.list.find((x) => x.netId === d.n);
    if (v) { if (!v.dead) v.explode(g, true); return; }
    if (Array.isArray(d.p)) g.explode(d.p[0], d.p[1], d.p[2], null, false);
  }

  onProp(d) {
    const props = this.g.city.props, p = props.list[d.i | 0];
    if (!p || !Array.isArray(d.v)) return;
    props.knock(p, +d.v[0] || 0, +d.v[1] || 0, Math.min(40, +d.m || 0), this.g);
  }

  onDown(d, id) {
    const r = this.remotes.get(id);
    if (!r) return;
    if (d.k === 'busted') { this.feed(sw(`${r.name} got caught`, `${r.name} got locked up`)); return; }
    if (d.by && d.by === this.selfId) {
      this.feed(sw(`You tapped out ${r.name}`, `You flatlined ${r.name}`));
      this.g.player.money += 100;
      this.g.hud.toast('+$100');
      this.g.audio.cash();
    } else if (d.by && this.remotes.has(d.by)) this.feed(sw(`${this.remotes.get(d.by).name} tapped out ${r.name}`, `${this.remotes.get(d.by).name} flatlined ${r.name}`));
    else this.feed(sw(`${r.name} tapped out`, `${r.name} got flatlined`));
  }

  onClock(d, id) {
    if (id !== this.hostId()) return;
    const g = this.g;
    if (typeof d.s === 'number') {
      let diff = d.s - g.sky.time;
      if (diff > 12) diff -= 24; else if (diff < -12) diff += 24;
      if (Math.abs(diff) > 0.02) g.sky.time = ((d.s % 24) + 24) % 24;
    }
    if (typeof d.l === 'number' && Math.abs(d.l - g.city.lightClock) > 0.25) g.city.lightClock = d.l;
  }

  // ---------------------------------------------------------------- remote rendering
  render(r, now, dt) {
    const g = this.g, S = r.snaps;
    if (!S.length) return;
    const rt = now - r.off - DELAY;
    let a = S[0], b = S[0], f = 0, ext = 0;
    if (rt >= S[S.length - 1].t) { a = b = S[S.length - 1]; ext = Math.min(rt - a.t, 0.25); }
    else if (rt > S[0].t) {
      for (let i = 0; i < S.length - 1; i++) {
        if (rt >= S[i].t && rt < S[i + 1].t) { a = S[i]; b = S[i + 1]; f = (rt - a.t) / (b.t - a.t || 1); break; }
      }
    }
    while (S.length > 2 && S[1].t < rt - 1) S.shift();
    r.hasState = true;

    // car ownership changes follow the displayed snapshot
    const c = a.c;
    if (c && (!r.car || r.carId !== c.id || r.car.removed)) this.attachCar(r, c);
    else if (!c && r.car) this.releaseCar(r);

    r.dead = a.d || 0;
    if (c && r.car) {
      const bc = b.c && b.c.id === c.id ? b.c : c;
      const v = r.car;
      v.x = c.p[0] + (bc.p[0] - c.p[0]) * f + c.v[0] * ext;
      v.y = c.p[1] + (bc.p[1] - c.p[1]) * f;
      v.z = c.p[2] + (bc.p[2] - c.p[2]) * f + c.v[1] * ext;
      v.heading = c.h + wrapAngle(bc.h - c.h) * f;
      v.vx = c.v[0]; v.vz = c.v[1]; v.speed = c.sp; v.steerVis = c.st;
      v.inputs.throttle = c.th; v.inputs.handbrake = !!c.hb; v.siren = !!c.si && !v.dead;
      if (!v.dead) {
        v.health = c.hp * v.t.hp;
        if (c.hp < 0.35) {
          v.smokeT -= dt;
          if (v.smokeT <= 0) {
            v.smokeT = c.hp <= 0 ? 0.04 : 0.12;
            const fx = Math.sin(v.heading), fz = Math.cos(v.heading);
            g.fx.smoke(v.x + fx * v.t.len * 0.35, v.y + v.t.h * 0.7, v.z + fz * v.t.len * 0.35, c.hp < 0.15);
            if (c.hp <= 0) g.fx.fire(v.x + fx * v.t.len * 0.3, v.y + v.t.h * 0.6, v.z + fz * v.t.len * 0.3);
          }
        }
      }
      r.x = v.x; r.y = v.y; r.z = v.z; r.h = v.heading;
      r.onFoot = false;
      if (v.t.bike) { if (v.mounted !== r.model && !v.dead) v.mount(r.model); }
      else r.model.visible = false;
      r.tag.position.set(v.x, v.y + v.t.h + 1.1, v.z);
    } else {
      r.x = a.p[0] + (b.p[0] - a.p[0]) * f + a.v[0] * ext;
      r.y = a.p[1] + (b.p[1] - a.p[1]) * f;
      r.z = a.p[2] + (b.p[2] - a.p[2]) * f + a.v[1] * ext;
      r.h = a.h + wrapAngle(b.h - a.h) * f;
      r.onFoot = true;
      const m = r.model;
      m.visible = true;
      m.position.set(r.x, r.y, r.z);
      m.rotation.y = r.h;
      const spd = r.dead ? 0 : Math.hypot(a.v[0], a.v[1]);
      r.phase += dt * spd * (spd > 6 ? 2.3 : 3.0);
      const isDead = r.dead === 1;
      if (m.userData.netDead !== isDead) { setDead(m, isDead); m.userData.netDead = isDead; }
      if (!isDead) {
        const pose = r.dead === 2 ? 'hands' : a.po === 2 ? 'punch' : a.po === 1 ? 'aim' : null;
        animateHumanoid(m, r.phase, Math.min(1, spd / 3), pose, a.pt || 0);
      }
      m.userData.gun.visible = !WEAPONS[a.w]?.melee && !isDead;
      r.tag.position.set(r.x, r.y + 2.35, r.z);
    }
    r.tag.visible = r.dead !== 1 && g.distToListener(r.x, r.z) < 160;
    // same distance rules as pedestrians: shadows only up close, no body far away
    const cam = g.camera.position;
    humanoidLOD(r.model, Math.hypot(r.x - cam.x, r.z - cam.z));
  }

  attachCar(r, c) {
    const g = this.g;
    if (r.car) this.releaseCar(r);
    let v = g.vehicles.list.find((x) => x.netId === c.id && !x.removed);
    if (v && v === g.player.vehicle) { v.netId = newNetId(); v = null; }
    if (v && v.remote && v.remote !== r.id) v = null;
    if (!v) {
      // the car they just took may exist here too (e.g. their car on the stand-up starting grid): replace it
      for (const o of [...g.vehicles.list]) {
        if (o.remote || o === g.player.vehicle || o.keep || o.dead || o.type !== c.ty) continue;
        if (Math.hypot(o.x - c.p[0], o.z - c.p[2]) < 3) g.vehicles.remove(o);
      }
      v = g.vehicles.add(new Vehicle(c.ty, c.p[0], c.p[2], c.h, c.co));
    }
    v.ai = null;
    v.netId = c.id;
    v.remote = r.id;
    v.keep = true;
    v.driver = 'remote';
    v.parked = false;
    v.setDriverVisible(!v.dead);
    r.car = v; r.carId = c.id;
  }

  releaseCar(r) {
    const v = r.car;
    r.car = null; r.carId = null;
    if (v && v.mounted === r.model) v.dismount(this.g.scene);
    if (!v || v.removed) return;
    // the car stays behind as an ordinary local car
    v.remote = null;
    v.keep = false;
    v.driver = null;
    v.siren = false;
    v.setDriverVisible(false);
    v.inputs.throttle = 0; v.inputs.steer = 0; v.inputs.handbrake = false;
  }
}
