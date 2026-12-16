import * as THREE from 'three';
import { pick, rand, randInt } from './util.js';
import { sw } from './safe.js';
import { weaponName } from './weapons.js';

// ------------------------------------------------------------------ story
// safeTitle / safeIntro / safeOutro and sw(...) step texts are the work-safe wording (see safe.js); the jobs are the same.
const STORY = {
  dex: [
    {
      title: 'Test Drive', reward: 600,
      intro: "Dex: There's a Strix GT parked across town and nobody's watching it. Bring it to the garage in one piece.",
      safeIntro: "Dex: A customer left their Strix GT across town for a service. Bring it to the garage in one piece.",
      setup(m, g, M) {
        const P = g.player.getPos();
        const s = g.city.randomCurb(P.x, P.z, 120, 220);
        const car = M.spawnCar(m, 'sports', s, 0xd11f2f);
        m.check = () => (car.dead ? 'The Strix GT was destroyed.' : null);
        return [
          { type: 'enter', vehicle: car, text: sw('Pick up the <b>Strix GT</b>.', 'Steal the <b>Strix GT</b>.') },
          { type: 'goto', pos: g.city.landmarks.garage.door, radius: 6, vehicle: car, text: 'Drive the Strix GT to <b>Dex Auto</b>.' },
        ];
      },
    },
    {
      title: 'Rush Order', reward: 800,
      intro: "Dex: Customer wants a part yesterday. Grab any ride, pick up the crate, and move.",
      setup(m, g) {
        const P = g.player.getPos();
        const a = g.city.randomCurb(P.x, P.z, 100, 200);
        const b = g.city.randomCurb(a.x, a.z, 220, 420);
        return [
          { type: 'enter', any: true, text: 'Get a <b>car</b>.' },
          { type: 'goto', pos: a, radius: 6, vehicle: true, text: 'Pick up the <b>crate</b>.' },
          { type: 'goto', pos: b, radius: 6, vehicle: true, time: Math.round(Math.hypot(a.x - b.x, a.z - b.z) / 13 + 25), text: 'Deliver the crate. <b>Move!</b>' },
        ];
      },
    },
    {
      title: 'Street Circuit', reward: 1500,
      intro: "Dex: I've got money on you. Take the Brawler out front and hit every checkpoint before the clock runs out.",
      safeIntro: "Dex: I told the whole shop you're the fastest driver in town. Take the Brawler out front and hit every checkpoint before the clock runs out.",
      setup(m, g, M) {
        const door = g.city.landmarks.garage.door;
        const car = M.spawnCar(m, 'muscle', { x: door.x + 6, z: door.z, heading: -Math.PI / 2 }, 0x111111);
        const pts = M.route(g.city.nearestNode(door.x, door.z), 10);
        m.check = () => (car.dead ? 'The Brawler was wrecked.' : null);
        return [
          { type: 'enter', vehicle: car, text: 'Get in the <b>Brawler</b>.' },
          { type: 'checkpoints', points: pts, radius: 9, vehicle: car, time: M.routeTime(door, pts, 17), text: 'Hit every <b>checkpoint</b>' },
        ];
      },
    },
  ],
  rose: [
    {
      title: 'Loose Lips', reward: 900,
      intro: "Rose: Somebody's been talking to the cops. Orange jacket, walks the same blocks every day. Make it stop.",
      safeTitle: 'Surprise Party',
      safeIntro: "Rose: Somebody keeps spoiling my surprise parties. Orange jacket, walks the same blocks every day. Tag them with foam so they get the message.",
      setup(m, g, M) {
        const P = g.player.getPos();
        const s = M.sidewalk(g, P, 120, 220);
        const t = M.spawnPed(m, s.x, s.z, 'civ', { shirt: 0xff7a00, sleeves: 0xff7a00 });
        t.health = 70;
        return [
          { type: 'kill', targets: [t], text: sw('Tag the <b>party spoiler</b>.', 'Take out the <b>informant</b>.') },
          { type: 'lose', text: 'Lose the <b>cops</b>.' },
        ];
      },
    },
    {
      title: 'Turf Talk', reward: 1200,
      intro: "Rose: The Vipers moved into the park in Midtown. Here's an SMG. Go say hello.",
      safeIntro: "Rose: The Vipers took over our picnic spot in the Midtown park. Here's a foam repeater. Go win it back.",
      setup(m, g, M) {
        g.player.giveWeapon('smg', 150);
        g.hud.toast(`${weaponName('smg')} +150`);
        const park = g.city.blocks[3][3];
        const ts = [];
        for (let k = 0; k < 5; k++) {
          const p = M.spawnPed(m, park.cx + rand(-14, 14), park.cz + rand(-14, 6), 'gang');
          p.state = 'idle'; p.hostile = true;
          ts.push(p);
        }
        return [
          { type: 'kill', targets: ts, text: 'Clear the <b>Vipers</b> out of the park.' },
          { type: 'lose', text: 'Lose the <b>cops</b>.' },
        ];
      },
    },
    {
      title: 'Heat Check', reward: 1500,
      intro: "Rose: I need every cop in Port Calder looking the other way. Make noise until you hit three stars, then disappear.",
      safeIntro: "Rose: I need every cop in Port Calder busy while we set up the street fair. Make a scene until you hit three stars, then disappear.",
      setup() {
        return [
          { type: 'wanted', level: 3, text: 'Get a <b>3-star</b> wanted level.' },
          { type: 'lose', text: 'Lose the <b>cops</b>.' },
        ];
      },
    },
  ],
  kade: [
    {
      title: 'Armored Problem', reward: 2500,
      intro: "Kade: A Strongbox van is moving cash through the city right now. Take this shotgun. Burn it down.",
      safeIntro: "Kade: The Strongbox van just won ugliest paint job in the city and its owners want it scrapped. Take this confetti cannon and wreck it.",
      setup(m, g, M) {
        g.player.giveWeapon('shotgun', 40);
        g.hud.toast(`${weaponName('shotgun')} +40`);
        const P = g.player.getPos();
        const s = g.vehicles.randomRoadSpot(P.x, P.z, 140, 260, false) || g.vehicles.randomRoadSpot(P.x, P.z, 60, 300, false);
        const v = g.vehicles.spawnTraffic(s, 'armored');
        v.keep = true; v.ai.cruise = 15;
        m.cars.push(v);
        return [
          { type: 'destroy', vehicles: [v], text: sw('Wreck the <b>armored van</b>.', 'Destroy the <b>armored van</b>.') },
          { type: 'lose', text: 'Lose the <b>cops</b>.' },
        ];
      },
    },
    {
      title: 'Run This World', reward: 5000,
      intro: "Kade: Last job. Steal a police cruiser and bring it to the docks. Every cop in the city will want it back.",
      safeIntro: "Kade: Last job. Borrow a police cruiser for the harbour parade and get it to the docks. Every cop in the city will want it back first.",
      setup(m, g, M) {
        const P = g.player.getPos();
        const s = g.city.randomCurb(P.x, P.z, 70, 150);
        const car = M.spawnCar(m, 'police', s);
        m.check = () => (car.dead ? 'The cruiser was destroyed.' : null);
        return [
          { type: 'enter', vehicle: car, text: sw('Borrow the <b>police cruiser</b>.', 'Steal the <b>police cruiser</b>.') },
          { type: 'goto', pos: g.city.landmarks.docks.target, radius: 8, vehicle: car, time: 150, onEnter: () => g.wanted.raise(3, 7), text: 'Get the cruiser to <b>the docks</b>.' },
        ];
      },
      outro: 'You run this world.',
    },
  ],
};

