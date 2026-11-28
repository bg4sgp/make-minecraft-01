// The twist of Tidebound Isles: the sea breathes.
// A slow tidal cycle raises and lowers the waterline across the islands, so
// beaches, shallows and low bridges are safe only part of the time. The day
// cycle runs alongside it, tinting sky, fog and light. This module also owns
// the player's breath and health, the pearl count and the win/lose checks.

import { clamp, lerp } from './rng.js';
import { TIDE_BASE, PEARL_TOTAL } from './world.js';

export const TIDE_PERIOD = 130; // seconds for one full rise-and-fall
export const TIDE_AMP = 3.4;    // blocks above/below the base line
export const DAY_PERIOD = 240;  // seconds for one full day
export const MAX_HEALTH = 10;
export const MAX_BREATH = 10;

// Sky keyframes across the day: [phase, sky rgb, fog rgb, light tint rgb].
const SKY_KEYS = [
  [0.00, [0.98, 0.62, 0.42], [0.95, 0.68, 0.52], [1.05, 0.85, 0.7]],  // dawn
  [0.12, [0.55, 0.78, 0.98], [0.72, 0.86, 0.98], [1.05, 1.03, 0.98]], // morning
  [0.38, [0.45, 0.74, 0.99], [0.68, 0.84, 0.99], [1.08, 1.06, 1.0]],  // midday
  [0.55, [0.98, 0.6, 0.38], [0.96, 0.66, 0.5], [1.06, 0.82, 0.66]],   // dusk
  [0.68, [0.1, 0.14, 0.3], [0.12, 0.17, 0.32], [0.42, 0.48, 0.62]],    // night
  [0.88, [0.08, 0.12, 0.28], [0.1, 0.15, 0.3], [0.38, 0.44, 0.6]],     // deep night
  [1.00, [0.98, 0.62, 0.42], [0.95, 0.68, 0.52], [1.05, 0.85, 0.7]],   // dawn again
];

function mix3(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

export class Tide {
  constructor() {
    this.time = 0;
    this.tidePhase = 0.8;  // start just past low tide, rising soon
    this.dayPhase = 0.16;  // start in the morning
    this.health = MAX_HEALTH;
    this.breath = MAX_BREATH;
    this.pearls = 0;
    this.hurtCooldown = 0;
    this.state = 'playing'; // 'playing' | 'won' | 'lost'
  }

  // Waterline in world units (the surface the renderer draws sits at
  // floor(level) + 0.82; physics uses the smooth level).
  waterLevel() {
    const wave = Math.sin(this.tidePhase * Math.PI * 2);
    return TIDE_BASE + wave * TIDE_AMP;
  }

  waterBlockY() {
    return Math.floor(this.waterLevel());
  }

  // Human-readable tide state for the HUD. The level is a sine of the
  // phase: it peaks at phase 0.25 (high tide) and troughs at 0.75 (low).
  tideLabel() {
    const p = this.tidePhase % 1;
    if (p >= 0.15 && p < 0.35) return 'High tide';
    if (p >= 0.35 && p < 0.65) return 'Tide falling';
    if (p >= 0.65 && p < 0.85) return 'Low tide';
    return 'Tide rising';
  }

  // 0 at low tide, 1 at high tide — drives the HUD meter.
  tideAmount() {
    return (Math.sin(this.tidePhase * Math.PI * 2) + 1) / 2;
  }

  sky() {
    const p = this.dayPhase % 1;
    for (let i = 0; i < SKY_KEYS.length - 1; i++) {
      const [p0, sky0, fog0, tint0] = SKY_KEYS[i];
      const [p1, sky1, fog1, tint1] = SKY_KEYS[i + 1];
      if (p >= p0 && p <= p1) {
        const t = (p - p0) / Math.max(1e-6, p1 - p0);
        return {
          sky: mix3(sky0, sky1, t),
          fog: mix3(fog0, fog1, t),
          tint: mix3(tint0, tint1, t),
        };
      }
    }
    const last = SKY_KEYS[SKY_KEYS.length - 1];
    return { sky: last[1], fog: last[2], tint: last[3] };
  }

  isNight() {
    const p = this.dayPhase % 1;
    return p > 0.62 && p < 0.95;
  }

  addPearl() {
    this.pearls++;
    if (this.pearls >= PEARL_TOTAL && this.state === 'playing') {
      this.state = 'won';
    }
  }

  update(dt, headUnder) {
    if (this.state !== 'playing') return;
    this.time += dt;
    this.tidePhase = (this.tidePhase + dt / TIDE_PERIOD) % 1;
    this.dayPhase = (this.dayPhase + dt / DAY_PERIOD) % 1;
    this.hurtCooldown = Math.max(0, this.hurtCooldown - dt);

    if (headUnder) {
      this.breath = Math.max(0, this.breath - dt);
      if (this.breath <= 0 && this.hurtCooldown <= 0) {
        this.health = Math.max(0, this.health - 1);
        this.hurtCooldown = 0.9;
        if (this.health <= 0) this.state = 'lost';
      }
    } else {
      this.breath = Math.min(MAX_BREATH, this.breath + dt * 3.5);
      // Slow recovery on dry land keeps a drowning scare from ending a run.
      if (this.health < MAX_HEALTH && this.hurtCooldown <= 0) {
        this.health = Math.min(MAX_HEALTH, this.health + dt * 0.25);
      }
    }
  }

  formatTime() {
    const total = Math.floor(this.time);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  // Score shown on the win screen: pearls are the goal, speed is the bonus.
  score() {
    return this.pearls * 1000 + Math.max(0, 600 - Math.floor(this.time)) * 2;
  }
}

export { clamp };
