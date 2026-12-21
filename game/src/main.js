import { TIMING, VIEW, clamp, stormAmountAt } from './config.js';
import { bindWorldToState, createWorld, makeBaseState, resetRun, setupShot, updateFlight } from './world.js';
import { renderGame, renderLoading } from './render.js';
import { InputController } from './input.js';
import { SoundEngine } from './audio.js';

const BEST_KEY = 'last-light-wing-best-v1';
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d', { alpha: false });
canvas.width = VIEW.width;
canvas.height = VIEW.height;

const params = new URLSearchParams(window.location.search);
const shotParam = params.get('shot');
const seedValue = params.get('seed');
const world = createWorld(seedValue ?? 1);
let bestScore = 0;
try {
  const stored = window.localStorage.getItem(BEST_KEY);
  const parsed = Number(stored);
  if (Number.isFinite(parsed) && parsed > 0) bestScore = Math.floor(parsed);
} catch {
  bestScore = 0;
}

const state = makeBaseState(world, bestScore);
bindWorldToState(world, state);
if (shotParam) setupShot(world, state, shotParam);
const sound = new SoundEngine();
const input = new InputController(canvas);
let lastFrame = 0;
let accumulator = 0;

function saveBest(value) {
  bestScore = Math.max(bestScore, Math.round(value));
  try {
    window.localStorage.setItem(BEST_KEY, String(bestScore));
  } catch {
    // Storage may be unavailable when the page is opened directly from disk.
  }
}

function recordBest() {
  const candidate = Math.round(state.score);
  if (candidate > state.best) {
    state.best = candidate;
    state.newBest = true;
    saveBest(candidate);
  } else if (candidate > bestScore) {
    state.newBest = true;
    saveBest(candidate);
    state.best = candidate;
  }
}

function startRun() {
  sound.unlock();
  input.clearPressed();
  resetRun(world, state);
  state.best = bestScore;
  state.newBest = false;
  accumulator = 0;
  lastFrame = performance.now();
  document.body.dataset.status = state.status;
}

function handleEvents(events) {
  for (const event of events) {
    switch (event.type) {
      case 'crash':
        sound.crash(event.heavy !== false);
        break;
      case 'thunder':
        sound.thunder(event.strength ?? 1);
        break;
      case 'pickup':
        sound.pickup(event.kind);
        break;
      case 'near':
        sound.near();
        break;
      case 'gate':
        sound.gate();
        break;
      case 'stage':
        sound.stage();
        break;
      case 'win':
        recordBest();
        sound.winChime();
        document.body.dataset.status = 'won';
        break;
      case 'lose':
        recordBest();
        sound.loseTone();
        document.body.dataset.status = 'lost';
        break;
      default:
        break;
    }
  }
}

function processActions(now) {
  if (input.consume('mute')) {
    sound.unlock();
    sound.toggleMuted();
  }

  if (state.status === 'title') {
    input.consume('pause');
    if (input.consume('confirm') || input.consume('restart')) startRun();
    return;
  }

  if (state.status === 'playing') {
    input.consume('confirm');
    if (input.consume('pause')) {
      state.status = 'paused';
      document.body.dataset.status = 'paused';
    } else if (input.consume('restart')) {
      startRun();
    }
    return;
  }

  if (state.status === 'paused') {
    if (input.consume('pause') || input.consume('confirm')) {
      state.status = 'playing';
      accumulator = 0;
      lastFrame = now;
      document.body.dataset.status = 'playing';
    } else if (input.consume('restart')) {
      startRun();
    }
    return;
  }

  if (input.consume('restart') || input.consume('confirm')) {
    startRun();
  } else {
    input.consume('pause');
  }
}

function finishFrame() {
  document.body.dataset.status = state.status;
}

if (shotParam) {
  document.body.dataset.mode = 'shot';
  document.body.dataset.shot = shotParam.toLowerCase();
  document.documentElement.dataset.shotReady = 'true';
  const drawShot = () => renderGame(ctx, world, state, { muted: false, time: state.visualTime });
  drawShot();
  requestAnimationFrame(drawShot);
  window.setTimeout(drawShot, 120);
  finishFrame();
  document.body.dataset.ready = 'true';
  window.__lastLight = { world, state, canvas, render: drawShot };
} else {
  document.body.dataset.mode = 'play';
  input.attach();
  lastFrame = performance.now();
  accumulator = 0;
  let hasGesture = false;

  const unlockAudio = () => {
    if (hasGesture) return;
    hasGesture = true;
    sound.unlock();
  };
  window.addEventListener('keydown', unlockAudio, { capture: true });
  window.addEventListener('pointerdown', unlockAudio, { capture: true });

  const frame = (now) => {
    const elapsed = clamp((now - lastFrame) / 1000, 0, 0.08);
    lastFrame = now;
    processActions(now);

    if (state.status === 'playing') {
      accumulator += elapsed;
      let steps = 0;
      while (accumulator >= TIMING.fixedStep && steps < TIMING.maxSubsteps) {
        const events = updateFlight(world, state, input.getFlightInput(), TIMING.fixedStep);
        handleEvents(events);
        accumulator -= TIMING.fixedStep;
        steps += 1;
        if (state.status !== 'playing') break;
      }
      if (steps >= TIMING.maxSubsteps) accumulator = 0;
    } else if (state.status !== 'paused') {
      state.visualTime += elapsed;
      state.time += elapsed;
    }

    renderGame(ctx, world, state, { muted: sound.muted, time: state.visualTime });
    sound.update(state, stormAmountAt(state.z));
    finishFrame();
    window.requestAnimationFrame(frame);
  };

  renderLoading(ctx);
  document.body.dataset.ready = 'true';
  window.__lastLight = {
    world,
    state,
    canvas,
    input,
    sound,
    startRun,
    update: (dt = TIMING.fixedStep) => handleEvents(updateFlight(world, state, input.getFlightInput(), dt)),
    render: () => renderGame(ctx, world, state, { muted: sound.muted, time: state.visualTime }),
  };
  window.requestAnimationFrame(frame);
}

window.addEventListener('error', (event) => {
  document.body.dataset.error = event.message || 'unknown error';
});