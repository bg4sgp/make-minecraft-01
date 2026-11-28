// Tidebound Isles — bootstrap and game loop.
// Wires the world, renderer, player, tide and HUD together: builds chunk
// meshes, runs physics and the tide clock, draws the scene each frame and
// stages the ?shot= scenes the screenshots are taken from.

import { World, BLOCK, WORLD_W, WORLD_D } from './world.js';
import {
  buildChunkMesh, buildWaterMesh, buildCloudMesh,
  CHUNK, CHUNKS_X, CHUNKS_Y, CHUNKS_Z,
} from './mesher.js';
import {
  Renderer, perspective, multiplyMat, viewFromYawPitch, translateMat,
} from './gl.js';
import { buildAtlasCanvas, tileUV, TILE } from './textures.js';
import { Player } from './player.js';
import { Tide } from './tide.js';
import { Hud } from './hud.js';
import { Sounds } from './audio.js';
import { makeRng } from './rng.js';

const params = new URLSearchParams(window.location.search);
const SEED = Number(params.get('seed') || 7);
const SHOT = params.get('shot'); // title | play | tide | win | null

const canvas = document.getElementById('game');
const hudRoot = document.getElementById('hud');

let world;
let player;
let tide;
let sounds;
let hud;
let renderer;
let chunkMeshes = new Map();
let dirtyChunks = new Set();
let waterMesh = null;
let waterBlockY = -1;
let cloudMesh = null;
let state = 'title'; // title | playing | paused | won | lost
let lastTideLabel = '';
let lastHealth = 10;
let mineTickAccum = 0;
let splashCooldown = 0;
let framesRendered = 0;

function chunkKey(cx, cy, cz) {
  return cx + ',' + cy + ',' + cz;
}

function markDirty(x, y, z) {
  const cx = Math.floor(x / CHUNK);
  const cy = Math.floor(y / CHUNK);
  const cz = Math.floor(z / CHUNK);
  const lx = x - cx * CHUNK;
  const ly = y - cy * CHUNK;
  const lz = z - cz * CHUNK;
  const xs = [cx];
  const ys = [cy];
  const zs = [cz];
  if (lx === 0 && cx > 0) xs.push(cx - 1);
  if (lx === CHUNK - 1 && cx < CHUNKS_X - 1) xs.push(cx + 1);
  if (ly === 0 && cy > 0) ys.push(cy - 1);
  if (ly === CHUNK - 1 && cy < CHUNKS_Y - 1) ys.push(cy + 1);
  if (lz === 0 && cz > 0) zs.push(cz - 1);
  if (lz === CHUNK - 1 && cz < CHUNKS_Z - 1) zs.push(cz + 1);
  for (const a of xs) {
    for (const b of ys) {
      for (const c of zs) dirtyChunks.add(chunkKey(a, b, c));
    }
  }
}

function rebuildDirty() {
  for (const key of dirtyChunks) {
    const [cx, cy, cz] = key.split(',').map(Number);
    const mesh = buildChunkMesh(world, cx, cy, cz);
    const old = chunkMeshes.get(key);
    const gpu = renderer.upload(mesh, old);
    if (gpu) chunkMeshes.set(key, gpu);
    else chunkMeshes.delete(key);
  }
  dirtyChunks.clear();
}

function rebuildWater() {
  const mesh = buildWaterMesh(world, tide.waterBlockY());
  waterMesh = renderer.upload(mesh, waterMesh);
  waterBlockY = tide.waterBlockY();
}

function onBlockChanged(x, y, z) {
  markDirty(x, y, z);
  // Shoreline edits change where the sea surface is drawn.
  if (y <= tide.waterBlockY() + 1) rebuildWater();
}

function onPearl() {
  tide.addPearl();
  hud.announce('Glow pearl found — ' + tide.pearls + ' of 8', 3);
  if (tide.state === 'won') {
    state = 'won';
    sounds.win();
    document.exitPointerLock();
    hud.showWin(tide);
  }
}

