'use strict';

// Top-down ship drawings. Each board cell is 40 units; ships point right, or up when vertical.

const SHIP_DETAILS = {
  carrier: `<rect x="22" y="18" width="20" height="4" rx="2"/><rect x="54" y="18" width="20" height="4" rx="2"/>
    <rect x="86" y="18" width="20" height="4" rx="2"/><rect x="118" y="18" width="20" height="4" rx="2"/>
    <rect x="92" y="6" width="34" height="8" rx="4"/>`,
  battleship: `<circle cx="28" cy="20" r="6"/><rect x="48" y="13" width="36" height="14" rx="6"/>
    <circle cx="103" cy="20" r="6"/><circle cx="124" cy="20" r="5"/>`,
  cruiser: `<circle cx="25" cy="20" r="5.5"/><rect x="42" y="14" width="28" height="12" rx="5"/><circle cx="87" cy="20" r="5.5"/>`,
  submarine: `<rect x="46" y="15" width="28" height="10" rx="5"/>`,
  destroyer: `<rect x="17" y="14" width="20" height="12" rx="5"/><circle cx="51" cy="20" r="4.5"/>`,
};

function shipSVG(id, length, horizontal = true) {
  const w = length * 40;
  const hull = id === 'submarine'
    ? `M20 9H${w - 20}Q${w - 5} 10 ${w - 5} 20Q${w - 5} 30 ${w - 20} 31H20Q5 30 5 20Q5 10 20 9Z`
    : `M14 6H${w - 34}Q${w - 14} 7 ${w - 5} 17Q${w - 3} 20 ${w - 5} 23Q${w - 14} 33 ${w - 34} 34H14Q5 34 5 25V15Q5 6 14 6Z`;
  const viewBox = horizontal ? `0 0 ${w} 40` : `0 0 40 ${w}`;
  const turn = horizontal ? '' : `transform="translate(0 ${w}) rotate(-90)"`;
  return `<svg class="ship-art" viewBox="${viewBox}" aria-hidden="true" focusable="false">
    <g ${turn}><path class="hull" d="${hull}"/><g class="detail">${SHIP_DETAILS[id]}</g></g></svg>`;
}

const SHIP_ART_CSS = `
  .ship-art { display: block; width: 100%; height: 100%; }
  .ship-art .hull { fill: var(--hull); }
  .ship-art .detail { fill: var(--detail); }
`;
