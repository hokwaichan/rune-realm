# Rune Realm

**▶ Play it now: [rune-realm.vercel.app](https://rune-realm.vercel.app)**

A first-person spell-casting game in the browser. Raiders pour out of the fortress across the river,
and you hold the village of Millbrook with nine spells, cast by making **hand signs at your webcam**
or by pressing the number keys 1–9. Everything is breakable: buildings come apart piece by piece,
people ragdoll, and fire spreads. The villagers are breakable too, so mind your aim.

![Millbrook at the start of a game, with the spell bar along the bottom](docs/screenshot.jpg)

## How to play

| Control | Action |
| --- | --- |
| Mouse | look around (click the game to capture the mouse) |
| ↑ ↓ ← → | walk |
| Space | jump |
| Shift | sprint |
| A hand sign, or keys 1–9 | charge a spell: hold to grow it, let go to fire |
| Esc or P | pause (Rebuild Millbrook, settings) |
| F3 | performance overlay |

### Spells

| Key | Hand sign | Spell |
| --- | --- | --- |
| 1 | ✊ fist | Fireball |
| 2 | 👉 finger gun (index out, thumb up) | Chain Lightning |
| 3 | 🐾 claw (all fingers half bent) | Earth Spikes |
| 4 | ✋ open palm | Force Push |
| 5 | 🤲 both palms facing each other, a ball's width apart | Water Wave |
| 6 | ☝️ point (index only, thumb tucked) | Tornado |
| 7 | 🤘 horns (index and pinky) | Black Hole |
| 8 | 🔺 triangle: both hands, thumb tips and index tips touching | Nuclear Blast |
| 9 | 🤞 crossed fingers | Void Collapse |

Nuclear Blast and Void Collapse are ultimates: they need a lot of mana before they start charging.
Signs read the same however your hand is tilted. A V sign or a thumbs up casts nothing, so you can
rest your hand without firing.

### Webcam and options

The webcam is optional and only reads your hand signs. Everything runs in your browser, so no video
leaves your computer. Without a webcam, or if you'd rather not allow it, cast with the number keys.

- Add `?look=mouse` to the address to skip the webcam entirely.
- Add `?quality=high` for the full graphics: sharper shadows, ambient occlusion, denser grass, 2K
  textures and more detailed trees. The default is tuned to stay smooth on a laptop.
- **Settings** (on the start and pause screens) has volume, aim assist, head-bob and a webcam preview.

## Run it yourself

Needs [Node.js](https://nodejs.org) 20.19 or newer.

```sh
npm install
npm run dev      # http://localhost:5200
npm test         # the test suite (Vitest)
npm run build    # static site in dist/
```

Every push to `main` redeploys the live site on Vercel.

## Built with

- [three.js](https://threejs.org) for the 3D graphics
- [Rapier](https://rapier.rs) for physics
- [MediaPipe hand landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) for reading hand signs
- [three-pinata](https://github.com/dgreenheck/three-pinata) for breaking buildings into pieces
- [ez-tree](https://github.com/dgreenheck/ez-tree) for the trees
- [Vite](https://vite.dev) for the dev server and build

## Credits

Textures and sky are from [Poly Haven](https://polyhaven.com) and are public domain (CC0). See
[public/assets/CREDITS.md](public/assets/CREDITS.md) for every file and its source.
