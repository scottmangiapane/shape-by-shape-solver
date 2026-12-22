const assert = require('node:assert/strict');
const Scanner = require('../card-scanner.js');
const Solver = require('../solver.js');

const COLORS = {
  table: [88, 78, 66],
  card: [222, 230, 240],
  teal: [0, 115, 135],
  line: [25, 25, 25],
  red: [195, 25, 50],
  yellow: [230, 205, 50],
};
const IS_RED = {
  '□': () => false,
  '■': () => true,
  '◣': (x, y) => y > x,
  '◢': (x, y) => x + y > 1,
  '◥': (x, y) => x > y,
  '◤': (x, y) => x + y < 1,
};

function cardColor(board, u, v) {
  const outside = Math.max(-u, u - 1, -v, v - 1);
  if (outside > 0.3) return COLORS.table;
  if (outside > 0.095) return COLORS.card;
  if (outside > 0.01) return COLORS.teal;
  if (outside > 0) return COLORS.line;
  const column = Math.min(5, Math.floor(u * 6));
  const row = Math.min(5, Math.floor(v * 6));
  return IS_RED[board[row][column]](u * 6 - column, v * 6 - row) ? COLORS.red : COLORS.yellow;
}

// Draws a card with the given size and rotation. `tilt` adds perspective.
function drawCard(board, { size = 200, degrees = 0, tilt = 0, light = [1, 1, 1], noise = 0, paint = cardColor } = {}) {
  const width = 480;
  const height = 640;
  const data = new Uint8ClampedArray(width * height * 4);
  const cos = Math.cos(degrees * Math.PI / 180);
  const sin = Math.sin(degrees * Math.PI / 180);
  let seed = 1;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const depth = (1 + tilt * (y - height / 2) / height) * size;
      const px = (x - width / 2) / depth;
      const py = (y - height / 2) / depth;
      const color = paint(board, px * cos + py * sin + 0.5, py * cos - px * sin + 0.5);
      const p = (y * width + x) * 4;
      color.forEach((value, i) => { data[p + i] = value * light[i] + (random() - 0.5) * noise; });
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

const views = {
  'straight on': {},
  'slightly turned': { degrees: 12 },
  'turned the other way': { degrees: -12 },
  'a diamond': { degrees: 45 },
  'a turned diamond': { degrees: 55 },
  'far away': { size: 80 },
  'close up': { size: 380 },
  'tilted': { degrees: 8, tilt: 0.5 },
  'in dim light': { light: [0.4, 0.4, 0.4] },
  'in warm light': { light: [1.1, 0.85, 0.55] },
  'in cool light': { light: [0.75, 0.9, 1.1] },
  'with noise': { noise: 70 },
};
const boards = [Solver.EXAMPLE_BOARD, ...Array.from({ length: 5 }, () => Solver.generatePuzzle().board)];
for (const board of boards) {
  for (const [name, view] of Object.entries(views)) {
    const result = Scanner.scan(drawCard(board, view));
    assert.ok(result, `a card ${name} should be found`);
    assert.deepEqual(result.board, board, `a card ${name} should be read correctly`);
    assert.equal(result.diamond, (view.degrees || 0) > 22.5, `a card ${name} should have the right orientation`);
  }
}

const [board] = boards;
assert.equal(Scanner.scan(drawCard(board, { paint: () => COLORS.table })), null, 'a picture without a card should be ignored');
const withoutFrame = (...args) => {
  const color = cardColor(...args);
  return color === COLORS.teal ? COLORS.card : color;
};
assert.equal(Scanner.scan(drawCard(board, { paint: withoutFrame })), null, 'a pattern without the teal frame should be ignored');

const wrongArea = board.map(row => row.slice());
wrongArea[0][0] = '■';
const misread = Scanner.scan(drawCard(wrongArea));
assert.ok(misread, 'a pattern with the wrong red area should still be located');
assert.equal(misread.board, null, 'a pattern with the wrong red area should not be imported');

console.log(`Card scanner tests passed. Read ${boards.length} boards in ${Object.keys(views).length} views each.`);
