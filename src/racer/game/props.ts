// @ts-nocheck -- imported game code, written for looser TypeScript settings
import { BAYER_4X4 } from '../data/palettes';
import { RGB } from '../types/sprite';
import { PropKind, SQUASH_Y, StartGantry, WorldProp } from './track';
import { StackAtlas } from './stacks';

export interface SpriteStamp {
  canvas: HTMLCanvasElement;
  ax: number; // anchor X inside sprite
  ay: number; // ground-contact anchor Y inside sprite
}

export interface MultiTierTree {
  trunk: SpriteStamp;
  low: SpriteStamp;
  mid: SpriteStamp;
  top: SpriteStamp;
}

export interface PropAtlas {
  stacks: StackAtlas;
  pineLg: MultiTierTree[];
  pineSm: MultiTierTree[];
  sakuraLg: MultiTierTree[];
  sakuraSm: MultiTierTree[];
  cypress: MultiTierTree[];
  bush: SpriteStamp[];
  rockLg: SpriteStamp[];
  rockSm: SpriteStamp[];
  bollard: SpriteStamp;
  chevronL: SpriteStamp;
  chevronR: SpriteStamp;
  lampPool: HTMLCanvasElement;
}

const PINE_RAMP: readonly RGB[] = [
  [16, 37, 45],   // cool deep blue-pine shadow
  [24, 62, 57],   // dark slate emerald
  [39, 96, 68],   // lush coastal pine
  [66, 134, 80],  // vibrant sunlit evergreen
  [114, 171, 90], // golden-warm moss green
  [172, 206, 112], // late-sun chartreuse tuft
];

const CYPRESS_RAMP: readonly RGB[] = [
  [13, 30, 42],
  [21, 51, 56],
  [33, 80, 66],
  [54, 114, 76],
  [92, 148, 86],
];

const SAKURA_RAMP: readonly RGB[] = [
  [64, 25, 58],    // twilight plum blossom shadow
  [116, 46, 86],   // shaded berry rose
  [172, 74, 114],  // rich cherry rose
  [216, 112, 148], // vibrant sunlit sakura pink
  [242, 158, 188], // warm blush cotton blossom
  [255, 214, 228], // delicate luminous sunset petal crest
];

const ROCK_RAMP: readonly RGB[] = [
  [44, 48, 66],
  [78, 82, 99],
  [118, 117, 126],
  [162, 155, 149],
  [208, 196, 178],
];

const TRUNK_RAMP: readonly RGB[] = [
  [38, 22, 26],
  [69, 41, 37],
  [104, 65, 50],
  [138, 92, 66],
];

function bayer(x: number, y: number): number {
  return BAYER_4X4[(((y & 3) << 2) | (x & 3))];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function pickRamp(ramp: readonly RGB[], t: number, d: number): RGB {
  const max = ramp.length - 1;
  const idx = clamp(Math.floor(clamp(t, 0, 1) * max + d * 0.96 + 0.5), 0, max);
  return ramp[idx];
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D, ImageData] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  return [canvas, ctx, img];
}

function addTintedOutline(img: ImageData, ink: RGB, alpha = 235): void {
  const { width: w, height: h, data } = img;
  const copy = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    copy[i] = data[i * 4 + 3] > 180 ? 1 : 0;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (copy[i]) continue;
      if (
        (x > 0 && copy[i - 1]) ||
        (x < w - 1 && copy[i + 1]) ||
        (y > 0 && copy[i - w]) ||
        (y < h - 1 && copy[i + w])
      ) {
        const o = i * 4;
        data[o] = ink[0];
        data[o + 1] = ink[1];
        data[o + 2] = ink[2];
        data[o + 3] = alpha;
      }
    }
  }
}

interface Puff {
  ox: number;
  oy: number;
  rx: number;
  ry: number;
  lift: number;
}

