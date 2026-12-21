import {
  COURSE,
  FLIGHT,
  STAGES,
  TIMING,
  VIEW,
  clamp,
  corridorCenter,
  corridorHalfWidth,
  damp,
  mulberry32,
  smoothstep,
  stageIndexAt,
  stormAmountAt,
  wallInnerX,
  wallTopY,
} from './config.js';

const TAU = Math.PI * 2;
const OBSTACLE_RADIUS = 2.6;
const PICKUP_RADIUS = 8.2;

function normalizeSeed(rawSeed) {
  const numeric = Number(rawSeed);
  if (Number.isFinite(numeric) && numeric >= 0) return Math.floor(numeric) >>> 0;
  return 1;
}

function noiseFrom(seed) {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return value - Math.floor(value);
}

function makeClouds(random) {
  const clouds = [];
  for (let index = 0; index < 24; index += 1) {
    const layer = index < 10 ? 0 : index < 18 ? 1 : 2;
    const puffs = [];
    const puffCount = 5 + Math.floor(random() * 4);
    for (let puff = 0; puff < puffCount; puff += 1) {
      puffs.push({
        x: (random() - 0.5) * 1.5,
        y: (random() - 0.5) * 0.45,
        rx: 0.34 + random() * 0.44,
        ry: 0.44 + random() * 0.5,
      });
    }
    clouds.push({
      x: random() * 1900,
      y: 34 + random() * 124 + layer * 25,
      width: 125 + random() * 180 + layer * 45,
      height: 28 + random() * 36 + layer * 10,
      depth: 0.08 + layer * 0.07 + random() * 0.04,
      drift: 5 + random() * 10,
      alpha: 0.18 + random() * 0.23 + layer * 0.05,
      warm: random(),
      layer,
      puffs,
    });
  }
  return clouds;
}

function makeSkyline(random) {
  const layers = [];
  for (let layer = 0; layer < 3; layer += 1) {
    const shapes = [];
    const count = 18 + layer * 3;
    for (let index = 0; index < count; index += 1) {
      const kindRoll = random();
      shapes.push({
        x: (index / count) * 2400 + (random() - 0.5) * 60,
        width: 54 + random() * (105 + layer * 32),
        height: 16 + random() * (20 + layer * 17),
        type: kindRoll > 0.66 ? 'stack' : kindRoll > 0.28 ? 'ridge' : 'island',
        skew: (random() - 0.5) * 0.4,
      });
    }
    layers.push({
      depth: 0.035 + layer * 0.05,
      alpha: 0.36 + layer * 0.17,
      shapes,
    });
  }
  return layers;
}

function makeStacks(random, phase) {
  const stacks = [];
  const addStack = (z, x, radius, height, kind, variant) => {
    stacks.push({
      id: stacks.length,
      kind,
      x,
      z,
      radius,
      height,
      variant,
      hit: false,
      nearMissed: false,
    });
  };

  let stageOneZ = 168;
  let row = 0;
  while (stageOneZ < COURSE.stormStart - 34) {
    const center = corridorCenter(stageOneZ, { phase });
    const sides = row % 3 === 1 ? [-1, 1] : row % 3 === 2 ? [1, -1] : [-1, 1, -1];
    let order = 0;
    for (const side of sides) {
      const spread = 31 + random() * 64;
      const x = center + side * spread + (random() - 0.5) * 8;
      const radius = 5.2 + random() * 7.2;
      const height = 20 + random() * 35;
      addStack(stageOneZ + order * 16 + (random() - 0.5) * 10, x, radius, height, 'stack', Math.floor(random() * 4));
      order += 1;
    }
    stageOneZ += 43 + random() * 24;
    row += 1;
  }

  let canyonZ = COURSE.stormStart + 68;
  let canyonRow = 0;
  while (canyonZ < COURSE.stormEnd - 44) {
    const side = canyonRow % 2 === 0 ? 1 : -1;
    const edge = wallInnerX(canyonZ, side, { phase });
    const inset = 9 + random() * 5.5;
    const x = edge - side * inset;
    const radius = 5.2 + random() * 3.8;
    const height = 26 + random() * 39;
    addStack(canyonZ, x, radius, height, 'canyon', Math.floor(random() * 4));
    if (canyonRow % 3 === 0) {
      const otherSide = -side;
      const otherEdge = wallInnerX(canyonZ + 20, otherSide, { phase });
      addStack(
        canyonZ + 18 + random() * 8,
        otherEdge - otherSide * (8 + random() * 4),
        4.6 + random() * 3.3,
        20 + random() * 26,
        'canyon',
        Math.floor(random() * 4),
      );
    }
    canyonZ += 38 + random() * 18;
    canyonRow += 1;
  }

  let approachZ = COURSE.stormEnd + 95;
  while (approachZ < COURSE.goalZ - 115) {
    const center = corridorCenter(approachZ, { phase });
    const side = random() > 0.5 ? 1 : -1;
    const x = center + side * (42 + random() * 58);
    addStack(
      approachZ,
      x,
      6 + random() * 8,
      18 + random() * 32,
      'stack',
      Math.floor(random() * 4),
    );
    approachZ += 52 + random() * 26;
  }

  return stacks;
}

