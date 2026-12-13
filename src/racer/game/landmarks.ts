// @ts-nocheck -- imported game code, written for looser TypeScript settings
import { BAYER_4X4 } from '../data/palettes';
import { BRIDGE, TUNNEL } from './roads';
import { SQUASH_Y, hash2, type StartGantry } from './track';
import { smoothstep, tunnelLight } from './surfaces';
import { Stack, red, shade, steel } from './stacks';
import type { SpriteStamp } from './props';

const wallStone = [
  0x0e111e, 0x181b29, 0x242737, 0x323343, 0x403d4d,
  0x544c58, 0x6b5e63, 0x897675, 0xad9584, 0xd1b79c,
] as const;
const wallMortar = 0x090c16;
const wallSoot = 0x101725;
const wallMoss = [0x142c2a, 0x214137, 0x315943, 0x4a704c] as const;
const wallPipe = [0x1a1c28, 0x303345, 0x596176, 0x8d99a8] as const;
const wallAmber = 0xffd06e;
const wallCyan = 0x87f3ec;

interface TunnelWallSprite extends SpriteStamp {
  lamps: { offset: number; cool: boolean }[];
}

// ImageData Uint32 views are little-endian ABGR; convert 0xRRGGBB + alpha cleanly.
function packAbgr(rgb: number, alpha = 255): number {
  return ((alpha << 24) | ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff)) >>> 0;
}

function wallPixel(bins: Uint32Array, width: number, v: number, y: number, side: number, color: number) {
  if (!color) return;
  const x = side > 0 ? v : width - 1 - v;
  if (x < 0 || x >= width || y < 0) return;
  bins[y * width + x] = packAbgr(color);
}

