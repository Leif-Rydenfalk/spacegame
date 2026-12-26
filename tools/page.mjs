// the page and the reports people send from it. GET serves the built game; POST /report keeps one report: a line of JSON, then the picture.
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.map': 'application/json' }, MAX = 8e6, KEEP = 2000;
export function page(root, reports) {
  root = resolve(root); let kept = null; const say = (r, code, o) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  return (q, r) => {
    let path; try { path = decodeURIComponent(new URL(q.url, 'http://x').pathname); } catch { return say(r, 400, { ok: false }); }
    if (q.method === 'POST' && path.endsWith('/report')) {
      // only the game's own page may post here, not some other site open in the same browser
      const from = q.headers.origin; if (from) { let h = ''; try { h = new URL(from).host; } catch { /* not an address */ } if (h !== q.headers.host) return say(r, 403, { ok: false, why: 'other site' }); }
      const L = []; let n = 0, over = false; q.on('data', c => { n += c.length; if (n > MAX) { if (!over) { over = true; say(r, 413, { ok: false, why: 'too large' }); q.destroy(); } } else L.push(c); }); q.on('error', () => {});
      q.on('end', () => { if (over) return; try { const b = Buffer.concat(L), i = b.indexOf(10), m = JSON.parse(b.subarray(0, i < 0 ? b.length : i).toString('utf8')), pic = i < 0 ? Buffer.alloc(0) : b.subarray(i + 1); if (!m || !/^[a-z0-9]{8,40}$/.test(m.id || '')) return say(r, 400, { ok: false, why: 'no id' }); if (pic.length && !(pic[0] === 0xff && pic[1] === 0xd8)) return say(r, 400, { ok: false, why: 'not a jpeg' });
        mkdirSync(reports, { recursive: true }); if (kept === null) { const f = join(reports, 'count'); kept = existsSync(f) ? statSync(f).size : 0; } const name = join(reports, m.id + '.json'); if (existsSync(name)) return say(r, 200, { ok: true, again: true }); if (kept >= KEEP) return say(r, 507, { ok: false, why: 'full' });
        if (pic.length) writeFileSync(join(reports, m.id + '.jpg'), pic); writeFileSync(name, JSON.stringify(m, null, 1)); appendFileSync(join(reports, 'index.jsonl'), JSON.stringify({ id: m.id, at: String(m.at || '').slice(0, 40), kind: String(m.kind || '').slice(0, 12), text: String(m.text || '').slice(0, 2000) }) + '\n'); appendFileSync(join(reports, 'count'), '.'); kept++; say(r, 200, { ok: true }); } catch { say(r, 400, { ok: false, why: 'unreadable' }); } }); return;
    }
    if (q.method !== 'GET' && q.method !== 'HEAD') return say(r, 405, { ok: false }); const f = normalize(join(root, path.endsWith('/') ? path + 'index.html' : path)); if (f !== root && !f.startsWith(root + sep)) return say(r, 403, { ok: false }); let s; try { s = statSync(f); } catch { /* not there */ } if (!s || !s.isFile()) return say(r, 404, { ok: false });
    r.writeHead(200, { 'content-type': TYPE[extname(f)] || 'application/octet-stream', 'content-length': s.size, 'cache-control': path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache', 'x-content-type-options': 'nosniff' }); if (q.method === 'HEAD') return r.end(); createReadStream(f).on('error', () => r.destroy()).pipe(r);
  };
}
