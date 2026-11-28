// Procedural texture atlas for Tidebound Isles.
// Every block face texture is painted pixel by pixel onto one canvas at boot:
// no image files, no borrowed art. Tiles are 16x16 in a 16x16 grid, so tile N
// sits at (N % 16, floor(N / 16)) and the mesher converts that to UVs.

import { makeRng } from './rng.js';

export const TILE = {
  TURF_TOP: 0,
  TURF_SIDE: 1,
  DIRT: 2,
  STONE: 3,
  SAND: 4,
  LOG_SIDE: 5,
  LOG_TOP: 6,
  LEAVES: 7,
  PLANKS: 8,
  GLASS: 9,
  PEARL_ORE: 10,
  DEEP_ROCK: 11,
  LAMP: 12,
  WATER: 13,
  SHELL_SAND: 14,
  SPONGE_ROCK: 15,
};

const TILE_PX = 16;
const GRID = 16;

// A tiny painter bound to one tile of the atlas canvas.
function tilePainter(ctx, tileIndex) {
  const ox = (tileIndex % GRID) * TILE_PX;
  const oy = Math.floor(tileIndex / GRID) * TILE_PX;
  return {
    px(x, y, color) {
      ctx.fillStyle = color;
      ctx.fillRect(ox + x, oy + y, 1, 1);
    },
    rect(x, y, w, h, color) {
      ctx.fillStyle = color;
      ctx.fillRect(ox + x, oy + y, w, h);
    },
    // Fill the tile with a base colour, then speckle it from a palette.
    speckle(rng, base, palette, density) {
      this.rect(0, 0, TILE_PX, TILE_PX, base);
      for (let y = 0; y < TILE_PX; y++) {
        for (let x = 0; x < TILE_PX; x++) {
          if (rng() < density) {
            this.px(x, y, palette[Math.floor(rng() * palette.length)]);
          }
        }
      }
    },
  };
}

function paintTurfTop(p, rng) {
  // Teal-green grass with sunlit blades and a few darker tufts.
  p.speckle(rng, '#3f9e5f', ['#357f4c', '#4cb56e', '#2e7042', '#57c47c'], 0.55);
  for (let i = 0; i < 26; i++) {
    const x = Math.floor(rng() * 16);
    const y = Math.floor(rng() * 15);
    p.px(x, y, '#6fd68c');
    p.px(x, y + 1, '#2e7042');
  }
}

function paintTurfSide(p, rng) {
  // Dirt below, a ragged grass lip hanging over the top rows.
  p.speckle(rng, '#7a5230', ['#6b4527', '#8a6038', '#5d3b21'], 0.5);
  for (let x = 0; x < 16; x++) {
    const lip = 2 + Math.floor(rng() * 3);
    for (let y = 0; y < lip; y++) {
      p.px(x, y, rng() < 0.5 ? '#3f9e5f' : '#357f4c');
    }
    p.px(x, lip, '#2e7042');
  }
}

function paintDirt(p, rng) {
  p.speckle(rng, '#7a5230', ['#6b4527', '#8a6038', '#5d3b21', '#96683f'], 0.55);
  for (let i = 0; i < 10; i++) {
    p.px(Math.floor(rng() * 16), Math.floor(rng() * 16), '#a67c4d');
  }
}

function paintStone(p, rng) {
  // Blue-grey stone with soft blotches and a couple of hairline cracks.
  p.speckle(rng, '#7d8590', ['#6f7883', '#8b939d', '#646e79'], 0.45);
  for (let i = 0; i < 5; i++) {
    const x = 2 + Math.floor(rng() * 12);
    const y = 2 + Math.floor(rng() * 12);
    p.rect(x, y, 2, 2, '#99a2ac');
  }
  let cx = Math.floor(rng() * 16);
  let cy = 0;
  while (cy < 16) {
    p.px(cx, cy, '#59626c');
    cx += rng() < 0.5 ? 0 : (rng() < 0.5 ? 1 : -1);
    cx = Math.max(0, Math.min(15, cx));
    cy++;
  }
}