function tunnelWall(side: number): TunnelWallSprite {
  const width = 34;
  const pad = 10;
  const length = Math.ceil((TUNNEL.south - TUNNEL.north) * SQUASH_Y);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = length + pad * 2;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(canvas.width, canvas.height);
  const bins = new Uint32Array(image.data.buffer);
  const lamps: TunnelWallSprite['lamps'] = [];
  const pipeV = 24;
  const sconceOffset = side > 0 ? 36 : 19;

  for (let oy = 0; oy < length; oy++) {
    const y = oy + pad;
    const worldY = TUNNEL.north + oy / SQUASH_Y;
    const section = (oy + (side > 0 ? 31 : 0)) % 148;
    const service = (oy + (side > 0 ? 63 : 0)) % 296;
    const rib = oy % 74;
    // Wall courses are laid in the world's vertical axis, with staggered joints.
    const course = Math.floor((oy + (side > 0 ? 4 : 0)) / 7);
    const brickOffset = (course & 1) * 9;

    for (let v = 0; v < width; v++) {
      // Ragged outer edge blends the wall into the rock/grass instead of ending
      // on a hard, floating rectangle.
      if (v >= 27) {
        const ragged = 27 + (hash2(Math.floor(oy / 3), v + side * 13) > 0.47 ? 4 : 1);
        if (v > ragged) continue;
      }

      let color = 0;
      const brick = hash2(Math.floor((oy + brickOffset) / 18), v + (side > 0 ? 17 : 5));
      const joint = (oy + brickOffset) % 18 < 1 || (v - 5) % 6 === 0;
      const wallTone =
        0.29 + (v - 5) * 0.007 + (brick - 0.5) * 0.16 +
        (side > 0 ? 0.018 : -0.018);

      if (v === 0) {
        color = 0x0b0e18;
      } else if (v <= 3) {
        // Polished stone coping along the traffic side.
        const curbJoint = worldY % 31 < 1.4;
        color = curbJoint ? wallMortar : shade(wallStone, v === 1 ? 0.83 : v === 2 ? 0.65 : 0.48, v, oy);
        if (v === 1 && worldY % 31 > 27) color = wallAmber;
        // Reflective base studs catch the headlights at night.
        if (v === 2 && oy % 37 === 0) color = wallAmber;
        if (v === 2 && oy % 37 === 1) color = 0xfff4c8;
      } else if (v === 4) {
        color = wallMortar;
      } else if (v <= 23) {
        color = shade(wallStone, wallTone + 0.06, v, oy);
        if ((oy + brickOffset) % 18 === 2) color = shade(wallStone, Math.min(0.95, wallTone + 0.22), v, oy);
        if (joint) color = wallMortar;
        // Chiseled edge catches a thin highlight.
        if (v === 5 && !joint) color = shade(wallStone, 0.64, v, oy);
        if (v >= 19 && brick > 0.62) {
          color = shade(wallMoss, 0.22 + brick * 0.3, v, oy);
        }
        if (hash2(v + side * 11, Math.floor(oy / 4)) > 0.974) color = wallMortar;
        if (v >= 18 && hash2(v + 3, Math.floor(oy / 14)) > 0.78) color = wallSoot;
      } else {
        color = shade(wallStone, 0.16 + (brick - 0.5) * 0.12, v, oy);
      }

      // Continuous pair of cables/water pipes along the outer half.
      if (v === pipeV || v === pipeV + 1) {
        color = shade(wallPipe, v === pipeV ? 0.76 : 0.31, v, oy);
      } else if (v === pipeV + 2 && oy % 27 < 3) {
        color = wallPipe[1];
      }

      // Recessed service alcoves, vent grilles and cabinet doors.
      if (v >= 8 && v <= 20 && section >= 25 && section <= 84) {
        const frame = v === 8 || v === 20 || section === 25 || section === 84;
        if (frame) color = shade(wallStone, 0.62 + (v === 8 ? 0.15 : 0), v, oy);
        else if (v <= 10 || v >= 18) color = wallMortar;
        else if (section >= 34 && section <= 72) {
          const slat = (section - 34) % 8 < 2;
          color = slat ? wallPipe[2] : 0x131725;
          if (v >= 12 && v <= 16 && section >= 42 && section <= 64) {
            color = slat ? wallPipe[1] : 0x090c14;
          }
        } else color = 0x161b28;
      }

      // Emergency cupboard every second opening, with a tiny hot line above.
      if (v >= 10 && v <= 18 && service >= 98 && service <= 140) {
        const doorFrame = v === 10 || v === 18 || service === 98 || service === 140;
        const handle = v === 16 && service > 118 && service < 122;
        color = doorFrame ? wallStone[7] : handle ? wallAmber : service % 11 < 2 ? 0x283326 : 0x1c2b27;
        if (service < 102) color = wallStone[4];
      }

      // Structural ribs stand proud of the masonry every few metres.
      if (rib < 5 && v >= 4 && v <= 24) {
        color = rib === 0 ? 0x0d101a : rib === 1 ? wallStone[6] : wallStone[4];
        if (v === 5 || v === 24) color = wallStone[5];
      }

      // Damp streaks and mineral blooms, kept away from the clean road edge.
      if (v > 13 && hash2(v + side * 3, Math.floor(oy / 11)) > 0.79) {
        color = shade(wallMoss, 0.12 + hash2(v, oy) * 0.26, v, oy);
      }

      // Section plaques every 37 metres: brass numerals on a dark enamel tag.
      const plaquePhase = (oy + (side > 0 ? 55 : 0)) % 148;
      if (plaquePhase > 107 && plaquePhase < 117 && v >= 10 && v <= 16) {
        const frame = plaquePhase === 108 || plaquePhase === 116 || v === 10 || v === 16;
        const digit = Math.floor((oy + (side > 0 ? 55 : 0)) / 148) % 6;
        const glyph = ['.#.', '##.', '.#.', '.#.', '###'][(plaquePhase - 110) % 5] ?? '.#.';
        const glyphBit = v >= 12 && v <= 14 && glyph[v - 12] === '#';
        color = frame ? 0x846d40 : glyphBit ? 0xf1c46e : digit === 0 ? 0x1a1a26 : 0x121521;
      }

      // Warm wash from the nearest sconce, baked across the masonry.
      const nearLamp = Math.min(
        Math.abs(oy - sconceOffset) % 46,
        46 - (Math.abs(oy - sconceOffset) % 46),
      );
      if (v >= 4 && nearLamp < 21) {
        const glow = (1 - nearLamp / 21) ** 2 * (1 - (v - 4) / 24) * 0.42;
        const r = Math.round((((color >> 16) & 255) * (1 - glow)) + 255 * glow);
        const g = Math.round((((color >> 8) & 255) * (1 - glow)) + 191 * glow);
        const b = Math.round(((color & 255) * (1 - glow)) + 100 * glow);
        color = (r << 16) | (g << 8) | b;
      }
      wallPixel(bins, width, v, y, side, color);
    }

    // Lantern brackets on the road-facing coping. The actual halo is drawn
    // separately so it can flicker and spill over the tarmac.
    if (oy >= 8 && (oy - sconceOffset) % 46 === 0) {
      const cool = lamps.length % 5 === 2;
      for (let v = 1; v <= 5; v++) {
        const bracket = v === 5 ? wallPipe[1] : v === 4 ? 0x2a2530 : 0x10131f;
        wallPixel(bins, width, v, y, side, bracket);
        wallPixel(bins, width, v, y - 1, side, v >= 4 ? 0x1b1b27 : 0);
        wallPixel(bins, width, v, y + 1, side, 0x151724);
      }
      wallPixel(bins, width, 2, y, side, wallPipe[3]);
      wallPixel(bins, width, 3, y, side, cool ? wallCyan : wallAmber);
      wallPixel(bins, width, 3, y + 1, side, cool ? 0xbafff4 : 0xfff2bb);
      lamps.push({ offset: y + 1, cool });
    }
  }

  ctx.putImageData(image, 0, 0);
  return { canvas, ax: side > 0 ? 0 : width - 1, ay: pad, lamps };
}

