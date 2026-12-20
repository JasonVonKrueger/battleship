'use strict';

/**
 * Keeps games in the server's database.
 *
 * A save goes into localStorage first and is removed once the server has it, so playing
 * offline (or losing signal mid-game) loses nothing: unsent games go up at the next chance.
 */
const GameSaves = {
  KEYS: { token: 'battleship.token', pending: 'battleship.pending', cache: 'battleship.cache' },
  RETRY_AFTER: 15000,
  TIMEOUT: 8000,
  sending: null,
  retryTimer: null,

  read(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  },

  write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Storage is full or blocked. The game still plays; it just can't be saved offline.
    }
  },

  /** 32 random hex digits. crypto.randomUUID() isn't available over plain http. */
  newId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  },

  get token() {
    let token = this.read(this.KEYS.token, null);
    if (!token) {
      token = this.newId();
      this.write(this.KEYS.token, token);
    }
    return token;
  },

  /** Last known { saved, record, room }, available straight away. */
  get cached() {
    return this.read(this.KEYS.cache, { saved: null, record: {}, room: null });
  },

  /** Remember the two-phone game being played. */
  setRoom(room) {
    this.write(this.KEYS.cache, { ...this.cached, room });
  },

  request(path, options = {}) {
    return fetch(`api/${path}`, {
      ...options,
      signal: AbortSignal.timeout(this.TIMEOUT), // a stalled request must not block later saves
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
    });
  },

  save(game) {
    const pending = this.read(this.KEYS.pending, []).filter((g) => g.id !== game.id);
    this.write(this.KEYS.pending, [...pending, game]);
    this.write(this.KEYS.cache, { ...this.cached, saved: game.phase === 'over' ? null : game });
    this.send();
  },

  /** Send unsent games, oldest first and one at a time. Resolves true once none are left. */
  send() {
    clearTimeout(this.retryTimer);
    this.sending ??= this.sendAll().then((done) => {
      this.sending = null;
      if (!done && location.protocol.startsWith('http')) {
        this.retryTimer = setTimeout(() => this.send(), this.RETRY_AFTER);
      }
      return done;
    });
    return this.sending;
  },

  async sendAll() {
    if (!location.protocol.startsWith('http')) return false;
    for (;;) {
      const [game] = this.read(this.KEYS.pending, []);
      if (!game) return true;
      const body = JSON.stringify(game);
      try {
        const response = await this.request(`games/${game.id}`, { method: 'PUT', body });
        // A 4xx means the server will never accept it, so don't retry forever.
        if (!response.ok && response.status < 500) console.warn('Game not saved:', await response.text());
        else if (!response.ok) return false;
      } catch {
        return false; // offline or timed out
      }
      // Keep it if a newer version of the same game was queued meanwhile.
      this.write(this.KEYS.pending, this.read(this.KEYS.pending, []).filter((g) => JSON.stringify(g) !== body));
    }
  },

  /** Fresh { saved, record, room } from the server, or the cached copy when it can't be reached. */
  async load() {
    if (await this.send()) {
      try {
        const response = await this.request('me');
        if (response.ok) {
          const state = await response.json();
          // Skip it if a save started while this was loading; the cache is newer.
          if (!this.read(this.KEYS.pending, []).length) this.write(this.KEYS.cache, state);
        }
      } catch {
        // offline
      }
    }
    return this.cached;
  },
};

window.addEventListener('online', () => GameSaves.send());
document.addEventListener('visibilitychange', () => GameSaves.send());
