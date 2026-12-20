'use strict';

/**
 * <start-menu> emits:
 *   "start" with { mode: 'single' | 'two', difficulty, names } to play on this phone
 *   "room" with { name, code } for two phones; an empty code means create a room
 *   "resume" with { online }
 */
class StartMenu extends HTMLElement {
  /** Settings from the previous game, used to prefill the form. */
  settings = { mode: 'single', difficulty: 'medium', names: ['', ''] };

  saved = null; // an unfinished game on this phone, if there is one
  room = null; // code of a two-phone game in progress
  invite = ''; // room code from an invite link
  record = {};

  connectedCallback() {
    this.innerHTML = `
      <div class="menu-board"><battle-board aria-hidden="true" inert reveal></battle-board></div>
      <h1 tabindex="-1">Battleship</h1>
      <button type="button" class="install">Install</button>
      <form class="menu panel">
        <fieldset class="choice">
          <legend>How to play</legend>
          <label><input type="radio" name="mode" value="single"><span>Solo</span></label>
          <label><input type="radio" name="mode" value="two"><span>Pass &amp; play</span></label>
          <label><input type="radio" name="mode" value="online"><span>Two phones</span></label>
        </fieldset>

        <fieldset class="choice" data-for="single">
          <legend>Computer skill</legend>
          <label><input type="radio" name="difficulty" value="easy"><span>Easy</span></label>
          <label><input type="radio" name="difficulty" value="medium"><span>Medium</span></label>
          <label><input type="radio" name="difficulty" value="hard"><span>Hard</span></label>
        </fieldset>
        <p class="hint record" data-for="single"></p>

        <div data-for="two" class="names">
          <label>First player <input name="name0" maxlength="16" placeholder="Player 1" autocomplete="off"></label>
          <label>Second player <input name="name1" maxlength="16" placeholder="Player 2" autocomplete="off"></label>
          <p class="hint">Share one phone and pass it between turns.</p>
        </div>

        <div data-for="online" class="names">
          <label>Your name <input name="name" maxlength="16" placeholder="Name" autocomplete="off"></label>
          <label>Room code <input name="code" maxlength="4" placeholder="Optional" class="code-input"
            autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false"></label>
          <p class="hint">No code? Start a new room.</p>
        </div>

        <div class="row">
          <button type="button" class="primary resume">Resume</button>
          <button class="start"></button>
        </div>
      </form>`;

    const form = this.querySelector('form');
    const { mode, difficulty, names } = this.settings;
    form.elements.mode.value = mode;
    form.elements.difficulty.value = difficulty;
    form.elements.name0.value = names[0];
    form.elements.name1.value = names[1];
    form.elements.name.value = this.settings.onlineName ?? '';
    form.elements.code.value = this.invite;

    const syncMode = () => {
      for (const el of this.querySelectorAll('[data-for]')) {
        el.hidden = el.dataset.for !== form.elements.mode.value;
      }
      this.#showRecord();
      this.#showButtons();
    };
    this.querySelector('.resume').addEventListener('click', () => this.dispatchEvent(new CustomEvent('resume', {
      detail: { online: form.elements.mode.value === 'online' },
    })));
    form.elements.code.addEventListener('input', () => this.#showButtons());
    form.addEventListener('change', syncMode);
    this.querySelector('.install').addEventListener('click', () => Installer.install());
    window.addEventListener('installchange', this.#showInstall);
    this.#showInstall();
    syncMode();
    this.update(this);

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (form.elements.mode.value === 'online') {
        this.dispatchEvent(new CustomEvent('room', {
          detail: { name: form.elements.name.value.trim(), code: this.#code },
        }));
        return;
      }
      this.dispatchEvent(new CustomEvent('start', {
        detail: {
          mode: form.elements.mode.value,
          difficulty: form.elements.difficulty.value,
          names: [form.elements.name0.value.trim(), form.elements.name1.value.trim()],
        },
      }));
    });

    // Decorative board: a game already in progress.
    const board = new Board();
    board.randomize();
    for (let i = 0; i < 34; i++) board.fire(AI.medium(board.publicView()));
    this.querySelector('battle-board').board = board;
  }

  /** Show what the server knows about this player. */
  update({ saved, record, room }) {
    this.saved = saved;
    this.record = record;
    this.room = room;
    this.#showRecord();
    this.#showButtons();
  }

  get #code() {
    return this.querySelector('form').elements.code.value.replace(/[^a-z]/gi, '').toUpperCase();
  }

  #showButtons() {
    const online = this.querySelector('form').elements.mode.value === 'online';
    const joining = online && this.#code !== '';
    // Typing a different code means they want that room, not the old one.
    const canResume = online ? Boolean(this.room) && (!joining || this.#code === this.room) : Boolean(this.saved);
    this.querySelector('.resume').hidden = !canResume;
    const start = this.querySelector('.start');
    start.classList.toggle('primary', !canResume);
    if (joining) start.textContent = 'Join room';
    else if (online) start.textContent = canResume ? 'New room' : 'Create a room';
    else start.textContent = canResume ? 'New game' : 'Place your fleet';
  }

  #showInstall = () => {
    this.querySelector('.install').hidden = !Installer.available;
  };

  disconnectedCallback() {
    window.removeEventListener('installchange', this.#showInstall);
  }

  #showRecord() {
    const totals = this.record[this.querySelector('form').elements.difficulty.value];
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    this.querySelector('.record').textContent = totals
      ? `${count(totals.wins, 'win', 'wins')}, ${count(totals.losses, 'loss', 'losses')}`
        + `${totals.best ? `. Best win: ${totals.best} shots` : ''}`
      : 'No games finished at this level yet';
  }
}

customElements.define('start-menu', StartMenu);
