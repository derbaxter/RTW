import * as THREE from 'three';
import { Input } from './input.js';
import { AudioSys } from './audio.js';
import { Sky } from './sky.js';
import { City, districtAt } from './city.js';
import { FX } from './fx.js';
import { VehicleManager } from './traffic.js';
import { PedManager } from './peds.js';
import { Player } from './player.js';
import { Wanted } from './wanted.js';
import { Pickups } from './pickups.js';
import { Missions } from './missions.js';
import { CameraRig } from './camera.js';
import { HUD } from './hud.js';
import { setDead } from './humanoid.js';
import { Net, randomRoomCode } from './net.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const SAVE_KEY = 'rtw-save-v1';
const QUALITY = ['High', 'Medium', 'Low'];

class Game {
  constructor() {
    const canvas = document.getElementById('game');
    this.canvas = canvas;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    r.setSize(innerWidth, innerHeight);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.AgXToneMapping;
    r.toneMappingExposure = 1.15;
    r.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 2500);
    this.time = 0;

    this.input = new Input(canvas);
    this.audio = new AudioSys();
    this.sky = new Sky(this.scene, r);
    this.city = new City(this.scene);
    this.colliders = this.city.colliders;
    this.fx = new FX(this.scene);
    this.vehicles = new VehicleManager(this);
    this.peds = new PedManager(this);
    this.player = new Player(this);
    this.wanted = new Wanted(this);
    this.camRig = new CameraRig(this.camera);
    this.hud = new HUD(this);
    this.pickups = new Pickups(this);
    this.missions = new Missions(this);
    this.net = new Net(this);

    this.headlight = new THREE.SpotLight(0xfff1d0, 0, 70, 0.55, 0.5, 1.2);
    this.headlight.position.set(0, 1, 1.5);
    this.headlight.target.position.set(0, 0, 25);

    const start = this.city.sidewalkMid(4, 4, 'n');
    this.player.placeAt(start.x, start.z, Math.PI);
    this.camRig.yaw = Math.PI;
    this.load();
    this.vehicles.spawnParked(start.x + 4, start.z - 3.6, -Math.PI / 2, 'muscle');
    this.vehicles.fill();
    this.peds.fill();

    this.started = false;
    this.paused = true;
    this.downT = 0;
    this.zoneName = '';
    this.setupUI();

