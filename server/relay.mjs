// RTW relay: a WebSocket hub for online rooms. Each player keeps one connection; the server
// forwards their messages to the rest of the room. It knows nothing about the game: messages are
// { a: action, d: data, to?: peerId } and go out as { f: from, a, d }.
//
// Server -> client frames are JSON arrays (batched every FLUSH_MS) of messages and control items:
//   { t: 'welcome', id, peers: [id...], max }   your id and who is already here
//   { t: 'join', id } / { t: 'leave', id }
//   { t: 'full', max }                          room is full (then the socket closes)
// The first client frame must be { t: 'hello', app, room, key }. The id is a hash of the key, so a
// player who reconnects with the same key gets the same id back and nobody sees them leave.
import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';

const env = process.env;
const PORT = +(env.PORT || 8787);
const HOST = env.HOST || '127.0.0.1';
const APP = 'run-this-world-rtw-v1';
const ORIGINS = new Set((env.ORIGINS || 'https://derbaxter.github.io,http://localhost:5173,http://127.0.0.1:5173')
  .split(',').map((s) => s.trim()).filter(Boolean));
const MAX_ROOM = +(env.MAX_ROOM || 64);
const MAX_ROOMS = +(env.MAX_ROOMS || 200);
const MAX_CONN = +(env.MAX_CONN || 1000);
const MAX_PER_IP = +(env.MAX_PER_IP || 100); // generous: a whole office can share one address
const FLUSH_MS = +(env.FLUSH_MS || 33);
const GRACE_MS = +(env.GRACE_MS || 8000);    // how long a dropped player is kept for a reconnect
const RATE = 60, BURST = 120;                // messages per second per player
const MAX_BUFFERED = 1 << 20;                // a client this far behind gets frames dropped

const rooms = new Map();   // code -> Map(id -> peer)
const perIp = new Map();
let conns = 0;
const log = (...a) => console.log(new Date().toISOString(), ...a);

function peerId(room, key) {
  return crypto.createHash('sha256').update(`${APP}:${room}:${key}`).digest('base64url').slice(0, 12);
}
function toOthers(room, fromId, item) {
  const s = typeof item === 'string' ? item : JSON.stringify(item);
  for (const p of room.values()) if (p.id !== fromId) p.q.push(s);
}
function flush() {
  for (const room of rooms.values()) {
    for (const p of room.values()) {
      if (!p.q.length) continue;
      if (!p.ws || p.ws.readyState !== 1) { p.q.length = 0; continue; }
      if (p.ws.bufferedAmount > MAX_BUFFERED) { p.q.length = 0; continue; } // slow link: skip, states are replaced anyway
      p.ws.send('[' + p.q.join(',') + ']');
      p.q.length = 0;
    }
  }
}
setInterval(flush, FLUSH_MS);

function removePeer(code, id) {
  const room = rooms.get(code);
  const p = room?.get(id);
  if (!p) return;
  clearTimeout(p.leaveTimer);
  room.delete(id);
  toOthers(room, id, { t: 'leave', id });
  if (!room.size) { rooms.delete(code); log(`room ${code} closed (${rooms.size} rooms)`); }
}

const server = http.createServer((req, res) => {
  if (req.url === '/healthz') {
    let players = 0;
    for (const r of rooms.values()) players += r.size;
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, players, conns }));
    return;
  }
  res.writeHead(404); res.end();
});

const wss = new WebSocketServer({
  server,
  maxPayload: 8 * 1024,
  perMessageDeflate: false,
  verifyClient: ({ origin, req }, done) => {
    if (!ORIGINS.has(origin)) return done(false, 403, 'origin not allowed');
    if (conns >= MAX_CONN) return done(false, 503, 'server full');
    const ip = clientIp(req);
    if ((perIp.get(ip) || 0) >= MAX_PER_IP) return done(false, 429, 'too many connections');
    done(true);
  },
});

