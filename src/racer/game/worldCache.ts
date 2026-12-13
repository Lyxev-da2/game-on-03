// @ts-nocheck -- imported game code, written for looser TypeScript settings
import courseAsset from '@/assets/course.webp.asset.json';
const courseUrl = courseAsset.url;
import ridgeAsset from '@/assets/ridge.webp.asset.json';
const ridgeUrl = ridgeAsset.url;
import surfAsset from '@/assets/surf.png.asset.json';
const surfUrl = surfAsset.url;
import { COLS, DEEP_WATER, FIRST_X, FIRST_Y, ROWS, TILE_SH, TILE_W, PAGE_ROWS } from './terrain';
import { hash2, SHADOW_DIR_X, SHADOW_DIR_Y, SQUASH_Y, TrackData, WorldProp } from './track';
import { tunnelLight } from './surfaces';
import { BRIDGE, SEA_DIVIDE } from './roads';

const MASK_W = TILE_W / 2;
const MASK_H = TILE_SH / 2;
const FOAM = 1;
const NEAR_WAVE = 2;
const FAR_WAVE = 3;
const GOLD = 4;
const GLINT = 5;
const SURF_COLORS = [
  '', '#f2f7f4', 'rgba(232, 249, 246, 0.82)', 'rgba(138, 214, 214, 0.52)',
  '#ffe9b0', 'rgba(136, 198, 214, 0.65)',
];
const MAX_SKID_TILES = 160;

// Fast 1024-entry sine LUT eliminates thousands of Math.sin calls per frame in surf animation.
const SIN_SIZE = 1024;
const SIN_MASK = SIN_SIZE - 1;
const SIN_SCALE = SIN_SIZE / (Math.PI * 2);
const SIN_LUT = new Float32Array(SIN_SIZE);
for (let i = 0; i < SIN_SIZE; i++) {
  SIN_LUT[i] = Math.sin((i / SIN_SIZE) * Math.PI * 2);
}
function fastSin(x: number): number {
  return SIN_LUT[(x * SIN_SCALE) & SIN_MASK];
}

interface SurfTile {
  // Row-indexed sparse shallow cells (0 < depth < 36) stored as pairs [x, depth, ...].
  rowOffsets: Uint16Array;
  shallow: Uint8Array;
  // Sparse deep-water glint coordinates [x, y, ...] and precomputed wave phase.
  glintXY: Uint8Array;
  glintPhase: Float32Array;
}

const DEEP_SENTINEL = {} as SurfTile;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function tileKey(tx: number, ty: number) {
  return (tx << 16) | (ty & 0xffff);
}

async function loadTexture(url: string): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      const response = await fetch(url);
      if (response.ok) {
        const blob = await response.blob();
        try {
          return await createImageBitmap(blob, {
            premultiplyAlpha: 'none',
            colorSpaceConversion: 'none',
          });
        } catch {
          return await createImageBitmap(blob);
        }
      }
    } catch {
      // Some preview hosts allow image URLs but disallow fetch for embedded assets.
    }
  }
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = url;
  });
}

function blitClamped(
  ctx: CanvasRenderingContext2D,
  img: ImageBitmap | HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dx: number,
  dy: number
): void {
  if (sx < 0) {
    dx -= sx;
    sw += sx;
    sx = 0;
  }
  if (sy < 0) {
    dy -= sy;
    sh += sy;
    sy = 0;
  }
  const overX = sx + sw - img.width;
  if (overX > 0) sw -= overX;
  const overY = sy + sh - img.height;
  if (overY > 0) sh -= overY;
  if (sw > 0 && sh > 0) {
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, sw, sh);
  }
}

export class WorldTileCache {
  private ground!: ImageBitmap | HTMLImageElement;
  private ridge!: ImageBitmap | HTMLImageElement;
  private readonly surfTiles: (SurfTile | null)[] = [];
  private readonly deepGlints = new Map<number, Float32Array>();
  private readonly skids = new Map<number, CanvasRenderingContext2D>();
  private readonly surfRuns: number[][] = [[], [], [], [], [], []];
  private readonly nearScratch: WorldProp[] = [];
  surfThumb: { width: number; height: number; data: Uint8Array } | null = null;
  readonly ready: Promise<void>;

