// @ts-nocheck -- imported game code, written for looser TypeScript settings
import { AXIS_HALF, BODY_RADIUS } from './collision';
import type { CarState, PhysicsEvents } from './physics';
import { puddleDepth } from './roadside';
import type { Point } from './roads';
import { SQUASH_Y, type TrackData } from './track';
import type { StackAtlas } from './stacks';

interface Mover extends Point {
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

interface Cone extends Mover {
  home: Point;
  spin: number;
  angle: number;
  tilt: number;
  knocked: boolean;
  age: number;
}

interface Chip extends Mover {
  color: string;
  life: number;
  water: boolean;
  size: number;
}

function newCone(home: Point): Cone {
  return {
    home, ...home, z: 0, vx: 0, vy: 0, vz: 0,
    tilt: 0, spin: 0, angle: 0, knocked: false, age: 0,
  };
}

const WATER = ['#4f99bb', '#96d9ed', '#ddfbff', '#ffffff'];
const STONE = ['#886d56', '#b5a288', '#ceae78', '#f2d8ac'];

export class RoadInteractions {
  readonly cones: Cone[];
  private readonly chips: Chip[] = [];
  private readonly rings: (Point & { age: number })[] = [];
  private readonly grit = new Float32Array(4);
  private readonly emit = new Float32Array(4);
  private chipCursor = 0;

  constructor(private readonly track: TrackData) {
    this.cones = track.cones.map(newCone);
  }

  private moveCones(car: CarState, ev: PhysicsEvents, dt: number) {
    const fx = Math.sin(car.angle);
    const fy = -Math.cos(car.angle);
    for (const c of this.cones) {
      const dx = c.x - car.x;
      const dy = c.y - car.y;
      if (c.knocked && c.age > 8 && (Math.abs(dx) > 900 || Math.abs(dy) > 900)) {
        Object.assign(c, newCone(c.home));
        continue;
      }
      if (Math.abs(dx) < 37 && Math.abs(dy) < 37 && car.speed > 8 && (!c.knocked || c.age > 0.42)) {
        const s = Math.max(-AXIS_HALF, Math.min(AXIS_HALF, dx * fx + dy * fy));
        const nx = dx - s * fx;
        const ny = dy - s * fy;
        const dist = Math.hypot(nx, ny);
        if (dist < BODY_RADIUS + 6 && c.z < 12) {
          const force = Math.min(1, car.speed / 370);
          const outward = (38 + 96 * force) / Math.max(1, dist);
          c.vx = car.vx * 0.83 + nx * outward;
          c.vy = car.vy * 0.83 + ny * outward;
          c.vz = 48 + force * 109;
          c.spin = (fy * dx - fx * dy > 0 ? 1 : -1) * (3 + force * 11);
          c.angle = Math.atan2(c.vy, c.vx);
          c.knocked = true;
          c.age = 0;
          ev.coneHit = Math.max(ev.coneHit, 0.28 + force * 0.72);
        }
      }
      if (!c.knocked) continue;
      c.age += dt;
      if (c.age > 2.5) continue;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;
      c.vz -= 510 * dt;
      c.angle += c.spin * dt;
      if (c.z < 7 && c.age < 1.6) this.deflectCone(c);
      if (c.z < 0) {
        c.z = 0;
        c.vz = c.vz < -24 ? -c.vz * 0.4 : 0;
      }
      const friction = Math.exp(-(c.z > 0 ? 1.85 : 7.5) * dt);
      c.vx *= friction;
      c.vy *= friction;
      c.spin *= friction;
      // Finish a little past horizontal, with the tip and wide base on the road.
      c.tilt = Math.min(1.88, c.tilt + 6.7 * dt) + Math.sin(c.age * 24) * dt * 5 * Math.exp(-c.age * 2);
    }
  }

