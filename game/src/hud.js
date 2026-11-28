// The heads-up display and screens of Tidebound Isles, built as DOM over the
// WebGL canvas: crosshair, hotbar with block counts, hearts, breath bubbles,
// a tide meter with phase label, the pearl tally and the run timer. Title,
// pause, win and lose are full-screen overlays driven from here.

import { BLOCK_INFO, PLACEABLE, PEARL_TOTAL } from './world.js';
import { TILE } from './textures.js';
import { MAX_HEALTH, MAX_BREATH } from './tide.js';

function el(tag, cls, parent, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  if (parent) parent.appendChild(node);
  return node;
}

// Draw one atlas tile into a small canvas for the hotbar icons.
function tileIcon(atlasCanvas, tileIndex, size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const sx = (tileIndex % 16) * 16;
  const sy = Math.floor(tileIndex / 16) * 16;
  ctx.drawImage(atlasCanvas, sx, sy, 16, 16, 0, 0, size, size);
  return canvas;
}

export class Hud {
  constructor(root, atlasCanvas, callbacks) {
    this.cb = callbacks;
    this.root = root;

    this.crosshair = el('div', 'crosshair', root, '+');

    // Top-left cluster: pearls, timer.
    const topLeft = el('div', 'panel top-left', root);
    this.pearlLine = el('div', 'pearl-line', topLeft);
    this.timerLine = el('div', 'timer-line', topLeft);

    // Top-right cluster: tide meter.
    const tidePanel = el('div', 'panel top-right', root);
    this.tideLabel = el('div', 'tide-label', tidePanel, 'Low tide');
    const meter = el('div', 'tide-meter', tidePanel);
    this.tideFill = el('div', 'tide-fill', meter);
    el('div', 'tide-hint', tidePanel, 'the sea breathes — build high');

    // Bottom centre: hearts, breath, hotbar.
    const bottom = el('div', 'bottom-bar', root);
    this.hearts = el('div', 'hearts', bottom);
    this.breath = el('div', 'breath', bottom);
    this.hotbar = el('div', 'hotbar', bottom);
    this.slots = PLACEABLE.map((blockId) => {
      const slot = el('div', 'slot', this.hotbar);
      const info = BLOCK_INFO[blockId];
      slot.appendChild(tileIcon(atlasCanvas, info.side, 40));
      const count = el('span', 'slot-count', slot, '0');
      const name = el('span', 'slot-name', slot, info.name);
      void name;
      return { slot, count, blockId };
    });

    // Centre toast for short announcements (pearl found, tide turning).
    this.toast = el('div', 'toast', root);
    this.toastTimer = 0;

    // Underwater tint, shown while the player's head is below the surface.
    this.underwater = el('div', 'underwater', root);

    this.buildScreens(root);
  }

