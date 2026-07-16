# TODO — Next Steps

Ideas for extending the Tic-Tac-Toe app beyond the current single-file version.

- [x] **Separate files** — Split the single `index.html` into dedicated `style.css` and `game.js` files.
- [ ] **Larger grids** — Expand the game to a 4x4 or 5x5 grid, with win conditions requiring 4 or 5 in a row.
- [x] **Multiplayer** — Online multiplayer via a Node WebSocket server (`server.js`): room codes + quick match, server-authoritative game state. Run with `npm install && npm start`, then open http://localhost:8000.
- [ ] **Tournament mode** — Create a tournament mode that tracks multiple games across rounds.
- [ ] **Richer animations** — Add more animations and transitions to improve the user experience.
- [ ] **Optimized AI** — Implement an unbeatable AI using the minimax algorithm with alpha-beta pruning.