const earth = [0x1c1a26, 0x2a2530, 0x3a3034, 0x4b3c3b, 0x5f4a3e, 0x765b46] as const;
const bermStone = [0x30303f, 0x454455, 0x5c5969, 0x797284, 0x9a8f8f] as const;
const bermGrass = [0x1b3a31, 0x27503b, 0x376647, 0x4c7c52, 0x6b9260] as const;

// A cut-and-cover tunnel sits in an embankment, not on a lawn. Baking the berm
// once keeps the wall welded to the terrain while the exterior stays daylight.
function tunnelBerm(side: number): SpriteStamp {
  const width = 58;
  const pad = 10;
  const length = Math.ceil((TUNNEL.south - TUNNEL.north) * SQUASH_Y);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = length + pad * 2;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(canvas.width, canvas.height);
  const bins = new Uint32Array(image.data.buffer);
  const put = (v: number, y: number, color: number) => {
    if (!color || y < 0 || y >= canvas.height || v < 0 || v >= width) return;
    const x = side > 0 ? v : width - 1 - v;
    bins[y * width + x] = packAbgr(color);
  };

  // Broad, overlapping boulders break the silhouette; fines and grass soften it.
  const boulders: { v: number; oy: number; r: number }[] = [];
  for (let b = 0; b < 34; b++) {
    const by = Math.floor(hash2(b + side * 5, 4) * length);
    boulders.push({
      v: 14 + Math.floor(hash2(b, side * 8 + 1) * 25),
      oy: by,
      r: 3.5 + hash2(b + 7, side * 3) * 4.5,
    });
  }

  for (let oy = 0; oy < length; oy++) {
    const y = oy + pad;
    const edgeNoise = (hash2(Math.floor(oy / 7), side * 15) - 0.5) * 9
      + (hash2(Math.floor(oy / 19), side * 6 + 2) - 0.5) * 11;
    const reach = Math.max(9, Math.min(width - 2, 38 + edgeNoise));
    const boulderRow = boulders.filter(b => Math.abs(b.oy - oy) < b.r * 1.7);

    for (let v = 5; v < reach; v++) {
      const grain = hash2(v + side * 21, Math.floor(oy / 3));
      const fine = hash2(v * 3 + side, oy * 2);
      const dither = BAYER_4X4[(oy & 3) * 4 + (v & 3)] + 0.5;
      const crest = reach - v;
      // Ambient occlusion at the wall foot, warm sun on the crown.
      const height = Math.min(1, (v - 5) / Math.max(4, reach - 8));
      let color = shade(earth, 0.1 + height * 0.17 + (grain - 0.5) * 0.18 + fine * 0.08, v, oy);

      // Horizontal strata catch the low sun.
      if (Math.floor(oy / 9 + v * 0.16) % 4 === 0) color = shade(earth, 0.34 + height * 0.14, v, oy);

      // Embedded boulders.
      for (const b of boulderRow) {
        const d = Math.hypot((v - b.v) * 0.75, oy - b.oy);
        if (d > b.r) continue;
        const lift = Math.sqrt(1 - (d / b.r) ** 2);
        color = shade(bermStone, 0.2 + lift * 0.5 - (v - b.v) * 0.01 - grain * 0.1, v, oy);
        if (lift > 0.55 && fine > 0.82) color = shade(bermGrass, 0.3 + grain * 0.2, v, oy);
        break;
      }

      // Scree spills out toward the verge.
      if (crest < 4 && fine > 0.44) color = shade(bermStone, 0.2 + fine * 0.3, v, oy);

      // Thick, uneven grass lip with dangling roots at the very edge.
      const fringe = reach - v < 2.4 + dither * 2.6 && grain > 0.2;
      if (fringe) color = shade(bermGrass, 0.28 + height * 0.34 + fine * 0.2, v, oy);
      if (v > reach - 2 && dither > 0.55 && grain > 0.4) color = 0x55663f;

      // Occasional roots and dark crevices cut downward into the wall.
      if (v < 11 && fine > 0.93) color = 0x120f18;
      put(v, y, color);
    }
  }
  ctx.putImageData(image, 0, 0);
  return { canvas, ax: side > 0 ? 0 : width - 1, ay: pad };
}