function makePickups(random, phase) {
  const pickups = [];
  let z = 192;
  let index = 0;
  while (z < COURSE.goalZ - 120) {
    const inStorm = z > COURSE.stormStart && z < COURSE.stormEnd;
    const center = corridorCenter(z, { phase });
    const sway = inStorm ? 11 : 16;
    const x = center + Math.sin(z * 0.026 + index * 1.7) * sway;
    const y = (inStorm ? 31 : 29) + Math.sin(z * 0.018 + index) * 6;
    pickups.push({
      id: pickups.length,
      kind: index % 3 === 2 ? 'time' : 'fuel',
      x,
      y,
      z,
      phase: random() * TAU,
      collected: false,
    });
    z += inStorm ? 112 + random() * 24 : 104 + random() * 34;
    index += 1;
  }
  return pickups;
}

function makeLightning(random, phase) {
  const strikes = [];
  let z = COURSE.stormStart + 105;
  while (z < COURSE.stormEnd - 120) {
    strikes.push({
      z,
      strength: 0.65 + random() * 0.35,
      x: (random() - 0.5) * 160,
      seed: phase + z * 0.013 + random() * 3,
    });
    z += 92 + random() * 50;
  }
  return strikes;
}

function makeBolts(random) {
  const bolts = [];
  for (let index = 0; index < 5; index += 1) {
    const points = [];
    let x = 0;
    const segments = 11;
    for (let segment = 0; segment <= segments; segment += 1) {
      const t = segment / segments;
      x += (random() - 0.5) * 36;
      points.push({ x, y: t });
    }
    const branches = [];
    for (let branch = 0; branch < 3; branch += 1) {
      const start = 2 + Math.floor(random() * 6);
      const dir = random() > 0.5 ? 1 : -1;
      branches.push({
        start,
        length: 2 + Math.floor(random() * 2),
        dir,
        reach: 26 + random() * 34,
      });
    }
    bolts.push({ points, branches, width: 1.8 + random() * 1.5 });
  }
  return bolts;
}

function makeRain(random) {
  const drops = [];
  for (let index = 0; index < 250; index += 1) {
    drops.push({
      x: random() * VIEW.width,
      y: random() * VIEW.height,
      speed: 420 + random() * 560,
      length: 9 + random() * 24,
      alpha: 0.12 + random() * 0.36,
      width: 0.65 + random() * 1.25,
      layer: random(),
    });
  }
  return drops;
}

