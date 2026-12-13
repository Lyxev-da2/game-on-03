// @ts-nocheck -- imported game code, written for looser TypeScript settings
import { BAYER_4X4 } from '../data/palettes';
import { RGB } from '../types/sprite';
import { SQUASH_Y, TrackData } from './track';

type PuffPaletteId = 'smoke' | 'warmSmoke' | 'cyanSmoke' | 'dust';

interface SmokeParticle {
  x: number;
  y: number;
  z: number; // height rising softly off asphalt
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  rStart: number;
  rEnd: number;
  palette: PuffPaletteId;
}

interface SparkParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  head: string;
  tail: string;
  size: number;
  gravity: number;
}

interface FlameParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  radius: number;
  cyan: boolean;
}

interface PetalParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  phase: number;
  spin: number;
  age: number;
  life: number;
  bright: boolean;
  autumn?: boolean;
}

interface SpeedStreak {
  x: number; // normalized screen [0..1]
  y: number;
  len: number;
  speed: number;
  alpha: number;
  cyan: boolean;
}

const PUFF_RAMPS: Record<PuffPaletteId, readonly [RGB, RGB, RGB]> = {
  smoke: [
    [136, 144, 170], // shaded cool twilight mist crescent
    [208, 212, 226], // lush dense smoke midtone
    [252, 250, 246], // warm sunset cream sunlit crest
  ],
  warmSmoke: [
    [152, 126, 142],
    [228, 194, 178],
    [255, 242, 214],
  ],
  cyanSmoke: [
    [104, 152, 184],
    [176, 228, 244],
    [240, 253, 255],
  ],
  dust: [
    [122, 98, 78],
    [178, 148, 112],
    [232, 206, 162],
  ],
};

// Cache six radii and six Bayer dissolve stages per palette.
const RADII = [2, 3, 4, 6, 8, 10] as const;
const STAGES = 6;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function bakePuffBank(): Record<PuffPaletteId, HTMLCanvasElement[][]> {
  const result = {} as Record<PuffPaletteId, HTMLCanvasElement[][]>;
  (Object.keys(PUFF_RAMPS) as PuffPaletteId[]).forEach((key) => {
    const [dark, mid, hi] = PUFF_RAMPS[key];
    result[key] = RADII.map((r) => {
      const size = r * 2 + 2;
      const c = r + 1;
      const stages: HTMLCanvasElement[] = [];
      for (let st = 0; st < STAGES; st++) {
        const density = 1.0 - (st / STAGES) * 0.88;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d')!;
        const img = ctx.createImageData(size, size);
        const data = img.data;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const dx = (x + 0.5 - c) / (r + 0.2);
            const dy = (y + 0.5 - c) / (r + 0.2);
            const d2 = dx * dx + dy * dy;
            if (d2 >= 1) continue;
            const d = Math.sqrt(d2);
            const threshold = BAYER_4X4[((y & 3) << 2) | (x & 3)] + 0.5; // [0..1]
            // Hollow subtle ring erosion as smoke ages gives iconic crisp arcade pixel dissipation
            const falloff = (1 - d * 0.68) * density;
            if (falloff <= threshold * 0.92) continue;

            const lit = -dx * 0.58 - dy * 0.56 + (1 - d) * 0.45 + (threshold - 0.5) * 0.35;
            const col = lit > 0.44 ? hi : lit > -0.06 ? mid : dark;
            const o = (y * size + x) * 4;
            data[o] = col[0];
            data[o + 1] = col[1];
            data[o + 2] = col[2];
            data[o + 3] = st >= STAGES - 2 ? 195 : 238;
          }
        }
        ctx.putImageData(img, 0, 0);
        stages.push(canvas);
      }
      return stages;
    });
  });
  return result;
}

export class ParticleSystem {
  private readonly puffs: Record<PuffPaletteId, HTMLCanvasElement[][]>;
  private readonly smoke: SmokeParticle[] = [];
  private readonly sparks: SparkParticle[] = [];
  private readonly flames: FlameParticle[] = [];
  private readonly petals: PetalParticle[] = [];
  private readonly streaks: SpeedStreak[] = [];
  private readonly emitterScratch: TrackData['sakuraEmitters'] = [];
  private petalSpawnAccum = 0;

