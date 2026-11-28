// Turns voxel chunks into triangle meshes for Tidebound Isles.
// Only faces between a solid block and open air are emitted, each shaded by
// which way it points (tops brightest, undersides darkest), which gives the
// world its readable, sun-lit look without any dynamic lighting. The sea is
// one separate translucent sheet whose height the tide moves.

import { WORLD_W, WORLD_H, WORLD_D, BLOCK, BLOCK_INFO } from './world.js';
import { tileUV } from './textures.js';

export const CHUNK = 16;
export const CHUNKS_X = Math.ceil(WORLD_W / CHUNK);
export const CHUNKS_Y = Math.ceil(WORLD_H / CHUNK);
export const CHUNKS_Z = Math.ceil(WORLD_D / CHUNK);

// Face tables: for each of the six directions, the neighbour offset, the
// four corner offsets of the quad (counter-clockwise seen from outside),
// the UV corner each vertex takes and the flat shading factor.
const FACES = [
  { // +X (east)
    dir: [1, 0, 0], shade: 0.72, face: 'side',
    corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]],
    uv: [[0, 1], [1, 1], [1, 0], [0, 0]],
  },
  { // -X (west)
    dir: [-1, 0, 0], shade: 0.72, face: 'side',
    corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
    uv: [[0, 1], [1, 1], [1, 0], [0, 0]],
  },
  { // +Y (top)
    dir: [0, 1, 0], shade: 1.0, face: 'top',
    corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]],
    uv: [[0, 1], [1, 1], [1, 0], [0, 0]],
  },
  { // -Y (bottom)
    dir: [0, -1, 0], shade: 0.5, face: 'bottom',
    corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
    uv: [[0, 1], [1, 1], [1, 0], [0, 0]],
  },
  { // +Z (south)
    dir: [0, 0, 1], shade: 0.86, face: 'side',
    corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
    uv: [[0, 1], [1, 1], [1, 0], [0, 0]],
  },
  { // -Z (north)
    dir: [0, 0, -1], shade: 0.86, face: 'side',
    corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]],
    uv: [[0, 1], [1, 1], [1, 0], [0, 0]],
  },
];

function faceVisible(world, x, y, z, face, id) {
  const nx = x + face.dir[0];
  const ny = y + face.dir[1];
  const nz = z + face.dir[2];
  const nId = world.get(nx, ny, nz);
  if (nId === BLOCK.AIR) return true;
  const nInfo = BLOCK_INFO[nId];
  if (nInfo.transparent) return id !== nId; // glass against glass hides the seam
  return false;
}

// Build one chunk's opaque mesh. Returns plain arrays; the GL layer uploads.
export function buildChunkMesh(world, cx, cy, cz) {
  const positions = [];
  const uvs = [];
  const shades = [];
  const indices = [];
  const x0 = cx * CHUNK;
  const y0 = cy * CHUNK;
  const z0 = cz * CHUNK;
  const x1 = Math.min(x0 + CHUNK, WORLD_W);
  const y1 = Math.min(y0 + CHUNK, WORLD_H);
  const z1 = Math.min(z0 + CHUNK, WORLD_D);

  for (let y = y0; y < y1; y++) {
    for (let z = z0; z < z1; z++) {
      for (let x = x0; x < x1; x++) {
        const id = world.get(x, y, z);
        if (id === BLOCK.AIR) continue;
        const info = BLOCK_INFO[id];
        for (const face of FACES) {
          if (!faceVisible(world, x, y, z, face, id)) continue;
          const tile = face.face === 'top' ? info.top
            : face.face === 'bottom' ? info.bottom : info.side;
          const uv = tileUV(tile);
          const base = positions.length / 3;
          // Bright blocks (lamps, pearls) ignore face shading so they glow.
          const shade = info.bright || info.pearl ? 1.15 : face.shade;
          for (let i = 0; i < 4; i++) {
            const c = face.corners[i];
            positions.push(x + c[0], y + c[1], z + c[2]);
            const u = face.uv[i][0] === 0 ? uv.u0 : uv.u1;
            const v = face.uv[i][1] === 0 ? uv.v0 : uv.v1;
            uvs.push(u, v);
            shades.push(shade);
          }
          indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      }
    }
  }
  return {
    positions: new Float32Array(positions),
    uvs: new Float32Array(uvs),
    shades: new Float32Array(shades),
    indices: new Uint32Array(indices),
    indexCount: indices.length,
  };
}

// The sea surface: one quad per column whose topmost solid block is below
// the waterline, all at the tide's current height. Rebuilt when the tide
// crosses a whole block or the terrain near the shore changes.
export function buildWaterMesh(world, waterY) {
  const positions = [];
  const uvs = [];
  const shades = [];
  const indices = [];
  const surface = waterY + 0.82; // sit a little below the block top
  for (let z = 0; z < WORLD_D; z++) {
    for (let x = 0; x < WORLD_W; x++) {
      const top = world.surfaceY(x, z);
      if (top >= waterY) continue;
      const base = positions.length / 3;
      positions.push(
        x, surface, z + 1,
        x + 1, surface, z + 1,
        x + 1, surface, z,
        x, surface, z,
      );
      // Tile-local UVs: the renderer wraps the scroll inside the water tile.
      uvs.push(0, 1, 1, 1, 1, 0, 0, 0);
      shades.push(1, 1, 1, 1);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return {
    positions: new Float32Array(positions),
    uvs: new Float32Array(uvs),
    shades: new Float32Array(shades),
    indices: new Uint32Array(indices),
    indexCount: indices.length,
  };
}

// Blocky clouds: a handful of flat white boxes drifting over the isles.
export function buildCloudMesh(rng, count) {
  const positions = [];
  const uvs = [];
  const shades = [];
  const indices = [];
  const y = WORLD_H - 2;
  for (let i = 0; i < count; i++) {
    const cx = rng() * WORLD_W;
    const cz = rng() * WORLD_D;
    const w = 6 + rng() * 10;
    const d = 4 + rng() * 6;
    const puffs = 3 + Math.floor(rng() * 3);
    for (let p = 0; p < puffs; p++) {
      const px = cx + (rng() * 2 - 1) * w * 0.4;
      const pz = cz + (rng() * 2 - 1) * d * 0.4;
      const pw = w * (0.4 + rng() * 0.4);
      const pd = d * (0.4 + rng() * 0.4);
      const base = positions.length / 3;
      positions.push(
        px, y, pz + pd,
        px + pw, y, pz + pd,
        px + pw, y, pz,
        px, y, pz,
      );
      uvs.push(0, 0, 0, 0, 0, 0, 0, 0);
      shades.push(1, 1, 1, 1);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return {
    positions: new Float32Array(positions),
    uvs: new Float32Array(uvs),
    shades: new Float32Array(shades),
    indices: new Uint32Array(indices),
    indexCount: indices.length,
  };
}