function lampHalo(cool: boolean): SpriteStamp {
  const width = 30;
  const height = 19;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(width, height);
  const bins = new Uint32Array(image.data.buffer);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = (x - width / 2 + 4) / (width / 2);
      const v = (y - height / 2) / (height / 2);
      const radius = u * u + v * v;
      if (radius >= 1) continue;
      const dither = BAYER_4X4[(y & 3) * 4 + (x & 3)] + 0.5;
      const density = Math.pow(1 - radius, 2.2) * 0.82;
      if (density <= dither * 0.82) continue;
      const band = density > 0.46 ? 0x48 : density > 0.22 ? 0x32 : 0x1e;
      bins[y * width + x] = packAbgr(cool ? 0x79e9df : 0xffc66e, band);
    }
  }
  ctx.putImageData(image, 0, 0);
  return { canvas, ax: width / 2 - 4, ay: height / 2 };
}

function stamp(ctx: CanvasRenderingContext2D, sprite: SpriteStamp, x: number, y: number) {
  ctx.drawImage(sprite.canvas, x - sprite.ax, y - sprite.ay);
}

const ink = 0x111525;
const brass = 0xffba54;
const lamp = 0xfff5ac;

// The moored sailing boats are small enough to cache with the gantries.
function sloop(side: number) {
  const m = new Stack(54, 68, 27, 51);
  const sail = [0x354d70, 0x6c8dac, 0xbcdbe3, 0xfff0c9, 0xfff9e5];
  for (let z = 0; z < 7; z++) {
    for (let u = -18; u <= 21; u++) {
      const r = Math.round((5.8 + z * 0.44) * (1 - (u / 22) ** 2));
      for (let v = -r; v <= r; v++) {
        const x = side * u;
        const y = v - u * side * 0.19;
        const hull = z === 2 ? red[4] : z < 3 ? steel[1] : sail[2];
        const deck = Math.abs(v) < r - 2 ? (u % 4 === 0 ? 0x965334 : 0xd1894e) : sail[3];
        m.put(x, y, z, z === 6 ? deck : hull);
      }
    }
  }
  for (let z = 7; z <= 42; z++) {
    m.put(0, 0, z, steel[0]);
    m.put(1, 0, z, sail[2]);
    if (z < 10 || z > 38) continue;
    const t = (38 - z) / 28;
    for (let i = -Math.round(16 * t); i <= Math.round(14 * t - 2); i++) {
      if (Math.abs(i) < 2) continue;
      const x = side * i;
      const y = Math.round(-x * 0.22 + Math.sin(i * 0.19) * 2);
      const stripe = i < 0 && (z === 15 || z === 16 || z === 20);
      m.put(x, y, z, stripe ? red[4] : shade(sail, i < 0 ? 0.9 - x / 55 : 0.56, x, y - z));
    }
  }
  for (let i = 0; i <= 8; i++) m.box(i, 0, i > 4 ? 42 : 41, 0, i > 4 ? 0 : 1, red[4]);
  return m.finish(0x103350);
}

const MOORINGS = [
  [-292, -18, 0], [-188, -1490, 1], [218, -1784, 0], [-270, -2050, 0],
  [954, -1610, 1], [2730, 702, 0], [-358, -3180, 0],
];

function bridgeTower() {
  const m = new Stack(212, 106, 106, 91);
  for (let z = 0; z <= 82; z++) {
    for (const side of [-1, 1]) {
      const x = side * 89;
      const footing = z < 8;
      const r = footing ? 11 : z > 78 ? 9 : 7;
      m.box(x, 0, z, r, r, footing ? steel[z < 5 ? 2 : 4] : red[2]);
      for (let i = -r; i <= r; i++) {
        const shade = i < -r + 3 ? 5 : i < 0 ? 3 : i < r - 2 ? 2 : 1;
        const color = footing ? steel[shade] : red[shade];
        m.put(x + i, r, z, z % 13 < 2 ? red[1] : color);
      }
      if (!footing && z % 13 === 3) m.box(x - 4, 7, z, 1, 1, brass);
      if (z > 35 && z < 60) m.box(side * (87 - (z - 35)), 0, z, 2, 2, red[2]);
      if (z === 82) {
        m.box(x, 0, z, 8, 8, red[4]);
        m.box(x, 0, z, 3, 3, red[1]);
        m.box(x, 0, z + 1, 1, 1, lamp);
      }
    }
    if (z >= 59 && z <= 76) {
      if (z < 62 || z > 72) {
        m.box(0, 0, z, 84, 3, z === 76 ? red[4] : red[1]);
        m.box(0, 2, z, 83, 1, z === 76 ? red[5] : red[3]);
      } else {
        for (let i = -80; i < 80; i += 20) {
          m.box(i + z - 62, 0, z, 1, 1, red[3]);
          m.box(i + 82 - z, 0, z, 1, 1, red[2]);
        }
      }
    }
  }
  for (let x = -66; x <= 66; x += 22) m.box(x, 1, 57, 2, 1, lamp);
  return m.finish();
}