function clientIp(req) {
  // behind cloudflared every connection comes from localhost; Cloudflare passes the real address
  return req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '?';
}

wss.on('connection', (ws, req) => {
  const ip = clientIp(req);
  conns++; perIp.set(ip, (perIp.get(ip) || 0) + 1);
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  let code = null, peer = null;
  let tokens = BURST, last = Date.now(), dropped = 0;
  const helloTimer = setTimeout(() => { if (!peer) ws.close(4002, 'no hello'); }, 5000);

  ws.on('message', (buf, isBinary) => {
    if (isBinary) return ws.close(4003, 'text only');
    let m;
    try { m = JSON.parse(buf.toString()); } catch { return ws.close(4003, 'bad json'); }
    if (!m || typeof m !== 'object') return;

    if (!peer) {
      if (m.t !== 'hello' || m.app !== APP || typeof m.room !== 'string' || !/^[A-Z0-9]{4,12}$/.test(m.room)
        || typeof m.key !== 'string' || !/^[\w-]{16,64}$/.test(m.key)) return ws.close(4004, 'bad hello');
      clearTimeout(helloTimer);
      code = m.room;
      let room = rooms.get(code);
      const id = peerId(code, m.key);
      const old = room?.get(id);
      if (old) {
        // the same player reconnecting: swap the socket, keep their place
        clearTimeout(old.leaveTimer); old.leaveTimer = null;
        if (old.ws && old.ws !== ws) old.ws.close(4000, 'replaced');
        old.ws = ws; peer = old;
      } else {
        if (!room && rooms.size >= MAX_ROOMS) return ws.close(4005, 'too many rooms');
        if (room && room.size >= MAX_ROOM) {
          ws.send(JSON.stringify([{ t: 'full', max: MAX_ROOM }]));
          return ws.close(4001, 'room full');
        }
        if (!room) { room = new Map(); rooms.set(code, room); log(`room ${code} opened (${rooms.size} rooms)`); }
        peer = { id, ws, q: [], leaveTimer: null };
        toOthers(room, id, { t: 'join', id });
        room.set(id, peer);
      }
      const peers = [...room.keys()].filter((k) => k !== id);
      peer.q.unshift(JSON.stringify({ t: 'welcome', id, peers, max: MAX_ROOM }));
      return;
    }

    if (m.t === 'bye') { removePeer(code, peer.id); ws.close(1000, 'bye'); return; }
    if (typeof m.a !== 'string' || m.a.length > 16 || !('d' in m)) return;

    // token bucket: drop floods, disconnect clients that keep flooding
    const now = Date.now();
    tokens = Math.min(BURST, tokens + ((now - last) / 1000) * RATE); last = now;
    if (tokens < 1) { if (++dropped > 600) ws.close(4008, 'rate limit'); return; }
    tokens--;

    const room = rooms.get(code);
    if (!room || room.get(peer.id) !== peer) return;
    const out = JSON.stringify({ f: peer.id, a: m.a, d: m.d });
    if (typeof m.to === 'string') { const t = room.get(m.to); if (t) t.q.push(out); }
    else toOthers(room, peer.id, out);
  });

  ws.on('close', () => {
    clearTimeout(helloTimer);
    conns--;
    const n = (perIp.get(ip) || 1) - 1;
    if (n) perIp.set(ip, n); else perIp.delete(ip);
    if (!peer || peer.ws !== ws) return; // never joined, or replaced by a newer socket
    peer.ws = null;
    peer.q.length = 0;
    const id = peer.id;
    peer.leaveTimer = setTimeout(() => removePeer(code, id), GRACE_MS);
  });
});

// dead connections (sleeping laptops, lost Wi-Fi) are noticed within ~30 s
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 15000);

server.listen(PORT, HOST, () => log(`rtw relay on ${HOST}:${PORT}, rooms up to ${MAX_ROOM} players, origins: ${[...ORIGINS].join(' ')}`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { log('shutting down'); process.exit(0); });
