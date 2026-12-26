// node tools/lab/metal.mjs [scene] - pictures of the GPU matter solver on the real frigate.
//
// Not the same path as look.sh. That one builds the game and shoots it in Chrome's own headless mode, which is
// right for WebGL. WebGPU is different: headless Chrome asks Vulkan for VK_EXT_headless_surface, the NVIDIA driver
// does not have it, and WebGPU quietly falls back to SwiftShader on the processor. So this starts a virtual screen
// and runs Chrome in its ordinary windowed mode against it, which is the only way the GTX 1060 is actually used.
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const scene = process.argv[2] || 'ship';
const SHOTS = process.env.SHOTS || new URL('../../../shots/', import.meta.url).pathname;
fs.mkdirSync(SHOTS, { recursive: true });
const say = s => console.log(s);
const num = (v, d = 2) => (v === null || v === undefined || !isFinite(v) ? '?' : (+v).toFixed(d));

// a virtual screen, reused if one is already up
try { execSync('pgrep -f "Xvfb :99" >/dev/null 2>&1'); } catch {
  spawn('Xvfb', [':99', '-screen', '0', '1700x1200x24'], { detached: true, stdio: 'ignore' }).unref();
  await new Promise(r => setTimeout(r, 2500));
}
// Chrome reads the screen from the environment it inherits, so this has to be set on the process, not handed to
// puppeteer alone. The session bus goes: given one, Chrome asks systemd for a scope of its own and leaves the
// cgroup this job runs in, which is exactly what the queue guard is there to prevent.
process.env.DISPLAY = ':99';
delete process.env.DBUS_SESSION_BUS_ADDRESS;
try { execSync('pgrep -f "Xvfb :99" >/dev/null 2>&1'); } catch { say('FAILED no virtual screen on :99'); process.exit(1); }
const PORT = 5300 + Math.floor(Math.random() * 90);
const vlog = fs.openSync('/tmp/metal-vite.log', 'w');
const vite = spawn('npx', ['vite', '--port', String(PORT), '--host', '127.0.0.1'],
  { stdio: ['ignore', vlog, vlog], env: { ...process.env } });
const stop = () => { try { vite.kill('SIGTERM'); } catch {} };
process.on('exit', stop);
const BASE = `http://127.0.0.1:${PORT}`;
let up = false;
for (let i = 0; i < 75; i++) {
  try { execSync(`curl -sf -o /dev/null ${BASE}/tools/live-page.html`); up = true; break; } catch {}
  await new Promise(r => setTimeout(r, 1000));
}
if (!up) {
  say('FAILED the dev server never answered on ' + BASE);
  say(fs.readFileSync('/tmp/metal-vite.log', 'utf8').slice(-1200));
  stop(); process.exit(1);
}

const profile = '/tmp/metal-profile-' + process.pid;
fs.rmSync(profile, { recursive: true, force: true });
const b = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  headless: false, userDataDir: profile, protocolTimeout: 600000,
  dumpio: !!process.env.DUMPIO,
  args: ['--no-first-run', '--enable-unsafe-webgpu', '--enable-features=Vulkan',
         '--use-angle=vulkan', '--ozone-platform=x11', '--window-size=1600,1000', '--mute-audio'],
});
let rc = 0;
try {
  const p = await b.newPage();
  await p.setViewport({ width: 1600, height: 1000 });
  p.on('pageerror', e => say('PAGEERR ' + String(e.stack || e).slice(0, 500)));
  p.on('console', m => { if (m.type() === 'error') say('ERR ' + m.text().slice(0, 400)); });
  await p.goto(`${BASE}/tools/live-page.html?q=2`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction('window.LIVE_READY || window.LIVE_ERROR', { timeout: 180000 });
  const err = await p.evaluate(() => window.LIVE_ERROR);
  if (err) throw new Error('page: ' + err);

  await p.evaluate(s => window.LIVE.load(s), scene);
  say('--- ' + scene);

  const shot = async (k) => {
    const f = `${SHOTS}/metal-${scene}-${k}.jpg`;
    await p.screenshot({ path: f, type: 'jpeg', quality: 84 });
    say('    ' + f);
  };
  // the frame at rest, then the round going in, then what is left of the ship
  await p.evaluate(() => window.LIVE.advance(1e-5));
  await shot(0);
  const hit = scene === 'ship' ? [0, -26, 0, 2600, 90, 0.5, 'steel'] : [-24, 2, 1400, 0, 1.2, 0.22, 'steel'];
  await p.evaluate(h => window.LIVE.hit(...h), hit);
  for (let k = 1; k <= 4; k++) {
    for (let i = 0; i < 6; i++) await p.evaluate(() => window.LIVE.advance(1 / 240));
    const st = await p.evaluate(() => window.LIVE.stats());
    say(`    t=${num(st.t, 3)}s  ${st.particles.toLocaleString()} particles, ${st.shards} shards, `
      + `quality ${st.quality}, ${num(st.gpuMs)} ms on the GPU, step ${JSON.stringify(st.step)}`);
    await shot(k);
  }
  const pcs = await p.evaluate(() => window.LIVE.pieces());
  say(`    ${pcs.length} separate pieces, ${pcs.filter(x => x.n > 1).length} of more than one shard`);
} catch (e) { say('FAILED ' + String(e.stack || e).slice(0, 800)); rc = 1; }
await b.close().catch(() => {});
stop();
fs.rmSync(profile, { recursive: true, force: true });
process.exit(rc);
