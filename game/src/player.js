// The player of Tidebound Isles: first-person movement with voxel collision,
// swimming, mining with a progress timer, block placing and the inventory.
// Mouse look uses pointer lock; the camera convention matches gl.js:
// forward = (-sin(yaw)*cos(pitch), sin(pitch), -cos(yaw)*cos(pitch)).

import { BLOCK, BLOCK_INFO, PLACEABLE, WORLD_W, WORLD_D } from './world.js';
import { clamp } from './rng.js';

const EYE = 1.62;
const HALF = 0.3;
const HEIGHT = 1.8;
const REACH = 6;
const WALK = 4.6;
const SPRINT = 7.2;
const SWIM = 3.2;
const GRAVITY = -26;
const JUMP_VEL = 8.6;

export class Player {
  constructor(world, hooks) {
    this.world = world;
    this.hooks = hooks; // { onBlockChanged(x,y,z), onPearl(), sounds }
    this.pos = { x: world.spawn.x, y: world.spawn.y, z: world.spawn.z };
    this.vel = { x: 0, y: 0, z: 0 };
    this.yaw = world.spawn.yaw;
    this.pitch = -0.05;
    this.onGround = false;
    this.inWater = false;
    this.headUnder = false;
    this.keys = new Set();
    this.selected = 0; // index into PLACEABLE
    this.inventory = new Map();
    // A starter kit so the first build does not wait on the first mine.
    this.give(BLOCK.PLANKS, 24);
    this.give(BLOCK.DIRT, 16);
    this.give(BLOCK.STONE, 12);
    this.give(BLOCK.GLASS, 8);
    this.give(BLOCK.LAMP, 4);
    this.give(BLOCK.TURF, 8);
    this.give(BLOCK.SAND, 8);
    this.mineTarget = null;
    this.mineProgress = 0;
    this.mining = false;
    this.placeCooldown = 0;
    this.bobPhase = 0;
    this.stepAccum = 0;
  }

  give(blockId, n) {
    this.inventory.set(blockId, (this.inventory.get(blockId) || 0) + n);
  }

  count(blockId) {
    return this.inventory.get(blockId) || 0;
  }

  selectedBlock() {
    return PLACEABLE[this.selected];
  }

  eyePos() {
    return { x: this.pos.x, y: this.pos.y + EYE, z: this.pos.z };
  }

  forward() {
    const cp = Math.cos(this.pitch);
    return {
      x: -Math.sin(this.yaw) * cp,
      y: Math.sin(this.pitch),
      z: -Math.cos(this.yaw) * cp,
    };
  }

