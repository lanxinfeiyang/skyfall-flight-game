export const VIEW = Object.freeze({
  width: 1280,
  height: 720,
  focal: 650,
  horizon: 0.51,
});

export const TIMING = Object.freeze({
  daylightSeconds: 90,
  fixedStep: 1 / 60,
  maxSubsteps: 5,
});

export const FLIGHT = Object.freeze({
  startX: 0,
  startY: 32,
  startZ: 44,
  startSpeed: 46,
  minSpeed: 12,
  stallSpeed: 27,
  maxSpeed: 80,
  cruiseSpeed: 56,
  baseThrust: 15.5,
  boostThrust: 28,
  boostDrain: 3.8,
  idleDrain: 0.34,
  drag: 0.0048,
  gravity: 24,
  maxAltitude: 118,
  seaLevel: 2.8,
  maxFuel: 100,
  maxHull: 100,
});

export const COURSE = Object.freeze({
  startGateZ: 104,
  stormStart: 620,
  stormEnd: 1470,
  goalZ: 2070,
  lighthouseX: 30,
  lighthouseZ: 2090,
  endZ: 2200,
});

export const STAGES = Object.freeze([
  Object.freeze({
    id: 'open-sea',
    short: 'SEA STACKS',
    name: 'OPEN SEA',
    subtitle: 'Weave between the basalt sentinels',
    start: 0,
    end: COURSE.stormStart,
    accent: '#ffbf73',
  }),
  Object.freeze({
    id: 'storm-canyon',
    short: 'STORM CANYON',
    name: 'STORM CANYON',
    subtitle: 'Thread the thunder before the tide turns',
    start: COURSE.stormStart,
    end: COURSE.stormEnd,
    accent: '#85d6d1',
  }),
  Object.freeze({
    id: 'lighthouse',
    short: 'LIGHTHOUSE',
    name: 'LIGHTHOUSE APPROACH',
    subtitle: 'Reach the last light on the coast',
    start: COURSE.stormEnd,
    end: COURSE.goalZ,
    accent: '#ffe09a',
  }),
]);

export const PALETTE = Object.freeze({
  ink: '#08111c',
  deep: '#0c1b2a',
  sea: '#0d3140',
  seafoam: '#8bd8cf',
  cream: '#fff0d2',
  coral: '#ff795b',
  amber: '#ffb55f',
  gold: '#ffe29b',
  storm: '#202438',
  danger: '#ff5262',
});

export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
export const lerp = (a, b, amount) => a + (b - a) * amount;
export const invLerp = (a, b, value) => clamp((value - a) / (b - a), 0, 1);
export const smoothstep = (edge0, edge1, value) => {
  const t = invLerp(edge0, edge1, value);
  return t * t * (3 - 2 * t);
};
export const damp = (current, target, rate, dt) => target + (current - target) * Math.exp(-rate * dt);
export const fract = (value) => value - Math.floor(value);
export const mod = (value, divisor) => ((value % divisor) + divisor) % divisor;

export function hashString(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function stageIndexAt(z) {
  if (z < COURSE.stormStart) return 0;
  if (z < COURSE.stormEnd) return 1;
  return 2;
}

export function stageForZ(z) {
  return STAGES[stageIndexAt(z)];
}

export function stormAmountAt(z) {
  return smoothstep(COURSE.stormStart - 25, COURSE.stormStart + 95, z)
    * (1 - smoothstep(COURSE.stormEnd - 70, COURSE.stormEnd + 85, z));
}

export function approachAmountAt(z) {
  return smoothstep(COURSE.stormEnd - 50, COURSE.stormEnd + 170, z);
}

export function formatScore(value) {
  return Math.max(0, Math.round(value)).toString().padStart(6, '0');
}

export function formatClock(seconds) {
  const safe = Math.max(0, seconds);
  const whole = Math.floor(safe);
  const tenths = Math.floor((safe - whole) * 10);
  const minutes = Math.floor(whole / 60);
  const remainder = whole % 60;
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}.${tenths}`;
}

export function mixColor(a, b, amount, alpha = 1) {
  const parse = (hex) => {
    const clean = hex.replace('#', '');
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  };
  const first = parse(a);
  const second = parse(b);
  const channel = (index) => Math.round(lerp(first[index], second[index], amount));
  return `rgba(${channel(0)}, ${channel(1)}, ${channel(2)}, ${alpha})`;
}

export function corridorCenter(z, world) {
  const phase = world ? world.phase : 0;
  const broad = Math.sin(z * 0.0062 + phase) * 18 + Math.sin(z * 0.0141 + phase * 0.7) * 6;
  const stormWeight = smoothstep(COURSE.stormStart - 40, COURSE.stormStart + 80, z)
    * (1 - smoothstep(COURSE.stormEnd - 30, COURSE.stormEnd + 140, z));
  const stormSway = Math.sin(z * 0.0104 + phase * 1.8) * 44 + Math.sin(z * 0.0046 + 0.8) * 19;
  const settle = 1 - smoothstep(COURSE.stormEnd + 80, COURSE.goalZ + 40, z);
  return lerp(broad, stormSway, stormWeight) * (0.35 + 0.65 * settle);
}

export function corridorHalfWidth(z) {
  const stormWeight = smoothstep(COURSE.stormStart - 30, COURSE.stormStart + 95, z)
    * (1 - smoothstep(COURSE.stormEnd - 70, COURSE.stormEnd + 80, z));
  const openWidth = 104;
  const stormWidth = 50 + Math.sin(z * 0.012) * 5.5 + Math.sin(z * 0.027) * 2.2;
  return lerp(openWidth, stormWidth, stormWeight);
}

export function wallInnerX(z, side, world) {
  const center = corridorCenter(z, world);
  const half = corridorHalfWidth(z);
  const phase = world ? world.phase * (side > 0 ? 1.27 : 0.83) : 0;
  const jag = Math.sin(z * 0.061 + phase) * 2.8 + Math.sin(z * 0.139 + phase * 0.4) * 1.7;
  return center + side * (half + jag);
}

export function wallTopY(z, side, world) {
  const phase = world ? world.phase : 0;
  const baseline = 82 + Math.sin(z * 0.019 + phase + (side > 0 ? 1.8 : 0)) * 14;
  const crags = Math.abs(Math.sin(z * 0.083 + phase * 0.6 + side)) * 17;
  return baseline + crags;
}

export function waypointDistance(z) {
  return Math.max(0, COURSE.goalZ - z);
}

export function projectWorldPoint(wx, wy, wz, camera) {
  const dx = wx - camera.x;
  const dy = wy - camera.y;
  const dz = wz - camera.z;
  const yaw = camera.yaw;
  const yawCos = Math.cos(yaw);
  const yawSin = Math.sin(yaw);
  const rotatedX = dx * yawCos - dz * yawSin;
  const yawZ = dx * yawSin + dz * yawCos;
  const pitchCos = Math.cos(camera.pitch);
  const pitchSin = Math.sin(camera.pitch);
  const pitchedY = dy * pitchCos - yawZ * pitchSin;
  const depth = dy * pitchSin + yawZ * pitchCos;
  if (depth < 1.2) return null;
  const rollCos = Math.cos(camera.roll);
  const rollSin = Math.sin(camera.roll);
  const screenX = rotatedX * rollCos + pitchedY * rollSin;
  const screenY = -rotatedX * rollSin + pitchedY * rollCos;
  const scale = camera.focal / depth;
  return {
    x: camera.centerX + screenX * scale,
    y: camera.centerY - screenY * scale,
    scale,
    depth,
  };
}