'use strict';

/** <fleet-status> lists a Board's ships and crosses out the sunk ones. */
class FleetStatus extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML = `
      <style>
        ${SHIP_ART_CSS}
        :host { display: block; container-type: inline-size; }
        ul { list-style: none; margin: 0; padding: 0; display: flex; justify-content: space-between; }
        li { display: grid; gap: 1px; font-size: clamp(11px, 3.7cqi, 15px); line-height: 1.2; }
        .art { height: min(4.3cqi, 18px); width: calc(var(--length) * min(4.3cqi, 18px)); }
        li { font-weight: 600; }
        .sunk { --hull: var(--hit); --detail: transparent; color: var(--text-soft); text-decoration: line-through; }
        .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
      </style>
      <ul></ul>`;
  }

  update(board) {
    this.shadowRoot.querySelector('ul').innerHTML = FLEET.map(({ id, name, length }) => {
      const ship = board.ships.get(id); // missing if an opponent's ship is still hidden
      const sunk = Boolean(ship) && board.isSunk(ship);
      return `<li class="${sunk ? 'sunk' : ''}">
        <div class="art" style="--length:${length}">${shipSVG(id, length)}</div>
        <span>${name}<span class="sr">${sunk ? ', sunk' : ', afloat'}</span></span></li>`;
    }).join('');
  }
}

customElements.define('fleet-status', FleetStatus);