  attach(canvas) {
    this.canvas = canvas;
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code.startsWith('Digit')) {
        const n = Number(e.code.slice(5)) - 1;
        if (n >= 0 && n < PLACEABLE.length) this.selected = n;
      }
      if (e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvas) return;
      this.yaw -= e.movementX * 0.0024;
      this.pitch = clamp(this.pitch - e.movementY * 0.0024, -1.55, 1.55);
    });
    canvas.addEventListener('mousedown', (e) => {
      if (document.pointerLockElement !== canvas) return;
      if (e.button === 0) this.mining = true;
      if (e.button === 2) this.tryPlace();
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) {
        this.mining = false;
        this.mineProgress = 0;
        this.mineTarget = null;
      }
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => {
      const dir = e.deltaY > 0 ? 1 : -1;
      this.selected = (this.selected + dir + PLACEABLE.length) % PLACEABLE.length;
    }, { passive: true });
  }

  // Voxel raycast (Amanatides & Woo grid traversal). Returns the first solid
  // block hit plus the face normal, or null.
  raycast() {
    const o = this.eyePos();
    const d = this.forward();
    let x = Math.floor(o.x);
    let y = Math.floor(o.y);
    let z = Math.floor(o.z);
    const stepX = d.x > 0 ? 1 : -1;
    const stepY = d.y > 0 ? 1 : -1;
    const stepZ = d.z > 0 ? 1 : -1;
    const tDeltaX = d.x !== 0 ? Math.abs(1 / d.x) : Infinity;
    const tDeltaY = d.y !== 0 ? Math.abs(1 / d.y) : Infinity;
    const tDeltaZ = d.z !== 0 ? Math.abs(1 / d.z) : Infinity;
    let tMaxX = d.x !== 0 ? ((d.x > 0 ? x + 1 - o.x : o.x - x) * tDeltaX) : Infinity;
    let tMaxY = d.y !== 0 ? ((d.y > 0 ? y + 1 - o.y : o.y - y) * tDeltaY) : Infinity;
    let tMaxZ = d.z !== 0 ? ((d.z > 0 ? z + 1 - o.z : o.z - z) * tDeltaZ) : Infinity;
    let nx = 0, ny = 0, nz = 0;
    let t = 0;
    for (let i = 0; i < 128; i++) {
      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        x += stepX; t = tMaxX; tMaxX += tDeltaX; nx = -stepX; ny = 0; nz = 0;
      } else if (tMaxY < tMaxZ) {
        y += stepY; t = tMaxY; tMaxY += tDeltaY; nx = 0; ny = -stepY; nz = 0;
      } else {
        z += stepZ; t = tMaxZ; tMaxZ += tDeltaZ; nx = 0; ny = 0; nz = -stepZ;
      }
      if (t > REACH) return null;
      const id = this.world.get(x, y, z);
      if (id !== BLOCK.AIR) {
        return { x, y, z, id, nx, ny, nz, dist: t };
      }
    }
    return null;
  }

  tryPlace() {
    if (this.placeCooldown > 0) return;
    const hit = this.raycast();
    if (!hit) return;
    const blockId = this.selectedBlock();
    if (this.count(blockId) <= 0) return;
    const x = hit.x + hit.nx;
    const y = hit.y + hit.ny;
    const z = hit.z + hit.nz;
    if (this.world.get(x, y, z) !== BLOCK.AIR) return;
    // Never place a block inside the player's own body.
    if (x + 1 > this.pos.x - HALF && x < this.pos.x + HALF
      && z + 1 > this.pos.z - HALF && z < this.pos.z + HALF
      && y + 1 > this.pos.y && y < this.pos.y + HEIGHT) {
      return;
    }
    this.world.set(x, y, z, blockId);
    this.inventory.set(blockId, this.count(blockId) - 1);
    this.placeCooldown = 0.16;
    this.hooks.onBlockChanged(x, y, z);
    this.hooks.sounds.place();
  }

  updateMining(dt) {
    const hit = this.raycast();
    this.target = hit;
    if (!this.mining || !hit) {
      this.mineProgress = 0;
      this.mineTarget = null;
      return;
    }
    const key = hit.x + ',' + hit.y + ',' + hit.z;
    if (this.mineTarget !== key) {
      this.mineTarget = key;
      this.mineProgress = 0;
    }
    const info = BLOCK_INFO[hit.id];
    if (!isFinite(info.hardness)) return; // deep rock never breaks
    this.mineProgress += dt / info.hardness;
    if (this.mineProgress >= 1) {
      this.world.set(hit.x, hit.y, hit.z, BLOCK.AIR);
      if (info.pearl) {
        this.hooks.onPearl();
      } else if (info.drops) {
        this.give(info.drops, 1);
      }
      this.hooks.onBlockChanged(hit.x, hit.y, hit.z);
      this.hooks.sounds.breakBlock(info.pearl);
      this.mineProgress = 0;
      this.mineTarget = null;
    }
  }

  collides(px, py, pz) {
    const x0 = Math.floor(px - HALF);
    const x1 = Math.floor(px + HALF);
    const y0 = Math.floor(py);
    const y1 = Math.floor(py + HEIGHT - 0.001);
    const z0 = Math.floor(pz - HALF);
    const z1 = Math.floor(pz + HALF);
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          if (this.world.isSolid(x, y, z)) return true;
        }
      }
    }
    return false;
  }

  moveAxis(axis, amount) {
    if (amount === 0) return;
    const next = { ...this.pos };
    next[axis] += amount;
    if (!this.collides(next.x, next.y, next.z)) {
      this.pos = next;
      return;
    }
    // Step up to the obstacle in small increments so we rest flush on it.
    const steps = 8;
    let moved = 0;
    for (let i = 1; i <= steps; i++) {
      const trial = { ...this.pos };
      trial[axis] += (amount * i) / steps;
      if (this.collides(trial.x, trial.y, trial.z)) break;
      this.pos = trial;
      moved = i;
    }
    if (axis === 'y') {
      if (amount < 0) this.onGround = true;
      this.vel.y = 0;
    } else if (moved < steps) {
      this.vel[axis] = 0;
    }
  }

  update(dt, waterLevel) {
    this.placeCooldown = Math.max(0, this.placeCooldown - dt);
    const feetInWater = this.pos.y + 0.4 < waterLevel;
    this.inWater = feetInWater;
    this.headUnder = this.pos.y + EYE < waterLevel;

    // Wish direction from keys, rotated by yaw (mouse pitch does not steer).
    let ix = 0;
    let iz = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) iz += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) iz -= 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) ix -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) ix += 1;
    const len = Math.hypot(ix, iz) || 1;
    ix /= len;
    iz /= len;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // Forward on the ground plane is (-sin, -cos); right is (cos, -sin).
    const wishX = -sin * iz + cos * ix;
    const wishZ = -cos * iz - sin * ix;
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const speed = this.inWater ? SWIM : (sprint ? SPRINT : WALK);

    const accel = this.onGround || this.inWater ? 14 : 3.5;
    this.vel.x += (wishX * speed - this.vel.x) * Math.min(1, accel * dt);
    this.vel.z += (wishZ * speed - this.vel.z) * Math.min(1, accel * dt);

    if (this.inWater) {
      this.vel.y += -6 * dt;
      this.vel.y *= Math.max(0, 1 - 2.2 * dt);
      if (this.keys.has('Space')) this.vel.y = Math.min(this.vel.y + 30 * dt, 3.6);
      this.vel.y = Math.max(this.vel.y, -3.2);
      this.onGround = false;
    } else {
      this.vel.y += GRAVITY * dt;
      this.vel.y = Math.max(this.vel.y, -42);
      if (this.keys.has('Space') && this.onGround) {
        this.vel.y = JUMP_VEL;
        this.onGround = false;
        this.hooks.sounds.jump();
      }
    }

    this.onGround = false;
    this.moveAxis('x', this.vel.x * dt);
    this.moveAxis('z', this.vel.z * dt);
    this.moveAxis('y', this.vel.y * dt);

    // Keep the player inside the world box.
    this.pos.x = clamp(this.pos.x, 0.4, WORLD_W - 0.4);
    this.pos.z = clamp(this.pos.z, 0.4, WORLD_D - 0.4);
    if (this.pos.y < 1.2) this.pos.y = 1.2;

    // Footstep bob and soft step sounds while walking on land.
    const planar = Math.hypot(this.vel.x, this.vel.z);
    if (this.onGround && planar > 0.6) {
      this.bobPhase += dt * planar * 1.6;
      this.stepAccum += dt * planar;
      if (this.stepAccum > 2.2) {
        this.stepAccum = 0;
        this.hooks.sounds.step();
      }
    }

    this.updateMining(dt);
  }

  // Camera position with a gentle walk bob folded in.
  cameraPos() {
    const eye = this.eyePos();
    eye.y += Math.sin(this.bobPhase * 2) * 0.045;
    return eye;
  }
}
