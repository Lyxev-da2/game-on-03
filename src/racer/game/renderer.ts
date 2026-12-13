// @ts-nocheck -- imported game code, written for looser TypeScript settings
import { buildCarDataset } from '../engine/carBuilder';
import { PAINT_FINISHES } from '../data/palettes';
import { buildTrack, SQUASH_Y, TrackData, WorldProp } from './track';
import {
  buildPropAtlas,
  drawGantryOverhead,
  drawGantryPillars,
  drawProp,
  PropAtlas,
} from './props';
import { WorldTileCache } from './worldCache';
import { DynamicCarSprite } from './carSprite';
import { ParticleSystem } from './particles';
import {
  CarState,
  createInitialCarState,
  InputState,
  PhysicsEvents,
  resetCarToNearestRoad,
  stepPhysics,
} from './physics';
import { EngineAudio } from './audio';
import { Landmarks } from './landmarks';
import { RoadInteractions } from './interactions';
import { Minimap } from './minimap';

const SKID_COLORS = Array.from({ length: 16 }, (_, i) =>
  `rgba(14, 16, 24, ${(0.14 + (i / 15) * 0.58).toFixed(2)})`
);
const SKID_HOT_COLORS = Array.from({ length: 16 }, (_, i) =>
  `rgba(18, 22, 34, ${(0.22 + (i / 15) * 0.58).toFixed(2)})`
);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function normalizeAngle(a: number): number {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r - Math.PI;
}

export class PixelRacerGame {
  private readonly displayCanvas: HTMLCanvasElement;
  private readonly sceneCtx: CanvasRenderingContext2D;
  private readonly sunlightCanvas = document.createElement('canvas');

  private readonly track: TrackData;
  private readonly atlas: PropAtlas;
  private readonly world: WorldTileCache;
  private readonly carSprite: DynamicCarSprite;
  private readonly particles: ParticleSystem;
  private readonly audio: EngineAudio;
  private readonly landmarks: Landmarks;
  private readonly interactions: RoadInteractions;
  private readonly minimap: Minimap;

  private readonly car: CarState;
  private prevCarX = 0;
  private prevCarY = 0;
  private prevCarAngle = 0;
  private paintIdx = 0;
  private racingStripe = false;

  private viewW = 480;
  private viewH = 270;
  private camX = 0;
  private camY = 0;
  private leadX = 0;
  private leadY = 0;
  private shakeMag = 0;
  private shakeX = 0;
  private shakeY = 0;
  private time = 0;
  private physicsAccum = 0;
  private readonly visibleProps: WorldProp[] = [];
  private readonly aggEvents: PhysicsEvents = {
    gearShiftPop: false,
    offThrottlePop: false,
    boostTriggeredTier: 0,
    launchChirp: false,
    curbIntensity: 0,
    curbPulse: false,
    wallScrape: null,
    splash: 0,
    coneHit: 0,
  };

  private smokeAccum = 0;
  private idlePuffAccum = 0;
  private sparkAccum = 0;
  private flameAccum = 0;
  private offRoadAccum = 0;

  private readonly keys = new Set<string>();
  private driverPointer: number | null = null;
  private brakePointer: number | null = null;
  private pointerNormX = 0.5;
  private pointerNormY = 0.25;

  private rafId = 0;
  private prevTs = 0;
  private destroyed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.displayCanvas = canvas;
    const dctx = canvas.getContext('2d', { alpha: false });
    if (!dctx) throw new Error('Unable to acquire 2D canvas context');
    this.sceneCtx = dctx;
    this.handleResize();

    this.track = buildTrack();
    this.world = new WorldTileCache(this.track);
    this.car = createInitialCarState(this.track);
    this.prevCarX = this.car.x;
    this.prevCarY = this.car.y;
    this.prevCarAngle = this.car.angle;

    // Decode the track while building the dynamic sprites & pre-warming all stacked props.
    this.leadX = 0;
    this.leadY = -48;
    this.camX = this.car.x + this.leadX;
    this.camY = this.car.y + this.leadY;

