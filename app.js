(() => {
  'use strict';

  const Solver = window.ShapeByShapeSolver;
  if (!Solver) throw new Error('The puzzle solver did not load.');

  const BOARD_SIZE = 6;
  const EMPTY = '□';
  const SQUARE = '■';
  const TILES = [
    { key: 'empty', symbol: EMPTY, name: 'empty' },
    { key: 'square', symbol: SQUARE, name: 'square' },
    { key: 'lower-left', symbol: '◣', name: 'lower-left triangle' },
    { key: 'lower-right', symbol: '◢', name: 'lower-right triangle' },
    { key: 'upper-right', symbol: '◥', name: 'upper-right triangle' },
    { key: 'upper-left', symbol: '◤', name: 'upper-left triangle' },
  ];
  const SYMBOL_BY_KEY = Object.fromEntries(TILES.map(tile => [tile.key, tile.symbol]));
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
    editorStatus: $('editor-status'),
    solveButton: $('solve-puzzle'),
    generateButton: $('generate-puzzle'),
    loadExampleButton: $('load-example'),
    clearButton: $('clear-board'),
    paletteButtons: [...document.querySelectorAll('.palette-tool')],
    solutionEmpty: $('solution-empty'),
    solutionContent: $('solution-content'),
    solutionFailure: $('solution-failure'),
    solutionSummary: $('solution-summary'),
    solutionResult: $('solution-result'),
    failureCopy: $('failure-copy'),
    statusTag: $('solution-status-tag'),
  };

  const state = {
    board: cloneBoard(Solver.EXAMPLE_BOARD),
    selectedSymbol: EMPTY,
    generatedPuzzle: false,
    solutions: null,
    busy: false,
    painting: false,
  };

  function cloneBoard(board) { return board.map(row => row.slice()); }

  /* ---------- Drawing ---------- */

  function setupCanvas(canvas, width, height) {
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    const context = canvas.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    return context;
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

  function drawPalettePreviews() {
    document.querySelectorAll('.tool-preview').forEach(canvas => {
      const size = canvas.getBoundingClientRect().width || 36;
      const context = setupCanvas(canvas, size, size);
      context.fillStyle = COLORS.yellow;
      context.fillRect(0, 0, size, size);
      fillSymbol(context, SYMBOL_BY_KEY[canvas.dataset.previewSymbol], 0, 0, size, COLORS.red);
    });
  }

  /* ---------- Board frame (shared by editor and solution) ---------- */

  function createBoardFrame(ariaLabel) {
    const frame = document.createElement('div');
    frame.className = 'board-frame';

    const axis = className => {
      const element = document.createElement('div');
      element.className = className;
      element.setAttribute('aria-hidden', 'true');
      for (let i = 1; i <= BOARD_SIZE; i++) {
        const label = document.createElement('span');
        label.textContent = String(i);
        element.appendChild(label);
      }
      return element;
    };
    const corner = document.createElement('div');
    corner.className = 'axis-corner';

    const grid = document.createElement('div');
    grid.className = 'board-grid';
    grid.setAttribute('role', 'grid');
    grid.setAttribute('aria-label', ariaLabel);

    const canvas = document.createElement('canvas');
    canvas.className = 'board-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    grid.appendChild(canvas);

    frame.append(corner, axis('column-labels'), axis('row-labels'), grid);
    return { frame, grid, canvas };
  }

  /* ---------- Editor ---------- */

  const editor = createBoardFrame('Editable 6 by 6 puzzle board');
  $('editor-board-frame').replaceWith(editor.frame);
  const cells = [];

  function buildEditorCells() {
    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'board-cell';
        cell.dataset.x = x;
        cell.dataset.y = y;
        editor.grid.appendChild(cell);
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
    const size = editor.grid.getBoundingClientRect().width;
    if (!size) return;
    const context = setupCanvas(editor.canvas, size, size);
    const cell = size / BOARD_SIZE;
    context.fillStyle = COLORS.yellow;
    context.fillRect(0, 0, size, size);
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
    if (state.busy || !cell) return;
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
  editor.grid.addEventListener('click', event => paintCell(event.target.closest('.board-cell')));
  editor.grid.addEventListener('pointerdown', event => {
    state.painting = true;
    editor.grid.releasePointerCapture(event.pointerId); // let touch drags reach other cells
    paintCell(event.target.closest('.board-cell'));
  });
  editor.grid.addEventListener('pointerover', event => {
    if (state.painting) paintCell(event.target.closest('.board-cell'));
  });
  window.addEventListener('pointerup', () => { state.painting = false; });

  function setSelectedSymbol(symbol) {
    state.selectedSymbol = symbol;
    ui.paletteButtons.forEach(button => {
      const selected = SYMBOL_BY_KEY[button.dataset.symbol] === symbol;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  }

  function loadBoard(board, { generated = false, message }) {
    state.board = cloneBoard(board);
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

  function solveLabel() {
    return state.generatedPuzzle ? 'Reveal solution' : 'Solve puzzle';
  }

  function setBusy(busy, label) {
    state.busy = busy;
    state.painting = false;
    [ui.solveButton, ui.generateButton, ui.loadExampleButton, ui.clearButton, ...ui.paletteButtons, ...cells]
      .forEach(button => { button.disabled = busy; });
    ui.solveButton.textContent = busy && label ? label : solveLabel();
  }

  const SOLUTION_VIEWS = {
    idle: { panel: 'empty', tag: 'Not solved', tone: 'idle' },
    solved: { panel: 'content', tag: 'Solved', tone: 'solved' },
    partial: { panel: 'content', tag: 'Partial solution', tone: 'failed' },
    none: { panel: 'failure', tag: 'No solution', tone: 'failed' },
    limit: { panel: 'failure', tag: 'Could not verify', tone: 'failed' },
  };

  function showSolutionView(name, failureCopy) {
    const view = SOLUTION_VIEWS[name];
    ui.solutionEmpty.hidden = view.panel !== 'empty';
    ui.solutionContent.hidden = view.panel !== 'content';
    ui.solutionFailure.hidden = view.panel !== 'failure';
    ui.statusTag.textContent = view.tag;
    ui.statusTag.className = `solution-tag is-${view.tone}`;
    if (failureCopy) ui.failureCopy.textContent = failureCopy;
  }

  function resetSolution(message) {
    state.solutions = null;
    showSolutionView('idle');
    if (message) setEditorStatus(message);
    ui.solveButton.textContent = solveLabel();
  }

  /* ---------- Solution ---------- */

  const solutionBoard = createBoardFrame('Combined red and yellow solution board');
  solutionBoard.canvas.classList.add('solution-board-canvas');

  function solvedLayers() {
    if (!state.solutions) return [];
    return [
      { id: 'red', name: 'Red', color: COLORS.red, solution: state.solutions.red },
      { id: 'yellow', name: 'Yellow', color: COLORS.yellow, solution: state.solutions.yellow },
    ].filter(layer => layer.solution);
  }

  function drawSolutionBoard() {
    if (!state.solutions) return;
    const size = solutionBoard.grid.getBoundingClientRect().width;
    if (!size) return;
    const context = setupCanvas(solutionBoard.canvas, size, size);
    const cell = size / BOARD_SIZE;
    context.fillStyle = COLORS.yellow;
    context.fillRect(0, 0, size, size);

    const edges = new Map();
    for (const layer of solvedLayers()) {
      for (const placement of layer.solution.placements) {
        fillPlacement(context, placement, cell, layer.color);
        for (const [a, b] of pieceOutline(placement)) edges.set(edgeKey(a, b), [a, b]);
      }
    }
    strokeEdges(context, edges.values(), cell, Math.max(1.5, cell * 0.035));
  }

  function drawPieceThumbnail(canvas, placement, color) {
    const unit = 16;
    const pad = 2;
    const width = placement.shape[0].length * unit + pad * 2;
    const height = placement.shape.length * unit + pad * 2;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const context = setupCanvas(canvas, width, height);
    context.translate(pad, pad);
    const local = { ...placement, x: 0, y: 0 };
    fillPlacement(context, local, unit, color);
    strokeEdges(context, pieceOutline(local), unit, 1.5);
  }

  function renderSummary() {
    ui.solutionSummary.replaceChildren(...[
      { name: 'Red', className: 'red-dot', solution: state.solutions.red },
      { name: 'Yellow', className: 'yellow-dot', solution: state.solutions.yellow },
    ].map(layer => {
      const chip = document.createElement('div');
      chip.className = 'summary-chip';
      const dot = document.createElement('span');
      dot.className = `layer-dot ${layer.className}`;
      const copy = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = layer.solution ? `${layer.solution.placements.length} pieces` : 'No solution';
      const small = document.createElement('small');
      small.textContent = `${layer.name} layer`;
      copy.append(strong, small);
      chip.append(dot, copy);
      return chip;
    }));
  }

  function renderPieceLists() {
    const lists = document.createElement('div');
    lists.className = 'combined-piece-lists';
    for (const layer of solvedLayers()) {
      const section = document.createElement('section');
      section.className = 'combined-piece-group';
      const heading = document.createElement('h3');
      const dot = document.createElement('span');
      dot.className = `layer-dot ${layer.id}-dot`;
      heading.append(dot, document.createTextNode(`${layer.name} pieces`));

      const list = document.createElement('ul');
      list.className = 'combined-piece-list';
      const ordered = layer.solution.placements.slice().sort((a, b) => a.y - b.y || a.x - b.x);
      for (const placement of ordered) {
        const item = document.createElement('li');
        const slot = document.createElement('span');
        slot.className = 'piece-thumb-slot';
        const thumb = document.createElement('canvas');
        thumb.setAttribute('aria-hidden', 'true');
        drawPieceThumbnail(thumb, placement, layer.color);
        slot.appendChild(thumb);
        item.append(slot, `Row ${placement.y + 1}, col ${placement.x + 1}`);
        list.appendChild(item);
      }
      section.append(heading, list);
      lists.appendChild(section);
    }
    return lists;
  }

  function renderSolution() {
    renderSummary();
    ui.solutionResult.replaceChildren(solutionBoard.frame, renderPieceLists());
    drawSolutionBoard();
  }

  function solveCurrentPuzzle() {
    if (state.busy) return;
    setBusy(true, 'Solving…');
    setEditorStatus('Checking placements for both color layers…');

    window.setTimeout(() => {
      try {
        const solutions = Solver.solveBoth(state.board);
        state.solutions = solutions;
        const redSolved = solutions.red !== null;
        const yellowSolved = solutions.yellow !== null;

        if (!redSolved && !yellowSolved) {
          showSolutionView('none', 'Neither layer has a solution for this board. Check the tiles and try again.');
          setEditorStatus('No solution found. Edit the board and try again.', 'error');
        } else if (!redSolved || !yellowSolved) {
          showSolutionView('partial');
          setEditorStatus(`${redSolved ? 'Red' : 'Yellow'} layer solved; the other layer has no solution.`, 'error');
          renderSolution();
        } else {
          showSolutionView('solved');
          setEditorStatus(state.generatedPuzzle ? 'Solution revealed. Both layers have a verified solution.' : 'Both layers solved successfully.', 'success');
          renderSolution();
        }
      } catch (error) {
        state.solutions = null;
        if (error.name === 'SearchLimitError') {
          showSolutionView('limit', 'This layout is unusually difficult to verify. No answer was confirmed before the search safety limit; try adjusting a few tiles and solving again.');
          setEditorStatus('Search limit reached before a solution could be confirmed. Try a slightly different layout.', 'error');
        } else {
          showSolutionView('idle');
          setEditorStatus(error.message || 'Something went wrong while solving the board.', 'error');
        }
      } finally {
        setBusy(false);
      }
    }, 20);
  }

  function generatePuzzle() {
    if (state.busy) return;
    setBusy(true);
    ui.generateButton.textContent = 'Generating…';
    setEditorStatus('Creating a puzzle with a guaranteed solution…');
    window.setTimeout(() => {
      try {
        const generated = Solver.generatePuzzle({ attempts: 4, maxNodes: 40000 });
        loadBoard(generated.board, { generated: true, message: 'Puzzle ready. Press “Reveal solution” when you are ready.' });
      } catch (error) {
        setEditorStatus(error.message || 'Could not generate a puzzle.', 'error');
      } finally {
        ui.generateButton.textContent = 'Generate puzzle';
        setBusy(false);
      }
    }, 20);
  }

  /* ---------- Wiring ---------- */

  ui.paletteButtons.forEach((button, index) => {
    button.addEventListener('click', () => setSelectedSymbol(SYMBOL_BY_KEY[button.dataset.symbol]));
    button.setAttribute('aria-keyshortcuts', String(index + 1));
  });

  // Number keys 1–6 pick a tile from the palette.
  document.addEventListener('keydown', event => {
    if (state.busy || event.metaKey || event.ctrlKey || event.altKey) return;
    const tile = TILES[Number(event.key) - 1];
    if (tile) setSelectedSymbol(tile.symbol);
  });

  ui.clearButton.addEventListener('click', () => {
    const empty = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(EMPTY));
    loadBoard(empty, { message: 'Board cleared. Choose tiles from the palette to draw a puzzle.' });
  });
  ui.loadExampleButton.addEventListener('click', () => {
    loadBoard(Solver.EXAMPLE_BOARD, { message: 'Example puzzle loaded. Edit any cell to make it your own.' });
  });
  ui.generateButton.addEventListener('click', generatePuzzle);
  ui.solveButton.addEventListener('click', solveCurrentPuzzle);

  new ResizeObserver(drawEditorBoard).observe(editor.grid);
  new ResizeObserver(drawSolutionBoard).observe(solutionBoard.grid);
  new ResizeObserver(drawPalettePreviews).observe(document.querySelector('.palette'));

  buildEditorCells();
  loadBoard(state.board, { message: 'Example puzzle loaded. Edit any cell to make it your own.' });
})();