export function createWorld(rawSeed = 1) {
  const seed = normalizeSeed(rawSeed);
  const random = mulberry32(seed ^ 0x9e3779b9);
  const phase = random() * TAU;
  const world = {
    seed,
    phase,
    stacks: makeStacks(random, phase),
    pickups: makePickups(random, phase),
    clouds: makeClouds(random),
    skyline: makeSkyline(random),
    lightningStrikes: makeLightning(random, phase),
    bolts: makeBolts(random),
    rain: makeRain(random),
    stormCells: [],
    gates: [
      { z: COURSE.stormStart, stage: 1, label: 'STORM CANYON' },
      { z: COURSE.stormEnd, stage: 2, label: 'LIGHTHOUSE' },
    ],
    startGate: {
      x: corridorCenter(COURSE.startGateZ, { phase }),
      z: COURSE.startGateZ,
      radius: 20,
    },
  };

  for (let index = 0; index < 5; index += 1) {
    world.stormCells.push({
      x: (random() - 0.5) * 280,
      z: COURSE.stormStart + 80 + index * 168,
      radius: 70 + random() * 65,
      drift: 8 + random() * 14,
      phase: random() * TAU,
    });
  }
  return world;
}

export function makeBaseState(world, bestScore = 0) {
  const startX = corridorCenter(FLIGHT.startZ, world);
  return {
    status: 'title',
    seed: world.seed,
    shot: null,
    x: startX,
    y: FLIGHT.startY,
    z: FLIGHT.startZ,
    speed: FLIGHT.startSpeed,
    vy: 0,
    roll: 0.04,
    pitch: 0.025,
    heading: 0,
    fuel: FLIGHT.maxFuel,
    hull: FLIGHT.maxHull,
    daylight: TIMING.daylightSeconds,
    score: 0,
    best: Math.max(0, Math.round(bestScore)),
    newBest: false,
    stage: 0,
    time: 0,
    visualTime: 0,
    shake: 0,
    hitFlash: 0,
    invuln: 0,
    lightning: 0,
    stalled: false,
    boosting: false,
    throttle: 0.55,
    cause: '',
    banner: null,
    toast: null,
    particles: [],
    events: [],
    passedGates: [false, false],
    startGatePassed: false,
    collectibles: 0,
    nearMisses: 0,
    fxCounter: 0,
    edgeWarned: false,
    winBonus: 0,
  };
}

function resetWorldEntities(world) {
  for (const pickup of world.pickups) pickup.collected = false;
  for (const stack of world.stacks) {
    stack.hit = false;
    stack.nearMissed = false;
  }
}

export function resetRun(world, state) {
  resetWorldEntities(world);
  const fresh = makeBaseState(world, state.best);
  Object.assign(state, fresh);
  state.status = 'playing';
  state.started = true;
  state.banner = {
    title: STAGES[0].name,
    subtitle: STAGES[0].subtitle,
    accent: STAGES[0].accent,
    time: 2.9,
    duration: 2.9,
  };
  state.toast = { text: 'CLEAR THE START MARKER', time: 2.4, tone: 'info' };
  return state;
}

