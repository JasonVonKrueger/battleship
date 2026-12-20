'use strict';

/** <battleship-game> owns the game state and switches between screens. */
class BattleshipGame extends HTMLElement {
  #settings = { mode: 'single', difficulty: 'medium', names: ['', ''] };
  #gameId = null;
  #players = []; // { name, board }
  #current = 0;
  #phase = 'menu'; // 'aim' | 'waiting' | 'turn-over' | 'over'
  #timer = null;
  #battle = null;
  #online = null; // the OnlineGame while playing on two phones

  static COMPUTER_DELAY = 1200;

  connectedCallback() {
    // An invite link (?room=ABCD) opens the menu with the code filled in.
    const invite = new URLSearchParams(location.search).get('room') ?? '';
    if (invite) history.replaceState(null, '', location.pathname);
    if (invite || GameSaves.cached.room) this.#settings.mode = 'online';
    this.#showMenu(false, invite.slice(0, 4).toUpperCase());
  }

  disconnectedCallback() {
    clearTimeout(this.#timer);
    this.#online?.close();
  }

  get #single() { return this.#settings.mode === 'single'; }

  /** Create a screen element, configure it, then swap it in. */
  #showScreen(tag, props, events, focusHeading = true) {
    clearTimeout(this.#timer);
    const screen = Object.assign(document.createElement(tag), props);
    for (const [type, handler] of Object.entries(events)) screen.addEventListener(type, handler);
    this.replaceChildren(screen);
    window.scrollTo(0, 0);
    if (focusHeading) screen.querySelector('h1').focus({ preventScroll: true });
    return screen;
  }

  // --- setup ---

  #showMenu(focusHeading = false, invite = '') {
    this.#phase = 'menu';
    this.#online?.close();
    this.#online = null;
    this.#setTheme(0);
    const menu = this.#showScreen('start-menu', { settings: this.#settings, invite, ...GameSaves.cached }, {
      start: (e) => {
        this.#settings = { ...this.#settings, ...e.detail };
        this.#newGame();
      },
      room: ({ detail: { name, code } }) => {
        Object.assign(this.#settings, { mode: 'online', onlineName: name });
        this.#goOnline(menu, code ? RoomApi.join(code, name) : RoomApi.create(name));
      },
      resume: (e) => {
        if (e.detail.online) this.#goOnline(menu, RoomApi.open(GameSaves.cached.room));
        else this.#resume(GameSaves.cached.saved);
      },
    }, focusHeading);
    GameSaves.load().then((state) => menu.update(state));
  }

  async #goOnline(menu, request) {
    menu.inert = true; // no second tap while this is on its way
    let state;
    try {
      state = await request;
    } catch (error) {
      menu.inert = false;
      showToast(error.message);
      GameSaves.load().then((latest) => menu.update(latest));
      return;
    }
    GameSaves.setRoom(state.code);
    this.#online = new OnlineGame({
      showScreen: (...args) => this.#showScreen(...args),
      setTheme: (seat) => this.#setTheme(seat),
      exit: () => this.#showMenu(true),
    }, state);
  }

  /** Each player gets their own colour, so it's obvious whose turn it is. */
  #setTheme(player) {
    document.documentElement.dataset.player = player;
    const page = getComputedStyle(document.documentElement).getPropertyValue('--page').trim();
    document.querySelector('meta[name="theme-color"]').content = page;
  }

  #playerNames() {
    return this.#single
      ? ['You', 'Computer']
      : this.#settings.names.map((name, i) => name || `Player ${i + 1}`);
  }

  // --- saving ---

  #save() {
    const { mode, difficulty, names } = this.#settings;
    GameSaves.save({
      id: this.#gameId,
      mode,
      difficulty,
      names,
      current: this.#current,
      phase: this.#phase,
      boards: this.#players.map(({ board }) => board.toJSON()),
    });
  }

  #resume({ id, mode, difficulty, names, current, phase, boards }) {
    this.#gameId = id;
    Object.assign(this.#settings, { mode, difficulty, names });
    this.#players = this.#playerNames().map((name, i) => ({ name, board: Board.fromJSON(boards[i]) }));
    this.#current = current;
    if (this.#single) {
      this.#startTurn(phase);
    } else if (phase === 'turn-over') {
      this.#endTurn(); // they had already seen their shot land
    } else {
      this.#pass(current, 'Your game is right where you left it.', () => this.#startTurn());
    }
  }

  // --- new game ---

  #newGame() {
    const names = this.#playerNames();
    this.#gameId = GameSaves.newId();
    this.#players = names.map((name) => ({ name, board: new Board() }));
    this.#current = 0;
    this.#placeFleet(0);
  }

  #placeFleet(index) {
    const { name, board } = this.#players[index];
    this.#setTheme(index);
    this.#showScreen('ship-placement', {
      board,
      heading: this.#single ? 'Place your fleet' : `${name}, place your fleet`,
    }, {
      quit: () => this.#showMenu(true),
      placed: () => {
        if (this.#single) {
          this.#players[1].board.randomize();
          this.#startTurn();
        } else if (index === 0) {
          this.#pass(1, 'Your fleet is hidden. Now it’s their turn to place ships.', () => this.#placeFleet(1));
        } else {
          this.#pass(0, 'Both fleets are ready. You fire first.', () => this.#startTurn());
        }
      },
    });
  }

  #pass(index, message, next) {
    this.#setTheme(index);
    this.#showScreen('pass-screen', { player: this.#players[index].name, message }, { continue: next });
  }

  // --- battle ---

  #startTurn(phase = 'aim') {
    this.#phase = phase;
    this.#battle = this.#showScreen('battle-view', {}, {
      fire: (e) => this.#playerFires(e.detail.index),
      'end-turn': () => this.#endTurn(),
      rematch: () => this.#newGame(),
      quit: () => this.#showMenu(true),
    });
    if (phase === 'waiting') this.#queueComputer();
    this.#save();
    this.#draw();
  }

  /** The current player shoots. Returns false if that cell was already used. */
  #shoot(index) {
    const target = this.#players[1 - this.#current];
    const shot = target.board.fire(index);
    if (!shot) return false;
    buzz(shot.result);
    if (target.board.allSunk) this.#phase = 'over';
    return true;
  }

  #playerFires(index) {
    if (this.#phase !== 'aim' || !this.#shoot(index)) return;
    if (this.#phase !== 'over') {
      this.#phase = this.#single ? 'waiting' : 'turn-over';
      if (this.#single) {
        this.#queueComputer();
      }
    }
    this.#save();
    this.#draw(this.#lastShotBy(this.#current).result === 'miss' ? null : 'target');
  }

  #queueComputer() {
    this.#timer = setTimeout(() => this.#computerFires(), BattleshipGame.COMPUTER_DELAY);
  }

  /** The newest shot fired by a player. */
  #lastShotBy(player) {
    return this.#players[1 - player].board.lastShot;
  }

  #computerFires() {
    this.#current = 1;
    this.#shoot(AI.chooseShot(this.#players[0].board.publicView(), this.#settings.difficulty));
    if (this.#phase !== 'over') {
      this.#current = 0;
      this.#phase = 'aim';
    }
    this.#save();
    this.#draw(this.#lastShotBy(1).result === 'miss' ? null : 'own');
  }

  #endTurn() {
    this.#current = 1 - this.#current;
    this.#pass(this.#current, 'No peeking until they have the phone.', () => this.#startTurn());
  }

  // --- drawing ---

  #draw(jolt = null) {
    // In single player the human always sees their own side, even when the computer wins.
    const viewer = this.#single ? 0 : this.#current;
    const me = this.#players[viewer];
    const them = this.#players[1 - viewer];
    const over = this.#phase === 'over';
    const side = (title, board, shooter, isViewer) => ({
      title,
      board,
      report: over ? statsText(shooter.name, board, isViewer) : shotText(shooter.name, board.lastShot, isViewer),
      last: board.lastShot?.index ?? null,
    });

    this.#battle.show({
      headline: this.#headline(),
      phase: this.#phase,
      jolt,
      target: side(this.#single ? 'Enemy waters' : `${them.name}’s waters`, them.board, me, true),
      own: side('Your fleet', me.board, them, false),
    });
  }

  #headline() {
    const { name } = this.#players[this.#current];
    const lastShot = this.#lastShotBy(this.#current);
    switch (this.#phase) {
      case 'aim': return this.#single ? 'Your turn' : `${name}’s turn`;
      case 'waiting':
      case 'turn-over': return shotHeadline(lastShot);
      default:
        if (!this.#single) return `${name} wins!`;
        return this.#current === 0 ? 'You win!' : 'Your fleet is sunk';
    }
  }
}

customElements.define('battleship-game', BattleshipGame);
