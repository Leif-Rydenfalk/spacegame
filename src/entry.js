// what to start: the ship in the belt (the game as Leif asked for it, 2026-12-25), or the surface game and its scenarios
const q = new URLSearchParams(location.search);
if (['act', 'scenario', 'test', 'title', 'slot'].some(k => q.has(k)) || sessionStorage.getItem('spacegame:continue')) import('./main.js'); else import('./belt/game.js');
