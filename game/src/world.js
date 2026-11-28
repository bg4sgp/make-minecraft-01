// The voxel world of Tidebound Isles: block kinds, storage and generation.
// The world is a fixed box of blocks. Islands rise out of a shallow sea whose
// floor is unbreakable deep rock; the tide (see tide.js) moves the waterline
// up and down across the beaches. Eight glow-pearl ores are hidden in the
// world: on peaks, under the shallows and on a tall spire.

import { makeRng, fbm, clamp } from './rng.js';
import { TILE } from './textures.js';

export const WORLD_W = 96;
export const WORLD_H = 40;
export const WORLD_D = 96;

// Block ids. 0 is air; everything else is a solid cube except water, which is
// only a rendering marker (the real water surface is one animated plane).
export const BLOCK = {
  AIR: 0,
  TURF: 1,
  DIRT: 2,
  STONE: 3,
  SAND: 4,
  LOG: 5,
  LEAVES: 6,
  PLANKS: 7,
  GLASS: 8,
  PEARL_ORE: 9,
  DEEP_ROCK: 10,
  LAMP: 11,
  SHELL_SAND: 12,
  SPONGE_ROCK: 13,
};

// Per-block facts the rest of the game reads: which atlas tile each face
// uses, how long it takes to mine, what it drops and whether it is solid.
export const BLOCK_INFO = {
  [BLOCK.TURF]: {
    name: 'Turf', top: TILE.TURF_TOP, side: TILE.TURF_SIDE, bottom: TILE.DIRT,
    hardness: 0.3, drops: BLOCK.TURF, solid: true,
  },
  [BLOCK.DIRT]: {
    name: 'Dirt', top: TILE.DIRT, side: TILE.DIRT, bottom: TILE.DIRT,
    hardness: 0.25, drops: BLOCK.DIRT, solid: true,
  },
  [BLOCK.STONE]: {
    name: 'Stone', top: TILE.STONE, side: TILE.STONE, bottom: TILE.STONE,
    hardness: 0.7, drops: BLOCK.STONE, solid: true,
  },
  [BLOCK.SAND]: {
    name: 'Sand', top: TILE.SAND, side: TILE.SAND, bottom: TILE.SAND,
    hardness: 0.2, drops: BLOCK.SAND, solid: true,
  },
  [BLOCK.LOG]: {
    name: 'Palm log', top: TILE.LOG_TOP, side: TILE.LOG_SIDE, bottom: TILE.LOG_TOP,
    hardness: 0.6, drops: BLOCK.LOG, solid: true,
  },
  [BLOCK.LEAVES]: {
    name: 'Leaves', top: TILE.LEAVES, side: TILE.LEAVES, bottom: TILE.LEAVES,
    hardness: 0.08, drops: BLOCK.LEAVES, solid: true,
  },
  [BLOCK.PLANKS]: {
    name: 'Planks', top: TILE.PLANKS, side: TILE.PLANKS, bottom: TILE.PLANKS,
    hardness: 0.5, drops: BLOCK.PLANKS, solid: true,
  },
  [BLOCK.GLASS]: {
    name: 'Glass', top: TILE.GLASS, side: TILE.GLASS, bottom: TILE.GLASS,
    hardness: 0.15, drops: BLOCK.GLASS, solid: true, transparent: true,
  },
  [BLOCK.PEARL_ORE]: {
    name: 'Glow-pearl ore', top: TILE.PEARL_ORE, side: TILE.PEARL_ORE, bottom: TILE.PEARL_ORE,
    hardness: 1.0, drops: 0, solid: true, pearl: true,
  },
  [BLOCK.DEEP_ROCK]: {
    name: 'Deep rock', top: TILE.DEEP_ROCK, side: TILE.DEEP_ROCK, bottom: TILE.DEEP_ROCK,
    hardness: Infinity, drops: 0, solid: true,
  },
  [BLOCK.LAMP]: {
    name: 'Glow lamp', top: TILE.LAMP, side: TILE.LAMP, bottom: TILE.LAMP,
    hardness: 0.3, drops: BLOCK.LAMP, solid: true, bright: true,
  },
  [BLOCK.SHELL_SAND]: {
    name: 'Shell sand', top: TILE.SHELL_SAND, side: TILE.SHELL_SAND, bottom: TILE.SHELL_SAND,
    hardness: 0.2, drops: BLOCK.SAND, solid: true,
  },
  [BLOCK.SPONGE_ROCK]: {
    name: 'Reef rock', top: TILE.SPONGE_ROCK, side: TILE.SPONGE_ROCK, bottom: TILE.SPONGE_ROCK,
    hardness: 0.5, drops: BLOCK.SPONGE_ROCK, solid: true,
  },
};

