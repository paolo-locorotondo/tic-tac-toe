/* =============================================================
   Tic-Tac-Toe — vanilla JS
   Structure:
     - state         : the single source of truth
     - persistence   : load/save to localStorage
     - rendering      : draw board, scores, status
     - game logic     : moves, win/draw detection
     - AI             : easy / medium / hard (minimax)
     - audio          : simple WebAudio beeps
     - event wiring   : buttons, cells, settings
   ============================================================= */

'use strict';

// All 8 possible winning line index-triplets on a 3x3 board.
const WIN_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8], // rows
  [0, 3, 6], [1, 4, 7], [2, 5, 8], // columns
  [0, 4, 8], [2, 4, 6]             // diagonals
];

const STORAGE_KEY = 'ttt-state-v1';

// ----- Central game state -----
const state = {
  board: Array(9).fill(''),   // '', 'X' or 'O' per cell
  current: 'X',               // whose turn it is
  over: false,                // is the current game finished?
  winningLine: null,          // triplet of winning indices, or null
  scores: { X: 0, O: 0, D: 0 },
  settings: {
    nameX: 'Player X',
    nameO: 'Player O',
    humanMark: 'X',           // which mark the human controls (vs AI)
    opponent: 'human',        // 'human' | 'ai'
    difficulty: 'hard',       // 'easy' | 'medium' | 'hard'
    theme: 'light',
    muted: false,
    settingsOpen: true
  }
};

// ----- Cached DOM references -----
const el = {
  board: document.getElementById('board'),
  status: document.getElementById('status'),
  scoreX: document.getElementById('scoreX'),
  scoreO: document.getElementById('scoreO'),
  scoreD: document.getElementById('scoreD'),
  labelX: document.getElementById('labelX'),
  labelO: document.getElementById('labelO'),
  nameX: document.getElementById('nameX'),
  nameO: document.getElementById('nameO'),
  markChoice: document.getElementById('markChoice'),
  opponentChoice: document.getElementById('opponentChoice'),
  difficulty: document.getElementById('difficulty'),
  difficultyField: document.getElementById('difficultyField'),
  settingsPanel: document.getElementById('settingsPanel'),
  settingsBtn: document.getElementById('settingsBtn'),
  themeBtn: document.getElementById('themeBtn'),
  muteBtn: document.getElementById('muteBtn'),
  newGameBtn: document.getElementById('newGameBtn'),
  resetScoresBtn: document.getElementById('resetScoresBtn'),
  // Contextual settings sections (shown per selected opponent mode).
  localNames: document.getElementById('localNames'),
  markField: document.getElementById('markField'),
  onlinePanel: document.getElementById('onlinePanel'),
  actions: document.getElementById('actions'),
  onlineActions: document.getElementById('onlineActions')
};

/* =============================================================
   Persistence
   ============================================================= */
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      board: state.board,
      current: state.current,
      over: state.over,
      winningLine: state.winningLine,
      scores: state.scores,
      settings: state.settings
    }));
  } catch (e) { /* storage may be unavailable; ignore */ }
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    // Merge carefully so new fields keep their defaults.
    if (Array.isArray(data.board) && data.board.length === 9) state.board = data.board;
    if (data.current) state.current = data.current;
    if (typeof data.over === 'boolean') state.over = data.over;
    state.winningLine = data.winningLine || null;
    if (data.scores) Object.assign(state.scores, data.scores);
    if (data.settings) Object.assign(state.settings, data.settings);
  } catch (e) { /* corrupted data; start fresh */ }
}

/* =============================================================
   Audio — tiny WebAudio blips (no external files)
   ============================================================= */
let audioCtx = null;
function beep(freq, duration = 0.12, type = 'sine') {
  if (state.settings.muted) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.15, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  } catch (e) { /* audio unsupported; ignore */ }
}
const sndMove = () => beep(440, 0.08, 'triangle');
const sndWin  = () => { beep(660, 0.12); setTimeout(() => beep(880, 0.18), 120); };
const sndDraw = () => beep(300, 0.2, 'sawtooth');

/* =============================================================
   Rendering
   ============================================================= */

// Build the 9 cell elements once.
function buildBoard() {
  el.board.innerHTML = '';
  for (let i = 0; i < 9; i++) {
    const cell = document.createElement('div');
    cell.className = 'cell';
    cell.dataset.index = i;
    cell.setAttribute('role', 'gridcell');
    cell.addEventListener('click', () => handleCellClick(i));
    el.board.appendChild(cell);
  }
}

// Reflect state.board onto the DOM cells.
function renderBoard(animateIndex = -1) {
  const cells = el.board.children;
  for (let i = 0; i < 9; i++) {
    const cell = cells[i];
    const val = state.board[i];
    cell.classList.toggle('filled', val !== '');
    cell.classList.toggle('x', val === 'X');
    cell.classList.toggle('o', val === 'O');
    cell.classList.remove('win');

    if (val) {
      // Wrap in a span so we can animate only the freshly placed mark.
      if (i === animateIndex) {
        cell.innerHTML = '<span class="mark">' + val + '</span>';
      } else if (cell.textContent !== val) {
        cell.textContent = val;
      }
    } else {
      cell.textContent = '';
    }
  }
  // Highlight the winning line, if any.
  if (state.winningLine) {
    state.winningLine.forEach(i => cells[i].classList.add('win'));
  }
}

