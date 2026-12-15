# CYB3SC4P3

The cyberscape of the city’s network drowns in a neon-lit web of data-transfer meshes. Glowing holoads rotate above impenetrable corporate databanks, hawking a future no one wants to buy. Data-transport vessels glide along the shimmering web, delivering precisely measured packets of encrypted information into fortified vaults. Corporate Watchdogs patrol the streets and trace intruders through the grid.

<img width="2560" alt="map_screenshot" src="https://github.com/user-attachments/assets/15487a44-f21e-48dd-82b8-f1e764f655b1" />

## Development

Use Node.js 24 and pnpm 11. The repository pins the package manager version and includes a lockfile.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the URL Vite prints in a WebGL 2 browser. Click the game to capture the mouse. Move with WASD, aim with the mouse, fire with left click, and press M to scan. F toggles Hack after the first key. On a touchscreen, release the right stick to fire.

## Checks and builds

- `pnpm check` runs ESLint, the Node test suite, and the production build.
- `pnpm format` formats the source and tests with Prettier.
- `pnpm build` writes the game to `dist/`. Use `pnpm preview` to test that build locally.

For static hosting, publish the entire `dist/` directory. The source `index.html` needs Vite to resolve module imports. Opening **`dist/index.html`** directly from disk runs the game with generated sectors. The built HTML includes the game code, styles, and Three.js. HTTP hosting enables the Minsk snapshots and street labels.

## GitHub Pages

In [Settings → Pages](https://github.com/x3qt/CYB3SC4P3/settings/pages), select **GitHub Actions** as the deployment source. The [Pages workflow](.github/workflows/pages.yml) runs the checks and publishes `dist/` on pushes to `main`. You can also run it manually from the Actions tab on `main`.

The default project URL is [x3qt.github.io/CYB3SC4P3/](https://x3qt.github.io/CYB3SC4P3/). Keep the generated `dist/` directory out of version control.

## Code layout

- [main.js](src/main.js) coordinates the scene, simulation, game progression, and HUD.
- [grid.js](src/grid.js), [maps.js](src/maps.js), and [sites.js](src/sites.js) handle coordinates, sector loading, and objective placement.
- [transition.js](src/transition.js) manages pause, retry, and commit during sector changes.
- [collision.js](src/collision.js) indexes building footprints and resolves movement. [navigation.js](src/navigation.js) handles roads and routing.
- [controls.js](src/controls.js) and [player.js](src/player.js) handle input, movement, and Hack buffer calculations.
- [effects.js](src/effects.js), [audio.js](src/audio.js), and [game.css](src/game.css) provide visual effects, synthesized audio, and interface styles.

## Map data

The hosted game loads nine Minsk sector snapshots from [public/maps/](public/maps/). The extract was taken on 2026-11-24 from the [OpenStreetMap map API](https://api.openstreetmap.org/api/0.6/map?bbox=27.538%2C53.884%2C27.574%2C53.902). The JSON files include the road, building, and waterway geometry used by the game. Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).

Street labels use [Droid Sans](public/fonts/README.txt) from the Three.js r128 examples, distributed under the [Apache License 2.0](public/fonts/NOTICE).
