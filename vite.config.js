import { defineConfig } from 'vite';
import { readFileSync, mkdirSync, writeFileSync, appendFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
// 3d-ui may be a link to a checkout next door while both are being worked on: let the server read it, and keep one copy of three
// lab.html is the second page in the build: the MPM proving ground (src/gpu/lab.js)
// deep.html is the third: the underground world, halls, parks and slides (src/belt/deep.js, src/sim/deep.js)
const input = { main: fileURLToPath(new URL('./index.html', import.meta.url)), lab: fileURLToPath(new URL('./lab.html', import.meta.url)), deep: fileURLToPath(new URL('./deep.html', import.meta.url)), planet: fileURLToPath(new URL('./planet.html', import.meta.url)) };
// bug and slowness reports from the game land in ../spacegame-reports/<day>/: one .json with the numbers, one picture beside it, one line in index.tsv.
// Only pages this server served may post, and a day holds at most 400
const reports = { name: 'reports', configureServer(server) { server.middlewares.use('/report', (q, a, next) => {
  if (q.method !== 'POST') return next(); const no = (c, why) => { a.statusCode = c; a.end(JSON.stringify({ ok: false, why })); }; let from = ''; try { from = new URL(q.headers.origin || '').host; } catch { /* none */ } if (from !== q.headers.host) return no(403, 'other page');
  const B = []; let n = 0; q.on('data', d => { n += d.length; if (n > 12e6) q.destroy(); else B.push(d); }); q.on('end', () => { try {
    const b = Buffer.concat(B), i = b.indexOf(10), m = JSON.parse(b.subarray(0, i < 0 ? b.length : i).toString()), day = new Date().toISOString().slice(0, 10), dir = join(process.env.REPORTS || join(process.cwd(), '..', 'spacegame-reports'), day), id = String(m.id || Date.now()).replace(/[^\w-]/g, '').slice(0, 60) || 'x'; mkdirSync(dir, { recursive: true }); if (readdirSync(dir).length > 800) return no(507, 'day is full');
    writeFileSync(join(dir, id + '.json'), JSON.stringify(m, null, 1)); if (i >= 0 && b.length > i + 9) { const p = b.subarray(i + 1); writeFileSync(join(dir, id + (p[0] === 0x89 ? '.png' : p[0] === 0xff ? '.jpg' : p.subarray(0, 4).toString() === 'RIFF' ? '.webp' : '.bin')), p); }
    appendFileSync(join(dir, 'index.tsv'), [m.at, m.kind, m.cause || '', m.frameMs || '', String(m.text || '').replace(/\s+/g, ' ').slice(0, 300), id].join('\t') + '\n'); a.setHeader('content-type', 'application/json'); a.end('{"ok":true}');
  } catch (e) { no(400, String(e.message)); } }); }); } };
export default defineConfig({ base: './', plugins: [reports], define: { __VERSION__: JSON.stringify(version) }, worker: { format: 'es' }, resolve: { dedupe: ['three'] }, server: { fs: { strict: false } }, optimizeDeps: { exclude: ['3d-ui'] }, build: { target: 'es2022', chunkSizeWarningLimit: 1500, rollupOptions: { input } } });
