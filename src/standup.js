// Online mode: the stand-up race. Every round the room gets one meeting spot far from where players
// start; everyone races there, and once 3 in 4 of the room have made it the roll call for the daily
// stand-up is complete. The next stand-up moves somewhere else across town once 3 in 4 players
// have said they're ready for it (N / d-pad up), so a player who walked away can't hold up the room.
//
// No authority is needed for the spot: it is derived from the room code and the round number, so
// every client picks the same one. Votes are broadcast; the host (oldest player) starts the next round
// when QUORUM of the room has voted.
// Each player reports their own travel time; everyone sorts the roll call by those times.
import * as THREE from 'three';
import { BLOCKS, districtAt } from './city.js';

const RADIUS = 10;        // how close counts as "at the stand-up" (m)
const MIN_DIST = 330;     // a new spot is at least this far from where the round starts (m)
const COLOR = '#7dff9a';
const QUORUM = 0.75;       // share of the room that must arrive (roll call) and then vote ready (next stand-up)
const quorum = (n) => Math.ceil(n * QUORUM - 1e-9);

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const ord = (n) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
const clock = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// "<b>A</b>, <b>B</b>, <b>C</b> +4 more": keeps HUD lines short in a big room
const nameList = (ps, max = 4) => ps.slice(0, max).map((p) => `<b>${esc(p.name)}</b>`).join(', ')
  + (ps.length > max ? ` +${ps.length - max} more` : '');
// roll call panel geometry (px, must match #rollcall in style.css)
const PANEL_TOP = 216, PANEL_BOTTOM = 136, PANEL_PAD = 18; // clear of the top-right HUD and the toast
const ROW_H = 21, HEAD_H = 24, ROW_H_SMALL = 16, HEAD_H_SMALL = 20, SMALL_FROM = 11;

