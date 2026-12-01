# Freefall Chess

A chess variant where the board starts empty and every piece drops in from your hand.

**Play it at [freefall.sumitshetty.com](https://freefall.sumitshetty.com/)**

Play against the computer, or send a friend a 6-character code and play online. It runs in any modern browser, on desktop or phone.

## How it came about

I created this variant last year while playing over the board with some friends. Then we refined it that afternoon until we reached a satisfactory rule set. I think it works now but please send your suggestions to contact@sumitshetty.com.

This variant is open to play and copy. Feel free to use it as you see fit.

Sumit

### Related variants

Freefall builds on empty-board games like [Unachess](https://en.wikipedia.org/wiki/Unachess) (David Pritchard, *Variant Chess*, 1995) and [Chessembly](https://www.chessvariants.org/rules/chessembly) (Chess Variant Pages, 2016), where the board starts empty and players drop pieces into their own half. What Freefall adds:

* **A pawn-only opening.** The first five turns are pawn drops only, so both sides build a pawn structure before any piece arrives.
* **A king that can stay in hand until turn 20.** Until it lands it cannot be checked, but if it has no safe square to land on by turn 20, you lose. Choosing when to commit the king is part of the game.

## Rules

1. **Empty start.** The board starts empty. Each side holds a full set in hand: 8 pawns, 2 knights, 2 bishops, 2 rooks, a queen and a king.
2. **Pawn phase.** For your first 5 turns you may only drop pawns.
3. **Your half.** Drops go on any empty square in your half: White on ranks 1 to 4, Black on ranks 5 to 8.
4. **Open play.** From turn 6, each turn you either move a piece or drop one from your hand.
5. **King deadline.** Your king must be on the board by your 20th turn. If it is still in hand on turn 20, you must drop it then. A king can never be dropped into check.
6. **Check.** No move or drop may leave your own king in check. A drop can block a check.
7. **Pawns.** Pawns move one square forward and capture diagonally. There is no double step, en passant or castling. Pawns promote on the far rank.
8. **Captures.** Captured pieces leave the game for good.
9. **Winning.** Checkmate wins. If your king has no safe square to land on by turn 20, you lose.
10. **Draws.** Stalemate, the same position three times, 50 moves each with no capture, pawn move or drop, or too little material left to mate.

You need nothing special to play it over the board: one chess set, with every piece starting off the board.

## Features

* **vs Computer** with three levels. The engine searches in a Web Worker, so the page never freezes.
* **vs Friend** online: create a game, share the code or link, play in real time. Draw offers, resign, rematch with colours swapped, and rejoin after a reload.
* A guide panel that tells you what you are allowed to do each turn.
* Light and dark mode, 8 board styles, 7 piece sets, animations and sound effects, each of which can be turned off.

## Running it yourself

There is no build step. Clone the repo and serve the folder with PHP:

```
php -S localhost:8000
```

Then open http://localhost:8000.

Everything except online play works from any static web server. Online play needs PHP 7.4 or newer and a writable `api/` folder; see [`api/README.txt`](api/README.txt).

## Project layout

| Path | What it is |
| --- | --- |
| `index.html` | The game page |
| `privacy.html` | Privacy page |
| `css/style.css` | All styles, board themes and dark mode |
| `js/rules.js` | Rules engine: moves, drops, check, game end |
| `js/engine.js`, `js/worker.js` | Computer opponent |
| `js/app.js` | Menu, board, input, guide, animations, online play |
| `js/sound.js` | Sound effects, synthesized in the browser (no audio files) |
| `js/online.js` | Client for the online game server |
| `api/game.php` | Online game server: rooms, codes, moves, long-polling |
| `assets/` | Logo and piece sets |

## Deploys

* `staging` deploys to the staging site.
* `main` deploys to the live site.

After changing anything in `css/` or `js/`, run `sh scripts/bump-version.sh` before committing. It stamps a new version on the CSS and JS links so browsers and Cloudflare load the new files instead of cached ones.

Deploys run from `.github/workflows/deploy.yml` and need the repo secret `CLOUDWAYS_API_KEY` (a Cloudways Access Token).

## Licence

The code is under the [MIT licence](LICENSE): use it, copy it, change it, host your own copy. The rules of the variant are free for anyone to play and build on.

The piece sets keep their artists' licences, and come from the [lichess](https://github.com/lichess-org/lila) project:

| Set | Artist | Licence |
| --- | --- | --- |
| Classic | Colin M.L. Burnett | GPLv2+ |
| Merida | Armando Hernandez Marroquin | GPLv2+ |
| Chessnut | Alexis Luengas | Apache 2.0 |
| Fantasy, Spatial | Maurizio Monge | MIT |
| Papercut | Nikolay Anzarov | CC BY 4.0 |
| Toy | RhosGFX | CC0 |

## Contact

Suggestions, bugs or games you want to share: contact@sumitshetty.com