export function setupShot(world, state, shotName) {
  const name = String(shotName || '').toLowerCase();
  resetWorldEntities(world);
  Object.assign(state, makeBaseState(world, state.best));
  state.shot = name;
  state.events.length = 0;

  if (name === 'start') {
    state.status = 'title';
    state.z = 72;
    state.x = corridorCenter(state.z, world);
    state.y = 29;
    state.roll = 0.11;
    state.pitch = 0.025;
    state.heading = 0.025;
    state.speed = 43;
    state.daylight = 89.1;
    state.best = Math.max(state.best, 14820);
    state.visualTime = 11.4;
    state.throttle = 0.48;
    return state;
  }

  if (name === 'play') {
    state.status = 'playing';
    state.started = true;
    state.z = 356;
    state.x = corridorCenter(state.z, world) + 2;
    state.y = 28;
    state.speed = 52;
    state.vy = 1.2;
    state.roll = 0.27;
    state.pitch = 0.045;
    state.heading = 0.11;
    state.daylight = 74.2;
    state.fuel = 82;
    state.hull = 100;
    state.score = 3180;
    state.best = Math.max(state.best, 14820);
    state.visualTime = 15.8;
    state.throttle = 0.68;
    state.startGatePassed = true;
    state.toast = { text: 'HOLD THE LINE · LIGHTHOUSE 1.71 KM', time: 2.2, tone: 'info' };
    markPassedPickups(world, state);
    return state;
  }

  if (name === 'storm') {
    state.status = 'playing';
    state.started = true;
    state.z = 1088;
    state.x = corridorCenter(state.z, world) + 1;
    state.y = 35;
    state.speed = 57;
    state.vy = 0.8;
    state.roll = -0.3;
    state.pitch = 0.035;
    state.heading = -0.085;
    state.daylight = 41.6;
    state.fuel = 61;
    state.hull = 78;
    state.score = 7460;
    state.best = Math.max(state.best, 14820);
    state.stage = 1;
    state.visualTime = 34.2;
    state.throttle = 0.78;
    state.lightning = 0.86;
    state.startGatePassed = true;
    state.passedGates = [true, false];
    state.banner = {
      title: STAGES[1].name,
      subtitle: STAGES[1].subtitle,
      accent: STAGES[1].accent,
      time: 0,
      duration: 2.9,
    };
    markPassedPickups(world, state);
    markPassedStacks(world, state);
    return state;
  }

  if (name === 'win') {
    state.status = 'won';
    state.started = true;
    state.z = COURSE.goalZ - 54;
    state.x = 0;
    state.y = 38;
    state.speed = 48;
    state.vy = 0.5;
    state.roll = -0.14;
    state.pitch = 0.04;
    state.heading = 0.035;
    state.daylight = 9.4;
    state.fuel = 27;
    state.hull = 72;
    state.score = 12640;
    state.winBonus = 1640;
    state.newBest = true;
    state.best = Math.max(state.best, state.score);
    state.stage = 2;
    state.visualTime = 49.5;
    state.throttle = 0.62;
    state.startGatePassed = true;
    state.passedGates = [true, true];
    markPassedPickups(world, state);
    markPassedStacks(world, state);
    return state;
  }

  if (name === 'end' || name === 'lose') {
    state.status = 'lost';
    state.started = true;
    state.z = 986;
    state.x = corridorCenter(state.z, world) - 3;
    state.y = 24;
    state.speed = 34;
    state.vy = -6;
    state.roll = -0.21;
    state.pitch = -0.09;
    state.heading = -0.06;
    state.daylight = 0;
    state.fuel = 38;
    state.hull = 64;
    state.score = 5920;
    state.best = Math.max(state.best, 14820);
    state.stage = 1;
    state.visualTime = 31.8;
    state.throttle = 0.4;
    state.lightning = 0.48;
    state.cause = 'DAYLIGHT';
    state.startGatePassed = true;
    state.passedGates = [true, false];
    markPassedPickups(world, state);
    markPassedStacks(world, state);
    return state;
  }

  return state;
}

function markPassedPickups(world, state) {
  for (const pickup of world.pickups) {
    if (pickup.z < state.z - 8) pickup.collected = true;
  }
}

function markPassedStacks(world, state) {
  for (const stack of world.stacks) {
    if (stack.z < state.z - 25) {
      stack.hit = false;
      stack.nearMissed = true;
    }
  }
}

export function bindWorldToState(world, state) {
  return state;
}

function emit(state, type, payload = {}) {
  state.events.push({ type, ...payload });
}

function spawnParticles(state, count, origin, mode = 'debris') {
  for (let index = 0; index < count; index += 1) {
    const seed = state.fxCounter * 7.31 + index * 3.17 + state.z * 0.13;
    state.fxCounter += 1;
    const angle = noiseFrom(seed) * TAU;
    const speed = mode === 'spray' ? 5 + noiseFrom(seed + 9.2) * 14 : 7 + noiseFrom(seed + 9.2) * 21;
    state.particles.push({
      x: origin.x + (noiseFrom(seed + 2.4) - 0.5) * 5,
      y: origin.y + (noiseFrom(seed + 5.1) - 0.5) * 3,
      z: origin.z + (noiseFrom(seed + 7.6) - 0.5) * 5,
      vx: Math.cos(angle) * speed,
      vy: mode === 'spray' ? 5 + noiseFrom(seed + 11.3) * 13 : Math.sin(angle) * speed + 5,
      vz: mode === 'spray' ? speed * 0.45 + 12 : (noiseFrom(seed + 13.8) - 0.3) * 18,
      life: 0.45 + noiseFrom(seed + 4.2) * 0.55,
      maxLife: 0.45 + noiseFrom(seed + 4.2) * 0.55,
      size: mode === 'spray' ? 1.1 + noiseFrom(seed + 6.7) * 2.5 : 0.9 + noiseFrom(seed + 8.8) * 2.8,
      tone: mode === 'spray' ? 'spray' : noiseFrom(seed + 3.5) > 0.5 ? 'spark' : 'basalt',
    });
  }
  if (state.particles.length > 130) state.particles.splice(0, state.particles.length - 130);
}