// The blocks the player can carry and place, in hotbar order.
export const PLACEABLE = [
  BLOCK.TURF, BLOCK.DIRT, BLOCK.STONE, BLOCK.SAND,
  BLOCK.PLANKS, BLOCK.GLASS, BLOCK.LAMP, BLOCK.LOG,
];

export const PEARL_TOTAL = 8;
export const SEA_FLOOR_Y = 3;
export const TIDE_BASE = 10;

export class World {
  constructor(seed) {
    this.seed = seed;
    this.blocks = new Uint8Array(WORLD_W * WORLD_H * WORLD_D);
    this.pearlSpots = [];
    this.spawn = { x: WORLD_W / 2 + 0.5, y: 20, z: WORLD_D / 2 + 0.5, yaw: 0 };
    this.islands = [];
  }

  index(x, y, z) {
    return (y * WORLD_D + z) * WORLD_W + x;
  }

  inBounds(x, y, z) {
    return x >= 0 && x < WORLD_W && y >= 0 && y < WORLD_H && z >= 0 && z < WORLD_D;
  }

  get(x, y, z) {
    if (!this.inBounds(x, y, z)) return BLOCK.AIR;
    return this.blocks[this.index(x, y, z)];
  }

  set(x, y, z, id) {
    if (!this.inBounds(x, y, z)) return;
    this.blocks[this.index(x, y, z)] = id;
  }

  isSolid(x, y, z) {
    const id = this.get(x, y, z);
    return id !== BLOCK.AIR && BLOCK_INFO[id].solid;
  }

  isOpaque(x, y, z) {
    const id = this.get(x, y, z);
    if (id === BLOCK.AIR) return false;
    return !BLOCK_INFO[id].transparent;
  }

  // Highest solid block at a column, or -1 when the column is open water.
  surfaceY(x, z) {
    for (let y = WORLD_H - 1; y >= 0; y--) {
      if (this.isSolid(x, y, z)) return y;
    }
    return -1;
  }

  generate() {
    const rng = makeRng(this.seed);
    this.blocks.fill(BLOCK.AIR);
    this.pearlSpots = [];

    // Sea floor: two layers of deep rock under a blanket of reef rock/sand.
    for (let x = 0; x < WORLD_W; x++) {
      for (let z = 0; z < WORLD_D; z++) {
        this.set(x, 0, z, BLOCK.DEEP_ROCK);
        this.set(x, 1, z, BLOCK.DEEP_ROCK);
        const reef = fbm(x * 0.08, z * 0.08, this.seed + 77, 3);
        this.set(x, 2, z, reef > 0.55 ? BLOCK.SPONGE_ROCK : BLOCK.SAND);
        this.set(x, SEA_FLOOR_Y, z, BLOCK.SAND);
      }
    }

    // A ring of islands around a taller home island in the middle.
    const cx = WORLD_W / 2;
    const cz = WORLD_D / 2;
    this.islands = [{ x: cx, z: cz, r: 17, peak: 15, home: true }];
    const ringCount = 5;
    for (let i = 0; i < ringCount; i++) {
      const angle = (i / ringCount) * Math.PI * 2 + rng() * 0.5;
      const dist = 30 + rng() * 7;
      this.islands.push({
        x: cx + Math.cos(angle) * dist,
        z: cz + Math.sin(angle) * dist,
        r: 8 + rng() * 5,
        peak: 8 + rng() * 6,
        home: false,
      });
    }
    // One far spire: a needle of stone that begs for a built staircase.
    const spireAngle = rng() * Math.PI * 2;
    this.spire = {
      x: Math.floor(cx + Math.cos(spireAngle) * 40),
      z: Math.floor(cz + Math.sin(spireAngle) * 40),
    };

    for (let x = 0; x < WORLD_W; x++) {
      for (let z = 0; z < WORLD_D; z++) {
        const h = this.islandHeight(x, z);
        if (h <= SEA_FLOOR_Y) continue;
        for (let y = SEA_FLOOR_Y + 1; y <= h; y++) {
          let id;
          if (y === h) {
            id = h <= TIDE_BASE + 1 ? BLOCK.SHELL_SAND : BLOCK.TURF;
          } else if (y >= h - 2) {
            id = h <= TIDE_BASE + 1 ? BLOCK.SAND : BLOCK.DIRT;
          } else {
            id = BLOCK.STONE;
          }
          this.set(x, y, z, id);
        }
      }
    }

    this.buildSpire(rng);
    this.plantTrees(rng);
    this.hidePearls(rng);
    this.placeSpawn();
  }

