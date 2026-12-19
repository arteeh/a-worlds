#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const HUB_DIR = path.join(REPO_ROOT, 'hub');
const GREENHOUSE_DIR = path.join(REPO_ROOT, 'greenhouse');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.vrm': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.webmanifest': 'application/manifest+json'
};

const LIVE_URLS = {
  hub: 'https://arteeh.com/',
  lounge: 'https://lounge.a-worlds.org/',
  square: 'https://square.a-worlds.org/',
  '100avatars': 'https://100avatars.a-worlds.org/',
  vrmc: 'https://vrmc.a-worlds.org/',
  commons: 'https://commons.a-worlds.org/',
  greenhouse: 'https://greenhouse.a-worlds.org/'
};

function parseArgs(argv) {
  const opts = {
    live: false,
    quality: 'ultra',
    worlds: null,
    width: 1920,
    height: 1080,
    settleMs: 1200,
    walkMs: 7600,
    maxP95: 25,
    maxDrops33: 10,
    executable: process.env.CHROMIUM_PATH || '',
    aframePath: process.env.AFRAME_JS_PATH || '',
    jsonOut: ''
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--live') opts.live = true;
    else if (a === '--quality' && argv[i + 1]) opts.quality = argv[++i];
    else if (a === '--worlds' && argv[i + 1]) {
      opts.worlds = argv[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (a === '--width' && argv[i + 1]) opts.width = Number(argv[++i]) || 1920;
    else if (a === '--height' && argv[i + 1]) opts.height = Number(argv[++i]) || 1080;
    else if (a === '--settle' && argv[i + 1]) opts.settleMs = Math.max(0, Number(argv[++i]) || 1200);
    else if (a === '--duration' && argv[i + 1]) opts.walkMs = Math.max(2000, Number(argv[++i]) || 7600);
    else if (a === '--max-p95' && argv[i + 1]) opts.maxP95 = Number(argv[++i]) || 25;
    else if (a === '--max-drops-33' && argv[i + 1]) opts.maxDrops33 = Number(argv[++i]) || 10;
    else if (a === '--executable' && argv[i + 1]) opts.executable = argv[++i];
    else if (a === '--aframe' && argv[i + 1]) opts.aframePath = argv[++i];
    else if (a === '--json' && argv[i + 1]) opts.jsonOut = argv[++i];
  }
  return opts;
}

function loadPlaywright() {
  const req = createRequire(import.meta.url);
  const candidates = [process.env.PLAYWRIGHT_MODULE || '', 'playwright', 'playwright-core'].filter(Boolean);
  for (const mod of candidates) {
    try {
      const loaded = req(mod);
      if (loaded && loaded.chromium) return loaded;
    } catch {}
  }
  throw new Error('Playwright not found. Install playwright or set PLAYWRIGHT_MODULE=/path/to/playwright.');
}

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let rel = decodeURIComponent((req.url || '/').split('?')[0]);
      if (rel.endsWith('/')) rel += 'index.html';
      const fp = path.join(rootDir, rel);
      if (!fp.startsWith(rootDir) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
        res.end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store'
      });
      res.end(fs.readFileSync(fp));
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, url: 'http://127.0.0.1:' + server.address().port });
    });
  });
}

