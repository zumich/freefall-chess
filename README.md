# Freefall Chess

A chess variant where the board starts empty and every piece drops in from your hand.
Plain HTML, CSS and JavaScript, plus one PHP file for online games. No build step.

## Layout

| Path | What it is |
| --- | --- |
| `index.html` | The page |
| `css/style.css` | All styles, themes and dark mode |
| `js/rules.js` | Rules engine: moves, drops, check, game end |
| `js/engine.js`, `js/worker.js` | Computer opponent (runs in a Web Worker) |
| `js/app.js` | Menu, board, input, animations, online play |
| `js/sound.js` | Sound effects, synthesized in the browser |
| `js/online.js` | Talks to the online game server |
| `api/game.php` | Online game server (see `api/README.txt`) |
| `assets/` | Logo and piece sets |

## Branches and deploys

* `staging` deploys to the Cloudways staging app.
* `main` deploys to the live site.

Work goes to `staging` first. When it checks out, merge `staging` into `main`.
Deploys run from `.github/workflows/deploy.yml` (needs the repo secrets CLOUDWAYS_EMAIL and CLOUDWAYS_API_KEY).

## Running locally

```
php -S localhost:8000
```

Then open http://localhost:8000. Online play needs PHP; everything else works from any static server.

## Piece set credits

Classic by Colin M.L. Burnett (GPLv2+), Merida by Armando Hernandez Marroquin (GPLv2+),
Chessnut by Alexis Luengas (Apache 2.0), Fantasy and Spatial by Maurizio Monge (MIT),
Papercut by Nikolay Anzarov (CC BY 4.0), Toy by RhosGFX (CC0). Taken from the lichess project.
