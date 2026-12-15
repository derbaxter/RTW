// Online rooms through the RTW relay server (server/relay.mjs): one WebSocket per player instead of
// a WebRTC connection to every other player. Returns an object with the part of Trystero's room API
// that net.js uses (makeAction, onPeerJoin, onPeerLeave, onError, getSelf, leave), so net.js works
// the same over either transport.

const KEY_STORE = 'rtw-relay-key';

// per tab, so a reload rejoins as the same player (no "left/joined" for the others). A duplicated tab
// copies it: the server then hands the id to the newer tab, and the older one takes a fresh key.
function sessionKey(fresh = false) {
  try {
    let k = fresh ? null : sessionStorage.getItem(KEY_STORE);
    if (!k) {
      const b = crypto.getRandomValues(new Uint8Array(18));
      k = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      sessionStorage.setItem(KEY_STORE, k);
    }
    return k;
  } catch {
    return Array.from(crypto.getRandomValues(new Uint8Array(18)), (x) => x.toString(16).padStart(2, '0')).join('');
  }
}

export function joinRelay(url, app, room) {
  let key = sessionKey();
  const actions = new Map();
  const peers = new Set();
  let onJoin = () => {}, onLeave = () => {}, onError = () => {}, onSelf = () => {}, selfId = null;
  let ws = null, welcomed = false, everWelcomed = false, closed = false, fails = 0, retryT = 0;
  let resolveSelf;
  const self = new Promise((r) => { resolveSelf = r; });

  function connect() {
    if (closed) return;
    try { ws = new WebSocket(url); } catch { scheduleRetry(); return; }
    welcomed = false;
    // a server that doesn't answer counts as a failed attempt (the browser alone can wait over a minute)
    const sock = ws;
    setTimeout(() => { if (!welcomed && ws === sock) sock.close(); }, 6000);
    ws.onopen = () => sock.send(JSON.stringify({ t: 'hello', app, room, key }));
    ws.onmessage = (e) => {
      if (ws !== sock) return;
      let items;
      try { items = JSON.parse(e.data); } catch { return; }
      if (!Array.isArray(items)) return;
      for (const m of items) handle(m);
    };
    ws.onclose = (e) => {
      if (ws !== sock) return; // an old socket
      ws = null;
      if (closed) return;
      if (e.code === 4001) return; // room full: handled by the 'full' item
      if (e.code === 4000) {
        // another tab connected with our key (a duplicated tab): become a new player
        key = sessionKey(true);
        for (const id of [...peers]) { peers.delete(id); onLeave({ peerId: id }); }
        connect();
        return;
      }
      scheduleRetry();
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  function scheduleRetry() {
    if (closed) return;
    fails++;
    // never got in: let net.js fall back to direct connections
    if (!everWelcomed && fails >= 2) {
      closed = true;
      onError({ code: 'relay-unreachable', message: `couldn't reach ${url}` });
      return;
    }
    clearTimeout(retryT);
    retryT = setTimeout(connect, Math.min(8000, 500 * 2 ** Math.min(fails - 1, 4)));
  }

  function handle(m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'welcome') {
      welcomed = everWelcomed = true; fails = 0;
      resolveSelf({ peerId: m.id });
      if (selfId && selfId !== m.id) onSelf(m.id);
      selfId = m.id;
      const now = new Set(m.peers || []);
      // after a reconnect: whoever left meanwhile is gone, whoever arrived is new
      for (const id of [...peers]) if (!now.has(id)) { peers.delete(id); onLeave({ peerId: id }); }
      for (const id of now) if (!peers.has(id)) { peers.add(id); onJoin({ peerId: id }); }
      return;
    }
    if (m.t === 'join') { if (!peers.has(m.id)) { peers.add(m.id); onJoin({ peerId: m.id }); } return; }
    if (m.t === 'leave') { if (peers.delete(m.id)) onLeave({ peerId: m.id }); return; }
    if (m.t === 'full') {
      closed = true;
      onError({ code: 'room-full', max: m.max, message: `room is full (${m.max} players)` });
      return;
    }
    if (typeof m.a === 'string') {
      const fn = actions.get(m.a);
      if (fn && peers.has(m.f)) fn(m.d, { peerId: m.f });
    }
  }

  connect();

  return {
    transport: 'relay',
    makeAction(ns) {
      return {
        send(data, opts) {
          if (ws && welcomed && ws.readyState === 1) {
            const msg = { a: ns, d: data };
            if (opts?.target) msg.to = opts.target;
            ws.send(JSON.stringify(msg));
          }
          return Promise.resolve();
        },
        onMessage(fn) { actions.set(ns, fn); },
      };
    },
    onPeerJoin(fn) { onJoin = fn; },
    onPeerLeave(fn) { onLeave = fn; },
    onError(fn) { onError = fn; },
    onSelf(fn) { onSelf = fn; },
    getSelf() { return self; },
    leave() {
      closed = true;
      clearTimeout(retryT);
      if (ws && ws.readyState === 1) { ws.send(JSON.stringify({ t: 'bye' })); ws.close(1000); }
      ws = null;
      return Promise.resolve();
    },
  };
}
