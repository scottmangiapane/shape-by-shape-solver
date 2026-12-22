# Shape by Shape Solver

<p align="center">
<img src="shape-by-shape-box.png" width=20%>
</p>

A static browser-based solver for [ThinkFun’s](https://www.thinkfun.com/) Shape by Shape spatial puzzle. Scan a puzzle card with your camera or draw its red and yellow shapes, solve both layers, or generate a randomized challenge with a verified solution that stays hidden until revealed.

**Try it online:** https://scottmangiapane.github.io/shape-by-shape-solver/

## Screenshot

![demo](/screenshot.png)

## How to play

1. Select **Scan a puzzle card** and point your camera at a card, or choose a photo of one. You can also pick a tile shape and click cells to draw the puzzle. Empty cells matter.
2. Select **Solve puzzle** to find the red and yellow piece placements.
3. Select **Generate puzzle** for a new solvable challenge, then reveal the solution when you’re ready.

The combined solution view shows both colors at once, outlines only actual piece boundaries, and includes row/column markers and piece starting coordinates.

### Scanning cards

Keep the card’s whole teal frame in view and avoid glare. The puzzle is imported as soon as it has been read reliably. On cards with a diamond-shaped pattern, the diamond’s top corner becomes the top left of the board. Images are processed in the browser and never uploaded.

## Run locally

Open `index.html` in a modern browser. No install, build step, or server is required. To host the app, publish `index.html`, `styles.css`, `app.js`, `scan-dialog.js`, `card-scanner.js`, and `solver.js` to any static host. Browsers only allow camera access on HTTPS sites and `localhost` (some also allow local files); choosing a photo works everywhere. The live site is hosted with GitHub Pages.

## Tests

The optional tests require Node.js:

```sh
node tests/solver.test.js
node tests/card-scanner.test.js
```

The solver tests cover solving, randomized puzzle generation, and fast rejection of impossible all-red/all-yellow boards. The solver checks total shape area before searching, then always fills the spot that the fewest pieces can cover.

The scanner tests read computer-drawn cards at different angles, sizes, and lighting, and check that pictures without a card are rejected.

## Puzzle rules

- Empty cells, full squares, and four triangle orientations are supported.
- Complementary triangles can combine to form a square.
- Pieces may rotate or reflect; each piece is used exactly once.

## Project files

- `index.html` — page structure and project introduction
- `shape-by-shape-box.png` — ThinkFun game box image used in the introduction
- `styles.css` — responsive interface
- `app.js` — canvas rendering and interaction
- `scan-dialog.js` — camera and photo scanning dialog
- `card-scanner.js` — finds and reads puzzle cards in pictures
- `solver.js` — puzzle rules, solver, and generator
- `tests/solver.test.js` — solver and generator tests
- `tests/card-scanner.test.js` — card scanner tests

## License

MIT. See `LICENSE`.