function makeCables(side: number) {
  const c = document.createElement('canvas');
  c.width = 70;
  const span = Math.round((BRIDGE.south - BRIDGE.north) * SQUASH_Y);
  c.height = span + 80;
  const ctx = c.getContext('2d')!;
  const anchor = side > 0 ? 7 : 63;
  const high = Math.round((BRIDGE.towers[0] - BRIDGE.north) * SQUASH_Y);
  const low = Math.round((BRIDGE.towers[1] - BRIDGE.north) * SQUASH_Y);
  const profile = (i: number) => {
    const end = i < high || i > low;
    const u = i < high ? i / high : i > low ? (span - i) / (span - low) : 2 * (i - high) / (low - high) - 1;
    const h = end ? 5 + 75 * u * u : 13 + 67 * u * u;
    const x = end ? u * (5 + 28 * (1 - u)) : 5 + 43 * (1 - u * u);
    return { x: Math.round(anchor + side * x), y: 80 + i - Math.round(h) };
  };
  // Hangers lie behind the curved load cables.
  for (let i = 0; i <= span; i += 21) {
    const p = profile(i);
    const len = Math.max(1, i + 80 - p.y, Math.abs(p.x - anchor));
    ctx.fillStyle = '#542134';
    for (let j = 0; j <= len; j++) {
      const t = j / len;
      ctx.fillRect(Math.round(anchor + t * (p.x - anchor)), Math.round(i + 80 + t * (p.y - i - 80)), 2, 2);
    }
  }
  for (let i = 0; i < span; i++) {
    const p = profile(i);
    ctx.fillStyle = '#29172a';
    ctx.fillRect(p.x - 2, p.y - 1, 6, 3);
    ctx.fillStyle = i % 21 < 3 ? '#903038' : '#c1392a';
    ctx.fillRect(p.x - 1, p.y - 1, 4, 2);
    ctx.fillStyle = '#ff9b54';
    ctx.fillRect(p.x - 1, p.y - 1, 1, 2);
  }
  return { canvas: c, ax: anchor, ay: 80 };
}

function maplePortal(span: number) {
  const m = new Stack(302, 106, 151, 92);
  for (let z = 0; z <= 65; z++) {
    for (const side of [-1, 1]) {
      const r = z < 7 ? 9 : 6;
      const x = side * span;
      for (let u = -r; u <= r; u++) {
        const v = Math.round(Math.sqrt(r * r - u * u));
        const c = z < 7 ? steel[2] : z < 12 || z > 59 ? ink : red[u < -2 ? 5 : u <= 0 ? 4 : 2];
        for (let j = -v; j <= v; j++) m.put(x + u, j, z, z % 24 === 0 ? brass : c);
      }
    }
    if (z === 45 || z === 46 || z === 47) m.box(0, 0, z, span + 12, 2, red[z - 43]);
    if (z === 59 || z === 60) m.box(0, 0, z, span + 24, 4, red[3]);
    if (z > 45) m.box(0, 0, z, 9, 4, red[1]);
  }
  for (let x = -span - 28; x <= span + 28; x++) {
    const lift = Math.round(11 * Math.pow(Math.abs(x) / (span + 28), 5));
    for (let z = 0; z <= 10; z++) {
      const color = z === 0 ? brass : z < 3 ? red[1] : steel[Math.abs(x) % 5 === 0 ? 3 : 2];
      m.box(x, 0, z + lift + 64, 0, Math.max(1, 8 - z), z === 10 ? steel[4] : color);
    }
  }
  for (let i = -3; i <= 3; i++) {
    if (!i) continue;
    for (let z = 31; z < 46; z++) {
      const r = z < 34 || z > 41 ? 1 : z === 34 || z === 41 ? 3 : 4;
      m.box(i * 30, 0, z, r, 2, r === 1 ? ink : z % 3 === 1 ? red[3] : red[4]);
      if (r > 1) m.box(i * 30 - 1, 2, z, 1, 0, brass);
    }
  }
  const result = m.finish();
  const ctx = result.canvas.getContext('2d')!;
  ctx.fillStyle = '#232032';
  ctx.fillRect(m.ax - 8, m.ay - 61, 17, 18);
  ctx.strokeStyle = '#f1b850';
  ctx.strokeRect(m.ax - 8.5, m.ay - 61.5, 18, 19);
  ctx.fillStyle = '#f9b847';
  const leaf = [
    '......#......', '.....###.....', '...#.###.#...', '...#######...',
    '#..#######..#', '.###########.', '..#########..', '.###########.',
    '....#####....', '...##.#.##...', '......#......', '......#......',
  ];
  leaf.forEach((line, y) => {
    for (let x = 0; x < line.length; x++) {
      if (line[x] === '#') ctx.fillRect(m.ax + x - 6, m.ay - 58 + y, 1, 1);
    }
  });
  return result;
}