// ------------------------------------------------------------------ odd jobs
function oddJob(g, M) {
  const kind = pick(['delivery', 'race', 'hit']);
  const P = g.player.getPos();
  if (kind === 'delivery') {
    return {
      title: 'Odd Job: Courier', reward: randInt(250, 450), intro: 'Drop a package across town. Any car will do.',
      setup(m) {
        const a = g.city.randomCurb(P.x, P.z, 180, 380);
        return [
          { type: 'enter', any: true, text: 'Get a <b>car</b>.' },
          { type: 'goto', pos: a, radius: 6, vehicle: true, time: Math.round(Math.hypot(a.x - P.x, a.z - P.z) / 12 + 30), text: 'Deliver the <b>package</b>.' },
        ];
      },
    };
  }
  if (kind === 'race') {
    return {
      title: 'Odd Job: Sprint', reward: randInt(400, 700), intro: 'Checkpoint sprint. Beat the clock.',
      setup() {
        const pts = M.route(g.city.nearestNode(P.x, P.z), 8);
        return [
          { type: 'enter', any: true, text: 'Get a <b>car</b>.' },
          { type: 'checkpoints', points: pts, radius: 9, vehicle: true, time: M.routeTime(P, pts, 16) + 10, text: 'Hit every <b>checkpoint</b>' },
        ];
      },
    };
  }
  return {
    title: 'Odd Job: Debt Collector', reward: randInt(350, 600), intro: "Someone owes money and isn't paying. Settle it.",
    safeTitle: 'Odd Job: Tag', safeIntro: "Someone's been ducking the office foam fight. Find them and tag them.",
    setup(m) {
      const s = M.sidewalk(g, P, 100, 200);
      const t = M.spawnPed(m, s.x, s.z, 'gang', { shirt: 0xff7a00, sleeves: 0x222222 });
      t.state = 'walk'; t.hostile = false;
      return [
        { type: 'kill', targets: [t], text: sw('Find and tag the <b>mark</b>.', 'Find and take out the <b>mark</b>.') },
        { type: 'lose', text: 'Lose the <b>cops</b>.' },
      ];
    },
  };
}

