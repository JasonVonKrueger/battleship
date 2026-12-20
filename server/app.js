'use strict';

const http = require('node:http');
const path = require('node:path');
const express = require('express');
const { parseGame, InvalidGameError } = require('./gameRecord');
const { Rooms } = require('./rooms');
const { attachRoomSockets } = require('./roomSockets');

const TOKEN = /^[0-9a-f]{32}$/;
const GAME_ID = /^[0-9a-f]{32}$/;

function createApp(store, rooms) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.get('/health', (_req, res) => res.json({ ok: true }));

  // There are no accounts. Each browser makes up a random token and only ever sees its own games.
  const api = express.Router();
  api.use((req, res, next) => {
    const token = (req.get('authorization') || '').replace(/^Bearer /, '');
    if (!TOKEN.test(token)) return res.status(401).json({ error: 'Missing or invalid player token.' });
    res.set('Cache-Control', 'no-store');
    req.player = token;
    return next();
  });
  api.use(express.json({ limit: '16kb' }));

  /** Everything the start menu needs. */
  api.get('/me', (req, res) => {
    res.json({
      saved: store.unfinishedGame(req.player),
      record: store.record(req.player),
      room: store.activeRooms(req.player)[0]?.code ?? null,
    });
  });

  api.put('/games/:id', (req, res) => {
    if (!GAME_ID.test(req.params.id)) throw new InvalidGameError('Invalid game id.');
    const game = parseGame(req.params.id, req.body);
    if (!store.save(req.player, game)) return res.status(409).json({ error: 'That game cannot be changed.' });
    return res.json({ ok: true });
  });

  // Two-phone games. Every move answers with the room as this player sees it.
  const code = (req) => req.params.code.toUpperCase();
  api.post('/rooms', (req, res) => res.json(rooms.create(req.player, req.body?.name)));
  api.post('/rooms/:code/join', (req, res) => res.json(rooms.join(req.player, code(req), req.body?.name)));
  api.post('/rooms/:code/open', (req, res) => res.json(rooms.get(req.player, code(req))));
  api.post('/rooms/:code/fleet', (req, res) => res.json(rooms.placeFleet(req.player, code(req), req.body?.ships)));
  api.post('/rooms/:code/fire', (req, res) => res.json(rooms.fire(req.player, code(req), req.body?.index)));
  api.post('/rooms/:code/rematch', (req, res) => res.json(rooms.rematch(req.player, code(req))));

  app.use('/api', api);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use((error, _req, res, _next) => {
    const status = error instanceof InvalidGameError ? 400 : error.status || 500;
    if (status >= 500) console.error(error);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong.' : error.message });
  });
  return app;
}

/** The whole server, ready to listen(). Call server.stop(done) to disconnect everyone and close it. */
function createServer(store) {
  const rooms = new Rooms(store);
  const server = http.createServer(createApp(store, rooms));
  const closeSockets = attachRoomSockets(server, rooms);
  server.stop = (done) => {
    closeSockets();
    server.close(done);
    server.closeIdleConnections();
  };
  return server;
}

module.exports = { createServer };