const portalStone = [
  0x171927, 0x262839, 0x3a3b50, 0x525168, 0x6e6a7e,
  0x8f877f, 0xb3a48f, 0xd6c3a5, 0xefe1c4,
] as const;

function tunnelPortal() {
  const m = new Stack(192, 96, 96, 78);
  const inner = 57;
  for (let x = -94; x <= 94; x++) {
    const dist = Math.abs(x);
    const arc = Math.round(42 * Math.sqrt(Math.max(0, 1 - (x / inner) ** 2)));
    const ringDepth = 11;
    for (let z = 0; z < 62; z++) {
      if (dist < inner && z < arc) continue;
      const grain = hash2(Math.floor(x / 5), Math.floor(z / 4));
      let color: number;
      const inRing = z >= arc && z < arc + ringDepth && dist <= inner + ringDepth;
      const ringD = inRing ? Math.hypot(dist, z + 14 - arc) : 0;
      if (dist < inner + 3 && z < arc + 2) {
        // Two-tone hazard band tucked into the shadowed opening.
        color = (Math.floor((x + z) / 5) & 1) ? 0xd08a2b : 0x1a1822;
      } else if (inRing) {
        const angle = Math.atan2(z + 14 - arc, Math.max(1, dist));
        const joint = angle * 13 / Math.PI;
        if (Math.abs(joint - Math.round(joint)) < 0.18) color = 0x1b1a25;
        else {
          const index = Math.round(joint);
          color = shade(portalStone, 0.6 + (index & 1) * 0.11 + (1 - ringD / ringDepth) * 0.1 - grain * 0.08, x, z);
          if (z === arc + ringDepth - 1) color = 0x201f2b;
        }
      } else if (dist > inner + ringDepth - 1 && z < arc + 4) {
        color = shade(portalStone, 0.24 + grain * 0.08, x, z);
      } else if (z > 56) {
        // Projecting stone cornice: lit face, deep shadow, brass top line.
        color = z === 61 ? 0x9d9387 : z === 60 ? 0x82796f : z === 59 ? 0x625d61 : z === 58 ? 0x373646 : 0x565360;
        if (z === 61 && (x + 128) % 24 < 2) color = 0xc7a25a;
      } else {
        // Coursed spandrel masonry with staggered joints.
        const course = Math.floor(z / 6);
        const joint =
          z % 6 === 0 ||
          Math.abs(((x * 0.42 + 40 + (course & 1) * 6 + z * 0.6) % 13) - 6.5) < 0.7;
        color = shade(portalStone, 0.46 + (grain - 0.5) * 0.18 + (z > 50 ? 0.08 : 0), x, z);
        if (joint) color = 0x272634;
        if (dist > 76 && z < 9) color = 0x1d1b26;
      }
      // Keystone at the crown, with a brass inset.
      if (Math.abs(x) < 6 && z >= arc + 1 && z < arc + 12) {
        color = x === 0 && z < arc + 9 ? brass : shade(portalStone, 0.78, x, z);
        if (z === arc + 11) color = 0x5a554f;
      }
      // Compact clearance plaque inset in the spandrel above the keystone.
      // It stays below the cornice at z=57 so it never cuts the top profile.
      if (
        Math.abs(x) < 22 && z > 47 && z < 56 && z > arc + 5 &&
        !(Math.abs(x) < 7 && z < arc + 13)
      ) {
        const border = Math.abs(x) > 19 || z === 48 || z === 55;
        const chevron =
          Math.abs(Math.abs(x) - 7 - (z - 49) * 2.6) < 1.5 && z > 50 && z < 54;
        color = border ? 0x6f5c37 : chevron ? 0xffc45b : 0x12141e;
        if (border && z === 55 && Math.abs(x) < 19) color = 0x9c8759;
      }
      // Lamps under the cornice and beside the springing.
      if (z === 56 && dist > inner + 2 && dist < inner + 44 && dist % 15 < 4) color = lamp;
      m.box(x, 0, z, 0, 7, color);
      if (dist < inner + 1 && z < arc + 1) m.put(x, 7, z, 0x0b0c14);
    }
  }
  return m.finish(0x0b0d16);
}

