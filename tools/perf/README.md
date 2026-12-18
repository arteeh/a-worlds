# Walk-Around Stutter & Frame-Timing Profiler

End-to-end Playwright browser test that loads A-Worlds maps, walks through them (`WASD` + jump) while smoothly sweeping camera yaw and pitch 360 degrees, and records:

- Frame-time distribution (`fps`, `p50`, `p95`, `p99`, `max` ms)
- Frame drops (`>20 ms`, `>33.3 ms`, `>50 ms`) and browser `longtask` pauses
- Per-frame WebGL causal counters (`compileShader`, `linkProgram`, `WebGLRenderTarget.setSize`, `texImage2D`/`texSubImage2D`, mirror render passes, draw calls, triangles)
- Console WebGL shader errors and uncaught page errors

## Usage

Run against local `hub/` and `greenhouse/` submodules in Ultra mode:

```bash
node tools/perf/walk-stutter.mjs --quality ultra
```

Run against the live Cloudflare Workers sites:

```bash
node tools/perf/walk-stutter.mjs --live --quality ultra
```

Common options:

- `--worlds lounge,square,vrmc` — test a subset of worlds (`hub`, `lounge`, `square`, `100avatars`, `vrmc`, `commons`, `greenhouse`).
- `--quality ultra|high|medium|low` — graphics quality tier (default `ultra`).
- `--duration 8000` — walk duration per world in milliseconds.
- `--width 1920 --height 1080` — viewport dimensions.
- `--max-p95 25 --max-drops-33 10` — pass/fail thresholds.
- `--json report.json` — save full structured metrics to disk.
- `PLAYWRIGHT_MODULE` / `CHROMIUM_PATH` / `AFRAME_JS_PATH` — optional overrides when Playwright or Chromium is installed outside the repo root.
