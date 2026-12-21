# Build task: "Last Light Wing" — a complete offline flight game

You are building a competition entry for make.fun's **"Make the best flight game"** bounty ($100 USDC).
Everything you write is submitted as **your own authored work**, checked line by line against your
transcripts. So: **write every line yourself, in this repository, in this session.** Do not copy the
kit's starter game, do not download code, do not paste from anywhere.

## What is already here (do not change these)

- `vendor/makefun-game.ts` — the kit's library, **byte-identical, never edit it**. `main.ts` imports
  `buildDossier` from it and writes `dossier.json`. This is a hard gate.
- `main.ts` — the entrypoint the grader runs (`node main.ts`). It copies `game/` and `screenshots/`
  to the output dir and writes `dossier.json` with `buildDossier`. Keep that behaviour. You may
  improve it, but it must still `import { buildDossier } from './vendor/makefun-game.ts'` and write
  `dossier.json` exactly as now.
- `LICENSE`, `README.md`, `shots.json`, `serve.ts` — leave `LICENSE` alone.
- The kit's starter game was removed on purpose. `game/` and `screenshots/` do not exist yet:
  **you create them.**

Reference only (read, never copy into this repo):
`D:/AI_Agent_ROOT/Jarvis_Workspace/L2-72_自主创收/makefun/kitfresh/f1/best-flight-game-20261220-1200-kit/starter/`
holds the kit's `game/src/shots.js`, `game/src/random.js` and `game/index.html` — read them to learn
the `?shot=` contract and the static-file layout, then write your own.

## The game

**Last Light Wing.** A small propeller plane flies the last hour of daylight over a drowned coast:
basalt sea stacks and thunderstorm canyons, and a lighthouse that has to be reached before the light
goes out. Original art, drawn with canvas 2D primitives — no image files, no libraries, no network.

Requirements:

1. **Plain static files** in `game/`: `game/index.html` at the root plus ES modules under `game/src/`.
   No build step, no bundler, no dependency, no network request at runtime. Must run by opening
   `game/index.html` from disk in a desktop browser.
2. **A real flight model**: lift/drag-ish feel — the plane banks, stalls when slow, gains speed in a
   dive. Keyboard control (arrows or WASD), plus Space for throttle boost. Momentum, not instant
   teleporting.
3. **A loop with a goal**: fly from the start marker to the lighthouse through 3 stages (open sea
   stacks → storm canyon → the lighthouse approach), a countdown of daylight that actually runs out,
   a fuel or stamina resource, a win screen and a lose screen, restart with R, score and best score.
4. **Feel**: parallax sky and sea, drifting storm cells, screen shake on a hard hit, a soft vignette,
   particles for spray and rain, an altitude/heading indicator, and **sound synthesised at runtime
   with Web Audio** (engine drone pitched to speed, wind, thunder, the win chime) — no audio files.
5. **Deterministic shots.** Support `?shot=start|play|storm|win|end&seed=<n>` in the URL: with
   `?shot=` present the game must jump straight into that state and render one frame, with no
   keyboard input needed and no dependency on real elapsed time, so a headless browser screenshot is
   identical every run. Write `shots.json` as an array of `{ "name": "...jpg", "query": "?shot=...&seed=1" }`
   with four entries: `1-start.jpg`, `2-play.jpg`, `3-storm.jpg`, `4-win.jpg`.
6. **`screenshots/`** — create the directory and put four JPEGs in it, 1280x720, each **under 250 KiB**,
   named `1-start.jpg`, `2-play.jpg`, `3-storm.jpg`, `4-win.jpg` (the first by name is the cover).
   Render them yourself: a headless browser is at
   `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`. Serve the game with
   `node serve.ts` (port 8080) or open the file directly, and use
   `msedge.exe --headless=new --disable-gpu --window-size=1280,720 --screenshot=<abs path> "<url>"`
   for each shot. If Edge is unusable, generate the JPEGs another way — they must be real frames of
   your game, not artwork drawn separately.
7. **It must run.** Finish by running `MAKEFUN_OUTPUT_DIR=out node main.ts` and make sure it exits 0
   and `out/dossier.json` exists and validates. Fix everything it complains about.

## Caps that will refuse the entry (hard limits)

- `game/` at most 993 files and 48 MiB in total, no path over 1000 bytes.
- `game/index.html` at most 1 MiB.
- at most 4 screenshots, each at most 256 KiB, PNG or JPEG.
- dossier text at most 160 KiB.

## How to work

- **One file per tool call.** Write `game/src/config.js`, then `game/src/world.js`, then
  `game/src/render.js`, then `game/src/input.js`, then `game/src/audio.js`, then `game/src/main.js`,
  then `game/index.html` — your own design, your own names, in whatever order you like.
- **Come back and revise.** After the first full playthrough attempt you will find real bugs; fix
  them with edit calls on the files you already wrote. At least one source file must end up written
  and then edited again in a later step — that is a scored gate, so do not treat a file as finished
  the first time you write it.
- Keep a running note in your head of what is done; do not stop early and do not ask questions.
- Do not run `git commit`, `git add` or any git write command.
- Do not delete `vendor/`, `main.ts`, `LICENSE`, `README.md`.

Start now. When you are done, print a short list of the files you wrote and the result of
`MAKEFUN_OUTPUT_DIR=out node main.ts`.