function tunnelRoof() {
  const m = new Stack(163, Math.ceil((TUNNEL.south - TUNNEL.north) * SQUASH_Y) + 70, 81, 64);
  for (let y = 0; y < TUNNEL.south - TUNNEL.north; y++) {
    const rib = y % 74;
    for (let x = -70; x <= 70; x++) {
      const rim = Math.abs(x) > 61;
      const grain = hash2(x >> 1, y >> 2) - 0.5;
      let color: number;
      if (rim) color = shade(wallStone, 0.46 + grain * 0.1, x, y);
      else if (rib < 7) color = shade(wallStone, 0.5 - rib * 0.035 + grain * 0.1, x, y);
      else if (y % 37 < 2) color = wallMortar;
      else color = shade(wallStone, 0.25 + 0.08 * Math.sin(x / 28) + grain * 0.2, x, y);
      m.put(x, y, 50, color);
      // Service trough running down the crown.
      if (y % 111 > 37 && y % 111 < 65 && Math.abs(x) < 16) {
        m.put(x, y, 51, Math.abs(x) > 13 || y % 4 === 1 ? wallPipe[2] : wallPipe[0]);
      }
      if (rib < 7 && Math.abs(x) > 57) m.put(x, y, 52, shade(wallStone, 0.66, x, y));
    }
  }
  return m.finish();
}

export class Landmarks {
  private readonly boats = [sloop(1), sloop(-1)];
  private readonly tower = bridgeTower();
  private readonly cables = [makeCables(-1), makeCables(1)];
  private readonly maple: SpriteStamp;
  private readonly portal = tunnelPortal();
  private readonly roof = tunnelRoof();
  private readonly walls = [tunnelWall(-1), tunnelWall(1)];
  private readonly berms = [tunnelBerm(-1), tunnelBerm(1)];
  private readonly halo = [lampHalo(false), lampHalo(true)];
  private readonly tunnelShade: HTMLCanvasElement;

  constructor(private readonly gate: StartGantry) {
    this.maple = maplePortal(Math.round(gate.halfSpan));
    const span = Math.round(TUNNEL.south * SQUASH_Y) - Math.round(TUNNEL.north * SQUASH_Y);
    const sc = document.createElement('canvas');
    sc.width = 1;
    sc.height = Math.max(1, span);
    const sctx = sc.getContext('2d')!;
    const depth = sctx.createLinearGradient(0, 0, 0, sc.height);
    depth.addColorStop(0, '#070c18b8');
    depth.addColorStop(0.16, '#070c1822');
    depth.addColorStop(0.5, '#070c1800');
    depth.addColorStop(0.84, '#070c1822');
    depth.addColorStop(1, '#070c18b8');
    sctx.fillStyle = depth;
    sctx.fillRect(0, 0, 1, sc.height);
    this.tunnelShade = sc;
  }