function lose(state, cause) {
  if (state.status !== 'playing') return;
  state.status = 'lost';
  state.cause = cause;
  state.boosting = false;
  if (cause !== 'DAYLIGHT') {
    state.shake = Math.max(state.shake, 24);
    state.hitFlash = 0.9;
    spawnParticles(state, 26, { x: state.x, y: state.y, z: state.z + 4 }, cause === 'SEA' ? 'spray' : 'debris');
  }
  emit(state, 'lose', { cause });
}

function win(state) {
  if (state.status !== 'playing') return;
  state.status = 'won';
  state.z = Math.max(state.z, COURSE.goalZ);
  state.boosting = false;
  const bonus = 1200 + Math.round(state.daylight * 18) + Math.round(state.fuel * 5) + Math.round(state.hull * 5);
  state.winBonus = bonus;
  state.score += bonus;
  emit(state, 'win', { bonus });
}

function hitObstacle(state, obstacle, sourceX) {
  if (state.invuln > 0) return;
  const side = sourceX >= obstacle.x ? 1 : -1;
  const push = obstacle.radius + OBSTACLE_RADIUS + 2.5;
  state.x = obstacle.x + side * push;
  state.y = clamp(state.y + 4.5, FLIGHT.seaLevel + 3, FLIGHT.maxAltitude);
  state.speed = Math.max(20, state.speed * 0.56);
  state.vy = Math.max(state.vy, 2);
  state.hull = Math.max(0, state.hull - (obstacle.kind === 'canyon' ? 30 : 37));
  state.shake = Math.max(state.shake, 27);
  state.hitFlash = 1;
  state.invuln = 1.45;
  state.heading *= 0.42;
  state.roll = side * 0.46;
  obstacle.hit = true;
  spawnParticles(state, 18, { x: state.x, y: state.y, z: obstacle.z }, 'debris');
  emit(state, 'crash', { heavy: true });
  if (state.hull <= 0) lose(state, 'WRECKED');
}

function hitCanyonWall(state, side, world) {
  const edge = wallInnerX(state.z, side, world);
  const inside = edge - side * 5.2;
  state.x = inside;
  if (state.invuln > 0) return;
  state.hull = Math.max(0, state.hull - 31);
  state.speed = Math.max(20, state.speed * 0.63);
  state.vy = Math.max(state.vy, 1.4);
  state.shake = Math.max(state.shake, 25);
  state.hitFlash = 1;
  state.invuln = 1.4;
  state.roll = -side * 0.5;
  state.heading = -side * 0.16;
  spawnParticles(state, 20, { x: edge, y: state.y, z: state.z + 4 }, 'debris');
  emit(state, 'crash', { heavy: true });
  if (state.hull <= 0) lose(state, 'WRECKED');
}

