# LIKELIMBO

A browser puzzle‑platformer in the spirit of **LIMBO** — a small silhouette boy
with two glowing eyes feels his way through a foggy monochrome forest full of
gaps, spikes, swinging blades and dark water.

Built with **three.js** for the atmosphere (parallax silhouette layers, volumetric
fog, film‑grain + vignette post‑processing) and a hand‑written 2D physics engine
for the platforming. Every sound is **procedurally synthesized** with the Web
Audio API, so there are no asset files to download.

![style: monochrome silhouette](https://img.shields.io/badge/style-monochrome%20silhouette-111) ![engine: three.js](https://img.shields.io/badge/engine-three.js-111) ![audio: procedural](https://img.shields.io/badge/audio-procedural-111)

## Screenshots

| The opening clearing | The crate puzzle & blade | The light at the end |
| --- | --- | --- |
| ![opening](media/opening.png) | ![crate puzzle](media/crate-puzzle.png) | ![the light](media/the-light.png) |

> These frames are rendered from the actual level geometry and palette. The live
> in-browser build adds animation, true 3D parallax/fog, particles and sound.

## Play

The game loads three.js from a CDN, and browsers only allow ES‑module loading
over `http(s)://` (not `file://`), so you need to serve the folder. Any static
server works:

```bash
# Python (already on most machines)
python3 -m http.server 8000

# or Node
npx serve .
```

Then open **http://localhost:8000** and click *enter the forest*.

> Turn your volume up — the ambience and effects are a big part of the mood.

## Controls

| Action | Keys |
| ------ | ---- |
| Move   | `←` `→` or `A` `D` |
| Jump   | `Space` / `W` / `↑` |
| Restart at last checkpoint | `R` |

On touch devices: tap the **left third** of the screen to go left, the
**middle** to go right, and the **right side** to jump.

## What's in it

- **Atmosphere** — gradient sky, four parallax tree layers fading into fog,
  drifting dust motes, swaying foreground grass, and a film‑grain / vignette /
  desaturation post‑process pass.
- **Physics & feel** — gravity, acceleration/friction, variable‑height jumps,
  *coyote time* and *jump buffering* so the controls feel forgiving.
- **Puzzles & hazards** — a jump over water, spikes to clear, a **pushable
  crate** you must move to climb a ledge, **swinging blade pendulums**, and a
  **moving platform** ride across a chasm.
- **Flow** — checkpoints, instant respawn, a death counter, and a glowing
  doorway of light at the end.
- **The boy** — a black silhouette with two glowing eyes, an articulated
  walk/idle/jump animation, and a crumple on death.

## Project layout

```
index.html         markup + import map + UI overlays
styles.css         menu / HUD styling
src/
  main.js          boot + DOM wiring + graceful load‑failure handling
  Game.js          orchestration: loop, camera, state machine, hazards
  Player.js        the boy: physics, collision, crate pushing, animation
  Level.js         level geometry, hazards, crates, movers, the goal
  Environment.js   sky, fog, parallax forest, particles, grass
  Audio.js         procedural Web Audio ambience + effects
  Input.js         keyboard + touch input
  postfx.js        grain + vignette + desaturation shader pass
```

## Tuning

Most of the "game feel" lives at the top of `src/Player.js` (`GRAVITY`,
`MOVE`, `JUMP_VY`, `COYOTE`, `BUFFER`). The level is authored as a sequence of
calls in `Level._build()` — add a `_solid`, `_spikes`, `_crate`, `_mover` or
`_pendulum` to extend the forest.
