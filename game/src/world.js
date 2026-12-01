// The game's rules and state, with no drawing and no browser in it: the salvage ship,
// its bullets, drifting cargo pods, splitting asteroids, hunter drones, power-ups,
// particles, waves, the combo multiplier and the score. step() advances one fixed step
// and returns what happened as bit flags, so the caller can react (sound, shake, screens)
// without the world knowing about them. Nothing here allocates after createWorld returns.

import {
  ASTEROID, BULLET, DRONE, FIELD, LIVES, POD, POOL, POWERUP, SHIP, STEP, WAVE,
} from './config.js';
import { randomAngle, randomRange } from './random.js';

export const EVENT_PICKUP = 1;
export const EVENT_HIT = 2;
export const EVENT_OVER = 4;
export const EVENT_WAVE = 8;
export const EVENT_POWERUP = 16;
export const EVENT_EXPLODE = 32;
export const EVENT_SHOOT = 64;

function circleHit(ax, ay, ar, bx, by, br) {
  const dx = ax - bx;
  const dy = ay - by;
  const reach = ar + br;
  return dx * dx + dy * dy < reach * reach;
}

function makePool(size, factory) {
  const pool = [];
  for (let index = 0; index < size; index += 1) pool.push(factory());
  return pool;
}

export function createWorld(random) {
  const ship = {
    x: FIELD.width / 2, y: FIELD.height / 2, vx: 0, vy: 0, angle: -Math.PI / 2,
    invulnerable: 0, shield: 0, rapid: 0, magnet: 0, fireTimer: 0,
  };
  const bullets = makePool(POOL.bullets, () => ({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0 }));
  const enemyBullets = makePool(POOL.enemyBullets, () => ({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0 }));
  const pods = makePool(POOL.pods, () => ({ active: false, x: 0, y: 0, vx: 0, vy: 0, angle: 0, spin: 0 }));
  const asteroids = makePool(POOL.asteroids, () => ({
    active: false, x: 0, y: 0, vx: 0, vy: 0, angle: 0, spin: 0, radius: 0, hp: 0, size: 'big',
  }));
  const drones = makePool(POOL.drones, () => ({ active: false, x: 0, y: 0, vx: 0, vy: 0, hp: 0, fireTimer: 0, angle: 0 }));
  const powerups = makePool(POOL.powerups, () => ({ active: false, x: 0, y: 0, vx: 0, vy: 0, type: 'shield', life: 0 }));
  const particles = makePool(POOL.particles, () => ({
    active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1, size: 2, color: '#ffffff',
  }));

  const state = {
    ship, bullets, enemyBullets, pods, asteroids, drones, powerups, particles,
    score: 0, combo: 1, comboTimer: 0, lives: LIVES, wave: 1,
    wavePhase: 'intro', waveTimer: WAVE.introSeconds, elapsed: 0,
    podTimer: POD.spawnInterval, shake: 0, kills: 0,
  };

  function reset() {
    ship.x = FIELD.width / 2;
    ship.y = FIELD.height / 2;
    ship.vx = 0;
    ship.vy = 0;
    ship.angle = -Math.PI / 2;
    ship.invulnerable = 0;
    ship.shield = 0;
    ship.rapid = 0;
    ship.magnet = 0;
    ship.fireTimer = 0;
    for (const list of [bullets, enemyBullets, pods, asteroids, drones, powerups, particles]) {
      for (const item of list) item.active = false;
    }
    state.score = 0;
    state.combo = 1;
    state.comboTimer = 0;
    state.lives = LIVES;
    state.wave = 1;
    state.wavePhase = 'intro';
    state.waveTimer = WAVE.introSeconds;
    state.elapsed = 0;
    state.podTimer = POD.spawnInterval;
    state.shake = 0;
    state.kills = 0;
    startWave(1);
  }

  function free(list) {
    for (let index = 0; index < list.length; index += 1) {
      if (!list[index].active) return list[index];
    }
    return null;
  }

  function burst(x, y, color, count, speed, size) {
    let made = 0;
    for (let index = 0; index < particles.length && made < count; index += 1) {
      const particle = particles[index];
      if (particle.active) continue;
      const angle = randomAngle(random);
      const power = speed * (0.3 + random() * 0.7);
      particle.active = true;
      particle.x = x;
      particle.y = y;
      particle.vx = Math.cos(angle) * power;
      particle.vy = Math.sin(angle) * power;
      particle.maxLife = 0.4 + random() * 0.5;
      particle.life = particle.maxLife;
      particle.size = size * (0.6 + random() * 0.8);
      particle.color = color;
      made += 1;
    }
  }

  /** A point on a random field edge, at least 220 away from the ship. */
  function edgePoint() {
    for (let tries = 0; tries < 12; tries += 1) {
      const side = Math.floor(random() * 4);
      let x = 0;
      let y = 0;
      if (side === 0) { x = random() * FIELD.width; y = -30; }
      else if (side === 1) { x = FIELD.width + 30; y = random() * FIELD.height; }
      else if (side === 2) { x = random() * FIELD.width; y = FIELD.height + 30; }
      else { x = -30; y = random() * FIELD.height; }
      const dx = x - ship.x;
      const dy = y - ship.y;
      if (dx * dx + dy * dy > 220 * 220) return { x, y };
    }
    return { x: 40, y: 40 };
  }

  function spawnAsteroid(size, x, y) {
    const rock = free(asteroids);
    if (rock === null) return;
    const spec = ASTEROID[size];
    const speed = spec.speed + Math.min(ASTEROID.maxSpeedBonus, ASTEROID.speedPerWave * (state.wave - 1));
    const angle = randomAngle(random);
    rock.active = true;
    rock.size = size;
    rock.radius = spec.radius;
    rock.hp = spec.hp;
    rock.x = x;
    rock.y = y;
    rock.vx = Math.cos(angle) * speed * randomRange(random, 0.6, 1.3);
    rock.vy = Math.sin(angle) * speed * randomRange(random, 0.6, 1.3);
    rock.angle = randomAngle(random);
    rock.spin = randomRange(random, -ASTEROID.spin, ASTEROID.spin);
  }

  function spawnDrone() {
    const drone = free(drones);
    if (drone === null) return;
    const point = edgePoint();
    drone.active = true;
    drone.x = point.x;
    drone.y = point.y;
    drone.vx = 0;
    drone.vy = 0;
    drone.hp = DRONE.hp;
    drone.fireTimer = randomRange(random, 1.2, DRONE.fireInterval);
    drone.angle = 0;
  }

  function startWave(number) {
    state.wave = number;
    state.wavePhase = 'intro';
    state.waveTimer = WAVE.introSeconds;
    const rockCount = Math.min(WAVE.asteroidsMax, WAVE.asteroidsBase + WAVE.asteroidsPerWave * number);
    for (let index = 0; index < rockCount; index += 1) {
      const point = edgePoint();
      spawnAsteroid('big', point.x, point.y);
    }
    const droneCount = number < 2 ? 0 : Math.min(WAVE.dronesMax, WAVE.dronesBase + WAVE.dronesPerWave * (number - 1));
    for (let index = 0; index < droneCount; index += 1) spawnDrone();
  }

  function spawnPod() {
    const pod = free(pods);
    if (pod === null) return;
    const point = edgePoint();
    const angle = Math.atan2(FIELD.height / 2 - point.y, FIELD.width / 2 - point.x) + randomRange(random, -0.5, 0.5);
    pod.active = true;
    pod.x = point.x;
    pod.y = point.y;
    pod.vx = Math.cos(angle) * POD.drift;
    pod.vy = Math.sin(angle) * POD.drift;
    pod.angle = randomAngle(random);
    pod.spin = randomRange(random, -0.8, 0.8);
  }

  function spawnPowerup(x, y) {
    const powerup = free(powerups);
    if (powerup === null) return;
    powerup.active = true;
    powerup.x = x;
    powerup.y = y;
    const angle = randomAngle(random);
    powerup.vx = Math.cos(angle) * POWERUP.drift;
    powerup.vy = Math.sin(angle) * POWERUP.drift;
    powerup.type = POWERUP.types[Math.floor(random() * POWERUP.types.length)];
    powerup.life = POWERUP.life;
  }

  function maybeDrop(x, y) {
    if (random() < POWERUP.dropChance) spawnPowerup(x, y);
  }

  function destroyAsteroid(rock, events) {
    rock.active = false;
    state.kills += 1;
    state.score += ASTEROID[rock.size].points * state.combo;
    burst(rock.x, rock.y, '#b8a6c9', rock.size === 'big' ? 22 : 12, 240, 3);
    burst(rock.x, rock.y, '#ff9f1c', 8, 160, 2);
    if (rock.size === 'big') {
      spawnAsteroid('medium', rock.x, rock.y);
      spawnAsteroid('medium', rock.x, rock.y);
    } else if (rock.size === 'medium') {
      spawnAsteroid('small', rock.x, rock.y);
      spawnAsteroid('small', rock.x, rock.y);
    }
    maybeDrop(rock.x, rock.y);
    return events | EVENT_EXPLODE;
  }

  function destroyDrone(drone, events) {
    drone.active = false;
    state.kills += 1;
    state.score += DRONE.points * state.combo;
    burst(drone.x, drone.y, '#ff3df0', 24, 280, 3);
    burst(drone.x, drone.y, '#ffd7fb', 10, 180, 2);
    maybeDrop(drone.x, drone.y);
    return events | EVENT_EXPLODE;
  }

  /** The ship takes a hit: shield eats it, otherwise a life is lost. Returns new events. */
  function damageShip(events) {
    if (ship.invulnerable > 0) return events;
    if (ship.shield > 0) {
      ship.invulnerable = 1.0;
      burst(ship.x, ship.y, '#59ff8a', 18, 260, 3);
      return events | EVENT_HIT;
    }
    state.lives -= 1;
    state.combo = 1;
    state.comboTimer = 0;
    ship.invulnerable = SHIP.invulnerable;
    state.shake = 14;
    burst(ship.x, ship.y, '#35f0ff', 30, 320, 3);
    burst(ship.x, ship.y, '#ff4d5e', 16, 220, 3);
    events |= EVENT_HIT;
    if (state.lives <= 0) events |= EVENT_OVER;
    return events;
  }

  function fireBullet() {
    const bullet = free(bullets);
    if (bullet === null) return;
    const nose = SHIP.radius + 6;
    bullet.active = true;
    bullet.x = ship.x + Math.cos(ship.angle) * nose;
    bullet.y = ship.y + Math.sin(ship.angle) * nose;
    bullet.vx = Math.cos(ship.angle) * SHIP.bulletSpeed + ship.vx * 0.4;
    bullet.vy = Math.sin(ship.angle) * SHIP.bulletSpeed + ship.vy * 0.4;
    bullet.life = BULLET.life;
  }

  function wrap(position, max) {
    if (position < -60) return max + 60;
    if (position > max + 60) return -60;
    return position;
  }

  /**
   * One fixed step. `control` is { mx, my, fire, ax, ay }: the steering vector,
   * whether the trigger is held, and the aim point in field coordinates. With
   * `harmless` set (the title screen's backdrop) things drift but nothing touches
   * the ship and nothing scores.
   */
  function step(dt, control, harmless) {
    let events = 0;
    state.elapsed += dt;
    if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 30);
    if (state.comboTimer > 0) {
      state.comboTimer -= dt;
      if (state.comboTimer <= 0) state.combo = 1;
    }

    // Cargo pods drift in on their own, in every phase.
    state.podTimer -= dt;
    if (state.podTimer <= 0) {
      let activePods = 0;
      for (const pod of pods) if (pod.active) activePods += 1;
      if (activePods < POD.maxOnField) spawnPod();
      state.podTimer = POD.spawnInterval;
    }

    if (!harmless) {
      // Steering: accelerate toward the input, drag when idle, clamp to top speed.
      const length = Math.hypot(control.mx, control.my) || 1;
      ship.vx += (control.mx / length) * SHIP.accel * dt * (control.mx !== 0 || control.my !== 0 ? 1 : 0);
      ship.vy += (control.my / length) * SHIP.accel * dt * (control.mx !== 0 || control.my !== 0 ? 1 : 0);
      const damp = Math.exp(-SHIP.drag * dt);
      if (control.mx === 0) ship.vx *= damp;
      if (control.my === 0) ship.vy *= damp;
      const speed = Math.hypot(ship.vx, ship.vy);
      if (speed > SHIP.maxSpeed) {
        ship.vx = (ship.vx / speed) * SHIP.maxSpeed;
        ship.vy = (ship.vy / speed) * SHIP.maxSpeed;
      }
      ship.x = Math.min(FIELD.width - SHIP.radius, Math.max(SHIP.radius, ship.x + ship.vx * dt));
      ship.y = Math.min(FIELD.height - SHIP.radius, Math.max(SHIP.radius, ship.y + ship.vy * dt));
      if (ship.x === SHIP.radius || ship.x === FIELD.width - SHIP.radius) ship.vx = 0;
      if (ship.y === SHIP.radius || ship.y === FIELD.height - SHIP.radius) ship.vy = 0;
      ship.angle = Math.atan2(control.ay - ship.y, control.ax - ship.x);

      if (ship.invulnerable > 0) ship.invulnerable = Math.max(0, ship.invulnerable - dt);
      if (ship.shield > 0) ship.shield = Math.max(0, ship.shield - dt);
      if (ship.rapid > 0) ship.rapid = Math.max(0, ship.rapid - dt);
      if (ship.magnet > 0) ship.magnet = Math.max(0, ship.magnet - dt);

      // Thruster sparkle while moving.
      if (speed > 60 && random() < 0.5) {
        const back = ship.angle + Math.PI;
        burst(
          ship.x + Math.cos(back) * SHIP.radius, ship.y + Math.sin(back) * SHIP.radius,
          '#35f0ff', 1, 60, 2,
        );
      }

      // Firing.
      ship.fireTimer -= dt;
      if (control.fire && ship.fireTimer <= 0) {
        fireBullet();
        ship.fireTimer = ship.rapid > 0 ? SHIP.rapidInterval : SHIP.fireInterval;
        events |= EVENT_SHOOT;
      }

      // Wave flow: intro banner, then active, then clear bonus and the next wave.
      if (state.wavePhase === 'intro') {
        state.waveTimer -= dt;
        if (state.waveTimer <= 0) state.wavePhase = 'active';
      } else if (state.wavePhase === 'active') {
        let hazards = 0;
        for (const rock of asteroids) if (rock.active) hazards += 1;
        for (const drone of drones) if (drone.active) hazards += 1;
        if (hazards === 0) {
          state.score += WAVE.clearBonus * state.wave;
          state.wavePhase = 'clear';
          state.waveTimer = WAVE.clearSeconds;
          events |= EVENT_WAVE;
        }
      } else if (state.wavePhase === 'clear') {
        state.waveTimer -= dt;
        if (state.waveTimer <= 0) startWave(state.wave + 1);
      }
    } else {
      // Title backdrop: the ship hovers in the middle, gently bobbing.
      ship.x = FIELD.width / 2;
      ship.y = FIELD.height / 2 + Math.sin(state.elapsed * 1.2) * 12;
      ship.angle = -Math.PI / 2 + Math.sin(state.elapsed * 0.6) * 0.2;
    }

    // Cargo pods: drift, spin, and get pulled in by the magnet.
    for (const pod of pods) {
      if (!pod.active) continue;
      if (!harmless && ship.magnet > 0) {
        const dx = ship.x - pod.x;
        const dy = ship.y - pod.y;
        const dist = Math.hypot(dx, dy);
        if (dist < SHIP.magnetRadius && dist > 1) {
          pod.vx += (dx / dist) * 900 * dt;
          pod.vy += (dy / dist) * 900 * dt;
        }
      }
      pod.x += pod.vx * dt;
      pod.y += pod.vy * dt;
      pod.angle += pod.spin * dt;
      if (pod.x < -40 || pod.x > FIELD.width + 40 || pod.y < -40 || pod.y > FIELD.height + 40) {
        pod.active = false;
        continue;
      }
      if (!harmless && circleHit(pod.x, pod.y, POD.radius, ship.x, ship.y, SHIP.radius)) {
        pod.active = false;
        state.score += POD.points * state.combo;
        state.combo = Math.min(POD.comboMax, state.combo + 1);
        state.comboTimer = POD.comboWindow;
        burst(pod.x, pod.y, '#ffd23d', 14, 200, 2);
        events |= EVENT_PICKUP;
      }
    }

    // Asteroids: drift, spin, wrap around the edges.
    for (const rock of asteroids) {
      if (!rock.active) continue;
      rock.x += rock.vx * dt;
      rock.y += rock.vy * dt;
      rock.angle += rock.spin * dt;
      rock.x = wrap(rock.x, FIELD.width);
      rock.y = wrap(rock.y, FIELD.height);
      if (!harmless && circleHit(rock.x, rock.y, rock.radius, ship.x, ship.y, SHIP.radius)) {
        events = destroyAsteroid(rock, events);
        events = damageShip(events);
        if (events & EVENT_OVER) return events;
      }
    }

    // Drones: close to stand-off range, strafe, and fire aimed shots.
    for (const drone of drones) {
      if (!drone.active) continue;
      const dx = ship.x - drone.x;
      const dy = ship.y - drone.y;
      const dist = Math.hypot(dx, dy) || 1;
      const speed = DRONE.speed + DRONE.speedPerWave * (state.wave - 1);
      let wantX = 0;
      let wantY = 0;
      if (dist > DRONE.standOff + 40) { wantX = dx / dist; wantY = dy / dist; }
      else if (dist < DRONE.standOff - 40) { wantX = -dx / dist; wantY = -dy / dist; }
      else { wantX = -dy / dist; wantY = dx / dist; }
      drone.vx += wantX * speed * 2 * dt;
      drone.vy += wantY * speed * 2 * dt;
      const droneSpeed = Math.hypot(drone.vx, drone.vy);
      if (droneSpeed > speed) {
        drone.vx = (drone.vx / droneSpeed) * speed;
        drone.vy = (drone.vy / droneSpeed) * speed;
      }
      drone.x = Math.min(FIELD.width - 20, Math.max(20, drone.x + drone.vx * dt));
      drone.y = Math.min(FIELD.height - 20, Math.max(20, drone.y + drone.vy * dt));
      drone.angle = Math.atan2(dy, dx);
      if (!harmless) {
        drone.fireTimer -= dt;
        if (drone.fireTimer <= 0 && dist < 620) {
          const shot = free(enemyBullets);
          if (shot !== null) {
            shot.active = true;
            shot.x = drone.x + Math.cos(drone.angle) * (DRONE.radius + 4);
            shot.y = drone.y + Math.sin(drone.angle) * (DRONE.radius + 4);
            shot.vx = Math.cos(drone.angle) * DRONE.bulletSpeed;
            shot.vy = Math.sin(drone.angle) * DRONE.bulletSpeed;
            shot.life = 4;
          }
          drone.fireTimer = Math.max(DRONE.fireIntervalMin, DRONE.fireInterval - 0.12 * (state.wave - 1));
        }
        if (circleHit(drone.x, drone.y, DRONE.radius, ship.x, ship.y, SHIP.radius)) {
          events = destroyDrone(drone, events);
          events = damageShip(events);
          if (events & EVENT_OVER) return events;
        }
      }
    }

    // Power-ups: drift, expire, and apply on touch.
    for (const powerup of powerups) {
      if (!powerup.active) continue;
      powerup.x += powerup.vx * dt;
      powerup.y += powerup.vy * dt;
      powerup.life -= dt;
      if (powerup.life <= 0) { powerup.active = false; continue; }
      if (!harmless && circleHit(powerup.x, powerup.y, POWERUP.radius, ship.x, ship.y, SHIP.radius)) {
        powerup.active = false;
        if (powerup.type === 'shield') ship.shield = SHIP.shieldTime;
        else if (powerup.type === 'rapid') ship.rapid = SHIP.rapidTime;
        else ship.magnet = SHIP.magnetTime;
        burst(powerup.x, powerup.y, '#59ff8a', 16, 200, 2);
        events |= EVENT_POWERUP;
      }
    }

    // Player bullets: fly, expire, and break what they hit.
    for (const bullet of bullets) {
      if (!bullet.active) continue;
      bullet.x += bullet.vx * dt;
      bullet.y += bullet.vy * dt;
      bullet.life -= dt;
      if (bullet.life <= 0 || bullet.x < -20 || bullet.x > FIELD.width + 20 || bullet.y < -20 || bullet.y > FIELD.height + 20) {
        bullet.active = false;
        continue;
      }
      let spent = false;
      for (const rock of asteroids) {
        if (!rock.active) continue;
        if (!circleHit(bullet.x, bullet.y, SHIP.bulletRadius, rock.x, rock.y, rock.radius)) continue;
        bullet.active = false;
        spent = true;
        rock.hp -= 1;
        burst(bullet.x, bullet.y, '#8ff7ff', 5, 140, 2);
        if (rock.hp <= 0) {
          events = destroyAsteroid(rock, events);
          state.shake = Math.max(state.shake, rock.size === 'big' ? 5 : 3);
        }
        break;
      }
      if (spent) continue;
      for (const drone of drones) {
        if (!drone.active) continue;
        if (!circleHit(bullet.x, bullet.y, SHIP.bulletRadius, drone.x, drone.y, DRONE.radius)) continue;
        bullet.active = false;
        drone.hp -= 1;
        burst(bullet.x, bullet.y, '#ff3df0', 6, 160, 2);
        if (drone.hp <= 0) {
          events = destroyDrone(drone, events);
          state.shake = Math.max(state.shake, 5);
        }
        break;
      }
    }

    // Enemy bullets: fly, expire, and hurt the ship.
    for (const shot of enemyBullets) {
      if (!shot.active) continue;
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      shot.life -= dt;
      if (shot.life <= 0 || shot.x < -20 || shot.x > FIELD.width + 20 || shot.y < -20 || shot.y > FIELD.height + 20) {
        shot.active = false;
        continue;
      }
      if (!harmless && circleHit(shot.x, shot.y, DRONE.bulletRadius, ship.x, ship.y, SHIP.radius)) {
        shot.active = false;
        events = damageShip(events);
        if (events & EVENT_OVER) return events;
      }
    }

    // Particles: fly, fade, die.
    for (const particle of particles) {
      if (!particle.active) continue;
      particle.life -= dt;
      if (particle.life <= 0) { particle.active = false; continue; }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vx *= Math.exp(-2.2 * dt);
      particle.vy *= Math.exp(-2.2 * dt);
    }

    return events;
  }

  reset();
  return { state, reset, step, startWave };
}
