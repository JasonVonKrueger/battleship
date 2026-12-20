'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../server/app');
const { GameStore } = require('../server/gameStore');
const { Board } = require('../public/js/engine');

const ALICE = 'a'.repeat(32);
const BOB = 'b'.repeat(32);
const gameId = (n) => String(n).padStart(32, '0');

/** A game after `mine` shots by player 0 and `theirs` by player 1. 'all' sinks the fleet. */
function makeGame({ mine = 0, theirs = 0, difficulty = 'medium', mode = 'single' } = {}) {
  const fireAt = (board, count) => {
    const ships = [...board.ships.values()].flatMap((s) => s.cells);
    const water = Array.from({ length: 100 }, (_, i) => i).filter((i) => !ships.includes(i));
    for (const i of count === 'all' ? ships : water.slice(0, count)) board.fire(i);
  };
  const boards = [new Board(), new Board()];
  boards.forEach((b) => b.randomize());
  fireAt(boards[1], mine);
  fireAt(boards[0], theirs);
  const over = boards.some((b) => b.allSunk);
  return { mode, difficulty, names: ['', ''], current: 0, phase: over ? 'over' : 'aim', boards: boards.map((b) => b.toJSON()) };
}

async function withServer(filename, run) {
  const store = new GameStore(filename);
  const server = createServer(store).listen(0, '127.0.0.1');
  await new Promise((resolve) => { server.once('listening', resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (player, method, url, body) => {
    const response = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(player && { Authorization: `Bearer ${player}` }) },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  try {
    return await run({
      base,
      call,
      put: (player, n, game) => call(player, 'PUT', `/api/games/${gameId(n)}`, game),
      me: async (player) => (await call(player, 'GET', '/api/me')).body,
    });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => { server.stop(resolve); });
    store.close();
  }
}

test('an unfinished game survives a server restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'battleship-'));
  const file = path.join(dir, 'nested', 'test.db');
  try {
    const game = makeGame({ mine: 3, theirs: 2 });
    await withServer(file, ({ put }) => put(ALICE, 1, game));
    await withServer(file, async ({ me }) => {
      assert.deepEqual((await me(ALICE)).saved, { id: gameId(1), ...game });
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('players only see and change their own games', () => withServer(':memory:', async ({ put, me, call }) => {
  await put(ALICE, 1, makeGame());
  assert.equal((await me(BOB)).saved, null);
  assert.equal((await put(BOB, 1, makeGame({ mine: 5 }))).status, 409);
  assert.equal((await call(null, 'GET', '/api/me')).status, 401);
}));

test('the record counts finished solo games per level', () => withServer(':memory:', async ({ put, me }) => {
  await put(ALICE, 1, makeGame({ mine: 'all', theirs: 4 }));
  await put(ALICE, 2, makeGame({ mine: 9, theirs: 'all' }));
  await put(ALICE, 3, makeGame({ mine: 'all', difficulty: 'hard' }));
  await put(ALICE, 4, makeGame({ mine: 'all', mode: 'two' }));
  await put(ALICE, 5, makeGame({ mine: 1 }));
  assert.deepEqual((await me(ALICE)).record, {
    medium: { wins: 1, losses: 1, best: 17 },
    hard: { wins: 1, losses: 0, best: 17 },
  });
}));

test('late saves cannot undo newer ones or reopen a finished game', () => withServer(':memory:', async ({ put, me }) => {
  const newer = makeGame({ mine: 6, theirs: 5 });
  await put(ALICE, 1, newer);
  assert.equal((await put(ALICE, 1, makeGame({ mine: 1 }))).status, 200);
  assert.deepEqual((await me(ALICE)).saved.boards, newer.boards);
  await put(ALICE, 1, makeGame({ mine: 'all', theirs: 16 }));
  assert.equal((await put(ALICE, 1, makeGame({ mine: 40, theirs: 40 }))).status, 409);
  assert.equal((await me(ALICE)).saved, null);
}));

test('starting a new game replaces the unfinished one', () => withServer(':memory:', async ({ put, me }) => {
  await put(ALICE, 1, makeGame({ mine: 2 }));
  await put(ALICE, 2, makeGame());
  assert.equal((await me(ALICE)).saved.id, gameId(2));
  assert.equal((await put(ALICE, 1, makeGame({ mine: 3 }))).status, 409);
}));

test('games that break the rules are refused', () => withServer(':memory:', async ({ put }) => {
  const broken = {
    'false win': (g) => { g.phase = 'over'; },
    'repeated shot': (g) => { g.boards[0].shots = [4, 4]; },
    'shot off the board': (g) => { g.boards[0].shots = [100]; },
    'missing ship': (g) => { g.boards[1].ships.pop(); },
    'overlapping ships': (g) => { g.boards[1].ships.forEach((s) => Object.assign(s, { row: 0, col: 0 })); },
    'no boards': (g) => { delete g.boards; },
    'null board': (g) => { g.boards[0] = null; },
    'long name': (g) => { g.names[0] = 'x'.repeat(17); },
    'unknown mode': (g) => { g.mode = 'three'; },
  };
  for (const [name, breakIt] of Object.entries(broken)) {
    const game = makeGame();
    breakIt(game);
    assert.equal((await put(ALICE, 1, game)).status, 400, name);
  }
}));

test('the database file is not served', () => withServer(':memory:', async ({ call }) => {
  for (const url of ['/data/battleship.db', '/server.js', '/package.json', '/..%2fserver.js']) {
    assert.notEqual((await call(null, 'GET', url)).status, 200, url);
  }
  assert.equal((await call(null, 'GET', '/')).status, 200);
}));
