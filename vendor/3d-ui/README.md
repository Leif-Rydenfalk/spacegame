# 3d-ui

Consoles, instruments and machines as real, lit, three-dimensional things. You describe them as a tree, the way you do in React, and every
part is solid geometry with depth, shadow, wear and sound. Letters are solid. Screens are solid. Nothing is a flat picture.

```js
import { stage, mount, h, Dev, Row, Cap, Nixie, useState } from '3d-ui';

const App = () => {
  const [n, set] = useState(0);
  return h(Dev, { skin: 'field', title: 'counter', lean: 'free', deep: 60 },
    h(Row, null, h(Cap, { name: 'ADD', col: 'or', onPress: () => set(n + 1) }), h(Nixie, { n: 3, value: n })));
};
mount(stage(document.querySelector('canvas')).panel, h(App));
```

Take hold of a device anywhere between its controls and turn it round. `lean: 'free'` stays as you leave it, `'spring'` comes back, `false` is fixed.
The right mouse button turns it from anywhere.

## Machines from numbers

```js
import { Machine, random, parse, code, cross, join, mutate, total } from '3d-ui';

const a = random(1), b = random(2);
h(Machine, { gene: a });                    // a working radio: power, channel, loudness, talk
h(Machine, { gene: cross(a, b, 7) });       // a child with traits of both
h(Machine, { gene: join(a, b) });           // both bolted side by side, sharing their insides
h(Machine, { gene: join(a, b, 'down') });   // stacked
h(Machine, { code: code(a) });              // every machine has a short name that brings it back
```

A gene picks one way of doing one thing: the outline, the mast, the screen, how you tune, how you talk, what is on the back. `total` is how many
different machines there are. The tests build hundreds and check that every one works, that nothing overlaps and that nothing hangs over the edge.

## What is in it

| File | What it holds |
| --- | --- |
| `geo.js`, `metal.js` | Solids from outlines and profiles, and one material with paint, chips, rust, scratches and grime |
| `rules.js` | The few rules everything follows: a cap is pressed, a turner turns, a cable hangs, a mark is printed, a thing breaks |
| `parts.js`, `more.js`, `body.js` | The parts: dials, tubes, levers, keys, reels, screens, masts, clips, battery packs, triggers |
| `relief.js` | A pen with the words of a 2D canvas that builds solid marks and letters |
| `view.js` | Components, state, layout, `On` for the other five sides of a device, `define` for your own parts |
| `kit.js` | Everyday widgets: tabs, tables, calendars, notices |
| `compose.js` | Say what a console must do and get one, in any of sixteen styles, whole or broken |
| `breed.js` | Machines from genes |
| `sound.js` | Every sound, made from numbers |
| `stage.js` | A page of its own: renderer, light, pointer |

`panel.render(renderer)` draws into a texture, `panel.picture`, that you lay over your own three.js scene.

## cast: panels traced by light, without a library

`src/cast` turns an ordinary page into a console. It needs no three.js and no bundler. Everything on the panel is one surface of heights; light is traced over it (sun, sky, one bounce, lamps that light their neighbours), added up over a few seconds and then kept as a picture. At rest it costs nothing.

```html
<main data-cast="shell" data-col="olive" data-up="48">
  <div data-cast="screen"></div>
  <button data-cast="key" data-lit="amber">SEND</button>
  <span data-cast="jack" id="a"></span><span data-cast="jack" id="b"></span>
  <i data-cast="wire" data-from="#a" data-to="#b" data-col="red"></i>
</main>
<script type="module">
  import { cast } from '3d-ui/cast/page.js'; import { hands } from '3d-ui/cast/hands.js';
  const S = cast(document.body, { lean: 0.34 }); hands(S, document.body, { sound: true });
</script>
```

- **Parts:** shell, plate, bay, well, seam, group, print, screen, key, button, toggle, knob, pointer, slider, throttle, jog, gauge, vu, drums, leds, nixie, lamp, valve, jack, wire, cable, ribbon, pcb, fan, reel, heatsink, coil, grille, vents, holes, handle, rail, clasp, cover, sticker, screw.
- **lean:** a camera without perspective. 0 looks straight down, 0.34 shows the sides that face you. It never moves by itself; `S.lean(v)` changes it.
- **Wires** (`ropes.js`) have weight, keep their length and lie on what is below them.
- **hands.js:** keys sink, toggles snap, knobs, wheels, sliders and levers follow the finger, wires are pulled out and plugged in, a shell with `data-module data-row="1"` is lifted and put down in another place of its row. All sounds are computed (`sound.js`). A control with `aria-pressed` or an input inside belongs to your page and is left alone.
- **Turning parts** (fan, reel) are traced once per phase and then played like a film.
- **As a dependency:** `npx 3d-ui-kit <folder>` copies the few files a page needs, with a checksum.
- **See it:** `gallery/rack.html`, nine modules in nine styles.

## Run it

```bash
npm install
npm test
npm run gallery
```

The gallery has 29 pages. `?p=RADIOS`, `?p=BREED` and `?p=SIDES` show the machines, `?p=PARTS` the parts, `?p=BROKEN` what damage does.

Needs three.js 0.170 and WebGL 2. Licensed under MIT or Apache 2.0, as you like.

## How you look at it

`new Panel({ view })` or `dress(root, { view })`, and later `panel.look(view)` / `page.view(view)`:

| view | what it is |
| --- | --- |
| `'corner'` (pages start with this) | orthographic, depth leans up and to the left: you see two flanks of everything |
| `'desk'` | orthographic, depth leans straight up, like a mixing desk in front of you |
| `'deep'` | the same as corner, with more depth |
| `'front'` | orthographic, straight on |
| `'eye'` | a camera that sees as an eye does |
| `{ kind: 'flat', slant: [x, y] }` | your own: a thing 10 high is drawn 10 * slant to the side |

With the flat camera words are never bent or blurred: they only move with the part they lie on. Nothing turns after the pointer; ask for that with `data-look="0.5"` or `data-lean="spring"`, and stand a device at an angle with `data-turn="-35 0 45"`.

Something that lies deep inside a device (a map under the plate) is drawn away from its place. `panel.cover(device, x, y, z)` gives the place on the plate right above it as you see it, for its words; `panel.spot(device, x, y, z)` gives the pixel on the screen. Ask again after `look()`.

## Light

`new Panel({ light })` or `dress(root, { light })`, and later `panel.shine(light)` / `page.light(light)`: `'above'` (pages start with this: shadows fall straight down the page), `'corner'` (from the upper left, a Panel starts with this), or your own `[x, y, z]`: x right, y up, z towards you.

## Motion and shadow

Devices land one after another, the plate sinks a little where you press, keys rise out of their sockets, lamps die slowly (`motion.js`). `page.land()` plays the arrival again, `motion: false` and the reader's own "less motion" setting turn it off. Flat bodies throw a soft shadow that is worked out from the light and their height, sharper where they are near; cut out or turned bodies throw the drawn one.
