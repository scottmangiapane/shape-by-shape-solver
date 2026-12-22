(() => {
  'use strict';

  const Solver = window.ShapeByShapeSolver;
  const ScanDialog = window.ShapeByShapeScanDialog;
  if (!Solver) throw new Error('The puzzle solver did not load.');
  if (!ScanDialog) throw new Error('The card scanner did not load.');

  const BOARD_SIZE = 6;
  const EMPTY = '□';
  const SQUARE = '■';
  const TILES = [
    { symbol: EMPTY, label: 'Empty', name: 'empty' },
    { symbol: SQUARE, label: 'Square', name: 'square' },
    { symbol: '◣', label: 'Lower left', name: 'lower-left triangle' },
    { symbol: '◢', label: 'Lower right', name: 'lower-right triangle' },
    { symbol: '◥', label: 'Upper right', name: 'upper-right triangle' },
    { symbol: '◤', label: 'Upper left', name: 'upper-left triangle' },
  ];
  const NAME_BY_SYMBOL = Object.fromEntries(TILES.map(tile => [tile.symbol, tile.name]));

  // Unit-square polygons for each tile; shared by filling and outlining.
  const POLYGONS = {
    [SQUARE]: [[0, 0], [1, 0], [1, 1], [0, 1]],
    '◣': [[0, 0], [0, 1], [1, 1]],
    '◢': [[1, 0], [0, 1], [1, 1]],
    '◥': [[0, 0], [1, 0], [1, 1]],
    '◤': [[0, 0], [1, 0], [0, 1]],
  };

  const css = getComputedStyle(document.documentElement);
  const COLORS = {
    red: css.getPropertyValue('--game-red').trim(),
    yellow: css.getPropertyValue('--game-yellow').trim(),
    outline: '#38251f',
    grid: 'rgba(80, 49, 31, .20)',
  };

  const $ = id => document.getElementById(id);
  const ui = {
    editorBoard: $('editor-board'),
    editorStatus: $('editor-status'),
    solveButton: $('solve-puzzle'),
    generateButton: $('generate-puzzle'),
    clearButton: $('clear-board'),
    scanButton: $('scan-card'),
    solutionEmpty: $('solution-empty'),
    solutionBoard: $('solution-board'),
    solutionFailure: $('solution-failure'),
    statusTag: $('solution-status-tag'),
  };

  const state = {
    board: null,
    selectedSymbol: EMPTY,
    generatedPuzzle: false,
    solutions: null,
    painting: false,
  };

  /* ---------- Drawing ---------- */

  // Sizes a canvas to its place on the page and fills it with yellow. Returns
  // null while it is hidden.
  function startDrawing(canvas) {
    const size = canvas.getBoundingClientRect().width;
    if (!size) return null;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = canvas.height = Math.round(size * ratio);
    const context = canvas.getContext('2d');
    context.scale(ratio, ratio);
    context.fillStyle = COLORS.yellow;
    context.fillRect(0, 0, size, size);
    return { context, size, cell: size / BOARD_SIZE };
  }

  function fillSymbol(context, symbol, x, y, size, color) {
    const polygon = POLYGONS[symbol];
    if (!polygon) return;
    context.fillStyle = color;
    context.beginPath();
    polygon.forEach(([px, py], i) => context[i ? 'lineTo' : 'moveTo'](x + px * size, y + py * size));
    context.closePath();
    context.fill();
  }

  function fillPlacement(context, placement, cell, color) {
    placement.shape.forEach((row, dy) => row.forEach((symbol, dx) => {
      fillSymbol(context, symbol, (placement.x + dx) * cell, (placement.y + dy) * cell, cell, color);
    }));
  }

  function edgeKey(a, b) {
    const [first, second] = a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b] : [b, a];
    return `${first}|${second}`;
  }

  // Edges shared by two cells of the same piece cancel out, leaving only the
  // piece's outline.
  function pieceOutline(placement) {
    const edges = new Map();
    placement.shape.forEach((row, dy) => row.forEach((symbol, dx) => {
      const polygon = (POLYGONS[symbol] || []).map(([px, py]) => [placement.x + dx + px, placement.y + dy + py]);
      polygon.forEach((a, i) => {
        const b = polygon[(i + 1) % polygon.length];
        const key = edgeKey(a, b);
        if (edges.has(key)) edges.delete(key);
        else edges.set(key, [a, b]);
      });
    }));
    return [...edges.values()];
  }

  function strokeEdges(context, edges, cell, width) {
    context.save();
    context.strokeStyle = COLORS.outline;
    context.lineWidth = width;
    context.lineJoin = 'round';
    context.lineCap = 'round';
    context.beginPath();
    for (const [a, b] of edges) {
      context.moveTo(a[0] * cell, a[1] * cell);
      context.lineTo(b[0] * cell, b[1] * cell);
    }
    context.stroke();
    context.restore();
  }

  function drawGridLines(context, size, cell) {
    context.save();
    context.strokeStyle = COLORS.grid;
    context.lineWidth = 1;
    context.beginPath();
    for (let i = 1; i < BOARD_SIZE; i++) {
      const offset = Math.round(i * cell) + 0.5;
      context.moveTo(offset, 0);
      context.lineTo(offset, size);
      context.moveTo(0, offset);
      context.lineTo(size, offset);
    }
    context.stroke();
    context.restore();
  }

  /* ---------- Palette ---------- */

  const palette = document.querySelector('.palette');
  const paletteButtons = TILES.map(({ symbol, label, name }, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'palette-tool';
    button.title = name[0].toUpperCase() + name.slice(1);
    button.setAttribute('aria-keyshortcuts', String(index + 1));
    const preview = document.createElement('canvas');
    preview.className = 'tool-preview';
    preview.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = label;
    button.append(preview, text);
    button.addEventListener('click', () => setSelectedSymbol(symbol));
    return button;
  });
  palette.append(...paletteButtons);

  function drawPalettePreviews() {
    paletteButtons.forEach((button, index) => {
      const drawing = startDrawing(button.querySelector('canvas'));
      if (drawing) fillSymbol(drawing.context, TILES[index].symbol, 0, 0, drawing.size, COLORS.red);
    });
  }

  /* ---------- Editor ---------- */

  const cells = [];

  function buildEditorCells() {
    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'board-cell';
        cell.dataset.x = x;
        cell.dataset.y = y;
        ui.editorBoard.appendChild(cell);
        cells.push(cell);
      }
    }
  }

  function updateCellLabels() {
    cells.forEach((cell, index) => {
      const x = index % BOARD_SIZE;
      const y = Math.floor(index / BOARD_SIZE);
      const label = `Row ${y + 1}, column ${x + 1}: ${NAME_BY_SYMBOL[state.board[y][x]]}`;
      cell.setAttribute('aria-label', label);
      cell.title = label;
    });
  }

  function drawEditorBoard() {
    const drawing = startDrawing(ui.editorBoard.querySelector('canvas'));
    if (!drawing) return;
    const { context, size, cell } = drawing;
    state.board.forEach((row, y) => row.forEach((symbol, x) => {
      fillSymbol(context, symbol, x * cell, y * cell, cell, COLORS.red);
    }));
    drawGridLines(context, size, cell);
  }

  function refreshEditor() {
    updateCellLabels();
    drawEditorBoard();
  }

  function paintCell(cell) {
    if (!cell) return;
    const x = Number(cell.dataset.x);
    const y = Number(cell.dataset.y);
    if (state.board[y][x] === state.selectedSymbol) return;
    state.board[y][x] = state.selectedSymbol;
    state.generatedPuzzle = false;
    refreshEditor();
    resetSolution('Board changed. Solve the puzzle to see the result.');
  }

  // Click paints one cell (also covers Enter/Space); holding the pointer down
  // and dragging paints every cell it passes over.
  ui.editorBoard.addEventListener('click', event => paintCell(event.target.closest('.board-cell')));
  ui.editorBoard.addEventListener('pointerdown', event => {
    state.painting = true;
    ui.editorBoard.releasePointerCapture(event.pointerId); // let touch drags reach other cells
    paintCell(event.target.closest('.board-cell'));
  });
  ui.editorBoard.addEventListener('pointerover', event => {
    if (state.painting) paintCell(event.target.closest('.board-cell'));
  });
  window.addEventListener('pointerup', () => { state.painting = false; });

  function setSelectedSymbol(symbol) {
    state.selectedSymbol = symbol;
    paletteButtons.forEach((button, index) => {
      const selected = TILES[index].symbol === symbol;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  }

  function loadBoard(board, { generated = false, message }) {
    state.board = board.map(row => row.slice());
    state.generatedPuzzle = generated;
    setSelectedSymbol(EMPTY);
    refreshEditor();
    resetSolution(message);
  }

  /* ---------- Status ---------- */

  function setEditorStatus(message, tone = '') {
    ui.editorStatus.textContent = message;
    if (tone) ui.editorStatus.dataset.tone = tone;
    else delete ui.editorStatus.dataset.tone;
  }

  const SOLUTION_VIEWS = {
    idle: { panel: 'empty', tag: 'Not solved', tone: 'idle' },
    solved: { panel: 'board', tag: 'Solved', tone: 'solved' },
    partial: { panel: 'board', tag: 'Partial solution', tone: 'failed' },
    none: { panel: 'failure', tag: 'No solution', tone: 'failed' },
  };

  function showSolutionView(name) {
    const view = SOLUTION_VIEWS[name];
    ui.solutionEmpty.hidden = view.panel !== 'empty';
    ui.solutionBoard.hidden = view.panel !== 'board';
    ui.solutionFailure.hidden = view.panel !== 'failure';
    ui.statusTag.textContent = view.tag;
    ui.statusTag.className = `solution-tag is-${view.tone}`;
  }

  function resetSolution(message) {
    state.solutions = null;
    showSolutionView('idle');
    if (message) setEditorStatus(message);
    ui.solveButton.textContent = state.generatedPuzzle ? 'Reveal solution' : 'Solve puzzle';
  }

  /* ---------- Solution ---------- */

  function drawSolutionBoard() {
    const drawing = state.solutions && startDrawing(ui.solutionBoard.querySelector('canvas'));
    if (!drawing) return;
    const { context, cell } = drawing;
    const { red, yellow } = state.solutions;
    const edges = [];
    for (const [placements, color] of [[red, COLORS.red], [yellow, COLORS.yellow]]) {
      for (const placement of placements || []) {
        fillPlacement(context, placement, cell, color);
        edges.push(...pieceOutline(placement));
      }
    }
    strokeEdges(context, edges, cell, Math.max(1.5, cell * 0.035));
  }

  function solveCurrentPuzzle() {
    state.solutions = Solver.solveBoth(state.board);
    const { red, yellow } = state.solutions;
    if (red && yellow) {
      showSolutionView('solved');
      setEditorStatus(state.generatedPuzzle ? 'Solution revealed. Both layers have a verified solution.' : 'Both layers solved successfully.', 'success');
    } else if (red || yellow) {
      showSolutionView('partial');
      setEditorStatus(`${red ? 'Red' : 'Yellow'} layer solved; the other layer has no solution.`, 'error');
    } else {
      showSolutionView('none');
      setEditorStatus('No solution found. Edit the board and try again.', 'error');
    }
    drawSolutionBoard();
    // On small screens the solution is below the button.
    (red || yellow ? ui.solutionBoard : ui.solutionFailure).scrollIntoView({ block: 'nearest' });
  }

  /* ---------- Card scanning ---------- */

  function importCard({ board, diamond }) {
    const orientation = diamond ? ' The top corner of the card’s diamond is now the board’s top left.' : '';
    loadBoard(board, {});
    setEditorStatus(`Puzzle card imported.${orientation} Check it against your card, then solve it.`, 'success');
    ui.editorBoard.scrollIntoView({ block: 'center' });
  }

  /* ---------- Wiring ---------- */

  // Number keys 1–6 pick a tile from the palette.
  document.addEventListener('keydown', event => {
    if (ScanDialog.isOpen() || event.metaKey || event.ctrlKey || event.altKey) return;
    const tile = TILES[Number(event.key) - 1];
    if (tile) setSelectedSymbol(tile.symbol);
  });

  ui.clearButton.addEventListener('click', () => {
    const empty = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(EMPTY));
    loadBoard(empty, { message: 'Board cleared. Choose tiles from the palette to draw a puzzle.' });
  });
  ui.generateButton.addEventListener('click', () => {
    loadBoard(Solver.generatePuzzle(), { generated: true, message: 'Puzzle ready. Press “Reveal solution” when you are ready.' });
  });
  ui.solveButton.addEventListener('click', solveCurrentPuzzle);
  ui.scanButton.addEventListener('click', () => ScanDialog.open(importCard));

  new ResizeObserver(drawEditorBoard).observe(ui.editorBoard);
  new ResizeObserver(drawSolutionBoard).observe(ui.solutionBoard);
  new ResizeObserver(drawPalettePreviews).observe(palette);

  buildEditorCells();
  loadBoard(Solver.EXAMPLE_BOARD, { message: 'Example puzzle loaded. Edit any cell to make it your own.' });
})();
