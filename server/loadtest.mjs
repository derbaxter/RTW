// Load and behaviour test for relay.mjs. Start the relay first (npm start), then:
//   node loadtest.mjs [players=64] [seconds=20] [url=ws://127.0.0.1:8787] [rooms=1]
// Every simulated player sends a game-sized state packet 15 times a second, like the real client.
import WebSocket from 'ws';
import crypto from 'node:crypto';

const N = +(process.argv[2] || 64), SECS = +(process.argv[3] || 20);
const URL = process.argv[4] || 'ws://127.0.0.1:8787';
const ROOMS = +(process.argv[5] || 1);
const ORIGIN = 'http://localhost:5173';
const APP = 'run-this-world-rtw-v1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const key = () => crypto.randomBytes(18).toString('base64url');
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) failures++; };

function client(room, k = key(), origin = ORIGIN) {
  return new Promise((resolve) => {
    const ws = new WebSocket(URL, { origin });
    const c = { ws, room, key: k, id: null, peers: new Set(), joins: [], leaves: [], got: 0, lat: [], full: false, closeCode: null };
    ws.on('message', (buf) => {
      for (const m of JSON.parse(buf)) {
        if (m.t === 'welcome') { c.id = m.id; for (const p of m.peers) c.peers.add(p); resolve(c); }
        else if (m.t === 'join') { c.peers.add(m.id); c.joins.push(m.id); }
        else if (m.t === 'leave') { c.peers.delete(m.id); c.leaves.push(m.id); }
        else if (m.t === 'full') { c.full = true; resolve(c); }
        else if (m.a === 'st') { c.got++; c.lat.push(Date.now() - m.d.ts); }
      }
    });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', app: APP, room, key: k })));
    ws.on('close', (code) => { c.closeCode = code; resolve(c); });
    ws.on('error', () => resolve(c));
  });
}
// a real on-foot/in-car state packet is 106-300 bytes of JSON; use the in-car size
const state = (i, t) => ({ ts: Date.now(), t, p: [i * 1.5, 0.2, -300.25], h: 1.234, v: [3.21, -1.5], po: 0, w: 'pistol', d: 0, pt: 0.1, wl: 0,
  c: { id: 'abcd1234', ty: 'sedan', co: 16711680, p: [12.5, 0.4, -301.75], h: 0.5, v: [10.25, 3.5], sp: 12.5, st: 0.1, th: 1, hb: 0, si: 0, hp: 1 } });

// ---- 1. N players per room, 15 Hz each
const codes = Array.from({ length: ROOMS }, (_, r) => 'LOAD' + r + crypto.randomBytes(2).toString('hex').toUpperCase());
const t0 = Date.now();
const players = [];
for (const code of codes) for (let i = 0; i < N; i++) players.push(await client(code));
console.log(`${players.length} players connected in ${Date.now() - t0} ms (${ROOMS} room(s) of ${N})`);
await sleep(500);
check(players.every((c) => c.id && c.peers.size === N - 1), `everyone sees the other ${N - 1} in their room`);

const health0 = await (await fetch(URL.replace(/^ws/, 'http') + '/healthz')).json();
console.log('healthz', JSON.stringify(health0));
let tick = 0;
const iv = setInterval(() => {
  tick++;
  players.forEach((c, i) => { if (c.ws.readyState === 1) c.ws.send(JSON.stringify({ a: 'st', d: state(i, tick / 15) })); });
}, 1000 / 15);
for (const c of players) { c.got = 0; c.lat = []; }
const tStart = Date.now();
await sleep(SECS * 1000);
clearInterval(iv);
await sleep(300);
const secs = (Date.now() - tStart) / 1000;
const rates = players.map((c) => c.got / secs);
const expect = (N - 1) * 15;
const lat = players.flatMap((c) => c.lat).sort((a, b) => a - b);
const pct = (q) => lat[Math.floor(lat.length * q)];
const minRate = Math.min(...rates);
console.log(`received per player: min ${minRate.toFixed(0)}/s, expected ${expect}/s; latency median ${pct(0.5)} ms, p99 ${pct(0.99)} ms, max ${lat[lat.length - 1]} ms`);
check(minRate > expect * 0.97, 'every player gets every update');
const sent = players.length * 15 * secs, delivered = players.reduce((a, c) => a + c.got, 0);
console.log(`messages: ${Math.round(sent / secs)}/s in, ${Math.round(delivered / secs)}/s out`);

// ---- 2. room full
const room0 = codes[0];
if (N >= 64) {
  const extra = await client(room0);
  await sleep(200);
  check(extra.full && !extra.id, `player ${N + 1} is told the room is full`);
}

// ---- 3. reconnect with the same key keeps the id, nobody sees a leave
const a = players[0];
const watcher = players[1];
watcher.leaves.length = 0; watcher.joins.length = 0;
a.ws.terminate();
await sleep(1000);
const a2 = await client(room0, a.key);
await sleep(300);
check(a2.id === a.id, 'a reconnecting player gets the same id back');
check(!watcher.leaves.length && !watcher.joins.length, 'the others see no leave/join for a quick reconnect');
check(a2.peers.size === N - 1, 'the reconnected player gets the full peer list');

// ---- 4. explicit bye is seen at once
a2.ws.send(JSON.stringify({ t: 'bye' }));
await sleep(200);
check(watcher.leaves.includes(a.id), 'a player who leaves is announced right away');

// ---- 5. bad clients
const evil = await client(room0, key(), 'https://evil.example');
check(!evil.id && evil.closeCode !== null, 'a page on another origin is refused');
const bad = await new Promise((resolve) => {
  const ws = new WebSocket(URL, { origin: ORIGIN });
  ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', app: APP, room: 'bad room!', key: key() })));
  ws.on('close', (code) => resolve(code));
});
check(bad === 4004, 'a malformed hello is refused');

for (const c of players) c.ws.close();
a2.ws.close();
await sleep(300);
console.log(failures ? `${failures} FAILED` : 'all checks passed');
process.exit(failures ? 1 : 0);
