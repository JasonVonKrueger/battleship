'use strict';

const { EventEmitter } = require('node:events');
const { randomInt } = require('node:crypto');
const { Board } = require('../public/js/engine');

const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I, L or O: easy to misread
const CODE_LENGTH = 4;
const MAX_NAME = 16;

/** An error whose message is meant for the player. */
class RoomError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Two-phone games. The server holds the whole game and each player is sent only what they may see.
 *
 * A room: { code, rev, round, phase, current, winner, seats: [{ token, name, board, rematch }] }
 * Phases: lobby -> placing -> aim -> over (-> placing again for a rematch), or abandoned.
 *
 * Emits "change" with the room after every save. SQLite calls are synchronous, so two
 * requests can't interleave; this relies on there being a single server process.
 */
class Rooms extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    /** Replaced by the socket layer, which knows who is connected. */
    this.isConnected = () => false;
  }

  create(token, name) {
    this.store.deleteStaleRooms();
    this.#leaveOthers(token);
    let code;
    do {
      code = Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
    } while (this.store.loadRoom(code));
    const room = {
      code,
      rev: 0,
      round: 1,
      phase: 'lobby',
      current: 0,
      winner: null,
      seats: [this.#seat(token, name, 'Player 1')],
    };
    return this.#save(room, 0);
  }

  join(token, code, name) {
    const room = this.store.loadRoom(code);
    if (!room || room.phase === 'abandoned') throw new RoomError(404, 'No room with that code. Check it and try again.');
    const seat = room.seats.findIndex((s) => s.token === token);
    if (seat !== -1) return this.view(room, seat);
    if (room.seats.length === 2) throw new RoomError(409, 'That room already has two players.');
    this.#leaveOthers(token);
    room.seats.push(this.#seat(token, name, 'Player 2'));
    room.phase = 'placing';
    return this.#save(room, 1);
  }

  get(token, code) {
    const { room, seat } = this.#find(token, code);
    return this.view(room, seat);
  }

  placeFleet(token, code, ships) {
    const { room, seat } = this.#find(token, code);
    if (room.phase !== 'placing' || room.seats[seat].board) throw new RoomError(409, 'Your fleet is already placed.');
    try {
      room.seats[seat].board = Board.fromJSON({ ships, shots: [] }).toJSON();
    } catch {
      throw new RoomError(400, 'That fleet isn’t placed correctly.');
    }
    if (room.seats.every((s) => s.board)) {
      room.phase = 'aim';
      room.current = (room.round - 1) % 2; // take turns going first
    }
    return this.#save(room, seat);
  }

  fire(token, code, index) {
    const { room, seat } = this.#find(token, code);
    if (room.phase !== 'aim' || room.current !== seat) throw new RoomError(409, 'It’s not your turn.');
    if (!Number.isInteger(index) || index < 0 || index > 99) throw new RoomError(400, 'That square isn’t on the board.');
    const target = room.seats[1 - seat];
    const board = Board.fromJSON(target.board);
    if (!board.fire(index)) throw new RoomError(409, 'You already fired there.');
    target.board = board.toJSON();
    if (board.allSunk) {
      room.phase = 'over';
      room.winner = seat;
    } else {
      room.current = 1 - seat;
    }
    return this.#save(room, seat);
  }

  /** Starts another round once both players ask for one. */
  rematch(token, code) {
    const { room, seat } = this.#find(token, code);
    if (room.phase !== 'over') throw new RoomError(409, 'This game isn’t over yet.');
    room.seats[seat].rematch = true;
    if (room.seats.every((s) => s.rematch)) {
      room.phase = 'placing';
      room.round += 1;
      room.winner = null;
      for (const s of room.seats) Object.assign(s, { board: null, rematch: false });
    }
    return this.#save(room, seat);
  }

  /** The room as one player may see it. The other fleet stays hidden until the game is over. */
  view(room, seat) {
    const me = room.seats[seat];
    const other = room.seats[1 - seat];
    const theirs = other?.board && Board.fromJSON(other.board);
    return {
      code: room.code,
      rev: room.rev,
      round: room.round,
      phase: room.phase,
      seat,
      myTurn: room.phase === 'aim' && room.current === seat,
      won: room.winner === null ? null : room.winner === seat,
      me: { name: me.name, rematch: me.rematch, board: me.board },
      opponent: other ? {
        name: other.name,
        rematch: other.rematch,
        ready: Boolean(other.board),
        connected: this.isConnected(room.code, other.token),
        board: theirs && (room.phase === 'aim' || room.phase === 'over')
          ? theirs.toPublicJSON(room.phase === 'over')
          : null,
      } : null,
    };
  }

  #seat(token, name, fallback) {
    const clean = typeof name === 'string' ? name.trim().slice(0, MAX_NAME) : '';
    return { token, name: clean || fallback, board: null, rematch: false };
  }

  #find(token, code) {
    const room = this.store.loadRoom(code);
    const seat = room ? room.seats.findIndex((s) => s.token === token) : -1;
    // Same answer either way, so codes can't be probed.
    if (seat === -1) throw new RoomError(404, 'That game is no longer available.');
    return { room, seat };
  }

  #save(room, seat) {
    room.rev += 1;
    this.store.saveRoom(room);
    this.emit('change', room);
    return this.view(room, seat);
  }

  /** A player is in one room at a time, so starting another gives up the last one. */
  #leaveOthers(token) {
    for (const room of this.store.activeRooms(token)) {
      const seat = room.seats.findIndex((s) => s.token === token);
      room.phase = 'abandoned';
      this.#save(room, seat);
    }
  }
}

module.exports = { Rooms, RoomError };