  constructor(private readonly track: TrackData) {
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    const [ground, ridge, surf] = await Promise.all([
      loadTexture(courseUrl),
      loadTexture(ridgeUrl),
      loadTexture(surfUrl),
    ]);
    this.ground = ground;
    this.ridge = ridge;

    // Decode the half-resolution wave mask in strips and compile sparse per-tile lists.
    const canvas = document.createElement('canvas');
    canvas.width = surf.width;
    canvas.height = MASK_H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const shallowBuf: number[] = [];
    const glintXYBuf: number[] = [];
    const glintPhaseBuf: number[] = [];

    for (let row = 0; row < ROWS; row++) {
      ctx.drawImage(surf, 0, -row * MASK_H);
      const pixels = ctx.getImageData(0, 0, canvas.width, MASK_H).data;
      const gy0 = (row + FIRST_Y) * TILE_SH;
      for (let col = 0; col < COLS; col++) {
        // Fast classification pass skips allocations & hashes for pure-land and pure-deep-sea tiles.
        let max = 0;
        let min = DEEP_WATER;
        for (let y = 0; y < MASK_H; y++) {
          let p = (y * canvas.width + col * MASK_W) * 4;
          for (let x = 0; x < MASK_W; x++, p += 4) {
            const d = pixels[p];
            if (d > max) max = d;
            if (d < min) min = d;
          }
        }
        if (max === 0) {
          this.surfTiles.push(null);
          continue;
        }
        if (min === DEEP_WATER) {
          this.surfTiles.push(DEEP_SENTINEL);
          continue;
        }

        const gx0 = (col + FIRST_X) * TILE_W;
        shallowBuf.length = 0;
        glintXYBuf.length = 0;
        glintPhaseBuf.length = 0;
        const rowOffsets = new Uint16Array(MASK_H + 1);

        for (let y = 0; y < MASK_H; y++) {
          rowOffsets[y] = shallowBuf.length;
          let p = (y * canvas.width + col * MASK_W) * 4;
          const gy = gy0 + y * 2;
          for (let x = 0; x < MASK_W; x++, p += 4) {
            const d = pixels[p];
            if (d > 0 && d < 36) {
              shallowBuf.push(x, d);
            } else if (d === DEEP_WATER && ((x + y * 3) & 7) === 0) {
              const gx = gx0 + x * 2;
              glintXYBuf.push(x, y);
              glintPhaseBuf.push(gx * 0.13 - gy * 0.09 + hash2(gx, gy) * 14);
            }
          }
        }
        rowOffsets[MASK_H] = shallowBuf.length;

        this.surfTiles.push({
          rowOffsets,
          shallow: new Uint8Array(shallowBuf),
          glintXY: new Uint8Array(glintXYBuf),
          glintPhase: new Float32Array(glintPhaseBuf),
        });
      }
    }
    // Keep a tiny downsampled copy of the water mask so the minimap can bake
    // exact island coastlines in ~3ms without re-sampling the entire track.
    const tw = Math.round(surf.width / 10); // 192
    const th = Math.round(surf.height / 10); // 319
    const tc = document.createElement('canvas');
    tc.width = tw;
    tc.height = th;
    const tctx = tc.getContext('2d', { willReadFrequently: true })!;
    tctx.imageSmoothingEnabled = false;
    tctx.drawImage(surf, 0, 0, tw, th);
    const rgba = tctx.getImageData(0, 0, tw, th).data;
    const thumb = new Uint8Array(tw * th);
    for (let i = 0; i < thumb.length; i++) thumb[i] = rgba[i * 4];
    this.surfThumb = { width: tw, height: th, data: thumb };

    if ('close' in surf) surf.close();
  }

  destroy(): void {
    void this.ready.then(() => {
      if ('close' in this.ground) this.ground.close();
      if ('close' in this.ridge) this.ridge.close();
    });
    this.skids.clear();
    this.deepGlints.clear();
  }

