// @ts-nocheck -- imported game code, written for looser TypeScript settings
import { BAYER_4X4 } from '../data/palettes';
import { hash2, SQUASH_Y, type WorldProp } from './track';
import type { SpriteStamp } from './props';
import type { Rail } from './roadside';

type Palette = readonly number[];

export const steel = [0x151b2a, 0x273043, 0x454f67, 0x677991, 0x95a7b5, 0xd6dfdc];
export const red = [0x35182b, 0x692036, 0xa02932, 0xd33b2d, 0xfa6034, 0xffab65];
const rubber = [0x090e19, 0x151823, 0x202438, 0x323950, 0x49546b];
const stone = [0x211e31, 0x353248, 0x4b485c, 0x665d70, 0x887987, 0xa99998, 0xdbc6aa];
const timber = [0x271728, 0x472238, 0x643330, 0x904633, 0xc77643, 0xe4a564];
const orange = [0x6f2022, 0xc53416, 0xfc540f, 0xff8127, 0xffbd47];
const porcelain = [0x534351, 0x99838a, 0xcdbebb, 0xffedcf, 0xfffbe9];
const autumn = [
  [0x36152e, 0x631d35, 0x90203a, 0xb92b2a, 0xe94326, 0xf96929, 0xff9541, 0xffcc65],
  [0x502033, 0x842d29, 0xa94c19, 0xd87818, 0xf79a17, 0xffbf30, 0xffdd56, 0xfff096],
  [0x3d172f, 0x6a2332, 0x9b3025, 0xbe4822, 0xe86620, 0xff9125, 0xffb834, 0xffdf76],
];
const needles = [0x11172a, 0x192638, 0x1b3a44, 0x245651, 0x357966, 0x649773, 0xa3b869];

export function shade(ramp: Palette, value: number, x: number, y: number) {
  const d = BAYER_4X4[(x & 3) + ((y & 3) << 2)];
  const index = Math.round(value * (ramp.length - 1) + d);
  return ramp[Math.max(0, Math.min(ramp.length - 1, index))];
}

// A top-down slice at height z is lifted z screen pixels. Composite static
// stacks once, keeping the highest slice at each pixel, including overhangs.
export class Stack {
  private readonly colors: Uint32Array;
  private readonly heights: Int16Array;
  constructor(readonly width: number, readonly height: number, readonly ax: number, readonly ay: number) {
    this.colors = new Uint32Array(width * height);
    this.heights = new Int16Array(width * height);
  }

  put(x: number, y: number, z: number, color: number) {
    const sx = this.ax + Math.round(x);
    const sy = this.ay + Math.round(y * SQUASH_Y) - z;
    if (sx < 1 || sx >= this.width - 1 || sy < 1 || sy >= this.height - 1) return;
    const i = sy * this.width + sx;
    if (this.heights[i] > z) return;
    this.heights[i] = z;
    this.colors[i] = color;
  }

  box(x: number, y: number, z: number, halfW: number, halfD: number, color: number) {
    for (let v = -halfD; v <= halfD; v++) {
      for (let u = -halfW; u <= halfW; u++) this.put(x + u, y + v, z, color);
    }
  }

