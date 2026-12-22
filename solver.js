(function (root) {
  'use strict';

  const SIZE = 6;
  const parse = text => text.split('/').map(row => [...row]);
  // The game has two of each piece.
  const RED_PIECES = ['◣□/■◣', '◢■◤', '◢◣/◥◤'].flatMap(text => [parse(text), parse(text)]);
  const YELLOW_PIECES = ['■◤/■◣', '◢■■◣', '◢■■/□□◥', '◢■◤/◥◤□'].flatMap(text => [parse(text), parse(text)]);
  const EXAMPLE_BOARD = parse('□◢◣□□□/□◥■□□□/□□■□□◢/□□■■■■/□□◥■◥◤/□□◢■□□');

  // Every cell is split into quarters: top 1, right 2, bottom 4, left 8. A board,
  // or a piece placed on it, is one number (a "mask") with four bits per cell.
  // Pieces overlap when their masks share a bit, and `|` combines them.
  const QUARTERS = { '□': 0, '■': 15, '◣': 12, '◢': 6, '◥': 3, '◤': 9 };
  const TILE_BY_QUARTERS = Object.fromEntries(Object.entries(QUARTERS).map(([tile, bits]) => [bits, tile]));
  const FULL_BOARD = (1n << BigInt(SIZE * SIZE * 4)) - 1n;

  function toMask(shape, x = 0, y = 0) {
    let mask = 0n;
    shape.forEach((row, dy) => row.forEach((tile, dx) => {
      mask |= BigInt(QUARTERS[tile]) << BigInt(((y + dy) * SIZE + x + dx) * 4);
    }));
    return mask;
  }

  function toBoard(mask) {
    return Array.from({ length: SIZE }, (_, y) => Array.from({ length: SIZE }, (_, x) =>
      TILE_BY_QUARTERS[(mask >> BigInt((y * SIZE + x) * 4)) & 15n]));
  }

  function area(mask) { return mask.toString(2).replaceAll('0', '').length / 4; }

  const TRANSPOSED = { '□': '□', '■': '■', '◣': '◥', '◥': '◣', '◢': '◢', '◤': '◤' };
  const MIRRORED = { '□': '□', '■': '■', '◣': '◢', '◢': '◣', '◥': '◤', '◤': '◥' };
  function transpose(shape) { return shape[0].map((_, x) => shape.map(row => TRANSPOSED[row[x]])); }
  function mirror(shape) { return shape.map(row => row.map(tile => MIRRORED[tile]).reverse()); }

  // Every distinct way to put a piece on the board.
  function placementsOf(shape, piece) {
    const placements = new Map();
    // Alternating these two flips visits all eight rotations and reflections.
    for (let i = 0; i < 8; i++) {
      for (let y = 0; y <= SIZE - shape.length; y++) {
        for (let x = 0; x <= SIZE - shape[0].length; x++) {
          const mask = toMask(shape, x, y);
          placements.set(mask, { piece, shape, x, y, mask });
        }
      }
      shape = i % 2 ? mirror(shape) : transpose(shape);
    }
    return [...placements.values()];
  }

  // Finds placements that use every piece and exactly cover the target. Returns
  // null when there are none, or when `maxSteps` runs out.
  function cover(target, pieces, { random, maxSteps = Infinity } = {}) {
    if (area(target) !== pieces.reduce((sum, shape) => sum + area(toMask(shape)), 0)) return null;
    let steps = 0;

    function search(open, options) {
      if (!open) return [];
      if (++steps > maxSteps) return null;
      // Branch on the quarter that the fewest placements can cover.
      let candidates = options;
      for (let bit = 1n; bit <= open && candidates.length > 1; bit <<= 1n) {
        if (!(open & bit)) continue;
        const covering = options.filter(option => option.mask & bit);
        if (covering.length < candidates.length) candidates = covering;
      }
      if (random) candidates = shuffle(candidates, random);
      for (const choice of candidates) {
        const rest = search(open & ~choice.mask, options.filter(option =>
          option.piece !== choice.piece && !(option.mask & choice.mask)));
        if (rest) return [choice, ...rest];
      }
      return null;
    }

    return search(target, pieces.flatMap(placementsOf).filter(option => !(option.mask & ~target)));
  }

  function shuffle(items, random) {
    const result = items.slice();
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  // Each layer is a list of placements, or null if it has no solution.
  function solveBoth(board) {
    const red = toMask(board);
    return { red: cover(red, RED_PIECES), yellow: cover(FULL_BOARD & ~red, YELLOW_PIECES) };
  }

  // Tiles the whole board with all the pieces at random; the red ones are the
  // puzzle. Starting over beats finishing an unlucky search.
  function generatePuzzle() {
    let placements = null;
    while (!placements) placements = cover(FULL_BOARD, [...RED_PIECES, ...YELLOW_PIECES], { random: Math.random, maxSteps: 200 });
    const red = placements.filter(({ piece }) => piece < RED_PIECES.length);
    return toBoard(red.reduce((mask, placement) => mask | placement.mask, 0n));
  }

  const api = { EXAMPLE_BOARD, solveBoth, generatePuzzle };
  if (typeof module === 'object') module.exports = api;
  else root.ShapeByShapeSolver = api;
})(globalThis);