  private deflectCone(cone: Cone) {
    for (const { a, b, radius } of this.track.nearSolids(cone.x, cone.y)) {
      const u = b.x - a.x;
      const v = b.y - a.y;
      const factor = a === b ? 0 : ((cone.x - a.x) * u + (cone.y - a.y) * v) / (u * u + v * v);
      const t = Math.max(0, Math.min(1, factor));
      const dx = cone.x - a.x - t * u;
      const dy = cone.y - a.y - t * v;
      const d = Math.hypot(dx, dy);
      if (d >= radius + 6 || d < 0.001) continue;
      const nx = dx / d;
      const ny = dy / d;
      cone.x += nx * (radius + 6 - d);
      cone.y += ny * (radius + 6 - d);
      const inward = Math.min(0, cone.vx * nx + cone.vy * ny);
      cone.vx -= 1.4 * inward * nx;
      cone.vy -= 1.4 * inward * ny;
    }
  }

  step(car: CarState, events: PhysicsEvents, dt: number) {
    this.moveCones(car, events, dt);
    const speed = Math.min(1, car.speed / 380);
    const rightX = Math.cos(car.angle);
    const rightY = Math.sin(car.angle);
    for (let i = 0; i < car.wheels.length; i++) {
      const wheel = car.wheels[i];
      const water = wheel.wet;
      const entering = water && !car.prevWheels[i].wet;
      const gravel = wheel.surface === 'gravel';
      if (gravel && car.speed > 26) this.grit[i] = 0.38;
      else this.grit[i] = Math.max(0, this.grit[i] - dt);
      this.emit[i] -= dt;
      if (car.speed < 18 || (!water && this.grit[i] === 0) || (!entering && this.emit[i] > 0)) continue;
      if (entering) {
        events.splash = Math.max(events.splash, speed);
        this.rings.push({ x: wheel.x, y: wheel.y, age: 0 });
      }
      this.emit[i] = water ? 0.022 : gravel ? 0.052 : 0.075;
      const count = water ? (entering ? 8 : 3) : 1;
      for (let k = 0; k < count; k++) {
        const scatter = water ? (i % 2 ? 1 : -1) * (40 + Math.random() * 115) : (Math.random() - 0.5) * 236;
        const spread = scatter * (0.25 + speed * 0.75);
        const drag = water ? 0.05 + Math.random() * 0.18 : -0.1 + Math.random() * 0.15;
        const chip: Chip = {
          x: wheel.x, y: wheel.y, z: 1,
          vx: car.vx * drag + rightX * spread,
          vy: car.vy * drag + rightY * spread,
          vz: 19 + Math.random() * (water ? 100 : 63) * speed,
          life: water ? 0.45 : 12, water, size: Math.random() > 0.61 ? 2 : 1,
          color: (water ? WATER : STONE)[(Math.random() * 4) | 0],
        };
        if (this.chips.length < 280) {
          this.chips.push(chip);
        } else {
          this.chips[this.chipCursor] = chip;
          this.chipCursor = (this.chipCursor + 1) % 280;
        }
      }
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      this.rings[i].age += dt;
      if (this.rings[i].age >= 0.31) {
        const last = this.rings.pop()!;
        if (i < this.rings.length) this.rings[i] = last;
      }
    }
    for (let i = this.chips.length - 1; i >= 0; i--) {
      const p = this.chips[i];
      p.life -= dt;
      if (p.life <= 0) {
        const last = this.chips.pop()!;
        if (i < this.chips.length) this.chips[i] = last;
        continue;
      }
      if (p.z === 0 && p.vz === 0) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vz -= 560 * dt;
      if (p.z <= 0) {
        if (p.water) {
          const last = this.chips.pop()!;
          if (i < this.chips.length) this.chips[i] = last;
          continue;
        }
        p.z = 0;
        p.vz = p.vz < -23 ? -p.vz * 0.36 : 0;
        p.vx *= 0.48;
        p.vy *= 0.48;
      }
    }
  }