    this.setupPost();
    this.setupQuality();
    this.clock = new THREE.Clock();
    addEventListener('resize', () => {
      this.camera.aspect = innerWidth / innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(innerWidth, innerHeight);
      this.composer.setSize(innerWidth, innerHeight);
    });
    // place the camera for the title screen
    this.camRig.update(0.016, this);
    this.sky.update(0, this.player, this.camera.position);
    this.renderer.setAnimationLoop(() => this.frame());
  }

  setupPost() {
    const r = this.renderer;
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(r, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.3, 0.35, 0.9);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  // ---- graphics quality. High: 1.5x res, bloom, 2x MSAA. Medium: 1x res, bloom, 4x MSAA.
  // Low: 0.8x res, no bloom, no sun shadows. (4x MSAA at 1.5x res was the GPU bottleneck.)
  setupQuality() {
    let s = 'auto';
    try { s = localStorage.getItem('rtw-quality') || 'auto'; } catch { /* storage unavailable */ }
    this.qSetting = QUALITY.includes(s) || s === 'auto' ? s : 'auto';
    this.qWin = { warm: 6, sum: 0, n: 0, bad: 0 };
    this.applyQuality(this.qSetting === 'auto' ? 0 : QUALITY.indexOf(this.qSetting));
    const btn = document.getElementById('gfx');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const order = ['auto', ...QUALITY];
      this.qSetting = order[(order.indexOf(this.qSetting) + 1) % order.length];
      try { localStorage.setItem('rtw-quality', this.qSetting); } catch { /* storage unavailable */ }
      this.qWin = { warm: 6, sum: 0, n: 0, bad: 0 };
      this.applyQuality(this.qSetting === 'auto' ? 0 : QUALITY.indexOf(this.qSetting));
    });
  }

  applyQuality(level) {
    this.qLevel = level;
    const pr = level === 0 ? Math.min(devicePixelRatio, 1.5) : level === 1 ? 1 : 0.8;
    const samples = level === 1 ? 4 : 2;
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (rt.samples !== samples) { rt.samples = samples; rt.dispose(); }
    }
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(innerWidth, innerHeight);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(innerWidth, innerHeight);
    this.bloom.enabled = level < 2;
    this.sky.sun.castShadow = level < 2;
    const btn = document.getElementById('gfx');
    if (btn) btn.textContent = `Graphics: ${this.qSetting === 'auto' ? `Auto (${QUALITY[level]})` : QUALITY[level]}`;
  }

  // in Auto, step quality down when frames stay slow (below ~45 fps) for two 3-second windows
  watchFrameRate(raw) {
    if (this.qSetting !== 'auto' || this.paused || !this.started || document.hidden || this.qLevel >= 2) return;
    const w = this.qWin;
    if (w.warm > 0) { w.warm -= raw; return; }
    if (raw > 0.25) return; // ignore one-off stalls (tab switch, garbage collection)
    w.sum += raw; w.n++;
    if (w.sum < 3) return;
    const avg = w.sum / w.n;
    w.sum = 0; w.n = 0;
    if (avg > 0.022) {
      if (++w.bad >= 2) {
        this.applyQuality(this.qLevel + 1);
        this.hud.toast(`Graphics: ${QUALITY[this.qLevel]}`);
        this.qWin = { warm: 4, sum: 0, n: 0, bad: 0 };
      }
    } else w.bad = 0;
  }

  setupUI() {
    const startEl = document.getElementById('start');
    const pauseEl = document.getElementById('pause');
    const go = (lock = true) => {
      this.audio.init();
      if (lock) this.input.lock();
      startEl.classList.add('hidden');
      pauseEl.classList.add('hidden');
      document.getElementById('hud').classList.remove('hidden');
      this.started = true;
      this.paused = false;
      if (!this.zoneName) { this.zoneName = districtAt(this.player.x, this.player.z); this.hud.zone(this.zoneName); }
    };
    this.resume = go;
    document.getElementById('play').addEventListener('click', () => go());
    pauseEl.addEventListener('click', () => go());
    // after resuming with a controller the mouse isn't captured; a click on the game captures it
    this.canvas.addEventListener('click', () => {
      if (this.started && !this.paused && !this.input.locked && !this.input.free) this.input.lock();
    });
    addEventListener('gamepadconnected', (e) => {
      if (this.started) this.hud.toast('Controller connected');
      console.info('[pad]', e.gamepad.id, e.gamepad.mapping);
    });

    // ---- multiplayer
    const nameEl = document.getElementById('pname');
    const onlineBtn = document.getElementById('play-online');
    const hashRoom = () => (location.hash.match(/room=([A-Z0-9]{4,12})/i) || [])[1]?.toUpperCase();
    nameEl.value = this.net.name;
    nameEl.addEventListener('change', () => { this.net.setName(nameEl.value); nameEl.value = this.net.name; });
    nameEl.addEventListener('keydown', (e) => e.stopPropagation());
    const invite = hashRoom();
    if (invite) onlineBtn.textContent = `Join room ${invite}`;
    onlineBtn.addEventListener('click', () => {
      this.net.setName(nameEl.value);
      const code = hashRoom() || randomRoomCode();
      if (location.hash !== '#room=' + code) history.replaceState(null, '', '#room=' + code);
      this.net.join(code);
      document.getElementById('netpanel').classList.remove('hidden');
      document.getElementById('invite').value = this.net.inviteLink();
      go();
      this.hud.big('Online', `Room ${code} — invite link is on the pause screen (M)`, 5, '#7fd0ff');
    });
    const copyBtn = document.getElementById('copyinvite');
    document.getElementById('netpanel').addEventListener('click', (e) => e.stopPropagation());
    copyBtn.addEventListener('click', async () => {
      const link = this.net.inviteLink();
      try { await navigator.clipboard.writeText(link); copyBtn.textContent = 'Copied!'; }
      catch { document.getElementById('invite').select(); copyBtn.textContent = 'Press Ctrl/Cmd+C'; }
      setTimeout(() => { copyBtn.textContent = 'Copy invite link'; }, 2000);
    });
    this.input.onLockChange = (locked) => {
      if (!locked && this.started && !this.input.free) this.pause();
    };
  }

  pause() {
    if (!this.started) return;
    this.paused = true;
    const pauseEl = document.getElementById('pause');
    pauseEl.classList.remove('hidden');
    this.hud.drawBigMap(document.getElementById('bigmap'));
    this.audio.setEngine(false, 0, 0);
    this.audio.setSiren(0);
    this.audio.setRadioActive(false);
  }

  // ------------------------------------------------------------ helpers
  isVisible(x, z) {
    const c = this.camera.position, d = this.camRig.dir;
    const dx = x - c.x, dz = z - c.z;
    const len = Math.hypot(dx, dz) || 1;
    const hl = Math.hypot(d.x, d.z) || 1;
    return (dx * d.x + dz * d.z) / (len * hl) > 0.45;
  }
  distToPlayer(x, z) { const P = this.player.getPos(); return Math.hypot(x - P.x, z - P.z); }
  distToListener(x, z) { const c = this.camera.position; return Math.hypot(x - c.x, z - c.z); }
  crime(kind, x, z) { this.wanted.crime(kind, x, z); }

  explode(x, y, z, src, wasAI) {
    this.fx.explosion(x, y, z);
    const dist = this.distToListener(x, z);
    this.audio.explosion(dist);
    this.camRig.shake(Math.max(0, 1.2 - dist / 40));
    if (dist < 50) this.input.rumble(1 - dist / 50, 0.8 - dist / 70, 450);
    const R = 7.5;
    for (const p of this.peds.list) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < R && p.state !== 'dead') {
        const k = 1 - d / R;
        p.knock(((p.x - x) / (d || 1)) * 9 * k, ((p.z - z) / (d || 1)) * 9 * k, 220 * k, src && src.lastByPlayer);
      }
    }
    for (const v of this.vehicles.list) {
      if (v === src) continue;
      const d = Math.hypot(v.x - x, v.z - z);
      if (d < R) {
        const k = 1 - d / R;
        v.damage(1500 * k, src && src.lastByPlayer, this);
        v.vx += ((v.x - x) / (d || 1)) * 8 * k;
        v.vz += ((v.z - z) / (d || 1)) * 8 * k;
        v.vy += 4 * k;
      }
    }
    const pl = this.player;
    if (pl.vehicle === src) pl.takeDamage(999, 'explosion');
    else if (!pl.vehicle) {
      const d = Math.hypot(pl.x - x, pl.z - z);
      if (d < R) {
        const k = 1 - d / R;
        pl.takeDamage(130 * k, 'explosion');
        pl.vx = ((pl.x - x) / (d || 1)) * 10 * k; pl.vz = ((pl.z - z) / (d || 1)) * 10 * k; pl.vy = 5 * k; pl.knockT = 0.6;
      }
    }
    if (src && src.lastByPlayer) this.crime(src.type === 'police' ? 'policeDestroyed' : 'vehicleDestroyed', x, z);
    this.peds.gunshot(x, z, 50, false, null);
    this.vehicles.panicNear(x, z, 60);
  }

  onVehicleImpact(v, imp, x, z, other) {
    const dist = this.distToListener(x, z);
    this.audio.crash(imp, dist);
    if (imp > 6) this.fx.sparks(x, v.y + 0.6, z, Math.min(14, Math.round(imp)));
    const pv = this.player.vehicle;
    if (pv && (v === pv || other === pv)) {
      this.camRig.shake(Math.min(0.6, imp / 40));
      this.input.rumble(Math.min(1, imp / 25), Math.min(1, imp / 15), 120 + Math.min(200, imp * 8));
      const o = v === pv ? other : v;
      if (o && o.type === 'police' && o.ai) this.crime('hitPolice', x, z);
      if (imp > 22) this.player.takeDamage((imp - 22) * 2, 'crash');
    }
  }

  onEnterVehicle(v) {
    v.mesh.add(this.headlight, this.headlight.target);
    if (this.audio.station >= 0) this.hud.radio(this.stationName());
  }
  onExitVehicle(v) {
    v.mesh.remove(this.headlight, this.headlight.target);
  }
  stationName() { return ['PULSE 101.4', 'LOW END FM', 'NEON DRIVE'][this.audio.station] || 'RADIO OFF'; }

  playerDown(kind) {
    const pl = this.player;
    if (pl.dead) return;
    if (pl.vehicle) pl.exitVehicle(true);
    pl.dead = true;
    pl.downKind = kind;
    pl.aiming = false;
    this.downT = 0;
    if (kind === 'dead') setDead(pl.model, true);
    this.missions.failIfActive(kind === 'dead' ? 'You got flatlined.' : 'You got locked up.');
    this.net.sendDown(kind);
    const t = document.getElementById('downtext');
    t.textContent = kind === 'dead' ? 'FLATLINED' : 'LOCKED UP';
    t.className = kind === 'dead' ? '' : 'busted';
    document.getElementById('down').classList.remove('hidden');
    this.canvas.classList.add('down');
    this.audio.fanfare(false);
  }

  respawn() {
    const pl = this.player, kind = pl.downKind;
    const L = kind === 'dead' ? this.city.landmarks.hospital : this.city.landmarks.police;
    const fee = Math.min(pl.money, kind === 'dead' ? 250 : 150);
    pl.money -= fee;
    if (kind === 'busted') { pl.ammo.smg = 0; pl.ammo.shotgun = 0; pl.ammo.pistol = Math.min(pl.ammo.pistol, 34); }
    pl.reset(L.spawn);
    this.camRig.yaw = Math.PI;
    this.wanted.clear();
    for (const p of this.peds.list) if (p.kind === 'cop' && p.state === 'combat') { p.state = 'walk'; p.initNav(); }
    document.getElementById('down').classList.add('hidden');
    this.canvas.classList.remove('down');
    this.hud.big(kind === 'dead' ? 'Port Calder General' : 'Released on bail', fee ? `-$${fee}` : '', 3, '#ffffff');
    this.save();
  }

  // ------------------------------------------------------------ save
  save() {
    const p = this.player;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({ money: p.money, ammo: p.ammo, progress: this.missions.progress, time: this.sky.time }));
    } catch { /* storage unavailable */ }
  }
  load() {
    try {
      const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (!s) return;
      this.player.money = s.money || 0;
      if (s.ammo) for (const k of ['pistol', 'smg', 'shotgun']) this.player.ammo[k] = s.ammo[k] ?? this.player.ammo[k];
      if (s.progress) Object.assign(this.missions.progress, s.progress);
      if (typeof s.time === 'number') this.sky.time = s.time;
    } catch { /* corrupt save */ }
  }

  // ------------------------------------------------------------ loop
  frame() {
    const raw = this.clock.getDelta();
    const dt = Math.min(raw, 0.05);
    this.watchFrameRate(raw);
    this.input.pollPad();
    // Start or A on a controller resumes from the pause map
    if (this.started && this.paused && (this.input.padHit(9) || this.input.padHit(0))) {
      this.resume(false);
      this.input.padPressed.clear();
    }
    if (!this.paused) this.update(dt);
    else if (this.started) this.net.update(dt); // keep online peers in sync behind the pause map
    this.vehicles.wheels.sync(this.vehicles.list, this.camera.position);
    const n = this.sky.night;
    this.bloom.strength = 0.15 + n * 0.3;
    this.bloom.threshold = 0.95 - n * 0.2;
    this.composer.render();
    this.input.endFrame();
  }

  update(dt) {
    const inp = this.input;
    this.time += dt;
    if (inp.hit('KeyM')) {
      if (this.input.locked) document.exitPointerLock();
      this.pause();
      return;
    }
    if (inp.hit('KeyR')) {
      const name = this.audio.cycleStation();
      this.hud.radio(this.player.vehicle ? name : name + ' (in cars)');
    }

    this.player.update(dt);
    this.vehicles.update(dt);
    this.peds.update(dt);
    this.wanted.update(dt);
    this.pickups.update(dt);
    this.missions.update(dt);
    this.net.update(dt);
    this.fx.update(dt);
    this.camRig.update(dt, this);
    this.sky.update(dt, this.player.getPos(), this.camera.position);
    this.city.update(dt, this.sky.night);
    this.headlight.intensity = this.sky.night * 60;
    this.updateAudio();
    this.hud.update(dt);

    const pl = this.player;
    if (pl.dead) {
      this.downT += dt;
      if (this.downT > 4.5) this.respawn();
    }
    if (!pl.dead && pl.arrestT > 0.3) this.hud.prompt('Getting arrested! Move!');
    else if (!pl.dead && !pl.vehicle && this.nearCar()) this.hud.prompt(`${this.btn('Y', '△', 'F')} — get in`);
    else this.hud.prompt('');

    const z = districtAt(pl.x, pl.z);
    if (z !== this.zoneName) { this.zoneName = z; this.hud.zone(z); }
  }

  // button label for the device in use
  btn(xbox, ps, key) {
    if (this.input.lastDevice !== 'pad') return key;
    return this.input.pad.ps ? ps : xbox;
  }

  nearCar() {
    const pl = this.player;
    for (const v of this.vehicles.list) {
      if (!v.dead && !v.remote && Math.hypot(v.x - pl.x, v.z - pl.z) - v.t.len * 0.25 < 3) return true;
    }
    return false;
  }

  updateAudio() {
    const pv = this.player.vehicle;
    this.audio.setEngine(!!pv && !pv.dead, pv ? pv.speed : 0, pv ? pv.inputs.throttle : 0);
    let sir = 0;
    for (const v of this.vehicles.list) {
      if (!v.siren || v.dead) continue;
      sir = Math.max(sir, 1 / (1 + this.distToListener(v.x, v.z) * 0.03));
    }
    if (pv && pv.siren) sir = 1;
    this.audio.setSiren(sir);
    this.audio.setRadioActive(!!pv);
  }
}

window.game = new Game();
