'use strict';

/**
 * <battle-view> shows the enemy board large and your own fleet small.
 * Firing takes two steps, aim then Fire, because squares are smaller than a fingertip.
 * Events: "fire" { index }, "end-turn", "rematch", "quit".
 */
class BattleView extends HTMLElement {
  // Ignore the action button briefly after it changes, so a double tap can't end the turn.
  static TAP_GUARD = 600;

  #state = null;
  #aimed = null;
  #shownAt = 0;

  connectedCallback() {
    this.innerHTML = `
      <header>
        <h1 tabindex="-1" role="status"></h1>
        <button type="button" class="quit close-button"></button>
      </header>
      <p class="report target-report" aria-live="polite"></p>
      <battle-board class="target"></battle-board>
      <fleet-status class="target-fleet"></fleet-status>
      <div class="own panel">
        <div class="mini">
          <battle-board compact reveal inert></battle-board>
          <button type="button" class="enlarge" aria-label="Enlarge your fleet"></button>
        </div>
        <p class="report own-report" aria-live="polite"></p>
        <button type="button" class="primary action"></button>
      </div>
      <dialog class="panel" aria-label="Your fleet">
        <h2>Your fleet</h2>
        <battle-board reveal></battle-board>
        <fleet-status></fleet-status>
        <button type="button" class="close">Close</button>
      </dialog>`;

    this.querySelector('.target').addEventListener('cell-select', (e) => this.#aim(e.detail.index));
    this.querySelector('.action').addEventListener('click', () => this.#act());
    this.querySelector('.quit').addEventListener('click', () => this.dispatchEvent(new CustomEvent('quit')));

    const dialog = this.querySelector('dialog');
    this.querySelector('.enlarge').addEventListener('click', () => dialog.showModal());
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog || e.target.matches('.close')) dialog.close();
    });
  }

  #aim(index) {
    const { phase, target } = this.#state;
    if (phase !== 'aim' || target.board.shots.has(index)) return;
    this.#aimed = index;
    this.#updateAim();
  }

  #updateAim() {
    this.querySelector('.target').aim(this.#aimed);
    const button = this.querySelector('.action');
    const aiming = this.#aimed === null ? 'Take aim' : `Fire at ${cellName(this.#aimed)}`;
    button.textContent = {
      aim: aiming,
      waiting: 'Incoming…',
      'turn-over': 'End turn',
      over: 'Play again',
    }[this.#state.phase];
    if (this.#state.action) button.textContent = this.#state.action;
    button.disabled = Boolean(this.#state.action) || this.#state.phase === 'waiting' || (this.#state.phase === 'aim' && this.#aimed === null);
  }

  #act() {
    const { phase } = this.#state;
    if (phase === 'aim') {
      if (this.#aimed !== null) this.dispatchEvent(new CustomEvent('fire', { detail: { index: this.#aimed } }));
      return;
    }
    if (performance.now() - this.#shownAt < BattleView.TAP_GUARD) return;
    this.dispatchEvent(new CustomEvent(phase === 'over' ? 'rematch' : 'end-turn'));
  }

  #updateQuit() {
    const button = this.querySelector('.quit');
    if (this.#state.phase === 'over') {
      button.textContent = 'Menu';
      button.removeAttribute('aria-label');
    } else {
      button.innerHTML = CLOSE_ICON;
      button.setAttribute('aria-label', 'Save and leave');
    }
  }

  /**
   * state: { headline, phase: 'aim' | 'waiting' | 'turn-over' | 'over',
   *          action: text for the main button when it can't be pressed, or null,
   *          jolt: 'target' | 'own' | null, the board that was just hit,
   *          target: { title, board, report, last }, own: { ...same } }
   */
  show(state) {
    if (state.phase !== this.#state?.phase) this.#shownAt = performance.now();
    this.#state = state;
    const { target, own, phase } = state;
    // Keep the player's aim through updates that don't affect it.
    if (phase !== 'aim' || target.board.shots.has(this.#aimed)) this.#aimed = null;
    const setText = (selector, text) => {
      const el = this.querySelector(selector);
      if (el.textContent !== text) el.textContent = text;
    };
    setText('h1', state.headline);
    setText('.target-report', target.report);
    setText('.own-report', own.report);
    this.#updateQuit();

    const targetView = this.querySelector('.target');
    targetView.setAttribute('label', target.title);
    targetView.toggleAttribute('reveal', phase === 'over');
    targetView.mode = phase === 'aim' ? 'aim' : 'view';
    targetView.board = target.board;
    targetView.update(target.last);
    this.querySelector('.target-fleet').update(target.board);

    for (const view of this.querySelectorAll('.mini battle-board, dialog battle-board')) {
      view.setAttribute('label', own.title);
      view.board = own.board;
      view.update(own.last);
    }
    this.querySelector('dialog fleet-status').update(own.board);
    this.#updateAim();
    if (state.jolt === 'target') targetView.shake();
    if (state.jolt === 'own') this.querySelector('.mini battle-board').shake();
  }
}

customElements.define('battle-view', BattleView);
