# Run This World (RTW)

Original open-world crime sandbox in the browser: three.js 0.170 + Vite 6, plain ES modules, no game server.
Live: https://derbaxter.github.io/RTW/ (GitHub Pages, deployed by `.github/workflows/deploy.yml` on every push to `main`).

## Commands

- `npm run dev`: dev server on http://localhost:5173 (`window.game` is the Game instance)
- `npm run build`: static build in `dist/` (relative asset paths via `vite.config.js` `base: './'`)
- Online rooms go through the relay server in `server/` when `VITE_RELAY_URL` is set (`wss://…`; GitHub repo
  variable in CI), otherwise peer-to-peer. `cd server && npm install && npm start` runs it on ws://127.0.0.1:8787;
  open the dev server with `?server=ws://localhost:8787` to use it (only local addresses are accepted there),
  `?p2p` to skip it. `npm run load -- 64 20` in `server/` is a 64-player load test with behaviour checks.
- P2P TURN credentials come from `VITE_TURN_HOST/USERNAME/CREDENTIAL`: `.env.local` locally (git-ignored),
  GitHub repo secrets in CI. Without them P2P still works, but only between networks that allow direct WebRTC.

## Code map (src/)

- `main.js`: `Game`. `init()` builds the world in stages behind the title screen's progress bar (`game.ready` resolves
  when Play is enabled) and `warmShaders()` precompiles every material for both sun-shadow states. Renderer + EffectComposer (RenderPass → `LookPass`), quality levels
  (`applyQuality`, Auto steps down when frames > 22 ms), UI wiring, explosions, death/respawn, save (`localStorage rtw-save-v1`), main loop.
- `city.js`: procedural 12×12 block city (`BLOCKS`; hand-placed blocks are laid out for 8×8 and shifted by `OFF` to stay around the centre node `MID`) (merged geometry per material), lamps, traffic lights, map canvas. Exports grid constants.
- `textures.js`: all procedural canvas textures. Surfaces are painted as albedo + height (→ normal map) + ORM
  (R = AO, G = roughness, B = metal), so glass is glossy/mirror and walls rough from one texture set.
- `sky.js`: physically based atmosphere (Rayleigh + Mie + ozone) rendered into a 256×96 sky LUT every frame; a JS twin
  of the same model gives the sun colour/intensity, bounce fill, ground colour, fog colours and auto-exposure.
  PMREM reflections (sky + a fake distant skyline ring) are rebuilt only when the sky changes. `scene.fog` is null.
- `post.js`: `LookPass`, one full-screen pass: GTAO (from the scene depth, normals reconstructed, ≤900 px wide),
  height fog / aerial perspective, bloom (UnrealBloomPass driven from here at quarter res), AgX, grade, vignette, grain.