function bakeFoliageCluster(
  size: number,
  ayOffset: number,
  puffs: Puff[],
  ramp: readonly RGB[],
  outline: RGB,
  accentDots?: { seed: number; color: RGB; chance: number }
): SpriteStamp {
  const w = size;
  const h = size;
  const cx = Math.floor(w / 2);
  const cy = Math.floor(h / 2);
  const [canvas, ctx, img] = makeCanvas(w, h);
  const data = img.data;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let bestH = -1;
      let bnx = 0;
      let bny = 0;
      let bnz = 1;
      let blift = 0;

      for (let k = 0; k < puffs.length; k++) {
        const p = puffs[k];
        const dx = (x - (cx + p.ox)) / p.rx;
        const dy = (y - (cy + p.oy)) / p.ry;
        // Skip the angular leaf detail outside the largest possible rim.
        const radiusSq = dx * dx + dy * dy;
        if (radiusSq > (1 + 0.08 + 0.05) ** 2) continue;
        const ang = Math.atan2(dy, dx);
        const rim = 1 + 0.08 * Math.sin(ang * 5 + k * 2.1) + 0.05 * Math.cos(ang * 9 - k);
        const d2 = radiusSq / (rim * rim);
        if (d2 >= 1) continue;
        const nz = Math.sqrt(1 - d2);
        const elev = nz * p.rx + p.lift;
        if (elev > bestH) {
          bestH = elev;
          bnx = dx;
          bny = dy;
          bnz = nz;
          blift = p.lift;
        }
      }

      if (bestH < 0) continue;
      // Matching golden-hour upper-left sun light vector
      const nlen = Math.hypot(bnx, bny, bnz) || 1;
      const nx = bnx / nlen;
      const ny = bny / nlen;
      const nz = bnz / nlen;
      const sun = clamp(nx * -0.62 + ny * -0.44 + nz * 0.65, 0, 1);
      const val = 0.06 + sun * 0.7 + clamp(blift * 0.018, 0, 0.12);
      const d = bayer(x, y);
      let rgb = pickRamp(ramp, val, d);

      if (accentDots && sun > 0.36) {
        const hsh = Math.imul(x * 37 + accentDots.seed, y * 73 + 19) >>> 0;
        if ((hsh % 100) / 100 < accentDots.chance) {
          rgb = accentDots.color;
        }
      }

      const o = (y * w + x) * 4;
      data[o] = rgb[0];
      data[o + 1] = rgb[1];
      data[o + 2] = rgb[2];
      data[o + 3] = 255;
    }
  }

  addTintedOutline(img, outline, 225);
  ctx.putImageData(img, 0, 0);
  return { canvas, ax: cx, ay: cy + ayOffset };
}

function bakeTrunk(height: number, radiusBase: number, lean: number): SpriteStamp {
  const w = 22;
  const h = height + 10;
  const ax = 11;
  const ay = h - 4;
  const [canvas, ctx, img] = makeCanvas(w, h);
  const data = img.data;

  for (let row = 0; row < height; row++) {
    const t = row / Math.max(1, height - 1);
    const y = ay - row;
    const hw = Math.max(1.4, radiusBase * (1 - t * 0.36) + (t < 0.16 ? (1 - t / 0.16) * 1.4 : 0));
    const cx = ax + Math.sin(t * 1.8) * lean;
    for (let x = Math.floor(cx - hw - 1); x <= Math.ceil(cx + hw + 1); x++) {
      const dx = (x - cx) / hw;
      if (Math.abs(dx) > 1) continue;
      const nz = Math.sqrt(Math.max(0, 1 - dx * dx));
      const lit = clamp(-dx * 0.58 + nz * 0.56 + 0.12 - t * 0.18, 0, 1);
      const rgb = pickRamp(TRUNK_RAMP, lit, bayer(x, y));
      const o = (y * w + x) * 4;
      data[o] = rgb[0];
      data[o + 1] = rgb[1];
      data[o + 2] = rgb[2];
      data[o + 3] = 255;
    }
  }

  addTintedOutline(img, [19, 12, 16], 235);
  ctx.putImageData(img, 0, 0);
  return { canvas, ax, ay };
}

