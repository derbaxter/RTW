// Online mode: the stand-up race. It opens with a warm-up: the spot stays hidden while the team joins,
// and once 3 in 4 of the room are ready (N) everyone is put back on the start line for a 5-4-3-2-1. Every round the room gets one meeting spot far from where players
// start; everyone races there, and once 3 in 4 of the room have made it the roll call for the daily
// stand-up is complete. The next stand-up moves somewhere else across town once 3 in 4 players
// have said they're ready for it (N / d-pad up), so a player who walked away can't hold up the room.
// Every round starts the same way: back on the starting grid with fresh cars, a 5-second countdown, then the spot.
// Joining a room mid-round: during the countdown you line up and start with everyone (the host sends what is
// left of it); during the race you get your car on the grid and go straight away; once the roll call is in you
// stay where you are. Either way you're "late" for that round: you can race, arrive and vote, but the roll call
// doesn't wait for you. Every client decides who is late from when it first saw them, so it needs no messages.
// A race lasts LIMIT seconds from GO: then the roll call closes, and whoever hasn't made it is placed behind
// the finishers by how far from the spot they were (each player reports their own distance, like their time).
//
// No authority is needed for the spot: it is derived from the room code and the round number, so
// every client picks the same one. Votes are broadcast; the host (oldest player) starts the next round
// when QUORUM of the room has voted.
// Each player reports their own travel time; everyone sorts the roll call by those times.
import * as THREE from 'three';
import { BLOCKS, MID, ROAD, districtAt } from './city.js';

