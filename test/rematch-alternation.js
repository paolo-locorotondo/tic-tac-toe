/* Focused test: the rematch alternates who moves first, while marks stay
   fixed (X keeps being X). game 1 → X starts; rematch 1 → O; rematch 2 → X.
   Spawns its own server; run: node test/rematch-alternation.js */
'use strict';

const { startServer, stopServer, connect, next, wait, assert } = require('./helpers');
const PORT = 8102;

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
    const a = await connect(PORT); a.sendMsg({ type: 'create', name: 'A' });
    const w = await next(a, 'waiting');
    const b = await connect(PORT); b.sendMsg({ type: 'join', code: w.code, name: 'B' });
    const sa = await next(a, 'start'), sb = await next(b, 'start');
    a._mark = sa.yourMark; b._mark = sb.yourMark;
    assert(sa.state.current === 'X', 'game 1 starts with X');

    await starterWins(a, b, 'X'); await wait(100); a.inbox.length = 0; b.inbox.length = 0;
    a.sendMsg({ type: 'rematch' }); b.sendMsg({ type: 'rematch' });
    const r1 = await next(a, 'start');
    assert(r1.state.current === 'O', 'after 1st rematch, O starts');
    assert(a._mark === sa.yourMark && b._mark === sb.yourMark, 'marks unchanged after rematch');

    await starterWins(a, b, 'O'); await wait(100); a.inbox.length = 0; b.inbox.length = 0;
    a.sendMsg({ type: 'rematch' }); b.sendMsg({ type: 'rematch' });
    const r2 = await next(a, 'start');
    assert(r2.state.current === 'X', 'after 2nd rematch, X starts again (alternates)');

    console.log(`\n✓ rematch-alternation: ${assert.count()} assertions passed`);
    a.close(); b.close();
  } catch (err) {
    console.error('\n✗ rematch-alternation FAILED:', err.message); code = 1;
  } finally {
    await stopServer(server);
  }
  process.exit(code);
})();