  finish(ink = 0x111522): SpriteStamp {
    const { width, height, ax, ay, colors, heights } = this;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(width, height);
    const out = img.data;
    for (let i = 0; i < colors.length; i++) {
      let c = colors[i];
      let gain = 1;
      if (c === 0) {
        if (!colors[i - width] && !colors[i + width] && !colors[i - 1] && !colors[i + 1]) continue;
        c = ink;
      } else if (heights[i - width] - heights[i] >= 4 || heights[i - 1] - heights[i] >= 6) {
        gain = 0.7;
      }
      out[4 * i] = (c >> 16) * gain;
      out[4 * i + 1] = ((c >> 8) & 255) * gain;
      out[4 * i + 2] = (c & 255) * gain;
      out[4 * i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return { canvas, ax, ay };
  }
}

// Inverse-rotate each sample before cutting the cone into horizontal layers.
// The broad rubber foot and the narrow tip both touch the ground when it falls.
function trafficCone(yaw: number, tilt: number) {
  const model = new Stack(34, 40, 17, 24);
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const lift = Math.sin(tilt), upright = Math.cos(tilt);
  const height = Math.max(5 * upright + 6 * lift, -9 * upright + 1.3 * lift);
  for (let z = 0; z <= 19; z++) {
    for (let y = -12; y <= 12; y++) {
      for (let x = -12; x <= 12; x++) {
        const axis = x * cs + y * sn;
        const u = axis * upright - (z - height) * lift;
        const v = y * cs - x * sn;
        const h = axis * lift + (z - height) * upright + 5;
        if (h < -0.45 || h > 14.45) continue;
        const r = Math.sqrt(u * u + v * v);
        const light = 0.56 - 0.34 * x / (r + 1) - 0.17 * y / (r + 1) + z * 0.01;
        if (h < 1.6) {
          if (Math.max(Math.abs(u), Math.abs(v)) > 6.1 || r > 7.5) continue;
          model.put(x, y, z, h < 0.6 ? rubber[0] : shade(rubber, light, x, y));
        } else if (r <= 5.7 - h * 0.31) {
          const stripe = h > 5.5 && h <= 8 || h > 10 && h <= 11.6;
          model.put(x, y, z, h > 13.5 && r < 0.8 ? red[0] : shade(stripe ? porcelain : orange, light, x, z - y));
        }
      }
    }
  }
  return model.finish();
}

function tireStack(white: boolean) {
  const m = new Stack(20, 32, 10, 23);
  for (let z = 0; z <= 14; z++) {
    const rim = z % 5 === 0 || z % 5 === 4;
    for (let y = -8; y <= 8; y++) {
      for (let x = -8; x <= 8; x++) {
        const r = x * x + y * y;
        if (r > (rim ? 54 : 68)) continue;
        if (r < 15) {
          if (z < 11) m.put(x, y, z, 0x080d16);
          continue;
        }
        const tint = 0.58 - x * 0.033 - y * 0.02 + (z === 14 ? 0.21 : 0);
        const tread = z < 5 || z === 9 || z === 10 || (z < 14 && r < 21);
        const palette = tread ? rubber : white ? porcelain : red;
        const groove = (x + z) % 4 === 0 && !rim ? 0.19 : 0;
        m.put(x, y, z, shade(palette, tint - groove - (r <= 21 ? 0.54 : 0), x, y - z));
      }
    }
  }
  return m.finish();
}

function trunk(m: Stack, height: number) {
  for (let z = 0; z <= height; z++) {
    const r = z < 3 ? 5 : 3;
    for (let x = -r; x <= r; x++) {
      for (let y = -r; y <= r; y++) {
        if (x * x + y * y <= r * r) m.put(x, y, z, shade(timber, 0.46 - x * 0.13 - y * 0.05, x, y - z));
      }
    }
  }
}

function maple(variant: number) {
  const m = new Stack(78, 84, 39, 68);
  const ramp = autumn[variant];
  trunk(m, 28);
  for (let z = 5; z < 27; z++) {
    const branch = Math.round((z - 5) * 0.8);
    m.box(-branch, 0, z, 2, 1, timber[2]);
    m.box(branch, 3, z, 1, 1, timber[1]);
  }
  // Irregular, overlapping volumes rather than a flat outline of the crown.
  for (let b = 0; b < 17; b++) {
    const t = b / 16;
    const a = b * 2.4 + variant * 2;
    const offset = (1 - t) * 22;
    const cx = Math.round(Math.cos(a) * offset);
    const cy = Math.round(Math.sin(a) * offset * 0.57);
    const cz = Math.round(29 + t * 12 + 3 * Math.sin(a));
    const size = 9 + Math.round(hash2(b, variant + 7) * 5);
    for (let y = -size; y <= size; y++) {
      for (let x = -size; x <= size; x++) {
        const u = x + cx, v = y + cy;
        const tuft = hash2(u >> 1, (v >> 1) + b) - 0.5;
        const r2 = size * size * (1 + tuft * 0.27) - x * x - y * y;
        if (r2 <= 0) continue;
        const leaf = hash2(u, v + b) - 0.5;
        const h = Math.sqrt(r2);
        const shell = Math.round(h * 0.72 + tuft + leaf);
        const lit = 0.24 + t * 0.22 + (-0.34 * x - 0.26 * y + 0.3 * h) / size;
        const color = shade(ramp, lit + tuft * 0.34 + leaf * 0.21, u, v);
        const underside = shade(ramp, lit * 0.62 + tuft * 0.12, u, v);
        for (let z = cz - shell; z <= cz + shell; z++) {
          m.put(u, v, z, z >= cz + shell - 1 ? color : underside);
        }
      }
    }
  }
  return m.finish(0x33152c);
}

function cedar(variant: number) {
  const m = new Stack(50, 78, 25, 66);
  trunk(m, 19);
  for (let z = 9; z < 53 + variant * 3; z++) {
    const tier = Math.floor((z - 9) / 10);
    const radius = Math.max(1, 19 - tier * 3.7 - ((z - 9) % 10) * 0.85);
    for (let y = -Math.ceil(radius); y <= radius; y++) {
      for (let x = -Math.ceil(radius); x <= radius; x++) {
        const r = Math.sqrt(x * x + y * y);
        if (r > radius) continue;
        const grain = hash2(x >> 1, (y - z) >> 1);
        const rim = 0.76 + 0.12 * Math.sin(Math.atan2(y, x) * 9 + tier + variant) + grain * 0.12;
        if (r > radius * rim) continue;
        const light = 0.19 + z * 0.008 - (x * 0.42 + y * 0.24) / radius + grain * 0.26;
        m.put(x, y, z, shade(needles, light, x, y - z));
      }
    }
  }
  return m.finish();
}

function basalt(variant: number) {
  const m = new Stack(64, 70, 32, 48);
  const angle = variant * 0.88;
  const cs = Math.cos(angle), sn = Math.sin(angle);
  for (let y = -20; y <= 20; y++) {
    for (let x = -27; x <= 27; x++) {
      const u = x * cs + y * sn;
      const v = y * cs - x * sn;
      const r = Math.max(Math.abs(u * 0.92 + v * 0.22), Math.abs(v * 1.17), Math.abs(u * 0.62 - v * 0.94), Math.abs(y) * 1.07);
      if (r > 23) continue;
      const seams = Math.sin(u * 0.26 + v * 0.1 + variant * 3);
      const h = Math.round(Math.min(18 + variant * 4, (23 - r) * 1.34 + 4 + 3 * seams + variant * 2));
      const top = 0.59 - x * 0.009 - y * 0.006 + (seams > 0.4 ? 0.09 : 0);
      for (let z = 0; z < h; z++) {
        const brightness = z === h - 1 ? top : (z + Math.round(seams * 2)) % 9 === 0 ? 0.17 : 0.29 - x * 0.008;
        const moss = z === h - 1 && seams > 0.5 && hash2(x >> 1, y >> 1) > 0.4;
        m.put(x, y, z, shade(moss ? needles : stone, brightness + (hash2(x, y - z) - 0.5) * 0.15, x, y - z));
      }
    }
  }
  return m.finish(0x221d2c);
}

function lantern() {
  const m = new Stack(25, 45, 12, 38);
  for (let z = 0; z < 36; z++) {
    const roof = z >= 25;
    const r = roof ? Math.max(1, 8 - (z - 25)) : z < 3 || z === 11 ? 5 : z < 11 ? 2 : 4;
    for (let y = -r; y <= r; y++) {
      for (let x = -r; x <= r; x++) {
        const tint = 0.45 - x * 0.037 - y * 0.018 + (roof && z % 2 ? 0.15 : 0);
        let color = shade(roof ? steel : stone, tint, x, y - z);
        if (z > 11 && z < 25) color = Math.abs(x) >= 4 || x === 0 ? timber[1] : z < 15 ? 0xff9220 : 0xffeba3;
        if (z === 25 || z === 11) color = 0x241e2a;
        if (z > 32) color = 0xd19b48;
        m.put(x, y, z, color);
      }
    }
  }
  const s = m.finish();
  const ctx = s.canvas.getContext('2d')!;
  ctx.fillStyle = '#ffb43238';
  ctx.fillRect(s.ax - 6, s.ay - 18, 13, 10);
  return s;
}

function railStamp(rail: Rail) {
  const dx = Math.round(rail.b.x) - Math.round(rail.a.x);
  const dy = Math.round(rail.b.y * SQUASH_Y) - Math.round(rail.a.y * SQUASH_Y);
  const m = new Stack(Math.abs(dx) + 18, Math.abs(dy) + 34, 9 - Math.min(dx, 0), 24 - Math.min(dy, 0));
  const { style } = rail;
  const tunnel = style === 'tunnel';
  const wood = style === 'timber';
  const bridge = style === 'vermilion';
  const ramp = bridge ? red : wood ? timber : steel;
  const steps = Math.max(1, Math.abs(dx), Math.abs(dy));
  const height = tunnel ? 18 : bridge ? 11 : 8;
  for (let z = 0; z <= height; z++) {
    for (let i = 0; i <= steps; i++) {
      const post = i <= 2;
      const x = Math.round(dx * i / steps);
      const y = dy * i / (steps * SQUASH_Y);
      if (!tunnel && !post && z < 3) continue;
      const r = tunnel ? 6 : post ? 3 : 2;
      const stage = z === height ? 4 : z === height - 1 ? 3 : z < 3 || z === 5 ? 0 : 2;
      let c = ramp[stage];
      if (tunnel) c = steel[z === height ? 3 : post || z < 4 ? 0 : z % 6 === 0 ? 2 : 1];
      if (post && z === height) c = tunnel ? 0x191927 : ramp[2];
      m.box(x, y, z, r, r, c);
      if (z === height && !tunnel) {
        m.put(x - Math.sign(dy), y + Math.sign(dx), z, ramp[5]);
        if (i === 0) m.box(x, y, z + 1, 1, 1, 0xffc464);
      }
    }
  }
  return m.finish();
}

function marker(icon: number) {
  const m = new Stack(44, 41, 22, 35);
  for (let z = 0; z < 32; z++) {
    if (z < 11) {
      for (const x of [-6, 6]) m.box(x, 0, z, 1, 1, z <= 3 ? steel[1] : steel[3]);
    } else {
      m.box(0, 0, z, 18, 1, z < 13 || z === 31 ? steel[4] : steel[1]);
    }
  }
  const s = m.finish();
  const ctx = s.canvas.getContext('2d')!;
  ctx.strokeStyle = '#e5d9b2';
  ctx.strokeRect(4.5, 6.5, 35, 18);
  const icons = [
    ['....#....','..#.#.#..','..#####..','#.#####.#','#########','.#######.','...###...','..#.#.#..','....#....'],
    ['.........','...##....','..####.##','##..###..','.........','...##....','..####.##','##..###..','.........'],
    ['..#####..','.#######.','###...###','##.....##','##.....##','##..#..##','##.....##','##..#..##','##.....##'],
    ['....#....','...###...','..#.#.#..','.........','..#.#.#..','.#######.','...#.#...','.#..#..#.','#########'],
    ['..####...','.######..','.##......','..###....','....###..','......##.','......##.','..######.','...####..'],
  ];
  ctx.fillStyle = ['#ff7b30','#6ce4ed','#ffe389','#ffb853','#ff8364'][icon];
  icons[icon].forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === '#') ctx.fillRect(7 + x * 2, 10 + y, 2, 2);
  });
  ctx.fillStyle = '#ffedbf';
  const a = [0, 1, 2, 1, 0][icon];
  for (let i = -5; i <= 5; i++) {
    const k = 5 - Math.abs(i);
    const x = a === 1 ? 31 + k : 31 + i;
    const y = a === 1 ? 15 + i : a === 2 ? 15 + k : 15 - k;
    ctx.fillRect(x, y, 2, 2);
  }
  if (a === 1) ctx.fillRect(27, 15, 10, 2);
  else ctx.fillRect(31, 10, 2, 11);
  return s;
}