const RADIUS = 10;        // how close counts as "at the stand-up" (m)
const MIN_DIST = 330;     // a spot is at least this far from the starting grid (m)
const COLOR = '#7dff9a';
const COUNTDOWN = 5;       // s on the start line before the spot is revealed
const LIMIT = 45;          // s from GO until the race ends; whoever isn't there is ranked by distance
// starting grid: the four roads out of the crossroads, east first; on each, a car on both curbs every GRID_DT m
const ARMS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const GRID_T0 = 12, GRID_DT = 6.5; // m from the crossroads to the first car / between cars (8 fit a block)
const CURB = 5.6, STAND = 8;       // m from the road centre: parked cars, players on the sidewalk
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
    this.rt = 0;             // race clock: s since GO, kept in step with the host's
    this.over = false;       // the race's LIMIT ran out
    this.watching = false;   // joined once the roll call was in: not in this race
    this.arr = new Map();    // peerId | 'me' -> travel time this round
    this.short = new Map();  // peerId | 'me' -> m from the spot when time ran out (didn't make it)
    this.votes = new Set();  // peerId | 'me': ready for the next stand-up
    this.complete = false;   // everyone in the room is at the spot
    this.announced = false;  // the roll call result was shown this round
    this.uiT = 0;
    this.count = 0;          // countdown left before the spot is revealed (s)
    this.warm = false;       // the warm-up was announced
    this.late = new Set();   // peerId | 'me': joined after this round's race started (the roll call doesn't wait for them)
    this.pending = [];       // arrivals and votes for a round we haven't been told about yet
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
    this.origin = c.sidewalkMid(MID, MID, 'n'); // where players join
    this.grid = c.nodePos(MID, MID);            // the crossroads every race starts from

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

  get active() { return this.g.net.online && this.round > 0 && this.count <= 0; }

  // the spot for round r: the same on every client in the room. Every race starts from the grid, so each
  // spot is far from there, and in another part of town from the one before it.
  spotFor(r) {
    const o = this.origin, d = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
    let prev = null, s = null;
    for (let k = 1; k <= r; k++) {
      const far = this.spots.filter((p) => d(p, o) >= MIN_DIST && (!prev || (d(p, prev) >= MIN_DIST && p.name !== prev.name)));
      s = far[hash(`${this.g.net.code}:${k}`) % far.length];
      prev = s;
    }
    return s;
  }

  // every round: everyone starts from the same line at the same moment, and the spot is revealed on GO.
  // count: countdown left (the host's, for a player who joins during it); 0 = the race is already on, and
  // voting = so is the vote for the next one: a player who just joined the room.
  // e: how long the race has been on (the host's clock), for a player who joins it
  begin(r, count = COUNTDOWN, voting = false, e = 0) {
    if (r <= this.round) return;
    this.round = r;
    this.spot = this.spotFor(r);
    this.t = 0;
    this.rt = count > 0 ? 0 : Math.max(0, e);
    this.over = false;
    this.watching = count <= 0 && voting;
    this.beep = 6;
    this.arr.clear();
    this.short.clear();
    this.votes.clear();
    this.complete = false;
    this.announced = false;
    this.late.clear();
    this.uiT = 0;
    this.beam.position.set(this.spot.x, 0, this.spot.z);
    this.beam.visible = false;
    this.panel?.classList.remove('hidden');
    if (count > 0) {
      this.lineUp();
      this.count = count;
      this.tick = Math.ceil(count) + 1;
    } else {
      this.late.add('me');
      this.count = 0;
      this.announced = voting; // the roll call was before our time
      if (!voting) this.lineUp(true);
      this.reveal(voting ? 'vote' : 'late');
    }
    // whatever arrived for this round before we knew about it
    const p = this.pending;
    this.pending = p.filter(([, d]) => (d.r | 0) > r);
    for (const [fn, d, id] of p) if ((d.r | 0) === r) fn.call(this, d, id);
  }

  reveal(how = 'go') {
    const g = this.g, at = `<b>${this.spot.name}</b>`;
    this.beam.visible = true;
    if (how === 'late') g.hud.big('Race on', `You joined mid-race. The stand-up is in ${at}: go!`, 5, COLOR);
    else if (how === 'vote') {
      const key = g.btn('D-pad ↑', 'D-pad ↑', 'N');
      g.hud.big('Stand-up in progress', `The team met in ${at}. Press <b>${key}</b> when you're ready for the next one.`, 6, COLOR);
    } else {
      g.hud.big('Go!', `${this.round === 1 ? "Today's" : 'The next'} stand-up is in ${at}. Race there!`, 4, COLOR);
    }
    g.audio.checkpoint();
  }

  // back to the start line on foot, each player next to their own car. Everyone gets the same model, parked
  // along both curbs of the four roads out of the crossroads by the start, pointing away from it: 8 curbs x 8
  // cars holds a full room of 64, and every car has the open road beside it, so nobody is boxed in. Slots go by
  // sorted player id (every client builds the same grid) and fill the spots nearest the crossroads first, the
  // two curbs of one road at a time, so two players start side by side. Cars are local, but when a player
  // drives off in theirs, everyone else's copy of it is swapped for their ghost (net.js attachCar).
  // onlyMine: joining mid-race, the others' cars are long gone
  lineUp(onlyMine = false) {
    const g = this.g, pl = g.player, c = this.grid;
    if (pl.vehicle) pl.exitVehicle(true);
    g.wanted.clear();
    const me = g.net.selfId || '';
    const ids = [me, ...this.people().filter((p) => !p.me).map((p) => p.id)].sort();
    const slot = (k) => {
      const [dx, dz] = ARMS[(k >> 1) % 4], side = k & 1 ? -1 : 1, t = GRID_T0 + Math.floor(k / 8) * GRID_DT;
      const rx = -dz * side, rz = dx * side; // across the road, towards this curb
      return {
        x: c.x + dx * t + rx * CURB, z: c.z + dz * t + rz * CURB, h: Math.atan2(dx, dz),
        px: c.x + dx * t + rx * STAND, pz: c.z + dz * t + rz * STAND, ph: Math.atan2(-rx, -rz),
      };
    };
    // joining mid-race: a spot in the back rows (the round's racers fill the grid from the front)
    const mine = onlyMine ? 63 - (hash(me) % 16) : Math.max(0, ids.indexOf(me));
    const slots = onlyMine ? [slot(mine)] : ids.map((_, k) => slot(k));
    // clear the four roads of traffic, parked cars and the warm-up car (never one someone is driving)
    const reach = GRID_T0 + 8 * GRID_DT;
    for (const v of [...g.vehicles.list]) {
      if (v.remote || v === pl.vehicle) continue;
      const ax = Math.abs(v.x - c.x), az = Math.abs(v.z - c.z);
      if ((ax < ROAD / 2 + 2 && az < reach) || (az < ROAD / 2 + 2 && ax < reach)) g.vehicles.remove(v);
    }
    for (const s of slots) g.vehicles.spawnParked(s.x, s.z, s.h, 'muscle');
    const s = onlyMine ? slots[0] : slots[mine];
    this.start = { x: s.px, z: s.pz };
    if (!pl.dead) { pl.placeAt(s.px, s.pz, s.ph); g.camRig.yaw = s.ph; }
  }

  // ---------------------------------------------------------------- network
  // host -> everyone: the current round (sent on change, to new players, and every few seconds), with what is
  // left of its countdown (c) and whether the roll call is in (v), so a new player knows how to join it
  sendRound(target) {
    const n = this.g.net;
    if (!this.round) return;
    const d = { r: this.round, v: this.complete ? 1 : 0 };
    if (this.count > 0) d.c = Math.round(this.count * 10) / 10;
    else d.e = Math.round(this.rt * 10) / 10;
    n.tx(n.aRnd, d, target);
  }
  sendArrival(target) {
    const n = this.g.net, t = this.arr.get('me'), m = this.short.get('me');
    if (t != null) n.tx(n.aArr, { r: this.round, t: Math.round(t * 10) / 10 }, target);
    else if (m != null) n.tx(n.aArr, { r: this.round, d: Math.round(m) }, target); // time ran out this far away
  }
  sendVote(target) {
    const n = this.g.net;
    n.tx(n.aVote, { r: this.round, v: this.votes.has('me') ? 1 : 0 }, target); // round 0: ready for the first race
  }
  peerJoined(id) {
    // they turned up after the race started (if we were there for its start ourselves, we can tell)
    if (this.round && this.count <= 0 && !this.late.has('me')) this.late.add(id);
    if (this.g.net.isHost()) this.sendRound(id);
    this.sendArrival(id);
    if (this.votes.has('me')) this.sendVote(id);
  }
  // a player reloaded the page: their new page has no arrival or vote, so stop counting the old ones
  peerReset(id) { this.arr.delete(id); this.short.delete(id); this.votes.delete(id); }
  onRound(d) {
    const r = d.r | 0, c = +d.c, e = +d.e;
    if (r > this.round) this.begin(r, c > 0 ? Math.min(c, COUNTDOWN) : 0, !!d.v, e > 0 ? e : 0);
    // the race ends for everyone when the host's clock says so (ours only runs while this tab is drawn)
    else if (r === this.round && this.count <= 0 && e > this.rt) this.rt = e;
  }
  // for a round we haven't heard of yet (we just joined): keep it until the host's round message comes
  later(fn, d, id) {
    if ((d.r | 0) > this.round) { if (this.pending.length < 400) this.pending.push([fn, d, id]); return true; }
    return false;
  }
  onArrive(d, id) {
    const r = d.r | 0, t = +d.t, m = +d.d;
    if (!(t >= 0 || m >= 0) || this.later(this.onArrive, d, id)) return;
    if (r !== this.round || this.arr.has(id)) return;
    if (!(t >= 0)) { this.short.set(id, m); return; } // didn't make it in time
    this.short.delete(id);
    this.arr.set(id, t);
    const rem = this.g.net.remotes.get(id);
    if (rem?.greeted) this.g.net.feed(`${rem.name} made it to stand-up (${ord(this.rank(t))}, ${clock(t)})`);
  }

  onVote(d, id) {
    const r = d.r | 0;
    if (this.later(this.onVote, d, id) || r !== this.round) return;
    const had = this.votes.has(id);
    if (d.v) this.votes.add(id); else this.votes.delete(id);
    const rem = this.g.net.remotes.get(id);
    if (rem?.greeted && !had && d.v) this.g.net.feed(`${rem.name} is ready for the ${r ? 'next stand-up' : 'race'}`);
  }

  rank(t) { let n = 1; for (const v of this.arr.values()) if (v < t) n++; return n; }

  // everyone currently in the room, with where they are
  people() {
    const g = this.g, s = this.count > 0 ? null : this.spot, P = g.player.getPos();
    const dist = (x, z) => (s ? Math.hypot(x - s.x, z - s.z) : null);
    const out = [{ id: 'me', name: g.net.name + ' (you)', d: dist(P.x, P.z), me: true }];
    for (const r of g.net.remotes.values()) {
      if (!r.greeted || r.stale) continue;
      out.push({ id: r.id, name: r.name, d: r.hasState ? dist(r.x, r.z) : null, css: r.css });
    }
    for (const p of out) {
      p.t = this.arr.get(p.id); p.ready = this.votes.has(p.id); p.late = this.late.has(p.id);
      if (p.t == null && this.short.has(p.id)) p.d = this.short.get(p.id); // where they were when time ran out
    }
    return out;
  }

  // finishers by time, then everyone else by how far from the spot they are (or were, when time ran out)
  standings(people) {
    const here = people.filter((p) => p.t != null).sort((a, b) => a.t - b.t);
    const away = people.filter((p) => p.t == null).sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9));
    return { here, away };
  }

  // ---------------------------------------------------------------- loop (runs while paused too)
  update(dt) {
    const g = this.g, net = g.net;
    if (!net.online) {
      if (this.round || this.warm) {
        this.round = 0; this.count = 0; this.warm = false; this.votes.clear(); this.late.clear(); this.pending = [];
        this.beam.visible = false; this.panel?.classList.add('hidden');
      }
      return;
    }
    if (!this.round) { this.warmUp(dt); return; }
    if (this.count > 0) { this.countDown(dt); return; }
    const pl = g.player, s = this.spot;
    const P = pl.getPos(), myD = Math.hypot(P.x - s.x, P.z - s.z);
    this.rt += dt;
    const racing = !this.arr.has('me') && !this.over;
    if (racing) {
      this.t += dt;
      if (!pl.dead && myD < RADIUS) {
        this.arr.set('me', this.t);
        this.sendArrival();
        const rank = this.rank(this.t);
        g.hud.toast(`At the stand-up: ${ord(rank)} (${clock(this.t)})`, 4);
        g.audio.checkpoint();
      }
    }
    // the last seconds tick down for whoever is still on the way
    const leftS = Math.max(0, LIMIT - this.rt), n = Math.ceil(leftS);
    if (racing && !this.watching && n <= 5 && n < this.beep) {
      this.beep = n;
      if (n > 0) g.audio.tone({ f0: 880, dur: 0.12, vol: 0.25, type: 'triangle' });
    }
    let outOfTime = false;
    if (!this.over && this.rt >= LIMIT) {
      this.over = true;
      if (!this.arr.has('me') && !this.watching) {
        this.short.set('me', myD);
        this.sendArrival();
        outOfTime = true;
      }
    }

    const people = this.people();
    // the roll call waits for whoever was there when the race started (everyone, if they've all gone)
    const onTime = people.filter((p) => !p.late), pool = onTime.length ? onTime : people;
    const missing = pool.filter((p) => p.t == null);
    const hereN = pool.length - missing.length, hereNeed = quorum(pool.length);
    // players joining late can reopen the roll call until enough of them get there too; time running out closes it
    this.complete = this.over || hereN >= hereNeed;
    const key = g.btn('D-pad ↑', 'D-pad ↑', 'N');
    const { here, away } = this.standings(people);
    const myRank = () => here.length + away.findIndex((p) => p.me) + 1;
    const shortBy = () => `You were <b>${Math.round(this.short.get('me'))}&nbsp;m</b> short: ${ord(myRank())}.`;
    if (this.complete && !this.announced) {
      this.announced = true;
      const order = here.concat(this.over ? away : []);
      const line = (p, i) => `${i + 1}. ${esc(p.name)} <b>${p.t != null ? clock(p.t) : p.d != null ? `${Math.round(p.d)} m` : '?'}</b>`;
      const sub = people.length === 1
        ? 'Just you today. Invite the team from the pause screen (M).'
        : order.slice(0, 10).map(line).join(' · ') + (order.length > 10 ? ` · +${order.length - 10} more` : '');
      const mine = outOfTime ? `<br>${shortBy()}` : '';
      g.hud.big(this.over && here.length < people.length ? "Time's up" : 'Roll call complete',
        `${sub}${mine}<br>Press <b>${key}</b> when you're ready to move the stand-up.`, 7, COLOR);
      g.audio.fanfare(true);
    } else if (outOfTime) {
      // the roll call was already in, and we were still on the way
      g.hud.big("Time's up", `${shortBy()}<br>Press <b>${key}</b> when you're ready for the next stand-up.`, 5, COLOR);
      g.audio.tone({ f0: 330, dur: 0.4, vol: 0.3, type: 'triangle' });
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
    const togo = this.over || this.watching ? '' : ` · <b>${clock(n)}</b> left`;
    const late = mine != null ? ''
      : this.short.has('me') ? ` (you were ${Math.round(this.short.get('me'))}&nbsp;m short)`
      : ` (you're ${Math.round(myD)}&nbsp;m away${togo})`;
    const done = this.over ? "Time's up" : 'Roll call complete';
    if (this.complete && !this.votes.has('me')) obj = `${done}${late}. Press <b>${key}</b> when you're ready for the next stand-up · ${ready}`;
    else if (this.complete) obj = `You're ready · ${ready} · ${key} to take it back`;
    else if (mine == null) obj = `Race to the <b>daily stand-up</b> in ${s.name} · ${Math.round(myD)}&nbsp;m${togo}`;
    else obj = `You're at the stand-up. Waiting on ${nameList(missing)}`
      + (hereNeed < pool.length ? ` · ${hereN}/${pool.length} here, ${hereNeed} needed` : '') + togo;
    g.hud.objective(obj);
    this.drawPanel(here, away, n);
  }

  // ---------------------------------------------------------------- before the first race
  // the warm-up: drive around while the team joins; the host starts the race once QUORUM is ready
  warmUp(dt) {
    const g = this.g, net = g.net;
    const key = g.btn('D-pad ↑', 'D-pad ↑', 'N');
    if (!this.warm) {
      this.warm = true;
      this.uiT = 0;
      this.panel?.classList.remove('hidden');
      g.hud.big('Stand-up race', `Room <b>${esc(net.code)}</b> · invite link on the pause screen (M)<br>`
        + `Warm up while the team joins. Press <b>${key}</b> when you're ready to race.`, 7, COLOR);
      g.audio.checkpoint();
    }
    if (!g.paused && g.input.hit('KeyN')) {
      if (this.votes.has('me')) this.votes.delete('me'); else this.votes.add('me');
      this.sendVote();
      g.audio.pickup();
      this.uiT = 0;
    }
    const people = this.people();
    const readyN = people.filter((p) => p.ready).length, need = quorum(people.length);
    if (readyN >= need && net.isHost()) { this.begin(1); this.sendRound(); return; }

    this.uiT -= dt;
    if (this.uiT > 0) return;
    this.uiT = 0.25;
    const ready = `${readyN}/${people.length} ready` + (need < people.length ? `, ${need} needed` : '');
    const waiting = people.filter((p) => !p.ready);
    g.hud.objective(this.votes.has('me')
      ? `You're ready · waiting on ${nameList(waiting)} · ${ready} · ${key} to take it back`
      : `<b>Warm-up</b> · press <b>${key}</b> when you're ready to race to the stand-up · ${ready}`);
    this.drawWarmPanel(people);
  }

  // held on the start line; the spot is revealed on GO
  countDown(dt) {
    const g = this.g, o = this.start || this.origin, pl = g.player;
    this.count -= dt;
    if (!pl.dead && !pl.vehicle) pl.placeAt(o.x, o.z, pl.heading);
    const v = pl.vehicle; // jumped in the car early: it waits on the line too
    if (v) { v.hold ??= { x: v.x, z: v.z }; v.x = v.hold.x; v.z = v.hold.z; v.vx = v.vz = v.speed = 0; }
    const n = Math.ceil(this.count);
    if (n > 0 && n < this.tick) {
      this.tick = n;
      g.hud.big(String(n), 'Get ready: the stand-up spot is revealed on GO', 1.1, COLOR);
      g.audio.tone({ f0: 660, dur: 0.15, vol: 0.3, type: 'triangle' });
    }
    if (this.count <= 0) {
      this.count = 0;
      this.t = 0;
      if (pl.vehicle) delete pl.vehicle.hold;
      g.audio.tone({ f0: 1320, dur: 0.35, vol: 0.35, type: 'triangle' });
      this.reveal();
      return;
    }
    g.hud.objective(`Starting in <b>${n}</b>`);
    this.drawWarmPanel(this.people());
  }

  drawWarmPanel(people) {
    if (!this.panel) return;
    const small = people.length >= SMALL_FROM;
    const rowH = small ? ROW_H_SMALL : ROW_H, headH = small ? HEAD_H_SMALL : HEAD_H;
    const maxRows = Math.max(3, Math.floor((innerHeight - PANEL_TOP - PANEL_BOTTOM - PANEL_PAD - headH) / rowH));
    // you first, then whoever isn't ready yet
    const list = people.slice().sort((a, b) => (b.me - a.me) || (a.ready - b.ready));
    const shown = list.slice(0, list.length > maxRows ? maxRows - 1 : maxRows), hidden = list.length - shown.length;
    const readyN = people.filter((p) => p.ready).length;
    const row = (p) => `<div class="${p.ready ? 'here' : 'away'}${p.me ? ' me' : ''}"><i>${p.ready ? '✓' : '·'}</i>`
      + `<span>${esc(p.name)}</span>${p.ready ? '<b>READY</b>' : ''}<em></em></div>`;
    const head = this.round ? `On the start line <small>${people.length}</small>` : `Warm-up <small>${readyN}/${people.length} ready</small>`;
    const html = `<h4>${head}</h4>` + shown.map(row).join('')
      + (hidden ? `<div class="more"><i></i><span>+${hidden} more</span></div>` : '');
    this.panel.classList.toggle('small', small);
    if (html !== this.lastPanel) { this.panel.innerHTML = html; this.lastPanel = html; }
  }

  drawPanel(here, away, leftS) {
    if (!this.panel) return;
    const list = here.concat(away);
    // once time is up, those who didn't make it are placed too, behind the finishers
    list.forEach((p, i) => { p.rank = p.t != null || (this.over && p.d != null) ? i + 1 : null; });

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
      const mark = p.rank ?? '·';
      const rdy = this.complete && p.ready ? '<b>READY</b>' : '';
      const name = esc(p.name) + (p.late ? ' <small>late</small>' : '');
      return `<div class="${cls}${p.me ? ' me' : ''}"><i>${mark}</i><span>${name}</span>${rdy}<em>${val}</em></div>`;
    };
    let more = '';
    if (hidden.length) {
      const hHere = hidden.filter((p) => p.t != null).length, hAway = hidden.length - hHere;
      const what = [hHere && `${hHere} here`, hAway && `${hAway} coming`].filter(Boolean).join(', ');
      more = `<div class="more"><i></i><span>+${hidden.length} more (${what})</span></div>`;
    }
    // the clock while the race is on (red in the last 10 s), the place once it's over
    const what = this.over || this.watching ? this.spot.name : `<u class="${leftS <= 10 ? 'low' : ''}">${clock(leftS)}</u> left`;
    const html = `<h4><span>Roll call · ${what}</span><small>${here.length}/${list.length}</small></h4>`
      + shown.map(row).join('') + more;
    this.panel.classList.toggle('small', small);
    if (html !== this.lastPanel) { this.panel.innerHTML = html; this.lastPanel = html; }
  }

  blips() {
    if (!this.active) return [];
    return [{ x: this.spot.x, z: this.spot.z, c: COLOR, r: 7, label: 'S', sticky: true }];
  }
}
