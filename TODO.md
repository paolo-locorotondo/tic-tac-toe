# TODO — Next Steps

Ideas for extending the Tic-Tac-Toe app beyond the current single-file version.

- [x] **Separate files** — Split the single `index.html` into dedicated `style.css` and `game.js` files.
- [ ] **Larger grids** — Expand the game to a 4x4 or 5x5 grid, with win conditions requiring 4 or 5 in a row.
- [x] **Multiplayer** — Online multiplayer via a Node WebSocket server (`server.js`): room codes + quick match, server-authoritative game state. Run with `npm install && npm start`, then open http://localhost:8000.
  - _Study / deep-dives (understand the mechanism further):_
    - [x] Full sequence diagram of `create → join → move → rematch → leave` — documented in the appendix of `WebSocket.md`.
    - [x] Heartbeat ping/pong to detect and close half-open connections — implemented in `server.js`, verified by `test/heartbeat.js`.
    - [x] Atomicity experiment — insert a fake `await` in a handler and observe how it would break quick match — runnable demo `test/atomicity-demo.js` (`npm run demo:atomicity`).
  - _Future features / evolutions:_
    - [ ] Client-side prediction — mask round-trip latency by optimistically rendering the local move before the server confirms.
    - [ ] Reconnection / game resume — let a dropped player rejoin an in-progress game instead of tearing the room down. Basic resume does NOT need persistence: keep the room in memory + a grace timer + a rejoin token (survives a *connection* drop, not a process restart).
    - [ ] Scaling with Redis + multiple processes — shared state across instances, and the locks/atomic ops that become necessary again once there's more than one event loop.
    - [ ] Data persistence — store durable data (match history, per-player win/loss/draw stats, leaderboard) in a real store (SQLite/Postgres, or Redis with AOF/RDB). Distinct from resume (survives a *connection* drop, in-memory) and from Redis-for-scaling (shared across processes): this is about surviving a *process* restart.
    - [ ] Show the number of online players.
    - [ ] Show open lobbies / players waiting to be matched.
- [ ] **Tournament mode** — Create a tournament mode that tracks multiple games across rounds.
- [ ] **Richer animations** — Add more animations and transitions to improve the user experience.
- [ ] **Optimized AI** — Implement an unbeatable AI using the minimax algorithm with alpha-beta pruning.