const CONE_YAWS = 16;
const CONE_TILTS = 12;

interface ResolvedProp {
  stamp: SpriteStamp;
  ox: number;
  oy: number;
  shadowR: number;
}

export class StackAtlas {
  private readonly sprites = new Map<string, SpriteStamp>();
  private readonly coneBank: (SpriteStamp | undefined)[] = new Array(CONE_YAWS * CONE_TILTS);
  private readonly resolved: (ResolvedProp | undefined)[] = [];

  constructor() {
    // Build static stacked volumes up front while terrain WebP sheets decode,
    // so entering new corners or islands never stalls a frame.
    for (let i = 0; i < 3; i++) {
      this.sprites.set(`maple${i}`, maple(i));
      this.sprites.set(`cedar${i}`, cedar(i));
      this.sprites.set(`basalt${i}`, basalt(i));
    }
    this.sprites.set('lantern0', lantern());
    this.sprites.set('tires0', tireStack(false));
    this.sprites.set('tires1', tireStack(true));
    for (let i = 0; i < 5; i++) this.sprites.set(`marker${i}`, marker(i));
    this.coneBank[0] = trafficCone(0, 0);
  }

  private warmIndex = 0;

  // Time-sliced pre-warm keeps startup instant and avoids mid-corner rail-baking hitches.
  prewarmStep(props: readonly WorldProp[], budgetMs: number): boolean {
    const deadline = performance.now() + budgetMs;
    while (this.warmIndex < props.length) {
      const p = props[this.warmIndex++];
      if (
        p.rail ||
        p.kind === 'maple' || p.kind === 'cedar' || p.kind === 'basalt' ||
        p.kind === 'lantern' || p.kind === 'marker' || p.kind === 'tires'
      ) {
        this.resolve(p);
        if ((this.warmIndex & 7) === 0 && performance.now() >= deadline) return false;
      }
    }
    return true;
  }