function nameFor(mark) {
  return mark === 'X'
    ? (state.settings.nameX || 'Player X')
    : (state.settings.nameO || 'Player O');
}

function renderStatus() {
  if (state.over) {
    if (state.winningLine) {
      const winner = state.board[state.winningLine[0]];
      const cls = winner === 'X' ? 'turn-x' : 'turn-o';
      el.status.innerHTML = '🎉 <span class="' + cls + '">' +
        escapeHtml(nameFor(winner)) + '</span> wins!';
    } else {
      el.status.textContent = "It's a draw!";
    }
  } else {
    const cls = state.current === 'X' ? 'turn-x' : 'turn-o';
    el.status.innerHTML = '<span class="' + cls + '">' +
      escapeHtml(nameFor(state.current)) + '</span> (' + state.current + ")'s turn";
  }
}

function renderScores() {
  el.scoreX.textContent = state.scores.X;
  el.scoreO.textContent = state.scores.O;
  el.scoreD.textContent = state.scores.D;
  el.labelX.textContent = nameFor('X');
  el.labelO.textContent = nameFor('O');
}

// Sync settings-panel controls with current state.
function renderSettings() {
  el.nameX.value = state.settings.nameX;
  el.nameO.value = state.settings.nameO;

  el.markChoice.querySelectorAll('button').forEach(b =>
    b.classList.toggle('active', b.dataset.mark === state.settings.humanMark));
  el.opponentChoice.querySelectorAll('button').forEach(b =>
    b.classList.toggle('active', b.dataset.opp === state.settings.opponent));
  el.difficulty.value = state.settings.difficulty;

  const opponent = state.settings.opponent;
  // Each opponent mode shows only its own contextual settings section.
  el.localNames.classList.toggle('hidden', opponent !== 'human'); // 2 Players: names
  el.markField.classList.toggle('hidden', opponent !== 'ai');     // vs AI: side
  el.difficultyField.classList.toggle('hidden', opponent !== 'ai'); // vs AI: difficulty
  el.onlinePanel.classList.toggle('hidden', opponent !== 'online');
  // Online is server-driven: hide the local New Game / Reset Scores actions,
  // and show the always-visible online status + Rematch/Leave area instead.
  el.actions.classList.toggle('hidden', opponent === 'online');
  el.onlineActions.classList.toggle('hidden', opponent !== 'online');
  el.settingsPanel.classList.toggle('hidden', !state.settings.settingsOpen);

  document.documentElement.setAttribute('data-theme', state.settings.theme);
  el.themeBtn.textContent = state.settings.theme === 'dark' ? '☀️' : '🌙';
  el.muteBtn.textContent = state.settings.muted ? '🔇' : '🔊';
}

function renderAll(animateIndex = -1) {
  renderBoard(animateIndex);
  renderStatus();
  renderScores();
  renderSettings();
}

// Prevent player names from injecting HTML.
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

/* =============================================================
   Game logic
   ============================================================= */

// Return the winning triplet for `board`, or null.
function findWin(board) {
  for (const line of WIN_LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return line;
    }
  }
  return null;
}

function isBoardFull(board) {
  return board.every(cell => cell !== '');
}

// Attempt to place the current mark at `index`.
function placeMark(index) {
  if (state.over || state.board[index] !== '') return false;

  state.board[index] = state.current;
  sndMove();

  const win = findWin(state.board);
  if (win) {
    state.over = true;
    state.winningLine = win;
    state.scores[state.current] += 1;
    sndWin();
  } else if (isBoardFull(state.board)) {
    state.over = true;
    state.winningLine = null;
    state.scores.D += 1;
    sndDraw();
  } else {
    // Switch turns.
    state.current = state.current === 'X' ? 'O' : 'X';
  }

  renderAll(index);
  save();
  return true;
}

// Human clicked cell `index`.
function handleCellClick(index) {
  // Online mode is server-driven: hand the click to the network client.
  if (state.settings.opponent === 'online') {
    if (window.OnlineClient) window.OnlineClient.handleMove(index);
    return;
  }

  if (state.over) return;

  // In AI mode, ignore clicks while it's the AI's turn.
  if (state.settings.opponent === 'ai' && state.current !== state.settings.humanMark) {
    return;
  }

  const placed = placeMark(index);

  // If it's now the AI's turn, let it respond.
  if (placed && !state.over &&
      state.settings.opponent === 'ai' &&
      state.current !== state.settings.humanMark) {
    scheduleAiMove();
  }
}

/* =============================================================
   AI opponent
   ============================================================= */

function scheduleAiMove() {
  // Small delay so the AI move feels natural.
  setTimeout(aiMove, 350);
}

