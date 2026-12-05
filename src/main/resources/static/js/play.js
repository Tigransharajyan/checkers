document.addEventListener('DOMContentLoaded', async () => {
  await Checkers.sessionReady;
  if (!Checkers.Auth.isLoggedIn()) {
    try {
      const res = await Checkers.api('/api/auth/guest', { method: 'POST' });
      Checkers.Auth.save(res);
      Checkers.initHeaderAuth();
    } catch (_) {
      if (!Checkers.requireAuth(location.pathname + location.search)) return;
    }
  }

  const params = new URLSearchParams(location.search);
  let gameId = params.get('id');
  const code = params.get('code');

  const statusEl = document.querySelector('[data-game-status]');
  const moveAnnouncement = document.querySelector('[data-move-announcement]');
  const logEl = document.querySelector('[data-move-log]');
  const youName = document.querySelector('[data-you-name]');
  const oppName = document.querySelector('[data-opp-name]');
  const youColor = document.querySelector('[data-you-color]');
  const oppColor = document.querySelector('[data-opp-color]');
  const youCard = document.querySelector('[data-you-card]');
  const oppCard = document.querySelector('[data-opp-card]');
  const drawOfferBox = document.querySelector('[data-draw-offer]');
  const drawOfferBtn = document.querySelector('[data-draw-offer-btn]');
  const resignBtn = document.querySelector('[data-resign-btn]');
  const boardRoot = document.querySelector('[data-board]');

  // Modals
  const resignModal = document.querySelector('[data-resign-modal]');
  const gameoverModal = document.querySelector('[data-gameover-modal]');
  const gameoverTitle = document.querySelector('[data-gameover-title]');
  const gameoverReason = document.querySelector('[data-gameover-reason]');

  let game = null;
  let myColor = null;
  let boardFlipped = false;
  let stompClient = null;
  let boardUi = null;
  let disconnectTimer = null;
  let premoveSending = false;
  let legalRequest = 0;
  let eventQueue = Promise.resolve();
  // The player's own move, already shown on the board and in the log, until the server answers.
  let pendingOwnMove = null;

  // The minimum think time (100 ms) reads as an instant reply; others are whole seconds.
  function thinkTimeLabel(ms) {
    return ms <= 100 ? Checkers.t('lobby.thinkTime.instant') : Checkers.t('lobby.thinkTime.seconds', Math.round(ms / 100) / 10);
  }

  function setStatus(text, kind) {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.className = 'status-banner' + (kind ? ' ' + kind : '');
  }

  function initialOf(name) {
    return name && name.charAt ? name.charAt(0).toUpperCase() : '?';
  }

  function renderPlayers() {
    const me = Checkers.Auth.user();
    if (!game || !me) return;
    const white = game.whitePlayer;
    const black = game.blackPlayer;
    myColor = white && white.id === me.id ? 'WHITE' : (black && black.id === me.id ? 'BLACK' : null);

    if (youName) youName.textContent = me.guest ? Checkers.t('common.guest') + ' · ' + Checkers.t('common.you') : me.username;
    if (youColor) {
      const dot = myColor === 'WHITE' ? '<span class="piece-dot white"></span>' : '<span class="piece-dot black"></span>';
      youColor.innerHTML = dot + ' ' + (myColor ? Checkers.t('play.color.' + myColor) : '');
    }
    const youAvatar = document.querySelector('[data-you-avatar]');
    if (youAvatar) youAvatar.textContent = initialOf(me.username);

    let opp = null;
    if (game.mode === 'BOT') {
      opp = { username: Checkers.t('common.bot') + (game.botDifficulty ? ' (' + Checkers.t('lobby.difficulty.' + game.botDifficulty) + ')' : '') };
    } else if (myColor === 'WHITE') {
      opp = black;
    } else {
      opp = white;
    }

    if (oppName) oppName.textContent = opp ? opp.username : Checkers.t('play.waitingOpponent');
    if (oppColor) {
      const oc = myColor === 'WHITE' ? 'BLACK' : 'WHITE';
      const dot = oc === 'WHITE' ? '<span class="piece-dot white"></span>' : '<span class="piece-dot black"></span>';
      oppColor.innerHTML = dot + ' ' + (opp ? Checkers.t('play.color.' + oc) : '');
    }
    const oppAvatar = document.querySelector('[data-opp-avatar]');
    if (oppAvatar) {
      oppAvatar.textContent = opp ? initialOf(opp.username) : '…';
    }

    const position = Checkers.BoardUI.parseBoard(game.boardState);
    for (const [side, color] of [['you', myColor], ['opp', myColor === 'WHITE' ? 'BLACK' : 'WHITE']]) {
      const card = side === 'you' ? youCard : oppCard;
      if (card) card.dataset.color = color || '';
      const count = Object.values(position.squares || {}).filter(code => code[0] === color?.[0]).length;
      const material = document.querySelector('[data-' + side + '-material]');
      if (material) {
        material.setAttribute('aria-label', Checkers.t('play.piecesLeft', count));
        material.title = Checkers.t('play.piecesLeft', count);
      }
      const countEl = document.querySelector('[data-' + side + '-count]');
      if (countEl) countEl.textContent = count;
    }
    const modeEl = document.querySelector('[data-game-mode]');
    if (modeEl) modeEl.textContent = Checkers.t('mode.' + game.mode) + (game.mode === 'BOT' && game.botDifficulty ? ' · ' + Checkers.t('lobby.difficulty.' + game.botDifficulty) : '') + (game.mode === 'BOT' && game.botThinkMs ? ' · ' + thinkTimeLabel(game.botThinkMs) : '');

    if (boardUi) boardUi.setFlip((myColor === 'BLACK') !== boardFlipped);
  }

  function renderLog() {
    if (!logEl || !game || !game.moves) return;
    logEl.innerHTML = '';

    // Group moves into pairs (1. White Move, Black Move)
    const pairs = [];
    game.moves.forEach((m, idx) => {
      const pairIdx = Math.floor(idx / 2);
      if (!pairs[pairIdx]) {
        pairs[pairIdx] = { num: pairIdx + 1, white: '', black: '' };
      }
      const pathStr = m.path ? m.path.replace(/,/g, '-') : (m.fromSquare + '-' + m.toSquare);
      if (idx % 2 === 0) {
        pairs[pairIdx].white = pathStr;
      } else {
        pairs[pairIdx].black = pathStr;
      }
    });

    pairs.forEach((p) => {
      const row = document.createElement('div');
      row.className = 'move-log-row';
      row.innerHTML = `
        <span class="num">${p.num}.</span>
        <span class="white-move">${p.white}</span>
        <span class="black-move">${p.black || ''}</span>
      `;
      logEl.appendChild(row);
    });

    document.querySelector('[data-move-log-empty]')?.classList.toggle('hidden', pairs.length > 0);
    const moveCount = document.querySelector('[data-move-count]');
    if (moveCount) moveCount.textContent = game.moves.length;
    const lastCell = logEl.lastElementChild?.querySelector(game.moves.length % 2 ? '.white-move' : '.black-move');
    lastCell?.classList.add('is-latest');
    logEl.scrollTop = logEl.scrollHeight;
  }

  function showGameOverModal(title, reason, outcome) {
    if (!gameoverModal) return;
    gameoverModal.dataset.result = outcome;
    if (gameoverTitle) gameoverTitle.textContent = title;
    if (gameoverReason) {
      gameoverReason.textContent = reason;
      gameoverReason.hidden = !reason;
    }
    for (const [side, nameEl] of [['you', youName], ['opp', oppName]]) {
      const name = nameEl?.textContent || Checkers.t(side === 'you' ? 'common.you' : 'common.opponent');
      const label = gameoverModal.querySelector('[data-result-' + side + '-name]');
      label.textContent = name;
      label.title = name;
      gameoverModal.querySelector('[data-result-' + side + '-avatar]').textContent = initialOf(name);
      const winner = outcome === (side === 'you' ? 'win' : 'loss');
      gameoverModal.querySelector('[data-result-' + side + ']').classList.toggle('is-winner', winner);
      gameoverModal.querySelector('[data-result-' + side + '-score]').textContent = outcome === 'draw' ? '½' : outcome === 'finished' ? '—' : winner ? '1' : '0';
    }
    Checkers.Overlay.open(gameoverModal, { initial: document.querySelector('[data-new-game-btn]'), onOpen: () => gameoverModal.classList.remove('hidden'), onClose: () => gameoverModal.classList.add('hidden') });
  }

  function updateActionButtons() {
    const isPlaying = game && game.status === 'IN_PROGRESS';
    if (resignBtn) resignBtn.disabled = !isPlaying;
    if (drawOfferBtn) {
      drawOfferBtn.disabled = !isPlaying || game.drawOfferById === Checkers.Auth.user()?.id;
      drawOfferBtn.style.display = '';
    }
    const incoming = isPlaying && game.drawOfferById != null && game.drawOfferById !== Checkers.Auth.user()?.id;
    drawOfferBox?.classList.toggle('hidden', !incoming);
  }

  function updateTurnBanner(hasCaptures) {
    if (!game) return;

    if (game.status === 'WAITING') {
      setStatus(Checkers.t('play.waitingOpponent'), 'warn');
      youCard?.classList.remove('is-active-turn');
      oppCard?.classList.remove('is-active-turn');
      return;
    }

    if (game.status === 'ABORTED' || game.status === 'CANCELLED') {
      setStatus(Checkers.t('lobby.active.ended') || 'Game ended', 'warn');
      youCard?.classList.remove('is-active-turn');
      oppCard?.classList.remove('is-active-turn');
      return;
    }

    if (game.status === 'FINISHED') {
      const me = Checkers.Auth.user();
      let result = Checkers.t('play.finished');
      let isWin = false;
      let outcome = 'finished';

      if (Checkers.isDraw(game.finishReason)) {
        result = Checkers.t('play.result.draw');
        outcome = 'draw';
      } else if (game.winnerId && me && game.winnerId === me.id) {
        result = Checkers.t('play.result.win');
        isWin = true;
        outcome = 'win';
      } else if (game.winnerId) {
        result = Checkers.t('play.result.loss');
        outcome = 'loss';
      } else if (game.mode === 'BOT') {
        result = Checkers.t('play.result.loss');
        outcome = 'loss';
      }

      const reasonKey = 'reason.' + (game.finishReason || '');
      const reason = game.finishReason ? (Checkers.t(reasonKey) !== reasonKey ? Checkers.t(reasonKey) : game.finishReason) : '';
      setStatus(result + (reason ? ' — ' + reason : ''), isWin ? '' : 'danger');

      youCard?.classList.remove('is-active-turn');
      oppCard?.classList.remove('is-active-turn');

      showGameOverModal(result, reason, outcome);
      return;
    }

    if (game.currentTurn === myColor) {
      youCard?.classList.add('is-active-turn');
      oppCard?.classList.remove('is-active-turn');
      if (hasCaptures) {
        setStatus(Checkers.t('play.yourTurn') + ' — ' + (Checkers.t('error.move.CAPTURE_MANDATORY') || 'Обязательное взятие!'), 'warn');
      } else {
        setStatus(Checkers.t('play.yourTurn'));
      }
    } else {
      oppCard?.classList.add('is-active-turn');
      youCard?.classList.remove('is-active-turn');
      if (game.mode === 'BOT' && game.currentTurn === 'BLACK') {
        setStatus(Checkers.t('play.thinking'), 'warn');
      } else {
        setStatus(Checkers.t('play.opponentTurn'), 'warn');
      }
      const count = boardUi?.getPremoves().length || 0;
      if (count) setStatus(statusEl.textContent + ' · ' + Checkers.t('play.premoveQueued', count), 'warn');
    }
  }

  /** Legal paths for the side to move; a move event carries them, saving a round trip. */
  async function loadLegal(knownPaths) {
    const request = ++legalRequest;
    if (!game || game.status !== 'IN_PROGRESS' || !myColor) {
      premoveSending = false;
      boardUi.setPremoveMode(false);
      boardUi.clearPremove();
      boardUi.setLegal([]);
      updateTurnBanner(false);
      return;
    }

    // Opponent's turn — allow queuing a premove.
    if (game.currentTurn !== myColor) {
      premoveSending = false;
      boardUi.setLegal([]);
      boardUi.setPremoveMode(true, myColor);
      updateTurnBanner(false);
      return;
    }

    boardUi.setPremoveMode(false);
    try {
      const position = game.boardState;
      const paths = Array.isArray(knownPaths) ? knownPaths : await Checkers.api('/api/games/' + game.id + '/legal-moves');
      if (request !== legalRequest || !game || position !== game.boardState || game.status !== 'IN_PROGRESS' || game.currentTurn !== myColor) {
        return;
      }

      const queue = boardUi.getPremoves();
      boardUi.setLegal(paths);

      if (queue.length && !premoveSending) {
        const match = Checkers.BoardUI.matchPremoveQueue(paths, queue);
        if (match) {
          premoveSending = true;
          boardUi.consumePremoves(match.count);
          boardUi.setLegal([]);
          updateTurnBanner(false);
          boardUi.executeMove(match.path);
          return;
        }
        boardUi.clearPremove();
      }

      const hasCaptures = paths.some(path => Checkers.BoardUI.isCapturePath(path, boardUi.getBoard()));
      updateTurnBanner(hasCaptures);
    } catch (_) {
      if (request !== legalRequest) return;
      boardUi.setLegal([]);
      updateTurnBanner(false);
    }
  }

  function lastMoveFromGame() {
    if (!game || !game.moves || !game.moves.length) return null;
    const m = game.moves[game.moves.length - 1];
    let from = m.fromSquare;
    let to = m.toSquare;
    if ((!from || !to) && m.path) {
      const parts = String(m.path).split(/[,-]/).filter(Boolean);
      if (parts.length >= 2) {
        from = parts[0];
        to = parts[parts.length - 1];
      }
    }
    return from && to ? { from, to, path: Array.isArray(m.path) ? m.path : String(m.path || '').split(/[,-]/).filter(Boolean) } : null;
  }

  async function applyGame(g) {
    // A full snapshot is authoritative: the board confirms or rolls back any local move itself.
    pendingOwnMove = null;
    game = g;
    renderPlayers();
    await boardUi.setBoard(game.boardState, lastMoveFromGame());
    renderLog();
    await loadLegal();
    updateActionButtons();
  }

  function connectWs() {
    if (typeof SockJS === 'undefined' || typeof Stomp === 'undefined') return;
    const socket = new SockJS('/ws');
    stompClient = Stomp.over(socket);
    stompClient.debug = null;
    stompClient.connect(
      { Authorization: 'Bearer ' + Checkers.Auth.token() },
      () => {
        stompClient.subscribe('/topic/game/' + gameId, onGameEvent);
        stompClient.subscribe('/user/queue/errors', (frame) => {
          rollBackOwnMove();
          const msg = JSON.parse(frame.body);
          const moveErr = msg.data && msg.data.moveError;
          premoveSending = false;
          boardUi.clearPremove();
          if (moveErr) {
            Checkers.toast(Checkers.t('error.move.' + moveErr), 'error');
          } else if (msg.data && msg.data.errorCode) {
            Checkers.toast(Checkers.t('error.api.' + msg.data.errorCode), 'error');
          } else {
            Checkers.toast(Checkers.eventMessage(msg.type, msg.data), 'error');
          }
          loadLegal();
        });
        stompClient.send('/app/game/' + gameId + '/presence', {}, '{}');
      },
      () => Checkers.toast(Checkers.t('toast.disconnected'), 'error')
    );
  }

  function onGameEvent(frame) {
    eventQueue = eventQueue.then(() => handleGameEvent(frame)).catch(error => {
      rollBackOwnMove();
      Checkers.toast(Checkers.apiErrorMessage(error), 'error');
    });
  }

  async function handleGameEvent(frame) {
    const msg = JSON.parse(frame.body);
    const type = msg.type;
    const data = msg.data || {};
    const me = Checkers.Auth.user();

    if (type === 'MOVE_MADE' || type === 'GAME_FINISHED') {
      if (pendingOwnMove) {
        if (data.boardState && Checkers.BoardUI.pathsEqual(eventPath(data), pendingOwnMove.path)) {
          await confirmOwnMove(data);
          return;
        }
        rollBackOwnMove();
      }
      const positionChanged = data.boardState && data.boardState !== game.boardState;
      const movingColor = game.currentTurn;
      if (data.path && positionChanged) {
        if (!game.moves) game.moves = [];
        game.moves.push({
          moveNumber: game.moves.length + 1,
          path: Array.isArray(data.path) ? data.path.join(',') : data.path,
          fromSquare: data.fromSquare,
          toSquare: data.toSquare
        });
        renderLog();
      }
      if (data.boardState) {
        game.boardState = data.boardState;
        const pathArr = eventPath(data);
        const from = data.fromSquare || pathArr[0];
        const to = data.toSquare || pathArr[pathArr.length - 1];
        await boardUi.setBoard(data.boardState, from && to ? { from, to, path: pathArr } : lastMoveFromGame());
      }
      applyEventState(data);
      renderPlayers();
      updateActionButtons();

      const path = eventPath(data);
      if (path.length >= 2 && positionChanged) announceMove(movingColor, path);

      await loadLegal(data.legalMoves);
      return;
    }

    if (type === 'DRAW_OFFERED') {
      game.drawOfferById = data.userId;
      updateActionButtons();
      // ONLY show accept/decline modal to the receiver, NOT the sender
      if (data.userId === me?.id) {
        Checkers.toast(Checkers.t('play.drawOffer') + ': ' + (Checkers.t('toast.moveSent') || 'Отправлено'));
        if (drawOfferBtn) drawOfferBtn.disabled = true;
      } else {
        drawOfferBox?.classList.remove('hidden');
        Checkers.toast(Checkers.eventMessage(type, data));
      }
      return;
    }

    if (type === 'DRAW_ACCEPTED' || type === 'DRAW_DECLINED' || type === 'GAME_RESIGNED' || type === 'TECHNICAL_DEFEAT') {
      game.drawOfferById = null;
      drawOfferBox?.classList.add('hidden');
      if (drawOfferBtn) drawOfferBtn.disabled = false;
      Checkers.toast(Checkers.eventMessage(type, data));
      try {
        const fresh = await Checkers.api('/api/games/' + gameId);
        await applyGame(fresh);
      } catch (_) { /* ignore */ }
      return;
    }

    if (type === 'OPPONENT_DISCONNECTED') {
      let secondsLeft = data.reconnectTimeoutSeconds || 60;
      setStatus(Checkers.eventMessage(type, { reconnectTimeoutSeconds: secondsLeft }), 'warn');
      Checkers.toast(Checkers.eventMessage(type, data), 'error');

      if (disconnectTimer) clearInterval(disconnectTimer);
      disconnectTimer = setInterval(() => {
        secondsLeft--;
        if (secondsLeft <= 0) {
          clearInterval(disconnectTimer);
        } else {
          setStatus(Checkers.eventMessage(type, { reconnectTimeoutSeconds: secondsLeft }), 'warn');
        }
      }, 1000);
      return;
    }

    if (type === 'OPPONENT_RECONNECTED') {
      if (disconnectTimer) {
        clearInterval(disconnectTimer);
        disconnectTimer = null;
      }
      Checkers.toast(Checkers.eventMessage(type, data));
      try {
        const fresh = await Checkers.api('/api/games/' + gameId);
        await applyGame(fresh);
      } catch (_) { /* ignore */ }
      return;
    }

    if (type === 'GAME_STARTED' || type === 'INVITE_ACCEPTED') {
      Checkers.toast(Checkers.eventMessage(type, data));
      try {
        const fresh = await Checkers.api('/api/games/' + gameId);
        await applyGame(fresh);
      } catch (_) { /* ignore */ }
      return;
    }

    Checkers.toast(Checkers.eventMessage(type, data));
  }

  function eventPath(data) {
    if (Array.isArray(data.path)) return data.path;
    return typeof data.path === 'string' ? data.path.split(/[,-]/).filter(Boolean) : [];
  }

  function announceMove(color, path) {
    if (moveAnnouncement) {
      moveAnnouncement.textContent = Checkers.t('redesign.move.announcement', Checkers.t('play.color.' + color), path.join('–'));
    }
  }

  function applyEventState(data) {
    if (data.currentTurn) game.currentTurn = data.currentTurn;
    if (data.status) game.status = data.status;
    if (data.finishReason) game.finishReason = data.finishReason;
    if (data.winnerId !== undefined) game.winnerId = data.winnerId;
    if (Object.hasOwn(data, 'drawOfferById')) game.drawOfferById = data.drawOfferById;
  }

  /**
   * Shows the player's move everywhere at once (log, turn, material), before the server has
   * seen it. The previous game state is kept for a rollback.
   */
  function playOwnMoveLocally(path) {
    const after = Checkers.BoardUI.applyPath(game.boardState, path);
    if (!after) return;
    pendingOwnMove = { path: path.slice(), previous: game };
    game = {
      ...game,
      boardState: JSON.stringify(after),
      currentTurn: after.turn,
      moves: [...(game.moves || []), {
        moveNumber: (game.moves?.length || 0) + 1,
        path: path.join(','),
        fromSquare: path[0],
        toSquare: path[path.length - 1]
      }]
    };
    renderLog();
    renderPlayers();
    announceMove(pendingOwnMove.previous.currentTurn, path);
    loadLegal();
  }

  /** The server accepted the move the player already sees: adopt its state without replaying it. */
  async function confirmOwnMove(data) {
    pendingOwnMove = null;
    game.boardState = data.boardState;
    applyEventState(data);
    const path = eventPath(data);
    await boardUi.setBoard(data.boardState, { from: path[0], to: path[path.length - 1], path });
    renderPlayers();
    updateActionButtons();
    // Re-entering premove mode would drop a premove the player is in the middle of choosing.
    if (game.status !== 'IN_PROGRESS' || game.currentTurn === myColor) await loadLegal(data.legalMoves);
    else updateTurnBanner(false);
  }

  /** The server refused the move or disagrees: return board, log and turn to its last state. */
  function rollBackOwnMove() {
    boardUi.cancelPendingMove();
    if (!pendingOwnMove) return;
    game = pendingOwnMove.previous;
    pendingOwnMove = null;
    renderLog();
    renderPlayers();
    updateActionButtons();
  }

  function sendMove(path) {
    if (!stompClient || !stompClient.connected) {
      premoveSending = false;
      boardUi?.clearPremove();
      Checkers.toast(Checkers.t('toast.disconnected'), 'error');
      return false;
    }
    stompClient.send('/app/game/' + gameId + '/move', {}, JSON.stringify({
      path,
      fromSquare: path[0],
      toSquare: path[path.length - 1]
    }));
    playOwnMoveLocally(path);
    return true;
  }

  // Resign Modal handling
  document.querySelector('[data-resign-btn]')?.addEventListener('click', () => {
    Checkers.Overlay.open(resignModal, { initial: document.querySelector('[data-cancel-resign]'), onOpen: () => resignModal.classList.remove('hidden'), onClose: () => resignModal.classList.add('hidden') });
  });

  document.querySelector('[data-cancel-resign]')?.addEventListener('click', () => {
    Checkers.Overlay.close();
  });

  document.querySelector('[data-confirm-resign]')?.addEventListener('click', () => {
    Checkers.Overlay.close();
    if (!stompClient) return;
    stompClient.send('/app/game/' + gameId + '/resign', {}, '{}');
  });

  // Draw offer
  drawOfferBtn?.addEventListener('click', () => {
    if (!stompClient) return;
    stompClient.send('/app/game/' + gameId + '/draw', {}, '{}');
  });

  document.querySelector('[data-draw-accept]')?.addEventListener('click', () => {
    if (!stompClient) return;
    stompClient.send('/app/game/' + gameId + '/draw', {}, JSON.stringify({ accept: true }));
    drawOfferBox?.classList.add('hidden');
  });

  document.querySelector('[data-draw-decline]')?.addEventListener('click', () => {
    if (!stompClient) return;
    stompClient.send('/app/game/' + gameId + '/draw', {}, JSON.stringify({ accept: false }));
    drawOfferBox?.classList.add('hidden');
  });

  // Rematch / New Game from modal
  document.querySelector('[data-new-game-btn]')?.addEventListener('click', async () => {
    if (game && game.mode === 'BOT') {
      try {
        const freshGame = await Checkers.api('/api/games', {
          method: 'POST',
          body: JSON.stringify({ mode: 'BOT', botDifficulty: game.botDifficulty || 'MEDIUM', botThinkMs: game.botThinkMs || undefined })
        });
        location.href = '/play?id=' + freshGame.id + '&lang=' + Checkers.locale();
        return;
      } catch (_) {}
    }
    location.href = '/?lang=' + Checkers.locale();
  });

  // Dismiss Game Over Modal (review board)
  document.querySelector('[data-dismiss-gameover]')?.addEventListener('click', () => {
    Checkers.Overlay.close();
  });

  document.querySelector('[data-close-gameover]')?.addEventListener('click', () => {
    Checkers.Overlay.close();
  });

  document.querySelector('[data-flip-board]')?.addEventListener('click', (event) => {
    boardFlipped = !boardFlipped;
    event.currentTarget.setAttribute('aria-pressed', String(boardFlipped));
    boardRoot.closest('.board-column')?.classList.toggle('is-flipped', boardFlipped);
    boardUi.setFlip((myColor === 'BLACK') !== boardFlipped);
  });

  gameoverModal?.addEventListener('click', (e) => {
    if (e.target === gameoverModal) {
      Checkers.Overlay.close();
    }
  });

  window.addEventListener('checkers:localechange', () => {
    if (game) {
      renderPlayers();
      updateTurnBanner(false);
      updateActionButtons();
    }
  });

  boardUi = Checkers.BoardUI.create(boardRoot, {
    coordinates: true,
    onMove: sendMove,
    onLand: kind => Checkers.Sound.play(kind),
    onPremoveChange: () => { if (game) updateTurnBanner(false); },
    onSyncNeeded: () => {
      rollBackOwnMove();
      return Checkers.api('/api/games/' + gameId).then(applyGame).catch(error => Checkers.toast(Checkers.apiErrorMessage(error), 'error'));
    }
  });

  try {
    if (!gameId && code) {
      const joined = await Checkers.api('/api/games/invite/join', {
        method: 'POST',
        body: JSON.stringify({ code })
      });
      gameId = joined.id;
      history.replaceState(null, '', '/play?id=' + gameId + '&lang=' + Checkers.locale());
      await applyGame(joined);
    } else if (gameId) {
      const g = await Checkers.api('/api/games/' + gameId);
      await applyGame(g);
    } else {
      setStatus(Checkers.t('error.api.GAME_NOT_FOUND'), 'danger');
      return;
    }
    connectWs();
  } catch (e) {
    Checkers.toast(Checkers.apiErrorMessage(e), 'error');
    setStatus(Checkers.apiErrorMessage(e), 'danger');
  }
});