    this.atlas = buildPropAtlas();
    this.landmarks = new Landmarks(this.track.mapleGate);
    this.interactions = new RoadInteractions(this.track);
    this.minimap = new Minimap(this.track);
    this.carSprite = new DynamicCarSprite(buildCarDataset());
    this.particles = new ParticleSystem();
    this.audio = new EngineAudio();
    this.particles.seedInitialPetals(this.camX, this.camY);

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);

    // Trickle-warm unique guardrail & prop stacks during texture decode and idle slices.
    let warmTimer = 0;
    const warm = () => {
      if (this.destroyed) return;
      if (!this.atlas.stacks.prewarmStep(this.track.props, 4)) {
        warmTimer = window.setTimeout(warm, 8);
      }
    };
    warmTimer = window.setTimeout(warm, 0);

    void this.world.ready.then(() => {
      if (this.destroyed) {
        window.clearTimeout(warmTimer);
        return;
      }
      if (this.world.surfThumb) {
        this.minimap.bake(this.world.surfThumb);
        this.world.surfThumb = null;
      }
      this.renderFrame();
      this.prevTs = performance.now();
      this.rafId = requestAnimationFrame(this.loop);
    });
  }

  private handleResize = (): void => {
    const rect = this.displayCanvas.getBoundingClientRect();
    const cssW = rect.width || window.innerWidth;
    const cssH = rect.height || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    // Keep the original pixel grid. CSS scales it without a second full-DPR canvas copy per frame.
    const targetH = cssH < 520 ? 248 : 308;
    const pixelScale = Math.max(2, Math.round((cssH * dpr) / targetH));
    // Preserve crisp uniform pixels and enough width to see forks on portrait screens.
    const physW = Math.round(cssW * dpr);
    const physH = Math.round(cssH * dpr);
    const maxScale = Math.min(pixelScale, physW / 358, physH / 180);
    const scale = maxScale >= 1 ? Math.max(1, Math.floor(maxScale)) : maxScale;
    this.viewW = Math.ceil(physW / scale);
    this.viewH = Math.ceil(physH / scale);
    if (this.displayCanvas.width === this.viewW && this.displayCanvas.height === this.viewH) return;
    this.displayCanvas.width = this.viewW;
    this.displayCanvas.height = this.viewH;
    this.sceneCtx.imageSmoothingEnabled = false;
    // Pre-bake the corner golden-hour radial bloom once per resize (saves per-frame gradient shading).
    const radius = this.viewW * 0.56;
    this.sunlightCanvas.width = Math.ceil(radius);
    this.sunlightCanvas.height = Math.min(this.viewH, Math.ceil(radius));
    const sctx = this.sunlightCanvas.getContext('2d')!;
    const grad = sctx.createRadialGradient(0, 0, 8, 0, 0, radius);
    grad.addColorStop(0, 'rgba(255, 206, 136, 0.13)');
    grad.addColorStop(0.55, 'rgba(255, 178, 114, 0.04)');
    grad.addColorStop(1, 'rgba(18, 24, 48, 0.0)');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, this.sunlightCanvas.width, this.sunlightCanvas.height);
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.audio.unlock();
    if (this.displayCanvas.style.cursor !== 'none') {
      this.displayCanvas.style.cursor = 'none';
    }
    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space' ||
      code === 'Tab'
    ) {
      e.preventDefault();
    }
    if (!e.repeat) {
      // Silent zero-UI tactile shortcuts for power users who try them
      if (code === 'KeyC') {
        this.paintIdx = (this.paintIdx + 1) % PAINT_FINISHES.length;
        this.particles.spawnPaintShimmer(
          this.car.x,
          this.car.y,
          PAINT_FINISHES[this.paintIdx].swatchHighlight
        );
      } else if (code === 'KeyX') {
        this.racingStripe = !this.racingStripe;
      } else if (code === 'KeyR') {
        resetCarToNearestRoad(this.car, this.track);
        this.prevCarX = this.car.x;
        this.prevCarY = this.car.y;
        this.prevCarAngle = this.car.angle;
        this.leadX = 0;
        this.leadY = 0;
      } else if (code === 'KeyM') {
        this.audio.toggleMute();
      } else if (code === 'Tab' || code === 'KeyN') {
        this.minimap.toggle();
      }
    }
    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.driverPointer = null;
    this.brakePointer = null;
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.audio.unlock();
    const rect = this.displayCanvas.getBoundingClientRect();
    const nx = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const ny = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
    // Tapping or clicking the minimap switches between radar and full dual-island overview.
    if (this.minimap.hitTest(nx, ny)) {
      this.minimap.toggle();
      return;
    }
    if (this.driverPointer !== null) {
      if (e.pointerType === 'touch' && this.brakePointer === null) this.brakePointer = e.pointerId;
      return;
    }
    this.driverPointer = e.pointerId;
    this.pointerNormX = nx;
    this.pointerNormY = ny;
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.driverPointer === null && e.pointerType === 'mouse') {
      const rect = this.displayCanvas.getBoundingClientRect();
      const nx = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      const ny = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
      const want = this.minimap.hitTest(nx, ny) ? 'pointer' : '';
      if (this.displayCanvas.style.cursor !== want) this.displayCanvas.style.cursor = want;
      return;
    }
    if (this.displayCanvas.style.cursor !== '') {
      this.displayCanvas.style.cursor = '';
    }
    if (e.pointerId !== this.driverPointer) return;
    this.updatePointerNorm(e);
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (e.pointerId === this.brakePointer) this.brakePointer = null;
    if (e.pointerId === this.driverPointer) {
      this.driverPointer = null;
      this.brakePointer = null;
    }
  };

  private updatePointerNorm(e: PointerEvent): void {
    const rect = this.displayCanvas.getBoundingClientRect();
    this.pointerNormX = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    this.pointerNormY = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
  }

  private sampleInput(): InputState {
    const k = this.keys;
    let throttle = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0;
    let brake = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0;
    let steer = 0;
    if (k.has('KeyA') || k.has('ArrowLeft')) steer -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) steer += 1;
    const handbrake = k.has('Space') || k.has('ShiftLeft') || k.has('ShiftRight') || this.brakePointer !== null;

    // One finger steers, the second holds the handbrake. A sharp fork
    // should not initiate a drift unless the player actually asks for one.
    if (this.driverPointer !== null && throttle === 0 && brake === 0 && steer === 0) {
      const targetWX = this.camX + (this.pointerNormX - 0.5) * this.viewW;
      const targetWY = this.camY + ((this.pointerNormY - 0.5) * this.viewH) / SQUASH_Y;
      const dx = targetWX - this.car.x;
      const dy = targetWY - this.car.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 18) {
        const desiredAngle = Math.atan2(dx, -dy);
        const diff = normalizeAngle(desiredAngle - this.car.angle);
        steer = clamp(diff / 0.58, -1, 1);
        throttle = dist > 26 ? 1 : 0.45;
      } else {
        brake = 0.6;
      }
    }

    return { throttle, brake, steer, handbrake };
  }

  private spawnEffects(dt: number, events: PhysicsEvents, input: InputState): void {
    const car = this.car;
    const fx = Math.sin(car.angle);
    const fy = -Math.cos(car.angle);
    const aftX = -fx;
    const aftY = -fy;
    const rx = Math.cos(car.angle);
    const ry = Math.sin(car.angle);

    // 1. Etch persistent crisp pixel skidmarks & gravel ruts directly behind individual sliding wheels
    const rearSliding = car.driftStrength > 0.14 || (car.speed > 75 && input.handbrake) || (car.speed > 125 && input.brake > 0.65);
    const frontSliding = car.driftStrength > 0.62 || (car.speed > 155 && input.brake > 0.78);

    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i];
      const pw = car.prevWheels[i];
      if (w.wet) continue;
      const isRear = i >= 2;
      const isOffRoad = w.surface === 'gravel' || w.surface === 'sand' || w.surface === 'grass';
      if (isOffRoad && car.speed > 38) {
        const col =
          w.surface === 'grass'
            ? 'rgba(26, 48, 36, 0.34)'
            : 'rgba(84, 68, 54, 0.38)';
        this.world.stampSkidSegment(pw.x, pw.y, w.x, w.y, col, isRear ? 3 : 2);
      } else if ((isRear && rearSliding) || (!isRear && frontSliding)) {
        const heatAlpha = clamp(
          (isRear ? 0.28 + car.driftStrength * 0.42 : 0.16 + car.driftStrength * 0.22),
          0.14,
          0.72
        );
        const bucket = Math.min(15, ((heatAlpha - 0.14) * (15 / 0.58) + 0.5) | 0);
        const col = isRear && car.driftTier >= 3 ? SKID_HOT_COLORS[bucket] : SKID_COLORS[bucket];
        this.world.stampSkidSegment(pw.x, pw.y, w.x, w.y, col, isRear && car.driftStrength > 0.48 ? 3 : 2);
      }
    }

    // 2. Soft living idle exhaust wisps rising lazily from the twin titanium pipes at standstill
    if (car.speed < 48) {
      this.idlePuffAccum += dt;
      if (this.idlePuffAccum >= 0.22) {
        this.idlePuffAccum = 0;
        const ex = car.exhausts[Math.random() < 0.5 ? 0 : 1];
        this.particles.spawnSmoke(
          ex.x + (Math.random() - 0.5) * 2,
          ex.y + (Math.random() - 0.5) * 2,
          aftX * 18 + (Math.random() - 0.5) * 8,
          aftY * 18 + (Math.random() - 0.5) * 8,
          2,
          4.5,
          0.55 + Math.random() * 0.22,
          'smoke',
          3,
          10
        );
      }
    }

    // 3. Punchy launch tire smoke squat chirp burst right off the grid
    if (events.launchChirp) {
      this.shakeMag = Math.max(this.shakeMag, 1.35);
      for (const idx of [2, 3]) {
        const w = car.wheels[idx];
        for (let k = 0; k < 5; k++) {
          this.particles.spawnSmoke(
            w.x + (Math.random() - 0.5) * 5,
            w.y + (Math.random() - 0.5) * 5,
            aftX * (32 + Math.random() * 38) + (Math.random() - 0.5) * 22,
            aftY * (32 + Math.random() * 38) + (Math.random() - 0.5) * 22,
            3,
            8.5,
            0.48 + Math.random() * 0.24,
            w.surface === 'gravel' || w.surface === 'sand' ? 'dust' : 'smoke',
            2,
            11
          );
        }
      }
      this.emitExhaustPopFlames(false, 4);
    }

    // 4. Lush rolling volumetric Bayer-dithered drift smoke plumes billowing cleanly off both rear slicks
    if (car.driftStrength > 0.2 && car.speed > 72) {
      const rate = lerp(0.055, 0.015, car.driftStrength);
      this.smokeAccum += dt;
      while (this.smokeAccum >= rate) {
        this.smokeAccum -= rate;
        const pal =
          car.driftTier >= 3 ? 'cyanSmoke' : car.driftTier >= 2 ? 'warmSmoke' : 'smoke';
        for (const idx of [2, 3]) {
          const w = car.wheels[idx];
          const isDust = w.surface === 'gravel' || w.surface === 'sand';
          if (w.surface === 'grass' || w.wet) continue;
          const swirl = (Math.random() - 0.5) * 58;
          const jitterR = 4 + car.driftStrength * 4.5;
          this.particles.spawnSmoke(
            w.x + (Math.random() - 0.5) * jitterR,
            w.y + (Math.random() - 0.5) * jitterR,
            car.vx * 0.14 + aftX * (16 + Math.random() * 34) + rx * swirl,
            car.vy * 0.14 + aftY * (16 + Math.random() * 34) + ry * swirl,
            2.6 + Math.random() * 2.0,
            lerp(6.8, 11.4, car.driftStrength) + Math.random() * 2.4,
            0.48 + car.driftStrength * 0.38 + Math.random() * 0.24,
            isDust ? 'dust' : pal,
            2,
            9 + car.driftStrength * 12
          );
        }
      }
    }

    // 5. Off-road warm golden ochre gravel rally dust plumes & airborne bright green meadow grass blades
    if (car.speed > 55) {
      this.offRoadAccum += dt;
      const offRate = car.speed > 190 ? 0.024 : 0.048;
      while (this.offRoadAccum >= offRate) {
        this.offRoadAccum -= offRate;
        for (const idx of [2, 3]) {
          const w = car.wheels[idx];
          if (w.wet) continue;
          if (w.surface === 'gravel' || w.surface === 'sand') {
            this.particles.spawnSmoke(
              w.x + (Math.random() - 0.5) * 5,
              w.y + (Math.random() - 0.5) * 5,
              aftX * 36 + (Math.random() - 0.5) * 28,
              aftY * 36 + (Math.random() - 0.5) * 28,
              3,
              9.5,
              0.46 + Math.random() * 0.25,
              'dust',
              2,
              13
            );
          } else if (w.surface === 'grass') {
            this.particles.spawnSpark(
              w.x + (Math.random() - 0.5) * 5,
              w.y + (Math.random() - 0.5) * 5,
              aftX * (55 + Math.random() * 55) + (Math.random() - 0.5) * 55,
              aftY * (55 + Math.random() * 55) + (Math.random() - 0.5) * 55,
              Math.random() > 0.86 ? '#f9d67a' : '#96c96c',
              '#3b704e',
              0.28 + Math.random() * 0.16,
              1,
              2,
              36 + Math.random() * 34,
              170
            );
          } else if (w.surface === 'curb' && car.speed > 110 && Math.random() < 0.7) {
            this.particles.spawnSpark(
              w.x,
              w.y,
              aftX * (65 + Math.random() * 48) + (Math.random() - 0.5) * 44,
              aftY * (65 + Math.random() * 48) + (Math.random() - 0.5) * 44,
              '#fff7dc',
              Math.random() < 0.5 ? '#eb554e' : '#f2c96b',
              0.2 + Math.random() * 0.12,
              1,
              2,
              26 + Math.random() * 24,
              165
            );
          }
        }
      }
    }

    // 6. Diegetic 3-tier drift charge ballistic sparks ripping backward beneath rear wheel rims!
    if (car.isDrifting && car.driftTier > 0 && car.speed > 115) {
      const rate = car.driftTier === 3 ? 0.014 : car.driftTier === 2 ? 0.022 : 0.034;
      this.sparkAccum += dt;
      while (this.sparkAccum >= rate) {
        this.sparkAccum -= rate;
        const w = car.wheels[Math.random() < 0.5 ? 2 : 3];
        const sprayX = -car.vx * 0.42 + (Math.random() - 0.5) * 86;
        const sprayY = -car.vy * 0.42 + (Math.random() - 0.5) * 86;
        const head =
          car.driftTier === 3 ? '#ffffff' : car.driftTier === 2 ? '#fff3bf' : '#fff8d4';
        const tail =
          car.driftTier === 3 ? '#59e8ff' : car.driftTier === 2 ? '#ff6f3c' : '#ffbd38';
        this.particles.spawnSpark(
          w.x + aftX * 3,
          w.y + aftY * 3,
          sprayX,
          sprayY,
          head,
          tail,
          0.18 + Math.random() * 0.16,
          car.driftTier >= 3 && Math.random() < 0.45 ? 2 : 1
        );
      }
    }

    // 7. Continuous fiery flickering twin jet flames bursting from quad burnt-titanium tailpipes during boost!
    if (car.boostTimer > 0) {
      this.flameAccum += dt;
      const isCyan = car.boostTier >= 3;
      while (this.flameAccum >= 0.015) {
        this.flameAccum -= 0.015;
        for (const ex of car.exhausts) {
          const jet = 85 + car.boostTier * 28 + Math.random() * 45;
          this.particles.spawnFlame(
            ex.x + aftX * 2,
            ex.y + aftY * 2,
            car.vx * 0.35 + aftX * jet + (Math.random() - 0.5) * 18,
            car.vy * 0.35 + aftY * jet + (Math.random() - 0.5) * 18,
            3 + (car.boostTier >= 2 ? 1 : 0) + (Math.random() < 0.4 ? 1 : 0),
            0.09 + Math.random() * 0.06,
            isCyan
          );
        }
        if (Math.random() < 0.55) {
          const ex = car.exhausts[Math.random() < 0.5 ? 0 : 1];
          this.particles.spawnSpark(
            ex.x,
            ex.y,
            aftX * 145 + (Math.random() - 0.5) * 58,
            aftY * 145 + (Math.random() - 0.5) * 58,
            '#ffffff',
            isCyan ? '#66ecff' : '#ff9f38',
            0.18 + Math.random() * 0.1,
            1,
            3,
            18,
            90
          );
        }
      }
    }

    // 8. Dramatic crisp backfire flame pops on sequential upshifts, lift-off & turbo drift-boost ignition
    if (events.gearShiftPop) {
      this.shakeMag = Math.max(this.shakeMag, 0.9);
      this.emitExhaustPopFlames(car.boostTier >= 3, 4);
    }
    if (events.offThrottlePop) {
      this.emitExhaustPopFlames(false, 3);
    }
    if (events.boostTriggeredTier > 0) {
      const t = events.boostTriggeredTier;
      this.shakeMag = Math.max(this.shakeMag, 1.8 + t * 0.85);
      this.emitExhaustPopFlames(t >= 3, 6);
      for (let i = 0; i < 10 + t * 5; i++) {
        const ex = car.exhausts[i & 1];
        this.particles.spawnSpark(
          ex.x,
          ex.y,
          aftX * (135 + Math.random() * 110) + (Math.random() - 0.5) * 95,
          aftY * (135 + Math.random() * 110) + (Math.random() - 0.5) * 95,
          '#ffffff',
          t >= 3 ? '#5cebff' : t === 2 ? '#ff703d' : '#ffca45',
          0.26 + Math.random() * 0.18,
          t >= 2 && (i & 1) === 0 ? 2 : 1
        );
      }
    }

    // 9. Micro curb shake & coastal corridor rail graze spark shower
    if (events.curbPulse) {
      this.shakeMag = Math.max(this.shakeMag, 0.72 * events.curbIntensity);
    }
    if (events.wallScrape) {
      const ws = events.wallScrape;
      this.shakeMag = Math.max(this.shakeMag, 0.55 + ws.intensity * 2.6);
      const metal = ws.material === 'steel';
      const wood = ws.material === 'timber';
      const rubber = ws.material === 'rubber';
      if (!metal) this.particles.spawnSmoke(ws.x, ws.y, 4, -6, 3, 9, 0.42, rubber ? 'smoke' : 'dust');
      const count = 4 + Math.round(ws.intensity * 8);
      for (let i = 0; i < count; i++) {
        this.particles.spawnSpark(
          ws.x + (Math.random() - 0.5) * 6,
          ws.y + (Math.random() - 0.5) * 6,
          car.vx * 0.35 + (Math.random() - 0.5) * 140,
          car.vy * 0.35 + (Math.random() - 0.5) * 140,
          metal ? '#ffffff' : wood ? '#e6a746' : rubber ? '#516080' : '#dcd5b9',
          metal ? '#ffc64d' : wood ? '#845231' : rubber ? '#191b2d' : '#89808a',
          0.22 + Math.random() * 0.2,
          metal ? 1 : 2,
          5,
          34 + Math.random() * 44,
          155
        );
      }
    }
  }

  private emitExhaustPopFlames(cyan: boolean, radius: number): void {
    const aftX = -Math.sin(this.car.angle);
    const aftY = Math.cos(this.car.angle);
    for (const ex of this.car.exhausts) {
      for (let k = 0; k < 2; k++) {
        this.particles.spawnFlame(
          ex.x + aftX * (2 + k * 3),
          ex.y + aftY * (2 + k * 3),
          this.car.vx * 0.25 + aftX * (62 + k * 36) + (Math.random() - 0.5) * 18,
          this.car.vy * 0.25 + aftY * (62 + k * 36) + (Math.random() - 0.5) * 18,
          Math.max(2, radius - k),
          0.08 + k * 0.045,
          cyan
        );
      }
    }
  }

  private renderFrame(carX = this.car.x, carY = this.car.y, angle = this.car.angle, dt = 1 / 60): void {
    const ctx = this.sceneCtx;
    const vw = this.viewW;
    const vh = this.viewH;
    const halfVW = vw * 0.5;
    const halfVH = vh * 0.5;
    // One integer origin for ground, props, lamps and car. This keeps everything welded together.
    const originGX = Math.round(this.camX + this.shakeX - halfVW);
    const originGY = Math.round((this.camY + this.shakeY) * SQUASH_Y - halfVH);
    // Particle coordinates use the exact same transform.
    const particleCamX = originGX + halfVW;
    const particleCamY = (originGY + halfVH) / SQUASH_Y;

    // 1. Pixel-aligned cached golden-hour landscape + live animated ocean foam + persistent drift skidmarks
    this.world.drawVisible(ctx, originGX, originGY, vw, vh, this.time);
    this.interactions.drawGround(ctx, this.atlas.stacks, originGX, originGY, this.time);

    // 2. Warm glowing Bayer-dithered amber coastal streetlamp light pools hugging the wide asphalt edge
    const poolBmp = this.atlas.lampPool;
    const poolHW = poolBmp.width >> 1;
    const poolHH = poolBmp.height >> 1;
    for (let i = 0; i < this.track.lamps.length; i++) {
      const l = this.track.lamps[i];
      const sx = Math.round(l.poolX) - originGX;
      const sy = Math.round(l.poolY * SQUASH_Y) - originGY;
      if (sx < -poolHW || sx > vw + poolHW || sy < -poolHH || sy > vh + poolHH) continue;
      ctx.drawImage(poolBmp, sx - poolHW, sy - poolHH);
    }

    // 3. Re-shade & rasterize our live 17-layer sprite-stacked KAZE GT-17 with dynamic suspension & counter-steer
    const car = this.car;
    this.carSprite.render({
      angle,
      steerVisual: car.steerVisual,
      roll: car.roll,
      pitch: car.pitch,
      heave: car.heave,
      brake: car.brakeVisual,
      reversing: car.reversing,
      sunLit: car.sunLit,
      boostTimer: car.boostTimer,
      boostTier: car.boostTier,
      driftTier: car.driftTier,
      paint: PAINT_FINISHES[this.paintIdx],
      racingStripe: this.racingStripe,
    });

    const carSX = Math.round(carX) - originGX;
    const carSY = Math.round(carY * SQUASH_Y) - originGY;

    // 4. Diegetic ground headlight beams, flaring scarlet brake reflection wash & boost exhaust halo
    this.carSprite.drawLights(ctx, carSX, carSY);

    // 5. Crisp grounded drop shadow displaced away from warm upper-left sunset light
    this.carSprite.drawShadow(ctx, carSX, carSY);

    // 6. Volumetric Bayer-dithered tire drift smoke clouds & hot quad exhaust flames
    this.particles.drawSmokeAndFlames(ctx, particleCamX, particleCamY, halfVW, halfVH);

    // 7. Depth-sorted pass: swaying stone pines, sakura, cypress, boulders, bollards, boards & gantry
    const visibleProps = this.track.queryPropsInRect(
      originGX - 85,
      (originGY - 95) / SQUASH_Y,
      originGX + vw + 85,
      (originGY + vh + 95) / SQUASH_Y,
      this.visibleProps
    );
    visibleProps.sort((a, b) => a.y - b.y);

    const gY = this.track.gantry.y;
    let carDrawn = false;
    let gantryBaseDrawn = false;

    for (let i = 0; i < visibleProps.length; i++) {
      const p = visibleProps[i];
      if (!gantryBaseDrawn && p.y >= gY) {
        drawGantryPillars(ctx, this.track.gantry, originGX, originGY);
        gantryBaseDrawn = true;
      }
      if (!carDrawn && p.y >= carY + 8) {
        this.carSprite.drawBody(ctx, carSX, carSY);
        carDrawn = true;
      }
      drawProp(
        ctx,
        this.atlas,
        p,
        Math.round(p.x) - originGX,
        Math.round(p.y * SQUASH_Y) - originGY,
        this.time
      );
    }
    if (!gantryBaseDrawn) {
      drawGantryPillars(ctx, this.track.gantry, originGX, originGY);
    }
    if (!carDrawn) {
      this.carSprite.drawBody(ctx, carSX, carSY);
    }

    // 8. Blazing ballistic sparks, flying grass/curb grit & aerodynamic wake-swirling sakura blossom petals
    this.particles.drawSparksAndPetals(ctx, particleCamX, particleCamY, halfVW, halfVH);
    this.interactions.drawAir(ctx, this.atlas.stacks, originGX, originGY);

    // 9. Elevated checkered start/finish gantry bridge soaring cleanly ABOVE the car
    drawGantryOverhead(
      ctx, this.track.gantry, originGX, originGY, halfVW, halfVH, this.time
    );
    this.landmarks.draw(ctx, originGX, originGY, carX, carY, this.time);

    // 10. Crisp fringe wind-streak speed lines ramping subtly near top speed & under drift boost
    this.particles.drawSpeedLines(ctx, vw, vh, car.vx, car.vy, car.speed, car.boostTimer > 0);

    // 11. Cached warm golden-hour sunlight bloom kissing the top-left corner atmosphere
    ctx.drawImage(this.sunlightCanvas, 0, 0);

    // 12. Floating 3D-Mario-inspired minimap (circular radar, or tap/Tab for dual-island overview)
    this.minimap.draw(
      ctx, vw, vh,
      carX, carY, car.vx, car.vy, car.speed, angle,
      car.isDrifting, PAINT_FINISHES[this.paintIdx],
      this.time, dt
    );
  }

  private loop = (ts: number): void => {
    if (this.destroyed) return;
    const rawDt = Math.min(0.05, Math.max(0.0001, (ts - this.prevTs) / 1000));
    this.prevTs = ts;
    this.time += rawDt;

    const input = this.sampleInput();
    const fixedStep = 1 / 120;
    this.physicsAccum = Math.min(this.physicsAccum + rawDt, fixedStep * 6);

    const aggEvents = this.aggEvents;
    aggEvents.gearShiftPop = false;
    aggEvents.offThrottlePop = false;
    aggEvents.boostTriggeredTier = 0;
    aggEvents.launchChirp = false;
    aggEvents.curbIntensity = 0;
    aggEvents.curbPulse = false;
    aggEvents.wallScrape = null;
    aggEvents.splash = 0;
    aggEvents.coneHit = 0;

    while (this.physicsAccum >= fixedStep) {
      this.prevCarX = this.car.x;
      this.prevCarY = this.car.y;
      this.prevCarAngle = this.car.angle;
      this.physicsAccum -= fixedStep;
      const ev = stepPhysics(this.car, input, this.track, fixedStep);
      this.interactions.step(this.car, ev, fixedStep);
      aggEvents.splash = Math.max(aggEvents.splash, ev.splash);
      aggEvents.coneHit = Math.max(aggEvents.coneHit, ev.coneHit);
      if (ev.gearShiftPop) aggEvents.gearShiftPop = true;
      if (ev.offThrottlePop) aggEvents.offThrottlePop = true;
      if (ev.boostTriggeredTier > aggEvents.boostTriggeredTier) {
        aggEvents.boostTriggeredTier = ev.boostTriggeredTier;
      }
      if (ev.launchChirp) aggEvents.launchChirp = true;
      if (ev.curbIntensity > aggEvents.curbIntensity) aggEvents.curbIntensity = ev.curbIntensity;
      if (ev.curbPulse) aggEvents.curbPulse = true;
      if (ev.wallScrape) aggEvents.wallScrape = ev.wallScrape;
      this.spawnEffects(fixedStep, ev, input);
    }

    // Smooth dappled sunlight vs twilight tree/gantry shadow blending across the car's clearcoat paint
    const targetSun = this.world.sampleSunLit(this.car.x, this.car.y);
    this.car.sunLit = lerp(this.car.sunLit, targetSun, 1 - Math.exp(-14 * rawDt));

    // True fixed-timestep interpolation eliminates wall-contact overshoot and 60/120/144Hz jitter.
    const alpha = this.physicsAccum / fixedStep;
    const carX = lerp(this.prevCarX, this.car.x, alpha);
    const carY = lerp(this.prevCarY, this.car.y, alpha);
    const angle = this.prevCarAngle + normalizeAngle(this.car.angle - this.prevCarAngle) * alpha;

    // Two-stage damped camera lead absorbs sudden impact velocity changes smoothly.
    const spdNorm = clamp(this.car.speed / 410, 0, 1.3);
    const fx = Math.sin(angle);
    const fy = -Math.cos(angle);
    const restLead = lerp(48, 22, clamp(spdNorm * 2.5, 0, 1));
    const velLeadScale = 0.24;
    const leadSmooth = 1 - Math.exp(-6.5 * rawDt);
    this.leadX = lerp(this.leadX, this.car.vx * velLeadScale + fx * restLead, leadSmooth);
    this.leadY = lerp(this.leadY, this.car.vy * velLeadScale + fy * restLead, leadSmooth);
    const camFollow = 1 - Math.exp(-7.2 * rawDt);
    this.camX = lerp(this.camX, carX + this.leadX, camFollow);
    this.camY = lerp(this.camY, carY + this.leadY, camFollow);

    // Subtle crisp tactile micro screen-shake decaying briskly so pixel clarity stays serene
    if (this.shakeMag > 0.04) {
      this.shakeX = (Math.random() - 0.5) * 2 * this.shakeMag;
      this.shakeY = (Math.random() - 0.5) * 2 * this.shakeMag;
      this.shakeMag *= Math.pow(0.0012, rawDt);
    } else {
      this.shakeMag = 0;
      this.shakeX = 0;
      this.shakeY = 0;
    }

    this.particles.update(
      rawDt,
      this.track,
      this.camX,
      this.camY,
      this.viewW,
      this.viewH,
      this.car.x,
      this.car.y,
      this.car.vx,
      this.car.vy,
      this.car.speed,
      this.car.boostTimer > 0,
      this.car.boostTier
    );

    this.audio.update(this.car, input.throttle, aggEvents);
    this.renderFrame(carX, carY, angle, rawDt);
    this.rafId = requestAnimationFrame(this.loop);
  };

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.displayCanvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    this.world.destroy();
    this.audio.dispose();
  }
}