function makePineTree(scale: number, variant: number): MultiTierTree {
  const rot = variant * 1.9;
  const ring = (count: number, dist: number, rx: number, ry: number, lift: number): Puff[] => {
    const out: Puff[] = [];
    for (let i = 0; i < count; i++) {
      const a = rot + (i / count) * Math.PI * 2;
      out.push({
        ox: Math.cos(a) * dist * scale,
        oy: Math.sin(a) * dist * scale * SQUASH_Y,
        rx: rx * scale,
        ry: ry * scale * SQUASH_Y,
        lift,
      });
    }
    return out;
  };
  const ink: RGB = [10, 21, 28];
  const sz = Math.ceil(74 * scale);
  return {
    trunk: bakeTrunk(Math.round(18 * scale), 3.6 * scale, (variant - 1) * 1.6),
    low: bakeFoliageCluster(
      sz,
      Math.round(16 * scale),
      [
        ...ring(6, 13.5, 13, 12, -1),
        { ox: 0, oy: 0, rx: 16 * scale, ry: 15 * scale * SQUASH_Y, lift: 0 },
      ],
      PINE_RAMP.slice(0, 4),
      ink
    ),
    mid: bakeFoliageCluster(
      sz,
      Math.round(25 * scale),
      [
        ...ring(5, 9.6, 12, 11, 2),
        { ox: -2 * scale, oy: -1 * scale, rx: 14 * scale, ry: 13 * scale * SQUASH_Y, lift: 3 },
      ],
      PINE_RAMP.slice(1, 5),
      ink
    ),
    top: bakeFoliageCluster(
      sz,
      Math.round(33 * scale),
      [
        ...ring(3, 5.2, 9.5, 9, 5),
        { ox: -2 * scale, oy: -2 * scale, rx: 10.5 * scale, ry: 9.5 * scale * SQUASH_Y, lift: 6 },
      ],
      PINE_RAMP.slice(2),
      ink
    ),
  };
}

function makeSakuraTree(scale: number, variant: number): MultiTierTree {
  const rot = variant * 2.15 + 0.4;
  const ring = (count: number, dist: number, rx: number, ry: number, lift: number): Puff[] => {
    const out: Puff[] = [];
    for (let i = 0; i < count; i++) {
      const a = rot + (i / count) * Math.PI * 2;
      out.push({
        ox: Math.cos(a) * dist * scale,
        oy: Math.sin(a) * dist * scale * SQUASH_Y,
        rx: rx * scale,
        ry: ry * scale * SQUASH_Y,
        lift,
      });
    }
    return out;
  };
  const ink: RGB = [42, 16, 40];
  const sz = Math.ceil(78 * scale);
  return {
    trunk: bakeTrunk(Math.round(17 * scale), 3.8 * scale, (variant - 1) * 2.1),
    low: bakeFoliageCluster(
      sz,
      Math.round(16 * scale),
      [
        ...ring(6, 14.5, 13.5, 12.5, -1),
        { ox: 0, oy: 1 * scale, rx: 16 * scale, ry: 15 * scale * SQUASH_Y, lift: 0 },
      ],
      SAKURA_RAMP.slice(0, 4),
      ink
    ),
    mid: bakeFoliageCluster(
      sz,
      Math.round(25 * scale),
      [
        ...ring(5, 10.5, 12.5, 11.5, 2),
        { ox: -1.5 * scale, oy: -1.5 * scale, rx: 14.5 * scale, ry: 13 * scale * SQUASH_Y, lift: 3 },
      ],
      SAKURA_RAMP.slice(1, 5),
      ink,
      { seed: 11 + variant, color: [255, 240, 245], chance: 0.08 }
    ),
    top: bakeFoliageCluster(
      sz,
      Math.round(33 * scale),
      [
        ...ring(4, 6.2, 9.8, 8.8, 5),
        { ox: -2.2 * scale, oy: -2.2 * scale, rx: 10.8 * scale, ry: 9.8 * scale * SQUASH_Y, lift: 6 },
      ],
      SAKURA_RAMP.slice(2),
      ink,
      { seed: 37 + variant, color: [255, 249, 251], chance: 0.14 }
    ),
  };
}