function paintSand(p, rng) {
  p.speckle(rng, '#e3cd8f', ['#d8bf7e', '#eeddab', '#cdb274'], 0.5);
}

function paintShellSand(p, rng) {
  // Beach sand flecked with tiny shells and pebbles.
  p.speckle(rng, '#e8d49c', ['#dcc386', '#f2e3b8', '#cfb678'], 0.45);
  for (let i = 0; i < 7; i++) {
    const x = Math.floor(rng() * 15);
    const y = Math.floor(rng() * 15);
    p.px(x, y, '#f7f3e8');
    p.px(x + 1, y, '#e8b4c8');
  }
  for (let i = 0; i < 5; i++) {
    p.px(Math.floor(rng() * 16), Math.floor(rng() * 16), '#9a8f7a');
  }
}

function paintLogSide(p, rng) {
  // Reddish bark: vertical ridges with darker grooves.
  for (let x = 0; x < 16; x++) {
    const ridge = x % 4 === 0;
    for (let y = 0; y < 16; y++) {
      const base = ridge ? '#5d3a26' : '#75502f';
      p.px(x, y, rng() < 0.25 ? '#86603a' : base);
    }
  }
  for (let i = 0; i < 8; i++) {
    p.px(Math.floor(rng() * 16), Math.floor(rng() * 16), '#4a2d1c');
  }
}

function paintLogTop(p, rng) {
  // Growth rings around a pale centre.
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const dx = x - 7.5;
      const dy = y - 7.5;
      const r = Math.sqrt(dx * dx + dy * dy);
      const ring = Math.floor(r) % 2 === 0;
      let color = ring ? '#c9a468' : '#b18a4e';
      if (r > 7) color = '#5d3a26';
      if (rng() < 0.12) color = '#a37c46';
      p.px(x, y, color);
    }
  }
}

function paintLeaves(p, rng) {
  // Deep green canopy with lit tips and dark pockets.
  p.speckle(rng, '#2c6e3e', ['#245c33', '#37854c', '#1e4f2a', '#45a05c'], 0.7);
  for (let i = 0; i < 16; i++) {
    p.px(Math.floor(rng() * 16), Math.floor(rng() * 16), '#17401f');
  }
  for (let i = 0; i < 10; i++) {
    p.px(Math.floor(rng() * 16), Math.floor(rng() * 16), '#5cbf76');
  }
}

function paintPlanks(p, rng) {
  // Honey-coloured boards: horizontal seams, staggered joints, grain streaks.
  p.speckle(rng, '#b98a4e', ['#a87c42', '#c99a5c', '#9a6f3a'], 0.35);
  for (const seamY of [3, 7, 11, 15]) {
    p.rect(0, seamY, 16, 1, '#7d5a2e');
  }
  p.rect(5, 0, 1, 3, '#7d5a2e');
  p.rect(11, 4, 1, 3, '#7d5a2e');
  p.rect(2, 8, 1, 3, '#7d5a2e');
  p.rect(9, 12, 1, 3, '#7d5a2e');
  for (let i = 0; i < 14; i++) {
    const y = Math.floor(rng() * 16);
    const x = Math.floor(rng() * 12);
    p.rect(x, y, 3, 1, '#cfa66b');
  }
}

function paintGlass(p, rng) {
  // Pale cyan pane: bright frame, clear middle, one diagonal shine.
  p.rect(0, 0, 16, 16, '#cfeef2');
  p.rect(1, 1, 14, 14, '#e8f8fa');
  p.rect(2, 2, 12, 12, '#dff4f7');
  for (let i = 0; i < 7; i++) {
    p.px(3 + i, 11 - i, '#ffffff');
    p.px(4 + i, 11 - i, '#ffffff');
  }
  p.rect(0, 0, 16, 1, '#9fd4dc');
  p.rect(0, 15, 16, 1, '#9fd4dc');
  p.rect(0, 0, 1, 16, '#9fd4dc');
  p.rect(15, 0, 1, 16, '#9fd4dc');
  void rng;
}