export function updateFlight(world, state, input, dt) {
  state.events.length = 0;
  if (state.status !== 'playing') return state.events;

  state.time += dt;
  state.visualTime += dt;
  state.daylight = Math.max(0, state.daylight - dt);
  state.hitFlash = Math.max(0, state.hitFlash - dt * 2.8);
  state.invuln = Math.max(0, state.invuln - dt);
  state.shake = Math.max(0, state.shake - dt * (18 + state.shake * 1.6));
  state.lightning = Math.max(0, state.lightning - dt * 1.55);

  if (state.banner) {
    state.banner.time -= dt;
    if (state.banner.time <= 0) state.banner = null;
  }
  if (state.toast) {
    state.toast.time -= dt;
    if (state.toast.time <= 0) state.toast = null;
  }

  const prevX = state.x;
  const prevZ = state.z;
  const pitchInput = clamp(input.pitch || 0, -1, 1);
  const rollInput = clamp(input.roll || 0, -1, 1);
  const storm = stormAmountAt(state.z);
  const stage = stageIndexAt(state.z);
  state.stage = stage;

  const boostHeld = Boolean(input.boost) && state.fuel > 0.15 && state.speed < FLIGHT.maxSpeed - 0.4;
  const engineFactor = state.fuel > 0 ? 0.55 + 0.45 * (state.fuel / FLIGHT.maxFuel) : 0.06;
  const thrust = (boostHeld ? FLIGHT.boostThrust : FLIGHT.baseThrust) * engineFactor;
  state.boosting = boostHeld;
  state.throttle = damp(state.throttle, boostHeld ? 1 : 0.56, 6, dt);

  const rollTarget = rollInput * 0.72;
  state.roll = damp(state.roll, rollTarget, 3.8, dt);

  const stallFactor = clamp((FLIGHT.stallSpeed - state.speed) / (FLIGHT.stallSpeed * 0.42), 0, 1);
  state.stalled = state.speed < FLIGHT.stallSpeed + 1.4;
  let pitchTarget = pitchInput * 0.56;
  if (stallFactor > 0) pitchTarget -= stallFactor * 0.72;
  if (state.fuel <= 0) pitchTarget = Math.min(pitchTarget, -0.035);
  state.pitch = damp(state.pitch, pitchTarget, 2.8, dt);

  const drag = FLIGHT.drag * state.speed * state.speed + 0.06;
  const gravityAlongNose = -Math.sin(state.pitch) * FLIGHT.gravity;
  let acceleration = thrust - drag + gravityAlongNose;
  if (state.y > 102) acceleration -= (state.y - 102) * 0.085;
  state.speed = clamp(state.speed + acceleration * dt, FLIGHT.minSpeed, FLIGHT.maxSpeed);

  const turnLift = clamp(state.speed / 39, 0.34, 1.3) * (1 - stallFactor * 0.62);
  state.heading += Math.sin(state.roll) * 1.12 * turnLift * dt;
  if (Math.abs(rollInput) < 0.08) state.heading *= Math.exp(-0.3 * dt);
  state.heading = clamp(state.heading, -1.04, 1.04);

  let climbTarget = Math.sin(state.pitch) * clamp(state.speed / 45, 0.14, 1.36) * 46;
  if (stallFactor > 0) climbTarget -= stallFactor * 23;
  if (state.fuel <= 0) climbTarget -= 4.2;
  if (state.y > FLIGHT.maxAltitude - 5) climbTarget -= (state.y - (FLIGHT.maxAltitude - 5)) * 2.5;
  state.vy = damp(state.vy, climbTarget, 2.35, dt);

  const lateralPush = Math.sin(state.z * 0.022 + world.phase + state.time * 1.55) * 5.2 * storm;
  state.x += Math.sin(state.heading) * state.speed * 1.1 * dt + lateralPush * dt;
  state.z += Math.cos(state.heading) * state.speed * dt;
  state.y = clamp(state.y + state.vy * dt, 0.5, FLIGHT.maxAltitude + 4);

  const fuelBurn = FLIGHT.idleDrain + (boostHeld ? FLIGHT.boostDrain : 0) + (pitchInput > 0.4 ? 0.12 : 0);
  state.fuel = Math.max(0, state.fuel - fuelBurn * dt);
  state.score += state.speed * dt * (1.52 + stage * 0.26);

  if (!state.startGatePassed && prevZ < world.startGate.z && state.z >= world.startGate.z) {
    state.startGatePassed = true;
    state.score += 100;
    state.toast = { text: 'START MARKER CLEARED  +100', time: 1.9, tone: 'success' };
    emit(state, 'gate', { stage: 0 });
  }

  if (prevZ < COURSE.stormStart && state.z >= COURSE.stormStart) {
    state.passedGates[0] = true;
    state.score += 500;
    state.stage = 1;
    state.banner = {
      title: STAGES[1].name,
      subtitle: STAGES[1].subtitle,
      accent: STAGES[1].accent,
      time: 3.1,
      duration: 3.1,
    };
    state.lightning = Math.max(state.lightning, 0.72);
    emit(state, 'stage', { stage: 1 });
    emit(state, 'thunder');
  }

  if (prevZ < COURSE.stormEnd && state.z >= COURSE.stormEnd) {
    state.passedGates[1] = true;
    state.score += 600;
    state.stage = 2;
    state.banner = {
      title: STAGES[2].name,
      subtitle: STAGES[2].subtitle,
      accent: STAGES[2].accent,
      time: 3.1,
      duration: 3.1,
    };
    emit(state, 'stage', { stage: 2 });
  }

  for (const strike of world.lightningStrikes) {
    if (prevZ < strike.z && state.z >= strike.z) {
      state.lightning = Math.max(state.lightning, strike.strength);
      state.shake = Math.max(state.shake, 2.5 + strike.strength * 2.2);
      emit(state, 'thunder', { strength: strike.strength });
    }
  }

  for (const gate of world.gates) {
    if (prevZ < gate.z && state.z >= gate.z) {
      emit(state, 'gate', { stage: gate.stage });
    }
  }

  if (state.z >= COURSE.goalZ - 5) {
    win(state);
    return state.events;
  }

  if (state.y <= FLIGHT.seaLevel) {
    state.y = FLIGHT.seaLevel;
    spawnParticles(state, 24, { x: state.x, y: 0.8, z: state.z }, 'spray');
    lose(state, 'SEA');
    return state.events;
  }

  if (state.y < 17) {
    const sprayChance = (17 - state.y) / 17;
    if (noiseFrom(state.fxCounter * 2.1 + state.z * 0.17) < sprayChance * dt * 32) {
      spawnParticles(
        state,
        1,
        { x: state.x + (noiseFrom(state.z + 4.2) - 0.5) * 30, y: 0.9, z: state.z + 12 + noiseFrom(state.x) * 24 },
        'spray',
      );
    }
  }

  const inStorm = storm > 0.34;
  if (inStorm) {
    for (const side of [-1, 1]) {
      const edge = wallInnerX(state.z, side, world);
      const top = wallTopY(state.z, side, world);
      const crossed = side < 0 ? state.x < edge + 4.4 : state.x > edge - 4.4;
      if (crossed && state.y < top - 2) {
        hitCanyonWall(state, side, world);
        if (state.status !== 'playing') return state.events;
      }
    }
  } else {
    const center = corridorCenter(state.z, world);
    const outerLimit = 135;
    if (state.x > center + outerLimit) {
      state.x = center + outerLimit;
      state.heading = Math.min(state.heading, 0.04);
      if (!state.edgeWarned) {
        state.edgeWarned = true;
        state.toast = { text: 'EDGE OF THE CHART · TURN BACK', time: 2.2, tone: 'warn' };
      }
    } else if (state.x < center - outerLimit) {
      state.x = center - outerLimit;
      state.heading = Math.max(state.heading, -0.04);
      if (!state.edgeWarned) {
        state.edgeWarned = true;
        state.toast = { text: 'EDGE OF THE CHART · TURN BACK', time: 2.2, tone: 'warn' };
      }
    }
  }

  for (const obstacle of world.stacks) {
    if (obstacle.z < prevZ - 32 || obstacle.z > state.z + 42) continue;
    const dz = obstacle.z - state.z;
    const dx = state.x - obstacle.x;
    const absDx = Math.abs(dx);
    const verticalOverlap = state.y < obstacle.height + 1.4;

    if (Math.abs(dz) < obstacle.radius + 5 && absDx < obstacle.radius + OBSTACLE_RADIUS && verticalOverlap) {
      hitObstacle(state, obstacle, prevX);
      if (state.status !== 'playing') return state.events;
      continue;
    }

    if (
      !obstacle.nearMissed &&
      !obstacle.hit &&
      dz > -obstacle.radius - 3 &&
      dz < obstacle.radius + 12 &&
      absDx < obstacle.radius + 15 &&
      absDx >= obstacle.radius + OBSTACLE_RADIUS &&
      state.y < obstacle.height + 13.5
    ) {
      obstacle.nearMissed = true;
      state.nearMisses += 1;
      const bonus = 160 + Math.min(140, state.nearMisses * 12);
      state.score += bonus;
      state.toast = { text: `CLOSE SHAVE  +${bonus}`, time: 1.45, tone: 'success' };
      emit(state, 'near');
    }
  }

  for (const pickup of world.pickups) {
    if (pickup.collected) continue;
    if (Math.abs(pickup.z - state.z) > PICKUP_RADIUS) {
      if (pickup.z < state.z - 14) pickup.collected = true;
      continue;
    }
    const dx = pickup.x - state.x;
    const dy = pickup.y - state.y;
    if (dx * dx + dy * dy < PICKUP_RADIUS * PICKUP_RADIUS) {
      pickup.collected = true;
      state.collectibles += 1;
      if (pickup.kind === 'fuel') {
        state.fuel = Math.min(FLIGHT.maxFuel, state.fuel + 18);
        state.score += 220;
        state.toast = { text: 'FUEL FLARE  +18%  ·  +220', time: 1.8, tone: 'success' };
      } else {
        state.daylight = Math.min(TIMING.daylightSeconds + 8, state.daylight + 5);
        state.score += 260;
        state.toast = { text: 'DAYLIGHT BEACON  +5s  ·  +260', time: 1.8, tone: 'success' };
      }
      emit(state, 'pickup', { kind: pickup.kind });
    }
  }

  for (const particle of state.particles) {
    particle.life -= dt;
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.z += particle.vz * dt;
    particle.vy -= (particle.tone === 'spray' ? 15 : 11) * dt;
    if (particle.y < 0.2 && particle.tone === 'spray') particle.life = 0;
  }
  if (state.particles.length > 0) {
    state.particles = state.particles.filter((particle) => particle.life > 0 && particle.z > state.z - 35);
  }

  if (state.daylight <= 0) {
    lose(state, 'DAYLIGHT');
    return state.events;
  }

  return state.events;
}