  drawGround(ctx: CanvasRenderingContext2D, sprites: StackAtlas, ox: number, oy: number, time: number) {
    for (const p of this.track.puddles) {
      const sx = p.x - ox;
      const sy = p.y * SQUASH_Y - oy;
      if (sx < -50 || sy < -45 || sx > ctx.canvas.width + 50 || sy > ctx.canvas.height + 45) continue;
      for (let i = 0; i < 6; i++) {
        const phase = time * 3 + p.seed + i * 11;
        const x = p.x + p.rx * Math.sin(phase * 0.18 + i) * 0.84;
        const y = p.y + p.ry * Math.sin(i * 2 + p.seed) * 0.69;
        const strength = Math.sin(phase);
        if (puddleDepth(p, x, y) < 0.2 || strength < -0.34) continue;
        ctx.fillStyle = strength > 0.8 ? '#c2e7ed' : '#75a5bf';
        ctx.fillRect(Math.round(x) - ox - 1, Math.round(y * SQUASH_Y) - oy, 2 + Math.round(3 * strength), 1);
      }
    }
    for (const ring of this.rings) {
      const r = ring.age * 37;
      ctx.fillStyle = r < 5 ? '#d9faff' : 'rgba(136,214,239,0.6)';
      for (let i = 0; i < 18; i++) {
        const a = i * Math.PI / 9;
        ctx.fillRect(Math.round(ring.x + Math.cos(a) * r) - ox,
          Math.round(ring.y * SQUASH_Y + Math.sin(a) * r * 0.55) - oy, 2, 1);
      }
    }
    for (const c of this.cones) {
      const x = Math.round(c.x) - ox;
      const y = Math.round(c.y * SQUASH_Y) - oy;
      if (x < -64 || x > ctx.canvas.width + 20 || y < -45 || y > ctx.canvas.height + 70) continue;
      const cast = Math.round(c.z * 0.7);
      ctx.fillStyle = 'rgba(7,11,23,0.46)';
      ctx.fillRect(x + cast - 5, y + (cast >> 1) - 4, 12, 10);
      ctx.fillRect(x + cast + 7, y + (cast >> 1), 4, 5);
      if (!c.knocked) ctx.fillRect(x + 11, y + 3, 5, 2);
      if (c.z <= 6) this.drawCone(ctx, sprites, c, x, y);
    }
    if (this.chips.length > 0) {
      const cw = ctx.canvas.width;
      const ch = ctx.canvas.height;
      ctx.fillStyle = 'rgba(14,16,24,0.4)';
      ctx.beginPath();
      for (let i = 0; i < this.chips.length; i++) {
        const p = this.chips[i];
        const x = Math.round(p.x) - ox;
        const y = Math.round(p.y * SQUASH_Y) - oy;
        if (x < -12 || x > cw + 3 || y < -12 || y > ch + 30) continue;
        ctx.rect(x + Math.round(p.z * 0.45), y + 1, p.size + 1, 1);
      }
      ctx.fill();
      for (let i = 0; i < this.chips.length; i++) {
        const p = this.chips[i];
        if (p.z !== 0) continue;
        const x = Math.round(p.x) - ox;
        const y = Math.round(p.y * SQUASH_Y) - oy;
        if (x < -4 || x > cw + 3 || y < -4 || y > ch + 4) continue;
        ctx.fillStyle = p.color;
        ctx.fillRect(x, y, p.size, 1);
      }
    }
  }

  private drawCone(ctx: CanvasRenderingContext2D, sprites: StackAtlas, c: Cone, x: number, y: number) {
    const sprite = sprites.cone(c.angle, c.tilt);
    ctx.drawImage(sprite.canvas, x - sprite.ax, y - sprite.ay - Math.round(c.z));
  }

  drawAir(ctx: CanvasRenderingContext2D, sprites: StackAtlas, ox: number, oy: number) {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    for (let i = 0; i < this.cones.length; i++) {
      const c = this.cones[i];
      if (c.z <= 6) continue;
      const x = Math.round(c.x) - ox;
      const y = Math.round(c.y * SQUASH_Y) - oy;
      if (x < -32 || x > cw + 32 || y < -40 || y > ch + 60) continue;
      this.drawCone(ctx, sprites, c, x, y);
    }
    for (let i = 0; i < this.chips.length; i++) {
      const p = this.chips[i];
      if (p.z <= 0) continue;
      const x = Math.round(p.x) - ox;
      const y = Math.round(p.y * SQUASH_Y - p.z) - oy;
      if (x < -4 || x > cw + 4 || y < -4 || y > ch + 4) continue;
      ctx.fillStyle = p.color;
      ctx.fillRect(x, y, p.size, p.size);
      if (p.water && p.vz > 0) {
        ctx.fillStyle = '#74b5d9';
        ctx.fillRect(x - Math.round(p.vx * 0.016), y + 2, 1, 2);
      }
    }
  }
}