  buildScreens(root) {
    // Title screen.
    this.titleScreen = el('div', 'screen', root);
    const titleBox = el('div', 'screen-box', this.titleScreen);
    el('h1', 'game-title', titleBox, 'Tidebound Isles');
    el('p', 'game-sub', titleBox,
      'A voxel sandbox on islands where the sea itself breathes. '
      + 'Mine, build and explore — and mind the tide.');
    const goal = el('p', 'game-goal', titleBox);
    goal.innerHTML = 'Find all <b>8 glow pearls</b> hidden on the peaks, '
      + 'in the shallows and on the spire. When the tide rises, the low '
      + 'ground drowns: build high, bridge the gaps, and do not get caught '
      + 'underwater.';
    const controls = el('div', 'controls', titleBox);
    controls.innerHTML = [
      ['Mouse', 'look'], ['W A S D', 'move'], ['Space', 'jump / swim'],
      ['Shift', 'sprint'], ['Hold left click', 'mine a block'],
      ['Right click', 'place a block'], ['1–8 or wheel', 'choose a block'],
      ['Esc', 'pause'],
    ].map(([k, v]) => '<span><b>' + k + '</b> ' + v + '</span>').join('');
    const playBtn = el('button', 'big-button', titleBox, 'Click to play');
    playBtn.addEventListener('click', () => this.cb.onPlay());

    // Pause screen.
    this.pauseScreen = el('div', 'screen hidden', root);
    const pauseBox = el('div', 'screen-box', this.pauseScreen);
    el('h1', 'game-title small', pauseBox, 'Paused');
    el('p', 'game-sub', pauseBox, 'The tide waits for no one — well, except now.');
    const resumeBtn = el('button', 'big-button', pauseBox, 'Back to the isles');
    resumeBtn.addEventListener('click', () => this.cb.onPlay());
    const restartBtn = el('button', 'ghost-button', pauseBox, 'Restart this world');
    restartBtn.addEventListener('click', () => this.cb.onRestart());

    // Win screen.
    this.winScreen = el('div', 'screen hidden', root);
    const winBox = el('div', 'screen-box', this.winScreen);
    el('h1', 'game-title small win', winBox, 'All eight pearls!');
    this.winStats = el('p', 'game-sub', winBox);
    const againBtn = el('button', 'big-button', winBox, 'Sail again');
    againBtn.addEventListener('click', () => this.cb.onRestart());

    // Lose screen.
    this.loseScreen = el('div', 'screen hidden', root);
    const loseBox = el('div', 'screen-box', this.loseScreen);
    el('h1', 'game-title small lose', loseBox, 'The tide took you');
    this.loseStats = el('p', 'game-sub', loseBox);
    const retryBtn = el('button', 'big-button', loseBox, 'Try again');
    retryBtn.addEventListener('click', () => this.cb.onRestart());
  }

  show(screen) {
    for (const s of [this.titleScreen, this.pauseScreen, this.winScreen, this.loseScreen]) {
      s.classList.toggle('hidden', s !== screen);
    }
    // HUD chrome (panels, hotbar, crosshair) hides behind any full screen.
    this.root.classList.toggle('screen-up', screen !== null);
  }

  announce(text, seconds) {
    this.toast.textContent = text;
    this.toast.classList.add('visible');
    this.toastTimer = seconds || 2.6;
  }

  update(dt, player, tide) {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast.classList.remove('visible');
    }

    this.pearlLine.textContent = '◆ Glow pearls  ' + tide.pearls + ' / ' + PEARL_TOTAL;
    this.timerLine.textContent = 'Time  ' + tide.formatTime();

    this.tideLabel.textContent = tide.tideLabel();
    this.tideFill.style.width = Math.round(tide.tideAmount() * 100) + '%';
    this.tideFill.classList.toggle('high', tide.tideAmount() > 0.72);

    // Hearts: full, half and empty from the health pool.
    let hearts = '';
    for (let i = 0; i < MAX_HEALTH / 2; i++) {
      const v = tide.health - i * 2;
      hearts += v >= 2 ? '♥' : v >= 1 ? '♥' : '♡';
    }
    this.hearts.textContent = hearts;
    this.hearts.classList.toggle('low', tide.health <= 3);

    // Breath bubbles only matter underwater; show them whenever not full.
    const bubbles = Math.ceil((tide.breath / MAX_BREATH) * 8);
    this.breath.textContent = tide.breath < MAX_BREATH - 0.01
      ? '○'.repeat(Math.max(0, bubbles)) : '';
    this.underwater.style.opacity = player.headUnder ? '1' : '0';

    this.slots.forEach((s, i) => {
      s.count.textContent = String(player.count(s.blockId));
      s.slot.classList.toggle('selected', i === player.selected);
      s.slot.classList.toggle('empty', player.count(s.blockId) <= 0);
    });
  }

  showWin(tide) {
    this.winStats.textContent = 'You gathered every glow pearl in '
      + tide.formatTime() + ' — score ' + tide.score() + '. '
      + 'The isles are yours, tide and all.';
    this.show(this.winScreen);
  }

  showLose(tide) {
    this.loseStats.textContent = 'You found ' + tide.pearls + ' of '
      + PEARL_TOTAL + ' pearls in ' + tide.formatTime() + '. '
      + 'Build higher, watch the meter, and try again.';
    this.show(this.loseScreen);
  }
}
