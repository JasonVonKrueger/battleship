'use strict';

// Small pieces shared by several screens.

const CLOSE_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
  <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>`;

/** Android only; iOS browsers have no vibration API. */
function buzz(result) {
  if (result !== 'miss') navigator.vibrate?.(result === 'sunk' ? [80, 50, 120] : 60);
}

function showToast(message) {
  document.querySelector('.toast')?.remove();
  const toast = document.createElement('p');
  toast.className = 'toast';
  toast.setAttribute('role', 'alert');
  toast.textContent = message;
  document.body.append(toast);
  setTimeout(() => toast.remove(), 4000);
}

/** What the latest shot did. `name` is the shooter; `isViewer` is true if they hold this phone. */
function shotText(name, shot, isViewer) {
  if (!shot) return isViewer ? 'Tap a square to take aim.' : 'No shots against you yet.';
  const { index, result, ship } = shot;
  const outcome = {
    miss: 'miss.',
    hit: isViewer ? 'hit!' : `hit your ${ship?.name}.`,
    sunk: `sank ${isViewer ? 'the' : 'your'} ${ship?.name}!`,
  }[result];
  return `${isViewer ? 'You' : name} fired at ${cellName(index)}: ${outcome}`;
}

function shotHeadline({ result, ship }) {
  return { miss: 'Miss', hit: 'Hit!', sunk: `You sank the ${ship?.name}!` }[result];
}

function statsText(name, board, isViewer) {
  const { shots, hits, accuracy } = board.stats;
  return `${isViewer ? 'You' : name} fired ${shots}, hit ${hits} (${accuracy}%).`;
}