  constructor() {
    this.puffs = bakePuffBank();
    for (let i = 0; i < 24; i++) {
      this.streaks.push({
        x: Math.random(),
        y: Math.random(),
        len: 14 + Math.random() * 26,
        speed: 1.4 + Math.random() * 1.1,
        alpha: 0.25 + Math.random() * 0.35,
        cyan: false,
      });
    }
  }

  seedInitialPetals(cx: number, cy: number): void {
    for (let i = 0; i < 26; i++) {
      this.petals.push({
        x: cx + (Math.random() - 0.5) * 480,
        y: cy + (Math.random() - 0.5) * 340,
        z: 4 + Math.random() * 34,
        vx: 15 + Math.random() * 14,
        vy: 8 + Math.random() * 9,
        vz: -2 - Math.random() * 3,
        phase: Math.random() * Math.PI * 2,
        spin: 2.2 + Math.random() * 2.8,
        age: Math.random() * 3,
        life: 6 + Math.random() * 5,
        bright: Math.random() > 0.42,
      });
    }
  }

  spawnSmoke(
    x: number,
    y: number,
    vx: number,
    vy: number,
    rStart: number,
    rEnd: number,
    life: number,
    palette: PuffPaletteId = 'smoke',
    z = 2,
    vz = 8
  ): void {
    if (this.smoke.length > 190) this.smoke.shift();
    this.smoke.push({
      x,
      y,
      z,
      vx,
      vy,
      vz,
      age: 0,
      life,
      rStart,
      rEnd,
      palette,
    });
  }

  spawnSpark(
    x: number,
    y: number,
    vx: number,
    vy: number,
    head: string,
    tail: string,
    life = 0.28,
    size = 1,
    z = 2,
    vz = 26 + Math.random() * 28,
    gravity = 135
  ): void {
    if (this.sparks.length > 180) this.sparks.shift();
    this.sparks.push({
      x,
      y,
      z,
      vx,
      vy,
      vz,
      age: 0,
      life,
      head,
      tail,
      size,
      gravity,
    });
  }

  spawnFlame(
    x: number,
    y: number,
    vx: number,
    vy: number,
    radius: number,
    life: number,
    cyan: boolean
  ): void {
    if (this.flames.length > 90) this.flames.shift();
    this.flames.push({
      x,
      y,
      z: 3,
      vx,
      vy,
      age: 0,
      life,
      radius,
      cyan,
    });
  }

