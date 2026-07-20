/* =============================================================
   Tic-Tac-Toe — multiplayer server
   - Serves the static client files (index.html, style.css, *.js)
   - Runs a WebSocket server (ws) on the same HTTP server
   - Is AUTHORITATIVE over game state: it validates every move,
     detects wins/draws, and assigns marks. Clients only send an
     intent to move and render the state the server broadcasts.

   Matchmaking supports two models:
   - Room codes : one player creates a room (gets a 4-digit code),
     a friend joins with that code.
   - Quick match: players are auto-paired from a waiting queue.

   Rooms and scores live in memory only (lost on restart).
   ============================================================= */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8000;
const ROOT = __dirname;

/* =============================================================
   Static file server
   ============================================================= */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml'
};

const server = http.createServer((req, res) => {
  // Map the URL to a file, defaulting to index.html.
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';

  // Resolve within ROOT and block path traversal.
  const filePath = path.join(ROOT, urlPath);
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

/* =============================================================
   Authoritative game logic (mirrors game.js for local play)
   ============================================================= */
const WIN_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6]
];

function findWin(board) {
  for (const line of WIN_LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return line;
  }
  return null;
}

function isBoardFull(board) {
  return board.every(cell => cell !== '');
}

/* =============================================================
   Rooms & matchmaking
   ============================================================= */

// code -> Room. A Room holds both sockets, the board, and scores that
// persist across rematches within that room.
const rooms = new Map();

// A single socket waiting to be quick-matched (or null).
let waiting = null;

function makeRoomCode() {
  // 4-digit code, retried until unique.
  let code;
  do {
    code = String(Math.floor(1000 + Math.random() * 9000));
  } while (rooms.has(code));
  return code;
}

function freshBoardState() {
  return {
    board: Array(9).fill(''),
    current: 'X',
    over: false,
    winningLine: null
  };
}

function createRoom(code) {
  const room = {
    code,
    players: [],                       // [{ ws, mark, name }]
    scores: { X: 0, O: 0, D: 0 },
    rematch: new Set(),                // marks that have requested a rematch
    startingMark: 'X',                 // who moves first; alternates each rematch
    ...freshBoardState()
  };
  rooms.set(code, room);
  return room;
}

// Public state snapshot sent to clients.
function publicState(room) {
  return {
    board: room.board,
    current: room.current,
    over: room.over,
    winningLine: room.winningLine,
    scores: room.scores
  };
}