function makeCypressTree(variant: number): MultiTierTree {
  const ink: RGB = [9, 20, 29];
  const ox = (variant - 1) * 0.8;
  return {
    trunk: bakeTrunk(11, 2.8, ox),
    low: bakeFoliageCluster(
      34,
      14,
      [
        { ox: 0, oy: 0, rx: 10.5, ry: 9.5, lift: 0 },
        { ox: 0, oy: -5, rx: 9.2, ry: 8.6, lift: 1 },
      ],
      CYPRESS_RAMP.slice(0, 4),
      ink
    ),
    mid: bakeFoliageCluster(
      34,
      27,
      [
        { ox, oy: 0, rx: 8.2, ry: 8.2, lift: 2 },
        { ox, oy: -6, rx: 6.5, ry: 7.4, lift: 3 },
      ],
      CYPRESS_RAMP.slice(1),
      ink
    ),
    top: bakeFoliageCluster(
      28,
      40,
      [
        { ox, oy: 2, rx: 5.0, ry: 6.8, lift: 4 },
        { ox, oy: -4, rx: 3.1, ry: 5.2, lift: 6 },
      ],
      CYPRESS_RAMP.slice(2),
      ink
    ),
  };
}

function bakeRock(rx: number, ry: number, variant: number): SpriteStamp {
  const w = Math.ceil(rx * 2 + 10);
  const h = Math.ceil(ry * 2 + 10);
  const cx = Math.floor(w / 2);
  const cy = Math.floor(h / 2);
  const [canvas, ctx, img] = makeCanvas(w, h);
  const data = img.data;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const a = Math.atan2(dy, dx);
      const facet = 1 + 0.14 * Math.cos(a * 3 + variant * 1.7) + 0.08 * Math.sin(a * 5 - variant);
      const d2 = (dx * dx + dy * dy) / (facet * facet);
      if (d2 >= 1) continue;
      const nz = Math.sqrt(1 - d2);
      // Slight chisel quantization for faceted coastal boulder look
      const fx = Math.round(dx * 3) / 3;
      const fy = Math.round(dy * 3) / 3;
      const sun = clamp(-fx * 0.56 - fy * 0.42 + nz * 0.68, 0, 1);
      const rgb = pickRamp(ROCK_RAMP, sun * 0.92 + 0.06, bayer(x, y));
      const o = (y * w + x) * 4;
      data[o] = rgb[0];
      data[o + 1] = rgb[1];
      data[o + 2] = rgb[2];
      data[o + 3] = 255;
    }
  }
  addTintedOutline(img, [24, 26, 38], 225);
  ctx.putImageData(img, 0, 0);
  return { canvas, ax: cx, ay: cy + Math.round(ry * 0.45) };
}

function bakeBollard(): SpriteStamp {
  const [canvas, ctx, img] = makeCanvas(10, 16);
  const put = (x: number, y: number, c: RGB) => {
    const o = (y * 10 + x) * 4;
    img.data[o] = c[0];
    img.data[o + 1] = c[1];
    img.data[o + 2] = c[2];
    img.data[o + 3] = 255;
  };
  for (let y = 4; y <= 13; y++) {
    const stripe = y === 7 || y === 8;
    for (let x = 2; x <= 7; x++) {
      if (y === 4 && (x === 2 || x === 7)) continue;
      if (stripe) {
        put(x, y, x <= 4 ? [232, 68, 62] : [164, 34, 42]);
      } else if (y === 4 || y === 5) {
        put(x, y, x <= 5 ? [246, 238, 222] : [196, 186, 170]);
      } else {
        put(x, y, x <= 4 ? [226, 217, 200] : [142, 138, 136]);
      }
    }
  }
  addTintedOutline(img, [18, 20, 30], 235);
  ctx.putImageData(img, 0, 0);
  return { canvas, ax: 5, ay: 13 };
}