  spawnPaintShimmer(x: number, y: number, hex: string): void {
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2 + Math.random() * 0.2;
      const spd = 45 + Math.random() * 85;
      this.spawnSpark(
        x + Math.cos(a) * 14,
        y + Math.sin(a) * 14,
        Math.cos(a) * spd,
        Math.sin(a) * spd,
        '#ffffff',
        hex,
        0.38 + Math.random() * 0.18,
        2,
        10,
        28 + Math.random() * 34,
        90
      );
    }
  }

  update(
    dt: number,
    track: TrackData,
    camX: number,
    camY: number,
    viewW: number,
    viewH: number,
    carX: number,
    carY: number,
    carVX: number,
    carVY: number,
    carSpeed: number,
    isBoosting: boolean,
    boostTier: number
  ): void {
    const drag = Math.pow(0.11, dt);
    const invDrag = 1 - drag;
    const smokeVzDrag = Math.pow(0.28, dt);
    const flameDrag = Math.pow(0.08, dt);
    const petalSettle = Math.pow(0.18, dt);
    const petalInvSettle = 1 - petalSettle;
    const petalVzDrag = Math.pow(0.24, dt);

    // Compact in-place to preserve painter order without O(n) splice per expired puff.
    let smokeWrite = 0;
    for (let i = 0; i < this.smoke.length; i++) {
      const p = this.smoke[i];
      p.age += dt;
      if (p.age >= p.life) continue;
      p.vx = p.vx * drag + 14 * invDrag;
      p.vy = p.vy * drag + 7 * invDrag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vz *= smokeVzDrag;
      this.smoke[smokeWrite++] = p;
    }
    this.smoke.length = smokeWrite;

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.age += dt;
      if (s.age >= s.life) {
        const last = this.sparks.pop()!;
        if (i < this.sparks.length) this.sparks[i] = last;
        continue;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.vz -= s.gravity * dt;
      if (s.z < 0.5) {
        s.z = 0.5;
        s.vz = Math.abs(s.vz) * 0.42;
        s.vx *= 0.78;
        s.vy *= 0.78;
      }
    }

    for (let i = this.flames.length - 1; i >= 0; i--) {
      const f = this.flames[i];
      f.age += dt;
      if (f.age >= f.life) {
        const last = this.flames.pop()!;
        if (i < this.flames.length) this.flames[i] = last;
        continue;
      }
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.vx *= flameDrag;
      f.vy *= flameDrag;
    }

    // Gently spawn drifting sakura petals & autumn leaves around visible trees (zero-alloc).
    this.petalSpawnAccum += dt;
    if (this.petalSpawnAccum >= 0.14 && this.petals.length < 48) {
      this.petalSpawnAccum = 0;
      const padX = viewW * 0.65;
      const padY = (viewH / SQUASH_Y) * 0.65;
      const visible = this.emitterScratch;
      visible.length = 0;
      const emitters = track.sakuraEmitters;
      for (let i = 0; i < emitters.length; i++) {
        const e = emitters[i];
        if (Math.abs(e.x - camX) < padX && Math.abs(e.y - camY) < padY) visible.push(e);
      }
      if (visible.length > 0) {
        const em = visible[Math.floor(Math.random() * visible.length)];
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.random() * em.radius;
        this.petals.push({
          x: em.x + Math.cos(ang) * rad,
          y: em.y + Math.sin(ang) * rad,
          z: 18 + Math.random() * 20,
          vx: 17 + Math.random() * 14,
          vy: 7 + Math.random() * 9,
          vz: -3.2 - Math.random() * 2.4,
          phase: Math.random() * Math.PI * 2,
          spin: 2.5 + Math.random() * 3.0,
          age: 0,
          life: 6.5 + Math.random() * 4.5,
          bright: Math.random() > 0.42,
          autumn: em.autumn,
        });
      }
    }

    // Update drifting petals + dramatic aerodynamic vortex swirl whenever our GT-17 tears past them!
    const wakeR = isBoosting ? 92 : 70;
    const wakeR2 = wakeR * wakeR;
    for (let i = this.petals.length - 1; i >= 0; i--) {
      const pt = this.petals[i];
      pt.age += dt;
      if (pt.age >= pt.life) {
        const last = this.petals.pop()!;
        if (i < this.petals.length) this.petals[i] = last;
        continue;
      }
      if (carSpeed > 70) {
        const dx = pt.x - carX;
        const dy = pt.y - carY;
        const d2 = dx * dx + dy * dy;
        if (d2 < wakeR2 && d2 > 4) {
          const dist = Math.sqrt(d2);
          const power = (1 - dist / wakeR) * clamp(carSpeed / 360, 0.2, 1.55) * (isBoosting ? 1.5 : 1);
          const rx = dx / dist;
          const ry = dy / dist;
          // Outward splash + spinning tangential eddy curl + forward wake drag!
          const sideSign = dx * carVY - dy * carVX >= 0 ? 1 : -1;
          pt.vx += (rx * 185 - ry * sideSign * 145 + carVX * 0.28) * power * dt * 8;
          pt.vy += (ry * 185 + rx * sideSign * 145 + carVY * 0.28) * power * dt * 8;
          pt.vz += 95 * power * dt * 5;
        }
      }

      const flutter = Math.sin(pt.age * pt.spin + pt.phase);
      pt.vx = pt.vx * petalSettle + (19 + flutter * 10) * petalInvSettle;
      pt.vy = pt.vy * petalSettle + (8 + Math.cos(pt.age * pt.spin * 0.8 + pt.phase) * 7) * petalInvSettle;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.z += pt.vz * dt;
      pt.vz = pt.vz * petalVzDrag - 3.6 * dt;
      if (pt.z < 1) {
        pt.z = 1;
        pt.vx *= 0.72;
        pt.vy *= 0.72;
        pt.vz = 0;
      }
    }

    // Advance fringe velocity-aligned crisp speed lines when pushing fast
    const normSpd = clamp((carSpeed - 255) / 180, 0, 1.35);
    if (normSpd > 0.01 && carSpeed > 1) {
      const dirX = -carVX / carSpeed;
      const dirY = (-carVY * SQUASH_Y) / carSpeed;
      for (let i = 0; i < this.streaks.length; i++) {
        const st = this.streaks[i];
        const step = dt * st.speed * (0.9 + normSpd * 1.45);
        st.x += dirX * step;
        st.y += dirY * step;
        st.cyan = isBoosting && boostTier >= 3 && (i & 1) === 0;
        if (st.x < -0.15) st.x += 1.3;
        else if (st.x > 1.15) st.x -= 1.3;
        if (st.y < -0.15) st.y += 1.3;
        else if (st.y > 1.15) st.y -= 1.3;
      }
    }
  }

  drawSmokeAndFlames(
    ctx: CanvasRenderingContext2D,
    camX: number,
    camY: number,
    halfVW: number,
    halfVH: number
  ): void {
    // Soft grounded shadow kisses under larger fresh drifting plumes for lush 3D volume
    ctx.fillStyle = 'rgba(12, 16, 30, 0.24)';
    for (let i = 0; i < this.smoke.length; i++) {
      const p = this.smoke[i];
      const t = p.age / p.life;
      if (t > 0.72) continue;
      const r = p.rStart + (p.rEnd - p.rStart) * Math.pow(t, 0.62);
      if (r < 3.4) continue;
      const sx = Math.round(p.x - camX + halfVW + p.z * 0.55);
      const sy = Math.round((p.y - camY) * SQUASH_Y + halfVH + p.z * 0.25);
      const w = Math.round(r * 1.45);
      ctx.fillRect(sx - (w >> 1), sy - 1, w, Math.max(2, Math.round(r * 0.7)));
    }

    // Dithered multi-tone billowing smoke clouds
    for (let i = 0; i < this.smoke.length; i++) {
      const p = this.smoke[i];
      const t = clamp(p.age / p.life, 0, 0.999);
      const r = p.rStart + (p.rEnd - p.rStart) * Math.pow(t, 0.58);
      let rIdx = 0;
      for (let k = RADII.length - 1; k >= 0; k--) {
        if (r >= RADII[k] - 0.6) {
          rIdx = k;
          break;
        }
      }
      const stage = clamp(Math.floor(Math.pow(t, 1.35) * STAGES), 0, STAGES - 1);
      const bmp = this.puffs[p.palette][rIdx][stage];
      const sx = Math.round(p.x - camX + halfVW - (bmp.width >> 1));
      const sy = Math.round((p.y - camY) * SQUASH_Y + halfVH - p.z - (bmp.height >> 1));
      ctx.drawImage(bmp, sx, sy);
    }

    // Luminous pixel exhaust flames & backfire pops
    for (let i = 0; i < this.flames.length; i++) {
      const f = this.flames[i];
      const t = f.age / f.life;
      const sx = Math.round(f.x - camX + halfVW);
      const sy = Math.round((f.y - camY) * SQUASH_Y + halfVH - f.z);
      const r = Math.max(1, Math.round(f.radius * (1 - t * 0.72)));
      if (f.cyan) {
        ctx.fillStyle = t < 0.28 ? '#ffffff' : t < 0.62 ? '#7ceeff' : '#2f82e6';
      } else {
        ctx.fillStyle = t < 0.26 ? '#fffbe2' : t < 0.58 ? '#ffb338' : '#e84338';
      }
      ctx.fillRect(sx - (r >> 1), sy - (r >> 1), r, r);
      if (t < 0.35 && r >= 3) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(sx, sy, Math.max(1, r - 2), Math.max(1, r - 2));
      }
    }
  }

  drawSparksAndPetals(
    ctx: CanvasRenderingContext2D,
    camX: number,
    camY: number,
    halfVW: number,
    halfVH: number
  ): void {
    // Crisp high-energy streak sparks & flying grass/curb chips
    for (let i = 0; i < this.sparks.length; i++) {
      const s = this.sparks[i];
      const t = s.age / s.life;
      const sx = Math.round(s.x - camX + halfVW);
      const sy = Math.round((s.y - camY) * SQUASH_Y + halfVH - s.z);
      const tailLen = s.gravity > 110 ? 0.032 * (1 - t * 0.45) : 0.016;
      const tx = Math.round(sx - s.vx * tailLen);
      const ty = Math.round(sy - (s.vy * SQUASH_Y - s.vz) * tailLen);
      ctx.fillStyle = s.tail;
      ctx.fillRect(tx, ty, s.size, s.size);
      const mx = (sx + tx) >> 1;
      const my = (sy + ty) >> 1;
      ctx.fillRect(mx, my, s.size, s.size);
      ctx.fillStyle = t < 0.65 ? s.head : s.tail;
      ctx.fillRect(sx, sy, s.size, s.size);
    }

    // Floating sunlit blush-pink sakura cherry blossom petals with delicate shadow pips when airborne
    for (let i = 0; i < this.petals.length; i++) {
      const pt = this.petals[i];
      const t = pt.age / pt.life;
      if (t > 0.9 && ((i + Math.floor(pt.age * 20)) & 1) === 0) continue;
      const sx = Math.round(pt.x - camX + halfVW);
      const syGround = Math.round((pt.y - camY) * SQUASH_Y + halfVH);
      if (sx < -4 || sx > halfVW * 2 + 4 || syGround < -4 || syGround > halfVH * 2 + 40) continue;
      if (pt.z > 3) {
        ctx.fillStyle = 'rgba(18, 22, 38, 0.25)';
        ctx.fillRect(sx + Math.round(pt.z * 0.45), syGround + Math.round(pt.z * 0.2), 1, 1);
      }
      const flip = Math.sin(pt.age * pt.spin * 1.4 + pt.phase) > 0;
      ctx.fillStyle = pt.autumn
        ? (pt.bright ? (flip ? '#ffe274' : '#fb992b') : (flip ? '#f87729' : '#bc2f25'))
        : pt.bright ? (flip ? '#fff0f5' : '#f9b7ce') : flip ? '#f7adc7' : '#e07aa0';
      const py = Math.round(syGround - pt.z);
      ctx.fillRect(sx, py, flip ? 2 : 1, flip ? 1 : 2);
      if (pt.autumn && flip) ctx.fillRect(sx + 1, py - 1, 2, 1);
    }
  }

  drawSpeedLines(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    carVX: number,
    carVY: number,
    carSpeed: number,
    isBoosting: boolean
  ): void {
    const strength = clamp((carSpeed - 275) / 145, 0, 1) * (isBoosting ? 1.25 : 0.7);
    if (strength <= 0.02 || carSpeed < 1) return;
    const dx = -carVX / carSpeed;
    const dy = (-carVY * SQUASH_Y) / carSpeed;

    for (let i = 0; i < this.streaks.length; i++) {
      const st = this.streaks[i];
      const px = st.x * viewW;
      const py = st.y * viewH;
      // Only skim softly along the outer viewport perimeter so center focal clarity stays immaculate
      const edgeDist = Math.hypot((st.x - 0.5) * 1.9, (st.y - 0.5) * 2.05);
      if (edgeDist < 0.76) continue;
      const edgeFade = clamp((edgeDist - 0.76) / 0.42, 0, 1);
      const a = clamp(edgeFade * st.alpha * strength, 0, 0.55);
      if (a < 0.05) continue;

      const len = st.len * (0.65 + strength * 0.95);
      const steps = Math.max(4, Math.round(len * 0.65));
      ctx.fillStyle = st.cyan
        ? `rgba(176, 245, 255, ${a.toFixed(2)})`
        : isBoosting
          ? `rgba(255, 236, 186, ${a.toFixed(2)})`
          : `rgba(244, 246, 252, ${(a * 0.78).toFixed(2)})`;
      ctx.beginPath();
      for (let k = 0; k <= steps; k++) {
        const f = (k / steps) * len;
        ctx.rect(Math.round(px + dx * f), Math.round(py + dy * f), 1, 1);
      }
      ctx.fill();
    }
  }
}
