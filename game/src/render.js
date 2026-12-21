import {
  COURSE,
  FLIGHT,
  STAGES,
  TIMING,
  VIEW,
  clamp,
  corridorCenter,
  corridorHalfWidth,
  formatClock,
  formatScore,
  fract,
  lerp,
  mod,
  mulberry32,
  projectWorldPoint,
  stageIndexAt,
  wallInnerX,
  wallTopY,
  waypointDistance,
} from './config.js';
import {
  lightningFlashAlpha,
  makeCamera,
  weatherStateAt,
} from './world.js';

const W = VIEW.width;
const H = VIEW.height;
const TAU = Math.PI * 2;

const DUSK = {
  top: [11, 18, 42], mid: [49, 41, 83], low: [130, 72, 94], horizon: [246, 153, 97], glow: [255, 215, 146],
  sun: [255, 225, 164], seaTop: [34, 88, 105], seaBottom: [6, 23, 40], cloudWarm: [246, 165, 132],
  cloudDark: [59, 53, 88], rockLit: [89, 74, 82], rockDark: [13, 23, 37], rockMid: [41, 43, 61],
  rim: [255, 180, 120], skyline: [26, 34, 58], canyonRim: [242, 158, 106], mist: [243, 173, 128],
};

const STORM = {
  top: [5, 8, 17], mid: [20, 23, 42], low: [47, 45, 69], horizon: [95, 79, 99], glow: [170, 137, 142],
  sun: [164, 137, 137], seaTop: [18, 49, 66], seaBottom: [3, 12, 24], cloudWarm: [128, 119, 142],
  cloudDark: [20, 23, 42], rockLit: [59, 58, 75], rockDark: [8, 14, 27], rockMid: [28, 31, 49],
  rim: [133, 178, 187], skyline: [10, 14, 26], canyonRim: [131, 170, 182], mist: [117, 137, 159],
};

const APPROACH = {
  top: [23, 25, 60], mid: [80, 46, 84], low: [176, 84, 92], horizon: [255, 180, 106], glow: [255, 233, 177],
  sun: [255, 238, 183], seaTop: [44, 97, 104], seaBottom: [9, 30, 46], cloudWarm: [255, 189, 148],
  cloudDark: [104, 64, 98], rockLit: [105, 79, 80], rockDark: [17, 24, 39], rockMid: [51, 45, 61],
  rim: [255, 205, 134], skyline: [52, 36, 63], canyonRim: [255, 192, 127], mist: [255, 191, 139],
};

const STACK_PROFILES = [
  [[0, -1.0, 1.0], [0.16, -0.93, 0.91], [0.32, -0.86, 0.82], [0.49, -0.91, 0.88], [0.66, -0.73, 0.8], [0.82, -0.7, 0.67], [0.94, -0.48, 0.56], [1, -0.2, 0.34]],
  [[0, -0.96, 0.98], [0.2, -0.89, 0.92], [0.36, -0.96, 0.78], [0.54, -0.78, 0.84], [0.7, -0.7, 0.67], [0.86, -0.63, 0.59], [0.95, -0.4, 0.46], [1, -0.12, 0.26]],
  [[0, -1.0, 0.96], [0.13, -0.88, 0.96], [0.29, -0.91, 0.8], [0.46, -0.79, 0.87], [0.62, -0.84, 0.68], [0.78, -0.59, 0.72], [0.91, -0.55, 0.48], [1, -0.23, 0.28]],
  [[0, -0.94, 1.0], [0.18, -0.9, 0.86], [0.35, -0.77, 0.9], [0.52, -0.86, 0.76], [0.69, -0.67, 0.78], [0.85, -0.66, 0.56], [0.95, -0.45, 0.45], [1, -0.16, 0.24]],
];

function rgbString(color, alpha = 1) {
  return `rgba(${Math.round(color[0])}, ${Math.round(color[1])}, ${Math.round(color[2])}, ${alpha})`;
}

function mixRgb(first, second, amount) {
  const t = clamp(amount, 0, 1);
  return [lerp(first[0], second[0], t), lerp(first[1], second[1], t), lerp(first[2], second[2], t)];
}

function buildAtmosphere(weather) {
  const storm = clamp(weather.storm, 0, 1);
  const approach = clamp(weather.approach * (1 - storm * 0.45), 0, 1);
  const blend = (key) => mixRgb(mixRgb(DUSK[key], STORM[key], storm), APPROACH[key], approach);
  const keys = ['top', 'mid', 'low', 'horizon', 'glow', 'sun', 'seaTop', 'seaBottom', 'cloudWarm', 'cloudDark', 'rockLit', 'rockDark', 'rockMid', 'rim', 'skyline', 'canyonRim', 'mist'];
  const atmosphere = { storm, approach };
  for (const key of keys) atmosphere[key] = blend(key);
  return atmosphere;
}

function roundRectPath(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width * 0.5, height * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function fillRoundRect(ctx, x, y, width, height, radius, fill, stroke = null, lineWidth = 1) {
  roundRectPath(ctx, x, y, width, height, radius);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function drawSpacedText(ctx, text, x, y, spacing = 1.2, align = 'left') {
  const chars = Array.from(text);
  const widths = chars.map((char) => ctx.measureText(char).width);
  const total = widths.reduce((sum, width) => sum + width, 0) + Math.max(0, chars.length - 1) * spacing;
  let cursor = align === 'center' ? x - total * 0.5 : align === 'right' ? x - total : x;
  const previousAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  for (let index = 0; index < chars.length; index += 1) {
    ctx.fillText(chars[index], cursor, y);
    cursor += widths[index] + spacing;
  }
  ctx.textAlign = previousAlign;
  return total;
}

function drawGlassPanel(ctx, x, y, width, height, radius = 16, alpha = 1) {
  const gradient = ctx.createLinearGradient(x, y, x, y + height);
  gradient.addColorStop(0, `rgba(11, 22, 37, ${0.78 * alpha})`);
  gradient.addColorStop(1, `rgba(6, 14, 27, ${0.6 * alpha})`);
  fillRoundRect(ctx, x, y, width, height, radius, gradient, `rgba(255, 234, 196, ${0.17 * alpha})`, 1);
  ctx.save();
  ctx.strokeStyle = `rgba(255, 242, 215, ${0.1 * alpha})`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + radius, y + 1.5);
  ctx.lineTo(x + width - radius, y + 1.5);
  ctx.stroke();
  ctx.restore();
}

function drawKbd(ctx, label, x, y) {
  ctx.font = '700 10px "Trebuchet MS", sans-serif';
  const width = Math.max(24, ctx.measureText(label).width + 14);
  fillRoundRect(ctx, x, y, width, 24, 6, 'rgba(255, 240, 210, 0.11)', 'rgba(255, 240, 210, 0.34)', 1);
  ctx.fillStyle = 'rgba(255, 244, 222, 0.92)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + width * 0.5, y + 12.5);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  return width;
}

function drawWingMark(ctx, x, y, scale = 1, color = '#ffd28c') {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-16, 3);
  ctx.quadraticCurveTo(-8, -9, 2, -3);
  ctx.quadraticCurveTo(10, -10, 17, -1);
  ctx.quadraticCurveTo(7, -1, 1, 5);
  ctx.quadraticCurveTo(-4, 1, -9, 7);
  ctx.quadraticCurveTo(-11, 4, -16, 3);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSunIcon(ctx, x, y, radius, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.52, 0, TAU);
  ctx.fill();
  for (let index = 0; index < 8; index += 1) {
    const angle = (index / 8) * TAU;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(angle) * radius * 0.78, y + Math.sin(angle) * radius * 0.78);
    ctx.lineTo(x + Math.cos(angle) * radius * 1.08, y + Math.sin(angle) * radius * 1.08);
    ctx.stroke();
  }
  ctx.restore();
}

function horizonPoint(camera) {
  const point = projectWorldPoint(camera.x, 0, camera.z + 2600, camera);
  return point ? point.y : camera.centerY + 10;
}