export class Standup {
  constructor(g) {
    this.g = g;
    this.round = 0;
    this.spot = null;
    this.t = 0;              // my time in this round (s)
    this.arr = new Map();    // peerId | 'me' -> travel time this round
    this.votes = new Set();  // peerId | 'me': ready for the next stand-up
    this.complete = false;   // everyone in the room is at the spot
    this.announced = false;  // the roll call result was shown this round
    this.uiT = 0;
    this.panel = document.getElementById('rollcall');

    // candidate spots: the sidewalk corner next to every intersection, plus the docks
    const c = g.city;
    this.spots = [];
    for (let i = 0; i <= BLOCKS; i++) {
      for (let j = 0; j <= BLOCKS; j++) {
        const bi = Math.min(i, BLOCKS - 1), bj = Math.min(j, BLOCKS - 1);
        const atX0 = i === bi, atZ0 = j === bj;
        const p = c.corner(bi, bj, atX0 ? (atZ0 ? 0 : 3) : (atZ0 ? 1 : 2));
        this.spots.push({ x: p.x, z: p.z });
      }
    }
    this.spots.push({ ...c.landmarks.docks.target });
    for (const s of this.spots) s.name = districtAt(s.x, s.z);
    this.origin = c.sidewalkMid(4, 4, 'n'); // where players join

    // same material type as the mission beam, so it shares that (already compiled) shader
    const geo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true);
    geo.translate(0, 0.5, 0);
    this.beam = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: COLOR, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    }));
    this.beam.scale.set(RADIUS * 0.6, 120, RADIUS * 0.6);
    this.beam.visible = false;
    g.scene.add(this.beam);
  }

  get active() { return this.g.net.online && this.round > 0; }

  // the spot for round r: the same on every client in the room
  spotFor(r) {
    let prev = this.origin, s = null;
    for (let k = 1; k <= r; k++) {
      const far = this.spots.filter((p) => Math.hypot(p.x - prev.x, p.z - prev.z) >= MIN_DIST);
      s = far[hash(`${this.g.net.code}:${k}`) % far.length];
      prev = s;
    }
    return s;
  }

  begin(r, announce = true) {
    if (r <= this.round) return;
    const g = this.g;
    this.round = r;
    this.spot = this.spotFor(r);
    this.t = 0;
    this.arr.clear();
    this.votes.clear();
    this.complete = false;
    this.announced = false;
    this.uiT = 0;
    this.beam.position.set(this.spot.x, 0, this.spot.z);
    this.beam.visible = true;
    this.panel?.classList.remove('hidden');
    if (announce) {
      const sub = r === 1
        ? `Room <b>${esc(g.net.code)}</b> · invite link on the pause screen (M)<br>Today's stand-up is in <b>${this.spot.name}</b>. Race there: roll call needs everyone.`
        : `The next stand-up is in <b>${this.spot.name}</b>. Race there!`;
      g.hud.big(r === 1 ? 'Stand-up race' : 'New stand-up', sub, 6, COLOR);
      g.audio.checkpoint();
    }
  }

  // ---------------------------------------------------------------- network
  // host -> everyone: the current round (sent on change, to new players, and every few seconds)
  sendRound(target) { const n = this.g.net; if (this.round) n.tx(n.aRnd, { r: this.round }, target); }
  sendArrival(target) {
    const n = this.g.net, t = this.arr.get('me');
    if (t != null) n.tx(n.aArr, { r: this.round, t: Math.round(t * 10) / 10 }, target);
  }
  sendVote(target) {
    const n = this.g.net;
    if (this.round) n.tx(n.aVote, { r: this.round, v: this.votes.has('me') ? 1 : 0 }, target);
  }
  peerJoined(id) {
    if (this.g.net.isHost()) this.sendRound(id);
    this.sendArrival(id);
    if (this.votes.has('me')) this.sendVote(id);
  }
  onRound(d) {
    const r = d.r | 0;
    if (r > this.round) this.begin(r);
  }
  onArrive(d, id) {
    const r = d.r | 0, t = +d.t;
    if (!(t >= 0)) return;
    if (r > this.round) this.begin(r);
    if (r !== this.round || this.arr.has(id)) return;
    this.arr.set(id, t);
    const rem = this.g.net.remotes.get(id);
    if (rem?.greeted) this.g.net.feed(`${rem.name} made it to stand-up (${ord(this.rank(t))}, ${clock(t)})`);
  }

  onVote(d, id) {
    const r = d.r | 0;
    if (r > this.round) this.begin(r);
    if (r !== this.round) return;
    const had = this.votes.has(id);
    if (d.v) this.votes.add(id); else this.votes.delete(id);
    const rem = this.g.net.remotes.get(id);
    if (rem?.greeted && !had && d.v) this.g.net.feed(`${rem.name} is ready for the next stand-up`);
  }

  rank(t) { let n = 1; for (const v of this.arr.values()) if (v < t) n++; return n; }

  // everyone currently in the room, with where they are
  people() {
    const g = this.g, s = this.spot, P = g.player.getPos();
    const out = [{ id: 'me', name: g.net.name + ' (you)', d: Math.hypot(P.x - s.x, P.z - s.z), me: true }];
    for (const r of g.net.remotes.values()) {
      if (!r.greeted || r.stale) continue;
      out.push({ id: r.id, name: r.name, d: r.hasState ? Math.hypot(r.x - s.x, r.z - s.z) : null, css: r.css });
    }
    for (const p of out) { p.t = this.arr.get(p.id); p.ready = this.votes.has(p.id); }
    return out;
  }

  // ---------------------------------------------------------------- loop (runs while paused too)
  update(dt) {
    const g = this.g, net = g.net;
    if (!net.online) {
      if (this.round) { this.round = 0; this.beam.visible = false; this.panel?.classList.add('hidden'); }
      return;
    }
    if (!this.round) this.begin(1, false);
    const pl = g.player, s = this.spot;
    const P = pl.getPos();
    if (!this.arr.has('me')) {
      this.t += dt;
      if (!pl.dead && Math.hypot(P.x - s.x, P.z - s.z) < RADIUS) {
        this.arr.set('me', this.t);
        this.sendArrival();
        const rank = this.rank(this.t);
        g.hud.toast(`At the stand-up: ${ord(rank)} (${clock(this.t)})`, 4);
        g.audio.checkpoint();
      }
    }

    const people = this.people();
    const missing = people.filter((p) => p.t == null);
    const hereN = people.length - missing.length, hereNeed = quorum(people.length);
    // players joining late can reopen the roll call until enough of them get there too
    this.complete = hereN >= hereNeed;
    const key = g.btn('D-pad ↑', 'D-pad ↑', 'N');
    if (this.complete && !this.announced) {
      this.announced = true;
      const order = people.filter((p) => p.t != null).sort((a, b) => a.t - b.t);
      const sub = order.length === 1
        ? 'Just you today. Invite the team from the pause screen (M).'
        : order.slice(0, 10).map((p, i) => `${i + 1}. ${esc(p.name)} <b>${clock(p.t)}</b>`).join(' · ')
          + (order.length > 10 ? ` · +${order.length - 10} more` : '');
      g.hud.big('Roll call complete', `${sub}<br>Press <b>${key}</b> when you're ready to move the stand-up.`, 7, COLOR);
      g.audio.fanfare(true);
    }
    // vote for the next stand-up (only once the roll call is complete; press again to take it back)
    if (this.complete && !g.paused && g.input.hit('KeyN')) {
      if (this.votes.has('me')) this.votes.delete('me'); else this.votes.add('me');
      this.sendVote();
      g.audio.pickup();
      this.uiT = 0;
    }
    const readyN = people.filter((p) => p.ready).length;
    const need = quorum(people.length);
    if (this.complete && readyN >= need && net.isHost()) { this.begin(this.round + 1); this.sendRound(); return; }

    this.uiT -= dt;
    if (this.uiT > 0) return;
    this.uiT = 0.25;
    const mine = this.arr.get('me');
    let obj;
    const ready = `${readyN}/${people.length} ready` + (need < people.length ? `, ${need} needed` : '');
    const late = mine == null ? ` (you're ${Math.round(Math.hypot(P.x - s.x, P.z - s.z))}&nbsp;m away)` : '';
    if (this.complete && !this.votes.has('me')) obj = `Roll call complete${late}. Press <b>${key}</b> when you're ready for the next stand-up · ${ready}`;
    else if (this.complete) obj = `You're ready · ${ready} · ${key} to take it back`;
    else if (mine == null) obj = `Race to the <b>daily stand-up</b> in ${s.name} · ${Math.round(Math.hypot(P.x - s.x, P.z - s.z))}&nbsp;m`;
    else obj = `You're at the stand-up. Waiting on ${nameList(missing)}`
      + (hereNeed < people.length ? ` · ${hereN}/${people.length} here, ${hereNeed} needed` : '');
    g.hud.objective(obj);
    this.drawPanel(people);
  }

  drawPanel(people) {
    if (!this.panel) return;
    const here = people.filter((p) => p.t != null).sort((a, b) => a.t - b.t);
    const away = people.filter((p) => p.t == null).sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9));
    here.forEach((p, i) => { p.rank = i + 1; });
    const list = here.concat(away);

    // as many rows as fit between the panel's top and the district name; compact rows in a big room
    const small = list.length >= SMALL_FROM;
    const rowH = small ? ROW_H_SMALL : ROW_H, headH = small ? HEAD_H_SMALL : HEAD_H;
    const maxRows = Math.max(3, Math.floor((innerHeight - PANEL_TOP - PANEL_BOTTOM - PANEL_PAD - headH) / rowH));
    let shown = list, hidden = [];
    if (list.length > maxRows) {
      // keep yourself and the podium, then whoever the room is still waiting on, then the other finishers
      const keep = new Set(list.filter((p) => p.me));
      for (const p of here.slice(0, 3).concat(away, here)) { if (keep.size >= maxRows - 1) break; keep.add(p); }
      shown = list.filter((p) => keep.has(p));
      hidden = list.filter((p) => !keep.has(p));
    }

    const row = (p) => {
      const cls = p.t != null ? 'here' : 'away';
      const val = p.t != null ? clock(p.t) : p.d != null ? `${Math.round(p.d)} m` : '…';
      const mark = p.t != null ? `${p.rank}` : '·';
      const rdy = this.complete && p.ready ? '<b>READY</b>' : '';
      return `<div class="${cls}${p.me ? ' me' : ''}"><i>${mark}</i><span>${esc(p.name)}</span>${rdy}<em>${val}</em></div>`;
    };
    let more = '';
    if (hidden.length) {
      const hHere = hidden.filter((p) => p.t != null).length, hAway = hidden.length - hHere;
      const what = [hHere && `${hHere} here`, hAway && `${hAway} coming`].filter(Boolean).join(', ');
      more = `<div class="more"><i></i><span>+${hidden.length} more (${what})</span></div>`;
    }
    const html = `<h4>Roll call · ${this.spot.name} <small>${here.length}/${people.length}</small></h4>`
      + shown.map(row).join('') + more;
    this.panel.classList.toggle('small', small);
    if (html !== this.lastPanel) { this.panel.innerHTML = html; this.lastPanel = html; }
  }

  blips() {
    if (!this.active) return [];
    return [{ x: this.spot.x, z: this.spot.z, c: COLOR, r: 7, label: 'S', sticky: true }];
  }
}
