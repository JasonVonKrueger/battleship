'use strict';

/**
 * <battle-board mode="view | aim | place" reveal compact>
 *
 * Draws a Board. `reveal` shows every ship; otherwise only sunk ones are drawn.
 * `compact` drops the row and column labels. In aim mode a finger can slide to pick a cell.
 * Events: "cell-select" { index } and "cell-hover" { index | null }.
 */
class BattleBoard extends HTMLElement {
  static observedAttributes = ['mode', 'reveal', 'label'];

  #board = null;
  #cells = [];
  #labels = { row: [], col: [] };
  #grid;
  #aimed = null;
  #cursor = 0; // the one cell in the tab order

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML = `
      <style>
        :host { display: block; --gap: 1.5px; --round: 24%; }
        ${SHIP_ART_CSS}
        .grid {
          display: grid; aspect-ratio: 1; position: relative; isolation: isolate; container-type: inline-size;
          grid-template: .5fr repeat(10, minmax(0, 1fr)) / .5fr repeat(10, minmax(0, 1fr));
          user-select: none; -webkit-user-select: none;
        }
        :host(:is([mode="place"], [mode="aim"])) .grid { touch-action: none; }
        :host([compact]) { --gap: .5px; }
        :host([compact]) .grid { grid-template: 0 repeat(10, minmax(0, 1fr)) / 0 repeat(10, minmax(0, 1fr)); }
        :host([compact]) .label { display: none; }

        .label { display: grid; place-items: center; font-size: clamp(11px, 3.2cqi, 15px); font-weight: 600; color: var(--text-soft); }
        .label.on { color: var(--action); font-weight: 800; }

        /* Cells touch each other so there are no dead gaps under a finger; the tile is drawn inset.
           Layers: tile 0, ship 1, mark 2, reticle 3. */
        .cell { all: unset; box-sizing: border-box; position: relative; min-width: 0; min-height: 0; -webkit-tap-highlight-color: transparent; }
        .cell::before {
          content: ""; position: absolute; z-index: 0; inset: var(--gap); border-radius: var(--round);
          background: var(--tile); transition: background-color .15s;
        }
        .cell.sighted::before { background: var(--tile-lit); }
        .cell:focus-visible::before { box-shadow: 0 0 0 3px var(--text); }
        .cell[data-state="miss"]::before { background: var(--tile-spent); }
        .cell::after { position: absolute; z-index: 2; }
        .cell[data-state="miss"]::after { content: ""; inset: 37%; border-radius: 50%; background: var(--text); opacity: .8; }
        .cell:is([data-state="hit"], [data-state="sunk"])::after {
          content: ""; inset: 13%; border-radius: 32%;
          background:
            linear-gradient(45deg, transparent 44%, #fff 44% 56%, transparent 56%) center / 50% 50% no-repeat,
            linear-gradient(-45deg, transparent 44%, #fff 44% 56%, transparent 56%) center / 50% 50% no-repeat, var(--hit);
        }
        .cell.last::before { box-shadow: 0 0 0 2px var(--text); }
        :host([compact]) .cell.last::before { box-shadow: 0 0 0 1px var(--text); }
        .cell.last::after { animation: land .45s cubic-bezier(.2, 1.6, .4, 1); }
        @keyframes land { from { transform: scale(0); } }

        .ship { position: relative; z-index: 1; pointer-events: none; min-width: 0; min-height: 0; }
        .ship svg { position: absolute; inset: 0; }
        .ship.sunk { --hull: var(--wreck); --detail: transparent; }
        .ship.preview { opacity: .75; }
        .ship.preview.bad { --hull: var(--hit); --detail: #ffb3a6; }

        .reticle {
          position: relative; z-index: 3; pointer-events: none; margin: -6%; border: 3px solid var(--action); border-radius: 30%;
          animation: lock .22s ease-out;
        }
        .reticle::after { content: ""; position: absolute; inset: 36%; border-radius: 50%; background: var(--action); }
        @keyframes lock { from { transform: scale(1.7); opacity: 0; } }

        .grid.shake { animation: shake .38s ease-out; }
        @keyframes shake { 20% { translate: -6px 2px; } 40% { translate: 5px -2px; } 60% { translate: -3px 1px; } 80% { translate: 2px 0; } }
        @media (prefers-reduced-motion: reduce) { .cell.last::after, .reticle, .grid.shake { animation: none; } }
      </style>
      <div class="grid" role="group"></div>`;
    this.#grid = this.shadowRoot.querySelector('.grid');
    this.#build();
  }

  #build() {
    for (let i = 0; i < BOARD_SIZE; i++) {
      this.#labels.col.push(this.#addLabel(i + 1, `1 / ${i + 2}`));
      this.#labels.row.push(this.#addLabel(String.fromCharCode(65 + i), `${i + 2} / 1`));
    }
    for (let i = 0; i < BOARD_SIZE ** 2; i++) {
      const [row, col] = toRowCol(i);
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cell';
      cell.dataset.index = i;
      cell.style.gridArea = `${row + 2} / ${col + 2}`;
      this.#cells.push(cell);
      this.#grid.append(cell);
    }
    this.#grid.addEventListener('click', (e) => {
      const index = this.#indexOf(e.target);
      if (index !== null) this.#emit('cell-select', index);
    });
    this.#grid.addEventListener('pointermove', (e) => {
      if (this.mode !== 'aim' || !e.buttons) return;
      const index = this.cellFromPoint(e.clientX, e.clientY);
      if (index !== null && index !== this.#aimed) this.#emit('cell-select', index);
    });
    this.#grid.addEventListener('pointerover', (e) => this.#hover(this.#indexOf(e.target)));
    this.#grid.addEventListener('pointerleave', () => this.#hover(null));
    this.#grid.addEventListener('focusin', (e) => {
      if (e.target.matches(':focus-visible')) this.#hover(this.#indexOf(e.target));
    });
    this.#grid.addEventListener('focusout', () => this.#hover(null));
    this.#grid.addEventListener('keydown', (e) => this.#onKey(e));
  }

  #addLabel(text, area) {
    const el = document.createElement('div');
    el.className = 'label';
    el.textContent = text;
    el.style.gridArea = area;
    el.setAttribute('aria-hidden', 'true');
    this.#grid.append(el);
    return el;
  }

  #indexOf(target) {
    const cell = target?.closest?.('.cell');
    return cell ? Number(cell.dataset.index) : null;
  }

  #emit(type, index) {
    if (this.mode === 'view') return;
    this.dispatchEvent(new CustomEvent(type, { detail: { index } }));
  }

  #hover(index) {
    this.#markLabels(index ?? this.#aimed);
    this.#emit('cell-hover', index);
  }

  #markLabels(index) {
    const [row, col] = index === null || this.mode === 'view' ? [-1, -1] : toRowCol(index);
    this.#labels.row.forEach((el, i) => el.classList.toggle('on', i === row));
    this.#labels.col.forEach((el, i) => el.classList.toggle('on', i === col));
  }

  /** Jolt the board when a shot lands. */
  shake() {
    this.#grid.classList.remove('shake');
    void this.#grid.offsetWidth; // restart the animation
    this.#grid.classList.add('shake');
  }

  /** Put the reticle on a cell and light its row and column, or clear both with null. */
  aim(index) {
    this.#aimed = index;
    this.#grid.querySelector('.reticle')?.remove();
    this.#markLabels(index);
    const [row, col] = index === null ? [-1, -1] : toRowCol(index);
    this.#cells.forEach((cell, i) => {
      const [r, c] = toRowCol(i);
      cell.classList.toggle('sighted', r === row || c === col);
    });
    if (index === null) return;
    const el = document.createElement('div');
    el.className = 'reticle';
    el.style.gridArea = `${row + 2} / ${col + 2}`;
    this.#grid.append(el);
  }

  #onKey(e) {
    const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    const index = this.#indexOf(e.target);
    if (!step || index === null) return;
    e.preventDefault();
    const [row, col] = toRowCol(index);
    const clamp = (n) => Math.min(BOARD_SIZE - 1, Math.max(0, n));
    this.#cursor = toIndex(clamp(row + step[0]), clamp(col + step[1]));
    this.#updateTabOrder();
    this.#cells[this.#cursor].focus();
  }

  #updateTabOrder() {
    this.#cells.forEach((cell, i) => {
      cell.tabIndex = this.mode !== 'view' && i === this.#cursor ? 0 : -1;
    });
  }

  get mode() { return this.getAttribute('mode') || 'view'; }
  set mode(value) { if (value !== this.mode) this.setAttribute('mode', value); }

  set board(board) {
    this.#board = board;
    this.update();
  }

  attributeChangedCallback() { this.update(); }

  /** Cell index under a viewport point, or null. Used while dragging. */
  cellFromPoint(x, y) {
    return this.#indexOf(this.shadowRoot.elementFromPoint(x, y));
  }

  /** Redraw from the Board. `last` is the index of the newest shot, if any. */
  update(last = null) {
    this.#grid.setAttribute('aria-label', this.getAttribute('label') || 'Board');
    this.#updateTabOrder();
    if (!this.#board) return;
    const board = this.#board;
    const reveal = this.hasAttribute('reveal');

    this.#cells.forEach((cell, i) => {
      const state = board.stateAt(i);
      const ship = reveal || state === 'sunk' ? board.shipAt(i) : null;
      cell.dataset.state = state;
      cell.classList.toggle('has-ship', Boolean(ship));
      cell.classList.toggle('last', i === last);
      const parts = [cellName(i)];
      if (state !== 'unknown') parts.push(state);
      if (ship) parts.push(ship.name);
      cell.setAttribute('aria-label', parts.join(', '));
      cell.setAttribute('aria-disabled', String(this.mode === 'view' || (this.mode === 'aim' && state !== 'unknown')));
    });

    this.#grid.querySelectorAll('.ship:not(.preview)').forEach((el) => el.remove());
    for (const ship of board.ships.values()) {
      const sunk = board.isSunk(ship);
      if (reveal || sunk) this.#drawShip(ship, sunk ? 'sunk' : '');
    }
  }

  #drawShip({ id, length, row, col, horizontal }, className) {
    const el = document.createElement('div');
    el.className = `ship ${className}`;
    el.style.gridArea = horizontal
      ? `${row + 2} / ${col + 2} / span 1 / span ${length}`
      : `${row + 2} / ${col + 2} / span ${length} / span 1`;
    el.innerHTML = shipSVG(id, length, horizontal);
    this.#grid.append(el);
  }

  /** Show a ghost ship, or clear it with null. */
  preview(ship, valid = true) {
    this.#grid.querySelector('.preview')?.remove();
    if (ship) this.#drawShip(ship, valid ? 'preview' : 'preview bad');
  }
}

customElements.define('battle-board', BattleBoard);
