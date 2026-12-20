'use strict';

const RoomApi = {
  /** POST to /api/rooms. Throws an Error whose message can be shown to the player. */
  async call(path, body = {}) {
    let response;
    try {
      response = await GameSaves.request(`rooms${path}`, { method: 'POST', body: JSON.stringify(body) });
    } catch {
      throw new Error('Can’t reach the server. Check your connection.');
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Something went wrong. Try again.');
    return result;
  },
  create: (name) => RoomApi.call('', { name }),
  join: (code, name) => RoomApi.call(`/${encodeURIComponent(code)}/join`, { name }),
  open: (code) => RoomApi.call(`/${code}/open`),
};

/**
 * One player's side of a two-phone game. The server decides everything; this shows the latest
 * state it sent and passes moves back.
 *
 * `host` provides showScreen(tag, props, events), setTheme(seat) and exit().
 */
class OnlineGame {
  static SILENCE = 45000; // the server says something at least every 20 seconds

  #host;
  #state = null;
  #screen = null;
  #screenKey = null;
  #socket = null;
  #retry = null;
  #watchdog = null;
  #attempts = 0;
  #busy = false;
  #closed = false;
  #onWake = () => {
    if (document.hidden) return;
    if (this.#socket?.readyState !== WebSocket.OPEN) this.#connect();
    // A phone coming back from sleep can hold a dead socket that still looks open.
    RoomApi.open(this.#state.code).then((state) => this.#receive(state), () => {});
  };

  constructor(host, state) {
    this.#host = host;
    this.#receive(state);
    this.#connect();
    document.addEventListener('visibilitychange', this.#onWake);
    window.addEventListener('online', this.#onWake);
  }

  close() {
    this.#closed = true;
    clearTimeout(this.#retry);
    clearTimeout(this.#watchdog);
    this.#socket?.close();
    document.removeEventListener('visibilitychange', this.#onWake);
    window.removeEventListener('online', this.#onWake);
  }

  // --- connection ---

  #connect() {
    if (this.#closed) return;
    clearTimeout(this.#retry);
    const old = this.#socket;
    const socket = new WebSocket(new URL('api/socket', document.baseURI).href.replace(/^http/, 'ws'));
    this.#socket = socket;
    old?.close();

    const listen = () => {
      clearTimeout(this.#watchdog);
      this.#watchdog = setTimeout(() => this.#connect(), OnlineGame.SILENCE);
    };
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ token: GameSaves.token, code: this.#state.code }));
      listen();
    });
    socket.addEventListener('message', (e) => {
      if (socket !== this.#socket || this.#closed) return;
      listen();
      const { room } = JSON.parse(e.data);
      if (!room) return;
      this.#attempts = 0;
      this.#receive(room);
    });
    socket.addEventListener('close', (e) => {
      if (socket !== this.#socket || this.#closed) return;
      if (e.code === 4004) {
        this.#leave('That game is no longer available.');
        return;
      }
      this.#render();
      this.#attempts += 1;
      this.#retry = setTimeout(() => this.#connect(), Math.min(10000, 500 * 2 ** this.#attempts));
    });
  }

  #leave(message) {
    if (this.#closed) return;
    this.#host.exit();
    if (message) showToast(message);
  }

  #receive(state) {
    if (this.#closed || state.rev < (this.#state?.rev ?? 0)) return;
    const before = this.#state;
    this.#state = state;
    if (state.phase === 'abandoned') {
      this.#leave(`${state.opponent?.name ?? 'The other player'} left the game.`);
      return;
    }
    this.#render(before);
  }

  /** Send a move. One at a time, so a double tap can't send two. */
  async #send(action, body) {
    if (this.#busy) return;
    this.#busy = true;
    this.#render();
    try {
      const state = await RoomApi.call(`/${this.#state.code}/${action}`, body);
      this.#busy = false;
      this.#receive(state);
      // If the other player has already replied, this answer is old news and was skipped above,
      // but the button still has to stop saying "Sending…".
      if (!this.#closed) this.#render();
    } catch (error) {
      this.#busy = false;
      if (this.#closed) return;
      showToast(error.message);
      // The move may have arrived even though the reply didn't, so ask where things stand.
      RoomApi.open(this.#state.code).then((state) => this.#receive(state), () => this.#render());
    }
  }

  // --- screens ---

  #render(before = null) {
    const { phase, me, opponent, code, round, seat } = this.#state;
    this.#host.setTheme(seat);
    const quit = () => this.#leave();

    if (phase === 'lobby') {
      this.#show('lobby', 'room-lobby', {
        heading: 'Your room code',
        message: 'Waiting for the other player. They choose “Two phones” and enter this code.',
        code,
      }, { quit });
    } else if (phase === 'placing' && !me.board) {
      const board = new Board();
      this.#show(`place-${round}`, 'ship-placement', { board }, {
        quit,
        placed: () => this.#send('fleet', { ships: board.toJSON().ships }),
      });
    } else if (phase === 'placing') {
      this.#show(`wait-${round}`, 'room-lobby', {
        heading: 'Fleet ready',
        message: `Waiting for ${opponent.name} to place theirs.`,
      }, { quit });
    } else {
      this.#show(`battle-${round}`, 'battle-view', {}, {
        quit,
        fire: (e) => this.#send('fire', { index: e.detail.index }),
        rematch: () => this.#send('rematch'),
      });
      this.#showBattle(before);
    }
  }

  /** Swap screens only when the stage of the game changes, so updates don't undo what you're doing. */
  #show(key, tag, props, events) {
    if (key === this.#screenKey) return;
    this.#screenKey = key;
    this.#screen = this.#host.showScreen(tag, props, events);
  }

  #showBattle(before) {
    const { phase, myTurn, won, me, opponent } = this.#state;
    const mine = Board.fromJSON(me.board);
    const theirs = Board.fromPublicJSON(opponent.board);
    const over = phase === 'over';

    // Anything new since the last update?
    const grew = (now, then) => then && now.shots.length > then.shots.length;
    let jolt = null;
    if (before && grew(opponent.board, before.opponent?.board)) jolt = ['target', theirs.lastShot.result];
    else if (before && grew(me.board, before.me.board)) jolt = ['own', mine.lastShot.result];
    if (jolt) buzz(jolt[1]);

    let headline = 'Your turn';
    if (over) headline = won ? 'You win!' : `${opponent.name} wins`;
    else if (!myTurn) headline = theirs.lastShot ? shotHeadline(theirs.lastShot) : `${opponent.name}’s turn`;

    let ownReport = over ? statsText(opponent.name, mine, false) : shotText(opponent.name, mine.lastShot, false);
    if (over && opponent.rematch && !me.rematch) ownReport = `${opponent.name} wants to play again.`;

    this.#screen.show({
      headline,
      phase: over ? 'over' : (myTurn && 'aim') || 'waiting',
      action: this.#action(),
      jolt: jolt && jolt[1] !== 'miss' ? jolt[0] : null,
      target: {
        title: `${opponent.name}’s waters`,
        board: theirs,
        report: over ? statsText('', theirs, true) : shotText('', theirs.lastShot, true),
        last: theirs.lastShot?.index ?? null,
      },
      own: { title: 'Your fleet', board: mine, report: ownReport, last: mine.lastShot?.index ?? null },
    });
  }

  /** Label for the main button when the player can't press it, or null to let the screen decide. */
  #action() {
    const { phase, myTurn, me, opponent } = this.#state;
    if (this.#busy) return 'Sending…';
    const waiting = phase === 'over' ? me.rematch : !myTurn;
    if (!waiting) return null;
    if (this.#socket && this.#socket.readyState > WebSocket.OPEN) return 'Reconnecting…';
    if (!opponent.connected) return `${opponent.name} is offline`;
    return phase === 'over' ? `Waiting for ${opponent.name}` : `${opponent.name}’s turn`;
  }
}