function bakeChevron(pointRight: boolean): SpriteStamp {
  const w = 18;
  const h = 18;
  const [canvas, ctx, img] = makeCanvas(w, h);
  const put = (x: number, y: number, c: RGB) => {
    const o = (y * w + x) * 4;
    img.data[o] = c[0];
    img.data[o + 1] = c[1];
    img.data[o + 2] = c[2];
    img.data[o + 3] = 255;
  };
  // Steel stakes
  for (let y = 11; y <= 16; y++) {
    put(4, y, [56, 62, 78]);
    put(5, y, [34, 39, 52]);
    put(12, y, [56, 62, 78]);
    put(13, y, [34, 39, 52]);
  }
  // Enamel red & ivory arrow plate
  for (let y = 2; y <= 11; y++) {
    const dy = Math.abs(y - 6.5);
    for (let x = 2; x <= 15; x++) {
      const lx = pointRight ? x : 17 - x;
      const wave = (lx + dy) % 7;
      const isCream = wave >= 2.2 && wave <= 4.7 && y >= 3 && y <= 10;
      const shade = y <= 4 ? 1 : 0;
      put(
        x,
        y,
        isCream
          ? shade
            ? [255, 250, 238]
            : [232, 224, 206]
          : shade
            ? [226, 56, 54]
            : [176, 30, 38]
      );
    }
  }
  addTintedOutline(img, [16, 17, 26], 240);
  ctx.putImageData(img, 0, 0);
  return { canvas, ax: 9, ay: 16 };
}

