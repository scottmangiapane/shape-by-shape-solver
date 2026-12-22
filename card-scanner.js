(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ShapeByShapeCardScanner = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Reads a puzzle from a picture of a Shape by Shape card. The pattern on a card
  // is a red and yellow square with a thick teal frame, so the scanner:
  //   1. groups touching red/yellow pixels into regions,
  //   2. fits a four-sided outline to each region and looks for teal around it,
  //   3. samples the 6×6 cells through the outline's perspective, and
  //   4. checks that the red area is what the red pieces would cover.

  const BOARD_SIZE = 6;
  const RED_AREA = 12; // total area, in cells, of the six red pieces
  const SATURATION_LEVELS = [0.45, 0.3, 0.6]; // tried in order, to suit different lighting
  const MIN_REGION_SHARE = 0.004; // of the whole picture
  const MIN_CELL_PIXELS = 6;
  const FRAME_OFFSET = 0.05; // middle of the teal frame, relative to the pattern's width

  // Red quarters of a cell (top, right, bottom, left) -> tile.
  const TILE_BY_QUARTERS = {
    '0000': '□',
    '1111': '■',
    '0011': '◣',
    '0110': '◢',
    '1100': '◥',
    '1001': '◤',
  };
  // Sample points inside a cell's top quarter; the others are rotations of these.
  const QUARTER_SAMPLES = [[0.5, 0.17], [0.36, 0.13], [0.64, 0.13], [0.5, 0.3]];

  /* ---------- Color ---------- */

  function saturation(r, g, b) {
    const max = Math.max(r, g, b);
    return max ? (max - Math.min(r, g, b)) / max : 0;
  }

  // Hue in sixths of a turn: red is about 0 and yellow about 1. Null when the
  // color is not between magenta and green.
  function warmHue(r, g, b) {
    const range = Math.max(r, g, b) - Math.min(r, g, b);
    if (!range) return null;
    if (r >= g && r >= b) return (g - b) / range;
    if (g > b) return 2 + (b - r) / range;
    return null;
  }

  function isWarm(r, g, b, minSaturation) {
    if (Math.max(r, g, b) < 40 || saturation(r, g, b) < minSaturation) return false;
    const hue = warmHue(r, g, b);
    return hue !== null && hue > -0.6 && hue < 1.3;
  }

  function isTeal(r, g, b) {
    const max = Math.max(g, b);
    return max > 25 && max - r > max * 0.15;
  }

  /* ---------- Regions ---------- */

  // Returns the left and right ends of every row of each large warm region,
  // which is all that is needed to find the region's outline.
  function findWarmRegions({ width, height, data }, minSaturation) {
    const pending = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < pending.length; i++, p += 4) {
      if (isWarm(data[p], data[p + 1], data[p + 2], minSaturation)) pending[i] = 1;
    }

    const regions = [];
    const stack = [];
    for (let start = 0; start < pending.length; start++) {
      if (!pending[start]) continue;
      const rows = new Map();
      let area = 0;
      pending[start] = 0;
      stack.push(start);
      while (stack.length) {
        const index = stack.pop();
        const x = index % width;
        const y = (index - x) / width;
        area++;
        const row = rows.get(y);
        if (!row) rows.set(y, [x, x]);
        else if (x < row[0]) row[0] = x;
        else if (x > row[1]) row[1] = x;
        const visit = next => {
          if (pending[next]) { pending[next] = 0; stack.push(next); }
        };
        if (x > 0) visit(index - 1);
        if (x < width - 1) visit(index + 1);
        if (y > 0) visit(index - width);
        if (y < height - 1) visit(index + width);
      }
      if (area < width * height * MIN_REGION_SHARE) continue;
      const points = [];
      for (const [y, [left, right]] of rows) points.push([left, y], [right, y]);
      regions.push({ area, points });
    }
    return regions.sort((a, b) => b.area - a.area);
  }

  /* ---------- Geometry ---------- */

  function cross(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
  function distance(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

  function polygonArea(points) {
    return Math.abs(points.reduce((sum, a, i) => {
      const b = points[(i + 1) % points.length];
      return sum + a[0] * b[1] - b[0] * a[1];
    }, 0)) / 2;
  }

  // Clockwise as seen on screen, since y points down.
  function convexHull(points) {
    const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const half = list => {
      const chain = [];
      for (const point of list) {
        while (chain.length > 1 && cross(chain[chain.length - 2], chain[chain.length - 1], point) <= 0) chain.pop();
        chain.push(point);
      }
      chain.pop();
      return chain;
    };
    return [...half(sorted), ...half(sorted.reverse())];
  }

  // Where the lines a→b and d→c meet beyond b and c, or null if they do not.
  function extendToMeet(a, b, c, d) {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const vx = c[0] - d[0];
    const vy = c[1] - d[1];
    const determinant = ux * vy - uy * vx;
    if (determinant >= -1e-9) return null; // parallel, or spreading apart
    const t = ((d[0] - a[0]) * vy - (d[1] - a[1]) * vx) / determinant;
    return [a[0] + ux * t, a[1] + uy * t];
  }

  // Repeatedly drops the hull edge whose removal adds the least area until only
  // the four real sides are left.
  function fitQuad(hull) {
    const points = hull.slice();
    while (points.length > 4) {
      const count = points.length;
      let best = null;
      for (let i = 0; i < count; i++) {
        const b = points[i];
        const c = points[(i + 1) % count];
        const corner = extendToMeet(points[(i + count - 1) % count], b, c, points[(i + 2) % count]);
        if (!corner) continue;
        const added = polygonArea([b, corner, c]);
        if (!best || added < best.added) best = { i, corner, added };
      }
      if (!best) return null;
      points[best.i] = best.corner;
      points.splice((best.i + 1) % count, 1);
    }
    return points.length === 4 ? points : null;
  }

  // Starts the corners at the board's top left. An upright pattern keeps its
  // orientation; for a diamond, the top corner becomes the top left.
  function orientQuad(quad) {
    const target = Math.PI / 8; // halfway between upright (0°) and diamond (45°)
    let best = null;
    for (let i = 0; i < 4; i++) {
      const [a, b, c, d] = [0, 1, 2, 3].map(offset => quad[(i + offset) % 4]);
      const angle = Math.atan2(b[1] - a[1] + c[1] - d[1], b[0] - a[0] + c[0] - d[0]);
      const error = Math.abs(angle - target);
      if (!best || error < best.error) best = { corners: [a, b, c, d], error, diamond: angle > target };
    }
    return best;
  }

  // Maps board coordinates (0–1 across and down) to picture coordinates.
  function createProjection([a, b, c, d]) {
    const dx1 = b[0] - c[0];
    const dx2 = d[0] - c[0];
    const dy1 = b[1] - c[1];
    const dy2 = d[1] - c[1];
    const sx = a[0] - b[0] + c[0] - d[0];
    const sy = a[1] - b[1] + c[1] - d[1];
    const determinant = dx1 * dy2 - dx2 * dy1;
    const g = (sx * dy2 - dx2 * sy) / determinant;
    const h = (dx1 * sy - sx * dy1) / determinant;
    return (u, v) => {
      const w = g * u + h * v + 1;
      return [
        ((b[0] - a[0] + g * b[0]) * u + (d[0] - a[0] + h * d[0]) * v + a[0]) / w,
        ((b[1] - a[1] + g * b[1]) * u + (d[1] - a[1] + h * d[1]) * v + a[1]) / w,
      ];
    };
  }

  /* ---------- Reading ---------- */

  function pixelAt({ width, height, data }, [x, y]) {
    const px = Math.round(x);
    const py = Math.round(y);
    if (!(px >= 0 && py >= 0 && px < width && py < height)) return null;
    const p = (py * width + px) * 4;
    return [data[p], data[p + 1], data[p + 2]];
  }

  // Average color around a point, which evens out camera noise.
  function averageAt(image, [x, y], radius) {
    const sum = [0, 0, 0];
    let count = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const pixel = pixelAt(image, [x + dx, y + dy]);
        if (!pixel) continue;
        count++;
        pixel.forEach((value, channel) => { sum[channel] += value; });
      }
    }
    return count ? sum.map(value => value / count) : null;
  }

  function hasTealFrame(image, project) {
    const steps = 12;
    return [0, 1, 2, 3].every(side => {
      let teal = 0;
      for (let i = 0; i < steps; i++) {
        const along = (i + 0.5) / steps;
        const across = side % 2 ? 1 + FRAME_OFFSET : -FRAME_OFFSET;
        const pixel = pixelAt(image, side < 2 ? project(along, across) : project(across, along));
        if (pixel && isTeal(...pixel)) teal++;
      }
      return teal >= steps * 0.7;
    });
  }

  function findPattern(image, minSaturation) {
    for (const region of findWarmRegions(image, minSaturation)) {
      const hull = convexHull(region.points);
      const quad = hull.length >= 4 && fitQuad(hull);
      if (!quad || region.area < polygonArea(quad) * 0.75) continue;
      const sides = quad.map((point, i) => distance(point, quad[(i + 1) % 4]));
      const shortest = Math.min(...sides);
      if (shortest < MIN_CELL_PIXELS * BOARD_SIZE || shortest < Math.max(...sides) * 0.5) continue;
      const { corners, diamond } = orientQuad(quad);
      const project = createProjection(corners);
      if (hasTealFrame(image, project)) return { corners, diamond, project };
    }
    return null;
  }

  // Splits the sampled hues into a red and a yellow group. Comparing the card's
  // colors with each other keeps this working under tinted light.
  function redYellowThreshold(hues) {
    const sorted = hues.slice().sort((a, b) => a - b);
    let red = sorted[Math.floor(sorted.length * 0.05)];
    let yellow = sorted[Math.floor(sorted.length * 0.95)];
    if (!(yellow - red > 0.35)) return null;
    for (let i = 0; i < 8; i++) {
      const middle = (red + yellow) / 2;
      const mean = list => list.reduce((sum, hue) => sum + hue, 0) / list.length;
      red = mean(sorted.filter(hue => hue < middle));
      yellow = mean(sorted.filter(hue => hue >= middle));
    }
    return (red + yellow) / 2;
  }

  function readBoard(image, { corners, project }) {
    const cellPixels = Math.min(...corners.map((point, i) => distance(point, corners[(i + 1) % 4]))) / BOARD_SIZE;
    const radius = Math.min(3, Math.floor(cellPixels / 14));
    const quarters = []; // hues sampled in each quarter of each cell
    for (let i = 0; i < BOARD_SIZE * BOARD_SIZE * 4; i++) {
      const quarter = i % 4;
      const column = Math.floor(i / 4) % BOARD_SIZE;
      const row = Math.floor(i / 4 / BOARD_SIZE);
      quarters.push(QUARTER_SAMPLES.map(([x, y]) => {
        for (let turn = 0; turn < quarter; turn++) [x, y] = [1 - y, x];
        const pixel = averageAt(image, project((column + x) / BOARD_SIZE, (row + y) / BOARD_SIZE), radius);
        return pixel && saturation(...pixel) > 0.2 ? warmHue(...pixel) : null; // null: glare
      }).filter(hue => hue !== null));
    }

    const threshold = redYellowThreshold(quarters.flat());
    if (threshold === null) return null;
    const reds = quarters.map(hues => {
      if (hues.length < 2) return '?';
      const share = hues.filter(hue => hue < threshold).length / hues.length;
      return share >= 0.75 ? '1' : share <= 0.25 ? '0' : '?';
    });

    const board = Array.from({ length: BOARD_SIZE }, (_, row) => Array.from({ length: BOARD_SIZE }, (_, column) => {
      const start = (row * BOARD_SIZE + column) * 4;
      return TILE_BY_QUARTERS[reds.slice(start, start + 4).join('')];
    }));
    if (board.flat().includes(undefined)) return null;
    return reds.filter(red => red === '1').length / 4 === RED_AREA ? board : null;
  }

  // Takes ImageData, or anything with the same width, height, and RGBA data.
  // Returns null when no card is visible. Otherwise returns the pattern's corners
  // and its board, which is null when the pattern could not be read reliably.
  function scan(image) {
    let unreadable = null;
    for (const minSaturation of SATURATION_LEVELS) {
      const pattern = findPattern(image, minSaturation);
      if (!pattern) continue;
      const result = { corners: pattern.corners, diamond: pattern.diamond, board: readBoard(image, pattern) };
      if (result.board) return result;
      unreadable = unreadable || result;
    }
    return unreadable;
  }

  return { scan, createProjection };
});
