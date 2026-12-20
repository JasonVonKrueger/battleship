'use strict';

// Game rules only: no DOM access in this file. The server loads it too, to check saved games.

const BOARD_SIZE = 10;

const FLEET = Object.freeze([
  { id: 'carrier', name: 'Carrier', length: 5 },
  { id: 'battleship', name: 'Battleship', length: 4 },
  { id: 'cruiser', name: 'Cruiser', length: 3 },
  { id: 'submarine', name: 'Submarine', length: 3 },
  { id: 'destroyer', name: 'Destroyer', length: 2 },
]);

const toIndex = (row, col) => row * BOARD_SIZE + col;
const toRowCol = (index) => [Math.floor(index / BOARD_SIZE), index % BOARD_SIZE];

/** 0 -> "A1", 13 -> "B4" */
function cellName(index) {
  const [row, col] = toRowCol(index);
  return String.fromCharCode(65 + row) + (col + 1);
}

/** Cell indexes covered by a ship, or null if it would leave the board. */
function shipCells(row, col, length, horizontal) {
  const endRow = horizontal ? row : row + length - 1;
  const endCol = horizontal ? col + length - 1 : col;
  if (row < 0 || col < 0 || endRow >= BOARD_SIZE || endCol >= BOARD_SIZE) return null;
  return Array.from({ length }, (_, i) =>
    horizontal ? toIndex(row, col + i) : toIndex(row + i, col));
}

class Board {
  constructor() {
    this.ships = new Map(); // id -> { id, name, length, row, col, horizontal, cells }
    this.shots = new Map(); // index -> 'hit' | 'miss'
  }

  shipAt(index) {
    for (const ship of this.ships.values()) {
      if (ship.cells.includes(index)) return ship;
    }
    return null;
  }

  canPlace(id, row, col, horizontal) {
    const { length } = FLEET.find((s) => s.id === id);
    const cells = shipCells(row, col, length, horizontal);
    return cells !== null && cells.every((c) => {
      const other = this.shipAt(c);
      return !other || other.id === id;
    });
  }

  place(id, row, col, horizontal) {
    if (!this.canPlace(id, row, col, horizontal)) return false;
    const spec = FLEET.find((s) => s.id === id);
    const cells = shipCells(row, col, spec.length, horizontal);
    this.ships.set(id, { ...spec, row, col, horizontal, cells });
    return true;
  }

  remove(id) {
    this.ships.delete(id);
  }

  clear() {
    this.ships.clear();
  }

  randomize() {
    this.clear();
    for (const { id } of FLEET) {
      let placed = false;
      while (!placed) {
        placed = this.place(
          id,
          Math.floor(Math.random() * BOARD_SIZE),
          Math.floor(Math.random() * BOARD_SIZE),
          Math.random() < 0.5,
        );
      }
    }
  }

  get isReady() {
    return this.ships.size === FLEET.length;
  }

  isSunk(ship) {
    return ship.cells.every((c) => this.shots.get(c) === 'hit');
  }

  get allSunk() {
    return this.isReady && [...this.ships.values()].every((s) => this.isSunk(s));
  }

  /** Returns { index, result: 'miss' | 'hit' | 'sunk', ship } or null for a repeat shot. */
  fire(index) {
    if (this.shots.has(index)) return null;
    const ship = this.shipAt(index);
    this.shots.set(index, ship ? 'hit' : 'miss');
    if (!ship) return { index, result: 'miss', ship: null };
    return { index, result: this.isSunk(ship) ? 'sunk' : 'hit', ship };
  }

  /** What an opponent is allowed to know: 'unknown' | 'miss' | 'hit' | 'sunk'. */
  stateAt(index) {
    const shot = this.shots.get(index);
    if (!shot) return 'unknown';
    if (shot === 'miss') return 'miss';
    const ship = this.shipAt(index);
    return ship && this.isSunk(ship) ? 'sunk' : 'hit';
  }

  /** Public knowledge for the computer player. Contains no hidden ship positions. */
  publicView() {
    return {
      cells: Array.from({ length: BOARD_SIZE ** 2 }, (_, i) => this.stateAt(i)),
      afloat: [...this.ships.values()].filter((s) => !this.isSunk(s)).map((s) => s.length),
    };
  }

  /** The newest shot on this board, in the same form fire() returns, or null. */
  get lastShot() {
    const index = [...this.shots.keys()].at(-1);
    return index === undefined ? null : { index, result: this.stateAt(index), ship: this.shipAt(index) };
  }

  toJSON() {
    return {
      ships: [...this.ships.values()].map(({ id, row, col, horizontal }) => ({ id, row, col, horizontal })),
      shots: [...this.shots.keys()],
    };
  }

  /** What the server sends an opponent: shot results and sunk ships, or every ship with `reveal`. */
  toPublicJSON(reveal = false) {
    const visible = [...this.ships.values()].filter((ship) => reveal || this.isSunk(ship));
    return {
      ships: visible.map(({ id, row, col, horizontal }) => ({ id, row, col, horizontal })),
      shots: [...this.shots],
    };
  }

  /** An opponent's board, with the ships still hidden simply missing. */
  static fromPublicJSON({ ships, shots }) {
    const board = new Board();
    for (const { id, row, col, horizontal } of ships) board.place(id, row, col, horizontal);
    board.shots = new Map(shots);
    return board;
  }

  /** Rebuild a board by replaying it. Throws if the data breaks the rules. */
  static fromJSON({ ships, shots }) {
    const board = new Board();
    for (const { id, row, col, horizontal } of ships) {
      const known = FLEET.some((s) => s.id === id) && !board.ships.has(id);
      if (!known || ![row, col].every(Number.isInteger) || !board.place(id, row, col, Boolean(horizontal))) {
        throw new Error('bad ship placement');
      }
    }
    if (!board.isReady) throw new Error('missing ships');
    for (const index of shots) {
      const inRange = Number.isInteger(index) && index >= 0 && index < BOARD_SIZE ** 2;
      if (!inRange || board.allSunk || !board.fire(index)) throw new Error('bad shot');
    }
    return board;
  }

  get stats() {
    const shots = this.shots.size;
    const hits = [...this.shots.values()].filter((s) => s === 'hit').length;
    return { shots, hits, accuracy: shots ? Math.round((hits / shots) * 100) : 0 };
  }
}

if (typeof module !== 'undefined') module.exports = { Board, FLEET };
