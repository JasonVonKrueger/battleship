'use strict';

/**
 * <ship-placement> lets one player arrange their fleet on `board`.
 * Drag ships from the dock or around the board, or tap a square to drop the selected one.
 * Tapping a placed ship turns it.
 * Emits "placed" when the player confirms, or "quit".
 */
class ShipPlacement extends HTMLElement {
  board = new Board();
  heading = 'Place your fleet';

  #hand = null; // ship being carried: { id, length, horizontal, offset, origin }
  #horizontal = true;
  #hovered = null;
  #drag = null;
  #ignoreClick = false;
  #view;
  #listeners;

  connectedCallback() {
    this.innerHTML = `
      <header><h1 tabindex="-1"></h1>
        <p class="status" role="status"></p>
        <button type="button" class="close-button" data-action="quit" aria-label="Back to menu">${CLOSE_ICON}</button></header>
      <div class="placement">
        <battle-board mode="place" reveal label="Your waters"></battle-board>
        <div class="dock">
          <div class="dock-ships">
            ${FLEET.map(({ id, name, length }) => `
              <button type="button" class="dock-ship" style="flex-grow:${length}" data-ship="${id}" aria-pressed="false">
                <span class="dock-art" style="--length:${length}">${shipSVG(id, length)}</span>
                <span>${name}</span>
              </button>`).join('')}
          </div>
          <div class="row">
            <button type="button" data-action="rotate">Rotate</button>
            <button type="button" data-action="random">Shuffle</button>
            <button type="button" class="primary" data-action="done">Ready</button>
          </div>
        </div>
      </div>
      <div class="ghost" aria-hidden="true" hidden></div>`;
    this.querySelector('h1').textContent = this.heading;
    this.#view = this.querySelector('battle-board');
    this.#view.board = this.board;

    this.#view.addEventListener('cell-hover', (e) => {
      this.#hovered = e.detail.index;
      this.#showPreview();
    });
    this.#view.addEventListener('cell-select', (e) => this.#onCell(e.detail.index));
    this.#view.addEventListener('contextmenu', (e) => { e.preventDefault(); this.#rotate(); });
    this.addEventListener('click', (e) => this.#onButton(e));
    this.addEventListener('pointerdown', (e) => this.#startDrag(e));

    this.#listeners = new AbortController();
    const { signal } = this.#listeners;
    window.addEventListener('pointermove', (e) => this.#moveDrag(e), { signal });
    window.addEventListener('pointerup', (e) => this.#endDrag(e), { signal });
    window.addEventListener('pointercancel', () => this.#cancelDrag(), { signal });
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() === 'r') this.#rotate();
      if (e.key === 'Escape') this.#putBack();
    }, { signal });

    this.#pickUpNext();
  }

  disconnectedCallback() {
    this.#listeners.abort();
  }

  // --- carrying ships ---

  #pickUp(id, offset = 0) {
    this.#returnToOrigin();
    const origin = this.board.ships.get(id) ?? null;
    const { length } = FLEET.find((s) => s.id === id);
    if (origin) this.#horizontal = origin.horizontal;
    this.board.remove(id);
    this.#hand = { id, length, horizontal: this.#horizontal, offset, origin };
    this.#refresh();
  }

  #pickUpNext() {
    this.#hand = null;
    const next = FLEET.find((s) => !this.board.ships.has(s.id));
    if (next) this.#pickUp(next.id);
    else this.#refresh();
  }

  #returnToOrigin() {
    const origin = this.#hand?.origin;
    if (origin) this.board.place(origin.id, origin.row, origin.col, origin.horizontal);
    this.#hand = null;
  }

  #putBack() {
    this.querySelector('.ghost').hidden = true;
    this.#drag = null;
    this.#returnToOrigin();
    this.#refresh();
  }

  #rotate() {
    this.#horizontal = !this.#horizontal;
    if (this.#hand) this.#hand.horizontal = this.#horizontal;
    this.#refresh();
    this.#showPreview();
  }

  /** Where the carried ship would land for a given cell, nudged to stay on the board. */
  #landing(index) {
    const { length, horizontal, offset } = this.#hand;
    let [row, col] = toRowCol(index);
    const clamp = (n) => Math.min(BOARD_SIZE - length, Math.max(0, n - offset));
    if (horizontal) col = clamp(col);
    else row = clamp(row);
    return { ...this.#hand, row, col };
  }

  #drop(index) {
    const { id, row, col, horizontal } = this.#landing(index);
    if (!this.board.place(id, row, col, horizontal)) return false;
    // Wait for the pointer to move before previewing the next ship over this one.
    this.#hovered = null;
    this.#pickUpNext();
    return true;
  }

  #onCell(index) {
    if (this.#ignoreClick) return;
    const ship = this.board.shipAt(index);
    if (ship) this.#turnInPlace(ship, index);
    else if (this.#hand && !this.#drop(index)) this.#say('It doesn’t fit there. Try another spot.');
  }

  /** Turn a placed ship around the tapped cell, sliding it along if that's the only way to fit. */
  #turnInPlace(ship, index) {
    const [row, col] = toRowCol(index);
    const pivot = ship.cells.indexOf(index);
    const offsets = ship.cells.map((_, i) => i).sort((a, b) => Math.abs(a - pivot) - Math.abs(b - pivot));
    const turned = offsets.some((o) => (ship.horizontal
      ? this.board.place(ship.id, row - o, col, false)
      : this.board.place(ship.id, row, col - o, true)));
    this.#refresh();
    if (!turned) this.#say(`No room to turn the ${ship.name} there.`);
  }

  // --- dragging ---

  #startDrag(e) {
    if (e.button !== 0) return;
    const dockShip = e.target.closest('.dock-ship');
    if (dockShip) {
      // Let touch pointers report events outside the button they started on.
      if (dockShip.hasPointerCapture(e.pointerId)) dockShip.releasePointerCapture(e.pointerId);
      this.#drag = {
        id: dockShip.dataset.ship,
        offset: 0,
        // Fingers hide what they touch, so carry the ship a little above.
        lift: e.pointerType === 'touch' ? 56 : 0,
        x: e.clientX, y: e.clientY,
        active: false,
      };
      return;
    }
    const index = this.#view.cellFromPoint(e.clientX, e.clientY);
    const ship = index === null || e.target !== this.#view ? null : this.board.shipAt(index);
    if (ship) {
      this.#drag = { id: ship.id, offset: ship.cells.indexOf(index), lift: 0, x: e.clientX, y: e.clientY, active: false };
    }
  }

  #moveDrag(e) {
    if (!this.#drag) return;
    if (!this.#drag.active) {
      if (Math.hypot(e.clientX - this.#drag.x, e.clientY - this.#drag.y) < 6) return;
      this.#drag.active = true;
      this.#pickUp(this.#drag.id, this.#drag.offset);
    }
    const y = e.clientY - this.#drag.lift;
    this.#hovered = this.#view.cellFromPoint(e.clientX, y);
    this.#showPreview();
    this.#showGhost(e.clientX, y);
  }

  /** The dragged ship while it is not over the board. */
  #showGhost(x, y) {
    const ghost = this.querySelector('.ghost');
    ghost.hidden = this.#hovered !== null;
    if (ghost.hidden) return;
    const { id, length, horizontal, offset } = this.#hand;
    const cell = this.#view.clientWidth / (BOARD_SIZE + 0.5);
    const along = -(offset + 0.5) * cell;
    ghost.style.width = `${cell * (horizontal ? length : 1)}px`;
    ghost.style.height = `${cell * (horizontal ? 1 : length)}px`;
    ghost.style.transform = horizontal
      ? `translate(${x + along}px, ${y - cell / 2}px)`
      : `translate(${x - cell / 2}px, ${y + along}px)`;
    ghost.innerHTML = shipSVG(id, length, horizontal);
  }

  #endDrag(e) {
    const drag = this.#drag;
    this.#drag = null;
    if (!drag?.active) return;
    this.querySelector('.ghost').hidden = true;
    // The browser may send a click after this pointerup; it is part of the drag.
    this.#ignoreClick = true;
    setTimeout(() => { this.#ignoreClick = false; });
    const index = this.#view.cellFromPoint(e.clientX, e.clientY - drag.lift);
    if (index === null || !this.#drop(index)) {
      this.#returnToOrigin();
      this.#pickUpNext();
    }
  }

  #cancelDrag() {
    if (this.#drag?.active) this.#putBack();
    this.#drag = null;
  }

  // --- controls and drawing ---

  #onButton(e) {
    if (this.#ignoreClick) return;
    const dockShip = e.target.closest('.dock-ship');
    if (dockShip) {
      this.#pickUp(dockShip.dataset.ship);
      return;
    }
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (action === 'rotate') this.#rotate();
    if (action === 'random') {
      this.board.randomize();
      this.#hand = null;
      this.#refresh();
    }
    if (action === 'quit') this.dispatchEvent(new CustomEvent('quit'));
    if (action === 'done' && this.board.isReady) this.dispatchEvent(new CustomEvent('placed'));
  }

  #showPreview() {
    if (!this.#hand || this.#hovered === null) {
      this.#view.preview(null);
      return;
    }
    const ship = this.#landing(this.#hovered);
    this.#view.preview(ship, this.board.canPlace(ship.id, ship.row, ship.col, ship.horizontal));
  }

  #say(text) {
    this.querySelector('.status').textContent = text;
  }

  #refresh() {
    this.#view.preview(null);
    this.#view.update();
    for (const button of this.querySelectorAll('.dock-ship')) {
      const { ship } = button.dataset;
      button.classList.toggle('placed', this.board.ships.has(ship));
      button.setAttribute('aria-pressed', String(this.#hand?.id === ship));
    }
    this.querySelector('[data-action="done"]').disabled = !this.board.isReady;
    if (this.#hand) {
      const { name } = FLEET.find((s) => s.id === this.#hand.id);
      this.#say(`Drag or tap to place the ${name}.`);
    } else if (this.board.isReady) {
      this.#say('Drag ships to move them. Tap one to turn it.');
    } else {
      this.#say('Choose a ship to place.');
    }
  }
}

customElements.define('ship-placement', ShipPlacement);
