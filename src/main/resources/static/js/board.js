window.Checkers = window.Checkers || {};

Checkers.BoardUI = (function () {
  const FILES = 'abcdefgh';
  const DRAG_THRESHOLD = 6;
  let boardId = 0;

  function parseBoard(boardState) {
    if (!boardState) return { turn: 'WHITE', squares: {} };
    if (typeof boardState === 'string') {
      try {
        return JSON.parse(boardState);
      } catch {
        return { turn: 'WHITE', squares: {} };
      }
    }
    return boardState;
  }

  function algebraic(file, rank) {
    return FILES[file] + (rank + 1);
  }

  function updateCoordLabels(flip) {
    const ranks = document.querySelector('[data-rank-labels]');
    const files = document.querySelector('[data-file-labels]');
    if (ranks) {
      const order = flip ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];
      ranks.innerHTML = order.map((n) => '<span>' + n + '</span>').join('');
    }
    if (files) {
      const order = flip ? 'hgfedcba' : 'abcdefgh';
      files.innerHTML = order.split('').map((c) => '<span>' + c + '</span>').join('');
    }
  }

  function isCaptureStep(fromAlg, toAlg) {
    if (!fromAlg || !toAlg) return false;
    const df = Math.abs(fromAlg.charCodeAt(0) - toAlg.charCodeAt(0));
    const dr = Math.abs(fromAlg.charCodeAt(1) - toAlg.charCodeAt(1));
    return df >= 2 && dr >= 2;
  }

  function isCapturePath(path, boardState) {
    if (boardState && path && path.length >= 2) {
      const board = parseBoard(boardState);
      const color = board.squares[path[0]]?.[0];
      for (let step = 1; step < path.length; step++) {
        const f = FILES.indexOf(path[step - 1][0]), rank = Number(path[step - 1][1]) - 1;
        const toF = FILES.indexOf(path[step][0]), toRank = Number(path[step][1]) - 1;
        const df = Math.sign(toF - f), dr = Math.sign(toRank - rank);
        const length = Math.abs(toF - f);
        for (let offset = 1; offset < length; offset++) {
          const code = board.squares[algebraic(f + df * offset, rank + dr * offset)];
          if (code && code[0] !== color) return true;
        }
      }
      return false;
    }
    if (!path || path.length < 2) return false;
    if (path.length > 2) return true;
    return isCaptureStep(path[0], path[1]);
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function isDarkAlg(alg) {
    if (!alg || alg.length < 2) return false;
    const f = alg.charCodeAt(0) - 97;
    const r = alg.charCodeAt(1) - 49;
    return f >= 0 && f < 8 && r >= 0 && r < 8 && (f + r) % 2 === 0;
  }

  /**
   * Returns the squares after playing path for the piece on its first square: opposing pieces
   * jumped over are removed and a man that reaches the far rank is crowned. Null if no piece.
   */
  function applyPathToSquares(squares, path) {
    let code = squares[path[0]];
    if (!code || path.length < 2) return null;
    const position = { ...squares };
    delete position[path[0]];
    for (let step = 1; step < path.length; step++) {
      const from = path[step - 1], to = path[step];
      const distance = Math.abs(to.charCodeAt(0) - from.charCodeAt(0));
      const df = Math.sign(to.charCodeAt(0) - from.charCodeAt(0));
      const dr = Math.sign(Number(to[1]) - Number(from[1]));
      for (let offset = 1; offset < distance; offset++) {
        const square = String.fromCharCode(from.charCodeAt(0) + df * offset) + (Number(from[1]) + dr * offset);
        if (position[square]?.[0] !== code[0]) delete position[square];
      }
      if (code[1] === 'M' && to[1] === (code[0] === 'W' ? '8' : '1')) code = code[0] + 'K';
    }
    position[path.at(-1)] = code;
    return position;
  }

  /** The position a move leads to, with the turn passed to the other side; null without a piece. */
  function applyPath(boardState, path) {
    const board = parseBoard(boardState);
    const squares = applyPathToSquares(board.squares || {}, path || []);
    if (!squares) return null;
    return { ...board, turn: board.squares[path[0]][0] === 'W' ? 'BLACK' : 'WHITE', squares };
  }

  function pathsEqual(a, b) {
    return !!(a && b && a.length === b.length && a.every((s, i) => s === b[i]));
  }

  /** Match queued premove against real legal moves (exact path, else unique from→to). */
  function matchPremove(paths, premove) {
    if (!premove || premove.length < 2 || !paths || !paths.length) return null;
    const exact = paths.find((p) => pathsEqual(p, premove));
    if (exact) return exact;
    const from = premove[0];
    const to = premove[premove.length - 1];
    const byEnds = paths.filter((p) => p[0] === from && p[p.length - 1] === to);
    return byEnds.length === 1 ? byEnds[0] : null;
  }

  function matchPremoveQueue(paths, queue) {
    if (!queue?.length) return null;
    let combined = queue[0].slice();
    for (let count = 1; count <= queue.length; count++) {
      const match = count === 1 ? matchPremove(paths, combined) : paths.find(path => pathsEqual(path, combined));
      if (match) return { path: match, count };
      // Consecutive planned jumps may be one mandatory multi-capture turn.
      if (!paths.some(path => path.length > combined.length && combined.every((square, index) => path[index] === square))) return null;
      const next = queue[count];
      if (!next || next[0] !== combined.at(-1)) return null;
      combined = combined.concat(next.slice(1));
    }
    return null;
  }

  function create(root, options) {
    const id = ++boardId;
    const squares = new Map();
    const rows = new Map();
    const updates = [];
    let processing = false;
    let renderedFlip = null;
    let motion = null;
    let pendingMove = null;
    let releaseRect = null;
    const state = {
      root,
      flip: !!(options && options.flip),
      board: { turn: 'WHITE', squares: {} },
      legal: [],
      selected: null,
      partial: [],
      lastFrom: null,
      lastTo: null,
      onMove: options && options.onMove,
      animating: false,
      circles: new Set(),
      arrows: new Set(),
      rightStart: null,
      rightStartPoint: null,
      cancelledRightClick: false,
      drag: null,
      premoveMode: false,
      premoveColor: null,
      premoves: []
    };

    function ownColorChar() {
      return state.premoveColor === 'BLACK' ? 'B' : 'W';
    }

    function isOwnPiece(alg) {
      const code = projectedSquares()[alg];
      return !!(code && state.premoveMode && state.premoveColor && code[0] === ownColorChar());
    }

    function projectedSquares() {
      let position = { ...state.board.squares };
      if (!state.premoveMode || state.animating) return position;
      for (const path of state.premoves) {
        if (position[path[0]]?.[0] !== ownColorChar()) break;
        position = applyPathToSquares(position, path) || position;
      }
      return position;
    }

    function enqueuePremove(path) {
      const position = projectedSquares();
      let code = position[path[0]];
      if (!code || code[0] !== ownColorChar() || position[path.at(-1)]?.[0] === code[0]) return false;
      for (let step = 1; step < path.length; step++) {
        const from = path[step - 1], to = path[step];
        const df = Math.abs(to.charCodeAt(0) - from.charCodeAt(0)), dr = Number(to[1]) - Number(from[1]);
        if (!df || df !== Math.abs(dr)) return false;
        if (code[1] === 'M' && !(df === 2 || (df === 1 && dr === (code[0] === 'W' ? 1 : -1)))) return false;
        if (to[1] === (code[0] === 'W' ? '8' : '1')) code = code[0] + 'K';
      }
      state.premoves.push(path.slice());
      state.selected = null;
      state.partial = [];
      options?.onPremoveChange?.(state.premoves.length);
      if (!state.animating) render();
      return true;
    }

    function invalidatePremoveIfBroken() {
      if (!state.premoves.length) return;
      const from = state.premoves[0][0];
      const code = state.board.squares && state.board.squares[from];
      const want = ownColorChar();
      if (!code || code[0] !== want) {
        clearPremove();
      }
    }

    function selectionApplies() {
      if (state.premoveMode) return state.partial.length <= 1 && isOwnPiece(state.selected);
      const prefix = state.partial.length ? state.partial : [state.selected];
      return state.legal.some(path => path.length > prefix.length && prefix.every((square, index) => path[index] === square));
    }

    /**
     * After the position, the legal moves or the mode change, keeps the piece the player has picked
     * up: a held piece stays on the cursor while it is still on the board, and a selection stays
     * while it still has a move. Anything that no longer applies is let go.
     */
    function reconcileSelection() {
      const drag = state.drag;
      if (drag) {
        const code = projectedSquares()[drag.from];
        if (!code || code[0] !== drag.color) {
          stopDragListeners();
          endDrag();
          state.selected = null;
          state.partial = [];
          return;
        }
        if (drag.started) return;
      }
      if (state.selected && !selectionApplies()) {
        state.selected = null;
        state.partial = [];
      }
    }

    function mandatoryCaptureSources() {
      const sources = new Set();
      if (state.premoveMode) return sources;
      const hasCaptures = state.legal.some(path => isCapturePath(path, state.board));
      if (hasCaptures) {
        state.legal.forEach((path) => {
          if (isCapturePath(path, state.board)) {
            sources.add(path[0]);
          }
        });
      }
      return sources;
    }

    function isMovableSquare(alg) {
      if (!alg || state.animating) return false;
      if (state.premoveMode) return isOwnPiece(alg);
      if (state.partial.length > 1) {
        return alg === state.partial[state.partial.length - 1] || alg === state.selected;
      }
      return state.legal.some((path) => path[0] === alg);
    }

    function render() {
      const dragFrom = state.drag && state.drag.started ? state.drag.from : null;
      const motionFrom = pendingMove && !pendingMove.landed ? pendingMove.path[0] : (motion?.element && !motion.cancelled ? motion.from : null);
      root.classList.add('board');
      root.setAttribute('role', 'grid');
      root.setAttribute('aria-rowcount', '8');
      root.setAttribute('aria-colcount', '8');
      root.setAttribute('aria-label', Checkers.t('play.board'));
      root.classList.toggle('is-dragging', !!dragFrom);
      const orderRanks = state.flip
        ? [0, 1, 2, 3, 4, 5, 6, 7]
        : [7, 6, 5, 4, 3, 2, 1, 0];
      const orderFiles = state.flip
        ? [7, 6, 5, 4, 3, 2, 1, 0]
        : [0, 1, 2, 3, 4, 5, 6, 7];

      const highlights = highlightSet();
      const displaySquares = projectedSquares();
      const mandatorySources = mandatoryCaptureSources();
      updateCoordLabels(state.flip);

      const focusedElement = root.contains(document.activeElement) ? document.activeElement : null;
      orderRanks.forEach((rank, rowIndex) => {
        let row = rows.get(rank);
        if (!row) { row = document.createElement('div'); row.className = 'board-row'; row.setAttribute('role', 'row'); rows.set(rank, row); }
        row.setAttribute('aria-rowindex', String(rowIndex + 1));
        orderFiles.forEach((file, columnIndex) => {
          const alg = algebraic(file, rank);
          let sq = squares.get(alg);
          if (!sq) {
            sq = document.createElement('div');
            sq.dataset.square = alg;
            sq.addEventListener('focus', () => { state.focused = alg; });
            squares.set(alg, sq);
          }
          const dark = (file + rank) % 2 === 0;
          sq.className = 'sq ' + (dark ? 'dark' : 'light');
          sq.dataset.square = alg;
          sq.setAttribute('role', 'gridcell');
          sq.setAttribute('aria-colindex', String(columnIndex + 1));
          sq.tabIndex = alg === (state.focused || 'a1') ? 0 : -1;
          sq.setAttribute('aria-selected', String(state.selected === alg || state.partial.includes(alg)));
          const labelCode = displaySquares[alg];
          const accessibleStates = [];
          if (mandatorySources.has(alg)) accessibleStates.push(Checkers.t('redesign.board.mandatory'));
          else if (isMovableSquare(alg)) accessibleStates.push(Checkers.t('redesign.board.movable'));
          if (highlights.cap.has(alg)) accessibleStates.push(Checkers.t('redesign.board.capture'));
          else if (highlights.dest.has(alg)) accessibleStates.push(Checkers.t('redesign.board.destination'));
          if (state.premoves.some(path => path.includes(alg))) accessibleStates.push(Checkers.t('redesign.board.premove'));
          sq.setAttribute('aria-label', [alg + (labelCode ? ': ' + Checkers.t('play.color.' + (labelCode[0] === 'W' ? 'WHITE' : 'BLACK')) + (labelCode[1] === 'K' ? ' ' + Checkers.t('play.king') : '') : ''), ...accessibleStates].join(', '));
          if (options && options.coordinates) {
            for (const [kind, text] of [['rank', columnIndex === 0 ? String(rank + 1) : ''], ['file', rowIndex === 7 ? FILES[file] : '']]) {
              let label = sq.querySelector('.board-coordinate-' + kind);
              if (text) {
                if (!label) {
                  label = document.createElement('span');
                  label.className = 'board-coordinate board-coordinate-' + kind;
                  label.setAttribute('aria-hidden', 'true');
                  sq.appendChild(label);
                }
                label.textContent = text;
              } else if (label) {
                label.remove();
              }
            }
          }
          if (state.selected === alg || state.partial.includes(alg)) {
            sq.classList.add('selected');
          }
          if (state.lastFrom === alg) sq.classList.add('last-from');
          if (state.lastTo === alg) sq.classList.add('last-to');
          for (const path of state.premoves) {
            if (path[0] === alg) sq.classList.add('premove-from');
            if (path.at(-1) === alg) sq.classList.add('premove-to');
            if (path.includes(alg)) sq.classList.add('premove-path');
          }
          if (highlights.dest.has(alg)) sq.classList.add(state.premoveMode ? 'premove-hl' : 'hl');
          if (highlights.cap.has(alg)) sq.classList.add(state.premoveMode ? 'premove-cap' : 'cap');
          if (mandatorySources.has(alg)) sq.classList.add('must-capture-sq');
          if (highlights.dest.has(alg) || highlights.cap.has(alg)) {
            sq.classList.add('drop-target');
          }

          const code = displaySquares[alg];
          let piece = sq.querySelector('.piece');
          if (piece && piece.dataset.code !== code) { piece.remove(); piece = null; }
          if (code) {
            if (!piece) {
              piece = document.createElement('div');
              piece.dataset.code = code;
              piece.className = 'piece ' + (code[0] === 'W' ? 'white' : 'black');
              if (code[1] === 'K') {
                piece.classList.add('king');
                piece.innerHTML = '<svg class="crown-icon" viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z"/></svg>';
              }
              sq.appendChild(piece);
            }
            piece.classList.toggle('must-capture', mandatorySources.has(alg) && !state.selected && !dragFrom);
            piece.classList.toggle('is-drag-source', dragFrom === alg);
            piece.classList.toggle('is-motion-source', motionFrom === alg);
            if (isMovableSquare(alg)) sq.classList.add('can-move');
          }
          if (renderedFlip !== state.flip) row.appendChild(sq);
        });
        if (renderedFlip !== state.flip) root.appendChild(row);
      });
      if (focusedElement?.isConnected && document.activeElement !== focusedElement) focusedElement.focus({ preventScroll: true });
      renderedFlip = state.flip;
      renderAnnotations();
    }

    function arrowKey(from, to) { return from + ':' + to; }

    function squareCenter(alg) {
      const square = root.querySelector('[data-square="' + alg + '"]');
      if (!square) return null;
      const squareRect = square.getBoundingClientRect();
      const boardRect = root.getBoundingClientRect();
      return { x: squareRect.left - boardRect.left + squareRect.width / 2, y: squareRect.top - boardRect.top + squareRect.height / 2 };
    }

    function renderAnnotations() {
      root.querySelector('.board-annotations')?.remove();
      const namespace = 'http://www.w3.org/2000/svg';
      const overlay = document.createElementNS(namespace, 'svg');
      overlay.classList.add('board-annotations');
      overlay.setAttribute('viewBox', '0 0 100 100');
      overlay.setAttribute('preserveAspectRatio', 'none');
      overlay.setAttribute('aria-hidden', 'true');
      const defs = document.createElementNS(namespace, 'defs');
      const marker = document.createElementNS(namespace, 'marker');
      marker.setAttribute('id', 'board-arrowhead-' + id);
      marker.setAttribute('viewBox', '0 0 10 10');
      marker.setAttribute('refX', '8');
      marker.setAttribute('refY', '5');
      marker.setAttribute('markerWidth', '5');
      marker.setAttribute('markerHeight', '5');
      marker.setAttribute('orient', 'auto-start-reverse');
      const tip = document.createElementNS(namespace, 'path');
      tip.setAttribute('d', 'M 0 0 L 10 5 L 0 10 z');
      tip.setAttribute('class', 'board-arrow-tip');
      marker.appendChild(tip);
      defs.appendChild(marker);
      overlay.appendChild(defs);
      const rect = root.getBoundingClientRect();
      state.arrows.forEach((key) => {
        const [from, to] = key.split(':');
        const start = squareCenter(from);
        const end = squareCenter(to);
        if (!start || !end) return;
        const line = document.createElementNS(namespace, 'line');
        line.setAttribute('x1', String(start.x / rect.width * 100));
        line.setAttribute('y1', String(start.y / rect.height * 100));
        line.setAttribute('x2', String(end.x / rect.width * 100));
        line.setAttribute('y2', String(end.y / rect.height * 100));
        line.setAttribute('marker-end', 'url(#board-arrowhead-' + id + ')');
        line.setAttribute('class', 'board-arrow');
        overlay.appendChild(line);
      });
      state.circles.forEach((alg) => {
        const center = squareCenter(alg);
        if (!center) return;
        const circle = document.createElementNS(namespace, 'circle');
        circle.setAttribute('cx', String(center.x / rect.width * 100));
        circle.setAttribute('cy', String(center.y / rect.height * 100));
        circle.setAttribute('r', '3.35');
        circle.setAttribute('class', 'board-circle');
        overlay.appendChild(circle);
      });
      root.appendChild(overlay);
    }

    function clearAnnotations() {
      if (!state.circles.size && !state.arrows.size) return;
      state.circles.clear();
      state.arrows.clear();
      renderAnnotations();
    }

    function squareAtPoint(clientX, clientY) {
      const target = document.elementFromPoint(clientX, clientY);
      const square = target && target.closest && target.closest('[data-square]');
      return square && root.contains(square) ? square.dataset.square : null;
    }

    function moveGhost(clientX, clientY) {
      const drag = state.drag;
      if (!drag || !drag.ghost) return;
      const x = clientX - drag.offsetX;
      const y = clientY - drag.offsetY;
      drag.ghost.style.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0)';
    }

    function clearGhost() {
      const drag = state.drag;
      if (!drag) return;
      if (drag.raf) cancelAnimationFrame(drag.raf);
      if (drag.ghost && drag.ghost.parentNode) drag.ghost.parentNode.removeChild(drag.ghost);
      drag.ghost = null;
      root.classList.remove('is-dragging');
      document.body.classList.remove('board-piece-dragging');
    }

    function endDrag() {
      clearGhost();
      state.drag = null;
    }

    function stopDragListeners() {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
    }

    /** Cancel in-progress drag (e.g. RMB). Clears selection when a piece was being dragged. */
    function cancelActiveDrag() {
      const drag = state.drag;
      if (!drag) return;
      const wasDragging = drag.started;
      stopDragListeners();
      endDrag();
      if (wasDragging) {
        state.selected = null;
        state.partial = [];
        render();
      } else {
        render();
      }
    }

    function clearPremove() {
      if (!state.premoves.length) return false;
      state.premoves = [];
      if (!state.drag) {
        state.selected = null;
        state.partial = [];
      }
      options?.onPremoveChange?.(0);
      if (!state.animating) render();
      return true;
    }

    function beginDragVisual(clientX, clientY) {
      const drag = state.drag;
      if (!drag || drag.started || !drag.canDrag) return;
      const piece = root.querySelector('[data-square="' + drag.from + '"] .piece');
      if (!piece) return;

      drag.started = true;
      clearAnnotations();

      if (!state.selected || (state.selected !== drag.from && state.partial[state.partial.length - 1] !== drag.from)) {
        state.selected = drag.from;
        state.partial = [drag.from];
      } else if (!state.partial.length) {
        state.partial = [drag.from];
      }

      const rect = piece.getBoundingClientRect();
      drag.offsetX = drag.startX - rect.left;
      drag.offsetY = drag.startY - rect.top;

      const ghost = piece.cloneNode(true);
      ghost.classList.remove('must-capture', 'is-drag-source', 'is-moving');
      ghost.classList.add('piece-ghost');
      ghost.style.width = rect.width + 'px';
      ghost.style.height = rect.height + 'px';
      document.body.appendChild(ghost);
      drag.ghost = ghost;
      document.body.classList.add('board-piece-dragging');
      moveGhost(clientX, clientY);

      render();
      moveGhost(clientX, clientY);
    }

    function onPointerMove(event) {
      const drag = state.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;

      const dist = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
      if (!drag.started && drag.canDrag && dist >= DRAG_THRESHOLD) {
        beginDragVisual(event.clientX, event.clientY);
      }
      if (!drag.started || !drag.ghost) return;

      event.preventDefault();
      moveGhost(event.clientX, event.clientY);

      const over = squareAtPoint(event.clientX, event.clientY);
      if (over !== drag.hover) {
        if (drag.hover) {
          root.querySelector('[data-square="' + drag.hover + '"]')?.classList.remove('drag-over');
        }
        drag.hover = over;
        if (over) {
          root.querySelector('[data-square="' + over + '"]')?.classList.add('drag-over');
        }
      }
    }

    function onPointerCancel() { cancelActiveDrag(); releaseRect = null; }

    function onPointerUp(event) {
      const drag = state.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;

      stopDragListeners();

      const started = drag.started;
      const from = drag.from;
      const wasSelected = drag.wasSelected;
      const to = squareAtPoint(event.clientX, event.clientY);
      releaseRect = started && drag.ghost ? drag.ghost.getBoundingClientRect() : null;
      endDrag();

      if (started) {
        if (to && to !== from) {
          // Drag-drop premove: any dark square, including own pieces.
          if (state.premoveMode && isDarkAlg(to)) {
            commitPath([from, to]);
          } else {
            onClick(to);
          }
        } else if (wasSelected) {
          // Second click on the same piece (with tiny drag) — remove focus.
          clearSelection();
        } else {
          // Accidental micro-drag while selecting — keep focus.
          render();
        }
        return;
      }

      // Plain click: select / move / deselect.
      releaseRect = null;
      onClick(to || from);
    }

    root.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); clearPremove(); clearSelection(); return; }
      const square = event.target.closest('[data-square]');
      if (!square || state.animating) return;
      const alg = square.dataset.square;
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick(alg); return; }
      const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
      const direction = directions[event.key];
      if (!direction) return;
      event.preventDefault();
      const sign = state.flip ? -1 : 1;
      const file = Math.max(0, Math.min(7, FILES.indexOf(alg[0]) + direction[0] * sign));
      const rank = Math.max(0, Math.min(7, Number(alg[1]) - 1 + direction[1] * sign));
      square.tabIndex = -1;
      const target = squares.get(algebraic(file, rank));
      target.tabIndex = 0; target.focus();
    });

    root.addEventListener('contextmenu', (event) => event.preventDefault());
    root.addEventListener('mousedown', (event) => {
      if (event.button === 0) {
        clearAnnotations();
        return;
      }
      if (event.button !== 2) return;
      if (state.cancelledRightClick) { event.preventDefault(); return; }
      // RMB while dragging — cancel drag and clear focus.
      if (state.drag) {
        event.preventDefault();
        state.rightStart = null;
        state.rightStartPoint = null;
        cancelActiveDrag();
        return;
      }
      // RMB cancels a queued premove (chess.com-style).
      if (state.premoves.length) {
        event.preventDefault();
        clearPremove();
        state.rightStart = null;
        state.rightStartPoint = null;
        return;
      }
      const square = event.target.closest('[data-square]');
      if (!square) return;
      event.preventDefault();
      state.rightStart = square.dataset.square;
      state.rightStartPoint = { x: event.clientX, y: event.clientY };
    });

    // Also catch RMB via pointer events (some browsers skip mousedown order).
    window.addEventListener('pointerdown', (event) => {
      if (event.button !== 2) return;
      state.cancelledRightClick = false;
      if (state.drag) {
        state.cancelledRightClick = true;
        event.preventDefault();
        state.rightStart = null;
        state.rightStartPoint = null;
        cancelActiveDrag();
        return;
      }
      if (state.premoves.length) {
        state.cancelledRightClick = true;
        event.preventDefault();
        clearPremove();
        state.rightStart = null;
        state.rightStartPoint = null;
      }
    });
    root.addEventListener('mouseup', (event) => {
      if (event.button === 2 && state.cancelledRightClick) { state.cancelledRightClick = false; return; }
      if (event.button !== 2 || !state.rightStart) return;
      event.preventDefault();
      const from = state.rightStart;
      const to = squareAtPoint(event.clientX, event.clientY);
      const moved = Math.hypot(event.clientX - state.rightStartPoint.x, event.clientY - state.rightStartPoint.y) > 8;
      state.rightStart = null;
      state.rightStartPoint = null;
      if (!to || (!moved && to !== from)) return;
      if (!moved || to === from) {
        state.circles.has(from) ? state.circles.delete(from) : state.circles.add(from);
      } else {
        const key = arrowKey(from, to);
        state.arrows.has(key) ? state.arrows.delete(key) : state.arrows.add(key);
      }
      renderAnnotations();
    });

    root.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || state.drag || (state.animating && !state.premoveMode)) return;
      const square = event.target.closest('[data-square]');
      if (!square || !root.contains(square)) return;
      const alg = square.dataset.square;
      const canDrag =
        !!square.querySelector('.piece') &&
        (isMovableSquare(alg) ||
          (state.premoveMode && isOwnPiece(alg)) ||
          (state.selected && state.partial.length && alg === state.selected));

      state.drag = {
        pointerId: event.pointerId,
        from: alg,
        color: square.querySelector('.piece')?.dataset.code?.[0] || null,
        startX: event.clientX,
        startY: event.clientY,
        offsetX: 0,
        offsetY: 0,
        started: false,
        canDrag,
        wasSelected: state.selected === alg && state.partial.length <= 1,
        ghost: null,
        hover: null,
        raf: 0
      };

      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
    });

    function highlightSet() {
      const dest = new Set();
      const cap = new Set();

      // A premove is speculative: highlight only its selected source/queued path,
      // without painting every piece and dark square as a possible capture.
      if (state.premoveMode) return { dest, cap };

      const prefix = state.partial.length ? state.partial : (state.selected ? [state.selected] : []);
      if (!prefix.length) return { dest, cap };

      state.legal.forEach((path) => {
        if (path.length <= prefix.length) return;
        let match = true;
        for (let i = 0; i < prefix.length; i++) {
          if (path[i] !== prefix[i]) {
            match = false;
            break;
          }
        }
        if (!match) return;
        const next = path[prefix.length];
        dest.add(next);
        if (isCapturePath(path, state.board)) {
          cap.add(next);
        }
      });
      return { dest, cap };
    }

    function clearSelection() {
      state.selected = null;
      state.partial = [];
      render();
    }

    function commitPath(path) {
      state.selected = null;
      state.partial = [];
      if (state.premoveMode) {
        enqueuePremove(path);
        return;
      }
      if (state.drag && state.drag.from === path[0]) { stopDragListeners(); endDrag(); }
      // A dropped piece lands (and sounds) first; the board is redrawn right after, in the same task.
      if (!state.onMove || !(path.length === 2 && releaseRect)) render();
      if (state.onMove) {
        const pending = previewMove(path, releaseRect);
        releaseRect = null;
        if (state.onMove(path) === false && pendingMove === pending) cancelPendingMove();
      }
    }

    function onClick(alg) {
      if (state.animating || !alg) return;
      const code = state.board.squares && state.board.squares[alg];

      // Free premove: own piece → any dark square (even "illegal" ones).
      if (state.premoveMode) {
        if (!state.selected) {
          if (!isOwnPiece(alg)) return;
          state.selected = alg;
          state.partial = [alg];
          render();
          return;
        }
        if (alg === state.selected) {
          clearSelection();
          return;
        }
        if (isOwnPiece(alg)) {
          state.selected = alg;
          state.partial = [alg];
          render();
          return;
        }
        if (isDarkAlg(alg)) {
          commitPath([state.selected, alg]);
          return;
        }
        clearSelection();
        return;
      }

      if (!state.selected) {
        if (!code) return;
        const starts = state.legal.filter((p) => p[0] === alg);
        if (!starts.length) return;
        state.selected = alg;
        state.partial = [alg];
        render();
        return;
      }

      // Second click on the same piece removes focus.
      if (alg === state.selected && state.partial.length === 1) {
        clearSelection();
        return;
      }

      // Click final destination of a multi-jump path directly.
      const candidateDirect = state.legal.filter((p) => p[0] === state.selected && p[p.length - 1] === alg);
      if (candidateDirect.length === 1 && state.partial.length === 1) {
        commitPath(candidateDirect[0]);
        return;
      }

      const candidate = state.partial.concat([alg]);
      const exact = state.legal.find((p) => p.length === candidate.length && p.every((s, i) => s === candidate[i]));
      const extends_ = state.legal.some((p) => {
        if (p.length <= candidate.length) return false;
        return candidate.every((s, i) => p[i] === s);
      });

      if (exact) {
        commitPath(exact);
        return;
      }
      if (extends_) {
        state.partial = candidate;
        render();
        return;
      }

      // Another movable piece — switch selection.
      if (code) {
        const starts = state.legal.filter((p) => p[0] === alg);
        if (starts.length) {
          state.selected = alg;
          state.partial = [alg];
          render();
          return;
        }
      }

      // Click anywhere else on the board — remove focus.
      clearSelection();
    }

    function cancelMotion() {
      if (!motion) return;
      motion.cancelled = true;
      motion.animations.forEach(animation => animation.cancel());
      motion.element?.remove();
      motion = null;
      root.querySelectorAll('.is-motion-source').forEach(piece => piece.classList.remove('is-motion-source'));
    }

    /** Stops any motion and rolls an unconfirmed local move back to the position before it. */
    function cancelPendingMove() {
      const pending = pendingMove;
      pendingMove = null;
      cancelMotion();
      if (pending) {
        clearTimeout(pending.timeout);
        state.board = pending.before;
        state.legal = pending.legal;
        state.lastFrom = pending.lastFrom;
        state.lastTo = pending.lastTo;
        state.premoves = [];
        state.selected = null;
        state.partial = [];
        if (state.drag) { stopDragListeners(); endDrag(); }
      }
      state.animating = false;
      render();
    }

    async function animatePath(path, droppedRect) {
      const source = root.querySelector('[data-square="' + path[0] + '"] .piece');
      if (!source || document.visibilityState === 'hidden') return;
      const kind = isCapturePath(path, state.board) ? 'capture' : 'move';
      // A piece dropped on its destination has already arrived: it lands, and sounds, on release.
      if (path.length === 2 && droppedRect) {
        options?.onLand?.(kind);
        return;
      }
      const current = { element: null, animations: [], cancelled: false, from: path[0] };
      motion = current;
      if (prefersReducedMotion()) {
        if (!options?.onLand) return;
        for (let step = 1; step < path.length; step++) {
          if (step > 1) await new Promise(resolve => setTimeout(resolve, 170));
          if (current.cancelled || document.visibilityState === 'hidden') return;
          options.onLand(kind);
        }
        return;
      }
      const rect = source.getBoundingClientRect();
      const boardRect = root.getBoundingClientRect();
      const element = source.cloneNode(true);
      element.classList.remove('must-capture', 'is-drag-source', 'is-motion-source');
      element.classList.add('piece-motion');
      element.style.width = rect.width + 'px';
      element.style.height = rect.height + 'px';
      root.appendChild(element);
      source.classList.add('is-motion-source');
      current.element = element;
      // A dragged capture still visits each landing square in its legal path.
      let x = rect.left - boardRect.left;
      let y = rect.top - boardRect.top;
      element.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      const destinations = path.slice(1);
      for (const destination of destinations) {
        if (current.cancelled) return;
        const center = squareCenter(destination);
        if (!center) break;
        const toX = center.x - rect.width / 2;
        const toY = center.y - rect.height / 2;
        const distance = Math.hypot(toX - x, toY - y) / (boardRect.width / 8);
        const duration = Math.min(300, 145 + distance * 24);
        const animation = element.animate([
          { transform: `translate3d(${x}px, ${y}px, 0)` },
          { transform: `translate3d(${toX}px, ${toY}px, 0)` }
        ], { duration, easing: 'cubic-bezier(.22,.65,.3,1)', fill: 'forwards' });
        current.animations.push(animation);
        try { await animation.finished; } catch (_) { return; }
        // Keep the last frame without accumulating composited animations.
        element.style.transform = `translate3d(${toX}px, ${toY}px, 0)`;
        animation.cancel();
        x = toX; y = toY;
        if (!current.cancelled && document.visibilityState !== 'hidden') options?.onLand?.(kind);
      }
    }

    /**
     * Plays the player's own move at once, without waiting for the server: the piece travels (or,
     * when dropped, has already arrived), captured pieces go, and the position becomes the one
     * the move leads to. The server's confirmation is then reconciled silently in applyBoard.
     */
    function previewMove(path, droppedRect) {
      const after = applyPath(state.board, path);
      const pending = {
        path: path.slice(),
        before: state.board,
        after,
        legal: state.legal,
        lastFrom: state.lastFrom,
        lastTo: state.lastTo,
        landed: false,
        animation: null,
        timeout: null
      };
      pendingMove = pending;
      state.animating = true;
      // The position has changed, so moves that were legal before it are no longer offered.
      state.legal = [];
      pending.animation = animatePath(path, droppedRect).then(() => landPendingMove(pending));
      pending.timeout = setTimeout(() => {
        if (pendingMove !== pending) return;
        cancelPendingMove();
        options?.onSyncNeeded?.();
      }, 10000);
      return pending;
    }

    function landPendingMove(pending) {
      if (pendingMove !== pending || pending.landed) return;
      pending.landed = true;
      cancelMotion();
      if (pending.after) state.board = pending.after;
      state.lastFrom = pending.path[0];
      state.lastTo = pending.path.at(-1);
      state.animating = false;
      render();
    }

    function samePosition(a, b) {
      const left = a.squares || {}, right = b.squares || {};
      return a.turn === b.turn && (a.outcome || 'IN_PROGRESS') === (b.outcome || 'IN_PROGRESS') &&
        Object.keys(left).length === Object.keys(right).length &&
        Object.keys(left).every(square => left[square] === right[square]);
    }

    /**
     * The server confirmed the local move: keep what the player already sees, adopting the
     * authoritative position without a second animation or sound.
     */
    async function confirmPendingMove(pending, next) {
      clearTimeout(pending.timeout);
      await pending.animation;
      if (pendingMove !== pending) return false;
      pendingMove = null;
      const unchanged = samePosition(state.board, next);
      state.board = next;
      state.lastFrom = pending.path[0];
      state.lastTo = pending.path.at(-1);
      if (!unchanged) {
        invalidatePremoveIfBroken();
        if (!state.animating) render();
      }
      return true;
    }

    async function applyBoard(next, lastMove) {
      const path = lastMove?.path?.length >= 2 ? lastMove.path :
        (lastMove?.from && lastMove?.to ? [lastMove.from, lastMove.to] : []);
      if (pendingMove && pathsEqual(path, pendingMove.path) && await confirmPendingMove(pendingMove, next)) return;
      // Anything else while a local move is unconfirmed means the server disagrees: roll back first.
      if (pendingMove) cancelPendingMove();
      if (samePosition(state.board, next)) return;
      state.animating = true;
      if (state.premoveMode && state.premoves.length) render();
      // A piece the player is holding or has selected stays in hand through the opponent's move.
      if (path.length >= 2 && state.board.squares[path[0]]) await animatePath(path);
      // A duplicate websocket snapshot never restarts an animation. Captures and
      // promotion are committed atomically from the authoritative engine state.
      cancelMotion();
      state.board = next;
      if (path.length) { state.lastFrom = path[0]; state.lastTo = path[path.length - 1]; }
      state.animating = false;
      invalidatePremoveIfBroken();
      reconcileSelection();
      render();
    }

    async function processUpdates() {
      processing = true;
      while (updates.length) {
        const update = updates.shift();
        try { await applyBoard(update.next, update.lastMove); update.resolve(); }
        catch (error) { cancelPendingMove(); update.reject(error); }
      }
      processing = false;
    }

    updateCoordLabels(state.flip);

    return {
      setBoard(boardState, lastMove) {
        const next = parseBoard(boardState);
        return new Promise((resolve, reject) => {
          updates.push({ next, lastMove, resolve, reject });
          if (!processing) processUpdates();
        });
      },
      cancelPendingMove,
      setLastMove(from, to) {
        state.lastFrom = from || null;
        state.lastTo = to || null;
        if (!state.animating) render();
      },
      setLegal(paths) {
        state.legal = paths || [];
        reconcileSelection();
        if (!state.animating) render();
      },
      setPremoveMode(enabled, color) {
        state.premoveMode = !!enabled;
        if (color) state.premoveColor = color;
        // Leaving premove mode is followed by setLegal, which decides whether the pick still applies.
        if (state.premoveMode) reconcileSelection();
        if (!state.animating) render();
      },
      setPremove(path) {
        state.premoves = path && path.length >= 2 ? [path.slice()] : [];
        state.selected = null;
        state.partial = [];
        if (!state.animating) render();
      },
      getPremove() {
        return state.premoves[0]?.slice() || null;
      },
      getPremoves() {
        return state.premoves.map(path => path.slice());
      },
      consumePremoves(count = 1) {
        state.premoves.splice(0, count);
        options?.onPremoveChange?.(state.premoves.length);
        if (!state.animating) render();
      },
      enqueuePremove,
      executeMove(path) {
        commitPath(path);
      },
      clearPremove() {
        return clearPremove();
      },
      setFlip(flip) {
        if (state.flip === !!flip) return;
        state.flip = !!flip;
        if (!state.animating) render();
      },
      getBoard() {
        return state.board;
      },
      render
    };
  }

  return { create, parseBoard, applyPath, algebraic, isCapturePath, pathsEqual, matchPremove, matchPremoveQueue };
})();