function bakeLampPool(): HTMLCanvasElement {
  const rx = 44;
  const ry = Math.round(rx * SQUASH_Y);
  const w = rx * 2;
  const h = ry * 2;
  const [canvas, ctx, img] = makeCanvas(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dist = Math.hypot((x - rx) / rx, (y - ry) / ry);
      if (dist >= 1) continue;
      const falloff = Math.pow(1 - dist, 1.85);
      const q = clamp(Math.floor(falloff * 3.2 + bayer(x, y) * 0.92 + 0.1), 0, 3) / 3;
      if (q <= 0) continue;
      const o = (y * w + x) * 4;
      d[o] = 255;
      d[o + 1] = 204;
      d[o + 2] = 122;
      d[o + 3] = Math.round(q * 58);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function buildPropAtlas(): PropAtlas {
  return {
    stacks: new StackAtlas(),
    pineLg: [0, 1, 2].map((v) => makePineTree(1.06, v)),
    pineSm: [0, 1, 2].map((v) => makePineTree(0.76, v)),
    sakuraLg: [0, 1, 2].map((v) => makeSakuraTree(1.08, v)),
    sakuraSm: [0, 1, 2].map((v) => makeSakuraTree(0.78, v)),
    cypress: [0, 1, 2].map((v) => makeCypressTree(v)),
    bush: [0, 1, 2].map((v) =>
      bakeFoliageCluster(
        30,
        5,
        [
          { ox: -5, oy: 1, rx: 7.5, ry: 6.5, lift: 0 },
          { ox: 5, oy: 1, rx: 7.2, ry: 6.2, lift: 0 },
          { ox: 0, oy: -3, rx: 8.4, ry: 7.2, lift: 2 },
        ],
        PINE_RAMP.slice(1, 5),
        [12, 26, 30],
        {
          seed: 55 + v * 9,
          color: v === 1 ? [252, 188, 206] : [248, 224, 134],
          chance: 0.08,
        }
      )
    ),
    rockLg: [0, 1, 2].map((v) => bakeRock(14, 10, v)),
    rockSm: [0, 1, 2].map((v) => bakeRock(8.5, 6.2, v)),
    bollard: bakeBollard(),
    chevronL: bakeChevron(false),
    chevronR: bakeChevron(true),
    lampPool: bakeLampPool(),
  };
}

export function drawProp(
  ctx: CanvasRenderingContext2D,
  atlas: PropAtlas,
  prop: WorldProp,
  sx: number,
  sy: number,
  time: number
): void {
  const ix = Math.round(sx);
  const iy = Math.round(sy);
  const kind: PropKind = prop.kind;

  if (
    kind === 'pine_lg' ||
    kind === 'pine_sm' ||
    kind === 'sakura_lg' ||
    kind === 'sakura_sm' ||
    kind === 'cypress'
  ) {
    const bank =
      kind === 'pine_lg'
        ? atlas.pineLg
        : kind === 'pine_sm'
          ? atlas.pineSm
          : kind === 'sakura_lg'
            ? atlas.sakuraLg
            : kind === 'sakura_sm'
              ? atlas.sakuraSm
              : atlas.cypress;
    const tree = bank[prop.variant % bank.length];
    // A contact pixel row pins the trunk to its baked shadow and ground.
    ctx.fillStyle = 'rgba(20, 25, 38, 0.34)';
    ctx.fillRect(ix - 4, iy, 8, 1);
    ctx.fillRect(ix - 2, iy + 1, 4, 1);
    // A restrained shared breeze moves the crowns together, never shearing them off the trunk.
    const breeze = Math.sin(time * 1.15 + prop.phase + prop.x * 0.003);
    const swayTop = Math.round(breeze * 0.72);
    ctx.drawImage(tree.trunk.canvas, ix - tree.trunk.ax, iy - tree.trunk.ay);
    ctx.drawImage(tree.low.canvas, ix - tree.low.ax, iy - tree.low.ay);
    ctx.drawImage(tree.mid.canvas, ix - tree.mid.ax + swayTop, iy - tree.mid.ay);
    ctx.drawImage(tree.top.canvas, ix - tree.top.ax + swayTop, iy - tree.top.ay);
    return;
  }

  if (kind === 'bush') {
    const s = atlas.bush[prop.variant % atlas.bush.length];
    ctx.fillStyle = 'rgba(20, 25, 38, 0.3)';
    ctx.fillRect(ix - 3, iy, 6, 1);
    ctx.drawImage(s.canvas, ix - s.ax, iy - s.ay);
    return;
  }
  if (kind === 'rock_lg') {
    const s = atlas.rockLg[prop.variant % atlas.rockLg.length];
    ctx.fillStyle = 'rgba(20, 25, 38, 0.32)';
    ctx.fillRect(ix - 6, iy, 12, 1);
    ctx.fillRect(ix - 3, iy + 1, 6, 1);
    ctx.drawImage(s.canvas, ix - s.ax, iy - s.ay);
    return;
  }
  if (kind === 'rock_sm') {
    const s = atlas.rockSm[prop.variant % atlas.rockSm.length];
    ctx.fillStyle = 'rgba(20, 25, 38, 0.3)';
    ctx.fillRect(ix - 3, iy, 6, 1);
    ctx.drawImage(s.canvas, ix - s.ax, iy - s.ay);
    return;
  }
  if (kind === 'bollard') {
    ctx.fillStyle = 'rgba(20, 25, 38, 0.3)';
    ctx.fillRect(ix - 3, iy, 6, 1);
    ctx.drawImage(atlas.bollard.canvas, ix - atlas.bollard.ax, iy - atlas.bollard.ay);
    return;
  }
  if (kind === 'chevron') {
    const s = prop.variant === 1 ? atlas.chevronR : atlas.chevronL;
    ctx.drawImage(s.canvas, ix - s.ax, iy - s.ay);
    return;
  }

  if (kind !== 'lamp') {
    atlas.stacks.prop(ctx, prop, ix, iy);
    return;
  }

  // Cached street lamp stamp: 1 drawImage instead of ~55 fillRects per visible lamp.
  const stamp = getLampStamp(prop.dirX, prop.dirY);
  ctx.drawImage(stamp.canvas, ix - stamp.ax, iy - stamp.ay);
}

const lampStampCache = new Map<number, SpriteStamp>();
function getLampStamp(dirX: number, dirY: number): SpriteStamp {
  const poleH = 38;
  const armLen = 22;
  const adx = Math.round(dirX * armLen);
  const ady = Math.round(dirY * armLen * SQUASH_Y);
  const key = ((adx + 64) << 8) | (ady + 64);
  const hit = lampStampCache.get(key);
  if (hit) return hit;

  const minX = Math.min(-4, adx - 6);
  const maxX = Math.max(4, adx + 6);
  const minY = Math.min(-poleH - 5, -poleH + ady - 6);
  const maxY = 2;
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const ax = -minX;
  const ay = -minY;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d')!;
  const armEndX = ax + adx;
  const armEndY = ay - poleH + ady;

  c.fillStyle = '#141926';
  c.fillRect(ax - 3, ay - 5, 6, 6);
  c.fillStyle = '#47526c';
  c.fillRect(ax - 2, ay - 5, 2, 5);
  c.fillStyle = '#171d2c';
  c.fillRect(ax - 1, ay - poleH, 3, poleH);
  c.fillStyle = '#5c6985';
  c.fillRect(ax - 1, ay - poleH, 1, poleH - 1);

  const steps = Math.max(Math.abs(adx), Math.abs(ady), 1);
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const px = Math.round(ax + adx * t);
    const arc = Math.round(Math.sin(t * Math.PI) * 3.2);
    const py = Math.round(ay - poleH + ady * t - arc);
    c.fillStyle = '#252d42';
    c.fillRect(px, py, 2, 2);
    c.fillStyle = '#7382a3';
    c.fillRect(px, py, 1, 1);
  }

  c.fillStyle = '#202638';
  c.fillRect(armEndX - 3, armEndY - 2, 7, 3);
  c.fillStyle = 'rgba(255, 206, 120, 0.28)';
  c.fillRect(armEndX - 5, armEndY, 11, 5);
  c.fillStyle = '#ffcb6b';
  c.fillRect(armEndX - 2, armEndY + 1, 5, 2);
  c.fillStyle = '#fff9df';
  c.fillRect(armEndX - 1, armEndY + 1, 3, 1);

  const stamp = { canvas, ax, ay };
  lampStampCache.set(key, stamp);
  return stamp;
}

let cachedPillar: SpriteStamp | null = null;
function getGantryPillar(): SpriteStamp {
  if (cachedPillar) return cachedPillar;
  const height = 56;
  const canvas = document.createElement('canvas');
  canvas.width = 14;
  canvas.height = height + 4;
  const c = canvas.getContext('2d')!;
  const sx = 7;
  const sy = height;

  c.fillStyle = '#181c28';
  c.fillRect(sx - 6, sy - 6, 12, 9);
  c.fillStyle = '#e5dcc9';
  c.fillRect(sx - 5, sy - 5, 10, 4);
  c.fillStyle = '#cc323a';
  c.fillRect(sx - 5, sy - 1, 10, 2);
  c.fillStyle = '#a39a8b';
  c.fillRect(sx + 1, sy - 5, 4, 4);

  c.fillStyle = '#131724';
  c.fillRect(sx - 4, sy - height, 8, height - 5);
  c.fillStyle = '#4e5872';
  c.fillRect(sx - 3, sy - height, 2, height - 5);
  c.fillStyle = '#30384e';
  c.fillRect(sx + 1, sy - height, 2, height - 5);

  // Local-space rung index prevents red accents from flickering as the camera scrolls.
  for (let i = 0, ry = 4; ry < height - 6; i++, ry += 7) {
    c.fillStyle = '#73809e';
    c.fillRect(sx - 3, ry, 6, 1);
    if ((i & 1) === 0) {
      c.fillStyle = '#d9383c';
      c.fillRect(sx - 1, ry + 2, 2, 2);
    }
  }
  cachedPillar = { canvas, ax: sx, ay: sy };
  return cachedPillar;
}

// Draw twin vertical steel truss towers supporting the grand checkered start/finish gantry
export function drawGantryPillars(
  ctx: CanvasRenderingContext2D,
  gantry: StartGantry,
  originGX: number,
  originGY: number
): void {
  const vw = ctx.canvas.width;
  const vh = ctx.canvas.height;
  const pillar = getGantryPillar();
  for (const side of [-1, 1] as const) {
    const sx = Math.round(gantry.x + gantry.nx * side * gantry.halfSpan) - originGX;
    const sy = Math.round((gantry.y + gantry.ny * side * gantry.halfSpan) * SQUASH_Y) - originGY;
    if (sx < -12 || sx > vw + 12 || sy < -6 || sy > vh + 64) continue;
    ctx.drawImage(pillar.canvas, sx - pillar.ax, sy - pillar.ay);
  }
}

let cachedBeamSpan = -1;
let cachedBeam: HTMLCanvasElement | null = null;
function getGantryBeam(span: number): HTMLCanvasElement {
  if (cachedBeam && cachedBeamSpan === span) return cachedBeam;
  const beamH = 14;
  const canvas = document.createElement('canvas');
  canvas.width = span + 2;
  canvas.height = beamH + 5;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#0e111b';
  c.fillRect(0, 0, span + 2, beamH + 2);
  c.fillStyle = '#5c6885';
  c.fillRect(1, 1, span, 2);
  c.fillStyle = '#202638';
  c.fillRect(1, 1 + beamH - 2, span, 2);
  c.fillStyle = '#d9353c';
  c.fillRect(1, 3, span, 2);
  c.fillStyle = '#9e1f2d';
  c.fillRect(1, 1 + beamH - 4, span, 2);

  const cell = 6;
  for (let x = 0; x < span; x += cell) {
    const cw = Math.min(cell, span - x);
    const a = ((x / cell) & 1) === 0;
    c.fillStyle = a ? '#f6efe0' : '#1b2030';
    c.fillRect(1 + x, 5, cw, 3);
    c.fillStyle = a ? '#1b2030' : '#dfd5c1';
    c.fillRect(1 + x, 8, cw, 3);
  }
  const lampCount = 5;
  for (let i = 0; i < lampCount; i++) {
    const px = 1 + Math.round(((i + 0.5) / lampCount) * span);
    c.fillStyle = '#181e2d';
    c.fillRect(px - 3, 1 + beamH, 6, 3);
    c.fillStyle = '#fff5cf';
    c.fillRect(px - 2, 2 + beamH, 4, 2);
  }
  cachedBeamSpan = span;
  cachedBeam = canvas;
  return canvas;
}

// Draw elevated overhead checkered racing bridge beam soaring crisply ABOVE the car!
export function drawGantryOverhead(
  ctx: CanvasRenderingContext2D,
  gantry: StartGantry,
  originGX: number,
  originGY: number,
  halfVW: number,
  halfVH: number,
  time: number
): void {
  const height = 56;
  const beamH = 14;
  const lx = Math.round(gantry.x - gantry.nx * (gantry.halfSpan + 5)) - originGX;
  const ly = Math.round((gantry.y - gantry.ny * (gantry.halfSpan + 5)) * SQUASH_Y) - originGY;
  const rx = Math.round(gantry.x + gantry.nx * (gantry.halfSpan + 5)) - originGX;
  const ry = Math.round((gantry.y + gantry.ny * (gantry.halfSpan + 5)) * SQUASH_Y) - originGY;

  const minX = Math.min(lx, rx);
  const maxX = Math.max(lx, rx);
  const span = Math.max(1, maxX - minX);
  const baseY = Math.round((ly + ry) * 0.5) - height;

  if (maxX < -20 || minX > halfVW * 2 + 20 || baseY > halfVH * 2 + 20 || baseY + beamH + 14 < -20) {
    return;
  }

  ctx.drawImage(getGantryBeam(span), minX - 1, baseY - 1);

  // Pulsing warm amber floodlamp glow in one batched fill.
  const pulse = 0.86 + 0.14 * Math.sin(time * 2.6);
  ctx.fillStyle = `rgba(255, 212, 130, ${(0.34 * pulse).toFixed(2)})`;
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const px = Math.round(minX + ((i + 0.5) / 5) * span);
    ctx.rect(px - 5, baseY + beamH + 1, 10, 4);
  }
  ctx.fill();
}
