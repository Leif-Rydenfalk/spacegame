# Where the sound inside the ship comes from

`ship-space.js` is taken from `emberwild-soundlab/ship-engine.js`, the Emberwild Walkable Multi-Room
Spaceship Acoustic Engine (v2). Leif Rydenfalk's own work, used here under its MIT licence:

```
MIT License

Copyright (c) 2026 Leif Rydenfalk & Aetherplant Contributors (ce-net)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

What was taken: the impulse responses (object cavities, the dead booth, the four-way room, the metal
hull) and the loudness threshold that decides how much of a sound shakes the hull. What was left behind:
the five fixed demo rooms, the hop table, `aether_ship.wasm` and `ship-worklet.js`. The game makes its
own sources in code, and the rooms are the real parts of the real ship.

`~/dev/room-sound` (`acoustics.js`, `propagation.js`, `room.js`) was read and **not** copied: it is
AGPL-3.0 and this repository is MIT / Apache-2.0, so copying it in would change the licence of the game.
Its idea is used instead: the path a sound takes is measured, not guessed from distance. Here the
measuring is done over the ship's own room graph (`b.nb`, seam lengths, air), which suits polygon rooms
better than casting rays.