- `vehicle.js`: vehicle types in `CAR_TYPES` (cars, van, pickup, box truck, scooter, motorbike, armoured): car models (static parts merged per material, cached per type; cabins are painted with the glass set 8 mm proud
  via `windowShape`, plus pillars. `extrude()`'s bevel grows a profile by `BEV`, so anything meant to show on a body surface must sit past it), arcade physics, `WheelPool` (all tyres/rims as 2 InstancedMeshes;
  a wheel's spin-group scale sizes it per type). Bikes (`t.bike`) show their rider: AI bikes carry a helmeted humanoid as the
  dummy, and a player's own model is re-parented onto the seat with `mount()` / `dismount()`; a hard crash throws the player off.
- `props.js`: `Breakables` (`city.props`): lamp posts, traffic signals, bins and park benches a vehicle knocks over when impact speed × `t.mass`
  beats the prop's strength. Falling only rewrites instance matrices in the city's InstancedMeshes (no new meshes or lights);
  the collider gets `off` meanwhile. Put back after 45 s once nobody is within 120 m. The player's knocks go out as `prop` (by prop id).
- `traffic.js`: traffic AI, police AI, `VehicleManager`. `peds.js`: pedestrians/cops/gangs + `PedManager`.
- `humanoid.js`: people, sculpted from lofted cross-sections (`loft`, optionally superelliptic) that overlap at the joints. The head is
  one dense loft through `SKULL` rings, sculpted by `faceDz` (eye sockets, brow, cheekbones, chin); eyes, nose, lips and brows are
  placed on it with `faceZ`. Hair is the skull pushed out along its normals above a hairline (`hairShell`, 3 styles + long). Everything shares one vertex-coloured material (`BODY_MAT`); an 8×1 atlas gives each piece its
  roughness/metalness (skin, cloth, leather, eye...). Pieces are merged per joint and cached by look; `humanoidLOD`. ~13.2k tris per
  person: 34 people crowded close with shadows cost ~1 ms GPU on High (no measurable change from the 11k version, 2026-12-13). Shapes (cached by flags, `prebuildShapes()` at load)
  are separate from colours (per-look palette), so a new look only fills a colour buffer (~1.3 ms).
- `safe.js`: Work-safe mode (`localStorage rtw-safe`, on by default, toggled on the title and pause screens, local only). `isSafe()` /
  `sw(safe, orig)` pick wording; `data-safe` on HTML swaps static text. When on: foam blaster names (`weaponName`), confetti instead of
  blood, toy-coloured guns (`setToyGuns` recolours the one shared gun geometry in place: no shader change), foam sounds, and a knocked-out
  ped gets up after 5 s into state `'out'` (walks off, can't be targeted, counts as done for `kill` steps). Missions carry `safeTitle`/`safeIntro`.
- `player.js`, `camera.js`, `input.js` (keyboard/mouse + Gamepad API mapping), `weapons.js` (hitscan), `wanted.js`, `missions.js`, `hud.js`, `fx.js`, `audio.js` (all WebAudio, no asset files).
- `net.js`: multiplayer over one of two transports with the same room API: `relay.js` (WebSocket to `server/relay.mjs`,
  rooms of up to 64, reconnects keep the player's id via a per-tab key; a reload that comes back inside the server's 8 s grace is noticed by its new `hi.s` and greeted again, and a duplicated tab that loses its id (close 4000) takes a fresh key) or P2P (Trystero 0.27 / Nostr signalling + Metered
  TURN; also the fallback when the relay can't be reached). Each client owns its own player and the car it drives;
  ambient traffic, peds, police and missions are local. Remote cars are "ghost" `Vehicle`s with `v.remote = peerId` (no local physics,
  `damage()` ignored); damage is applied by the victim via `hit` messages (shots and run-overs are decided by the shooter/driver: `runOver()` sends `k: 'v'` at pedestrian strength, speed × 7); car explosions broadcast `boom` by `v.netId`.
- `standup.js`: the online mode (story missions are solo only). It opens with a warm-up (round 0, spot hidden) until 75% of
  the room is ready (N); then everyone is put back on the start line for a 5 s countdown and the spot is revealed. Every later round starts the same way (grid, fresh cars, countdown); each spot is ≥330 m from the grid and from the previous spot, in another district. Joining mid-round: during the countdown you start with everyone (`rnd.c` = host's countdown left); mid-race you get your own car in the grid's back rows and go at once; during the vote (`rnd.v`) you stay put. Late joiners (`late`, decided locally) can arrive and vote but the roll call doesn't wait for them; arrivals/votes for a round not yet begun wait in `pending`. Each player gets their own identical car on a starting grid: both curbs of the four roads out of the central crossroads, 8 cars a curb (64), all pointing outward with the road beside them clear (slot = sorted player id, so every client builds the same grid). Everyone races to a "daily stand-up" spot; roll call completes
  when 75% of the room is there, or when the race's 45 s (`LIMIT`, from GO) run out: whoever hasn't made it is then ranked
  behind the finishers by their distance to the spot (each player sends their own as `arr` `{r, d}`; live distance if it never comes).
  Clocks follow the host's (`rnd.e` = race time, also how a mid-race joiner gets what's left); the host starts the next round once 75% of the room has voted ready (N / d-pad up). The roll
  call panel goes compact from 11 people and is capped to the window height (overflow collapses into "+N more"). The spot comes
  from hash(room code, round), so it needs no sync; `rnd` carries the round number (host), `arr` each player's own travel time,
  `vote` each player's ready flag.

## Conventions

- Heading: forward = (sin h, cos h); right = (-cos h, sin h). Turning right decreases heading. Right-hand traffic, lane offset 3.5.
- Must stay original: no names, characters, logos or text from existing games.

## Performance rules (measured; keep them)

- Never add or remove lights, or toggle `castShadow`, mid-game without precompiling: the light/shadow count is part
  of every lit shader's key, so it recompiles them all (adding the car headlight on first car entry stalled ~2.8 s).
  The headlight stays in the scene and is re-parented. Precompile with the composer's buffer bound: programs
  compiled against the screen get tone mapping/sRGB baked in and are never reused.
- Check for first-use hitches by stepping `game.frame()` with the loop stopped and watching `renderer.info.programs.length`.

- The bottleneck was CPU draw calls (~1,040/frame → 378 after merging). Don't add per-car or per-person meshes: merge into the cached
  per-type geometry or the shared materials instead. Shadows only for nearby cars (<70 m) and people (<40 m).
- On High, 4× MSAA at 1.5× resolution was the GPU bottleneck; High uses 2× MSAA. Rebuilding the PMREM causes a ~30–60 ms hitch.
- Post must not re-render the scene or write back into the multisampled scene buffer (each write forces another MSAA
  resolve: blending bloom into it cost ~5 ms). Everything after the RenderPass reads its resolved colour + depth.
- GPU time per frame on the user's M2 at 1670×912 (2026-12-11): High 17.6 ms, Medium 11.3, Low 2.9
  (before the realism pass: 16.5 / 11.2 / 2.5). Full-res GTAO cost 12 ms; that's why it's capped at 900 px and 8 samples.

## Testing recipes

- Headless Chrome via puppeteer-core with `--use-angle=swiftshader --enable-unsafe-swiftshader`. It's slow (~6 fps), so stop
  the loop (`game.renderer.setAnimationLoop(null)`) and step manually: `game.input.pollPad(); game.update(1/30); game.input.endFrame()`.
- Start a game: `await game.ready; game.input.free = true; document.getElementById('play').click()` (or `play-online` with `#room=CODE` in the URL).
- Background pages get no requestAnimationFrame, so in two-page multiplayer tests drive each page with `setInterval` calling `game.update`.
- `?relay` in the URL forces all WebRTC through TURN (verifies the TURN credentials; unrelated to the relay server).
- Crowds without browsers: Node clients that speak the relay protocol (`hello`, then `hi` and `st` packets) show up as real
  remote players in a browser joined with `?server=`. 63 of them in view cost ~2 ms GPU on High on the M2 (2026-12-13).
- Controller tests: override `navigator.getGamepads` with a fake standard-mapping pad object.
- For visual checks, use the user's Chrome (claude-in-chrome) and set `game.sky.time` for day/night.
  `game.look.uniforms.debugAO.value = 1` shows the AO buffer.
- GPU cost: rAF timings are vsync-quantized, so stop the loop and time N × `game.composer.render()` followed by a 1-pixel
  `gl.readPixels` (forces the GPU to finish). Compare against the previous commit with `git stash -u` in the same window.
