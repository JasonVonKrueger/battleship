'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { WebSocket } = require('ws');
const { createServer } = require('../server/app');
const { GameStore } = require('../server/gameStore');
const { Board } = require('../public/js/engine');

const [ANA, BO, CY] = ['a', 'b', 'c'].map((c) => c.repeat(32));

async function withServer(run) {
  const store = new GameStore(':memory:');
  const server = createServer(store).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const post = async (token, path, body = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/rooms${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    return { status: response.status, ...(await response.json()) };
  };
  const connect = (token, code) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/socket`);
    socket.on('open', () => socket.send(JSON.stringify({ token, code })));
    const seen = [];
    const waiting = [];
    socket.on('message', (data) => {
      const { room } = JSON.parse(data);
      if (!room) return;
      seen.push(room);
      for (const w of [...waiting]) if (w.test(room)) { waiting.splice(waiting.indexOf(w), 1); w.resolve(room); }
    });
    /** Resolves with the first update, past or future, that passes. */
    socket.until = (check) => new Promise((resolve) => {
      const found = seen.find(check);
      if (found) resolve(found); else waiting.push({ test: check, resolve });
    });
    return socket;
  };
  try {
    await run({ post, connect });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => { server.stop(resolve); });
    store.close();
  }
}

const fleet = () => { const b = new Board(); b.randomize(); return b; };
const cells = (board) => [...board.ships.values()].flatMap((s) => s.cells);
const water = (board) => Array.from({ length: 100 }, (_, i) => i).filter((i) => !cells(board).includes(i));

/** A room with both fleets placed, Ana to fire. */
async function startedRoom(post) {
  const { code } = await post(ANA, '', { name: 'Ana' });
  await post(BO, `/${code}/join`, { name: 'Bo' });
  const boards = { ana: fleet(), bo: fleet() };
  await post(ANA, `/${code}/fleet`, { ships: boards.ana.toJSON().ships });
  await post(BO, `/${code}/fleet`, { ships: boards.bo.toJSON().ships });
  return { code, boards };
}

test('joining works in either case, once, and only for two players', () => withServer(async ({ post }) => {
  const { code, phase } = await post(ANA, '', { name: '  Ana  ' });
  assert.match(code, /^[A-Z]{4}$/);
  assert.equal(phase, 'lobby');
  const joined = await post(BO, `/${code.toLowerCase()}/join`, { name: '' });
  assert.equal(joined.phase, 'placing');
  assert.equal(joined.opponent.name, 'Ana');
  assert.equal(joined.me.name, 'Player 2');
  assert.equal((await post(BO, `/${code}/join`)).seat, 1);
  assert.equal((await post(CY, `/${code}/join`)).status, 409);
  assert.equal((await post(CY, '/ZZZZ/join')).status, 404);
  assert.equal((await post(CY, `/${code}/open`)).status, 404);
}));

test('a player is never sent the positions of ships still afloat', () => withServer(async ({ post }) => {
  const { code, boards } = await startedRoom(post);
  const destroyer = boards.bo.ships.get('destroyer').cells;
  const anaMisses = water(boards.ana);
  let view = await post(ANA, `/${code}/fire`, { index: destroyer[0] });
  assert.deepEqual(view.opponent.board, { ships: [], shots: [[destroyer[0], 'hit']] });
  assert.ok(!JSON.stringify(view).includes(ANA) && !JSON.stringify(view).includes(BO), 'no tokens');
  await post(BO, `/${code}/fire`, { index: anaMisses[0] });
  view = await post(ANA, `/${code}/fire`, { index: destroyer[1] });
  assert.deepEqual(view.opponent.board.ships.map((s) => s.id), ['destroyer']);
}));

test('turns, repeat shots and bad squares are enforced', () => withServer(async ({ post }) => {
  const { code, boards } = await startedRoom(post);
  const [a, b] = water(boards.bo);
  const [c] = water(boards.ana);
  assert.equal((await post(BO, `/${code}/fire`, { index: c })).status, 409);
  for (const index of [-1, 100, 1.5, '3', null]) {
    assert.equal((await post(ANA, `/${code}/fire`, { index })).status, 400);
  }
  assert.equal((await post(ANA, `/${code}/fire`, { index: a })).myTurn, false);
  assert.equal((await post(ANA, `/${code}/fire`, { index: b })).status, 409);
  await post(BO, `/${code}/fire`, { index: c });
  assert.equal((await post(ANA, `/${code}/fire`, { index: a })).status, 409);
  assert.equal((await post(ANA, `/${code}/fleet`, { ships: fleet().toJSON().ships })).status, 409);
}));

test('a full game ends, reveals both fleets, and a rematch needs both players', () => withServer(async ({ post }) => {
  const { code, boards } = await startedRoom(post);
  const misses = water(boards.ana);
  let view;
  for (const [i, index] of cells(boards.bo).entries()) {
    view = await post(ANA, `/${code}/fire`, { index });
    if (i < 16) await post(BO, `/${code}/fire`, { index: misses[i] });
  }
  assert.equal(view.phase, 'over');
  assert.equal(view.won, true);
  const loser = await post(BO, `/${code}/open`);
  assert.equal(loser.won, false);
  assert.equal(loser.opponent.board.ships.length, 5);

  assert.equal((await post(ANA, `/${code}/rematch`)).phase, 'over');
  assert.equal((await post(ANA, `/${code}/rematch`)).phase, 'over');
  const again = await post(BO, `/${code}/rematch`);
  assert.deepEqual([again.phase, again.round, again.me.board], ['placing', 2, null]);
  await post(ANA, `/${code}/fleet`, { ships: fleet().toJSON().ships });
  assert.equal((await post(BO, `/${code}/fleet`, { ships: fleet().toJSON().ships })).myTurn, true, 'Bo goes first');
}));

test('the other phone is told about moves, presence and leaving', () => withServer(async ({ post, connect }) => {
  const { code, boards } = await startedRoom(post);
  const ana = connect(ANA, code);
  await ana.until((r) => !r.opponent.connected);
  const bo = connect(BO, code);
  await ana.until((r) => r.opponent.connected);
  const [index] = cells(boards.bo);
  await post(ANA, `/${code}/fire`, { index });
  const seen = await bo.until((r) => r.myTurn);
  assert.deepEqual(seen.me.board.shots, [index]);
  bo.close();
  await ana.until((r) => r.rev === seen.rev && !r.opponent.connected);
  await post(BO, '', { name: 'Bo' }); // starts another room
  await ana.until((r) => r.phase === 'abandoned');
}));

test('a stranger cannot listen in on a room', () => withServer(async ({ post, connect }) => {
  const { code } = await startedRoom(post);
  const [closeCode] = await once(connect(CY, code), 'close');
  assert.equal(closeCode, 4004);
}));