function newRun() {
  world = new World(SEED);
  world.generate();
  tide = new Tide();
  player = new Player(world, {
    onBlockChanged,
    onPearl,
    sounds,
  });
  player.attach(canvas);
  chunkMeshes = new Map();
  dirtyChunks = new Set();
  for (let cx = 0; cx < CHUNKS_X; cx++) {
    for (let cy = 0; cy < CHUNKS_Y; cy++) {
      for (let cz = 0; cz < CHUNKS_Z; cz++) {
        dirtyChunks.add(chunkKey(cx, cy, cz));
      }
    }
  }
  rebuildDirty();
  rebuildWater();
  const cloudRng = makeRng(SEED ^ 0xc10d);
  cloudMesh = renderer.upload(buildCloudMesh(cloudRng, 14), cloudMesh);
  lastTideLabel = tide.tideLabel();
  lastHealth = tide.health;
}

function startPlay() {
  sounds.ensure();
  if (state === 'won' || state === 'lost') return;
  canvas.requestPointerLock();
}

// --- screenshot staging -----------------------------------------------------
// Small deterministic builds so the shots show real gameplay: a hut with a
// lamp on the home island, and a tower with a bridge for the high-tide shot.

function buildHut(wx, wz) {
  const baseY = world.surfaceY(wx, wz);
  if (baseY < 0) return null;
  const y = baseY + 1;
  for (let dx = 0; dx < 5; dx++) {
    for (let dz = 0; dz < 4; dz++) {
      world.set(wx + dx, y - 1, wz + dz, BLOCK.PLANKS);
      const wall = dx === 0 || dz === 0 || dx === 4 || dz === 3;
      if (wall) {
        world.set(wx + dx, y, wz + dz, BLOCK.PLANKS);
        world.set(wx + dx, y + 1, wz + dz, BLOCK.PLANKS);
      }
      world.set(wx + dx, y + 2, wz + dz, BLOCK.LOG);
    }
  }
  // Doorway and a window, plus a lamp on the corner post.
  world.set(wx + 2, y, wz + 3, BLOCK.AIR);
  world.set(wx + 2, y + 1, wz + 3, BLOCK.AIR);
  world.set(wx + 4, y + 1, wz + 1, BLOCK.GLASS);
  world.set(wx, y + 3, wz, BLOCK.LAMP);
  return { x: wx, y, z: wz };
}

function buildTower(wx, wz, height) {
  const baseY = world.surfaceY(wx, wz);
  const y0 = Math.max(baseY + 1, 4);
  for (let i = 0; i < height; i++) {
    world.set(wx, y0 + i, wz, BLOCK.STONE);
    world.set(wx + 1, y0 + i, wz, BLOCK.STONE);
    world.set(wx, y0 + i, wz + 1, BLOCK.STONE);
    world.set(wx + 1, y0 + i, wz + 1, BLOCK.STONE);
  }
  const top = y0 + height;
  for (let dx = -1; dx <= 2; dx++) {
    for (let dz = -1; dz <= 2; dz++) {
      world.set(wx + dx, top, wz + dz, BLOCK.PLANKS);
    }
  }
  world.set(wx - 1, top + 1, wz - 1, BLOCK.LAMP);
  return { x: wx + 0.5, y: top + 1, z: wz + 0.5 };
}