  // Paint crisp persistent pixelated tire skidmarks & raked gravel ruts directly onto world tile overlays
  stampSkidSegment(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    color: string,
    widthPx: number
  ): void {
    const sx0 = x0;
    const sy0 = y0 * SQUASH_Y;
    const sx1 = x1;
    const sy1 = y1 * SQUASH_Y;
    const ddx = sx1 - sx0;
    const ddy = sy1 - sy0;
    const distSq = ddx * ddx + ddy * ddy;
    if (distSq > 48 * 48) return; // guard reset teleports
    const steps = Math.max(1, Math.ceil(Math.sqrt(distSq) * 1.1));
    const half = widthPx > 2 ? 1 : 0;

    let cachedKey = NaN;
    let ctx: CanvasRenderingContext2D | undefined;
    let prevGX = 0x7fffffff;
    let prevGY = 0x7fffffff;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const gx = Math.round(sx0 + ddx * t);
      const gy = Math.round(sy0 + ddy * t);
      if (gx === prevGX && gy === prevGY) continue;
      prevGX = gx;
      prevGY = gy;
      const tx = Math.floor(gx / TILE_W);
      const ty = Math.floor(gy / TILE_SH);
      const key = tileKey(tx, ty);
      if (key !== cachedKey || !ctx) {
        cachedKey = key;
        ctx = this.skids.get(key);
        if (!ctx) {
          if (this.skids.size >= MAX_SKID_TILES) {
            // Evict oldest untouched skid tile to keep memory bounded on long sessions.
            const oldest = this.skids.keys().next().value;
            if (oldest !== undefined) this.skids.delete(oldest);
          }
          const canvas = document.createElement('canvas');
          canvas.width = TILE_W;
          canvas.height = TILE_SH;
          ctx = canvas.getContext('2d')!;
          this.skids.set(key, ctx);
        }
        ctx.fillStyle = color;
      }
      ctx.fillRect(gx - tx * TILE_W - half, gy - ty * TILE_SH - half, widthPx, widthPx);
    }
  }

  private getDeepGlintPhases(tx: number, ty: number): Float32Array {
    const key = tileKey(tx, ty);
    let phases = this.deepGlints.get(key);
    if (phases) return phases;
    // 16 glints per row (MASK_W / 8) * MASK_H rows
    phases = new Float32Array((MASK_W >> 3) * MASK_H);
    const gx0 = tx * TILE_W;
    const gy0 = ty * TILE_SH;
    let idx = 0;
    for (let y = 0; y < MASK_H; y++) {
      const gy = gy0 + y * 2;
      const xFirst = (-y * 3) & 7;
      for (let x = xFirst; x < MASK_W; x += 8) {
        const gx = gx0 + x * 2;
        phases[idx++] = gx * 0.13 - gy * 0.09 + hash2(gx, gy) * 14;
      }
    }
    if (this.deepGlints.size > 120) this.deepGlints.clear();
    this.deepGlints.set(key, phases);
    return phases;
  }

  private collectDeepGlints(
    tx: number,
    ty: number,
    dx: number,
    dy: number,
    viewW: number,
    viewH: number,
    twinkleTime: number
  ): void {
    const phases = this.getDeepGlintPhases(tx, ty);
    const yStart = Math.max(0, Math.floor(-dy / 2));
    const yEnd = Math.min(MASK_H, Math.ceil((viewH - dy) / 2));
    const xStart = Math.max(0, Math.floor(-dx / 2));
    const xEnd = Math.min(MASK_W, Math.ceil((viewW - dx) / 2));
    const gold = this.surfRuns[GOLD];
    const glint = this.surfRuns[GLINT];
    const stride = MASK_W >> 3;

    for (let y = yStart; y < yEnd; y++) {
      const xFirst = (-y * 3) & 7;
      const colStart = Math.max(0, Math.ceil((xStart - xFirst) / 8));
      const colEnd = Math.min(stride, Math.ceil((xEnd - xFirst) / 8));
      const rowBase = y * stride;
      const sy = dy + y * 2;
      for (let c = colStart; c < colEnd; c++) {
        const val = fastSin(phases[rowBase + c] + twinkleTime);
        if (val > 0.945) {
          const buf = val > 0.982 ? gold : glint;
          buf.push(dx + (xFirst + c * 8) * 2, sy, 3);
        }
      }
    }
  }

  private collectSurf(
    tile: SurfTile,
    dx: number,
    dy: number,
    gx0: number,
    gy0: number,
    viewW: number,
    viewH: number,
    phase: number,
    swayTime: number,
    twinkleTime: number
  ): void {
    const xStart = Math.max(0, Math.floor(-dx / 2));
    const xEnd = Math.min(MASK_W, Math.ceil((viewW - dx) / 2));
    const yStart = Math.max(0, Math.floor(-dy / 2));
    const yEnd = Math.min(MASK_H, Math.ceil((viewH - dy) / 2));
    const { rowOffsets, shallow, glintXY, glintPhase } = tile;
    const runs = this.surfRuns;

    for (let y = yStart; y < yEnd; y++) {
      const from = rowOffsets[y];
      const to = rowOffsets[y + 1];
      if (from === to) continue;
      const gyTerm = (gy0 + y * 2) * 0.032 + swayTime;
      const sy = dy + y * 2;
      let runStart = 0;
      let runEnd = -1;
      let runColor = 0;

      for (let k = from; k < to; k += 2) {
        const x = shallow[k];
        if (x < xStart) continue;
        if (x >= xEnd) break;
        const depth = shallow[k + 1];
        const gx = gx0 + x * 2;
        let next = 0;
        if (depth < 9 && depth < 6 + fastSin(phase + gx * 0.06) * 2.4) {
          next = FOAM;
        } else {
          const sway = fastSin(gx * 0.045 + gyTerm) * 4.5;
          if (fastSin((depth + sway) * 0.27 - phase) > 0.84) {
            next = depth < 20 ? NEAR_WAVE : FAR_WAVE;
          }
        }
        if (next === 0) continue;
        if (next === runColor && x === runEnd) {
          runEnd = x + 1;
        } else {
          if (runColor !== 0) {
            runs[runColor].push(dx + runStart * 2, sy, (runEnd - runStart) * 2);
          }
          runStart = x;
          runEnd = x + 1;
          runColor = next;
        }
      }
      if (runColor !== 0) {
        runs[runColor].push(dx + runStart * 2, sy, (runEnd - runStart) * 2);
      }
    }

    const gold = runs[GOLD];
    const glint = runs[GLINT];
    for (let i = 0; i < glintPhase.length; i++) {
      const x = glintXY[i * 2];
      const y = glintXY[i * 2 + 1];
      if (x < xStart || x >= xEnd || y < yStart || y >= yEnd) continue;
      const val = fastSin(glintPhase[i] + twinkleTime);
      if (val > 0.945) {
        (val > 0.982 ? gold : glint).push(dx + x * 2, dy + y * 2, 3);
      }
    }
  }

  // Only the visible portions of the two continuous terrain sheets are copied.
  drawVisible(
    ctx: CanvasRenderingContext2D,
    originGX: number,
    originGY: number,
    viewW: number,
    viewH: number,
    time: number
  ): void {
    const leftGX = originGX;
    const topGY = originGY;
    const tx0 = Math.floor(leftGX / TILE_W);
    const tx1 = Math.floor((leftGX + viewW - 1) / TILE_W);
    const ty0 = Math.floor(topGY / TILE_SH);
    const ty1 = Math.floor((topGY + viewH - 1) / TILE_SH);

    const sx = leftGX - FIRST_X * TILE_W;
    const sy = topGY - FIRST_Y * TILE_SH;
    const split = PAGE_ROWS * TILE_SH;
    if (sx < 0 || sy < 0 || sx + viewW > this.ground.width || sy + viewH > split + this.ground.height) {
      ctx.fillStyle = '#0f2a4a';
      ctx.fillRect(0, 0, viewW, viewH);
    }
    const upper = clamp(split - sy, 0, viewH);
    if (upper > 0) blitClamped(ctx, this.ridge, sx, sy, viewW, upper, 0, 0);
    if (upper < viewH) {
      blitClamped(ctx, this.ground, sx, sy + upper - split, viewW, viewH - upper, 0, upper);
    }

    const phase = time * 1.9;
    const swayTime = time * 1.15;
    const twinkleTime = time * 2.4;

    for (let ty = ty0; ty <= ty1; ty++) {
      const dy = ty * TILE_SH - topGY;
      const row = ty - FIRST_Y;
      const rowIn = row >= 0 && row < ROWS;
      for (let tx = tx0; tx <= tx1; tx++) {
        const dx = tx * TILE_W - leftGX;
        const col = tx - FIRST_X;
        const tile = rowIn && col >= 0 && col < COLS ? this.surfTiles[row * COLS + col] : DEEP_SENTINEL;
        if (tile === DEEP_SENTINEL) {
          this.collectDeepGlints(tx, ty, dx, dy, viewW, viewH, twinkleTime);
        } else if (tile !== null) {
          this.collectSurf(tile, dx, dy, tx * TILE_W, ty * TILE_SH, viewW, viewH, phase, swayTime, twinkleTime);
        }
      }
    }

    // Flush all visible surf foam and water sparkles in at most 5 batched draw calls.
    for (let c = 1; c <= 5; c++) {
      const buf = this.surfRuns[c];
      if (buf.length === 0) continue;
      ctx.fillStyle = SURF_COLORS[c];
      ctx.beginPath();
      const h = c === FOAM ? 2 : 1;
      for (let i = 0; i < buf.length; i += 3) {
        ctx.rect(buf[i], buf[i + 1], buf[i + 2], h);
      }
      ctx.fill();
      buf.length = 0;
    }

    for (let ty = ty0; ty <= ty1; ty++) {
      const dy = ty * TILE_SH - topGY;
      for (let tx = tx0; tx <= tx1; tx++) {
        const skid = this.skids.get(tileKey(tx, ty));
        if (skid) ctx.drawImage(skid.canvas, tx * TILE_W - leftGX, dy);
      }
    }
  }

  // Fast analytical approximation of whether the car sits in tree or gantry shadow for live dynamic shading!
  sampleSunLit(wx: number, wy: number): number {
    let shade = 0;
    const g = wy < SEA_DIVIDE ? this.track.mapleGate : this.track.gantry;
    const beamH = 56;
    const gdx = wx - (g.x + beamH * SHADOW_DIR_X);
    const gdy = wy - (g.y + beamH * SHADOW_DIR_Y);
    const along = Math.abs(gdx * g.tx + gdy * g.ty);
    const across = Math.abs(gdx * g.nx + gdy * g.ny);
    if (across <= g.halfSpan + 4 && along <= 14) {
      shade = Math.max(shade, clamp(1 - (along - 6) / 8, 0, 0.72));
    }
    if (wx > -17 && wx < BRIDGE.halfW && wy < BRIDGE.south && wy > BRIDGE.north) {
      for (const tower of BRIDGE.towers) {
        shade = Math.max(shade, clamp(1 - Math.abs(wy - tower - 40) / 16, 0, 0.57));
      }
    }

    const near = this.track.queryPropsInRect(wx - 90, wy - 70, wx + 24, wy + 24, this.nearScratch);
    for (let i = 0; i < near.length; i++) {
      const p = near[i];
      if (!p.castShadow || p.shadowRadius < 14) continue;
      const dx = wx - (p.x + p.shadowHeight * 0.74 * SHADOW_DIR_X);
      const dy = wy - (p.y + p.shadowHeight * 0.74 * SHADOW_DIR_Y);
      const r = p.shadowRadius * 1.1;
      const d2 = dx * dx + dy * dy;
      const r2 = r * r;
      if (d2 < r2) {
        shade = Math.max(shade, (1 - d2 / r2) * 0.62);
      }
    }
    const lamps = 0.5 + 0.5 * Math.cos(wy * (Math.PI / 38));
    shade = Math.max(shade, tunnelLight(wx, wy) * (0.85 - 0.37 * lamps * lamps * lamps));
    return clamp(1 - shade, 0.15, 1);
  }
}
