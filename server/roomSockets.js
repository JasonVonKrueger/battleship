'use strict';

const { WebSocketServer, WebSocket } = require('ws');

const SIGN_IN_MS = 5000;
const PING_MS = 20000;

/**
 * Pushes room updates to phones. Sockets are one-way: moves come in over the /api routes.
 * The first message must be { token, code }; it isn't in the URL because URLs end up in logs.
 */
function attachRoomSockets(server, rooms) {
  const wss = new WebSocketServer({ server, path: '/api/socket', maxPayload: 1024 });
  const members = new Map(); // room code -> Set of signed-in sockets

  const inRoom = (code) => members.get(code) ?? new Set();
  const send = (socket, message) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  const broadcast = (room) => {
    for (const socket of inRoom(room.code)) {
      const seat = room.seats.findIndex((s) => s.token === socket.token);
      if (seat !== -1) send(socket, { room: rooms.view(room, seat) });
    }
  };

  rooms.isConnected = (code, token) => [...inRoom(code)].some((s) => s.token === token);
  rooms.on('change', broadcast);

  const presenceChanged = (code) => {
    const room = rooms.store.loadRoom(code);
    if (room) broadcast(room);
  };

  wss.on('connection', (socket) => {
    socket.alive = true;
    socket.on('pong', () => { socket.alive = true; });
    socket.on('error', () => socket.terminate());
    const deadline = setTimeout(() => socket.terminate(), SIGN_IN_MS);

    socket.once('message', (data) => {
      clearTimeout(deadline);
      try {
        const { token, code } = JSON.parse(data);
        rooms.get(token, code); // throws unless they have a seat
        Object.assign(socket, { token, code });
      } catch {
        socket.close(4004, 'No such game');
        return;
      }
      if (!members.has(socket.code)) members.set(socket.code, new Set());
      members.get(socket.code).add(socket);
      presenceChanged(socket.code);
    });

    socket.on('close', () => {
      clearTimeout(deadline);
      if (!socket.code) return;
      const others = inRoom(socket.code);
      others.delete(socket);
      if (others.size === 0) members.delete(socket.code);
      else presenceChanged(socket.code);
    });
  });

  // Drops phones that vanished without closing, and lets phones notice if the server did.
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.alive) {
        socket.terminate();
        continue;
      }
      socket.alive = false;
      socket.ping();
      send(socket, { ping: true });
    }
  }, PING_MS);

  return function close() {
    clearInterval(heartbeat);
    for (const socket of wss.clients) socket.terminate();
    wss.close();
  };
}

module.exports = { attachRoomSockets };