function drawSky(ctx, world, state, camera, atmosphere, horizonY, time) {
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY + 50);
  sky.addColorStop(0, rgbString(atmosphere.top));
  sky.addColorStop(0.42, rgbString(atmosphere.mid));
  sky.addColorStop(0.76, rgbString(atmosphere.low));
  sky.addColorStop(1, rgbString(atmosphere.horizon));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  const random = mulberry32(world.seed ^ 0x81f47a3d);
  ctx.save();
  for (let index = 0; index < 58; index += 1) {
    const sx = random() * W;
    const sy = random() * horizonY * 0.64;
    const size = 0.55 + random() * 1.15;
    const twinkle = 0.45 + 0.55 * Math.sin(time * (0.8 + random()) + index * 2.3);
    const alpha = (1 - atmosphere.storm * 0.9) * (0.16 + random() * 0.34) * twinkle;
    if (alpha <= 0.015) continue;
    ctx.fillStyle = `rgba(255, 244, 222, ${alpha})`;
    ctx.beginPath();
    ctx.arc(sx, sy, size, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  const sunX = W * 0.715 - camera.yaw * 150 + Math.sin(world.phase) * 22;
  const sunY = horizonY - 42 - state.pitch * 58 - (state.y - 30) * 0.16;
  const sunVisibility = 1 - atmosphere.storm * 0.84;
  const glow = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, 300);
  glow.addColorStop(0, rgbString(atmosphere.glow, 0.7 * sunVisibility));
  glow.addColorStop(0.28, rgbString(atmosphere.glow, 0.3 * sunVisibility));
  glow.addColorStop(0.68, rgbString(atmosphere.low, 0.12 * sunVisibility));
  glow.addColorStop(1, rgbString(atmosphere.horizon, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(sunX - 320, sunY - 320, 640, 640);

  ctx.save();
  ctx.beginPath();
  ctx.arc(sunX, sunY, 39, 0, TAU);
  ctx.clip();
  const sunGradient = ctx.createLinearGradient(0, sunY - 42, 0, sunY + 42);
  sunGradient.addColorStop(0, rgbString(atmosphere.sun, 0.94 * sunVisibility));
  sunGradient.addColorStop(0.68, rgbString(atmosphere.horizon, 0.94 * sunVisibility));
  sunGradient.addColorStop(1, rgbString([255, 119, 91], 0.86 * sunVisibility));
  ctx.fillStyle = sunGradient;
  ctx.fillRect(sunX - 44, sunY - 44, 88, 88);
  ctx.fillStyle = rgbString(atmosphere.top, 0.2 * sunVisibility);
  ctx.fillRect(sunX - 46, sunY + 6, 92, 3);
  ctx.fillRect(sunX - 46, sunY + 17, 92, 4);
  ctx.restore();

  drawCloudDeck(ctx, world, state, camera, atmosphere, horizonY, time, sunX, sunY);
}

function drawCloudDeck(ctx, world, state, camera, atmosphere, horizonY, time, sunX, sunY) {
  const storm = atmosphere.storm;
  for (const cloud of world.clouds) {
    const offsetX = mod(cloud.x - camera.z * cloud.depth * 2.35 - camera.x * cloud.depth * 4.2 + time * cloud.drift, 2120) - 260;
    const offsetY = horizonY - cloud.y - state.pitch * 38 + (state.y - 30) * 0.075;
    if (offsetX < -cloud.width * 1.7 || offsetX > W + cloud.width * 1.7) continue;
    const warmMix = cloud.warm * (1 - storm * 0.83);
    const cloudColor = mixRgb(mixRgb(atmosphere.cloudDark, atmosphere.cloudWarm, warmMix), atmosphere.horizon, cloud.layer === 0 ? 0.24 : 0.08);
    const nearSun = clamp(1 - Math.hypot(offsetX - sunX, offsetY - sunY) / 520, 0, 1);
    const litColor = mixRgb(cloudColor, atmosphere.glow, nearSun * 0.42 * (1 - storm * 0.7));
    ctx.save();
    ctx.globalAlpha = cloud.alpha * (0.68 + cloud.layer * 0.16);
    ctx.fillStyle = rgbString(litColor);
    for (const puff of cloud.puffs) {
      ctx.beginPath();
      ctx.ellipse(offsetX + puff.x * cloud.width, offsetY + puff.y * cloud.height, puff.rx * cloud.width, puff.ry * cloud.height, 0, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = cloud.alpha * 0.52;
    ctx.fillStyle = rgbString(mixRgb(cloudColor, atmosphere.top, 0.34));
    for (let index = 0; index < Math.min(4, cloud.puffs.length); index += 1) {
      const puff = cloud.puffs[index];
      ctx.beginPath();
      ctx.ellipse(offsetX + puff.x * cloud.width, offsetY + puff.y * cloud.height + cloud.height * 0.24, puff.rx * cloud.width * 0.86, puff.ry * cloud.height * 0.7, 0, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  if (storm > 0.03) {
    for (const cell of world.stormCells) {
      const drift = Math.sin(time * 0.31 + cell.phase) * cell.drift;
      const sx = W * 0.5 + (cell.x + drift - camera.x * 0.55) * 3.25 + Math.sin(cell.z * 0.02 + world.phase) * 130;
      const sy = horizonY - 176 - (cell.z - COURSE.stormStart) * 0.045;
      const radius = cell.radius * (2.6 + Math.sin(time * 0.24 + cell.phase) * 0.16);
      const bank = ctx.createRadialGradient(sx, sy, 8, sx, sy, radius);
      bank.addColorStop(0, rgbString(mixRgb(atmosphere.top, [25, 28, 48], 0.5), 0.62 * storm));
      bank.addColorStop(0.55, rgbString(atmosphere.top, 0.3 * storm));
      bank.addColorStop(1, rgbString(atmosphere.top, 0));
      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(1.42, 0.62);
      ctx.fillStyle = bank;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.fillStyle = rgbString(mixRgb(atmosphere.top, [5, 7, 15], 0.5), 0.5 * storm);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(W, 0);
    ctx.lineTo(W, horizonY - 150);
    for (let index = 7; index >= 0; index -= 1) {
      const x = (index / 7) * W;
      const wave = 92 + Math.sin(index * 1.8 + time * 0.3 + world.phase) * 36 + Math.sin(index * 0.7 + time * 0.16) * 22;
      ctx.lineTo(x, horizonY - wave);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  const flash = lightningFlashAlpha(state);
  if (flash > 0.02) {
    ctx.fillStyle = `rgba(191, 221, 255, ${flash * 0.16})`;
    ctx.fillRect(0, 0, W, H);
    drawLightningBolt(ctx, world, state, horizonY, flash);
  }
}

function drawLightningBolt(ctx, world, state, horizonY, flash) {
  const index = Math.floor(mod(state.z * 0.047 + world.phase * 1.7, world.bolts.length));
  const bolt = world.bolts[index];
  const anchorX = W * (0.22 + 0.56 * fract(world.phase * 0.41 + state.z * 0.0037));
  const topY = horizonY - 240;
  const height = 232;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = 'lighter';
  const drawPath = (strokeStyle, lineWidth) => {
    ctx.beginPath();
    for (let pointIndex = 0; pointIndex < bolt.points.length; pointIndex += 1) {
      const point = bolt.points[pointIndex];
      const px = anchorX + point.x;
      const py = topY + point.y * height;
      if (pointIndex === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  };
  drawPath(`rgba(125, 193, 255, ${0.16 * flash})`, bolt.width * 8);
  drawPath(`rgba(189, 227, 255, ${0.38 * flash})`, bolt.width * 3.4);
  drawPath(`rgba(242, 250, 255, ${0.95 * flash})`, bolt.width);
  for (const branch of bolt.branches) {
    const start = bolt.points[Math.min(bolt.points.length - 1, branch.start)];
    ctx.beginPath();
    ctx.moveTo(anchorX + start.x, topY + start.y * height);
    ctx.lineTo(anchorX + start.x + branch.dir * branch.reach, topY + start.y * height + 46 + branch.length * 12);
    ctx.strokeStyle = `rgba(209, 235, 255, ${0.6 * flash})`;
    ctx.lineWidth = Math.max(1, bolt.width * 0.68);
    ctx.stroke();
  }
  ctx.restore();
}function drawSea(ctx, world, state, camera, atmosphere, horizonY, time) {
  const farLeft = projectWorldPoint(-6200, 0, camera.z + 2500, camera);
  const farRight = projectWorldPoint(6200, 0, camera.z + 2500, camera);
  if (!farLeft || !farRight) return;

  const sea = ctx.createLinearGradient(0, horizonY - 16, 0, H);
  sea.addColorStop(0, rgbString(mixRgb(atmosphere.horizon, atmosphere.seaTop, 0.5)));
  sea.addColorStop(0.1, rgbString(atmosphere.seaTop));
  sea.addColorStop(0.55, rgbString(mixRgb(atmosphere.seaTop, atmosphere.seaBottom, 0.68)));
  sea.addColorStop(1, rgbString(atmosphere.seaBottom));
  ctx.fillStyle = sea;
  ctx.beginPath();
  ctx.moveTo(farLeft.x, farLeft.y);
  ctx.lineTo(farRight.x, farRight.y);
  ctx.lineTo(W + 220, H + 120);
  ctx.lineTo(-220, H + 120);
  ctx.closePath();
  ctx.fill();

  const sunX = W * 0.715 - camera.yaw * 150 + Math.sin(world.phase) * 22;
  const sunVisibility = 1 - atmosphere.storm * 0.88;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let index = 0; index < 16; index += 1) {
    const t = index / 15;
    const y = horizonY + 4 + Math.pow(t, 1.65) * (H - horizonY - 12);
    const shimmer = Math.sin(time * 2.1 + index * 1.73 + world.phase) * (8 + t * 18);
    const half = 5 + Math.pow(t, 1.25) * 64;
    const alpha = (0.46 - t * 0.26) * sunVisibility;
    ctx.fillStyle = rgbString(atmosphere.glow, alpha);
    ctx.beginPath();
    ctx.ellipse(sunX + shimmer, y, half, 1.5 + t * 2.4, -0.02, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  ctx.lineCap = 'round';
  for (let row = 0; row < 27; row += 1) {
    const distance = 24 + 26 * Math.pow(1.16, row);
    const worldZ = camera.z + distance;
    const nearFactor = clamp(1 - row / 29, 0.08, 1);
    const alpha = (0.05 + nearFactor * 0.23) * (1 - atmosphere.storm * 0.3);
    ctx.strokeStyle = rgbString(mixRgb(atmosphere.mist, [175, 233, 226], 0.6), alpha);
    ctx.lineWidth = 0.8 + nearFactor * 1.05;
    ctx.beginPath();
    let drawing = false;
    for (let step = 0; step <= 18; step += 1) {
      const wx = -260 + step * 30 + Math.sin(worldZ * 0.021 + state.x * 0.01) * 14;
      const waveY = Math.sin(wx * 0.085 + worldZ * 0.072 + time * 1.65) * (0.22 + nearFactor * 0.5);
      const point = projectWorldPoint(wx, waveY, worldZ, camera);
      if (!point || point.y < horizonY - 6 || point.y > H + 40) {
        drawing = false;
        continue;
      }
      if (!drawing) {
        ctx.moveTo(point.x, point.y);
        drawing = true;
      } else {
        ctx.lineTo(point.x, point.y);
      }
    }
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  const shimmerGrad = ctx.createLinearGradient(0, horizonY - 20, 0, horizonY + 42);
  shimmerGrad.addColorStop(0, rgbString(atmosphere.horizon, 0));
  shimmerGrad.addColorStop(0.42, rgbString(atmosphere.horizon, 0.34));
  shimmerGrad.addColorStop(1, rgbString(atmosphere.horizon, 0));
  ctx.fillStyle = shimmerGrad;
  ctx.fillRect(0, horizonY - 20, W, 64);
  ctx.restore();

  drawSkyline(ctx, world, state, camera, atmosphere, horizonY);
}

function drawSkyline(ctx, world, state, camera, atmosphere, horizonY) {
  ctx.save();
  for (let layerIndex = 0; layerIndex < world.skyline.length; layerIndex += 1) {
    const layer = world.skyline[layerIndex];
    const silhouetteColor = mixRgb(atmosphere.skyline, atmosphere.horizon, 0.15 + layerIndex * 0.08);
    ctx.fillStyle = rgbString(silhouetteColor, clamp(0.68 + layerIndex * 0.1, 0, 0.94));
    for (const shape of layer.shapes) {
      const screenX = mod(shape.x - camera.z * layer.depth * 2.45 - camera.x * layer.depth * 2.25, 2400) - 460;
      if (screenX < -shape.width * 1.5 || screenX > W + shape.width * 1.5) continue;
      const baseY = horizonY + 2 + layerIndex * 1.3;
      const height = shape.height * (0.8 + layerIndex * 0.14);
      ctx.beginPath();
      if (shape.type === 'ridge') {
        ctx.moveTo(screenX - shape.width * 0.55, baseY);
        ctx.lineTo(screenX - shape.width * 0.28, baseY - height * 0.58);
        ctx.lineTo(screenX - shape.width * 0.1, baseY - height * 0.42);
        ctx.lineTo(screenX + shape.width * 0.06, baseY - height);
        ctx.lineTo(screenX + shape.width * 0.22, baseY - height * 0.48);
        ctx.lineTo(screenX + shape.width * 0.55, baseY);
      } else if (shape.type === 'stack') {
        const width = shape.width * 0.22;
        ctx.moveTo(screenX - width * 1.3, baseY);
        ctx.lineTo(screenX - width * 0.88 + shape.skew * 16, baseY - height);
        ctx.lineTo(screenX - width * 0.12, baseY - height * 0.92);
        ctx.lineTo(screenX + width * 0.25, baseY - height * 0.78);
        ctx.lineTo(screenX + width * 0.72 + shape.skew * 10, baseY - height * 0.92);
        ctx.lineTo(screenX + width * 1.38, baseY);
      } else {
        ctx.moveTo(screenX - shape.width * 0.55, baseY);
        ctx.quadraticCurveTo(screenX - shape.width * 0.42, baseY - height * 0.38, screenX - shape.width * 0.16, baseY - height * 0.46);
        ctx.quadraticCurveTo(screenX - shape.width * 0.04, baseY - height * 0.88, screenX + shape.width * 0.15, baseY - height * 0.62);
        ctx.quadraticCurveTo(screenX + shape.width * 0.36, baseY - height * 0.44, screenX + shape.width * 0.55, baseY);
      }
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

function surfaceRockColor(atmosphere, litAmount, fog) {
  const base = mixRgb(atmosphere.rockDark, atmosphere.rockLit, litAmount);
  return mixRgb(base, atmosphere.horizon, fog * 0.34);
}

function drawCanyon(ctx, world, state, camera, atmosphere, time) {
  const topZ = Math.min(camera.z + 450, COURSE.stormEnd + 36);
  const bottomZ = Math.max(camera.z + 5, COURSE.stormStart - 18);
  if (topZ <= bottomZ) return;
  const sampleZs = [];
  const count = Math.max(5, Math.ceil((topZ - bottomZ) / 9));
  for (let index = 0; index <= count; index += 1) sampleZs.push(lerp(topZ, bottomZ, index / count));
  const flash = clamp(state.lightning * 0.28, 0, 0.3);

  for (const side of [-1, 1]) {
    const records = [];
    for (const z of sampleZs) {
      const inner = wallInnerX(z, side, world);
      const top = wallTopY(z, side, world);
      const bottomPoint = projectWorldPoint(inner, 0, z, camera);
      const topPoint = projectWorldPoint(inner, top, z, camera);
      if (!bottomPoint || !topPoint) continue;
      records.push({ z, inner, top, bottomPoint, topPoint });
    }
    if (records.length < 2) continue;

    ctx.save();
    for (let index = 0; index < records.length - 1; index += 1) {
      const far = records[index];
      const near = records[index + 1];
      const facet = 0.5 + 0.5 * Math.sin(far.z * 0.27 + side * 1.7 + world.phase);
      const depthFade = clamp((far.bottomPoint.depth - 40) / 420, 0, 1);
      let faceColor = mixRgb(mixRgb(atmosphere.rockDark, atmosphere.rockMid, 0.3 + facet * 0.45), atmosphere.horizon, depthFade * 0.16);
      faceColor = mixRgb(faceColor, [132, 155, 183], flash);
      const gradient = ctx.createLinearGradient(
        (far.topPoint.x + near.topPoint.x) * 0.5,
        (far.topPoint.y + near.topPoint.y) * 0.5,
        (far.bottomPoint.x + near.bottomPoint.x) * 0.5,
        (far.bottomPoint.y + near.bottomPoint.y) * 0.5,
      );
      gradient.addColorStop(0, rgbString(mixRgb(faceColor, atmosphere.canyonRim, 0.14)));
      gradient.addColorStop(0.42, rgbString(faceColor));
      gradient.addColorStop(1, rgbString(mixRgb(faceColor, [5, 10, 20], 0.42)));
      ctx.fillStyle = gradient;
      ctx.strokeStyle = gradient;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(far.bottomPoint.x, far.bottomPoint.y);
      ctx.lineTo(near.bottomPoint.x, near.bottomPoint.y);
      ctx.lineTo(near.topPoint.x, near.topPoint.y);
      ctx.lineTo(far.topPoint.x, far.topPoint.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    for (const fraction of [0.22, 0.39, 0.58, 0.76]) {
      ctx.beginPath();
      for (let index = 0; index < records.length; index += 1) {
        const record = records[index];
        const point = projectWorldPoint(record.inner + side * 0.7, record.top * fraction, record.z, camera);
        if (!point) continue;
        if (index === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      }
      ctx.strokeStyle = `rgba(6, 12, 24, ${0.26 + 0.08 * Math.sin(fraction * 32)})`;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.strokeStyle = rgbString(atmosphere.canyonRim, 0.09);
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }

    for (let index = 2; index < records.length; index += 4) {
      const record = records[index];
      ctx.beginPath();
      ctx.moveTo(record.bottomPoint.x, record.bottomPoint.y);
      ctx.lineTo(record.topPoint.x, record.topPoint.y);
      ctx.strokeStyle = `rgba(3, 7, 15, ${0.24 + (index % 8 === 2 ? 0.1 : 0)})`;
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    ctx.beginPath();
    for (let index = 0; index < records.length; index += 1) {
      const point = records[index].topPoint;
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
    ctx.strokeStyle = rgbString(atmosphere.canyonRim, 0.5);
    ctx.lineWidth = 2.1;
    ctx.stroke();
    ctx.strokeStyle = rgbString(mixRgb(atmosphere.canyonRim, [255, 238, 205], 0.55), 0.22);
    ctx.lineWidth = 0.9;
    ctx.stroke();

    ctx.beginPath();
    for (let index = 0; index < records.length; index += 1) {
      const point = records[index].bottomPoint;
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
    ctx.strokeStyle = rgbString([170, 229, 220], 0.16);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }

  if (atmosphere.storm > 0.2) {
    ctx.save();
    for (let index = 0; index < 5; index += 1) {
      const cell = world.stormCells[index % world.stormCells.length];
      const drift = Math.sin(time * 0.36 + cell.phase) * cell.drift;
      const wx = corridorCenter(state.z + 130 + index * 70, world) + cell.x * 0.42 + drift;
      const wy = 58 + Math.sin(time * 0.55 + cell.phase) * 10;
      const wz = state.z + 150 + index * 78;
      const point = projectWorldPoint(wx, wy, wz, camera);
      if (!point) continue;
      const radius = clamp(1100 / Math.max(35, point.depth), 24, 130);
      const cloud = ctx.createRadialGradient(point.x, point.y, 2, point.x, point.y, radius);
      cloud.addColorStop(0, `rgba(14, 17, 31, ${0.07 * atmosphere.storm})`);
      cloud.addColorStop(1, 'rgba(14, 17, 31, 0)');
      ctx.fillStyle = cloud;
      ctx.beginPath();
      ctx.arc(point.x, point.y, radius, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawStack(ctx, stack, camera, atmosphere, state, time) {
  const base = projectWorldPoint(stack.x, 0, stack.z, camera);
  const top = projectWorldPoint(stack.x, stack.height, stack.z, camera);
  if (!base || !top || base.depth > 760 || base.x < -220 || base.x > W + 220) return;

  const halfBottom = Math.max(1.8, stack.radius * base.scale * 0.84);
  const halfTop = Math.max(1.2, stack.radius * top.scale * 0.78);
  const profile = STACK_PROFILES[stack.variant % STACK_PROFILES.length];
  const fog = clamp((base.depth - 120) / 600, 0, 0.7);
  const litBase = surfaceRockColor(atmosphere, stack.kind === 'canyon' ? 0.46 : 0.7, fog);
  const darkBase = surfaceRockColor(atmosphere, 0.14, fog);
  const flash = clamp(state.lightning * 0.25, 0, 0.28);

  ctx.save();
  ctx.globalAlpha = 1 - fog * 0.2;

  if (base.y < H + 50) {
    const foamGradient = ctx.createRadialGradient(base.x, base.y, 0, base.x, base.y, halfBottom * 1.55);
    foamGradient.addColorStop(0, rgbString([201, 243, 233], 0.36 * (1 - atmosphere.storm * 0.35)));
    foamGradient.addColorStop(0.55, rgbString([146, 219, 211], 0.15));
    foamGradient.addColorStop(1, rgbString([146, 219, 211], 0));
    ctx.fillStyle = foamGradient;
    ctx.beginPath();
    ctx.ellipse(base.x, base.y, halfBottom * 1.65, Math.max(2, halfBottom * 0.34), -0.03, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = rgbString([211, 247, 239], 0.28 * (1 - atmosphere.storm * 0.3));
    ctx.lineWidth = Math.max(0.8, base.scale * 0.16);
    ctx.beginPath();
    ctx.ellipse(base.x, base.y + 1, halfBottom * 1.32, Math.max(1.5, halfBottom * 0.24), 0, 0, TAU);
    ctx.stroke();
  }

  const reflection = ctx.createLinearGradient(0, base.y, 0, base.y + halfBottom * 1.7);
  reflection.addColorStop(0, rgbString([6, 15, 28], 0.32));
  reflection.addColorStop(1, rgbString([6, 15, 28], 0));
  ctx.fillStyle = reflection;
  ctx.beginPath();
  ctx.moveTo(base.x - halfBottom * 0.9, base.y + 2);
  ctx.lineTo(base.x + halfBottom * 0.9, base.y + 2);
  ctx.lineTo(base.x + halfBottom * 0.42, base.y + halfBottom * 1.7);
  ctx.lineTo(base.x - halfBottom * 0.45, base.y + halfBottom * 1.7);
  ctx.closePath();
  ctx.fill();

  const rockPath = () => {
    ctx.beginPath();
    const leftPoints = [];
    const rightPoints = [];
    for (const [t, left, right] of profile) {
      const centerX = lerp(base.x, top.x, t);
      const y = lerp(base.y, top.y, t);
      const half = lerp(halfBottom, halfTop, t);
      leftPoints.push({ x: centerX + left * half, y });
      rightPoints.push({ x: centerX + right * half, y });
    }
    ctx.moveTo(leftPoints[0].x, leftPoints[0].y);
    for (let index = 1; index < leftPoints.length; index += 1) ctx.lineTo(leftPoints[index].x, leftPoints[index].y);
    const lastLeft = leftPoints[leftPoints.length - 1];
    const lastRight = rightPoints[rightPoints.length - 1];
    ctx.lineTo(lerp(lastLeft.x, lastRight.x, 0.34), top.y - halfTop * 0.16);
    ctx.lineTo(lerp(lastLeft.x, lastRight.x, 0.7), top.y - halfTop * 0.08);
    for (let index = rightPoints.length - 1; index >= 0; index -= 1) ctx.lineTo(rightPoints[index].x, rightPoints[index].y);
    ctx.closePath();
    return { leftPoints, rightPoints };
  };

  const points = rockPath();
  const rockGradient = ctx.createLinearGradient(base.x - halfBottom, 0, base.x + halfBottom, 0);
  rockGradient.addColorStop(0, rgbString(mixRgb(darkBase, [8, 14, 28], 0.32)));
  rockGradient.addColorStop(0.36, rgbString(mixRgb(darkBase, litBase, 0.34)));
  rockGradient.addColorStop(0.7, rgbString(litBase));
  rockGradient.addColorStop(1, rgbString(mixRgb(litBase, atmosphere.rim, 0.26 + flash)));
  ctx.fillStyle = rockGradient;
  ctx.fill();

  ctx.save();
  rockPath();
  ctx.clip();
  const verticalShade = ctx.createLinearGradient(0, top.y, 0, base.y);
  verticalShade.addColorStop(0, rgbString(mixRgb(litBase, atmosphere.rim, 0.22 + flash), 0.55));
  verticalShade.addColorStop(0.45, rgbString(litBase, 0.08));
  verticalShade.addColorStop(1, rgbString([4, 10, 20], 0.68));
  ctx.fillStyle = verticalShade;
  ctx.fillRect(base.x - halfBottom * 1.1, top.y - halfTop, halfBottom * 2.2, Math.max(4, base.y - top.y + halfTop));
  for (let band = 0.17; band < 0.9; band += 0.17) {
    const centerY = lerp(base.y, top.y, band);
    const half = lerp(halfBottom, halfTop, band);
    ctx.beginPath();
    ctx.moveTo(base.x - half * 0.92, centerY + Math.sin(band * 21 + stack.id) * half * 0.06);
    ctx.quadraticCurveTo(base.x, centerY + half * 0.13, base.x + half * 0.92, centerY - half * 0.02);
    ctx.strokeStyle = band % 0.34 < 0.17 ? 'rgba(5, 10, 20, 0.33)' : rgbString(atmosphere.rim, 0.15);
    ctx.lineWidth = Math.max(0.7, base.scale * 0.11);
    ctx.stroke();
  }
  for (let facet = 0; facet < 4; facet += 1) {
    const fraction = (facet + 0.45) / 4;
    const slope = profile[Math.floor(profile.length * 0.55)];
    const leftX = base.x + lerp(slope[1], slope[2], fraction) * halfBottom;
    const topX = top.x + lerp(slope[1], slope[2], fraction) * halfTop;
    ctx.beginPath();
    ctx.moveTo(leftX, base.y);
    ctx.lineTo(topX, top.y);
    ctx.strokeStyle = facet % 2 === 0 ? 'rgba(5, 9, 19, 0.26)' : rgbString(atmosphere.rim, 0.09);
    ctx.lineWidth = Math.max(0.8, base.scale * 0.1);
    ctx.stroke();
  }
  ctx.restore();

  ctx.beginPath();
  ctx.moveTo(points.rightPoints[0].x, points.rightPoints[0].y);
  for (let index = 1; index < points.rightPoints.length; index += 1) ctx.lineTo(points.rightPoints[index].x, points.rightPoints[index].y);
  const rimGradient = ctx.createLinearGradient(0, base.y, 0, top.y);
  rimGradient.addColorStop(0, rgbString(atmosphere.rim, 0.08));
  rimGradient.addColorStop(0.45, rgbString(atmosphere.rim, 0.44 * (1 - atmosphere.storm * 0.4)));
  rimGradient.addColorStop(1, rgbString(atmosphere.rim, 0.68));
  ctx.strokeStyle = rimGradient;
  ctx.lineWidth = Math.max(1, base.scale * 0.24);
  ctx.stroke();

  const topIndex = points.leftPoints.length - 1;
  ctx.beginPath();
  ctx.moveTo(points.leftPoints[topIndex].x, points.leftPoints[topIndex].y);
  ctx.lineTo(lerp(points.leftPoints[topIndex].x, points.rightPoints[topIndex].x, 0.4), top.y - halfTop * 0.15);
  ctx.lineTo(lerp(points.leftPoints[topIndex].x, points.rightPoints[topIndex].x, 0.68), top.y - halfTop * 0.07);
  ctx.lineTo(points.rightPoints[topIndex].x, points.rightPoints[topIndex].y);
  ctx.strokeStyle = rgbString(mixRgb(atmosphere.rim, [255, 241, 211], 0.55), 0.55);
  ctx.lineWidth = Math.max(0.9, base.scale * 0.18);
  ctx.stroke();

  if (base.y < H + 30 && base.depth < 390) {
    ctx.globalAlpha = 0.13;
    ctx.strokeStyle = rgbString([223, 250, 243], 0.8);
    ctx.lineWidth = 1;
    for (let crest = 0; crest < 2; crest += 1) {
      ctx.beginPath();
      ctx.ellipse(base.x + (crest === 0 ? -1 : 1) * halfBottom * 0.85, base.y + Math.sin(time * 2.3 + crest * 2.7 + stack.id) * halfBottom * 0.025, halfBottom * 0.72, Math.max(1.2, halfBottom * 0.12), 0, 0, TAU);
      ctx.stroke();
    }
  }
  ctx.restore();
}function drawPickup(ctx, pickup, camera, atmosphere, time) {
  if (pickup.collected) return;
  const bob = Math.sin(time * 2.25 + pickup.phase) * 2.8;
  const center = projectWorldPoint(pickup.x, pickup.y + bob, pickup.z, camera);
  if (!center || center.depth < 8 || center.depth > 500) return;
  const ground = projectWorldPoint(pickup.x, 0, pickup.z, camera);
  const color = pickup.kind === 'time' ? [131, 229, 225] : [255, 183, 99];
  const bright = pickup.kind === 'time' ? [221, 255, 247] : [255, 239, 194];
  const size = clamp(center.scale * 2.4, 5, 23);
  const pulse = 0.82 + 0.18 * Math.sin(time * 3.4 + pickup.phase);
  const fog = clamp((center.depth - 180) / 350, 0, 0.5);
  const alpha = (1 - fog) * clamp(center.depth / 24, 0.35, 1);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  if (ground && ground.y < H + 80) {
    const beam = ctx.createLinearGradient(center.x, center.y, ground.x, ground.y);
    beam.addColorStop(0, rgbString(color, 0.34 * alpha));
    beam.addColorStop(0.35, rgbString(color, 0.14 * alpha));
    beam.addColorStop(1, rgbString(color, 0));
    ctx.strokeStyle = beam;
    ctx.lineWidth = size * 2.6;
    ctx.beginPath();
    ctx.moveTo(center.x, center.y);
    ctx.lineTo(ground.x, ground.y);
    ctx.stroke();
    ctx.strokeStyle = rgbString(bright, 0.32 * alpha);
    ctx.lineWidth = Math.max(1, size * 0.42);
    ctx.beginPath();
    ctx.moveTo(center.x, center.y);
    ctx.lineTo(ground.x, ground.y);
    ctx.stroke();
  }
  const halo = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, size * 4.8);
  halo.addColorStop(0, rgbString(bright, 0.56 * alpha * pulse));
  halo.addColorStop(0.28, rgbString(color, 0.3 * alpha));
  halo.addColorStop(1, rgbString(color, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(center.x, center.y, size * 4.8, 0, TAU);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate(Math.PI * 0.25 + Math.sin(time * 1.3 + pickup.phase) * 0.16);
  fillRoundRect(ctx, -size * 0.66, -size * 0.66, size * 1.32, size * 1.32, size * 0.22, rgbString(color, 0.92 * alpha), rgbString(bright, 0.96 * alpha), Math.max(1.2, size * 0.2));
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = rgbString(bright, 0.78 * alpha);
  ctx.lineWidth = Math.max(1.2, size * 0.18);
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (pickup.kind === 'fuel') {
    ctx.moveTo(center.x - size * 0.28, center.y);
    ctx.lineTo(center.x + size * 0.28, center.y);
    ctx.moveTo(center.x, center.y - size * 0.28);
    ctx.lineTo(center.x, center.y + size * 0.28);
  } else {
    ctx.moveTo(center.x + size * 0.1, center.y - size * 0.36);
    ctx.lineTo(center.x - size * 0.17, center.y + size * 0.02);
    ctx.lineTo(center.x + size * 0.04, center.y + size * 0.02);
    ctx.lineTo(center.x - size * 0.12, center.y + size * 0.4);
  }
  ctx.stroke();
  ctx.strokeStyle = rgbString(color, 0.52 * alpha);
  ctx.lineWidth = Math.max(1, size * 0.14);
  ctx.beginPath();
  ctx.ellipse(center.x, center.y, size * 1.8, size * 0.6, 0, time * 0.9 + pickup.phase, time * 0.9 + pickup.phase + Math.PI * 1.25);
  ctx.stroke();
  ctx.restore();
}

function drawStartGate(ctx, world, camera, time) {
  const gate = world.startGate;
  const z = gate.z;
  if (z < camera.z + 8 || z > camera.z + 520) return;
  const center = projectWorldPoint(gate.x, 0, z, camera);
  const postBaseL = projectWorldPoint(gate.x - 17, 0, z, camera);
  const postBaseR = projectWorldPoint(gate.x + 17, 0, z, camera);
  const postTopL = projectWorldPoint(gate.x - 17, 36, z, camera);
  const postTopR = projectWorldPoint(gate.x + 17, 36, z, camera);
  if (!center || !postBaseL || !postBaseR || !postTopL || !postTopR) return;

  const scale = clamp(center.scale, 0.3, 12);
  const postWidth = clamp(scale * 0.9, 1.8, 10);
  const alpha = clamp(1 - (z - camera.z - 360) / 200, 0.15, 1);
  ctx.save();
  ctx.globalAlpha = alpha;

  const makePost = (bottom, topPoint) => {
    const gradient = ctx.createLinearGradient(topPoint.x, topPoint.y, bottom.x, bottom.y);
    gradient.addColorStop(0, '#fff0d2');
    gradient.addColorStop(0.42, '#ff8a68');
    gradient.addColorStop(1, '#712f3e');
    ctx.strokeStyle = gradient;
    ctx.lineWidth = postWidth;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bottom.x, bottom.y);
    ctx.lineTo(topPoint.x, topPoint.y);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 240, 210, 0.44)';
    ctx.lineWidth = Math.max(0.8, postWidth * 0.21);
    ctx.beginPath();
    ctx.moveTo(bottom.x - postWidth * 0.23, bottom.y);
    ctx.lineTo(topPoint.x - postWidth * 0.23, topPoint.y);
    ctx.stroke();
  };
  makePost(postBaseL, postTopL);
  makePost(postBaseR, postTopR);

  const flagSize = clamp(scale * 2.7, 5, 34);
  ctx.fillStyle = '#ffc070';
  ctx.beginPath();
  ctx.moveTo(postTopL.x, postTopL.y);
  ctx.lineTo(postTopL.x + flagSize * 1.35, postTopL.y + flagSize * 0.34);
  ctx.lineTo(postTopL.x, postTopL.y + flagSize * 0.82);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#8bd8cf';
  ctx.beginPath();
  ctx.moveTo(postTopR.x, postTopR.y);
  ctx.lineTo(postTopR.x - flagSize * 1.35, postTopR.y + flagSize * 0.34);
  ctx.lineTo(postTopR.x, postTopR.y + flagSize * 0.82);
  ctx.closePath();
  ctx.fill();

  const bx = (postTopL.x + postTopR.x) * 0.5;
  const by = (postTopL.y + postTopR.y) * 0.5;
  const beamWidth = Math.hypot(postTopR.x - postTopL.x, postTopR.y - postTopL.y);
  if (beamWidth > 46) {
    const angle = Math.atan2(postTopR.y - postTopL.y, postTopR.x - postTopL.x);
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(angle);
    const height = clamp(beamWidth * 0.12, 17, 34);
    fillRoundRect(ctx, -beamWidth * 0.5, -height * 0.5, beamWidth, height, height * 0.28, 'rgba(9, 20, 34, 0.82)', 'rgba(255, 205, 140, 0.72)', Math.max(1, scale * 0.14));
    const checker = Math.max(3, beamWidth / 28);
    for (let index = 0; index < 5; index += 1) {
      ctx.fillStyle = index % 2 === 0 ? 'rgba(255, 199, 123, 0.76)' : 'rgba(255, 240, 210, 0.68)';
      ctx.fillRect(-beamWidth * 0.5 + 5 + index * checker, -height * 0.5 + 3, checker * 0.85, height - 6);
      ctx.fillRect(beamWidth * 0.5 - 5 - (index + 1) * checker, -height * 0.5 + 3, checker * 0.85, height - 6);
    }
    ctx.fillStyle = '#ffe4ae';
    ctx.font = `700 ${clamp(height * 0.52, 9, 15)}px "Trebuchet MS", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('START  ·  DUSK RUN', 0, 0.5);
    ctx.restore();
  }

  const glow = ctx.createRadialGradient(center.x, postBaseL.y, 0, center.x, postBaseL.y, Math.max(26, scale * 13));
  glow.addColorStop(0, 'rgba(255, 185, 108, 0.26)');
  glow.addColorStop(1, 'rgba(255, 185, 108, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.ellipse(center.x, Math.min(H + 20, postBaseL.y), Math.max(30, scale * 15), Math.max(9, scale * 4), 0, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawStageGate(ctx, gate, world, camera, time) {
  if (gate.z < camera.z + 12 || gate.z > camera.z + 520) return;
  const centerX = corridorCenter(gate.z, world);
  const half = corridorHalfWidth(gate.z);
  const width = half * 0.86;
  const accent = gate.stage === 1 ? [132, 222, 216] : [255, 224, 154];
  const accentHex = STAGES[gate.stage].accent;
  const leftGround = projectWorldPoint(centerX - width, 0, gate.z, camera);
  const leftTop = projectWorldPoint(centerX - width, 43, gate.z, camera);
  const rightGround = projectWorldPoint(centerX + width, 0, gate.z, camera);
  const rightTop = projectWorldPoint(centerX + width, 43, gate.z, camera);
  if (!leftGround || !leftTop || !rightGround || !rightTop) return;

  const depth = leftGround.depth;
  const alpha = clamp(1 - (depth - 330) / 220, 0.08, 0.94);
  const widthPx = Math.abs(rightTop.x - leftTop.x);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = 'lighter';

  const drawPillar = (ground, topPoint, phase) => {
    const flicker = 0.72 + 0.28 * Math.sin(time * 3.7 + phase);
    const gradient = ctx.createLinearGradient(topPoint.x, topPoint.y, ground.x, ground.y);
    gradient.addColorStop(0, rgbString(accent, 0.04));
    gradient.addColorStop(0.25, rgbString(accent, 0.46 * flicker));
    gradient.addColorStop(0.52, rgbString([255, 244, 218], 0.82 * flicker));
    gradient.addColorStop(1, rgbString(accent, 0.08));
    ctx.strokeStyle = gradient;
    ctx.lineCap = 'round';
    ctx.lineWidth = clamp(leftGround.scale * 1.7, 2, 11);
    ctx.beginPath();
    ctx.moveTo(ground.x, ground.y);
    ctx.lineTo(topPoint.x, topPoint.y);
    ctx.stroke();
    ctx.strokeStyle = rgbString(accent, 0.2 * flicker);
    ctx.lineWidth = clamp(leftGround.scale * 5.2, 5, 30);
    ctx.beginPath();
    ctx.moveTo(ground.x, ground.y);
    ctx.lineTo(topPoint.x, topPoint.y);
    ctx.stroke();
    const radius = clamp(leftGround.scale * 8, 18, 56);
    const halo = ctx.createRadialGradient(topPoint.x, topPoint.y, 0, topPoint.x, topPoint.y, radius);
    halo.addColorStop(0, rgbString([255, 247, 222], 0.65 * flicker));
    halo.addColorStop(0.3, rgbString(accent, 0.28 * flicker));
    halo.addColorStop(1, rgbString(accent, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(topPoint.x, topPoint.y, radius, 0, TAU);
    ctx.fill();
  };

  drawPillar(leftGround, leftTop, 0);
  drawPillar(rightGround, rightTop, 1.7);
  ctx.strokeStyle = rgbString(accent, 0.34);
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 7]);
  ctx.beginPath();
  ctx.moveTo(leftTop.x, leftTop.y);
  ctx.lineTo(rightTop.x, rightTop.y);
  ctx.stroke();
  ctx.setLineDash([]);

  if (widthPx > 110) {
    const midX = (leftTop.x + rightTop.x) * 0.5;
    const midY = (leftTop.y + rightTop.y) * 0.5 - 13;
    ctx.globalCompositeOperation = 'source-over';
    ctx.font = '700 11px "Trebuchet MS", sans-serif';
    ctx.fillStyle = accentHex;
    drawSpacedText(ctx, STAGES[gate.stage].short, midX, midY, 2.2, 'center');
  }
  ctx.restore();
}function drawLighthouse(ctx, world, state, camera, atmosphere, time) {
  const lx = COURSE.lighthouseX;
  const lz = COURSE.lighthouseZ;
  const base = projectWorldPoint(lx, 0, lz, camera);
  const foot = projectWorldPoint(lx, 13, lz, camera);
  const top = projectWorldPoint(lx, 49, lz, camera);
  const roof = projectWorldPoint(lx, 57, lz, camera);
  if (!base || !foot || !top || !roof) return;
  if (foot.depth > 1100 || foot.x < -400 || foot.x > W + 400) return;

  const scale = clamp(foot.scale, 0.24, 16);
  const visible = clamp(1 - (foot.depth - 880) / 220, 0, 1);
  const warm = [255, 221, 148];
  const bright = [255, 247, 214];
  const baseY = foot.y;
  const topY = top.y;
  const towerHeight = Math.max(10, baseY - topY);
  const halfBottom = Math.max(2, 6.6 * scale);
  const halfTop = Math.max(1.4, 4.1 * scale);
  const lampPoint = projectWorldPoint(lx, 50, lz, camera) || { x: top.x, y: top.y - scale * 8 };
  const isNear = foot.depth < 620;

  ctx.save();
  ctx.globalAlpha = visible;

  const headlandWidth = Math.max(14, 46 * scale);
  const headlandHeight = Math.max(9, 18 * scale);
  const drawHeadlandMound = (offset, widthScale, heightScale, shade) => {
    const cx = base.x + offset;
    const w = headlandWidth * widthScale;
    const h = headlandHeight * heightScale;
    const gradient = ctx.createLinearGradient(cx - w, base.y - h, cx + w, base.y);
    gradient.addColorStop(0, rgbString(surfaceRockColor(atmosphere, 0.2 + shade, 0.1)));
    gradient.addColorStop(0.58, rgbString(surfaceRockColor(atmosphere, 0.52 + shade, 0.08)));
    gradient.addColorStop(1, rgbString(mixRgb(surfaceRockColor(atmosphere, 0.72 + shade, 0.05), atmosphere.rim, 0.25)));
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(cx - w, base.y + h * 0.28);
    ctx.lineTo(cx - w * 0.78, base.y - h * 0.18);
    ctx.lineTo(cx - w * 0.52, base.y - h * 0.3);
    ctx.lineTo(cx - w * 0.38, base.y - h * 0.72);
    ctx.lineTo(cx - w * 0.1, base.y - h * 0.58);
    ctx.lineTo(cx + w * 0.08, base.y - h);
    ctx.lineTo(cx + w * 0.28, base.y - h * 0.62);
    ctx.lineTo(cx + w * 0.58, base.y - h * 0.42);
    ctx.lineTo(cx + w * 0.78, base.y - h * 0.12);
    ctx.lineTo(cx + w, base.y + h * 0.28);
    ctx.closePath();
    ctx.fill();
  };
  drawHeadlandMound(-headlandWidth * 0.48, 0.72, 0.78, -0.04);
  drawHeadlandMound(headlandWidth * 0.44, 0.78, 0.86, -0.02);
  drawHeadlandMound(0, 0.68, 1.04, 0.05);

  const foamGradient = ctx.createRadialGradient(base.x, base.y, 0, base.x, base.y, headlandWidth * 1.08);
  foamGradient.addColorStop(0, rgbString([206, 244, 235], 0.26 * (1 - atmosphere.storm * 0.3)));
  foamGradient.addColorStop(1, rgbString([150, 220, 212], 0));
  ctx.fillStyle = foamGradient;
  ctx.beginPath();
  ctx.ellipse(base.x, base.y + headlandHeight * 0.12, headlandWidth * 1.08, Math.max(3, scale * 11), 0, 0, TAU);
  ctx.fill();

  const rayAngle = time * 0.48 + world.phase;
  const beamReach = clamp(100 + scale * 34, 110, 470);
  const rayX = Math.cos(rayAngle);
  const rayTilt = Math.sin(rayAngle);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const direction of [-1, 1]) {
    const endX = lampPoint.x + rayX * beamReach * direction;
    const endY = lampPoint.y - 26 - rayTilt * 34 * direction;
    const endSpreadX = Math.max(17, scale * 8.5);
    const endSpreadY = endSpreadX * 0.48;
    const beam = ctx.createLinearGradient(lampPoint.x, lampPoint.y, endX, endY);
    beam.addColorStop(0, rgbString(bright, 0.58));
    beam.addColorStop(0.24, rgbString(warm, 0.28));
    beam.addColorStop(1, rgbString(warm, 0));
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(lampPoint.x - scale * 0.9, lampPoint.y - scale * 1.8);
    ctx.lineTo(lampPoint.x + scale * 0.9, lampPoint.y + scale * 1.8);
    ctx.lineTo(endX + endSpreadX, endY + endSpreadY);
    ctx.lineTo(endX - endSpreadX, endY - endSpreadY);
    ctx.closePath();
    ctx.fill();
  }
  const haloRadius = clamp(64 * scale, 24, 180);
  const lampHalo = ctx.createRadialGradient(lampPoint.x, lampPoint.y, 0, lampPoint.x, lampPoint.y, haloRadius);
  lampHalo.addColorStop(0, rgbString(bright, 0.92));
  lampHalo.addColorStop(0.16, rgbString(warm, 0.62));
  lampHalo.addColorStop(0.48, rgbString(warm, 0.18));
  lampHalo.addColorStop(1, rgbString(warm, 0));
  ctx.fillStyle = lampHalo;
  ctx.beginPath();
  ctx.arc(lampPoint.x, lampPoint.y, haloRadius, 0, TAU);
  ctx.fill();
  ctx.restore();

  const towerGradient = ctx.createLinearGradient(foot.x - halfBottom, 0, foot.x + halfBottom, 0);
  towerGradient.addColorStop(0, '#b7a38e');
  towerGradient.addColorStop(0.26, '#f4d8b3');
  towerGradient.addColorStop(0.62, '#fff1d6');
  towerGradient.addColorStop(1, '#f2b986');
  ctx.fillStyle = towerGradient;
  ctx.beginPath();
  ctx.moveTo(foot.x - halfBottom, baseY);
  ctx.lineTo(top.x - halfTop, topY);
  ctx.lineTo(top.x + halfTop, topY);
  ctx.lineTo(foot.x + halfBottom, baseY);
  ctx.closePath();
  ctx.fill();

  for (const [startFraction, endFraction] of [[0.24, 0.36], [0.55, 0.67]]) {
    const yStart = lerp(baseY, topY, startFraction);
    const yEnd = lerp(baseY, topY, endFraction);
    const halfStart = lerp(halfBottom, halfTop, startFraction);
    const halfEnd = lerp(halfBottom, halfTop, endFraction);
    const stripeGradient = ctx.createLinearGradient(foot.x - halfStart, 0, foot.x + halfStart, 0);
    stripeGradient.addColorStop(0, '#9e3f43');
    stripeGradient.addColorStop(0.45, '#ff7960');
    stripeGradient.addColorStop(1, '#ffb47f');
    ctx.fillStyle = stripeGradient;
    ctx.beginPath();
    ctx.moveTo(foot.x - halfStart, yStart);
    ctx.lineTo(foot.x - halfEnd, yEnd);
    ctx.lineTo(foot.x + halfEnd, yEnd);
    ctx.lineTo(foot.x + halfStart, yStart);
    ctx.closePath();
    ctx.fill();
  }

  if (isNear) {
    const shadeGradient = ctx.createLinearGradient(foot.x - halfBottom, 0, foot.x + halfBottom, 0);
    shadeGradient.addColorStop(0, 'rgba(16, 23, 39, 0.38)');
    shadeGradient.addColorStop(0.34, 'rgba(16, 23, 39, 0)');
    shadeGradient.addColorStop(0.8, 'rgba(255, 238, 200, 0.12)');
    shadeGradient.addColorStop(1, 'rgba(255, 198, 124, 0.3)');
    ctx.fillStyle = shadeGradient;
    ctx.beginPath();
    ctx.moveTo(foot.x - halfBottom, baseY);
    ctx.lineTo(top.x - halfTop, topY);
    ctx.lineTo(top.x + halfTop, topY);
    ctx.lineTo(foot.x + halfBottom, baseY);
    ctx.closePath();
    ctx.fill();

    for (const fraction of [0.43, 0.78]) {
      const wy = lerp(baseY, topY, fraction);
      const wh = Math.max(2, towerHeight * 0.055);
      const ww = Math.max(1.5, lerp(halfBottom, halfTop, fraction) * 0.34);
      fillRoundRect(ctx, foot.x - ww * 0.5, wy - wh * 0.5, ww, wh, ww * 0.4, 'rgba(30, 36, 53, 0.82)', 'rgba(255, 224, 173, 0.45)', Math.max(0.7, scale * 0.12));
      ctx.fillStyle = 'rgba(255, 220, 146, 0.65)';
      ctx.fillRect(foot.x - ww * 0.26, wy - wh * 0.32, ww * 0.52, wh * 0.42);
    }
    ctx.strokeStyle = 'rgba(93, 66, 65, 0.38)';
    ctx.lineWidth = Math.max(0.8, scale * 0.18);
    for (const fraction of [0.22, 0.5, 0.7, 0.86]) {
      const y = lerp(baseY, topY, fraction);
      const half = lerp(halfBottom, halfTop, fraction);
      ctx.beginPath();
      ctx.moveTo(foot.x - half, y);
      ctx.lineTo(foot.x + half, y);
      ctx.stroke();
    }
  }

  const galleryHalf = Math.max(2.3, halfTop * 1.5);
  fillRoundRect(ctx, top.x - galleryHalf, topY - scale * 1.1, galleryHalf * 2, Math.max(2, scale * 2.4), scale * 0.65, '#253147', 'rgba(255, 211, 142, 0.75)', Math.max(0.8, scale * 0.18));
  ctx.strokeStyle = 'rgba(255, 230, 186, 0.7)';
  ctx.lineWidth = Math.max(0.8, scale * 0.14);
  for (let rail = -2; rail <= 2; rail += 1) {
    const rx = top.x + (rail / 2) * galleryHalf * 0.78;
    ctx.beginPath();
    ctx.moveTo(rx, topY - scale * 0.8);
    ctx.lineTo(rx, topY - scale * 4.6);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(top.x - galleryHalf * 0.82, topY - scale * 4.4);
  ctx.lineTo(top.x + galleryHalf * 0.82, topY - scale * 4.4);
  ctx.stroke();

  const lampBottomY = topY - scale * 3.1;
  const lampTopY = lampBottomY - Math.max(3, scale * 5.1);
  const lampHalf = Math.max(1.6, halfTop * 0.78);
  fillRoundRect(ctx, top.x - lampHalf, lampTopY, lampHalf * 2, Math.max(3, lampBottomY - lampTopY), lampHalf * 0.24, 'rgba(20, 30, 47, 0.92)', 'rgba(255, 216, 143, 0.86)', Math.max(0.9, scale * 0.2));
  const glassGradient = ctx.createLinearGradient(top.x, lampTopY, top.x, lampBottomY);
  glassGradient.addColorStop(0, '#fff8d8');
  glassGradient.addColorStop(0.5, '#ffd37e');
  glassGradient.addColorStop(1, '#ff9d58');
  ctx.fillStyle = glassGradient;
  ctx.fillRect(top.x - lampHalf * 0.64, lampTopY + Math.max(1, scale * 0.55), lampHalf * 1.28, Math.max(1.5, lampBottomY - lampTopY - scale * 1.1));
  ctx.strokeStyle = 'rgba(28, 38, 54, 0.75)';
  ctx.lineWidth = Math.max(0.7, scale * 0.18);
  ctx.beginPath();
  ctx.moveTo(top.x, lampTopY + 1);
  ctx.lineTo(top.x, lampBottomY - 1);
  ctx.stroke();

  const roofHalf = Math.max(2.4, halfTop * 1.18);
  const roofTipY = lampTopY - Math.max(3, scale * 5.4);
  const roofGradient = ctx.createLinearGradient(top.x - roofHalf, lampTopY, top.x + roofHalf, roofTipY);
  roofGradient.addColorStop(0, '#923d46');
  roofGradient.addColorStop(0.5, '#f16c5e');
  roofGradient.addColorStop(1, '#ffb27b');
  ctx.fillStyle = roofGradient;
  ctx.beginPath();
  ctx.moveTo(top.x - roofHalf, lampTopY);
  ctx.lineTo(top.x, roofTipY);
  ctx.lineTo(top.x + roofHalf, lampTopY);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 226, 171, 0.44)';
  ctx.lineWidth = Math.max(0.8, scale * 0.17);
  ctx.beginPath();
  ctx.moveTo(top.x, roofTipY);
  ctx.lineTo(top.x, roofTipY - Math.max(2, scale * 2.4));
  ctx.stroke();
  ctx.restore();
}

function drawParticles(ctx, state, camera, atmosphere) {
  if (state.particles.length === 0) return;
  ctx.save();
  ctx.lineCap = 'round';
  for (const particle of state.particles) {
    const point = projectWorldPoint(particle.x, particle.y, particle.z, camera);
    if (!point) continue;
    const previous = projectWorldPoint(particle.x - particle.vx * 0.035, particle.y - particle.vy * 0.035, particle.z - particle.vz * 0.035, camera);
    const alpha = clamp(particle.life / Math.max(0.12, particle.maxLife || 0.8), 0, 1);
    const size = clamp(particle.size * point.scale * 0.34, 1, 6.5);
    let color;
    if (particle.tone === 'spray') color = rgbString(mixRgb([206, 244, 235], atmosphere.mist, 0.2), alpha * 0.82);
    else if (particle.tone === 'spark') color = rgbString([255, 205, 121], alpha * 0.96);
    else color = rgbString(mixRgb(atmosphere.rockDark, atmosphere.rockLit, 0.5), alpha * 0.86);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = size * 1.25;
    if (previous) {
      ctx.beginPath();
      ctx.moveTo(previous.x, previous.y);
      ctx.lineTo(point.x, point.y);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(point.x, point.y, size, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}function drawRain(ctx, world, state, camera, atmosphere, time, near) {
  const density = atmosphere.storm;
  if (density < 0.04) return;
  const slant = -58 - camera.yaw * 65 - state.heading * 32 - camera.roll * 76;
  ctx.save();
  ctx.lineCap = 'round';
  for (const drop of world.rain) {
    if (near ? drop.layer < 0.54 : drop.layer >= 0.54) continue;
    const x = mod(drop.x - camera.x * 1.7 + time * (28 + drop.layer * 45), W + 150) - 75;
    const y = mod(drop.y + time * drop.speed, H + 110) - 55;
    const length = drop.length * (0.62 + drop.layer * 0.72);
    ctx.strokeStyle = `rgba(194, 226, 240, ${drop.alpha * density * (near ? 0.9 : 0.56)})`;
    ctx.lineWidth = drop.width * (near ? 1.08 : 0.78);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (slant * length) / 24, y + length);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPlane(ctx, state, camera, time, titleLayout) {
  const shakeX = camera.centerX - W * 0.5;
  const shakeY = camera.centerY - H * VIEW.horizon;
  const resultShift = state.status === 'won' || state.status === 'lost' ? 108 : 0;
  const baseX = W * 0.5 + (titleLayout ? 247 : 0) + resultShift + shakeX;
  const bob = titleLayout ? Math.sin(time * 1.45) * 4.2 : Math.sin(time * 2.25 + state.z * 0.01) * 1.2;
  const baseY = H * 0.725 - state.vy * 0.72 + bob + shakeY;
  const scale = titleLayout ? 1.15 : state.status === 'won' || state.status === 'lost' ? 0.95 : 1.02;
  const roll = state.roll * 0.84;

  ctx.save();
  ctx.translate(baseX, baseY);
  ctx.rotate(roll);
  ctx.scale(scale, scale);

  const speedRatio = clamp((state.speed - 30) / 50, 0, 1);
  const boosting = state.boosting;

  if (state.speed > 54 || boosting) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const trailAlpha = boosting ? 0.48 : clamp((state.speed - 54) / 35, 0, 0.26);
    for (const side of [-1, 1]) {
      const gradient = ctx.createLinearGradient(side * 70, 0, side * 93, 82);
      gradient.addColorStop(0, `rgba(255, 239, 208, ${trailAlpha})`);
      gradient.addColorStop(0.45, `rgba(166, 235, 229, ${trailAlpha * 0.55})`);
      gradient.addColorStop(1, 'rgba(166, 235, 229, 0)');
      ctx.strokeStyle = gradient;
      ctx.lineWidth = boosting ? 4.4 : 2.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(side * 70, 3);
      ctx.quadraticCurveTo(side * (78 + speedRatio * 4), 34, side * (88 + speedRatio * 8), 84);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.save();
  const exhaustGradient = ctx.createLinearGradient(0, 42, 0, 102);
  exhaustGradient.addColorStop(0, boosting ? 'rgba(255, 196, 108, 0.72)' : 'rgba(224, 223, 207, 0.28)');
  exhaustGradient.addColorStop(0.34, boosting ? 'rgba(255, 118, 88, 0.44)' : 'rgba(198, 216, 219, 0.1)');
  exhaustGradient.addColorStop(1, 'rgba(180, 200, 212, 0)');
  ctx.strokeStyle = exhaustGradient;
  ctx.lineCap = 'round';
  ctx.lineWidth = boosting ? 7.5 : 3.6;
  ctx.beginPath();
  ctx.moveTo(-8, 49);
  ctx.quadraticCurveTo(-10, 74, -4, 104);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(8, 49);
  ctx.quadraticCurveTo(12, 74, 5, 104);
  ctx.stroke();
  if (boosting) {
    ctx.fillStyle = 'rgba(255, 209, 126, 0.68)';
    ctx.beginPath();
    ctx.moveTo(-10, 49);
    ctx.lineTo(-4, 79 + Math.sin(time * 43) * 4);
    ctx.lineTo(1, 49);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(5, 49);
    ctx.lineTo(10, 76 + Math.sin(time * 39 + 1.2) * 4);
    ctx.lineTo(15, 49);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const drawWingHalf = (side) => {
    ctx.save();
    ctx.scale(side, 1);
    const wingGradient = ctx.createLinearGradient(6, -8, 72, 12);
    wingGradient.addColorStop(0, rgbString(mixRgb([14, 43, 58], [36, 90, 105], 0.18 + speedRatio * 0.2)));
    wingGradient.addColorStop(0.62, '#174657');
    wingGradient.addColorStop(1, '#0e3042');
    ctx.fillStyle = wingGradient;
    ctx.beginPath();
    ctx.moveTo(4, -6);
    ctx.lineTo(64, -3);
    ctx.quadraticCurveTo(76, -1, 74, 8);
    ctx.lineTo(58, 10);
    ctx.lineTo(12, 12);
    ctx.lineTo(3, 10);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 234, 199, 0.44)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(6, -5.5);
    ctx.lineTo(63, -2.6);
    ctx.quadraticCurveTo(74, -0.7, 73, 6.5);
    ctx.stroke();
    const tipGradient = ctx.createLinearGradient(54, 0, 76, 8);
    tipGradient.addColorStop(0, '#ff8a66');
    tipGradient.addColorStop(1, '#ffc27f');
    ctx.fillStyle = tipGradient;
    ctx.beginPath();
    ctx.moveTo(59, -3.3);
    ctx.lineTo(73.5, -1.2);
    ctx.lineTo(74, 8);
    ctx.lineTo(58, 10);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(5, 20, 31, 0.5)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(28, 1);
    ctx.lineTo(28, 10.8);
    ctx.moveTo(43, 0.2);
    ctx.lineTo(43, 10.4);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 231, 195, 0.3)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(29.2, 1);
    ctx.lineTo(29.2, 10.5);
    ctx.moveTo(44.2, 0.4);
    ctx.lineTo(44.2, 10.1);
    ctx.stroke();
    ctx.restore();
  };
  drawWingHalf(-1);
  drawWingHalf(1);

  const finGradient = ctx.createLinearGradient(-8, 45, 10, 14);
  finGradient.addColorStop(0, '#9f3f45');
  finGradient.addColorStop(0.48, '#ff7a5d');
  finGradient.addColorStop(1, '#ffb576');
  ctx.fillStyle = finGradient;
  ctx.beginPath();
  ctx.moveTo(-1, 47);
  ctx.lineTo(-7, 26);
  ctx.lineTo(0, 15);
  ctx.lineTo(8, 27);
  ctx.lineTo(6, 47);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 229, 185, 0.64)';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(0, 15.5);
  ctx.lineTo(-6, 26.5);
  ctx.stroke();

  const tailGradient = ctx.createLinearGradient(-34, 42, 34, 48);
  tailGradient.addColorStop(0, '#0d2d3e');
  tailGradient.addColorStop(0.5, '#205468');
  tailGradient.addColorStop(1, '#0f3345');
  ctx.fillStyle = tailGradient;
  ctx.beginPath();
  ctx.moveTo(-36, 44);
  ctx.lineTo(-7, 39);
  ctx.lineTo(7, 39);
  ctx.lineTo(36, 44);
  ctx.lineTo(34, 49);
  ctx.lineTo(7, 45);
  ctx.lineTo(-7, 45);
  ctx.lineTo(-34, 49);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 224, 180, 0.4)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-35, 44.4);
  ctx.lineTo(-7, 39.5);
  ctx.lineTo(7, 39.5);
  ctx.lineTo(35, 44.4);
  ctx.stroke();
  ctx.fillStyle = '#ff9d6c';
  ctx.beginPath();
  ctx.moveTo(-36, 44);
  ctx.lineTo(-26, 42.4);
  ctx.lineTo(-27, 48.2);
  ctx.lineTo(-34, 49);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(36, 44);
  ctx.lineTo(26, 42.4);
  ctx.lineTo(27, 48.2);
  ctx.lineTo(34, 49);
  ctx.closePath();
  ctx.fill();

  const bodyGradient = ctx.createLinearGradient(-12, -48, 13, 48);
  bodyGradient.addColorStop(0, '#c7a78c');
  bodyGradient.addColorStop(0.26, '#f6ddba');
  bodyGradient.addColorStop(0.55, '#fff0d2');
  bodyGradient.addColorStop(0.82, '#f4c89b');
  bodyGradient.addColorStop(1, '#b98369');
  ctx.fillStyle = bodyGradient;
  ctx.beginPath();
  ctx.moveTo(-6.5, -48);
  ctx.quadraticCurveTo(0, -51, 6.5, -48);
  ctx.lineTo(11, -21);
  ctx.lineTo(10, 16);
  ctx.lineTo(7, 43);
  ctx.quadraticCurveTo(0, 51, -7, 43);
  ctx.lineTo(-10, 16);
  ctx.lineTo(-11, -21);
  ctx.closePath();
  ctx.fill();

  const stripeGradient = ctx.createLinearGradient(-4, -45, 4, 45);
  stripeGradient.addColorStop(0, '#ff976c');
  stripeGradient.addColorStop(0.54, '#ff7058');
  stripeGradient.addColorStop(1, '#d64e4e');
  ctx.fillStyle = stripeGradient;
  ctx.beginPath();
  ctx.moveTo(-1.8, -46);
  ctx.lineTo(1.8, -46);
  ctx.lineTo(2.7, 42);
  ctx.lineTo(-2.7, 42);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(86, 60, 61, 0.34)';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(-7.5, 21);
  ctx.quadraticCurveTo(0, 24, 7.5, 21);
  ctx.moveTo(-6.4, 35);
  ctx.quadraticCurveTo(0, 37.6, 6.4, 35);
  ctx.stroke();

  const canopyGradient = ctx.createLinearGradient(-9, -28, 9, -6);
  canopyGradient.addColorStop(0, '#102c3e');
  canopyGradient.addColorStop(0.42, '#285d70');
  canopyGradient.addColorStop(0.7, '#173b50');
  canopyGradient.addColorStop(1, '#0a1f30');
  ctx.fillStyle = canopyGradient;
  ctx.beginPath();
  ctx.ellipse(0, -17, 8.4, 12.6, 0, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 225, 184, 0.64)';
  ctx.lineWidth = 1.35;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(178, 235, 232, 0.58)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-4.8, -23);
  ctx.quadraticCurveTo(-1.2, -27, 2.8, -23.5);
  ctx.stroke();

  const cowlingGradient = ctx.createLinearGradient(-10, -50, 10, -34);
  cowlingGradient.addColorStop(0, '#b94a4e');
  cowlingGradient.addColorStop(0.5, '#ff745b');
  cowlingGradient.addColorStop(1, '#ffb777');
  ctx.fillStyle = cowlingGradient;
  ctx.beginPath();
  ctx.ellipse(0, -44.5, 10.4, 8.6, 0, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 235, 201, 0.62)';
  ctx.lineWidth = 1.05;
  ctx.stroke();

  for (const side of [-1, 1]) {
    ctx.strokeStyle = 'rgba(244, 219, 183, 0.72)';
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.moveTo(side * 5.5, 10);
    ctx.lineTo(side * 36, 6.5);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(21, 47, 61, 0.48)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(side * 8, 17);
    ctx.lineTo(side * 23, 24);
    ctx.stroke();
    ctx.fillStyle = '#111b27';
    ctx.beginPath();
    ctx.arc(side * 25, 26.5, 7.1, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 228, 187, 0.55)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.fillStyle = '#d7b18a';
    ctx.beginPath();
    ctx.arc(side * 25, 26.5, 2.8, 0, TAU);
    ctx.fill();
  }

  const propY = -51;
  const throttle = clamp(state.throttle, 0, 1);
  const propAlpha = 0.32 + throttle * 0.44;
  ctx.save();
  ctx.translate(0, propY);
  ctx.fillStyle = `rgba(255, 232, 191, ${0.11 + throttle * 0.08})`;
  ctx.beginPath();
  ctx.ellipse(0, 0, 25 + throttle * 6, 7.8, 0, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = `rgba(255, 234, 195, ${propAlpha * 0.66})`;
  ctx.lineWidth = 1.15;
  ctx.stroke();
  ctx.rotate(time * (25 + throttle * 32) + state.seed * 0.17);
  ctx.scale(1, 0.36);
  ctx.strokeStyle = `rgba(255, 218, 163, ${propAlpha})`;
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-26, 0);
  ctx.lineTo(26, 0);
  ctx.stroke();
  ctx.rotate(Math.PI * 0.5);
  ctx.strokeStyle = `rgba(255, 195, 130, ${propAlpha * 0.74})`;
  ctx.beginPath();
  ctx.moveTo(-22, 0);
  ctx.lineTo(22, 0);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#d6a56f';
  ctx.beginPath();
  ctx.arc(0, propY, 4.1, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#53343a';
  ctx.beginPath();
  ctx.arc(0, propY, 1.7, 0, TAU);
  ctx.fill();
  ctx.restore();
}function drawVignette(ctx, state, time) {
  const vignette = ctx.createRadialGradient(W * 0.5, H * 0.47, 180, W * 0.5, H * 0.5, 790);
  vignette.addColorStop(0, 'rgba(2, 6, 13, 0)');
  vignette.addColorStop(0.64, 'rgba(2, 6, 13, 0.08)');
  vignette.addColorStop(0.86, 'rgba(2, 6, 13, 0.34)');
  vignette.addColorStop(1, 'rgba(2, 5, 12, 0.62)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);

  const topShade = ctx.createLinearGradient(0, 0, 0, 120);
  topShade.addColorStop(0, 'rgba(3, 7, 15, 0.36)');
  topShade.addColorStop(1, 'rgba(3, 7, 15, 0)');
  ctx.fillStyle = topShade;
  ctx.fillRect(0, 0, W, 120);

  const bottomShade = ctx.createLinearGradient(0, H - 150, 0, H);
  bottomShade.addColorStop(0, 'rgba(3, 7, 15, 0)');
  bottomShade.addColorStop(1, 'rgba(3, 7, 15, 0.46)');
  ctx.fillStyle = bottomShade;
  ctx.fillRect(0, H - 150, W, 150);

  if (state.hitFlash > 0.01) {
    const edge = ctx.createRadialGradient(W * 0.5, H * 0.5, 220, W * 0.5, H * 0.5, 760);
    edge.addColorStop(0, 'rgba(255, 76, 75, 0)');
    edge.addColorStop(0.72, `rgba(255, 76, 75, ${state.hitFlash * 0.08})`);
    edge.addColorStop(1, `rgba(255, 69, 70, ${state.hitFlash * 0.46})`);
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, W, H);
  }

  if (state.stalled && state.status === 'playing') {
    const pulse = 0.55 + 0.45 * Math.sin(time * 7);
    const edge = ctx.createRadialGradient(W * 0.5, H * 0.5, 260, W * 0.5, H * 0.5, 760);
    edge.addColorStop(0, 'rgba(255, 88, 83, 0)');
    edge.addColorStop(1, `rgba(255, 83, 79, ${0.11 * pulse})`);
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, W, H);
  }
}

function drawAttitudeIndicator(ctx, cx, cy, radius, state) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TAU);
  ctx.clip();

  const pitchOffset = clamp(state.pitch * 96, -38, 38);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-state.roll * 0.9);
  const sky = ctx.createLinearGradient(0, -radius * 2, 0, 0);
  sky.addColorStop(0, '#153b58');
  sky.addColorStop(1, '#2b7790');
  ctx.fillStyle = sky;
  ctx.fillRect(-radius * 1.6, -radius * 2, radius * 3.2, radius * 2 + pitchOffset + 2);
  const ground = ctx.createLinearGradient(0, 0, 0, radius * 2);
  ground.addColorStop(0, '#8b4c43');
  ground.addColorStop(0.35, '#3c2f3e');
  ground.addColorStop(1, '#1b2231');
  ctx.fillStyle = ground;
  ctx.fillRect(-radius * 1.6, -radius + pitchOffset, radius * 3.2, radius * 3);
  ctx.strokeStyle = 'rgba(255, 240, 210, 0.86)';
  ctx.lineWidth = 1.35;
  ctx.beginPath();
  ctx.moveTo(-radius * 1.4, pitchOffset);
  ctx.lineTo(radius * 1.4, pitchOffset);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 240, 210, 0.3)';
  ctx.lineWidth = 1;
  for (const offset of [-22, -11, 11, 22]) {
    const y = pitchOffset - offset * 1.5;
    const half = Math.abs(offset) === 11 ? radius * 0.25 : radius * 0.4;
    ctx.beginPath();
    ctx.moveTo(-half, y);
    ctx.lineTo(half, y);
    ctx.stroke();
  }
  ctx.restore();

  ctx.beginPath();
  ctx.moveTo(cx - 25, cy + 1);
  ctx.lineTo(cx - 9, cy + 1);
  ctx.lineTo(cx, cy - 5);
  ctx.lineTo(cx + 9, cy + 1);
  ctx.lineTo(cx + 25, cy + 1);
  ctx.strokeStyle = 'rgba(9, 18, 31, 0.9)';
  ctx.lineWidth = 4.5;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 224, 158, 0.96)';
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255, 224, 158, 0.96)';
  ctx.beginPath();
  ctx.arc(cx, cy, 2.7, 0, TAU);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 234, 196, 0.34)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(5, 12, 23, 0.86)';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(cx, cy, radius - 2.5, 0, TAU);
  ctx.stroke();
  for (let index = 0; index < 12; index += 1) {
    const angle = (index / 12) * TAU;
    ctx.strokeStyle = index % 3 === 0 ? 'rgba(255, 222, 160, 0.7)' : 'rgba(255, 235, 201, 0.28)';
    ctx.lineWidth = index % 3 === 0 ? 1.4 : 1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * (radius - 5), cy + Math.sin(angle) * (radius - 5));
    ctx.lineTo(cx + Math.cos(angle) * (radius - 10), cy + Math.sin(angle) * (radius - 10));
    ctx.stroke();
  }
  ctx.restore();
}

function atmosphereAccent(index) {
  const hex = STAGES[index].accent;
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function drawHud(ctx, world, state, time, view) {
  const alpha = state.status === 'playing' ? 1 : 0.66;
  ctx.save();
  ctx.globalAlpha = alpha;

  drawGlassPanel(ctx, 30, 24, 304, 66, 16);
  drawWingMark(ctx, 62, 58, 1.05, '#ffd18a');
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#fff0d3';
  ctx.font = '700 17px Georgia, serif';
  ctx.fillText('LAST LIGHT WING', 88, 52);
  ctx.fillStyle = 'rgba(255, 235, 202, 0.55)';
  ctx.font = '700 9px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, `DUSK RUN  ·  SEED ${state.seed}`, 88, 71, 1.6, 'left');

  const daylightRatio = clamp(state.daylight / TIMING.daylightSeconds, 0, 1);
  const lowTime = state.daylight <= 16;
  const timePulse = lowTime ? 0.68 + 0.32 * Math.sin(time * 7.5) : 1;
  drawGlassPanel(ctx, 454, 20, 372, 82, 18);
  const timeColor = lowTime ? '#ff8974' : '#ffe2a4';
  const sunColor = lowTime ? `rgba(255, 117, 103, ${0.55 + timePulse * 0.42})` : 'rgba(255, 213, 137, 0.9)';
  drawSunIcon(ctx, 486, 60, 14, sunColor);
  ctx.fillStyle = 'rgba(255, 235, 202, 0.58)';
  ctx.font = '700 9px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, 'DAYLIGHT REMAINING', 514, 41, 1.8, 'left');
  ctx.fillStyle = timeColor;
  ctx.font = '700 31px "Consolas", "Lucida Console", monospace';
  ctx.fillText(formatClock(state.daylight), 513, 72);
  const barX = 514;
  const barY = 82;
  const barW = 286;
  fillRoundRect(ctx, barX, barY, barW, 6, 3, 'rgba(255, 239, 211, 0.11)');
  const barGradient = ctx.createLinearGradient(barX, 0, barX + barW, 0);
  barGradient.addColorStop(0, lowTime ? '#ff5e63' : '#ffcb70');
  barGradient.addColorStop(1, lowTime ? '#ffb36b' : '#ff7d63');
  if (daylightRatio > 0.01) fillRoundRect(ctx, barX, barY, Math.max(5, barW * daylightRatio), 6, 3, barGradient);
  for (let tick = 1; tick < 6; tick += 1) {
    ctx.fillStyle = 'rgba(7, 15, 28, 0.6)';
    ctx.fillRect(barX + (barW * tick) / 6, barY, 1.5, 6);
  }

  drawGlassPanel(ctx, 964, 24, 286, 66, 16);
  ctx.fillStyle = 'rgba(255, 235, 202, 0.58)';
  ctx.font = '700 9px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, 'SCORE', 984, 44, 2, 'left');
  ctx.fillStyle = '#fff1d5';
  ctx.font = '700 25px "Consolas", "Lucida Console", monospace';
  ctx.fillText(formatScore(state.score), 983, 73);
  ctx.fillStyle = 'rgba(255, 235, 202, 0.58)';
  ctx.font = '700 9px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, 'BEST', 1152, 44, 2, 'left');
  ctx.fillStyle = '#ffd187';
  ctx.font = '700 18px "Consolas", "Lucida Console", monospace';
  ctx.fillText(formatScore(state.best), 1153, 73);

  drawGlassPanel(ctx, 992, 104, 258, 34, 17, 0.94);
  const targetAngle = Math.atan2(COURSE.lighthouseX - state.x, 70);
  ctx.save();
  ctx.translate(1012, 121);
  ctx.rotate(clamp(targetAngle * 0.7, -0.75, 0.75));
  ctx.fillStyle = '#ffd187';
  ctx.beginPath();
  ctx.moveTo(0, -7);
  ctx.lineTo(6, 5);
  ctx.lineTo(0, 2.5);
  ctx.lineTo(-6, 5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = 'rgba(255, 237, 206, 0.82)';
  ctx.font = '700 10px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, 'LIGHTHOUSE', 1030, 125, 1.4, 'left');
  ctx.fillStyle = '#ffe0a3';
  ctx.font = '700 12px "Consolas", "Lucida Console", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${Math.round(waypointDistance(state.z))} M`, 1234, 125.5);
  ctx.textAlign = 'left';

  const stage = stageIndexAt(state.z);
  const progressX = 475;
  const progressY = 125;
  const progressW = 330;
  const nodeXs = [progressX, progressX + progressW * 0.5, progressX + progressW];
  ctx.strokeStyle = 'rgba(255, 235, 202, 0.17)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(nodeXs[0], progressY);
  ctx.lineTo(nodeXs[2], progressY);
  ctx.stroke();
  const segmentStart = stage === 0 ? 0 : stage === 1 ? COURSE.stormStart : COURSE.stormEnd;
  const segmentEnd = stage === 0 ? COURSE.stormStart : stage === 1 ? COURSE.stormEnd : COURSE.goalZ;
  const currentProgress = clamp((state.z - segmentStart) / Math.max(1, segmentEnd - segmentStart), 0, 1);
  const activeStart = nodeXs[stage];
  const activeEnd = stage === 2 ? nodeXs[2] : lerp(nodeXs[stage], nodeXs[stage + 1], currentProgress);
  ctx.strokeStyle = rgbString(atmosphereAccent(stage), 0.9);
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(activeStart, progressY);
  ctx.lineTo(activeEnd, progressY);
  ctx.stroke();
  for (let index = 0; index < 3; index += 1) {
    const complete = index < stage || (index === 2 && state.status === 'won');
    const active = index === stage;
    const accent = atmosphereAccent(index);
    ctx.beginPath();
    ctx.arc(nodeXs[index], progressY, active ? 5.2 : 3.8, 0, TAU);
    ctx.fillStyle = active ? rgbString(accent, 1) : complete ? 'rgba(232, 242, 224, 0.7)' : 'rgba(8, 18, 31, 0.94)';
    ctx.fill();
    ctx.strokeStyle = active || complete ? rgbString(accent, 0.92) : 'rgba(255, 235, 202, 0.3)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    if (active) {
      ctx.beginPath();
      ctx.arc(nodeXs[index], progressY, 9 + 1.5 * Math.sin(time * 4), 0, TAU);
      ctx.strokeStyle = rgbString(accent, 0.32);
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.font = '700 8.5px "Trebuchet MS", sans-serif';
    ctx.fillStyle = active ? rgbString(accent, 0.94) : 'rgba(255, 235, 202, 0.42)';
    drawSpacedText(ctx, `${String(index + 1).padStart(2, '0')} ${STAGES[index].short}`, nodeXs[index], progressY + 19, 1.1, 'center');
  }

  drawGlassPanel(ctx, 30, 552, 358, 140, 18);
  drawAttitudeIndicator(ctx, 100, 622, 48, state);
  const headingDegrees = Math.round(((state.heading * 180) / Math.PI + 360) % 360);
  ctx.fillStyle = 'rgba(255, 235, 202, 0.54)';
  ctx.font = '700 8.5px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, 'HEADING', 174, 578, 1.5, 'left');
  ctx.fillStyle = '#fff0d2';
  ctx.font = '700 19px "Consolas", "Lucida Console", monospace';
  ctx.fillText(`${String(headingDegrees).padStart(3, '0')}°`, 241, 579);
  const cardinal = headingDegrees < 23 || headingDegrees > 337 ? 'N' : headingDegrees < 68 ? 'NE' : headingDegrees < 113 ? 'E' : headingDegrees < 158 ? 'SE' : headingDegrees < 203 ? 'S' : headingDegrees < 248 ? 'SW' : headingDegrees < 293 ? 'W' : 'NW';
  ctx.fillStyle = '#ffd187';
  ctx.font = '700 10px "Trebuchet MS", sans-serif';
  ctx.fillText(cardinal, 317, 578);

  const compassX = 174;
  const compassY = 592;
  const compassW = 186;
  ctx.strokeStyle = 'rgba(255, 236, 204, 0.17)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(compassX, compassY);
  ctx.lineTo(compassX + compassW, compassY);
  ctx.stroke();
  for (let tick = -4; tick <= 4; tick += 1) {
    const tx = compassX + compassW * 0.5 + tick * 21 - state.heading * 62;
    ctx.strokeStyle = tick === 0 ? '#ffd28a' : 'rgba(255, 236, 204, 0.28)';
    ctx.lineWidth = tick === 0 ? 1.8 : 1;
    ctx.beginPath();
    ctx.moveTo(tx, compassY - (tick === 0 ? 4.5 : 2.5));
    ctx.lineTo(tx, compassY + (tick === 0 ? 4.5 : 2.5));
    ctx.stroke();
  }
  ctx.fillStyle = '#ffd28a';
  ctx.beginPath();
  ctx.moveTo(compassX + compassW * 0.5, compassY - 8);
  ctx.lineTo(compassX + compassW * 0.5 - 3.5, compassY - 13);
  ctx.lineTo(compassX + compassW * 0.5 + 3.5, compassY - 13);
  ctx.closePath();
  ctx.fill();

  const statY = 632;
  const statBlocks = [
    { label: 'ALTITUDE', value: `${String(Math.round(state.y * 10)).padStart(3, '0')} M`, x: 174 },
    { label: 'AIRSPEED', value: `${String(Math.round(state.speed * 3.25)).padStart(3, '0')} KM/H`, x: 278 },
  ];
  for (const block of statBlocks) {
    ctx.fillStyle = 'rgba(255, 235, 202, 0.5)';
    ctx.font = '700 8px "Trebuchet MS", sans-serif';
    drawSpacedText(ctx, block.label, block.x, statY, 1.4, 'left');
    ctx.fillStyle = state.stalled && block.label === 'AIRSPEED' ? '#ff7d70' : '#fff0d2';
    ctx.font = '700 16px "Consolas", "Lucida Console", monospace';
    ctx.fillText(block.value, block.x, statY + 19);
  }
  const throttleX = 174;
  const throttleY = 668;
  ctx.fillStyle = 'rgba(255, 235, 202, 0.5)';
  ctx.font = '700 8px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, 'THRUST', throttleX, throttleY, 1.4, 'left');
  fillRoundRect(ctx, throttleX + 52, throttleY - 6, 132, 5, 2.5, 'rgba(255, 239, 211, 0.12)');
  fillRoundRect(ctx, throttleX + 52, throttleY - 6, Math.max(4, 132 * clamp(state.throttle, 0, 1)), 5, 2.5, state.boosting ? '#ff916a' : '#ffd187');
  ctx.fillStyle = state.boosting ? '#ff9c72' : 'rgba(255, 235, 202, 0.52)';
  ctx.font = '700 8.5px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(state.boosting ? 'BOOST' : 'CRUISE', throttleX + 278, throttleY);
  ctx.textAlign = 'left';

  drawGlassPanel(ctx, 986, 576, 264, 116, 18);
  const fuelRatio = clamp(state.fuel / FLIGHT.maxFuel, 0, 1);
  const lowFuel = state.fuel <= 20;
  ctx.fillStyle = 'rgba(255, 235, 202, 0.54)';
  ctx.font = '700 8.5px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, 'FUEL RESERVE', 1006, 601, 1.6, 'left');
  ctx.fillStyle = lowFuel ? '#ff8577' : '#fff0d2';
  ctx.font = '700 24px "Consolas", "Lucida Console", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${String(Math.round(state.fuel)).padStart(2, '0')}%`, 1232, 603);
  ctx.textAlign = 'left';
  const fuelCells = 16;
  const cellGap = 3;
  const cellW = (222 - (fuelCells - 1) * cellGap) / fuelCells;
  for (let index = 0; index < fuelCells; index += 1) {
    const filled = index / fuelCells < fuelRatio;
    let color = filled ? (lowFuel ? '#ff7468' : index < 5 ? '#ff976c' : '#ffce7d') : 'rgba(255, 238, 208, 0.12)';
    if (state.boosting && filled && index >= fuelCells - 4) color = '#fff2c2';
    fillRoundRect(ctx, 1006 + index * (cellW + cellGap), 617, cellW, 11, 2.5, color);
  }
  ctx.fillStyle = 'rgba(255, 235, 202, 0.52)';
  ctx.font = '700 8.5px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, 'DRAIN 0.34/s', 1006, 651, 1.2, 'left');
  ctx.fillStyle = state.boosting ? '#ffb280' : 'rgba(255, 235, 202, 0.68)';
  drawSpacedText(ctx, 'SPACE · BOOST 3.8/s', 1006, 670, 1.1, 'left');
  ctx.fillStyle = view.muted ? 'rgba(255, 132, 117, 0.8)' : 'rgba(255, 235, 202, 0.42)';
  ctx.textAlign = 'right';
  ctx.font = '700 8px "Trebuchet MS", sans-serif';
  ctx.fillText(view.muted ? 'SOUND OFF · M' : 'SOUND ON · M', 1232, 670);
  ctx.textAlign = 'left';

  ctx.fillStyle = 'rgba(255, 238, 211, 0.48)';
  ctx.font = '700 9px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, 'A / D  BANK    ·    W / S  CLIMB + DIVE    ·    SPACE  BOOST', 640, 700, 1.25, 'center');

  if (state.stalled && state.status === 'playing') {
    const pulse = 0.56 + 0.44 * Math.sin(time * 8.8);
    fillRoundRect(ctx, 518, 196, 244, 38, 19, `rgba(49, 13, 20, ${0.66 + pulse * 0.22})`, `rgba(255, 107, 103, ${0.5 + pulse * 0.45})`, 1.4);
    ctx.fillStyle = `rgba(255, 183, 164, ${0.8 + pulse * 0.2})`;
    ctx.font = '700 11px "Trebuchet MS", sans-serif';
    drawSpacedText(ctx, 'STALL  ·  LOWER THE NOSE', 640, 219, 1.85, 'center');
  }
  if (lowFuel && state.status === 'playing' && !state.stalled) {
    ctx.fillStyle = 'rgba(255, 137, 120, 0.9)';
    ctx.font = '700 9px "Trebuchet MS", sans-serif';
    drawSpacedText(ctx, 'LOW FUEL · FIND A LANTERN', 1118, 562, 1.4, 'center');
  }

  if (state.toast && state.toast.time > 0) {
    const fadeIn = clamp((2.2 - state.toast.time) * 8, 0, 1);
    const fadeOut = clamp(state.toast.time * 2.4, 0, 1);
    const alphaToast = Math.min(fadeIn, fadeOut);
    const tone = state.toast.tone;
    const border = tone === 'success' ? 'rgba(142, 232, 200, 0.54)' : tone === 'warn' ? 'rgba(255, 143, 113, 0.65)' : 'rgba(255, 221, 160, 0.42)';
    ctx.save();
    ctx.globalAlpha = alphaToast;
    ctx.font = '700 10px "Trebuchet MS", sans-serif';
    const pillWidth = clamp(state.toast.text.length * 8.6 + 60, 190, 470);
    fillRoundRect(ctx, 640 - pillWidth * 0.5, 250, pillWidth, 32, 16, 'rgba(8, 17, 30, 0.78)', border, 1.1);
    ctx.fillStyle = tone === 'success' ? '#d4faeb' : tone === 'warn' ? '#ffd2c3' : '#ffe7bd';
    drawSpacedText(ctx, state.toast.text, 640, 270, 1.4, 'center');
    ctx.restore();
  }

  if (state.banner && state.banner.time > 0) {
    const fade = clamp(Math.min(state.banner.time, state.banner.duration - state.banner.time) * 2.8, 0, 1);
    const accent = state.banner.accent;
    ctx.save();
    ctx.globalAlpha = fade;
    const y = 158 - (1 - fade) * 12;
    const gradient = ctx.createLinearGradient(320, 0, 960, 0);
    gradient.addColorStop(0, 'rgba(8, 17, 29, 0)');
    gradient.addColorStop(0.18, 'rgba(8, 17, 29, 0.68)');
    gradient.addColorStop(0.82, 'rgba(8, 17, 29, 0.68)');
    gradient.addColorStop(1, 'rgba(8, 17, 29, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(320, y - 48, 640, 104);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(450, y + 29);
    ctx.lineTo(830, y + 29);
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.font = '700 9.5px "Trebuchet MS", sans-serif';
    drawSpacedText(ctx, `STAGE ${String(stage + 1).padStart(2, '0')}`, 640, y - 22, 3.2, 'center');
    ctx.fillStyle = '#fff0d4';
    ctx.font = '700 39px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(state.banner.title, 640, y + 16);
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255, 238, 208, 0.72)';
    ctx.font = '600 12px "Trebuchet MS", sans-serif';
    drawSpacedText(ctx, state.banner.subtitle.toUpperCase(), 640, y + 49, 1.55, 'center');
    ctx.restore();
  }
  ctx.restore();
}function drawTitleOverlay(ctx, world, state, time, view) {
  const leftShade = ctx.createLinearGradient(0, 0, 760, 0);
  leftShade.addColorStop(0, 'rgba(4, 9, 18, 0.92)');
  leftShade.addColorStop(0.5, 'rgba(4, 9, 18, 0.74)');
  leftShade.addColorStop(0.8, 'rgba(4, 9, 18, 0.26)');
  leftShade.addColorStop(1, 'rgba(4, 9, 18, 0)');
  ctx.fillStyle = leftShade;
  ctx.fillRect(0, 0, 800, H);
  const sweep = ctx.createLinearGradient(0, 520, 0, H);
  sweep.addColorStop(0, 'rgba(4, 9, 18, 0)');
  sweep.addColorStop(1, 'rgba(4, 9, 18, 0.78)');
  ctx.fillStyle = sweep;
  ctx.fillRect(0, 520, W, 200);

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ff9870';
  ctx.fillRect(82, 92, 38, 2);
  ctx.fillStyle = 'rgba(255, 223, 176, 0.82)';
  ctx.font = '700 10.5px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, 'AN OFFLINE FLIGHT ADVENTURE', 132, 97, 2.45, 'left');

  ctx.fillStyle = '#fff1d6';
  ctx.font = '700 73px Georgia, "Times New Roman", serif';
  ctx.fillText('LAST LIGHT', 77, 193);
  const titleGradient = ctx.createLinearGradient(76, 273, 470, 207);
  titleGradient.addColorStop(0, '#ff9a6b');
  titleGradient.addColorStop(0.55, '#ffc276');
  titleGradient.addColorStop(1, '#ffe5a6');
  ctx.fillStyle = titleGradient;
  ctx.font = 'italic 700 104px Georgia, "Times New Roman", serif';
  ctx.fillText('WING', 76, 280);
  ctx.fillStyle = 'rgba(255, 163, 110, 0.7)';
  ctx.beginPath();
  ctx.moveTo(390, 246);
  ctx.quadraticCurveTo(476, 205, 566, 223);
  ctx.quadraticCurveTo(492, 219, 458, 250);
  ctx.quadraticCurveTo(422, 237, 390, 246);
  ctx.closePath();
  ctx.fill();
  drawWingMark(ctx, 526, 214, 0.95, 'rgba(255, 224, 166, 0.86)');

  ctx.fillStyle = 'rgba(255, 236, 209, 0.82)';
  ctx.font = '400 17px "Trebuchet MS", sans-serif';
  ctx.fillText('A dying sun. A drowned coast.', 82, 334);
  ctx.fillText('One lighthouse left to reach.', 82, 359);

  const stagePills = [
    { n: '01', label: 'SEA STACKS', color: '#ffbf73' },
    { n: '02', label: 'STORM CANYON', color: '#85d6d1' },
    { n: '03', label: 'LIGHTHOUSE', color: '#ffe09a' },
  ];
  let pillX = 82;
  for (const pill of stagePills) {
    ctx.font = '700 9px "Trebuchet MS", sans-serif';
    const width = ctx.measureText(pill.label).width + 80;
    fillRoundRect(ctx, pillX, 389, width, 34, 17, 'rgba(11, 23, 38, 0.66)', 'rgba(255, 236, 205, 0.2)', 1);
    ctx.fillStyle = pill.color;
    ctx.beginPath();
    ctx.arc(pillX + 18, 406, 3.4, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 239, 212, 0.54)';
    ctx.font = '700 8.5px "Consolas", monospace';
    ctx.fillText(pill.n, pillX + 28, 410);
    ctx.fillStyle = 'rgba(255, 241, 217, 0.9)';
    ctx.font = '700 9px "Trebuchet MS", sans-serif';
    ctx.fillText(pill.label, pillX + 49, 410);
    pillX += width + 9;
  }

  drawGlassPanel(ctx, 82, 451, 500, 72, 14, 0.92);
  let keyX = 98;
  keyX += drawKbd(ctx, 'W A S D', keyX, 466) + 9;
  ctx.fillStyle = 'rgba(255, 238, 212, 0.66)';
  ctx.font = '700 8.5px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, 'FLY', keyX, 481, 1.4, 'left');
  keyX += 40;
  keyX += drawKbd(ctx, 'SPACE', keyX, 466) + 9;
  ctx.fillStyle = 'rgba(255, 238, 212, 0.66)';
  drawSpacedText(ctx, 'BOOST', keyX, 481, 1.4, 'left');
  keyX += 54;
  keyX += drawKbd(ctx, 'R', keyX, 466) + 9;
  ctx.fillStyle = 'rgba(255, 238, 212, 0.66)';
  drawSpacedText(ctx, 'RESTART', keyX, 481, 1.4, 'left');
  ctx.fillStyle = 'rgba(255, 236, 207, 0.54)';
  ctx.font = '400 10.5px "Trebuchet MS", sans-serif';
  ctx.fillText('Steer with keys or drag the pointer. Keep airspeed above the stall.', 99, 509);

  const pulse = 0.72 + 0.28 * Math.sin(time * 3.1);
  ctx.save();
  ctx.shadowColor = `rgba(255, 131, 94, ${0.34 * pulse})`;
  ctx.shadowBlur = 28;
  const ctaGradient = ctx.createLinearGradient(82, 548, 402, 602);
  ctaGradient.addColorStop(0, '#ff9a6d');
  ctaGradient.addColorStop(0.58, '#ff7b5d');
  ctaGradient.addColorStop(1, '#ffb76f');
  fillRoundRect(ctx, 82, 548, 322, 54, 27, ctaGradient, 'rgba(255, 240, 210, 0.55)', 1.2);
  ctx.restore();
  ctx.fillStyle = '#2b1620';
  ctx.font = '700 12px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, 'PRESS ENTER TO TAKE OFF', 100, 580, 1.75, 'left');
  ctx.strokeStyle = '#2b1620';
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  ctx.moveTo(360, 575);
  ctx.lineTo(377, 575);
  ctx.moveTo(371, 569);
  ctx.lineTo(377, 575);
  ctx.lineTo(371, 581);
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 237, 207, 0.58)';
  ctx.font = '500 11px "Trebuchet MS", sans-serif';
  ctx.fillText('or click anywhere to launch', 422, 581);
  ctx.fillStyle = 'rgba(255, 236, 207, 0.48)';
  ctx.font = '700 9px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, `BEST RUN  ${formatScore(state.best)}`, 82, 634, 1.8, 'left');
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255, 236, 207, 0.38)';
  ctx.fillText(view.muted ? 'SOUND OFF · M' : 'SOUND ON · M', 580, 634);
  ctx.restore();
}function drawResultOverlay(ctx, world, state, time, view) {
  const won = state.status === 'won';
  const leftShade = ctx.createLinearGradient(0, 0, 780, 0);
  leftShade.addColorStop(0, 'rgba(4, 9, 18, 0.92)');
  leftShade.addColorStop(0.62, 'rgba(4, 9, 18, 0.72)');
  leftShade.addColorStop(1, 'rgba(4, 9, 18, 0)');
  ctx.fillStyle = leftShade;
  ctx.fillRect(0, 0, 820, H);

  const accent = won ? [255, 211, 133] : [255, 117, 105];
  const accentCss = won ? '#ffd48a' : '#ff8174';
  const panelX = 64;
  const panelY = 76;
  const panelW = 542;
  const panelH = 582;
  drawGlassPanel(ctx, panelX, panelY, panelW, panelH, 24, 1);
  ctx.strokeStyle = rgbString(accent, 0.34);
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(panelX + 24, panelY + 1.2);
  ctx.lineTo(panelX + panelW - 24, panelY + 1.2);
  ctx.stroke();

  ctx.save();
  ctx.textAlign = 'left';
  ctx.beginPath();
  ctx.arc(panelX + 48, panelY + 46, 5, 0, TAU);
  ctx.fillStyle = accentCss;
  ctx.fill();
  ctx.fillStyle = accentCss;
  ctx.font = '700 10px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, won ? 'MISSION COMPLETE · COAST SECURED' : 'RUN ENDED · FLIGHT LOST', panelX + 63, panelY + 50, 2.1, 'left');

  ctx.fillStyle = '#fff1d6';
  ctx.font = '700 53px Georgia, "Times New Roman", serif';
  if (won) {
    ctx.fillText('THE LIGHT', panelX + 34, panelY + 122);
    const gradient = ctx.createLinearGradient(panelX + 34, 0, panelX + 390, 0);
    gradient.addColorStop(0, '#ff9b6c');
    gradient.addColorStop(0.55, '#ffd07c');
    gradient.addColorStop(1, '#ffe8af');
    ctx.fillStyle = gradient;
    ctx.font = 'italic 700 65px Georgia, "Times New Roman", serif';
    ctx.fillText('HOLDS.', panelX + 32, panelY + 183);
    ctx.fillStyle = 'rgba(255, 237, 208, 0.79)';
    ctx.font = '400 15px "Trebuchet MS", sans-serif';
    ctx.fillText('You threaded the thunder and reached the last lamp', panelX + 38, panelY + 223);
    ctx.fillText('on the drowned coast before daylight ran out.', panelX + 38, panelY + 246);
  } else {
    const titles = {
      DAYLIGHT: ['THE LIGHT', 'WENT OUT.'],
      SEA: ['DITCHED IN', 'THE DARK.'],
      WRECKED: ['WINGS TORN', 'APART.'],
    };
    const copy = {
      DAYLIGHT: ['The sun slipped below the horizon with the lighthouse', 'still waiting beyond the storm.'],
      SEA: ['The swell took the wing before the coast came clear.', 'Keep the nose up and watch the altitude dial.'],
      WRECKED: ['The basalt stacks won this round. Bank earlier,', 'keep your airspeed alive, and thread the gap.'],
    };
    const lines = titles[state.cause] || titles.DAYLIGHT;
    const body = copy[state.cause] || copy.DAYLIGHT;
    ctx.fillText(lines[0], panelX + 34, panelY + 122);
    ctx.fillStyle = '#ff8a79';
    ctx.font = 'italic 700 65px Georgia, "Times New Roman", serif';
    ctx.fillText(lines[1], panelX + 32, panelY + 183);
    ctx.fillStyle = 'rgba(255, 237, 208, 0.79)';
    ctx.font = '400 15px "Trebuchet MS", sans-serif';
    ctx.fillText(body[0], panelX + 38, panelY + 223);
    ctx.fillText(body[1], panelX + 38, panelY + 246);
  }

  ctx.strokeStyle = 'rgba(255, 236, 206, 0.15)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(panelX + 36, panelY + 274);
  ctx.lineTo(panelX + panelW - 36, panelY + 274);
  ctx.stroke();

  const stats = won
    ? [
        { label: 'FINAL SCORE', value: formatScore(state.score), accent: true },
        { label: 'DAYLIGHT LEFT', value: `${state.daylight.toFixed(1)}s`, accent: false },
        { label: 'FUEL LEFT', value: `${Math.round(state.fuel)}%`, accent: false },
        { label: 'HULL INTEGRITY', value: `${Math.round(state.hull)}%`, accent: false },
        { label: 'NEAR MISSES', value: String(state.nearMisses).padStart(2, '0'), accent: false },
        { label: 'LIGHTHOUSE BONUS', value: `+${state.winBonus}`, accent: true },
      ]
    : [
        { label: 'FINAL SCORE', value: formatScore(state.score), accent: true },
        { label: 'DISTANCE TO LAMP', value: `${Math.round(waypointDistance(state.z))} M`, accent: false },
        { label: 'DAYLIGHT LEFT', value: `${state.daylight.toFixed(1)}s`, accent: false },
        { label: 'FUEL LEFT', value: `${Math.round(state.fuel)}%`, accent: false },
        { label: 'HULL INTEGRITY', value: `${Math.round(state.hull)}%`, accent: false },
        { label: 'NEAR MISSES', value: String(state.nearMisses).padStart(2, '0'), accent: false },
      ];

  for (let index = 0; index < stats.length; index += 1) {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const x = panelX + 38 + col * 244;
    const y = panelY + 306 + row * 55;
    ctx.fillStyle = 'rgba(255, 235, 202, 0.48)';
    ctx.font = '700 8.5px "Trebuchet MS", sans-serif';
    drawSpacedText(ctx, stats[index].label, x, y, 1.5, 'left');
    ctx.fillStyle = stats[index].accent ? accentCss : '#fff0d4';
    ctx.font = `700 ${stats[index].accent ? 24 : 21}px "Consolas", "Lucida Console", monospace`;
    ctx.fillText(stats[index].value, x, y + 25);
  }

  const bestY = panelY + 474;
  fillRoundRect(ctx, panelX + 36, bestY - 19, panelW - 72, 34, 12, 'rgba(255, 232, 193, 0.07)', 'rgba(255, 232, 193, 0.16)', 1);
  ctx.fillStyle = 'rgba(255, 237, 208, 0.64)';
  ctx.font = '700 9px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, `BEST RUN  ${formatScore(state.best)}`, panelX + 52, bestY + 3, 1.7, 'left');
  if (state.newBest) {
    const pulse = 0.72 + 0.28 * Math.sin(time * 4.5);
    fillRoundRect(ctx, panelX + panelW - 152, bestY - 12, 102, 21, 10.5, `rgba(255, 184, 104, ${0.18 + pulse * 0.12})`, `rgba(255, 214, 144, ${0.5 + pulse * 0.34})`, 1);
    ctx.fillStyle = '#ffe4ad';
    ctx.font = '700 8px "Trebuchet MS", sans-serif';
    drawSpacedText(ctx, 'NEW BEST', panelX + panelW - 101, bestY + 2.5, 1.6, 'center');
  }

  const ctaY = panelY + 508;
  const ctaGradient = ctx.createLinearGradient(panelX + 36, ctaY, panelX + 300, ctaY + 42);
  if (won) {
    ctaGradient.addColorStop(0, '#ff9a6c');
    ctaGradient.addColorStop(0.6, '#ff7c5c');
    ctaGradient.addColorStop(1, '#ffbc71');
  } else {
    ctaGradient.addColorStop(0, '#ff8973');
    ctaGradient.addColorStop(1, '#e85c5e');
  }
  fillRoundRect(ctx, panelX + 36, ctaY, 282, 40, 20, ctaGradient, 'rgba(255, 240, 210, 0.45)', 1);
  ctx.fillStyle = '#2b1620';
  ctx.font = '700 11.5px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, won ? 'R  ·  FLY IT AGAIN' : 'R  ·  TRY AGAIN', panelX + 67, ctaY + 25, 1.8, 'left');
  ctx.fillStyle = 'rgba(255, 237, 208, 0.58)';
  ctx.font = '500 11px "Trebuchet MS", sans-serif';
  ctx.fillText('ENTER also starts a fresh run', panelX + 336, ctaY + 25);
  ctx.fillStyle = 'rgba(255, 237, 208, 0.34)';
  ctx.font = '700 8.5px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, `SEED ${state.seed}  ·  ${view.muted ? 'SOUND OFF' : 'SOUND ON'}  ·  M TO TOGGLE`, panelX + 38, panelY + panelH - 16, 1.4, 'left');
  ctx.restore();
}

function drawPauseOverlay(ctx) {
  ctx.fillStyle = 'rgba(4, 9, 18, 0.68)';
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd18a';
  ctx.font = '700 10px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, 'FLIGHT SUSPENDED', 640, 304, 2.8, 'center');
  ctx.fillStyle = '#fff0d4';
  ctx.font = '700 58px Georgia, serif';
  ctx.fillText('PAUSED', 640, 375);
  ctx.fillStyle = 'rgba(255, 237, 208, 0.7)';
  ctx.font = '500 14px "Trebuchet MS", sans-serif';
  ctx.fillText('Press P or Esc to resume  ·  R to restart  ·  M to toggle sound', 640, 416);
  ctx.restore();
}

export function renderGame(ctx, world, state, options = {}) {
  const time = options.time ?? state.visualTime ?? 0;
  const titleLayout = state.status === 'title';
  const weather = weatherStateAt(state);
  const atmosphere = buildAtmosphere(weather);
  const camera = makeCamera(state, world, titleLayout);
  const horizonY = horizonPoint(camera);
  const view = { muted: Boolean(options.muted), time, titleLayout };

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  drawSky(ctx, world, state, camera, atmosphere, horizonY, time);
  drawSea(ctx, world, state, camera, atmosphere, horizonY, time);
  drawCanyon(ctx, world, state, camera, atmosphere, time);

  const renderables = [];
  if (world.startGate.z >= camera.z + 8 && world.startGate.z <= camera.z + 520) {
    renderables.push({ z: world.startGate.z, draw: () => drawStartGate(ctx, world, camera, time) });
  }
  for (const gate of world.gates) {
    if (gate.z >= camera.z + 12 && gate.z <= camera.z + 520) {
      renderables.push({ z: gate.z, draw: () => drawStageGate(ctx, gate, world, camera, time) });
    }
  }
  for (const stack of world.stacks) {
    if (stack.z < camera.z + 8 || stack.z > camera.z + 620) continue;
    renderables.push({ z: stack.z, draw: () => drawStack(ctx, stack, camera, atmosphere, state, time) });
  }
  for (const pickup of world.pickups) {
    if (pickup.collected || pickup.z < camera.z + 8 || pickup.z > camera.z + 500) continue;
    renderables.push({ z: pickup.z, draw: () => drawPickup(ctx, pickup, camera, atmosphere, time) });
  }
  if (COURSE.lighthouseZ > camera.z + 15 && COURSE.lighthouseZ < camera.z + 1150) {
    renderables.push({ z: COURSE.lighthouseZ, draw: () => drawLighthouse(ctx, world, state, camera, atmosphere, time) });
  }
  renderables.sort((first, second) => second.z - first.z);
  for (const item of renderables) item.draw();

  drawParticles(ctx, state, camera, atmosphere);
  drawRain(ctx, world, state, camera, atmosphere, time, false);
  drawPlane(ctx, state, camera, time, titleLayout);
  drawRain(ctx, world, state, camera, atmosphere, time, true);

  const flash = lightningFlashAlpha(state);
  if (flash > 0.02 && state.status !== 'title') {
    ctx.fillStyle = `rgba(188, 219, 255, ${flash * 0.08})`;
    ctx.fillRect(0, 0, W, H);
  }

  drawVignette(ctx, state, time);

  if (state.status === 'title') {
    drawTitleOverlay(ctx, world, state, time, view);
  } else if (state.status === 'playing') {
    drawHud(ctx, world, state, time, view);
  } else if (state.status === 'paused') {
    drawHud(ctx, world, state, time, view);
    drawPauseOverlay(ctx);
  } else {
    drawResultOverlay(ctx, world, state, time, view);
  }

  if (state.hitFlash > 0.02) {
    ctx.fillStyle = `rgba(255, 113, 90, ${state.hitFlash * 0.08})`;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

export function renderLoading(ctx, message = 'CHARTING THE COAST') {
  ctx.fillStyle = '#07111e';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffd28c';
  ctx.font = '700 11px "Trebuchet MS", sans-serif';
  drawSpacedText(ctx, message, W * 0.5, H * 0.5, 2.4, 'center');
}