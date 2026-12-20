'use strict';

// Checks a game sent by a browser with the same rules the browser plays by,
// and works out the result here rather than trusting the one it claims.

const { Board } = require('../public/js/engine');

class InvalidGameError extends Error {}

const oneOf = (value, allowed, field) => {
  if (!allowed.includes(value)) throw new InvalidGameError(`Invalid ${field}.`);
  return value;
};

function parseGame(id, body) {
  const { mode, difficulty, names, current, phase, boards } = body ?? {};
  oneOf(mode, ['single', 'two'], 'mode');
  oneOf(difficulty, ['easy', 'medium', 'hard'], 'difficulty');
  oneOf(current, [0, 1], 'current player');
  oneOf(phase, ['aim', 'waiting', 'turn-over', 'over'], 'phase');
  if (!Array.isArray(names) || names.length !== 2
    || !names.every((n) => typeof n === 'string' && n.length <= 16)) {
    throw new InvalidGameError('Invalid names.');
  }
  if (!Array.isArray(boards) || boards.length !== 2) throw new InvalidGameError('Invalid boards.');

  let fleets;
  try {
    fleets = boards.map(Board.fromJSON);
  } catch (error) {
    throw new InvalidGameError(`Invalid board: ${error.message}`);
  }
  const sunk = fleets.map((board) => board.allSunk);
  if (sunk[0] && sunk[1]) throw new InvalidGameError('Both fleets cannot be sunk.');
  const finished = sunk[0] || sunk[1];
  if (finished !== (phase === 'over')) throw new InvalidGameError('Phase does not match the boards.');

  // boards[0] belongs to player 0, so player 1 fired the shots on it.
  const winner = finished ? Number(sunk[0]) : null;
  return {
    id,
    mode,
    difficulty,
    finished,
    winner,
    shots: fleets[0].shots.size + fleets[1].shots.size,
    winnerShots: finished ? fleets[1 - winner].shots.size : null,
    document: { id, mode, difficulty, names, current, phase, boards: fleets.map((b) => b.toJSON()) },
  };
}

module.exports = { parseGame, InvalidGameError };
