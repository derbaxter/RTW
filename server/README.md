# RTW relay

A small WebSocket server for online rooms. Each player keeps one connection to it and it forwards
their messages to the rest of the room, instead of every player connecting to every other player
over WebRTC. That makes rooms of up to 64 players work, and it gets through office networks that
block WebRTC (it's a normal `wss://` connection on port 443).

It knows nothing about the game: no accounts, no storage, rooms live in memory and disappear when
the last player leaves. The client side is `src/relay.js`; the game uses it when `VITE_RELAY_URL` is
set at build time and falls back to peer-to-peer if the server can't be reached.

## Run it locally

```sh
cd server && npm install && npm start            # ws://127.0.0.1:8787, /healthz for status
# then open the dev server with  ?server=ws://localhost:8787  (only local addresses are accepted there)
npm run load -- 64 20                            # 64 simulated players for 20 s + behaviour checks
```

## Settings

Environment variables (`/etc/rtw-relay.env` on the server, see `rtw-relay.env.example`):

| Variable | Default | |
|---|---|---|
| `HOST` / `PORT` | `127.0.0.1` / `8787` | Localhost only: the tunnel connects from the same machine |
| `ORIGINS` | the Pages site + dev server | Pages allowed to connect |
| `MAX_ROOM` | 64 | The 65th player is told the room is full |
| `MAX_ROOMS` / `MAX_CONN` / `MAX_PER_IP` | 200 / 1000 / 100 | Abuse limits (an office can share one IP) |

Each player may send 60 messages a second (bursts of 120); messages are capped at 8 KB. A player
whose connection drops is kept for 8 s, and reconnecting within that time keeps their place.

## Measured (M2, 2026-12-13)

64 players in one room at 15 updates a second: 960 messages/s in, 59,000/s out, every update
delivered, 37 ms median delay on localhost (33 ms of it is the batching interval), about 10% of one
core and 42 MB of memory. Bandwidth out is about 150 Mbit/s with all 64 driving, about half that on foot.

## Deploy (homelab)

Runs in its own LXC with `cloudflared`; the public address is a Cloudflare Tunnel hostname, so no
port is opened on the router. From the repo root:

```sh
git archive --format=tar.gz --prefix=rtw-relay/ -o /tmp/rtw-relay.tar.gz HEAD:server
scp /tmp/rtw-relay.tar.gz root@<relay-ct>:/root/
ssh root@<relay-ct> 'rm -rf rtw-relay && tar -xzf rtw-relay.tar.gz && sh rtw-relay/install.sh'
```

`install.sh` installs Node from Debian, copies the server to `/opt/rtw-relay`, keeps an existing
`/etc/rtw-relay.env`, and (re)starts `rtw-relay.service`, which runs as a throwaway user with no write
access. Updating is the same three commands.