// ------------------------------------------------------------------ manager
export class Missions {
  constructor(g) {
    this.g = g;
    this.active = null;
    this.cooldown = 0;
    this.progress = { dex: 0, rose: 0, kade: 0 };
    const c = g.city;
    this.contacts = [
      { id: 'dex', name: 'Dex', color: 0x3fa9ff, letter: 'D', pos: c.landmarks.garage.contact },
      { id: 'rose', name: 'Auntie Rose', color: 0xff5fa2, letter: 'R', pos: c.sidewalkMid(1, 4, 'e') },
      { id: 'kade', name: 'Kade', color: 0xffc23f, letter: 'K', pos: c.sidewalkMid(5, 3, 'w'), unlock: () => this.total() >= 4 },
    ];
    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true);
    beamGeo.translate(0, 0.5, 0);
    for (const ct of this.contacts) {
      const group = new THREE.Group();
      const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: ct.color, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
      beam.scale.set(1.3, 4, 1.3);
      const icon = new THREE.Mesh(new THREE.OctahedronGeometry(0.45), new THREE.MeshStandardMaterial({ color: ct.color, emissive: ct.color, emissiveIntensity: 1.2 }));
      icon.position.y = 2.6;
      group.add(beam, icon);
      group.position.set(ct.pos.x, c.groundHeight(ct.pos.x, ct.pos.z), ct.pos.z);
      g.scene.add(group);
      ct.mesh = group; ct.icon = icon;
    }
    this.beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: 0xffe23a, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    this.beam.visible = false;
    g.scene.add(this.beam);
    this.arrows = [];
    const arrowGeo = new THREE.ConeGeometry(0.45, 0.9, 4);
    arrowGeo.rotateX(Math.PI);
    for (let i = 0; i < 6; i++) {
      const a = new THREE.Mesh(arrowGeo, new THREE.MeshStandardMaterial({ color: 0xff3b3b, emissive: 0xff2020, emissiveIntensity: 1 }));
      a.visible = false;
      g.scene.add(a);
      this.arrows.push(a);
    }
    this.markerData = [];
  }

  total() { return this.progress.dex + this.progress.rose + this.progress.kade; }

  // story jobs are solo only: online play is reserved for its own mode
  get enabled() { return !this.g.net.online; }

  // ---- helpers used by mission setups
  spawnCar(m, type, s, color) {
    const v = this.g.vehicles.spawnCar(type, s.x, s.z, s.heading ?? 0, color);
    v.keep = true;
    m.cars.push(v);
    return v;
  }
  spawnPed(m, x, z, kind, look) {
    const p = this.g.peds.spawn(x, z, kind, look);
    p.keep = true;
    m.peds.push(p);
    return p;
  }
  sidewalk(g, P, minD, maxD) {
    const c = g.city;
    for (let k = 0; k < 200; k++) {
      const i = randInt(0, 7), j = randInt(0, 7), kk = randInt(0, 3);
      const p = c.corner(i, j, kk);
      const d = Math.hypot(p.x - P.x, p.z - P.z);
      if (d >= minD && d <= maxD) return p;
    }
    return c.corner(0, 0, 0);
  }
  route(start, n) {
    const c = this.g.city;
    let prev = null, cur = start;
    const pts = [], seen = new Set([`${cur.i},${cur.j}`]);
    let lastDir = null;
    for (let k = 0; k < n; k++) {
      let dirs = c.nodeDirs(cur.i, cur.j).filter((d) => !prev || cur.i + d.x !== prev.i || cur.j + d.z !== prev.j);
      const fresh = dirs.filter((d) => !seen.has(`${cur.i + d.x},${cur.j + d.z}`));
      if (fresh.length) dirs = fresh;
      let d = pick(dirs);
      if (lastDir && Math.random() < 0.5 && dirs.some((x) => x.x === lastDir.x && x.z === lastDir.z)) d = lastDir;
      prev = cur;
      cur = { i: cur.i + d.x, j: cur.j + d.z };
      seen.add(`${cur.i},${cur.j}`);
      lastDir = d;
      pts.push(c.nodePos(cur.i, cur.j));
    }
    return pts;
  }
  routeTime(from, pts, speed) {
    let len = 0, a = from;
    for (const p of pts) { len += Math.abs(p.x - a.x) + Math.abs(p.z - a.z); a = p; }
    return Math.round(len / speed + 12);
  }

  // ---- flow
  start(ct) {
    const g = this.g;
    const idx = this.progress[ct.id];
    const story = STORY[ct.id][idx];
    const def = story || oddJob(g, this);
    const m = { def, contact: ct, story: !!story, idx: 0, steps: [], cars: [], peds: [], timer: null, check: null };
    m.steps = def.setup(m, g, this);
    this.active = m;
    g.hud.big(sw(def.safeTitle || def.title, def.title), sw(def.safeIntro || def.intro, def.intro), 6);
    g.audio.checkpoint();
    this.enterStep();
  }

  enterStep() {
    const m = this.active, s = m.steps[m.idx];
    if (s.onEnter) s.onEnter();
    m.timer = s.time ? s.time : null;
    if (s.type === 'checkpoints') s.cur = 0;
  }

  nextStep() {
    const m = this.active;
    m.idx++;
    if (m.idx >= m.steps.length) this.complete();
    else { this.g.audio.checkpoint(); this.enterStep(); }
  }

  complete() {
    const g = this.g, m = this.active;
    g.player.money += m.def.reward;
    if (m.story) this.progress[m.contact.id]++;
    g.hud.big(m.def.outro ? m.def.outro.toUpperCase() : 'JOB DONE', `+$${m.def.reward.toLocaleString('en-US')}`, 5, '#7dff9a');
    g.audio.fanfare(true);
    const before = this.contacts[2].unlocked;
    this.cleanup();
    g.save();
    if (!before && this.contacts[2].unlock()) setTimeout(() => g.hud.toast('New contact: Kade', 4), 3000);
  }

  fail(reason) {
    if (!this.active) return;
    this.g.hud.big('JOB FAILED', reason, 4, '#ff5050');
    this.g.audio.fanfare(false);
    this.cleanup();
  }

  cleanup() {
    const m = this.active;
    for (const v of m.cars) v.keep = false;
    for (const p of m.peds) { p.keep = false; if (p.kind === 'gang') p.hostile = p.state === 'combat'; }
    this.active = null;
    this.cooldown = 5;
    this.beam.visible = false;
    for (const a of this.arrows) a.visible = false;
    this.markerData = [];
    this.g.hud.objective('');
    this.g.hud.timer(null);
  }

  vehOk(req) {
    const pv = this.g.player.vehicle;
    if (!req) return true;
    if (!pv) return false;
    if (req === true) return true;
    if (typeof req === 'string') return pv.type === req;
    return pv === req;
  }

  showBeam(pos, r) {
    this.beam.visible = true;
    this.beam.position.set(pos.x, 0, pos.z);
    this.beam.scale.set(r, 40, r);
  }

  update(dt) {
    const g = this.g, pl = g.player;
    const t = g.time;
    if (!this.enabled) {
      if (this.active) this.cleanup();
      for (const ct of this.contacts) ct.mesh.visible = false;
      return;
    }
    for (const ct of this.contacts) {
      ct.unlocked = !ct.unlock || ct.unlock();
      ct.mesh.visible = ct.unlocked && !this.active;
      ct.icon.rotation.y += dt * 2;
      ct.icon.position.y = 2.6 + Math.sin(t * 2) * 0.2;
    }
    if (!this.active) {
      if (this.cooldown > 0) this.cooldown -= dt;
      g.hud.objective('');
      g.hud.timer(null);
      if (pl.dead || pl.vehicle || this.cooldown > 0) return;
      for (const ct of this.contacts) {
        if (ct.unlocked && Math.hypot(pl.x - ct.pos.x, pl.z - ct.pos.z) < 1.6) { this.start(ct); break; }
      }
      return;
    }
    const m = this.active;
    const reason = m.check && m.check();
    if (reason) return this.fail(reason);
    if (m.timer != null) {
      m.timer -= dt;
      if (m.timer <= 0) return this.fail('Out of time.');
    }
    g.hud.timer(m.timer);
    const s = m.steps[m.idx];
    const P = pl.getPos();
    let text = s.text, done = false;
    let arrowTargets = [];
    this.beam.visible = false;
    this.markerData = [];

    switch (s.type) {
      case 'enter': {
        if (s.vehicle) { arrowTargets.push({ x: s.vehicle.x, y: s.vehicle.y + s.vehicle.t.h + 1.2, z: s.vehicle.z }); this.markerData.push({ x: s.vehicle.x, z: s.vehicle.z, c: '#3fa9ff' }); }
        done = !!pl.vehicle && (s.any || (s.vehicle ? pl.vehicle === s.vehicle : pl.vehicle.type === s.vehicleType));
        break;
      }
      case 'goto': {
        if (!this.vehOk(s.vehicle)) {
          if (s.vehicle === true) text = 'Get a <b>car</b>.';
          else if (s.vehicle && s.vehicle.t) {
            text = `Get back in the <b>${s.vehicle.t.label}</b>.`;
            arrowTargets.push({ x: s.vehicle.x, y: s.vehicle.y + s.vehicle.t.h + 1.2, z: s.vehicle.z });
            this.markerData.push({ x: s.vehicle.x, z: s.vehicle.z, c: '#3fa9ff' });
          }
        } else {
          this.showBeam(s.pos, s.radius * 0.6);
          this.markerData.push({ x: s.pos.x, z: s.pos.z, c: '#ffe23a' });
          if (Math.hypot(P.x - s.pos.x, P.z - s.pos.z) < s.radius) done = true;
        }
        break;
      }
      case 'checkpoints': {
        if (!this.vehOk(s.vehicle)) { text = 'Get back in a <b>car</b>.'; break; }
        const cp = s.points[s.cur];
        this.showBeam(cp, s.radius * 0.6);
        this.markerData.push({ x: cp.x, z: cp.z, c: '#ffe23a' });
        if (s.points[s.cur + 1]) this.markerData.push({ x: s.points[s.cur + 1].x, z: s.points[s.cur + 1].z, c: '#b8a020', r: 3 });
        text = `${s.text} (${s.cur}/${s.points.length})`;
        if (Math.hypot(P.x - cp.x, P.z - cp.z) < s.radius) {
          s.cur++;
          g.audio.checkpoint();
          if (s.cur >= s.points.length) done = true;
        }
        break;
      }
      case 'kill': {
        const alive = s.targets.filter((p) => p.state !== 'dead' && p.state !== 'out' && !p.removed);
        for (const p of alive) {
          arrowTargets.push({ x: p.x, y: p.y + 2.6, z: p.z });
          this.markerData.push({ x: p.x, z: p.z, c: '#ff3b3b' });
        }
        done = alive.length === 0;
        if (s.targets.length > 1) text += ` (${s.targets.length - alive.length}/${s.targets.length})`;
        break;
      }
      case 'destroy': {
        const alive = s.vehicles.filter((v) => !v.dead);
        for (const v of alive) {
          arrowTargets.push({ x: v.x, y: v.y + v.t.h + 1.4, z: v.z });
          this.markerData.push({ x: v.x, z: v.z, c: '#ff3b3b' });
        }
        done = alive.length === 0;
        break;
      }
      case 'wanted': done = g.wanted.level >= s.level; break;
      case 'lose': done = g.wanted.level === 0; break;
    }
    this.arrows.forEach((a, i) => {
      const tg = arrowTargets[i];
      a.visible = !!tg;
      if (tg) { a.position.set(tg.x, tg.y + Math.sin(t * 4) * 0.2, tg.z); a.rotation.y += dt * 3; }
    });
    g.hud.objective(text);
    if (done) this.nextStep();
  }

  blips() {
    const out = [];
    if (!this.enabled) return out;
    if (!this.active) {
      for (const ct of this.contacts) {
        if (ct.unlocked) out.push({ x: ct.pos.x, z: ct.pos.z, c: '#' + ct.color.toString(16).padStart(6, '0'), r: 7, label: ct.letter, sticky: true });
      }
    }
    for (const b of this.markerData) out.push({ x: b.x, z: b.z, c: b.c, r: b.r || 5, sticky: true });
    return out;
  }

  failIfActive(reason) { if (this.active) this.fail(reason); }
}

