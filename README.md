# Run This World (RTW)

An open-world crime sandbox for the browser, built with three.js. Steal cars, take jobs, and dodge the cops in the procedurally generated city of Port Calder.

## Run

```sh
npm install
npm run dev      # http://localhost:5173
npm run build    # static build in dist/
```

## Multiplayer

Click **Play online** on the title screen. You get a room code, and the invite link is on the pause screen (M). Anyone who opens the link and clicks **Join room** drops into your city.

- There's no game server. Browsers connect directly to each other over WebRTC using [Trystero](https://github.com/dmotz/trystero). Public Nostr relays are only used to introduce players to each other.
- To play with friends, host the static build somewhere with HTTPS (GitHub Pages, Netlify, Cloudflare Pages and so on): `npm run build`, then upload `dist/`. WebRTC's crypto needs HTTPS or localhost, so a plain `http://` LAN address won't work.
- Each player controls their own character and car. Shots, hits, explosions and kills are sent between browsers. Ambient traffic, pedestrians, police and jobs are local to each player. The time of day and traffic lights follow whoever has been in the room longest.
- It works best with 2–8 players. Some strict networks (corporate, some mobile) block direct connections. Adding a TURN or relay server would fix that.

## Controls

| Key | Action |
| --- | --- |
| WASD / arrows | Move / drive |
| Mouse | Look (click the game to capture the mouse) |
| Shift | Sprint |
| Space | Jump / handbrake |
| F | Enter, exit or steal a car |
| LMB / RMB | Shoot or punch / aim |
| 1-4, mouse wheel | Switch weapon |
| H | Horn |
| R | Cycle radio station (plays in cars) |
| M / Esc | Pause and show the map |

### Controller

Any controller the browser recognises works: Xbox, PlayStation, Switch Pro and most USB/Bluetooth pads. Press a button once after loading so the browser exposes it.

| Button | On foot | In a car |
| --- | --- | --- |
| Left stick | Move (push gently to walk) | Steer |
| Right stick | Look | Look |
| RT / R2 | Shoot / punch | Accelerate |
| LT / L2 | Aim (snaps to a nearby target) | Brake / reverse |
| A / Cross | Jump | Handbrake |
| B / Circle | Sprint (hold) | Horn |
| Y / Triangle | Enter car | Exit car |
| LB / RB | Switch weapon | |
| D-pad left/right | | Radio station |
| Start / View | Pause and map (Start or A resumes) | |

Controllers also vibrate for gunfire, hits, crashes and explosions (Chrome and Edge).

## What's in it

- **City**: an 8×8 block grid with downtown towers, parks, parking lots, a hospital, a police station, Dex Auto, and the docks. Buildings have lit windows at night. Traffic lights cycle, and there are street lamps and crosswalks.
- **Driving**: arcade physics with grip, handbrake drifts, body roll, damage, smoke, fire and explosions. There are 7 vehicle types.
- **Traffic AI**: cars follow lanes, stop at red lights, brake for obstacles, honk, back out when stuck, and panic when they hear gunfire.
- **Pedestrians**: they walk the sidewalks, cross at crosswalks, flee from gunfire, get hit by cars, and drop cash.
- **Wanted system**: 1-5 stars. Police cruisers chase you across the road grid and cops get out on foot. At 1 star they try to arrest you; at 2+ they shoot. Break line of sight to lose them.
- **Weapons**: fists, pistol, SMG and shotgun, all hitscan with headshots.
- **Jobs**: 8 story jobs from 3 contacts (Dex, Auntie Rose, Kade), then endless odd jobs. Walk into a glowing marker to start one.
- **Day/night cycle**: a full day takes 24 real minutes.
- **Radio**: three synthesized stations. All audio is generated with WebAudio, so there are no asset files.
- **Graphics settings**: Auto, High, Medium or Low on the pause screen. Auto steps quality down by itself on slower computers.
- **Saving**: money, ammo and job progress are saved to localStorage.

## Code map

`src/main.js` game loop and glue · `city.js` world generation · `vehicle.js` car physics/models · `traffic.js` traffic + police AI · `peds.js` pedestrians/cops/gangs · `player.js` · `weapons.js` · `wanted.js` · `missions.js` · `hud.js` · `camera.js` · `sky.js` · `fx.js` · `audio.js` · `physics.js` collision and ray tests
