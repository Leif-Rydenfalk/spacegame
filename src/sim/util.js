// sim/util: pure maths for the space simulation. Nothing in src/sim touches the page, so it also runs in Node (tools/mp-server.mjs, tools/sim-test.mjs).
export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => v >= b ? b : v > a ? v : a;      // what is not a number becomes the lower end
export function angDiff(a, b) { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
export function hash(x, y, s) { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); h ^= h >>> 16; h = Math.imul(h, 2246822519); h ^= h >>> 13; return (h >>> 0) / 4294967296; }
export function noise(x, y, s) { const i = Math.floor(x), j = Math.floor(y); let f = x - i, g = y - j; f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g); const a = hash(i, j, s), b = hash(i + 1, j, s), c = hash(i, j + 1, s), d = hash(i + 1, j + 1, s); return a + (b - a) * f + (c - a) * g + (a - b - c + d) * f * g; }
export const fbm = (x, y, s) => noise(x, y, s) * 0.5333 + noise(x * 2.03, y * 2.03, s + 17) * 0.2667 + noise(x * 4.1, y * 4.1, s + 31) * 0.1333 + noise(x * 8.3, y * 8.3, s + 47) * 0.0667;
export function rng(seed) { let a = seed >>> 0; const f = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; f.state = () => a; f.r = (lo, hi) => lo + f() * (hi - lo); return f; }
