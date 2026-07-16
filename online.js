/* =============================================================
   Tic-Tac-Toe — online multiplayer client
   Talks to server.js over a WebSocket. The server is authoritative:
   this client only sends the intent to move and renders whatever
   state the server broadcasts. Reuses game.js rendering via window.TTT.

   Loaded AFTER game.js (see index.html), so window.TTT already exists.
   ============================================================= */

'use strict';

(function () {
  const { state, el, renderBoard, sndMove, sndWin, sndDraw } = window.TTT;

  // ----- Online-only client state -----
  let ws = null;
  let myMark = null;        // 'X' or 'O' once a game starts
  let myName = 'Player';
  let opponentName = 'Opponent';
  let inGame = false;       // true between 'start' and game end / leave

  // ----- Online panel DOM (added in index.html) -----
  const ui = {
    panel: document.getElementById('onlinePanel'),
    name: document.getElementById('onlineName'),
    createBtn: document.getElementById('createBtn'),
    quickBtn: document.getElementById('quickBtn'),
    joinCode: document.getElementById('joinCode'),
    joinBtn: document.getElementById('joinBtn'),
    lobby: document.getElementById('onlineLobby'),
    msg: document.getElementById('onlineMsg'),
    rematchBtn: document.getElementById('rematchBtn'),
    leaveBtn: document.getElementById('leaveBtn')
  };

  /* -------------------------------------------------------------
     Connection
     ------------------------------------------------------------- */
  // Open a socket (if needed) and run `onReady` once it's connected.
  function connect(onReady) {
    if (ws && ws.readyState === WebSocket.OPEN) { onReady(); return; }
    if (ws && ws.readyState === WebSocket.CONNECTING) {
      ws.addEventListener('open', onReady, { once: true });
      return;
    }
    // file:// has no host — the server is required for online play.
    if (!location.host) {
      setMsg('Online play needs the server. Run "npm start" and open http://localhost:8000', true);
      return;
    }
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}`);
    ws.addEventListener('open', onReady, { once: true });
    ws.addEventListener('message', onMessage);
    ws.addEventListener('close', () => {
      if (inGame) setMsg('Connection lost.', true);
      resetToLobby();
    });
    ws.addEventListener('error', () => {
      setMsg('Could not reach the server. Is it running?', true);
    });
  }

  function send(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  /* -------------------------------------------------------------
     Incoming messages
     ------------------------------------------------------------- */
  function onMessage(ev) {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }

    switch (msg.type) {
      case 'waiting':
        if (msg.code) {
          setMsg(`Room code: <b>${msg.code}</b> — share it with a friend. Waiting for them to join…`);
        } else {
          setMsg('Waiting for an opponent to quick-match…');
        }
        showLobby(false);
        show(ui.leaveBtn, true);
        break;

      case 'start':
        myMark = msg.yourMark;
        opponentName = msg.opponentName || 'Opponent';
        inGame = true;
        // Map the two players onto X/O so the scoreboard labels are right.
        applyNames();
        applyState(msg.state);
        setMsg(`Playing against <b>${escapeText(opponentName)}</b> — you are <b>${myMark}</b>.`);
        showLobby(false);
        show(ui.rematchBtn, false);
        setRematchPending(false);
        show(ui.leaveBtn, true);
        renderTurnStatus();
        break;

      case 'update':
        applyState(msg.state);
        renderTurnStatus();
        // Sound on each move that arrives (mine or the opponent's), then the
        // win/draw cue when the game ends. beep() already respects mute.
        if (state.over) {
          if (state.winningLine) sndWin(); else sndDraw();
        } else {
          sndMove();
        }
        if (state.over) show(ui.rematchBtn, true);
        break;

      case 'rematchOffered':
        setMsg(`<b>${escapeText(opponentName)}</b> wants a rematch. Click Rematch to accept.`);
        break;

      case 'opponentLeft':
        inGame = false;
        setMsg('Your opponent left. Create or join a new game.', true);
        resetToLobby();
        break;

      case 'error':
        setMsg(msg.message || 'Something went wrong.', true);
        break;
    }
  }

  // Copy a server state snapshot into the shared render state.
  function applyState(s) {
    if (!s) return;
    state.board = s.board;
    state.current = s.current;
    state.over = s.over;
    state.winningLine = s.winningLine;
    if (s.scores) state.scores = s.scores;
    renderBoard();
    renderScores();
  }

  // Give the shared scoreboard the real player names, keyed by mark.
  function applyNames() {
    if (myMark === 'X') {
      state.settings.nameX = myName;
      state.settings.nameO = opponentName;
    } else {
      state.settings.nameO = myName;
      state.settings.nameX = opponentName;
    }
  }

  /* -------------------------------------------------------------
     Rendering helpers (status + scores)
     ------------------------------------------------------------- */
  function renderTurnStatus() {
    if (state.over) {
      if (state.winningLine) {
        const winner = state.board[state.winningLine[0]];
        const won = winner === myMark;
        const cls = winner === 'X' ? 'turn-x' : 'turn-o';
        el.status.innerHTML = won
          ? '🎉 <span class="' + cls + '">You win!</span>'
          : '<span class="' + cls + '">' + escapeText(opponentName) + '</span> wins.';
      } else {
        el.status.textContent = "It's a draw!";
      }
      return;
    }
    const myTurn = state.current === myMark;
    const cls = state.current === 'X' ? 'turn-x' : 'turn-o';
    el.status.innerHTML = myTurn
      ? '<span class="' + cls + '">Your turn</span> (' + myMark + ')'
      : '<span class="' + cls + '">' + escapeText(opponentName) + "</span>'s turn";
  }

  // Reuse game.js's scoreboard: it reads state.scores + settings names.
  function renderScores() {
    el.scoreX.textContent = state.scores.X;
    el.scoreO.textContent = state.scores.O;
    el.scoreD.textContent = state.scores.D;
    el.labelX.textContent = state.settings.nameX;
    el.labelO.textContent = state.settings.nameO;
  }

  /* -------------------------------------------------------------
     Public API used by game.js and the panel buttons
     ------------------------------------------------------------- */

  // Called by game.js handleCellClick when opponent === 'online'.
  function handleMove(index) {
    if (!inGame || state.over) return;
    if (state.current !== myMark) return;      // not your turn
    if (state.board[index] !== '') return;     // occupied
    send({ type: 'move', index });
  }

  // Entering online mode: reset to an empty idle board + lobby.
  function enter() {
    inGame = false;
    myMark = null;
    state.board = Array(9).fill('');
    state.over = false;
    state.winningLine = null;
    renderBoard();
    resetToLobby();
    el.status.textContent = 'Create or join a game to play online.';
  }

  // Leaving online mode (switched to a local mode, or clicked Leave).
  function exit() {
    send({ type: 'leave' });
    inGame = false;
    myMark = null;
  }

  /* -------------------------------------------------------------
     Panel UI helpers
     ------------------------------------------------------------- */
  function setMsg(html, isError) {
    ui.msg.innerHTML = html;
    ui.msg.classList.toggle('error', !!isError);
  }

  function show(node, visible) {
    if (node) node.classList.toggle('hidden', !visible);
  }

  // Toggle the create/join/quick controls as a group.
  function showLobby(visible) {
    show(ui.lobby, visible);
  }

  function resetToLobby() {
    showLobby(true);
    show(ui.rematchBtn, false);
    show(ui.leaveBtn, false);
    setRematchPending(false);
  }

  function setRematchPending(pending) {
    ui.rematchBtn.disabled = pending;
    ui.rematchBtn.textContent = pending ? 'Waiting…' : 'Rematch';
  }

  // Plain-text escape for names injected via innerHTML.
  function escapeText(str) {
    const d = document.createElement('div');
    d.textContent = str;
    return d.innerHTML;
  }

  function currentName() {
    myName = (ui.name.value || '').trim().slice(0, 12) || 'Player';
    return myName;
  }

  /* -------------------------------------------------------------
     Button wiring
     ------------------------------------------------------------- */
  ui.createBtn.addEventListener('click', () => {
    setMsg('Connecting…');
    connect(() => send({ type: 'create', name: currentName() }));
  });

  ui.quickBtn.addEventListener('click', () => {
    setMsg('Connecting…');
    connect(() => send({ type: 'quick', name: currentName() }));
  });

  ui.joinBtn.addEventListener('click', () => {
    const code = (ui.joinCode.value || '').trim();
    if (!/^\d{4}$/.test(code)) { setMsg('Enter the 4-digit room code.', true); return; }
    setMsg('Connecting…');
    connect(() => send({ type: 'join', code, name: currentName() }));
  });

  ui.rematchBtn.addEventListener('click', () => {
    send({ type: 'rematch' });
    setRematchPending(true);
  });

  ui.leaveBtn.addEventListener('click', () => {
    exit();
    enter();       // back to a clean lobby
  });

  // Expose the API for game.js.
  window.OnlineClient = { handleMove, enter, exit };

  // If the app was last left in online mode, show the idle lobby now.
  if (state.settings.opponent === 'online') enter();
})();
