'use strict';

// The computer player. Works only from Board.publicView(), so it cannot cheat.

const pickRandom = (list) => list[Math.floor(Math.random() * list.length)];

function neighbours(index) {
  const [row, col] = toRowCol(index);
  return [[row - 1, col], [row + 1, col], [row, col - 1], [row, col + 1]]
    .filter(([r, c]) => r >= 0 && c >= 0 && r < BOARD_SIZE && c < BOARD_SIZE)
    .map(([r, c]) => toIndex(r, c));
}

const AI = {
  chooseShot(view, difficulty) {
    if (difficulty === 'easy') return AI.easy(view);
    if (difficulty === 'hard') return AI.hard(view);
    return AI.medium(view);
  },

  indexesOf(view, state) {
    return view.cells.flatMap((s, i) => (s === state ? [i] : []));
  },

  /** Unknown cells next to a hit on a ship that is still afloat. */
  followUps(view) {
    return AI.indexesOf(view, 'hit')
      .flatMap(neighbours)
      .filter((i) => view.cells[i] === 'unknown');
  },

  /** Mostly random; follows up on a hit about a third of the time. */
  easy(view) {
    const targets = AI.followUps(view);
    if (targets.length && Math.random() < 0.35) return pickRandom(targets);
    return pickRandom(AI.indexesOf(view, 'unknown'));
  },

  /** Searches in a checkerboard pattern and always chases a hit. */
  medium(view) {
    const targets = AI.followUps(view);
    if (targets.length) return pickRandom(targets);
    const unknown = AI.indexesOf(view, 'unknown');
    const checker = unknown.filter((i) => {
      const [r, c] = toRowCol(i);
      return (r + c) % 2 === 0;
    });
    return pickRandom(checker.length ? checker : unknown);
  },

  /** Counts every way the remaining ships could fit and fires at the likeliest cell. */
  hard(view) {
    const chasing = view.cells.includes('hit');
    const scores = new Array(view.cells.length).fill(0);

    for (const length of view.afloat) {
      for (let start = 0; start < view.cells.length; start++) {
        const [row, col] = toRowCol(start);
        for (const horizontal of [true, false]) {
          const cells = shipCells(row, col, length, horizontal);
          if (!cells || cells.some((c) => view.cells[c] === 'miss' || view.cells[c] === 'sunk')) continue;
          const hits = cells.filter((c) => view.cells[c] === 'hit').length;
          if (chasing && hits === 0) continue;
          for (const c of cells) {
            if (view.cells[c] === 'unknown') scores[c] += 10 ** hits;
          }
        }
      }
    }

    const best = Math.max(...scores);
    if (best === 0) return pickRandom(AI.indexesOf(view, 'unknown'));
    return pickRandom(scores.flatMap((s, i) => (s === best ? [i] : [])));
  },
};