  // Height of the land at a column: the tallest island profile wins, shaped
  // by fractal noise so coasts wiggle instead of reading as perfect cones.
  islandHeight(x, z) {
    let best = SEA_FLOOR_Y;
    for (const isle of this.islands) {
      const dx = x - isle.x;
      const dz = z - isle.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist > isle.r * 1.25) continue;
      const fall = clamp(1 - dist / (isle.r * 1.25), 0, 1);
      const dome = Math.pow(fall, 1.4);
      const wiggle = fbm(x * 0.09, z * 0.09, this.seed + 31, 4);
      const h = SEA_FLOOR_Y + dome * (isle.peak * (0.65 + wiggle * 0.6));
      if (h > best) best = h;
    }
    return Math.floor(best);
  }

  buildSpire(rng) {
    const { x: sx, z: sz } = this.spire;
    const top = 26;
    for (let y = SEA_FLOOR_Y + 1; y <= top; y++) {
      const taper = y > top - 6 ? 1 : 2;
      for (let dx = -taper; dx <= taper; dx++) {
        for (let dz = -taper; dz <= taper; dz++) {
          if (Math.abs(dx) === taper && Math.abs(dz) === taper && rng() < 0.6) continue;
          this.set(sx + dx, y, sz + dz, BLOCK.STONE);
        }
      }
    }
    this.set(sx, top + 1, sz, BLOCK.PEARL_ORE);
    this.pearlSpots.push({ x: sx, y: top + 1, z: sz, kind: 'spire' });
  }

  plantTrees(rng) {
    for (const isle of this.islands) {
      const tries = isle.home ? 26 : 12;
      for (let i = 0; i < tries; i++) {
        const x = Math.floor(isle.x + (rng() * 2 - 1) * isle.r * 0.8);
        const z = Math.floor(isle.z + (rng() * 2 - 1) * isle.r * 0.8);
        const y = this.surfaceY(x, z);
        if (y < 0 || this.get(x, y, z) !== BLOCK.TURF) continue;
        if (y <= TIDE_BASE + 1) continue;
        this.growTree(x, y + 1, z, rng);
      }
    }
  }

  growTree(x, y, z, rng) {
    const trunkH = 4 + Math.floor(rng() * 2);
    for (let i = 0; i < trunkH; i++) {
      this.set(x, y + i, z, BLOCK.LOG);
    }
    const topY = y + trunkH;
    for (let dy = -1; dy <= 1; dy++) {
      const r = dy === 1 ? 1 : 2;
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (dx === 0 && dz === 0 && dy < 1) continue;
          if (Math.abs(dx) === r && Math.abs(dz) === r && rng() < 0.5) continue;
          const px = x + dx;
          const py = topY + dy;
          const pz = z + dz;
          if (this.get(px, py, pz) === BLOCK.AIR) {
            this.set(px, py, pz, BLOCK.LEAVES);
          }
        }
      }
    }
    this.set(x, topY + 2, z, BLOCK.LEAVES);
  }

  // Hide the eight pearls: two on island peaks, three in the shallows that
  // only low tide exposes, one in a home-island cave, one up a tree, and the
  // spire's crown (placed by buildSpire).
  hidePearls(rng) {
    const put = (x, y, z, kind) => {
      this.set(x, y, z, BLOCK.PEARL_ORE);
      this.pearlSpots.push({ x, y, z, kind });
    };

    // Peaks: replace the top stone of the two tallest ring islands.
    const ring = this.islands.filter((i) => !i.home)
      .sort((a, b) => b.peak - a.peak);
    for (const isle of ring.slice(0, 2)) {
      const x = Math.floor(isle.x);
      const z = Math.floor(isle.z);
      const y = this.surfaceY(x, z);
      if (y > 0) put(x, y, z, 'peak');
    }

    // Shallows: on the sea floor between islands, under a reef-rock cap so
    // they glint through the water at low tide.
    let shallowPlaced = 0;
    let guard = 0;
    while (shallowPlaced < 3 && guard++ < 400) {
      const x = 6 + Math.floor(rng() * (WORLD_W - 12));
      const z = 6 + Math.floor(rng() * (WORLD_D - 12));
      if (this.surfaceY(x, z) !== SEA_FLOOR_Y) continue;
      put(x, SEA_FLOOR_Y, z, 'shallows');
      this.set(x, SEA_FLOOR_Y + 1, z, BLOCK.SPONGE_ROCK);
      shallowPlaced++;
    }

    // Home cave: hollow a small pocket inside the home island and set a
    // pearl in its back wall.
    const home = this.islands[0];
    const hx = Math.floor(home.x + 6);
    const hz = Math.floor(home.z - 4);
    const hy = Math.max(SEA_FLOOR_Y + 2, this.surfaceY(hx, hz) - 3);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dy = 0; dy <= 2; dy++) {
          this.set(hx + dx, hy + dy, hz + dz, BLOCK.AIR);
        }
      }
    }
    put(hx, hy, hz - 2, 'cave');
    // A stepped entrance tunnel so the cave can actually be found and mined.
    let tx = hx;
    let ty = hy + 2;
    while (ty < WORLD_H - 2 && this.get(tx, ty, hz) !== BLOCK.AIR) {
      this.set(tx, ty, hz, BLOCK.AIR);
      ty++;
      if (rng() < 0.4) tx++;
    }

    // Canopy: one pearl nested in the leaves of a home-island tree.
    let canopyPlaced = false;
    guard = 0;
    while (!canopyPlaced && guard++ < 300) {
      const x = Math.floor(home.x + (rng() * 2 - 1) * home.r * 0.7);
      const z = Math.floor(home.z + (rng() * 2 - 1) * home.r * 0.7);
      for (let y = WORLD_H - 1; y > TIDE_BASE; y--) {
        if (this.get(x, y, z) === BLOCK.LEAVES) {
          put(x, y, z, 'canopy');
          canopyPlaced = true;
          break;
        }
      }
    }

    // If anything above fell short, top up on the home peak so the count is
    // always exactly PEARL_TOTAL.
    while (this.pearlSpots.length < PEARL_TOTAL) {
      const x = Math.floor(home.x + (rng() * 2 - 1) * 4);
      const z = Math.floor(home.z + (rng() * 2 - 1) * 4);
      const y = this.surfaceY(x, z);
      if (y > 0 && this.get(x, y, z) !== BLOCK.PEARL_ORE) {
        put(x, y, z, 'peak');
      }
    }
  }

  placeSpawn() {
    const home = this.islands[0];
    // Find a clear turf column near the island centre: trees are planted
    // before this runs, and spawning inside a canopy would be a poor start.
    let x = Math.floor(home.x);
    let z = Math.floor(home.z);
    let y = this.surfaceY(x, z);
    outer:
    for (let r = 0; r <= 6; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          const cx = Math.floor(home.x) + dx;
          const cz = Math.floor(home.z) + dz;
          const cy = this.surfaceY(cx, cz);
          if (cy > TIDE_BASE + 1
            && this.get(cx, cy, cz) === BLOCK.TURF
            && this.get(cx, cy + 1, cz) === BLOCK.AIR
            && this.get(cx, cy + 2, cz) === BLOCK.AIR) {
            x = cx;
            z = cz;
            y = cy;
            break outer;
          }
        }
      }
    }
    // Face the spire so the first thing a player sees is a reason to explore.
    // The camera forward is (-sin(yaw), -cos(yaw)), so aim it at the spire
    // with the negated delta.
    const yaw = Math.atan2(-(this.spire.x - x), -(this.spire.z - z));
    this.spawn = { x: x + 0.5, y: y + 1.01, z: z + 0.5, yaw };
  }
}