  draw(ctx: CanvasRenderingContext2D, ox: number, oy: number, carX: number, carY: number, time: number) {
    const screenY = (y: number) => Math.round(y * SQUASH_Y) - oy;
    const { width, height } = ctx.canvas;
    for (const [wx, wy, variant] of MOORINGS) {
      const bx = wx - ox;
      const by = screenY(wy);
      if (bx < -35 || bx > width + 35 || by < -24 || by > height + 52) continue;
      const swell = time * 1.62 + wy;
      ctx.fillStyle = 'rgba(5, 30, 58, 0.5)';
      ctx.fillRect(bx - 14, by - 5, 33, 13);
      ctx.fillRect(bx - 10, by + 8, 21, 2);
      for (let i = 0; i < 15; i++) {
        const wave = Math.sin(swell + i * 13);
        ctx.fillStyle = wave > 0.8 ? '#bfe6e3' : 'rgba(103,204,208,0.55)';
        ctx.fillRect(bx + Math.round(Math.cos(i * 0.5) * 24 + wave * 3) - 3,
          by + Math.round(Math.sin(i * 0.5) * 14), 4 + Math.round(2 * wave), 1);
      }
      stamp(ctx, this.boats[variant], bx, by + Math.round(1.4 * Math.sin(swell)));
    }
    if (ox < 150 && ox + width > -150 && screenY(BRIDGE.south) > -35 && screenY(BRIDGE.north) < height + 100) {
      for (const side of [-1, 1]) {
        const x = side * 84 - ox;
        stamp(ctx, this.cables[side < 0 ? 0 : 1], x, screenY(BRIDGE.north));
        for (let y = BRIDGE.north; y < BRIDGE.south; y += 62) {
          const sy = screenY(y);
          if (sy < -6 || sy > height + 20) continue;
          ctx.fillStyle = '#21162a';
          ctx.fillRect(x - 2, sy - 15, 5, 6);
          ctx.fillStyle = '#ffe696';
          ctx.fillRect(x - 1, sy - 15, 3, 3);
        }
      }
      for (const y of BRIDGE.towers) stamp(ctx, this.tower, -ox, screenY(y));
    }

    const gateY = screenY(this.gate.y);
    if (gateY > -14 && gateY < height + 100) stamp(ctx, this.maple, Math.round(this.gate.x) - ox, gateY);

    const x = TUNNEL.x - ox;
    const north = screenY(TUNNEL.north);
    const south = screenY(TUNNEL.south);
    if (south < -18 || north > height + 95 || x < -132 || x > width + 132) return;

    // 1. Roof slabs, exposed in a soft cutaway around the car (coalesce opaque runs).
    const { canvas, ax, ay } = this.roof;
    const cut = 1 - smoothstep(70, 160, Math.abs(carX - TUNNEL.x));
    const roofTop = north - ay;
    if (cut <= 0.005) {
      ctx.drawImage(canvas, x - ax, roofTop);
    } else {
      const center = screenY(carY) - 15;
      let opaqueStart = -1;
      for (let i = 0; i < canvas.height; i += 8) {
        const dest = roofTop + i;
        const sh = Math.min(8, canvas.height - i);
        if (dest + sh < 0 || dest > height) {
          if (opaqueStart !== -1) {
            ctx.globalAlpha = 1;
            ctx.drawImage(canvas, 0, opaqueStart, canvas.width, i - opaqueStart, x - ax, roofTop + opaqueStart, canvas.width, i - opaqueStart);
            opaqueStart = -1;
          }
          continue;
        }
        const a = 1 - cut * (1 - smoothstep(106, 192, Math.abs(dest - center)));
        if (a >= 0.99) {
          if (opaqueStart === -1) opaqueStart = i;
        } else {
          if (opaqueStart !== -1) {
            ctx.globalAlpha = 1;
            ctx.drawImage(canvas, 0, opaqueStart, canvas.width, i - opaqueStart, x - ax, roofTop + opaqueStart, canvas.width, i - opaqueStart);
            opaqueStart = -1;
          }
          if (a > 0.015) {
            ctx.globalAlpha = a;
            ctx.drawImage(canvas, 0, i, canvas.width, sh, x - ax, dest, canvas.width, sh);
          }
        }
      }
      if (opaqueStart !== -1) {
        ctx.globalAlpha = 1;
        const rem = canvas.height - opaqueStart;
        ctx.drawImage(canvas, 0, opaqueStart, canvas.width, rem, x - ax, roofTop + opaqueStart, canvas.width, rem);
      }
      ctx.globalAlpha = 1;
    }

    // 2. Shade the roadway before the side walls using a cached 1px gradient strip.
    const dark = tunnelLight(carX, carY);
    if (dark > 0) {
      const corridorLeft = Math.round(TUNNEL.x - TUNNEL.halfW) - ox;
      const corridorWidth = TUNNEL.halfW * 2;
      ctx.globalAlpha = Math.min(1, dark * 1.8);
      ctx.drawImage(this.tunnelShade, 0, 0, 1, this.tunnelShade.height, corridorLeft, north, corridorWidth, south - north);
      ctx.globalAlpha = 1;
    }

    // 3. The masonry. One continuous sprite per side avoids the repeating
    // post-and-gap look of the old guardrail while keeping the wall welded to
    // the pavement. Collision uses the same face in roadside.ts.
    const wallLeft = TUNNEL.x - (TUNNEL.halfW + 1) - ox;
    const wallRight = TUNNEL.x + (TUNNEL.halfW + 1) - ox;
    const wallTop = north;
    stamp(ctx, this.berms[0], wallLeft - 27, wallTop);
    stamp(ctx, this.berms[1], wallRight + 27, wallTop);
    ctx.fillStyle = 'rgba(4, 8, 17, 0.62)';
    ctx.fillRect(wallLeft - 2, wallTop, 2, south - north);
    ctx.fillRect(wallRight, wallTop, 2, south - north);
    stamp(ctx, this.walls[0], wallLeft, wallTop);
    stamp(ctx, this.walls[1], wallRight, wallTop);

    // 4. Portal fascia on top of the wall ends.
    for (const y of [north, south]) {
      stamp(ctx, this.portal, x, y);
      ctx.fillStyle = Math.sin(time * 5) > -0.55 ? '#fff9a3' : '#ed9230';
      for (const side of [-1, 1]) ctx.fillRect(x + side * 72 - 2, y - 54, 5, 3);
    }

    // 5. Live sconce halos dither outward over the edge of the road.
    for (let sideIndex = 0; sideIndex < 2; sideIndex++) {
      const side = sideIndex === 1 ? 1 : -1;
      const wall = this.walls[sideIndex];
      const inner = side > 0 ? wallRight : wallLeft;
      for (let i = 0; i < wall.lamps.length; i++) {
        const light = wall.lamps[i];
        const glowY = wallTop - wall.ay + light.offset;
        if (glowY < -22 || glowY > height + 22) continue;
        const halo = this.halo[light.cool ? 1 : 0];
        ctx.globalAlpha = 0.62 + Math.sin(time * 6.2 + i * 2.7 + (side > 0 ? 1.4 : 0)) * 0.16;
        ctx.drawImage(halo.canvas, Math.round(inner - side * 4) - halo.ax, glowY - halo.ay);
      }
    }
    ctx.globalAlpha = 1;
  }
}