/* EDUCATIONAL DEMO — not a pass/fail test.
   ------------------------------------------------------------------
   Shows WHY every message handler in server.js must stay synchronous.
   An `await` inserted in the middle of the quick-match critical section
   turns an atomic read-modify-write into a race: two near-simultaneous
   "quick" requests can both read a stale value and clobber each other,
   leaving a player orphaned and no room created.

   Run:  node test/atomicity-demo.js   (no server needed)
   See also §6 of ../WebSocket.md.
   ------------------------------------------------------------------ */
'use strict';

// Shared state, mirroring `waiting` / `rooms` in the real server.
let waiting = null;
let rooms = [];

// SYNCHRONOUS (like the real server): no await → the whole "read waiting →
// decide → write waiting" section runs to completion, atomic vs other handlers.
function quickSync(id) {
  if (waiting !== null && waiting !== id) {
    const other = waiting;
    waiting = null;              // consume the slot
    rooms.push([other, id]);     // pair them
  } else {
    waiting = id;                // become the waiter
  }
}

// BROKEN: an await between reading and writing `waiting` opens a window in
// which another "handler" can run, so the write is based on a stale read.
const tick = () => new Promise((r) => setImmediate(r)); // simulates awaited I/O
async function quickBad(id) {
  const seen = waiting;          // (1) READ shared state
  await tick();                  // (2) YIELD — another handler can run here
  if (seen !== null && seen !== id) {
    waiting = null;
    rooms.push([seen, id]);
  } else {
    waiting = id;                // (3) WRITE based on a now-stale read
  }
}

async function run(fn, label) {
  waiting = null; rooms = [];
  // Two "quick" requests arriving effectively at the same time.
  await Promise.all([fn('P1'), fn('P2')]);
  console.log(`${label}  → rooms: ${rooms.length} ${JSON.stringify(rooms)}   leftover waiting: ${waiting}`);
}

(async () => {
  await run(quickSync, 'SYNC  (real server)');
  await run(quickBad,  'ASYNC (with await) ');
  console.log('\nExpected: SYNC makes 1 room [P1,P2]; ASYNC makes 0 rooms and orphans a player (waiting stuck on P2).');
})();
