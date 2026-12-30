# PROGRESS

## Done
- Project scaffold: TypeScript (strict), Vite (`base: './'`), PixiJS v8, Vitest, GitHub Pages workflow (`.github/workflows/deploy.yml`).
- Dynamic asset pipeline: `tools/import.py`, `tools/gen-sprites.mjs`, `src/data/sprites.json`, all 8 asset category folders in `public/assets/`.
- Imported 8 crisp raw assets (`jets/f16`, `helicopters/mi25_copter`, `missiles/ballistic`, `missiles/cruise`, `interceptors/48n6`, `interceptors/9m96e2`, `launchers/s400`, `launchers/akash`).
- Pure deterministic `src/sim/` engine: seeded Mulberry32 RNG, exponential atmosphere + ISA speed of sound, multi-ridge seeded terrain heightmap, curved-Earth radar horizon & terrain masking, cold/hot launch flight physics, midcourse lead + terminal PN guidance, segment-to-segment no-tunneling fuze, attack jet half-loop/roll maneuver, ballistic decoys, ARM radar-homing, wave scheduler, live trajectory prediction, and scoring.
- PixiJS v8 renderer: continuous blended sky (Troposphere → Stratosphere → Mesosphere → Space), twinkling stars, curved Earth limb, parallax clouds, multi-layer mountains with snowline & coastal bay, night-mode terrain glow, toggleable radar coverage/terrain-shadow overlay, tactical icons & real sprites with automatic/box-guided jagged breakup debris, pooled particle engine (cold launch gas/dust ring, exhaust plume expansion, wind-drifted smoke, atmospheric explosions, smoke-free space kinetic intercepts), smooth ribbon trails, and FREE/FOLLOW/CINEMATIC camera with touch/pinch/wheel gestures.
- Landscape-mobile C2 UI: top status bar & speed controls, right-edge altitude ruler with layer tags & live markers, bottom-left interactive minimap, collapsible left drawer with phosphor sweep radar scope & track list, EMCON radar master switch, 2-tap launch panel with live firing-solution readouts, live missile action bar, title/level selector, settings modal, debrief screen, and `?gallery` asset & breakup inspector.
- Synthesized WebAudio engine with space silence and distance-delayed booms.
- Vitest test suite (`tests/sim.test.ts`, `tests/balance.test.ts`).

## Broken / Known Notes
- Missing sprite folders for `bombers`, `drones`, and `radars` (code-drawn placeholders active until art is added via `tools/import.py`).
- `mi25_copter.png` contains painted rotor blades, marked `baked_rotors: true` in its `config.json` so the renderer adds a subtle blur shimmer instead of overlapping solid lines.

## Next
- Open `http://localhost:4173` (and `http://localhost:4173/?gallery`) in your browser to inspect gameplay and asset breakup previews visually (automated webview browser verification could not connect in this session).
- Push to GitHub to trigger `.github/workflows/deploy.yml` for GitHub Pages deployment.
- Add more aircraft/bomber/drone/radar art via `tools/import.py` when ready.
- Optional future enhancement: radar jamming noise & false plots.