function appendQuality(url, quality) {
  const parsed = new URL(url);
  parsed.searchParams.set('graphics', quality);
  return parsed.href;
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

function buildLaunchArgs() {
  const args = ['--headless=new', '--ignore-gpu-blocklist', '--enable-webgl'];
  if (process.platform === 'linux') {
    args.push('--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan');
  }
  return args;
}

async function profileWorld(ctx, world, opts) {
  const page = await ctx.newPage();
  const shaderErrors = [];
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (txt.includes('Shader Error')) shaderErrors.push(txt.split('\n')[0]);
    }
  });

  await page.addInitScript(() => {
    const g = globalThis;
    const state = { active: false, frames: [], cur: null, longTasks: [], gpu: '' };
    g.__AW_STUTTER = state;
    const reset = () => ({
      comp: 0,
      link: 0,
      tex2D: 0,
      texSub: 0,
      rtSz: 0,
      mir: 0,
      mainMs: 0,
      rtMs: 0,
      calls: 0,
      tris: 0
    });
    state.cur = reset();

    if (typeof g.PerformanceObserver === 'function') {
      try {
        new g.PerformanceObserver((list) => {
          if (!state.active) return;
          for (const e of list.getEntries()) {
            state.longTasks.push(Number(e.duration.toFixed(1)));
          }
        }).observe({ entryTypes: ['longtask'] });
      } catch {}
    }

    const origGet = g.HTMLCanvasElement.prototype.getContext;
    g.HTMLCanvasElement.prototype.getContext = function (type, attrs) {
      const gl = origGet.call(this, type, attrs);
      if (gl && !gl.__awStutterWrapped && (type === 'webgl2' || type === 'webgl')) {
        gl.__awStutterWrapped = true;
        try {
          const dbg = gl.getExtension('WEBGL_debug_renderer_info');
          if (dbg) state.gpu = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
        } catch {}
        const hooks = [
          ['compileShader', 'comp'],
          ['linkProgram', 'link'],
          ['texImage2D', 'tex2D'],
          ['texSubImage2D', 'texSub']
        ];
        for (const [fn, key] of hooks) {
          const orig = gl[fn];
          if (typeof orig === 'function') {
            gl[fn] = function () {
              if (state.active) state.cur[key] += 1;
              return orig.apply(this, arguments);
            };
          }
        }
      }
      return gl;
    };

    let last = 0;
    const step = (now) => {
      if (state.active && last > 0) {
        state.frames.push({
          dt: Number((now - last).toFixed(2)),
          ...state.cur
        });
        state.cur = reset();
      } else if (state.active) {
        state.cur = reset();
      }
      last = now;
      g.requestAnimationFrame(step);
    };
    g.requestAnimationFrame(step);
  });

  await page.goto(world.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(
    () => {
      const sc = globalThis.document.querySelector('a-scene');
      return Boolean(sc && sc.hasLoaded && sc.renderer && sc.camera);
    },
    null,
    { timeout: 60000 }
  );
  await page.waitForTimeout(opts.settleMs);

  await page.evaluate(() => {
    const g = globalThis;
    const sc = g.document.querySelector('a-scene');
    sc.addEventListener('aw-portal-enter', (e) => e.preventDefault());
    const r = sc.renderer;
    const T = g.THREE || (g.AFRAME && g.AFRAME.THREE);
    const state = g.__AW_STUTTER;
    if (T && T.WebGLRenderTarget && !T.WebGLRenderTarget.prototype.__awStutterWrapped) {
      T.WebGLRenderTarget.prototype.__awStutterWrapped = true;
      const origSetSize = T.WebGLRenderTarget.prototype.setSize;
      T.WebGLRenderTarget.prototype.setSize = function (w, h, d) {
        if (state.active) state.cur.rtSz += 1;
        return origSetSize.call(this, w, h, d);
      };
    }
    const origRender = r.render.bind(r);
    r.render = function (sceneObj, cam) {
      const rt = r.getRenderTarget();
      const t0 = g.performance.now();
      const out = origRender(sceneObj, cam);
      const ms = g.performance.now() - t0;
      if (state.active) {
        if (rt) {
          state.cur.mir += 1;
          state.cur.rtMs = Number((state.cur.rtMs + ms).toFixed(2));
        } else {
          state.cur.mainMs = Number((state.cur.mainMs + ms).toFixed(2));
          state.cur.calls = r.info.render.calls;
          state.cur.tris = r.info.render.triangles;
        }
      }
      return out;
    };
    state.frames.length = 0;
    state.longTasks.length = 0;
    state.active = true;
  });

  const walkInfo = await page.evaluate(async (walkMs) => {
    const g = globalThis;
    const sc = g.document.querySelector('a-scene');
    const camEl = g.document.querySelector('#camera') || g.document.querySelector('[camera]');
    const rigEl = g.document.querySelector('#rig') || (camEl && camEl.parentElement);
    const lc = camEl && camEl.components && camEl.components['look-controls'];
    const startPos = rigEl && rigEl.object3D ? rigEl.object3D.position.toArray() : [0, 0, 0];

    const sleep = (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      });
    const sendKey = (code, down) => {
      g.dispatchEvent(
        new g.KeyboardEvent(down ? 'keydown' : 'keyup', {
          code,
          key: code.replace('Key', '').toLowerCase(),
          bubbles: true
        })
      );
    };

    const ctrl = { stop: false };
    let yaw = 0;
    let prev = g.performance.now();
    const lookLoop = new Promise((resolve) => {
      const tickLook = () => {
        if (ctrl.stop) {
          resolve();
          return;
        }
        const now = g.performance.now();
        const dtS = Math.min(0.05, (now - prev) / 1000);
        prev = now;
        yaw += 1.2 * dtS;
        const pitch = Math.sin(now * 0.002) * 0.25;
        if (lc && lc.yawObject && lc.pitchObject) {
          lc.yawObject.rotation.y = yaw;
          lc.pitchObject.rotation.x = pitch;
        }
        g.requestAnimationFrame(tickLook);
      };
      g.requestAnimationFrame(tickLook);
    });

    const seg = Math.max(400, Math.round(walkMs / 5));
    const segments = [
      ['KeyW', seg],
      ['KeyD', seg],
      ['KeyW', seg],
      ['KeyA', seg],
      ['KeyS', seg]
    ];
    for (let i = 0; i < segments.length; i++) {
      const [code, ms] = segments[i];
      sendKey(code, true);
      if (i === 2) {
        sendKey('Space', true);
        await sleep(120);
        sendKey('Space', false);
        await sleep(Math.max(100, ms - 120));
      } else {
        await sleep(ms);
      }
      sendKey(code, false);
    }

    ctrl.stop = true;
    await lookLoop;

    const endPos = rigEl && rigEl.object3D ? rigEl.object3D.position.toArray() : [0, 0, 0];
    const gfx = g.AWorldsGraphics && g.AWorldsGraphics.getController(sc);
    return {
      tier: gfx ? gfx.getQuality() : 'none',
      moved: Number(Math.hypot(endPos[0] - startPos[0], endPos[2] - startPos[2]).toFixed(2))
    };
  }, opts.walkMs);

  const collected = await page.evaluate(() => {
    const state = globalThis.__AW_STUTTER;
    state.active = false;
    return {
      gpu: state.gpu,
      frames: state.frames,
      longTasks: state.longTasks
    };
  });

  await page.close();

  const dts = collected.frames.map((f) => f.dt).sort((a, b) => a - b);
  const avg = dts.length ? dts.reduce((a, b) => a + b, 0) / dts.length : 0;
  const totals = collected.frames.reduce(
    (acc, f) => {
      acc.comp += f.comp;
      acc.link += f.link;
      acc.tex2D += f.tex2D;
      acc.texSub += f.texSub;
      acc.rtSz += f.rtSz;
      acc.mir += f.mir;
      acc.maxCalls = Math.max(acc.maxCalls, f.calls);
      acc.maxTris = Math.max(acc.maxTris, f.tris);
      return acc;
    },
    { comp: 0, link: 0, tex2D: 0, texSub: 0, rtSz: 0, mir: 0, maxCalls: 0, maxTris: 0 }
  );

  const spikes = [...collected.frames].sort((a, b) => b.dt - a.dt).slice(0, 3);

  return {
    name: world.name,
    url: world.url,
    tier: walkInfo.tier,
    gpu: collected.gpu,
    moved: walkInfo.moved,
    frames: dts.length,
    fps: avg > 0 ? Number((1000 / avg).toFixed(1)) : 0,
    p50: Number(percentile(dts, 0.5).toFixed(1)),
    p95: Number(percentile(dts, 0.95).toFixed(1)),
    p99: Number(percentile(dts, 0.99).toFixed(1)),
    max: Number((dts[dts.length - 1] || 0).toFixed(1)),
    over20: dts.filter((d) => d > 20).length,
    over33: dts.filter((d) => d > 33.3).length,
    over50: dts.filter((d) => d > 50).length,
    longTasks: collected.longTasks.length,
    totals,
    spikes,
    shaderErrors,
    pageErrors
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { chromium } = loadPlaywright();

  let hubSrv = null;
  let ghSrv = null;
  if (!opts.live) {
    hubSrv = await startStaticServer(HUB_DIR);
    ghSrv = await startStaticServer(GREENHOUSE_DIR);
  }

  const allWorlds = opts.live
    ? Object.entries(LIVE_URLS).map(([name, url]) => ({ name, url: appendQuality(url, opts.quality) }))
    : [
        { name: 'hub', url: appendQuality(hubSrv.url + '/', opts.quality) },
        { name: 'lounge', url: appendQuality(hubSrv.url + '/lounge/', opts.quality) },
        { name: 'square', url: appendQuality(hubSrv.url + '/square/', opts.quality) },
        { name: '100avatars', url: appendQuality(hubSrv.url + '/avatars/100avatars/', opts.quality) },
        { name: 'vrmc', url: appendQuality(hubSrv.url + '/avatars/vrmc/', opts.quality) },
        { name: 'commons', url: appendQuality(hubSrv.url + '/avatars/commons/', opts.quality) },
        { name: 'greenhouse', url: appendQuality(ghSrv.url + '/', opts.quality) }
      ];

  const selected = opts.worlds ? allWorlds.filter((w) => opts.worlds.includes(w.name)) : allWorlds;

  const launchOpts = { headless: true, args: buildLaunchArgs() };
  if (opts.executable) launchOpts.executablePath = opts.executable;
  const browser = await chromium.launch(launchOpts);
  const ctx = await browser.newContext({
    viewport: { width: opts.width, height: opts.height },
    deviceScaleFactor: 1
  });

  if (opts.aframePath && fs.existsSync(opts.aframePath)) {
    const body = fs.readFileSync(opts.aframePath);
    await ctx.route('https://aframe.io/releases/1.8.0/aframe.min.js', (route) => {
      route.fulfill({ status: 200, contentType: 'application/javascript', body });
    });
  }

  const report = [];
  let failed = false;

  try {
    for (const w of selected) {
      const r = await profileWorld(ctx, w, opts);
      report.push(r);
      const badP95 = r.p95 > opts.maxP95;
      const badDrops = r.over33 > opts.maxDrops33;
      const badShaders = r.shaderErrors.length > 0 || r.pageErrors.length > 0;
      if (badP95 || badDrops || badShaders) failed = true;
      const badge = badP95 || badDrops || badShaders ? 'FAIL' : 'PASS';
      console.log(
        `${badge} ${r.name.padEnd(11)} | fps=${String(r.fps).padStart(4)} p50=${String(r.p50).padStart(4)} p95=${String(r.p95).padStart(4)} p99=${String(r.p99).padStart(5)} max=${String(r.max).padStart(5)} | >20:${String(r.over20).padStart(3)} >33:${String(r.over33).padStart(3)} >50:${String(r.over50).padStart(2)} LT:${r.longTasks} | comp=${r.totals.comp}/${r.totals.link} rtSz=${r.totals.rtSz} calls=${r.totals.maxCalls} shErr=${r.shaderErrors.length}`
      );
      for (const s of r.spikes) {
        if (s.dt > 25) {
          console.log(
            `     spike dt=${s.dt}ms main=${s.mainMs}ms rt=${s.rtMs}ms mir=${s.mir} rtSz=${s.rtSz} comp=${s.comp}/${s.link} tex=${s.tex2D}/${s.texSub}`
          );
        }
      }
      if (r.shaderErrors.length) console.log('     shaderErrors:', r.shaderErrors.slice(0, 3));
      if (r.pageErrors.length) console.log('     pageErrors:', r.pageErrors.slice(0, 3));
    }
  } finally {
    await browser.close();
    if (hubSrv) hubSrv.server.close();
    if (ghSrv) ghSrv.server.close();
  }

  if (opts.jsonOut) {
    fs.writeFileSync(
      opts.jsonOut,
      JSON.stringify({ quality: opts.quality, live: opts.live, results: report }, null, 2)
    );
  }

  if (failed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
