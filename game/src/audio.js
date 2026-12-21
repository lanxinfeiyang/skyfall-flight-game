import { clamp, mulberry32 } from './config.js';

export class SoundEngine {
  constructor() {
    this.context = null;
    this.master = null;
    this.compressor = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.engineLow = null;
    this.engineHigh = null;
    this.windGain = null;
    this.windFilter = null;
    this.boostGain = null;
    this.noiseBuffer = null;
    this.muted = false;
    this.available = true;
    this.failed = false;
  }

  unlock() {
    if (this.context || this.failed) {
      if (this.context && this.context.state === 'suspended') {
        this.context.resume().catch(() => {});
      }
      return;
    }
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) {
        this.available = false;
        return;
      }
      const context = new AudioContextClass();
      this.context = context;
      this.noiseBuffer = this.makeNoiseBuffer(context, 2.4);
      this.buildGraph(context);
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      this.failed = true;
      this.available = false;
      this.context = null;
    }
  }

  makeNoiseBuffer(context, seconds) {
    const sampleRate = context.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * seconds));
    const buffer = context.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    const random = mulberry32(0x51a7c0de);
    let last = 0;
    for (let index = 0; index < length; index += 1) {
      const white = random() * 2 - 1;
      last = last * 0.42 + white * 0.58;
      data[index] = last;
    }
    return buffer;
  }

  buildGraph(context) {
    const master = context.createGain();
    master.gain.value = 0;
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.knee.value = 18;
    compressor.ratio.value = 5;
    compressor.attack.value = 0.006;
    compressor.release.value = 0.22;
    master.connect(compressor);
    compressor.connect(context.destination);

    const engineGain = context.createGain();
    engineGain.gain.value = 0.0001;
    const engineFilter = context.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 420;
    engineFilter.Q.value = 1.3;
    engineFilter.connect(engineGain);
    engineGain.connect(master);

    const engineLow = context.createOscillator();
    engineLow.type = 'sawtooth';
    engineLow.frequency.value = 54;
    const engineLowMix = context.createGain();
    engineLowMix.gain.value = 0.48;
    engineLow.connect(engineLowMix);
    engineLowMix.connect(engineFilter);

    const engineHigh = context.createOscillator();
    engineHigh.type = 'triangle';
    engineHigh.frequency.value = 108;
    const engineHighMix = context.createGain();
    engineHighMix.gain.value = 0.34;
    engineHigh.connect(engineHighMix);
    engineHighMix.connect(engineFilter);

    const windSource = context.createBufferSource();
    windSource.buffer = this.noiseBuffer;
    windSource.loop = true;
    const windFilter = context.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 520;
    windFilter.Q.value = 0.48;
    const windGain = context.createGain();
    windGain.gain.value = 0.0001;
    windSource.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);

    const boostSource = context.createBufferSource();
    boostSource.buffer = this.noiseBuffer;
    boostSource.loop = true;
    boostSource.playbackRate.value = 1.45;
    const boostFilter = context.createBiquadFilter();
    boostFilter.type = 'highpass';
    boostFilter.frequency.value = 900;
    const boostGain = context.createGain();
    boostGain.gain.value = 0.0001;
    boostSource.connect(boostFilter);
    boostFilter.connect(boostGain);
    boostGain.connect(master);

    engineLow.start();
    engineHigh.start();
    windSource.start();
    boostSource.start();

    this.master = master;
    this.compressor = compressor;
    this.engineGain = engineGain;
    this.engineFilter = engineFilter;
    this.engineLow = engineLow;
    this.engineHigh = engineHigh;
    this.windGain = windGain;
    this.windFilter = windFilter;
    this.boostGain = boostGain;
    this.windSource = windSource;
    this.boostSource = boostSource;

    const target = this.muted ? 0 : 0.68;
    master.gain.setTargetAtTime(target, context.currentTime, 0.18);
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (!this.context || !this.master) return;
    this.master.gain.cancelScheduledValues(this.context.currentTime);
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.68, this.context.currentTime, 0.05);
  }

  toggleMuted() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  update(state, stormAmount = 0) {
    if (!this.context || !this.master || this.failed) return;
    const now = this.context.currentTime;
    const active = state.status === 'playing' || state.status === 'won' || state.status === 'lost';
    const speedRatio = clamp(state.speed / 80, 0, 1);
    const throttle = clamp(state.throttle, 0, 1);
    const basePitch = 46 + speedRatio * 116 + throttle * 22 + (state.boosting ? 14 : 0);
    const engineVolume = active ? 0.032 + throttle * 0.05 + speedRatio * 0.034 : 0.012;

    this.engineLow.frequency.setTargetAtTime(basePitch, now, 0.06);
    this.engineHigh.frequency.setTargetAtTime(basePitch * 2.008, now, 0.06);
    this.engineFilter.frequency.setTargetAtTime(280 + speedRatio * 640 + throttle * 180, now, 0.08);
    this.engineGain.gain.setTargetAtTime(engineVolume, now, 0.09);

    const windVolume = active ? 0.018 + speedRatio * 0.095 + stormAmount * 0.065 : 0.006;
    this.windFilter.frequency.setTargetAtTime(360 + speedRatio * 480 + stormAmount * 110, now, 0.12);
    this.windGain.gain.setTargetAtTime(windVolume, now, 0.14);

    const boostVolume = state.boosting && state.status === 'playing' ? 0.09 : 0.0001;
    this.boostGain.gain.setTargetAtTime(boostVolume, now, state.boosting ? 0.045 : 0.16);
  }

  playTone(frequency, startOffset, duration, volume, type = 'sine', endFrequency = null) {
    if (!this.context || !this.master || this.failed || this.muted) return;
    const context = this.context;
    const start = context.currentTime + startOffset;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    if (endFrequency !== null) {
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), start + duration);
    }
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), start + Math.min(0.025, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain);
    gain.connect(this.master);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.04);
  }

  playNoise(startOffset, duration, volume, filterType, frequency, endFrequency = null) {
    if (!this.context || !this.master || this.failed || this.muted) return;
    const context = this.context;
    const start = context.currentTime + startOffset;
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(frequency, start);
    filter.Q.value = filterType === 'bandpass' ? 0.9 : 0.55;
    if (endFrequency !== null) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(30, endFrequency), start + duration);
    }
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), start + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    source.start(start);
    source.stop(start + duration + 0.05);
  }

  thunder(strength = 1) {
    const volume = 0.28 + strength * 0.24;
    this.playNoise(0, 1.9, volume, 'lowpass', 230, 52);
    this.playNoise(0.05, 1.25, volume * 0.48, 'bandpass', 760, 140);
    this.playTone(58, 0.02, 1.2, 0.22, 'sine', 29);
  }

  crash(heavy = true) {
    this.playNoise(0, heavy ? 0.46 : 0.24, heavy ? 0.42 : 0.22, 'bandpass', 1250, 230);
    this.playTone(heavy ? 92 : 120, 0, heavy ? 0.28 : 0.14, heavy ? 0.32 : 0.16, 'triangle', 38);
  }

  pickup(kind = 'fuel') {
    const start = kind === 'time' ? 740 : 620;
    this.playTone(start, 0, 0.16, 0.12, 'sine', start * 1.5);
    this.playTone(start * 1.5, 0.085, 0.22, 0.1, 'triangle', start * 2);
  }

  near() {
    this.playNoise(0, 0.28, 0.075, 'bandpass', 1600, 420);
  }

  gate() {
    this.playTone(392, 0, 0.2, 0.11, 'triangle');
    this.playTone(523.25, 0.11, 0.32, 0.1, 'triangle');
  }

  stage() {
    this.playTone(261.63, 0, 0.24, 0.11, 'triangle');
    this.playTone(392, 0.11, 0.24, 0.1, 'triangle');
    this.playTone(523.25, 0.22, 0.42, 0.12, 'triangle');
  }

  winChime() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    notes.forEach((frequency, index) => {
      this.playTone(frequency, index * 0.115, 0.62, 0.13, 'triangle');
      this.playTone(frequency * 0.5, index * 0.115, 0.42, 0.055, 'sine');
    });
    this.playTone(1046.5, 0.6, 1.1, 0.085, 'sine');
    this.playTone(1567.98, 0.68, 1.1, 0.055, 'sine');
  }

  loseTone() {
    this.playTone(196, 0, 0.55, 0.14, 'sawtooth', 88);
    this.playTone(146.83, 0.35, 0.95, 0.12, 'triangle', 63);
  }
}