function stageShot(name) {
  const home = world.islands[0];
  const hx = Math.floor(home.x);
  const hz = Math.floor(home.z);
  if (name === 'title') {
    tide.dayPhase = 0.2; // bright morning so the isles read behind the panel
    tide.tidePhase = 0.8;
    state = 'title';
    hud.show(hud.titleScreen);
    return;
  }
  if (name === 'play') {
    tide.dayPhase = 0.22; // morning
    tide.tidePhase = 0.75; // low tide: beaches and shallows exposed
    tide.pearls = 2;
    tide.time = 83;
    state = 'playing';
    hud.show(null);
    // Stand at the spawn clearing (guaranteed open turf) facing the spire,
    // with a freshly built hut a few steps ahead so the shot shows a player
    // build in front of the island, trees and sea. The pad is flattened and
    // the view corridor cleared of canopy so nothing blocks the frame.
    const fwdX = -Math.sin(world.spawn.yaw);
    const fwdZ = -Math.cos(world.spawn.yaw);
    const hutX = Math.floor(world.spawn.x + fwdX * 7);
    const hutZ = Math.floor(world.spawn.z + fwdZ * 7);
    const padY = world.surfaceY(hutX, hutZ);
    for (let dx = -2; dx <= 6; dx++) {
      for (let dz = -2; dz <= 5; dz++) {
        const px = hutX + dx;
        const pz = hutZ + dz;
        for (let y = padY + 1; y <= padY + 7; y++) {
          world.set(px, y, pz, BLOCK.AIR);
        }
        world.set(px, padY, pz, BLOCK.TURF);
      }
    }
    const minX = Math.min(Math.floor(world.spawn.x), hutX) - 2;
    const maxX = Math.max(Math.floor(world.spawn.x), hutX) + 6;
    const minZ = Math.min(Math.floor(world.spawn.z), hutZ) - 2;
    const maxZ = Math.max(Math.floor(world.spawn.z), hutZ) + 5;
    for (let px = minX; px <= maxX; px++) {
      for (let pz = minZ; pz <= maxZ; pz++) {
        // Whole trees: surfaceY would find the canopy top, so scan the full
        // column height for leaves and logs instead.
        for (let y = 4; y < 40; y++) {
          const id = world.get(px, y, pz);
          if (id === BLOCK.LEAVES || id === BLOCK.LOG || id === BLOCK.PEARL_ORE) {
            world.set(px, y, pz, BLOCK.AIR);
          }
        }
      }
    }
    buildHut(hutX, hutZ);
    player.pos = {
      x: world.spawn.x,
      y: world.spawn.y,
      z: world.spawn.z,
    };
    player.yaw = world.spawn.yaw;
    player.pitch = -0.12;
    return;
  }
  if (name === 'tide') {
    const tower = buildTower(hx + 12, hz - 2, 9);
    tide.dayPhase = 0.56; // dusk
    tide.tidePhase = 0.25; // high tide: the low ground is under water
    tide.pearls = 5;
    tide.time = 214;
    state = 'playing';
    hud.show(null);
    player.pos = { x: tower.x, y: tower.y + 0.01, z: tower.z };
    // Look out over the flooded shallows toward the spire.
    player.yaw = Math.atan2(-(world.spire.x - tower.x), -(world.spire.z - tower.z));
    player.pitch = -0.22;
    return;
  }
  if (name === 'win') {
    tide.dayPhase = 0.54;
    tide.tidePhase = 0.3;
    tide.pearls = 8;
    tide.time = 402;
    tide.state = 'won';
    state = 'won';
    player.pos = {
      x: hx + 0.5,
      y: world.surfaceY(hx, hz) + 1.01,
      z: hz + 0.5,
    };
    player.yaw = Math.atan2(-(world.spire.x - hx), -(world.spire.z - hz));
    player.pitch = 0.02;
    hud.showWin(tide);
  }
}

// --- main loop --------------------------------------------------------------