export function progressToGoal(state) {
  return clamp(state.z / COURSE.goalZ, 0, 1);
}

export function routeClearanceAt(world, z, x, y) {
  let nearest = Infinity;
  for (const stack of world.stacks) {
    if (Math.abs(stack.z - z) > 60) continue;
    const distance = Math.hypot(stack.x - x, stack.z - z);
    if (y < stack.height + 4) nearest = Math.min(nearest, distance - stack.radius);
  }
  return nearest;
}

export function weatherStateAt(state) {
  const storm = stormAmountAt(state.z);
  const approach = smoothstep(COURSE.stormEnd - 40, COURSE.goalZ - 100, state.z);
  return { storm, approach, stage: stageIndexAt(state.z) };
}

export function lightningFlashAlpha(state) {
  if (state.lightning <= 0) return 0;
  const flicker = 0.62 + 0.38 * Math.abs(Math.sin(state.time * 67 + state.z * 0.09));
  return clamp(state.lightning * flicker, 0, 0.9);
}

export function makeCamera(state, world, titleLayout = false) {
  const storm = stormAmountAt(state.z);
  const shakeAmount = state.shake;
  const shakeX = Math.sin(state.time * 83 + state.z * 0.4) * shakeAmount * 0.42;
  const shakeY = Math.cos(state.time * 71 + state.z * 0.3) * shakeAmount * 0.36;
  const titleOffset = titleLayout ? -10.8 : 0;
  return {
    x: state.x * 0.72 + titleOffset + Math.sin(state.heading) * 2.5,
    y: state.y + 8.6,
    z: state.z - 26,
    yaw: state.heading * 0.54,
    pitch: state.pitch * 0.46,
    roll: state.roll * 0.34 + Math.sin(state.time * 1.1) * 0.006 * storm,
    focal: VIEW.focal,
    centerX: VIEW.width * 0.5 + shakeX,
    centerY: VIEW.height * VIEW.horizon + shakeY,
  };
}