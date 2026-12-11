# Run This World (RTW)

Original open-world crime sandbox in the browser: three.js 0.170 + Vite 6, plain ES modules, no game server.
Live: https://derbaxter.github.io/RTW/ (GitHub Pages, deployed by `.github/workflows/deploy.yml` on every push to `main`).

## Commands

- `npm run dev`: dev server on http://localhost:5173 (`window.game` is the Game instance)
- `npm run build`: static build in `dist/` (relative asset paths via `vite.config.js` `base: './'`)
- Multiplayer TURN credentials come from `VITE_TURN_HOST/USERNAME/CREDENTIAL`: `.env.local` locally (git-ignored),
  GitHub repo secrets in CI. Without them online play still works, but only between networks that allow direct WebRTC.

## Code map (src/)

- `main.js`: `Game`. Renderer + EffectComposer (RenderPass, UnrealBloom, OutputPass), quality levels
  (`applyQuality`, Auto steps down when frames > 22 ms), UI wiring, explosions, death/respawn, save (`localStorage rtw-save-v1`), main loop.
- `city.js`: procedural 8×8 block city (merged geometry per material), lamps, traffic lights, map canvas. Exports grid constants.
- `textures.js`: all procedural canvas textures. `sky.js`: sky shader, sun/moon, fog, PMREM reflections (rebuilt only when the sky changes).
- `vehicle.js`: car models (static parts merged per material, cached per type), arcade physics, `WheelPool` (all tyres/rims as 2 InstancedMeshes).
- `traffic.js`: traffic AI, police AI, `VehicleManager`. `peds.js`: pedestrians/cops/gangs + `PedManager`.
- `humanoid.js`: people. All parts share one vertex-coloured material (`BODY_MAT`); parts merged per joint and cached; `humanoidLOD`.
- `player.js`, `camera.js`, `input.js` (keyboard/mouse + Gamepad API mapping), `weapons.js` (hitscan), `wanted.js`, `missions.js`, `hud.js`, `fx.js`, `audio.js` (all WebAudio, no asset files).
- `net.js`: P2P multiplayer (Trystero 0.27 / Nostr signalling + Metered TURN). Each client owns its own player and the car it drives;
  ambient traffic, peds, police and missions are local. Remote cars are "ghost" `Vehicle`s with `v.remote = peerId` (no local physics,
  `damage()` ignored); damage is applied by the victim via `hit` messages; car explosions broadcast `boom` by `v.netId`.

## Conventions

- Heading: forward = (sin h, cos h); right = (-cos h, sin h). Turning right decreases heading. Right-hand traffic, lane offset 3.5.
- Must stay original: no names, characters, logos or text from existing games.

## Performance rules (measured; keep them)

- The bottleneck was CPU draw calls (~1,040/frame → 378 after merging). Don't add per-car or per-person meshes: merge into the cached
  per-type geometry or the shared materials instead. Shadows only for nearby cars (<70 m) and people (<40 m).
- On High, 4× MSAA at 1.5× resolution was the GPU bottleneck; High uses 2× MSAA. Rebuilding the PMREM causes a ~30–60 ms hitch.

## Testing recipes

- Headless Chrome via puppeteer-core with `--use-angle=swiftshader --enable-unsafe-swiftshader`. It's slow (~6 fps), so stop
  the loop (`game.renderer.setAnimationLoop(null)`) and step manually: `game.input.pollPad(); game.update(1/30); game.input.endFrame()`.
- Start a game: `game.input.free = true; document.getElementById('play').click()` (or `play-online` with `#room=CODE` in the URL).
- Background pages get no requestAnimationFrame, so in two-page multiplayer tests drive each page with `setInterval` calling `game.update`.
- `?relay` in the URL forces all WebRTC through TURN (verifies the relay credentials).
- Controller tests: override `navigator.getGamepads` with a fake standard-mapping pad object.
- For visual checks, use the user's Chrome (claude-in-chrome) and set `game.sky.time` for day/night.