function aiMove() {
  if (state.over || state.settings.opponent !== 'ai') return;

  let index;
  switch (state.settings.difficulty) {
    case 'easy':   index = randomMove(state.board); break;
    case 'medium': index = mediumMove(state.board); break;
    case 'hard':
    default:       index = bestMove(state.board, state.current); break;
  }
  if (index != null) placeMark(index);
}

function availableMoves(board) {
  const moves = [];
  for (let i = 0; i < 9; i++) if (board[i] === '') moves.push(i);
  return moves;
}

// Easy: pick any empty cell at random.
function randomMove(board) {
  const moves = availableMoves(board);
  return moves[Math.floor(Math.random() * moves.length)];
}

// Medium: 55% of the time play optimally, otherwise play randomly.
function mediumMove(board) {
  if (Math.random() < 0.55) return bestMove(board, state.current);
  return randomMove(board);
}

// Hard: minimax — returns the optimal move for `player`.
function bestMove(board, player) {
  const opponent = player === 'X' ? 'O' : 'X';

  // Minimax with depth so the AI prefers faster wins / slower losses.
  function minimax(bd, turn, depth) {
    const win = findWin(bd);
    if (win) {
      const winner = bd[win[0]];
      return winner === player ? { score: 10 - depth } : { score: depth - 10 };
    }
    if (isBoardFull(bd)) return { score: 0 };

    const moves = availableMoves(bd);
    let best = turn === player
      ? { score: -Infinity, index: null }
      : { score: Infinity, index: null };

    for (const idx of moves) {
      bd[idx] = turn;
      const result = minimax(bd, turn === player ? opponent : player, depth + 1);
      bd[idx] = '';

      if (turn === player) {
        if (result.score > best.score) best = { score: result.score, index: idx };
      } else {
        if (result.score < best.score) best = { score: result.score, index: idx };
      }
    }
    return best;
  }

  return minimax(board.slice(), player, 0).index;
}

/* =============================================================
   Game / score resets
   ============================================================= */

function newGame() {
  // Online games are started by the server, not locally.
  if (state.settings.opponent === 'online') return;

  state.board = Array(9).fill('');
  state.current = 'X';        // X always moves first
  state.over = false;
  state.winningLine = null;
  renderAll();
  save();

  // If the human chose O against the AI, the AI (X) opens.
  if (state.settings.opponent === 'ai' &&
      state.settings.humanMark === 'O') {
    scheduleAiMove();
  }
}

function resetScores() {
  state.scores = { X: 0, O: 0, D: 0 };
  renderScores();
  save();
}

/* =============================================================
   Event wiring
   ============================================================= */

function wireEvents() {
  el.newGameBtn.addEventListener('click', newGame);
  el.resetScoresBtn.addEventListener('click', resetScores);

  // Player names update live.
  el.nameX.addEventListener('input', () => {
    state.settings.nameX = el.nameX.value.trim() || 'Player X';
    renderStatus(); renderScores(); save();
  });
  el.nameO.addEventListener('input', () => {
    state.settings.nameO = el.nameO.value.trim() || 'Player O';
    renderStatus(); renderScores(); save();
  });

  // Human mark choice (X / O).
  el.markChoice.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    state.settings.humanMark = btn.dataset.mark;
    renderSettings(); save();
    newGame();  // changing sides restarts the round
  });

  // Opponent choice (2 players / AI / online).
  el.opponentChoice.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const prev = state.settings.opponent;
    state.settings.opponent = btn.dataset.opp;
    renderSettings(); save();

    if (state.settings.opponent === 'online') {
      if (window.OnlineClient) window.OnlineClient.enter();
    } else {
      if (prev === 'online' && window.OnlineClient) window.OnlineClient.exit();
      newGame();
    }
  });

  // Difficulty.
  el.difficulty.addEventListener('change', () => {
    state.settings.difficulty = el.difficulty.value;
    save();
  });

  // Header buttons.
  el.settingsBtn.addEventListener('click', () => {
    state.settings.settingsOpen = !state.settings.settingsOpen;
    renderSettings(); save();
  });
  el.themeBtn.addEventListener('click', () => {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
    renderSettings(); save();
  });
  el.muteBtn.addEventListener('click', () => {
    state.settings.muted = !state.settings.muted;
    renderSettings(); save();
  });

  // Keyboard: 1-9 map to board cells (numpad-style, top-left = 1).
  document.addEventListener('keydown', (e) => {
    if (e.key >= '1' && e.key <= '9') {
      handleCellClick(Number(e.key) - 1);
    }
  });
}

/* =============================================================
   Init
   ============================================================= */
function init() {
  load();
  buildBoard();
  wireEvents();
  renderAll();

  // If a restored game left the AI to move, prompt it.
  if (!state.over &&
      state.settings.opponent === 'ai' &&
      state.current !== state.settings.humanMark) {
    scheduleAiMove();
  }
}

// Shared API for online.js (loaded after this script). Exposed explicitly so
// the online client doesn't rely on implicit cross-script global bindings.
window.TTT = { state, el, renderBoard, escapeHtml, sndMove, sndWin, sndDraw };

init();