function send(ws, msg) {
  if (ws && ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function opponentOf(room, ws) {
  return room.players.find(p => p.ws !== ws);
}

// Start (or restart) a game: notify each player of their mark, the
// opponent's name, and the initial state. Marks stay fixed, but the player
// who moves first alternates on every rematch (first game: X).
function startGame(room) {
  Object.assign(room, freshBoardState());
  room.current = room.startingMark;
  room.startingMark = room.startingMark === 'X' ? 'O' : 'X'; // flip for next game
  room.rematch.clear();
  for (const p of room.players) {
    const opp = room.players.find(o => o !== p);
    send(p.ws, {
      type: 'start',
      yourMark: p.mark,
      opponentName: opp ? opp.name : 'Opponent',
      code: room.code,
      state: publicState(room)
    });
  }
}

function broadcastState(room) {
  for (const p of room.players) send(p.ws, { type: 'update', state: publicState(room) });
}

/* =============================================================
   Message handlers
   ============================================================= */

function sanitizeName(name) {
  return (typeof name === 'string' && name.trim()) ? name.trim().slice(0, 12) : 'Player';
}

function handleCreate(ws, name) {
  leaveCurrentRoom(ws);            // one room at a time
  const code = makeRoomCode();
  const room = createRoom(code);
  room.players.push({ ws, mark: 'X', name: sanitizeName(name) });
  ws._roomCode = code;
  send(ws, { type: 'waiting', code });
}

function handleJoin(ws, code, name) {
  leaveCurrentRoom(ws);
  const room = rooms.get(String(code || '').trim());
  if (!room) { send(ws, { type: 'error', message: 'No room with that code.' }); return; }
  if (room.players.length >= 2) { send(ws, { type: 'error', message: 'That room is full.' }); return; }
  room.players.push({ ws, mark: 'O', name: sanitizeName(name) });
  ws._roomCode = room.code;
  startGame(room);
}

function handleQuick(ws, name) {
  leaveCurrentRoom(ws);
  if (waiting && waiting.readyState === waiting.OPEN && waiting !== ws) {
    // Pair with the waiting socket.
    const other = waiting;
    waiting = null;
    const code = makeRoomCode();
    const room = createRoom(code);
    room.players.push({ ws: other, mark: 'X', name: other._pendingName || 'Player' });
    room.players.push({ ws, mark: 'O', name: sanitizeName(name) });
    other._roomCode = code;
    ws._roomCode = code;
    startGame(room);
  } else {
    // Nobody waiting: become the waiting socket.
    waiting = ws;
    ws._pendingName = sanitizeName(name);
    send(ws, { type: 'waiting', code: null });
  }
}

function handleMove(ws, index) {
  const room = rooms.get(ws._roomCode);
  if (!room || room.players.length < 2 || room.over) return;

  const player = room.players.find(p => p.ws === ws);
  if (!player) return;

  // Authoritative validation: right turn, valid empty cell.
  if (player.mark !== room.current) return;
  if (!Number.isInteger(index) || index < 0 || index > 8) return;
  if (room.board[index] !== '') return;

  room.board[index] = room.current;

  const win = findWin(room.board);
  if (win) {
    room.over = true;
    room.winningLine = win;
    room.scores[room.current] += 1;
  } else if (isBoardFull(room.board)) {
    room.over = true;
    room.winningLine = null;
    room.scores.D += 1;
  } else {
    room.current = room.current === 'X' ? 'O' : 'X';
  }

  broadcastState(room);
}

function handleRematch(ws) {
  const room = rooms.get(ws._roomCode);
  if (!room || room.players.length < 2 || !room.over) return;
  const player = room.players.find(p => p.ws === ws);
  if (!player) return;

  room.rematch.add(player.mark);
  if (room.rematch.size === 2) {
    startGame(room);                 // both agreed → new game
  } else {
    // Let the opponent know a rematch was requested.
    const opp = opponentOf(room, ws);
    if (opp) send(opp.ws, { type: 'rematchOffered' });
  }
}

// Remove a socket from whatever room/queue it's in and notify the opponent.
function leaveCurrentRoom(ws) {
  if (waiting === ws) waiting = null;

  const code = ws._roomCode;
  if (!code) return;
  const room = rooms.get(code);
  ws._roomCode = null;
  if (!room) return;

  const opp = opponentOf(room, ws);
  rooms.delete(code);                // tear the room down on any leave
  if (opp) {
    opp.ws._roomCode = null;
    send(opp.ws, { type: 'opponentLeft' });
  }
}

/* =============================================================
   WebSocket wiring
   ============================================================= */
const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  // --- Heartbeat: mark the socket alive; each pong refreshes the flag. ---
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'create':  handleCreate(ws, msg.name); break;
      case 'join':    handleJoin(ws, msg.code, msg.name); break;
      case 'quick':   handleQuick(ws, msg.name); break;
      case 'move':    handleMove(ws, msg.index); break;
      case 'rematch': handleRematch(ws); break;
      case 'leave':   leaveCurrentRoom(ws); break;
      default: /* ignore unknown */ break;
    }
  });

  ws.on('close', () => leaveCurrentRoom(ws));
  ws.on('error', () => leaveCurrentRoom(ws));
});

/* =============================================================
   Heartbeat sweep — detects half-open connections (dropped Wi-Fi,
   killed client) that never send a TCP close. Every HEARTBEAT_MS we
   ping all clients; any socket that hasn't answered with a pong since
   the previous sweep is terminated. terminate() fires 'close', which
   runs leaveCurrentRoom() → the room is torn down and the opponent is
   notified, exactly as for a clean disconnect.
   ============================================================= */
const HEARTBEAT_MS = Number(process.env.HEARTBEAT_MS) || 30000;
const heartbeat = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate(); // missed last sweep → dead
    ws.isAlive = false;                               // provisionally dead…
    ws.ping();                                        // …until a pong arrives
  });
}, HEARTBEAT_MS);

wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, () => {
  console.log(`Tic-Tac-Toe server running at http://localhost:${PORT}`);
});