let lastStamp = performance.now();

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - lastStamp) / 1000);
  lastStamp = now;
  splashCooldown = Math.max(0, splashCooldown - dt);

  const aspect = renderer.resize();
  const skyNow = tide.sky();

  if (state === 'playing') {
    const wasInWater = player.inWater;
    player.update(dt, tide.waterLevel() + 0.82);
    if (player.inWater && !wasInWater && splashCooldown <= 0) {
      sounds.splash();
      splashCooldown = 1;
    }
    if (player.mining && player.target) {
      mineTickAccum += dt;
      if (mineTickAccum > 0.22) {
        mineTickAccum = 0;
        sounds.mineTick();
      }
    }
    const healthBefore = tide.health;
    tide.update(dt, player.headUnder);
    if (tide.health < healthBefore) sounds.hurt();
    if (tide.state === 'lost' && state === 'playing') {
      state = 'lost';
      sounds.lose();
      document.exitPointerLock();
      hud.showLose(tide);
    }
    if (tide.waterBlockY() !== waterBlockY) rebuildWater();
    const label = tide.tideLabel();
    if (label !== lastTideLabel) {
      lastTideLabel = label;
      if (label === 'Tide rising') hud.announce('The tide is rising — mind the low ground', 3);
      if (label === 'High tide') hud.announce('High tide! The shallows are under water', 3);
      if (label === 'Low tide') hud.announce('Low tide — the shallows are exposed', 3);
    }
  }

  rebuildDirty();

  // Camera: an orbit on the title screen, the player's eyes in game.
  let camPos;
  let camYaw;
  let camPitch;
  if (state === 'title') {
    const home = world.islands[0];
    const angle = now * 0.00004;
    camPos = {
      x: home.x + Math.cos(angle) * 25,
      y: 24,
      z: home.z + Math.sin(angle) * 25,
    };
    camYaw = Math.atan2(-(home.x - camPos.x), -(home.z - camPos.z));
    camPitch = -0.3;
  } else {
    camPos = player.cameraPos();
    camYaw = player.yaw;
    camPitch = player.pitch;
  }

  const proj = perspective(1.25, aspect, 0.1, 220);
  const view = viewFromYawPitch(camPos.x, camPos.y, camPos.z, camYaw, camPitch);
  const mvp = multiplyMat(proj, view);

  const underwater = state !== 'title' && player.headUnder;
  const fogColor = underwater ? [0.1, 0.3, 0.55] : skyNow.fog;
  const fogRange = underwater ? [1, 14] : [45, 130];
  const tint = underwater ? [0.55, 0.75, 1.0] : skyNow.tint;

  renderer.beginFrame(underwater ? [0.08, 0.25, 0.5] : skyNow.sky);
  for (const gpu of chunkMeshes.values()) {
    renderer.draw(gpu, mvp, { tint, fogColor, fogRange });
  }
  // Sea surface, its texture scrolling gently inside its own atlas tile.
  const scroll = (now * 0.000012) % 1;
  const waterTile = tileUV(TILE.WATER);
  renderer.draw(waterMesh, mvp, {
    tint,
    fogColor,
    fogRange,
    alpha: 0.72,
    transparent: true,
    uvScroll: [scroll, scroll * 0.6],
    tile: {
      origin: [waterTile.u0, waterTile.v0],
      size: [waterTile.u1 - waterTile.u0, waterTile.v1 - waterTile.v0],
    },
  });
  // Clouds drift slowly east and wrap around the world.
  const drift = (now * 0.0012) % (WORLD_W + 40);
  if (!params.get('noclouds')) renderer.draw(cloudMesh, mvp, {
    model: translateMat(drift - 20, 0, 0),
    tint: [tint[0] * 1.02, tint[1] * 1.02, tint[2] * 1.02],
    fogColor,
    fogRange: [90, 200],
    alpha: 0.75,
    transparent: true,
    flat: true,
    doubleSide: true,
  });

  if (state === 'playing' && player.target) {
    const t = player.target;
    const alpha = player.mining ? 0.35 + player.mineProgress * 0.6 : 0.55;
    renderer.drawHighlight(mvp, t.x, t.y, t.z, alpha);
  }

  hud.update(dt, player, tide);
  framesRendered++;
  if (SHOT && framesRendered >= 4) {
    window.__shotReady = true;
  }
}

function init() {
  const atlas = buildAtlasCanvas(SEED);
  renderer = new Renderer(canvas, atlas);
  sounds = new Sounds();
  hud = new Hud(hudRoot, atlas, {
    onPlay: startPlay,
    onRestart: () => {
      newRun();
      state = 'title';
      hud.show(hud.titleScreen);
      hud.announce('A fresh tide, the same isles', 2);
    },
  });
  newRun();

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    if (locked && (state === 'title' || state === 'paused')) {
      state = 'playing';
      hud.show(null);
      hud.announce('Find the 8 glow pearls — watch the tide meter', 3.5);
    } else if (!locked && state === 'playing' && !SHOT) {
      state = 'paused';
      hud.show(hud.pauseScreen);
    }
  });

  if (SHOT) {
    stageShot(SHOT);
    // Staging edits the world directly, so every chunk must be remeshed.
    for (let cx = 0; cx < CHUNKS_X; cx++) {
      for (let cy = 0; cy < CHUNKS_Y; cy++) {
        for (let cz = 0; cz < CHUNKS_Z; cz++) {
          dirtyChunks.add(chunkKey(cx, cy, cz));
        }
      }
    }
    rebuildDirty();
    rebuildWater();
  } else {
    hud.show(hud.titleScreen);
  }
  requestAnimationFrame(frame);
}

init();
