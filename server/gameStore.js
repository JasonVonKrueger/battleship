'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const SCHEMA_VERSION = 2; // 2 added rooms
const STALE_ROOM_MS = 7 * 24 * 60 * 60 * 1000;

// Each game is one JSON document, plus the few columns needed to find it and total up results.
class GameStore {
  constructor(filename) {
    try {
      if (filename !== ':memory:') fs.mkdirSync(path.dirname(filename), { recursive: true });
      this.db = new Database(filename);
    } catch (error) {
      throw new Error(
        `Cannot open the game database at ${filename} (${error.code || error.message}). `
        + 'Set DATABASE_PATH to a file on a writable, persistent disk.',
        { cause: error },
      );
    }
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');

    const version = this.db.pragma('user_version', { simple: true });
    if (version > SCHEMA_VERSION) {
      throw new Error(`The database is version ${version}, newer than this server understands (${SCHEMA_VERSION}).`);
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS games (
        id           TEXT PRIMARY KEY,
        player       TEXT NOT NULL,
        mode         TEXT NOT NULL,
        difficulty   TEXT NOT NULL,
        status       TEXT NOT NULL CHECK (status IN ('playing', 'finished', 'abandoned')),
        winner       INTEGER,
        winner_shots INTEGER,
        shots        INTEGER NOT NULL,
        data         TEXT NOT NULL,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS games_by_player ON games (player, status, updated_at);
      CREATE TABLE IF NOT EXISTS rooms (
        code       TEXT PRIMARY KEY,
        phase      TEXT NOT NULL,
        host       TEXT NOT NULL,
        guest      TEXT,
        data       TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    this.db.pragma(`user_version = ${SCHEMA_VERSION}`);

    this.statements = {
      find: this.db.prepare('SELECT player, status, shots FROM games WHERE id = ?'),
      abandonOthers: this.db.prepare(`
        UPDATE games SET status = 'abandoned' WHERE player = ? AND status = 'playing' AND id <> ?`),
      upsert: this.db.prepare(`
        INSERT INTO games (id, player, mode, difficulty, status, winner, winner_shots, shots, data, created_at, updated_at)
        VALUES (@id, @player, @mode, @difficulty, @status, @winner, @winnerShots, @shots, @data, @now, @now)
        ON CONFLICT(id) DO UPDATE SET status = excluded.status, winner = excluded.winner,
          winner_shots = excluded.winner_shots, shots = excluded.shots, data = excluded.data,
          updated_at = excluded.updated_at`),
      unfinished: this.db.prepare(`
        SELECT data FROM games WHERE player = ? AND status = 'playing' ORDER BY updated_at DESC LIMIT 1`),
      record: this.db.prepare(`
        SELECT difficulty, SUM(winner = 0) AS wins, SUM(winner = 1) AS losses,
          MIN(CASE WHEN winner = 0 THEN winner_shots END) AS best
        FROM games WHERE player = ? AND mode = 'single' AND status = 'finished' GROUP BY difficulty`),
      loadRoom: this.db.prepare('SELECT data FROM rooms WHERE code = ?'),
      saveRoom: this.db.prepare(`
        INSERT INTO rooms (code, phase, host, guest, data, updated_at)
        VALUES (@code, @phase, @host, @guest, @data, @now)
        ON CONFLICT(code) DO UPDATE SET phase = excluded.phase, guest = excluded.guest,
          data = excluded.data, updated_at = excluded.updated_at`),
      activeRooms: this.db.prepare(`
        SELECT data FROM rooms WHERE (host = @token OR guest = @token) AND phase IN ('lobby', 'placing', 'aim')
        ORDER BY updated_at DESC`),
      deleteStaleRooms: this.db.prepare('DELETE FROM rooms WHERE updated_at < ?'),
    };
    this.save = this.db.transaction(this.save.bind(this));
  }

  /**
   * Returns false if the game belongs to someone else or is already over.
   * A save older than the stored one (a late retry) is accepted but changes nothing.
   */
  save(player, game) {
    const existing = this.statements.find.get(game.id);
    if (existing) {
      if (existing.player !== player) return false;
      if (existing.shots > game.shots) return true;
      if (existing.status === 'finished') return game.finished;
      if (existing.status === 'abandoned' && !game.finished) return false;
    } else {
      this.statements.abandonOthers.run(player, game.id);
    }
    this.statements.upsert.run({
      id: game.id,
      player,
      mode: game.mode,
      difficulty: game.difficulty,
      status: game.finished ? 'finished' : 'playing',
      winner: game.winner,
      winnerShots: game.winnerShots,
      shots: game.shots,
      data: JSON.stringify(game.document),
      now: Date.now(),
    });
    return true;
  }

  unfinishedGame(player) {
    const row = this.statements.unfinished.get(player);
    return row ? JSON.parse(row.data) : null;
  }

  /** Results against the computer: { easy: { wins, losses, best }, ... }, played levels only. */
  record(player) {
    return Object.fromEntries(this.statements.record.all(player)
      .map(({ difficulty, ...totals }) => [difficulty, totals]));
  }

  loadRoom(code) {
    const row = this.statements.loadRoom.get(code);
    return row ? JSON.parse(row.data) : null;
  }

  saveRoom(room) {
    this.statements.saveRoom.run({
      code: room.code,
      phase: room.phase,
      host: room.seats[0].token,
      guest: room.seats[1]?.token ?? null,
      data: JSON.stringify(room),
      now: Date.now(),
    });
  }

  /** Rooms this player could go back to, newest first. */
  activeRooms(token) {
    return this.statements.activeRooms.all({ token }).map((row) => JSON.parse(row.data));
  }

  deleteStaleRooms() {
    this.statements.deleteStaleRooms.run(Date.now() - STALE_ROOM_MS);
  }

  close() {
    this.db.close();
  }
}

module.exports = { GameStore };
