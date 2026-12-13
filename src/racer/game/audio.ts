// @ts-nocheck -- imported game code, written for looser TypeScript settings
import { CarState, PhysicsEvents } from './physics';
import { tunnelLight } from './surfaces';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export class EngineAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private oscMain: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private oscHarm: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private tunnelSend: GainNode | null = null;
  private lastSplash = -1;

  private skidGain: GainNode | null = null;
  private skidFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private ready = false;

  unlock(): void {
    if (this.ready) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 0.0;
      master.connect(ctx.destination);
      this.master = master;

      // Soft shared white/pink-tinted noise loop for tires, gravel rush, wind & crackle pops
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const ch = buf.getChannelData(0);
      let b0 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.82 * b0 + w * 0.18;
        ch[i] = w * 0.55 + b0 * 0.85;
      }
      this.noiseBuffer = buf;

      // Warm analog low-pass GT flat-six triple-oscillator voice
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 220;
      engineFilter.Q.value = 2.4;

      const engineGain = ctx.createGain();
      engineGain.gain.value = 0.08;
      engineFilter.connect(engineGain);
      engineGain.connect(master);

      const echo = ctx.createDelay(0.2);
      echo.delayTime.value = 0.094;
      const feedback = ctx.createGain();
      feedback.gain.value = 0.36;
      this.tunnelSend = ctx.createGain();
      this.tunnelSend.gain.value = 0;
      engineGain.connect(this.tunnelSend).connect(echo).connect(master);
      echo.connect(feedback).connect(echo);

      const oscSub = ctx.createOscillator();
      oscSub.type = 'triangle';
      const subGain = ctx.createGain();
      subGain.gain.value = 0.52;
      oscSub.connect(subGain);
      subGain.connect(engineFilter);

      const oscMain = ctx.createOscillator();
      oscMain.type = 'sawtooth';
      const mainGain = ctx.createGain();
      mainGain.gain.value = 0.24;
      oscMain.connect(mainGain);
      mainGain.connect(engineFilter);

      const oscHarm = ctx.createOscillator();
      oscHarm.type = 'triangle';
      const harmGain = ctx.createGain();
      harmGain.gain.value = 0.18;
      oscHarm.connect(harmGain);
      harmGain.connect(engineFilter);

      oscSub.start();
      oscMain.start();
      oscHarm.start();

      // Tire drift / gravel slip filtered noise voice
      const skidSrc = ctx.createBufferSource();
      skidSrc.buffer = buf;
      skidSrc.loop = true;
      const skidFilter = ctx.createBiquadFilter();
      skidFilter.type = 'bandpass';
      skidFilter.frequency.value = 1120;
      skidFilter.Q.value = 3.6;
      const skidGain = ctx.createGain();
      skidGain.gain.value = 0;
      skidSrc.connect(skidFilter);
      skidFilter.connect(skidGain);
      skidGain.connect(master);
      skidSrc.start();

      // High-speed coastal wind rush
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = buf;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass';
      windFilter.frequency.value = 420;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSrc.start();

      this.engineFilter = engineFilter;
      this.engineGain = engineGain;
      this.oscSub = oscSub;
      this.oscMain = oscMain;
      this.oscHarm = oscHarm;
      this.skidFilter = skidFilter;
      this.skidGain = skidGain;
      this.windFilter = windFilter;
      this.windGain = windGain;
      this.ready = true;
    } catch {
      // Gracefully skip audio on restricted sandboxes
    }
  }

  toggleMute(): void {
    this.muted = !this.muted;
  }

  private contactSound(hz: number, length: number, gain: number) {
    if (!this.ctx || !this.master || !this.noiseBuffer || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(hz, t);
    filter.frequency.exponentialRampToValueAtTime(hz * 0.45, t + length);
    const volume = ctx.createGain();
    volume.gain.setValueAtTime(0.001, t);
    volume.gain.linearRampToValueAtTime(gain, t + 0.01);
    volume.gain.exponentialRampToValueAtTime(0.001, t + length);
    src.connect(filter).connect(volume).connect(this.master);
    src.start(t, Math.random(), length);
  }

  private playExhaustPop(strength = 1): void {
    if (!this.ctx || !this.master || !this.noiseBuffer || this.muted) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(210 + Math.random() * 140, t);
    filter.frequency.exponentialRampToValueAtTime(70, t + 0.09);
    filter.Q.value = 1.6;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.16 * strength, t + 0.007);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.1 + Math.random() * 0.04);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(t, Math.random() * 1.4, 0.16);
  }

  private playBoostSurge(tier: number): void {
    if (!this.ctx || !this.master || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const base = 240 + tier * 72;
    osc.frequency.setValueAtTime(base * 0.72, t);
    osc.frequency.exponentialRampToValueAtTime(base * 1.68, t + 0.24);
    osc.frequency.exponentialRampToValueAtTime(base * 1.15, t + 0.65);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.075 + tier * 0.018, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.68);

    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.7);
    this.playExhaustPop(0.95 + tier * 0.2);
  }

  private playCurbThump(intensity: number): void {
    if (!this.ctx || !this.master || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(98, t);
    osc.frequency.exponentialRampToValueAtTime(44, t + 0.045);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.08 * intensity, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);

    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.055);
  }

  update(car: CarState, throttle: number, events: PhysicsEvents): void {
    if (!this.ready || !this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.24, t, 0.06);
    this.tunnelSend?.gain.setTargetAtTime(tunnelLight(car.x, car.y) * 0.76, t, 0.065);

    const boosting = car.boostTimer > 0;
    const rpm = car.rpm;
    const baseFreq = 46 + rpm * 138 + car.gear * 9 + (boosting ? 18 : 0);
    this.oscSub!.frequency.setTargetAtTime(baseFreq, t, 0.03);
    this.oscMain!.frequency.setTargetAtTime(baseFreq * 1.5, t, 0.03);
    this.oscHarm!.frequency.setTargetAtTime(baseFreq * 2.008, t, 0.03);

    const cutoff = 180 + rpm * 680 + throttle * 340 + (boosting ? 420 : 0);
    this.engineFilter!.frequency.setTargetAtTime(cutoff, t, 0.045);
    const eVol = 0.075 + throttle * 0.095 + rpm * 0.065 + (boosting ? 0.05 : 0);
    this.engineGain!.gain.setTargetAtTime(eVol, t, 0.05);

    const offRoad = car.surface === 'gravel' || car.surface === 'sand' || car.surface === 'grass';
    const spdNorm = clamp(car.speed / 360, 0, 1.3);
    const slipVol = offRoad
      ? clamp(spdNorm * 0.14 + car.driftStrength * 0.08, 0, 0.19)
      : clamp(car.driftStrength * spdNorm * 0.115, 0, 0.13);
    this.skidFilter!.frequency.setTargetAtTime(
      offRoad ? 460 + spdNorm * 280 : 940 + Math.abs(car.slipAngle) * 320 + car.driftTier * 95,
      t,
      0.05
    );
    this.skidFilter!.Q.setTargetAtTime(offRoad ? 0.85 : 4.2, t, 0.06);
    this.skidGain!.gain.setTargetAtTime(slipVol, t, 0.04);

    const windVol = clamp((car.speed - 140) / 360, 0, 1) * (boosting ? 0.11 : 0.065);
    this.windFilter!.frequency.setTargetAtTime(320 + spdNorm * 580 + (boosting ? 340 : 0), t, 0.08);
    this.windGain!.gain.setTargetAtTime(windVol, t, 0.08);

    if (events.gearShiftPop) this.playExhaustPop(0.75);
    if (events.offThrottlePop) this.playExhaustPop(0.58);
    if (events.launchChirp) this.playExhaustPop(0.62);
    if (events.boostTriggeredTier > 0) this.playBoostSurge(events.boostTriggeredTier);
    if (events.curbPulse) this.playCurbThump(events.curbIntensity);
    if (events.coneHit) this.contactSound(930, 0.14, 0.34 * events.coneHit);
    if (events.splash && t - this.lastSplash > 0.16) {
      this.contactSound(3100, 0.38, 0.23 * events.splash);
      this.lastSplash = t;
    }
    const hit = events.wallScrape;
    if (hit) {
      const frequencies = { timber: 320, stone: 594, rubber: 180, steel: 1700 };
      this.contactSound(frequencies[hit.material], 0.23, 0.46 * hit.intensity);
      this.playCurbThump(hit.intensity * 2);
    }
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.ready = false;
    }
  }
}
