// @ts-nocheck -- imported game code, written for looser TypeScript settings
import { BAYER_4X4 } from '../data/palettes';
import { PaintFinish } from '../types/sprite';
import { BRIDGE, Road, SEA_DIVIDE, TUNNEL } from './roads';
import { tunnelLight } from './surfaces';
import { COLS, FIRST_X, FIRST_Y, ROWS, TILE_SH, TILE_W } from './terrain';
import { SQUASH_Y, TrackData, valueNoise2 } from './track';

// World-space bounds framing both connected islands tightly with balanced ocean margin.
const WORLD_MIN_X = -460;
const WORLD_MAX_X = 2860;
const WORLD_MIN_Y = -4920;
const WORLD_MAX_Y = 1720;
const WORLD_W = WORLD_MAX_X - WORLD_MIN_X; // 3320
const WORLD_H = WORLD_MAX_Y - WORLD_MIN_Y; // 6640

// High-detail illustrated atlas scale (world px -> atlas px) so radar zoom stays razor crisp.
const ATLAS_SCALE = 1 / 10;
const ATLAS_W = Math.round(WORLD_W * ATLAS_SCALE); // 332
const ATLAS_H = Math.round(WORLD_H * ATLAS_SCALE); // 664

const SURF_WORLD_X0 = FIRST_X * TILE_W;
const SURF_WORLD_W = COLS * TILE_W;
const SURF_WORLD_Y0 = (FIRST_Y * TILE_SH) / SQUASH_Y;
const SURF_WORLD_H = (ROWS * TILE_SH) / SQUASH_Y;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutBack(t: number): number {
  const c1 = 1.45;
  const c3 = c1 + 1;
  const u = t - 1;
  return 1 + c3 * u * u * u + c1 * u * u;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function traceRoad(ctx: CanvasRenderingContext2D, road: Road, scale: number): void {
  const nodes = road.nodes;
  if (nodes.length === 0) return;
  ctx.beginPath();
  ctx.moveTo((nodes[0].x - WORLD_MIN_X) * scale, (nodes[0].y - WORLD_MIN_Y) * scale);
  for (let i = 2; i < nodes.length; i += 2) {
    ctx.lineTo((nodes[i].x - WORLD_MIN_X) * scale, (nodes[i].y - WORLD_MIN_Y) * scale);
  }
  const last = nodes[nodes.length - 1];
  if (road.closed) {
    ctx.closePath();
  } else {
    ctx.lineTo((last.x - WORLD_MIN_X) * scale, (last.y - WORLD_MIN_Y) * scale);
  }
}

function drawCompassBadge(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  // Tactile 3D-Mario north compass emblem perched on the bezel crown (pure icon, zero text).
  ctx.fillStyle = 'rgba(10, 14, 26, 0.48)';
  ctx.beginPath();
  ctx.arc(cx, cy + 1, 5.6, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#121726';
  ctx.beginPath();
  ctx.arc(cx, cy, 5.4, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f5c656';
  ctx.beginPath();
  ctx.arc(cx, cy, 4.3, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#fff9ea';
  ctx.beginPath();
  ctx.arc(cx, cy, 3.6, 0, Math.PI * 2);
  ctx.fill();

  // Crimson north pointer triangle
  ctx.fillStyle = '#e83834';
  ctx.beginPath();
  ctx.moveTo(cx, cy - 3.3);
  ctx.lineTo(cx + 2.2, cy + 0.35);
  ctx.lineTo(cx - 2.2, cy + 0.35);
  ctx.closePath();
  ctx.fill();

  // Cool slate south counterweight triangle
  ctx.fillStyle = '#434f68';
  ctx.beginPath();
  ctx.moveTo(cx, cy + 3.1);
  ctx.lineTo(cx + 2.0, cy + 0.35);
  ctx.lineTo(cx - 2.0, cy + 0.35);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(Math.round(cx) - 0.5, Math.round(cy) - 0.5, 1, 1);
}

export interface SurfThumb {
  width: number;
  height: number;
  data: Uint8Array;
}

function bakeWorldAtlas(track: TrackData, surf: SurfThumb): HTMLCanvasElement {
  // 1. Paint stylized illustrated 3D-Mario landmass & ocean straight from the decoded surf mask (~3ms!).
  const step = 20;
  const tw = Math.ceil(WORLD_W / step); // 166
  const th = Math.ceil(WORLD_H / step); // 332
  const tCanvas = document.createElement('canvas');
  tCanvas.width = tw;
  tCanvas.height = th;
  const tCtx = tCanvas.getContext('2d')!;
  const img = tCtx.createImageData(tw, th);
  const d = img.data;

  const isWater = new Uint8Array(tw * th);
  const sw = surf.width;
  const sh = surf.height;
  const sd = surf.data;

  for (let py = 0; py < th; py++) {
    const wy = WORLD_MIN_Y + (py + 0.5) * step;
    const sy = clamp(((wy - SURF_WORLD_Y0) / SURF_WORLD_H * sh) | 0, 0, sh - 1);
    const sRow = sy * sw;
    const row = py * tw;
    for (let px = 0; px < tw; px++) {
      const wx = WORLD_MIN_X + (px + 0.5) * step;
      const sx = clamp(((wx - SURF_WORLD_X0) / SURF_WORLD_W * sw) | 0, 0, sw - 1);
      // Treat the narrow bridge deck over the strait as open water on the terrain layer;
      // the crisp vector bridge ribbon draws directly over it in step 3.
      const onBridgeSpan = wy < BRIDGE.south && wy > BRIDGE.north && Math.abs(wx) < BRIDGE.halfW + 24;
      isWater[row + px] = onBridgeSpan || sd[sRow + sx] > 0 ? 1 : 0;
    }
  }

  // Two-pass chamfer distance (in grid cells) from shoreline, both into land and into water.
  const INF = 250;
  const distToWater = new Uint8Array(tw * th);
  const distToLand = new Uint8Array(tw * th);
  for (let i = 0; i < isWater.length; i++) {
    distToWater[i] = isWater[i] ? 0 : INF;
    distToLand[i] = isWater[i] ? INF : 0;
  }
  const relax = (arr: Uint8Array) => {
    for (let y = 1; y < th; y++) {
      const row = y * tw;
      for (let x = 1; x < tw - 1; x++) {
        const i = row + x;
        const v = Math.min(arr[i], arr[i - 1] + 2, arr[i - tw] + 2, arr[i - tw - 1] + 3, arr[i - tw + 1] + 3);
        if (v < arr[i]) arr[i] = v;
      }
    }
    for (let y = th - 2; y >= 0; y--) {
      const row = y * tw;
      for (let x = tw - 2; x >= 1; x--) {
        const i = row + x;
        const v = Math.min(arr[i], arr[i + 1] + 2, arr[i + tw] + 2, arr[i + tw - 1] + 3, arr[i + tw + 1] + 3);
        if (v < arr[i]) arr[i] = v;
      }
    }
  };
  relax(distToWater);
  relax(distToLand);

  for (let py = 0; py < th; py++) {
    const wy = WORLD_MIN_Y + (py + 0.5) * step;
    const isMaple = wy < SEA_DIVIDE;
    const row = py * tw;
    const bRow = (py & 3) << 2;
    for (let px = 0; px < tw; px++) {
      const wx = WORLD_MIN_X + (px + 0.5) * step;
      const i = row + px;
      const b = BAYER_4X4[bRow | (px & 3)];
      let r = 0;
      let g = 0;
      let bl = 0;

      if (isWater[i]) {
        const dl = distToLand[i]; // chamfer units: 2 = 1 cell (~20 world px)
        if (dl <= 2) {
          // Crisp bright turquoise-white shoreline surf ring
          r = 216; g = 249; bl = 244;
        } else if (dl < 9 + b * 4) {
          // Cheerful sunlit shallow lagoon aqua
          r = 72; g = 190; bl = 200;
        } else if (dl < 19 + b * 5) {
          // Mid marine teal
          r = 39; g = 134; bl = 175;
        } else {
          // Deep charming Mario-blue ocean with gentle stylized wave dashes
          const wave = ((px + (py >> 2) * 3) % 14 < 4) && (py % 8 === 2);
          if (wave) {
            r = 34; g = 106; bl = 156;
          } else {
            r = 24; g = 82; bl = 132;
          }
        }
      } else {
        const dw = distToWater[i];
        if (dw <= 2) {
          // Crisp illustrated dark-ink coastline sticker outline (Odyssey kingdom-map pop!)
          if (isMaple) { r = 46; g = 34; bl = 50; }
          else { r = 28; g = 62; bl = 78; }
        } else if (dw <= 6 + b * 2) {
          if (isMaple) {
            const hi = dw > 4;
            r = hi ? 148 : 112; g = hi ? 132 : 98; bl = hi ? 138 : 114;
          } else {
            const hi = dw > 4;
            r = hi ? 248 : 226; g = hi ? 218 : 188; bl = hi ? 156 : 124;
          }
        } else {
          // Stylized sunny island terrain with soft illustrated contour bands
          const hill = valueNoise2(wx * 0.0042, wy * 0.0042) * 0.72 +
            valueNoise2(wx * 0.009 + 11, wy * 0.009 - 7) * 0.28 + b * 0.14;
          if (isMaple) {
            if (hill > 0.6) { r = 246; g = 188; bl = 82; }
            else if (hill > 0.38) { r = 224; g = 142; bl = 52; }
            else { r = 184; g = 94; bl = 42; }
          } else {
            if (hill > 0.6) { r = 124; g = 214; bl = 108; }
            else if (hill > 0.38) { r = 80; g = 186; bl = 96; }
            else { r = 52; g = 144; bl = 80; }
          }
        }
      }

      const o = i * 4;
      d[o] = r;
      d[o + 1] = g;
      d[o + 2] = bl;
      d[o + 3] = 255;
    }
  }
  tCtx.putImageData(img, 0, 0);

  // 2. Compose the crisp high-detail illustrated atlas.
  const atlas = document.createElement('canvas');
  atlas.width = ATLAS_W;
  atlas.height = ATLAS_H;
  const ctx = atlas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tCanvas, 0, 0, ATLAS_W, ATLAS_H);

  const toX = (wx: number) => (wx - WORLD_MIN_X) * ATLAS_SCALE;
  const toY = (wy: number) => (wy - WORLD_MIN_Y) * ATLAS_SCALE;

  // 3. Cute stylized miniature tree-canopy puffs behind the roads (Odyssey brochure charm).
  for (let i = 0; i < track.props.length; i++) {
    const p = track.props[i];
    if (p.rail) continue;
    let color = '';
    let rad = 0;
    if (p.kind === 'sakura_lg' || p.kind === 'sakura_sm') {
      color = '#f9a2c4';
      rad = p.kind === 'sakura_lg' ? 2.5 : 1.9;
    } else if (p.kind === 'pine_lg' || p.kind === 'pine_sm') {
      color = '#2b7d48';
      rad = p.kind === 'pine_lg' ? 2.3 : 1.7;
    } else if (p.kind === 'maple') {
      color = p.variant === 0 ? '#e03c28' : p.variant === 1 ? '#ffd038' : '#f26a22';
      rad = 2.4;
    } else if (p.kind === 'cedar') {
      color = '#266b56';
      rad = 1.8;
    } else {
      continue;
    }
    const px = toX(p.x);
    const py = toY(p.y);
    ctx.fillStyle = 'rgba(18, 28, 36, 0.34)';
    ctx.beginPath();
    ctx.arc(px + 0.9, py + 0.9, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Unified Mario-Kart-style bold road ribbons (all outer borders first so junctions fuse seamlessly).
  const { coast, maple, bridge, quarry, tunnel, needle } = track.roads;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const stroke = (road: Road, width: number, color: string, dash?: number[]) => {
    ctx.setLineDash(dash ?? []);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    traceRoad(ctx, road, ATLAS_SCALE);
    ctx.stroke();
  };

  // Soft drop shadow beneath all roads
  ctx.save();
  ctx.translate(1.8, 2.2);
  const shadowCol = 'rgba(10, 18, 34, 0.42)';
  stroke(quarry, 15.5, shadowCol);
  stroke(needle, 13.5, shadowCol);
  stroke(tunnel, 15.5, shadowCol);
  stroke(bridge, 20, shadowCol);
  stroke(coast, 25, shadowCol);
  stroke(maple, 22, shadowCol);
  ctx.restore();

  // Thick crisp obsidian outer ink borders
  stroke(quarry, 16, '#3b2419');
  stroke(needle, 14, '#141a2b');
  stroke(tunnel, 16.5, '#141a2b');
  stroke(bridge, 20.5, '#1a1424');
  stroke(coast, 25.5, '#141a2b');
  stroke(maple, 22.5, '#221626');

  // Shortcut fills (drawn below main loops so merges look seamless)
  stroke(quarry, 10.8, '#e29d4f');
  stroke(quarry, 3.2, '#f9cf86', [5, 6]);

  stroke(needle, 9.0, '#f8efd6');
  stroke(needle, 2.3, '#e85b4a', [4, 5]);

  stroke(tunnel, 11.0, '#53607c');
  stroke(tunnel, 2.5, '#ffd26a', [5, 5]);

  // Vermilion suspension bridge deck
  stroke(bridge, 15.6, '#e64935');
  stroke(bridge, 11.0, '#e6eef5');
  stroke(bridge, 2.1, '#f4b63c');

  // Main circuit bright high-contrast cream ribbons (classic Mario Kart readability)
  stroke(coast, 19.6, '#faf4e6');
  stroke(coast, 13.6, '#c2cde0');
  stroke(coast, 1.9, '#faf4e6', [5, 6]);

  stroke(maple, 16.8, '#fff4dc');
  stroke(maple, 11.4, '#b8a8b8');
  stroke(maple, 2.1, '#f7b944');

  ctx.setLineDash([]);

  // Tunnel bore arch brackets & dashed amber interior indicator
  const tx = toX(TUNNEL.x);
  const tNorth = toY(TUNNEL.north);
  const tSouth = toY(TUNNEL.south);
  ctx.fillStyle = 'rgba(18, 24, 42, 0.56)';
  ctx.fillRect(tx - 6.5, tNorth, 13, tSouth - tNorth);
  ctx.strokeStyle = '#ffd26a';
  ctx.lineWidth = 1.9;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(tx, tNorth + 2);
  ctx.lineTo(tx, tSouth - 2);
  ctx.stroke();
  ctx.setLineDash([]);
  for (const ty of [tNorth, tSouth]) {
    ctx.fillStyle = '#141a2b';
    ctx.fillRect(tx - 10, ty - 2.5, 20, 5);
    ctx.fillStyle = '#ddd0b8';
    ctx.fillRect(tx - 8.5, ty - 1.5, 17, 3);
    ctx.fillStyle = '#f5b841';
    ctx.fillRect(tx - 2, ty - 1.5, 4, 3);
  }

  // Suspension bridge tower markers
  for (const by of BRIDGE.towers) {
    const sy = toY(by);
    const bx = toX(0);
    ctx.fillStyle = '#1a1424';
    ctx.fillRect(bx - 12.5, sy - 3, 25, 6);
    ctx.fillStyle = '#e84834';
    ctx.fillRect(bx - 11.5, sy - 2, 23, 4);
    ctx.fillStyle = '#ffd670';
    ctx.fillRect(bx - 10, sy - 1, 3, 2);
    ctx.fillRect(bx + 7, sy - 1, 3, 2);
  }

  // 5. Iconic mini checkered start/finish stripes on both circuits.
  const drawChecker = (wx: number, wy: number, span: number, accent: string) => {
    const cx = toX(wx);
    const cy = toY(wy);
    const hw = span * ATLAS_SCALE * 0.92;
    ctx.fillStyle = '#141a2b';
    ctx.fillRect(cx - hw - 1.5, cy - 3.6, hw * 2 + 3, 7.2);
    ctx.fillStyle = accent;
    ctx.fillRect(cx - hw - 1.5, cy - 4.4, hw * 2 + 3, 1.5);
    ctx.fillRect(cx - hw - 1.5, cy + 2.9, hw * 2 + 3, 1.5);
    const cells = 8;
    const cw = (hw * 2) / cells;
    for (let i = 0; i < cells; i++) {
      ctx.fillStyle = (i & 1) === 0 ? '#ffffff' : '#1b2030';
      ctx.fillRect(cx - hw + i * cw, cy - 2.6, cw + 0.2, 2.6);
      ctx.fillStyle = (i & 1) === 0 ? '#1b2030' : '#ffffff';
      ctx.fillRect(cx - hw + i * cw, cy, cw + 0.2, 2.6);
    }
  };
  drawChecker(track.gantry.x, track.gantry.y + 32, track.gantry.halfSpan, '#e63b36');
  drawChecker(track.mapleGate.x, track.mapleGate.y + 32, track.mapleGate.halfSpan, '#f29a2e');

  return atlas;
}

interface LandmarkPin {
  x: number;
  y: number;
  kind: 'coast' | 'maple';
}

export class Minimap {
  private atlas: HTMLCanvasElement | null = null;
  private readonly pins: LandmarkPin[];

  private radius = 46;
  private readonly lensCanvas = document.createElement('canvas');
  private lensCtx = this.lensCanvas.getContext('2d')!;
  private readonly radarFrame = document.createElement('canvas');
  private readonly radarShadow = document.createElement('canvas');
  private readonly coneCanvas = document.createElement('canvas');

  private readonly overviewCanvas = document.createElement('canvas');
  private overviewW = 104;
  private overviewH = 194;
  private overviewMapRect = { x: 0, y: 0, w: 0, h: 0 };

  private expanded = false;
  private expandAnim = 0; // 0 = radar, 1 = overview
  private togglePulse = 0;
  private smoothZoom = 1;
  private smoothLeadX = 0;
  private smoothLeadY = 0;

  // Screen-space hit rectangle in virtual canvas pixels (updated on draw).
  private hitX = 0;
  private hitY = 0;
  private hitW = 0;
  private hitH = 0;
  private lastVW = 0;
  private lastVH = 0;

  constructor(private readonly track: TrackData) {
    this.pins = [
      { x: track.gantry.x, y: track.gantry.y + 32, kind: 'coast' },
      { x: track.mapleGate.x, y: track.mapleGate.y + 32, kind: 'maple' },
    ];
    // Pre-bake the soft warm golden forward sight-cone wedge once (zero per-frame gradient alloc).
    const cs = 32;
    this.coneCanvas.width = cs * 2;
    this.coneCanvas.height = cs * 2;
    const cc = this.coneCanvas.getContext('2d')!;
    const cg = cc.createRadialGradient(cs, cs, 2, cs, cs, cs - 2);
    cg.addColorStop(0, 'rgba(255, 236, 148, 0.56)');
    cg.addColorStop(0.6, 'rgba(255, 244, 190, 0.22)');
    cg.addColorStop(1, 'rgba(255, 250, 214, 0)');
    cc.fillStyle = cg;
    cc.beginPath();
    cc.moveTo(cs, cs);
    cc.arc(cs, cs, cs - 2, -Math.PI * 0.5 - 0.46, -Math.PI * 0.5 + 0.46);
    cc.closePath();
    cc.fill();
  }

  bake(surf: SurfThumb): void {
    this.atlas = bakeWorldAtlas(this.track, surf);
    this.lastVW = 0; // force frame & overview rebuild on next draw
  }

  toggle(): void {
    this.expanded = !this.expanded;
    this.togglePulse = 1;
  }

  isExpanded(): boolean {
    return this.expanded;
  }

  hitTest(normX: number, normY: number): boolean {
    if (this.lastVW === 0 || this.lastVH === 0) return false;
    const vx = normX * this.lastVW;
    const vy = normY * this.lastVH;
    return vx >= this.hitX && vx <= this.hitX + this.hitW && vy >= this.hitY && vy <= this.hitY + this.hitH;
  }

  private ensureFrames(vw: number, vh: number): void {
    if (!this.atlas || (vw === this.lastVW && vh === this.lastVH)) return;
    this.lastVW = vw;
    this.lastVH = vh;

    const minDim = Math.min(vw, vh);
    const r = clamp(Math.round(minDim * 0.132), 36, 52);
    this.radius = r;

    // Radar lens scratch canvas (diameter = 2 * r)
    const d = r * 2;
    this.lensCanvas.width = d;
    this.lensCanvas.height = d;
    this.lensCtx = this.lensCanvas.getContext('2d')!;

    // Pre-bake soft floating drop shadow behind circular medallion
    const pad = 11;
    const fw = d + pad * 2;
    const fh = d + pad * 2;
    this.radarShadow.width = fw;
    this.radarShadow.height = fh;
    const sc = this.radarShadow.getContext('2d')!;
    const cx = fw * 0.5;
    const cy = fh * 0.5;
    sc.fillStyle = 'rgba(8, 12, 24, 0.44)';
    sc.beginPath();
    sc.arc(cx + 2, cy + 3, r + 4.8, 0, Math.PI * 2);
    sc.fill();
    sc.fillStyle = 'rgba(8, 12, 24, 0.22)';
    sc.beginPath();
    sc.arc(cx + 2.5, cy + 4, r + 6.4, 0, Math.PI * 2);
    sc.fill();

    // Pre-bake tactile 3D-Mario beveled cream, gold & obsidian circular bezel + glass sheen + compass pip
    this.radarFrame.width = fw;
    this.radarFrame.height = fh;
    const fc = this.radarFrame.getContext('2d')!;

    // Subtle inner lens vignette (makes the map feel recessed under curved glass)
    const innerShade = fc.createRadialGradient(cx, cy, r * 0.72, cx, cy, r);
    innerShade.addColorStop(0, 'rgba(10, 18, 36, 0)');
    innerShade.addColorStop(1, 'rgba(10, 18, 36, 0.34)');
    fc.fillStyle = innerShade;
    fc.beginPath();
    fc.arc(cx, cy, r, 0, Math.PI * 2);
    fc.fill();

    // Glossy curved Nintendo-style highlight arc on upper-left of the glass lens
    fc.save();
    fc.beginPath();
    fc.arc(cx, cy, r - 1, 0, Math.PI * 2);
    fc.clip();
    fc.strokeStyle = 'rgba(255, 252, 240, 0.28)';
    fc.lineWidth = 3.2;
    fc.lineCap = 'round';
    fc.beginPath();
    fc.arc(cx, cy, r - 4.2, Math.PI * 1.12, Math.PI * 1.48);
    fc.stroke();
    fc.strokeStyle = 'rgba(255, 252, 240, 0.16)';
    fc.lineWidth = 2;
    fc.beginPath();
    fc.arc(cx, cy, r - 4.2, Math.PI * 1.54, Math.PI * 1.63);
    fc.stroke();
    fc.restore();

    // Outer dark obsidian ink ring
    fc.strokeStyle = '#121726';
    fc.lineWidth = 7.0;
    fc.beginPath();
    fc.arc(cx, cy, r + 2.3, 0, Math.PI * 2);
    fc.stroke();

    // 3D-shaded glossy cream-ivory enamel bezel ring
    const bezelGrad = fc.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    bezelGrad.addColorStop(0, '#fffdf5');
    bezelGrad.addColorStop(0.45, '#f4e8ce');
    bezelGrad.addColorStop(1, '#b6a586');
    fc.strokeStyle = bezelGrad;
    fc.lineWidth = 3.8;
    fc.beginPath();
    fc.arc(cx, cy, r + 2.3, 0, Math.PI * 2);
    fc.stroke();

    // Warm gold inner chamfer ring (deluxe 3D-Mario emblem accent)
    fc.strokeStyle = 'rgba(232, 178, 68, 0.78)';
    fc.lineWidth = 1.0;
    fc.beginPath();
    fc.arc(cx, cy, r + 0.9, 0, Math.PI * 2);
    fc.stroke();

    // Crisp inner dark hairline
    fc.strokeStyle = '#182034';
    fc.lineWidth = 1.1;
    fc.beginPath();
    fc.arc(cx, cy, r, 0, Math.PI * 2);
    fc.stroke();

    // Tiny subtle cardinal ticks (E, S, W) tucked inside the bezel
    fc.fillStyle = '#6f6454';
    for (const a of [0, Math.PI * 0.5, Math.PI]) {
      const tx = cx + Math.cos(a) * (r + 2.3);
      const ty = cy + Math.sin(a) * (r + 2.3);
      fc.fillRect(Math.round(tx) - 0.5, Math.round(ty) - 0.5, 1.5, 1.5);
    }

    // North compass diamond badge perched slightly above the 12-o'clock rim
    drawCompassBadge(fc, cx, cy - r - 3.6);

    // Pre-bake the full dual-island overview rounded-capsule card (1 drawImage per frame when open!)
    const maxH = clamp(Math.round(vh * 0.6), 148, 228);
    const aspect = ATLAS_W / ATLAS_H;
    const innerH = maxH - 12;
    const innerW = Math.round(innerH * aspect);
    const oPad = 11;
    const ow = innerW + oPad * 2;
    const oh = innerH + oPad * 2;
    this.overviewW = ow;
    this.overviewH = oh;
    this.overviewMapRect = { x: oPad, y: oPad, w: innerW, h: innerH };
    this.overviewCanvas.width = ow;
    this.overviewCanvas.height = oh;
    const oc = this.overviewCanvas.getContext('2d')!;
    const cr = 13;

    // Soft floating drop shadow
    oc.fillStyle = 'rgba(8, 12, 24, 0.46)';
    roundRectPath(oc, oPad - 2 + 2, oPad - 2 + 3, innerW + 4, innerH + 4, cr + 3);
    oc.fill();

    // Clipped illustrated dual-island map
    oc.save();
    roundRectPath(oc, oPad, oPad, innerW, innerH, cr);
    oc.clip();
    oc.imageSmoothingEnabled = true;
    oc.imageSmoothingQuality = 'high';
    oc.drawImage(this.atlas, 0, 0, ATLAS_W, ATLAS_H, oPad, oPad, innerW, innerH);
    // Gentle inner top-left sheen
    const oSheen = oc.createLinearGradient(oPad, oPad, oPad + innerW, oPad + innerH);
    oSheen.addColorStop(0, 'rgba(255, 252, 240, 0.16)');
    oSheen.addColorStop(0.35, 'rgba(255, 252, 240, 0)');
    oSheen.addColorStop(1, 'rgba(8, 14, 28, 0.18)');
    oc.fillStyle = oSheen;
    oc.fillRect(oPad, oPad, innerW, innerH);

    // Bake crisp miniature start-gate pins onto the overview map
    for (const pin of this.pins) {
      const px = oPad + ((pin.x - WORLD_MIN_X) / WORLD_W) * innerW;
      const py = oPad + ((pin.y - WORLD_MIN_Y) / WORLD_H) * innerH;
      this.drawPin(oc, px, py, pin.kind);
    }
    oc.restore();

    // Outer obsidian ink border
    oc.strokeStyle = '#121726';
    oc.lineWidth = 6.6;
    roundRectPath(oc, oPad - 1.7, oPad - 1.7, innerW + 3.4, innerH + 3.4, cr + 1.7);
    oc.stroke();

    // Glossy 3D cream-ivory rounded bezel
    const oBezel = oc.createLinearGradient(oPad, oPad, oPad + innerW, oPad + innerH);
    oBezel.addColorStop(0, '#fffdf5');
    oBezel.addColorStop(0.5, '#f4e8ce');
    oBezel.addColorStop(1, '#b6a586');
    oc.strokeStyle = oBezel;
    oc.lineWidth = 3.5;
    roundRectPath(oc, oPad - 1.7, oPad - 1.7, innerW + 3.4, innerH + 3.4, cr + 1.7);
    oc.stroke();

    // Warm gold inner chamfer
    oc.strokeStyle = 'rgba(232, 178, 68, 0.78)';
    oc.lineWidth = 1.0;
    roundRectPath(oc, oPad - 0.5, oPad - 0.5, innerW + 1, innerH + 1, cr + 0.5);
    oc.stroke();

    // Inner dark hairline
    oc.strokeStyle = '#182034';
    oc.lineWidth = 1.1;
    roundRectPath(oc, oPad, oPad, innerW, innerH, cr);
    oc.stroke();

    // Top north compass pip
    drawCompassBadge(oc, oPad + innerW * 0.5, oPad - 3.2);
  }

  private drawPin(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    kind: LandmarkPin['kind'],
    dirAngle?: number
  ): void {
    if (dirAngle !== undefined) {
      const px = x + Math.cos(dirAngle) * 5.0;
      const py = y + Math.sin(dirAngle) * 5.0;
      const perp = dirAngle + Math.PI * 0.5;
      ctx.fillStyle = '#121726';
      ctx.beginPath();
      ctx.moveTo(px + Math.cos(dirAngle) * 1.4, py + Math.sin(dirAngle) * 1.4);
      ctx.lineTo(x + Math.cos(perp) * 2.9, y + Math.sin(perp) * 2.9);
      ctx.lineTo(x - Math.cos(perp) * 2.9, y - Math.sin(perp) * 2.9);
      ctx.closePath();
      ctx.fill();
    }

    ctx.fillStyle = '#121726';
    ctx.beginPath();
    ctx.arc(x, y, 4.1, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fffaf0';
    ctx.beginPath();
    ctx.arc(x, y, 2.9, 0, Math.PI * 2);
    ctx.fill();

    if (kind === 'coast') {
      ctx.fillStyle = '#181e2e';
      ctx.fillRect(Math.round(x) - 2, Math.round(y) - 2, 2, 2);
      ctx.fillRect(Math.round(x), Math.round(y), 2, 2);
      ctx.fillStyle = '#e63b36';
      ctx.fillRect(Math.round(x), Math.round(y) - 2, 2, 1);
    } else {
      ctx.fillStyle = '#e84a2a';
      ctx.beginPath();
      ctx.arc(x, y, 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffd85c';
      ctx.fillRect(Math.round(x) - 1, Math.round(y) - 1, 2, 2);
    }
  }

  private drawPlayerArrow(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    angle: number,
    paint: PaintFinish,
    scale: number,
    isDrifting: boolean,
    time: number,
    alwaysPulse = false
  ): void {
    if (this.togglePulse > 0.02 || isDrifting || alwaysPulse) {
      const p = this.togglePulse > 0.02 ? 1 - this.togglePulse : (time * (isDrifting ? 2.4 : 1.4)) % 1;
      const alpha = this.togglePulse > 0.02
        ? this.togglePulse * 0.72
        : (1 - p) * (isDrifting ? 0.44 : 0.36);
      const ringR = (5.5 + p * 8.5) * scale;
      ctx.strokeStyle = isDrifting && this.togglePulse <= 0.02
        ? `rgba(255, 224, 130, ${alpha.toFixed(2)})`
        : `rgba(255, 252, 236, ${alpha.toFixed(2)})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(x, y, ringR, 0, Math.PI * 2);
      ctx.stroke();
    }

    const breathe = 1 + Math.sin(time * 4.6) * 0.045 + (isDrifting ? 0.1 : 0);
    const s = scale * breathe;

    const traceDart = () => {
      ctx.beginPath();
      ctx.moveTo(0, -6.4 * s);
      ctx.lineTo(4.9 * s, 4.4 * s);
      ctx.lineTo(0, 2.1 * s);
      ctx.lineTo(-4.9 * s, 4.4 * s);
      ctx.closePath();
    };

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.translate(x + 1, y + 1.4);
    ctx.rotate(angle);
    ctx.fillStyle = 'rgba(8, 12, 24, 0.52)';
    traceDart();
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.translate(x, y);
    ctx.rotate(angle);

    traceDart();
    ctx.strokeStyle = '#111626';
    ctx.lineWidth = 3.6 * scale;
    ctx.stroke();

    ctx.strokeStyle = '#fffdf7';
    ctx.lineWidth = 1.9 * scale;
    ctx.stroke();

    ctx.fillStyle = paint.swatch;
    ctx.fill();

    ctx.fillStyle = paint.swatchHighlight;
    ctx.beginPath();
    ctx.moveTo(0, -5.0 * s);
    ctx.lineTo(-0.3 * s, 1.3 * s);
    ctx.lineTo(-3.4 * s, 3.0 * s);
    ctx.closePath();
    ctx.globalAlpha = 0.55;
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  draw(
    ctx: CanvasRenderingContext2D,
    vw: number,
    vh: number,
    carX: number,
    carY: number,
    carVX: number,
    carVY: number,
    speed: number,
    angle: number,
    isDrifting: boolean,
    paint: PaintFinish,
    time: number,
    dt: number
  ): void {
    if (!this.atlas) return;
    this.ensureFrames(vw, vh);

    const targetExpand = this.expanded ? 1 : 0;
    const animRate = 1 - Math.exp(-13 * dt);
    this.expandAnim = lerp(this.expandAnim, targetExpand, animRate);
    if (Math.abs(this.expandAnim - targetExpand) < 0.004) this.expandAnim = targetExpand;
    this.togglePulse = Math.max(0, this.togglePulse - dt * 2.2);

    const spdNorm = clamp(speed / 415, 0, 1);
    const targetZoom = lerp(1.0, 0.76, spdNorm);
    this.smoothZoom = lerp(this.smoothZoom, targetZoom, 1 - Math.exp(-3.4 * dt));

    const targetLeadX = carVX * 0.42;
    const targetLeadY = carVY * 0.42;
    const leadLerp = 1 - Math.exp(-4.5 * dt);
    this.smoothLeadX = lerp(this.smoothLeadX, targetLeadX, leadLerp);
    this.smoothLeadY = lerp(this.smoothLeadY, targetLeadY, leadLerp);

    const margin = Math.max(8, Math.round(Math.min(vw, vh) * 0.032));
    const inTunnel = tunnelLight(carX, carY);

    // Overview card (full dual-island map)
    if (this.expandAnim > 0.02) {
      const t = this.expandAnim;
      const pop = this.expanded ? clamp(easeOutBack(t), 0, 1.08) : t;
      const ow = this.overviewW;
      const oh = this.overviewH;
      const anchorX = vw - margin;
      const anchorY = vh - margin;

      ctx.save();
      ctx.globalAlpha = clamp(t * 1.15, 0, 0.96);
      ctx.translate(anchorX, anchorY);
      if (pop !== 1) ctx.scale(pop, pop);
      ctx.drawImage(this.overviewCanvas, -ow, -oh);

      const mr = this.overviewMapRect;
      const px = -ow + mr.x + ((carX - WORLD_MIN_X) / WORLD_W) * mr.w;
      const py = -oh + mr.y + ((carY - WORLD_MIN_Y) / WORLD_H) * mr.h;
      this.drawPlayerArrow(ctx, px, py, angle, paint, 0.88, isDrifting, time, true);
      ctx.restore();

      if (this.expanded) {
        this.hitX = anchorX - ow;
        this.hitY = anchorY - oh;
        this.hitW = ow;
        this.hitH = oh;
      }
    }

    // Circular 3D-Mario radar medallion
    if (this.expandAnim < 0.98) {
      const t = 1 - this.expandAnim;
      const pop = !this.expanded ? clamp(easeOutBack(t), 0, 1.06) : t;
      const r = this.radius;
      const d = r * 2;
      const pad = 11;
      const cx = vw - margin - r - 4;
      const cy = vh - margin - r - 4;

      const worldRadius = 860 / this.smoothZoom;
      const pxPerWorld = r / worldRadius;
      const focusX = carX + this.smoothLeadX;
      const focusY = carY + this.smoothLeadY;

      const srcHalf = worldRadius * ATLAS_SCALE;
      let sx = (focusX - WORLD_MIN_X) * ATLAS_SCALE - srcHalf;
      let sy = (focusY - WORLD_MIN_Y) * ATLAS_SCALE - srcHalf;
      let sw = srcHalf * 2;
      let sh = srcHalf * 2;
      let dx = 0;
      let dy = 0;
      let dw = d;
      let dh = d;
      const scaleOut = d / sw;
      if (sx < 0) { dx -= sx * scaleOut; dw += sx * scaleOut; sw += sx; sx = 0; }
      if (sy < 0) { dy -= sy * scaleOut; dh += sy * scaleOut; sh += sy; sy = 0; }
      if (sx + sw > ATLAS_W) { const over = sx + sw - ATLAS_W; sw -= over; dw -= over * scaleOut; }
      if (sy + sh > ATLAS_H) { const over = sy + sh - ATLAS_H; sh -= over; dh -= over * scaleOut; }

      const lc = this.lensCtx;
      lc.clearRect(0, 0, d, d);
      lc.save();
      lc.beginPath();
      lc.arc(r, r, r, 0, Math.PI * 2);
      lc.clip();

      lc.fillStyle = '#185284';
      lc.fillRect(0, 0, d, d);
      if (sw > 0 && sh > 0) {
        lc.imageSmoothingEnabled = true;
        lc.imageSmoothingQuality = 'low';
        lc.drawImage(this.atlas, sx, sy, sw, sh, dx, dy, dw, dh);
      }

      if (inTunnel > 0.02) {
        lc.fillStyle = `rgba(12, 20, 46, ${(inTunnel * 0.34).toFixed(2)})`;
        lc.fillRect(0, 0, d, d);
      }

      const plX = r + (carX - focusX) * pxPerWorld;
      const plY = r + (carY - focusY) * pxPerWorld;

      // Soft warm forward sight-cone wedge (classic 3D Mario radar cue)
      lc.save();
      lc.translate(plX, plY);
      lc.rotate(angle);
      const half = 32 * ((20 + spdNorm * 8) / 30);
      lc.drawImage(this.coneCanvas, -half, -half, half * 2, half * 2);
      lc.restore();

      lc.restore();

      ctx.save();
      ctx.globalAlpha = clamp(t * 1.15, 0, 0.97);
      ctx.translate(cx, cy);
      if (pop !== 1) ctx.scale(pop, pop);
      ctx.drawImage(this.radarShadow, -r - pad, -r - pad);
      ctx.drawImage(this.lensCanvas, -r, -r);
      ctx.drawImage(this.radarFrame, -r - pad, -r - pad);

      // Edge-clamped off-screen landmark badges, nudged clear of the 12-o'clock compass pip.
      for (let i = 0; i < this.pins.length; i++) {
        const pin = this.pins[i];
        const rx = (pin.x - focusX) * pxPerWorld;
        const ry = (pin.y - focusY) * pxPerWorld;
        const dist = Math.hypot(rx, ry);
        const ang = Math.atan2(ry, rx);
        const topClear = Math.max(0, (-Math.sin(ang) - 0.78) / 0.22);
        const clampR = r - 6.2 - topClear * 3.8;
        if (dist > clampR) {
          this.drawPin(ctx, Math.cos(ang) * clampR, Math.sin(ang) * clampR, pin.kind, ang);
        }
      }

      this.drawPlayerArrow(ctx, plX - r, plY - r, angle, paint, 0.98, isDrifting, time);
      ctx.restore();

      if (!this.expanded) {
        this.hitX = cx - r - 6;
        this.hitY = cy - r - 10;
        this.hitW = d + 12;
        this.hitH = d + 16;
      }
    }
  }
}