  private get(key: string, build: () => SpriteStamp) {
    let frame = this.sprites.get(key);
    if (!frame) {
      frame = build();
      this.sprites.set(key, frame);
    }
    return frame;
  }

  private resolve(p: WorldProp): ResolvedProp {
    const hit = this.resolved[p.id];
    if (hit) return hit;
    let entry: ResolvedProp;
    if (p.rail) {
      const rail = p.rail;
      const dx = Math.round(rail.b.x) - Math.round(rail.a.x);
      const dy = Math.round(rail.b.y * SQUASH_Y) - Math.round(rail.a.y * SQUASH_Y);
      const stamp = this.get(`${rail.style}:${dx},${dy}`, () => railStamp(rail));
      entry = {
        stamp,
        ox: Math.round(rail.a.x) - Math.round(p.x) - stamp.ax,
        oy: Math.round(rail.a.y * SQUASH_Y) - Math.round(p.y * SQUASH_Y) - stamp.ay,
        shadowR: 0,
      };
    } else {
      const stamp = this.get(p.kind + p.variant, () => {
        if (p.kind === 'lantern') return lantern();
        if (p.kind === 'marker') return marker(p.variant);
        return tireStack(p.variant === 1);
      });
      entry = {
        stamp,
        ox: -stamp.ax,
        oy: -stamp.ay,
        shadowR: Math.round(p.radius * 0.6),
      };
    }
    this.resolved[p.id] = entry;
    return entry;
  }

  cone(yaw: number, tilt: number) {
    const turn = 2 * Math.PI;
    const t = Math.max(0, Math.min(CONE_TILTS - 1, Math.round(tilt * 5.8)));
    const a = t === 0 ? 0 : Math.round((yaw / turn) * CONE_YAWS) & (CONE_YAWS - 1);
    const idx = t * CONE_YAWS + a;
    let frame = this.coneBank[idx];
    if (!frame) {
      frame = trafficCone((a * turn) / CONE_YAWS, t / 5.8);
      this.coneBank[idx] = frame;
    }
    return frame;
  }

  prop(ctx: CanvasRenderingContext2D, p: WorldProp, x: number, y: number) {
    const entry = this.resolved[p.id] ?? this.resolve(p);
    if (entry.shadowR > 0) {
      const r = entry.shadowR;
      ctx.fillStyle = 'rgba(12, 15, 29, 0.48)';
      ctx.fillRect(x - r, y - 1, r * 2, 3);
      ctx.fillRect(x - r + 2, y + 2, r * 2 - 4, 1);
    }
    ctx.drawImage(entry.stamp.canvas, x + entry.ox, y + entry.oy);
  }
}