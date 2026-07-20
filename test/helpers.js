/* Shared helpers for the test scripts.
   - startServer/stopServer: spawn a dedicated server.js instance on a test
     port (and optional short heartbeat), so each test is self-contained and
     never touches a dev server running on 8000.
   - connect/next/wait: minimal WebSocket client utilities.
   - assert: tiny assertion with a running pass counter.
   Requires the project's `ws` dependency (resolved from ../node_modules).   */
'use strict';

const { spawn } = require('child_process');
const path = require('path');
const WebSocket = require('ws');

const SERVER = path.join(__dirname, '..', 'server.js');

// Spawn server.js on `port`; resolve once it prints its "running at" banner.
function startServer({ port, heartbeatMs } = {}) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, PORT: String(port) };
    if (heartbeatMs) env.HEARTBEAT_MS = String(heartbeatMs);
    const proc = spawn(process.execPath, [SERVER], { env });
    let out = '';
    const timer = setTimeout(() => reject(new Error('server did not start:\n' + out)), 5000);
    proc.stdout.on('data', (d) => {
      out += d.toString();
      if (out.includes('running at')) { clearTimeout(timer); resolve(proc); }
    });
    proc.stderr.on('data', (d) => { out += d.toString(); });
    proc.on('error', reject);
  });
}

function stopServer(proc) {
  return new Promise((resolve) => {
    if (!proc || proc.exitCode !== null) return resolve();
    proc.on('exit', () => resolve());
    proc.kill();
  });
}

// Open a WebSocket client that queues incoming messages in `ws.inbox`.
function connect(port) {
  const ws = new WebSocket(`ws://localhost:${port}`);
  ws.inbox = [];
  ws.on('message', (d) => ws.inbox.push(JSON.parse(d)));
  ws.sendMsg = (m) => ws.send(JSON.stringify(m));
  return new Promise((resolve, reject) => {
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Resolve with the first queued message of `type`, or throw on timeout.
async function next(ws, type, timeout = 2000) {
  const start = Date.now();
  for (;;) {
    const i = ws.inbox.findIndex((m) => m.type === type);
    if (i >= 0) return ws.inbox.splice(i, 1)[0];
    if (Date.now() - start > timeout) throw new Error(`timeout waiting for '${type}'`);
    await wait(20);
  }
}

let count = 0;
function assert(cond, msg) {
  if (!cond) throw new Error('assertion failed: ' + msg);
  count++;
  console.log('  ✓ ' + msg);
}
assert.count = () => count;

module.exports = { startServer, stopServer, connect, next, wait, assert };