function paintPearlOre(p, rng) {
  // Stone shot through with glowing tide-pearls: the treasure of the isles.
  paintStone(p, rng);
  const orbs = [[3, 4], [10, 3], [6, 9], [12, 11], [2, 12]];
  for (const [x, y] of orbs) {
    p.rect(x, y, 3, 3, '#bdf6ff');
    p.px(x, y, '#ffffff');
    p.px(x + 1, y + 1, '#e8fdff');
    p.px(x + 2, y + 2, '#6fd8e8');
    p.px(x - 1 < 0 ? 0 : x - 1, y + 1, '#4fb8cc');
    p.px(x + 3 > 15 ? 15 : x + 3, y + 1, '#4fb8cc');
  }
}

function paintDeepRock(p, rng) {
  // Near-black slate for the sea floor: unbreakable, cracked, barnacled.
  p.speckle(rng, '#333a42', ['#2a3038', '#3e4650', '#232830'], 0.5);
  for (let i = 0; i < 6; i++) {
    p.px(Math.floor(rng() * 16), Math.floor(rng() * 16), '#7a8a94');
  }
  for (let i = 0; i < 4; i++) {
    p.px(Math.floor(rng() * 16), Math.floor(rng() * 16), '#5c6e5e');
  }
}

function paintLamp(p, rng) {
  // A brass-framed glow panel players craft from pearls' spare light.
  p.rect(0, 0, 16, 16, '#8a6a34');
  p.rect(2, 2, 12, 12, '#ffd98a');
  p.rect(4, 4, 8, 8, '#ffeeb8');
  p.rect(6, 6, 4, 4, '#fffbe8');
  for (const [x, y] of [[1, 1], [14, 1], [1, 14], [14, 14]]) {
    p.px(x, y, '#5d4722');
  }
  void rng;
}

function paintWater(p, rng) {
  // Gentle wavelets; the renderer scrolls this tile for movement.
  p.speckle(rng, '#2e7fc4', ['#2a74b4', '#3a90d4', '#256aa6'], 0.4);
  for (let i = 0; i < 6; i++) {
    const y = Math.floor(rng() * 16);
    const x = Math.floor(rng() * 10);
    p.rect(x, y, 5, 1, '#7cc0ec');
  }
}

function paintSpongeRock(p, rng) {
  // Porous reef rock that grows under the tide line.
  p.speckle(rng, '#8a7f6a', ['#7a705c', '#9c9078', '#6b6150'], 0.5);
  for (let i = 0; i < 22; i++) {
    p.px(Math.floor(rng() * 16), Math.floor(rng() * 16), '#4f483c');
  }
  for (let i = 0; i < 6; i++) {
    p.px(Math.floor(rng() * 16), Math.floor(rng() * 16), '#c47b5a');
  }
}

const PAINTERS = [
  paintTurfTop, paintTurfSide, paintDirt, paintStone,
  paintSand, paintLogSide, paintLogTop, paintLeaves,
  paintPlanks, paintGlass, paintPearlOre, paintDeepRock,
  paintLamp, paintWater, paintShellSand, paintSpongeRock,
];

// Build the atlas canvas and return it (the GL layer uploads it as a texture).
export function buildAtlasCanvas(seed) {
  const canvas = document.createElement('canvas');
  canvas.width = GRID * TILE_PX;
  canvas.height = GRID * TILE_PX;
  const ctx = canvas.getContext('2d');
  const rng = makeRng(seed ^ 0x5eed);
  for (let i = 0; i < PAINTERS.length; i++) {
    PAINTERS[i](tilePainter(ctx, i), rng);
  }
  return canvas;
}

// UV rectangle for a tile, inset by half a texel to stop bleeding.
export function tileUV(tileIndex) {
  const col = tileIndex % GRID;
  const row = Math.floor(tileIndex / GRID);
  const inset = 0.5 / (GRID * TILE_PX);
  const u0 = col / GRID + inset;
  const v0 = row / GRID + inset;
  const u1 = (col + 1) / GRID - inset;
  const v1 = (row + 1) / GRID - inset;
  return { u0, v0, u1, v1 };
}
