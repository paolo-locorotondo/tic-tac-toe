/* End-to-end protocol suite: room create/join, quick match, authoritative
   turn validation, win detection + scores, rematch (with alternation),
   opponent-left, and the invalid-code error path.
   Spawns its own server on a test port; run: node test/e2e.js */
'use strict';

const { startServer, stopServer, connect, next, wait, assert } = require('./helpers');
const PORT = 8101;

// Whoever starts wins the top row: starter plays 0,1,2 and the other 3,4.
async function starterWins(a, b, starterMark) {
  const s = a._mark === starterMark ? a : b;
  const t = s === a ? b : a;
  for (const [w, i] of [[s, 0], [t, 3], [s, 1], [t, 4], [s, 2]]) {
    w.sendMsg({ type: 'move', index: i });
    await wait(50);
  }
}

(async () => {
  const server = await startServer({ port: PORT });
  let code = 0;
  try {
    console.log('room code create + join');
    const a = await connect(PORT); a.sendMsg({ type: 'create', name: 'Alice' });
    const w = await next(a, 'waiting');
    assert(/^\d{4}$/.test(w.code), `creator gets a 4-digit code (${w.code})`);
    const b = await connect(PORT); b.sendMsg({ type: 'join', code: w.code, name: 'Bob' });
    const sa = await next(a, 'start'), sb = await next(b, 'start');
    a._mark = sa.yourMark; b._mark = sb.yourMark;
    assert(sa.yourMark === 'X' && sb.yourMark === 'O', 'creator = X, joiner = O');
    assert(sa.opponentName === 'Bob' && sb.opponentName === 'Alice', 'names exchanged');
    assert(sa.state.current === 'X', 'X starts the first game');

    console.log('authoritative validation');
    b.sendMsg({ type: 'move', index: 0 }); await wait(150);
    assert(b.inbox.filter((m) => m.type === 'update').length === 0, 'out-of-turn move ignored');
    await starterWins(a, b, 'X');
    const u = a.inbox.filter((m) => m.type === 'update').pop();
    assert(u.state.over && JSON.stringify(u.state.winningLine) === '[0,1,2]', 'X wins the top row');
    assert(u.state.scores.X === 1 && u.state.scores.O === 0, 'X score incremented');
    b.inbox.length = 0; b.sendMsg({ type: 'move', index: 5 }); await wait(150);
    assert(b.inbox.filter((m) => m.type === 'update').length === 0, 'move after game-over ignored');

    console.log('rematch');
    a.sendMsg({ type: 'rematch' });
    assert(!!await next(b, 'rematchOffered'), 'opponent notified of rematch offer');
    b.sendMsg({ type: 'rematch' });
    const r = await next(a, 'start');
    assert(r.state.board.every((c) => c === ''), 'board reset on rematch');
    assert(r.state.current === 'O', 'starting player alternates → O');
    assert(r.state.scores.X === 1, 'room scores persist across rematch');
    a.close(); b.close(); await wait(100);

    console.log('quick match');
    const c = await connect(PORT); c.sendMsg({ type: 'quick', name: 'Cara' });
    assert((await next(c, 'waiting')).code === null, 'first quick player waits (code null)');
    const d = await connect(PORT); d.sendMsg({ type: 'quick', name: 'Dan' });
    const sc = await next(c, 'start'), sd = await next(d, 'start');
    assert(sc.yourMark === 'X' && sd.yourMark === 'O', 'quick pair assigned X/O');

    console.log('opponent leaves');
    c.close();
    assert(!!await next(d, 'opponentLeft'), 'remaining player notified opponentLeft');
    d.close();

    console.log('invalid code');
    const e = await connect(PORT); e.sendMsg({ type: 'join', code: '0000', name: 'Eve' });
    assert(/no room/i.test((await next(e, 'error')).message), 'error on unknown room code');
    e.close();

    console.log(`\n✓ e2e: ${assert.count()} assertions passed`);
  } catch (err) {
    console.error('\n✗ e2e FAILED:', err.message); code = 1;
  } finally {
    await stopServer(server);
  }
  process.exit(code);
})();
