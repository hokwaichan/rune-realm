# Rune Realm

A first-person spell-casting game in the browser: defend the village of Millbrook from waves of raiders
using magic cast with **hand signs in front of your webcam** (or the number keys 1–9). Buildings break
apart piece by piece, people ragdoll, and fire spreads.

Built with [three.js](https://threejs.org), [Rapier](https://rapier.rs) physics and
[MediaPipe](https://ai.google.dev/edge/mediapipe) hand tracking.

## Play

- **Look around:** mouse (click the game to capture it)
- **Walk:** arrow keys · **Jump:** Space · **Sprint:** Shift · **Pause:** Esc or P
- **Cast:** hold a spell's hand sign (or press its number key) to charge it, let go to fire.
  The start screen lists every sign.

The webcam is optional, and only used for reading hand signs. Nothing leaves your computer.

## Run it yourself

```sh
npm install
npm run dev      # http://localhost:5200
npm test
npm run build    # static site in dist/
```

## Credits

Textures, sky and leaf images: see [public/assets/CREDITS.md](public/assets/CREDITS.md) (all CC0).
