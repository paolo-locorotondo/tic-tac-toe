/* Verifies the heartbeat detects a half-open connection. We freeze a client by
   pausing its underlying TCP socket, so the ws library stops auto-ponging (as
   if the network dropped without a clean close), then check the server pings,
   times it out, terminates it, and notifies the opponent with opponentLeft.
   Uses a short HEARTBEAT_MS so the sweep fires quickly.
   Spawns its own server; run: node test/heartbeat.js */
'use strict';

const { startServer, stopServer, connect, next, assert } = require('./helpers');
const PORT = 8103;

(async () => {
  const server = await startServer({ port: PORT, heartbeatMs: 300 });
  let code = 0;
  try {
    const a = await connect(PORT); a.sendMsg({ type: 'quick', name: 'A' }); await next(a, 'waiting');
    const b = await connect(PORT); b.sendMsg({ type: 'quick', name: 'B' });
    await next(a, 'start'); await next(b, 'start');
    assert(true, 'A and B paired and in game');

    // Freeze A: pausing the socket stops incoming ping frames from being read,
    // so the ws client never auto-pongs → simulates a half-open connection.
    a._socket.pause();
    console.log('  … A frozen (no more pongs); waiting for the heartbeat sweep…');

    const left = await next(b, 'opponentLeft', 3000);
    assert(!!left, 'B received opponentLeft after A was terminated by the heartbeat');

    console.log(`\n✓ heartbeat: ${assert.count()} assertions passed`);
    b.close();
  } catch (err) {
    console.error('\n✗ heartbeat FAILED:', err.message); code = 1;
  } finally {
    await stopServer(server);
  }
  process.exit(code);
})();
