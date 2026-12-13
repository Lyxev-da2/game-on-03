// @ts-nocheck -- imported game code, written for looser TypeScript settings
import { buildRoads } from './roads';
import type { Roads, Road, TrackNode } from './roads';
import { CURB_WIDTH, SAND_WIDTH, surfaceSampler } from './surfaces';
import type { TrackSample } from './surfaces';
import { buildRoadside } from './roadside';
import type { Roadside, Rail } from './roadside';

export { CURB_WIDTH } from './surfaces';
export type { TrackSample } from './surfaces';

export const SQUASH_Y = 0.86;

// Consistent golden-hour upper-left sunlight shadow throw vector in ground world space
export const SHADOW_DIR_X = 1.24;
export const SHADOW_DIR_Y = 0.62;

export type PropKind =
  | 'pine_lg'
  | 'pine_sm'
  | 'sakura_lg'
  | 'sakura_sm'
  | 'cypress'
  | 'rock_lg'
  | 'rock_sm'
  | 'bush'
  | 'lamp'
  | 'chevron'
  | 'bollard'
  | 'maple'
  | 'cedar'
  | 'basalt'
  | 'lantern'
  | 'marker'
  | 'tires'
  | 'rail';

export interface WorldProp {
  id: number;
  rail?: Rail;
  kind: PropKind;
  x: number;
  y: number;
  variant: number;
  phase: number;
  // Angle used for apex chevron orientation or lamp arm direction toward road
  dirX: number;
  dirY: number;
  radius: number;
  castShadow: boolean;
  shadowRadius: number;
  shadowHeight: number;
}

export interface SakuraEmitter {
  autumn?: boolean;
  x: number;
  y: number;
  radius: number;
}

export interface RoadArrow {
  s: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  turnDir: -1 | 1; // -1 curving left, +1 curving right
}

export interface StartGantry {
  s: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  halfSpan: number;
}

export interface TrackData extends Roadside {
  roads: Roads;
  mapleGate: StartGantry;
  nodes: TrackNode[];
  totalLength: number;
  segLen: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  startPos: { x: number; y: number; angle: number };
  gantry: StartGantry;
  props: WorldProp[];
  sakuraEmitters: SakuraEmitter[];
  lamps: { x: number; y: number; poolX: number; poolY: number }[];
  arrows: RoadArrow[];
  sample: (wx: number, wy: number) => TrackSample;
  queryPropsInRect: (minX: number, minY: number, maxX: number, maxY: number, out?: WorldProp[]) => WorldProp[];
}

// Seeded crisp PRNG (Mulberry32) for deterministic hand-composed world layout
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// Smooth organic 2D value noise for dreamy natural coastlines, meadow waves & elevation bands
export function hash2(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function valueNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

export function fbm2(x: number, y: number): number {
  return (
    valueNoise2(x, y) * 0.62 +
    valueNoise2(x * 2.07 + 19.3, y * 2.03 - 11.7) * 0.27 +
    valueNoise2(x * 4.31 - 7.1, y * 4.19 + 23.4) * 0.11
  );
}

function gantryFor(road: Road): StartGantry {
  const n = road.nodes[Math.round(92 / road.segLen)];
  return { ...n, halfSpan: n.halfW + CURB_WIDTH + 10 };
}

function cornerMarks(road: Road) {
  const { nodes, totalLength } = road;
  const nodeCount = nodes.length;
  const arrows: RoadArrow[] = [];
  let arrowCooldown = 0;
  for (let i = 0; i < nodeCount; i++) {
    if (arrowCooldown > 0) {
      arrowCooldown--;
      continue;
    }
    const look = nodes[(i + 15) % nodeCount];
    if (Math.abs(look.curv) > 0.00142) {
      const turnDir: -1 | 1 = look.curv > 0 ? 1 : -1;
      for (const offset of [-5, 0, 5]) {
        const an = nodes[(i + offset + nodeCount) % nodeCount];
        if (Math.min(an.s, totalLength - an.s) < 160) continue;
        arrows.push({
          s: an.s,
          x: an.x,
          y: an.y,
          tx: an.tx,
          ty: an.ty,
          nx: an.nx,
          ny: an.ny,
          turnDir,
        });
      }
      arrowCooldown = 46;
    }
  }
  return arrows;
}

export function buildTrack(): TrackData {
  const roads = buildRoads();
  const { nodes, segLen, totalLength, minX, minY, maxX, maxY } = roads.coast;
  const nodeCount = nodes.length;
  const startNode = nodes[0];
  const startAngle = Math.atan2(startNode.tx, -startNode.ty);
  const gantry = gantryFor(roads.coast);
  const mapleGate = gantryFor(roads.maple);
  const arrows = [...cornerMarks(roads.coast), ...cornerMarks(roads.maple)];
  // Lay out the original island before cutting new junctions into it, so that
  // the same seed keeps all of the established groves in place.
  const sample = surfaceSampler(roads, fbm2, false);
  // --------------------------------------------------------------------------
  // Deterministic handcrafted scenic prop composition (pines, sakura blossom
  // cherry trees, cypress, warm amber lantern poles, apex chevron boards, bollards)
  // --------------------------------------------------------------------------
  const rng = mulberry32(19890717);
  const props: WorldProp[] = [];
  let nextId = 1;

  const canPlace = (x: number, y: number, pad: number, minTrackExtra: number, allowSand = false): boolean => {
    const info = sample(x, y);
    if (info.dist < info.halfW + CURB_WIDTH + minTrackExtra) return false;
    if (info.coastSigned > (allowSand ? SAND_WIDTH - 12 : -10)) return false;
    // Keep tight clearance directly around start/finish gantry arch pillars
    if (Math.hypot(x - gantry.x, y - gantry.y) < gantry.halfSpan + 38 && Math.abs((x - gantry.x) * gantry.tx + (y - gantry.y) * gantry.ty) < 62) {
      return false;
    }
    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      if (Math.hypot(x - p.x, y - p.y) < p.radius + pad) return false;
    }
    return true;
  };

  // 1. Frame the opening start/finish sunlit boulevard intentionally with iconic lush sakura & warm lanterns!
  const heroStartPlacements: { sOff: number; side: -1 | 1; extra: number; kind: PropKind }[] = [
    { sOff: -78, side: -1, extra: 46, kind: 'sakura_lg' },
    { sOff: -56, side: 1, extra: 50, kind: 'pine_lg' },
    { sOff: 6, side: 1, extra: 48, kind: 'sakura_lg' },
    { sOff: 174, side: -1, extra: 44, kind: 'sakura_lg' },
    { sOff: 184, side: 1, extra: 48, kind: 'pine_lg' },
    { sOff: 264, side: -1, extra: 48, kind: 'pine_sm' },
    { sOff: 254, side: 1, extra: 44, kind: 'sakura_sm' },
    { sOff: 336, side: -1, extra: 46, kind: 'cypress' },
    { sOff: 344, side: 1, extra: 46, kind: 'sakura_lg' },
  ];
  for (const h of heroStartPlacements) {
    const idx = ((Math.round(h.sOff / segLen) % nodeCount) + nodeCount) % nodeCount;
    const n = nodes[idx];
    const dist = n.halfW + CURB_WIDTH + h.extra;
    const x = n.x + n.nx * h.side * dist;
    const y = n.y + n.ny * h.side * dist;
    const isLarge = h.kind.endsWith('_lg');
    props.push({
      id: nextId++,
      kind: h.kind,
      x,
      y,
      variant: Math.floor(rng() * 3),
      phase: rng() * Math.PI * 2,
      dirX: 0,
      dirY: 0,
      radius: isLarge ? 26 : 19,
      castShadow: true,
      shadowRadius: h.kind === 'cypress' ? 14 : isLarge ? 30 : 22,
      shadowHeight: h.kind === 'cypress' ? 42 : isLarge ? 36 : 26,
    });
  }

  // 2. Warm golden-amber coastal street lamp posts spaced rhythmically along the sweeping tarmac shoulder
  const lampStep = Math.round(255 / segLen);
  for (let i = 0; i < nodeCount; i += lampStep) {
    const n = nodes[i];
    if (Math.abs(n.s - gantry.s) < 95) continue;
    // Place on alternating or outer scenic rim for effortless speed rhythm
    const side: -1 | 1 = (Math.floor(i / lampStep) & 1) === 0 ? -1 : 1;
    const d = n.halfW + CURB_WIDTH + 14;
    const x = n.x + n.nx * side * d;
    const y = n.y + n.ny * side * d;
    if (sample(x, y).dist < n.halfW + CURB_WIDTH + 8) continue;
    const inwardX = -n.nx * side;
    const inwardY = -n.ny * side;
    props.push({
      id: nextId++,
      kind: 'lamp',
      x,
      y,
      variant: 0,
      phase: rng() * Math.PI * 2,
      dirX: inwardX,
      dirY: inwardY,
      radius: 8,
      castShadow: true,
      shadowRadius: 6,
      shadowHeight: 34,
    });
  }

  // 3. Crisp red-and-ivory trackside apex chevron boards lining outside sweeping curves
  let chevSkip = 0;
  for (let i = 0; i < nodeCount; i++) {
    if (chevSkip > 0) {
      chevSkip--;
      continue;
    }
    const n = nodes[i];
    if (Math.abs(n.curv) > 0.00148) {
      // Outside of a right turn (+curv) is left (-1); outside of a left turn (-curv) is right (+1)
      const outSide: -1 | 1 = n.curv > 0 ? -1 : 1;
      const d = n.halfW + CURB_WIDTH + n.gravelW - 4;
      const x = n.x + n.nx * outSide * d;
      const y = n.y + n.ny * outSide * d;
      if (canPlace(x, y, 12, n.gravelW - 10, true)) {
        // Point signboard chevrons along the actual screen-space curve bend direction!
        const nextN = nodes[(i + 8) % nodeCount];
        const screenRight = nextN.tx - n.tx >= 0 ? 1 : 0;
        props.push({
          id: nextId++,
          kind: 'chevron',
          x,
          y,
          variant: screenRight,
          phase: 0,
          dirX: n.tx,
          dirY: n.ty,
          radius: 10,
          castShadow: true,
          shadowRadius: 8,
          shadowHeight: 10,
        });
      }
      chevSkip = 5;
    }
  }

  // 4. Low weathered cream seaside parapet bollards framing scenic oceanfront stretches
  const bollardStep = 4;
  for (let i = 0; i < nodeCount; i += bollardStep) {
    const n = nodes[i];
    const d = n.halfW + CURB_WIDTH + n.gravelW + 20;
    const x = n.x - n.nx * d;
    const y = n.y - n.ny * d;
    const info = sample(x, y);
    if (info.coastSigned > -32 && info.coastSigned < SAND_WIDTH - 18 && canPlace(x, y, 11, n.gravelW + 8, true)) {
      props.push({
        id: nextId++,
        kind: 'bollard',
        x,
        y,
        variant: 0,
        phase: 0,
        dirX: n.tx,
        dirY: n.ty,
        radius: 6,
        castShadow: true,
        shadowRadius: 5,
        shadowHeight: 8,
      });
    }
  }

  // 5. Lush themed corridor trees (Sakura blossom groves along S-curves & start straight,
  // coastal umbrella pines casting rich golden-hour shadow bands across sunset pine ridge!)
  for (let i = 0; i < nodeCount; i += 3) {
    const n = nodes[i];
    const inSakuraZone =
      Math.hypot(n.x - 1540, n.y - 80) < 640 ||
      Math.hypot(n.x - 0, n.y + 180) < 520 ||
      Math.hypot(n.x - 2160, n.y - 1060) < 420;

    for (const side of [-1, 1] as const) {
      // Leave graceful ocean vista windows open along the northern seaside edge
      if (side === -1 && n.y < -1020 && rng() < 0.72) continue;
      if (side === -1 && n.x > 2150 && rng() < 0.65) continue;

      const layers = side === 1 ? 3 : 2;
      for (let tier = 0; tier < layers; tier++) {
        if (rng() < (tier === 0 ? 0.36 : 0.42)) continue;
        const extra = n.gravelW + 22 + tier * 62 + rng() * 52;
        const jitterS = (rng() - 0.5) * 34;
        const x = n.x + n.nx * side * extra + n.tx * jitterS;
        const y = n.y + n.ny * side * extra + n.ty * jitterS;

        let kind: PropKind;
        const roll = rng();
        if (inSakuraZone && roll < 0.56) {
          kind = roll < 0.34 ? 'sakura_lg' : 'sakura_sm';
        } else if (roll < 0.44) {
          kind = 'pine_lg';
        } else if (roll < 0.68) {
          kind = 'pine_sm';
        } else if (roll < 0.8) {
          kind = 'cypress';
        } else if (roll < 0.91) {
          kind = 'bush';
        } else {
          kind = roll < 0.96 ? 'rock_lg' : 'rock_sm';
        }

        const isLarge = kind.endsWith('_lg');
        const radius =
          kind === 'bush' || kind === 'rock_sm'
            ? 12
            : kind === 'rock_lg'
              ? 16
              : kind === 'cypress'
                ? 15
                : isLarge
                  ? 26
                  : 20;

        if (!canPlace(x, y, radius, n.gravelW + 14, kind.startsWith('rock'))) continue;
        props.push({
          id: nextId++,
          kind,
          x,
          y,
          variant: Math.floor(rng() * 3),
          phase: rng() * Math.PI * 2,
          dirX: 0,
          dirY: 0,
          radius,
          castShadow: true,
          shadowRadius:
            kind === 'bush'
              ? 12
              : kind === 'rock_sm'
                ? 9
                : kind === 'rock_lg'
                  ? 15
                  : kind === 'cypress'
                    ? 14
                    : isLarge
                      ? 31
                      : 22,
          shadowHeight:
            kind === 'bush'
              ? 9
              : kind === 'rock_sm'
                ? 6
                : kind === 'rock_lg'
                  ? 11
                  : kind === 'cypress'
                    ? 46
                    : isLarge
                      ? 40
                      : 28,
        });
      }
    }
  }

  // 6. Scatter picturesque boulders along sandy shoreline coves & deeper inland pine park clusters
  for (let k = 0; k < 220; k++) {
    const x = lerp(minX - 240, maxX + 240, rng());
    const y = lerp(minY - 240, maxY + 240, rng());
    const info = sample(x, y);
    if (info.dist < info.halfW + CURB_WIDTH + info.gravelW + 46) continue;
    if (info.coastSigned > SAND_WIDTH - 4) continue;
    const onSand = info.coastSigned > -4;
    const kind: PropKind = onSand
      ? rng() < 0.55
        ? 'rock_sm'
        : 'rock_lg'
      : rng() < 0.24
        ? 'sakura_lg'
        : rng() < 0.62
          ? 'pine_lg'
          : rng() < 0.84
            ? 'cypress'
            : 'bush';
    const radius = kind.endsWith('_lg') ? 26 : 16;
    if (!canPlace(x, y, radius, info.gravelW + 30, onSand)) continue;
    props.push({
      id: nextId++,
      kind,
      x,
      y,
      variant: Math.floor(rng() * 3),
      phase: rng() * Math.PI * 2,
      dirX: 0,
      dirY: 0,
      radius,
      castShadow: true,
      shadowRadius: kind.startsWith('rock') ? 12 : kind === 'cypress' ? 14 : 29,
      shadowHeight: kind.startsWith('rock') ? 9 : kind === 'cypress' ? 44 : 36,
    });
  }

  const roadSample = surfaceSampler(roads, fbm2);
  const features = buildRoadside(roads, props, roadSample, gantry, mapleGate, mulberry32(715));
  const sakuraEmitters: SakuraEmitter[] = [];
  const lamps = [];
  for (const p of props) {
    if (p.kind.startsWith('sakura') || p.kind === 'maple') {
      sakuraEmitters.push({ x: p.x, y: p.y, radius: p.shadowRadius, autumn: p.kind === 'maple' });
    } else if (p.kind === 'lamp' || p.kind === 'lantern') {
      const length = p.kind === 'lamp' ? 34 : 5;
      lamps.push({ x: p.x, y: p.y, poolX: p.x + p.dirX * length, poolY: p.y + p.dirY * length });
    }
  }

  // Spatial bucket index for instant culling of visible trees/props per frame (integer keys, zero alloc)
  const PCELL = 256;
  const propMap = new Map<number, WorldProp[]>();
  const cellKey = (cx: number, cy: number) => (cx << 16) | (cy & 0xffff);
  for (const p of props) {
    const key = cellKey(Math.floor(p.x / PCELL), Math.floor(p.y / PCELL));
    let list = propMap.get(key);
    if (!list) {
      list = [];
      propMap.set(key, list);
    }
    list.push(p);
  }

  const queryPropsInRect = (
    rx0: number,
    ry0: number,
    rx1: number,
    ry1: number,
    out: WorldProp[] = []
  ): WorldProp[] => {
    out.length = 0;
    const cx0 = Math.floor(rx0 / PCELL);
    const cy0 = Math.floor(ry0 / PCELL);
    const cx1 = Math.floor(rx1 / PCELL);
    const cy1 = Math.floor(ry1 / PCELL);
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const list = propMap.get(cellKey(cx, cy));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          if (p.x >= rx0 && p.x <= rx1 && p.y >= ry0 && p.y <= ry1) {
            out.push(p);
          }
        }
      }
    }
    return out;
  };

  return {
    ...features,
    roads,
    mapleGate,
    nodes,
    totalLength,
    segLen,
    minX: Math.min(minX, roads.maple.minX),
    maxX: Math.max(maxX, roads.maple.maxX),
    minY: roads.maple.minY,
    maxY,
    startPos: { x: startNode.x, y: startNode.y, angle: startAngle },
    gantry,
    props,
    sakuraEmitters,
    lamps,
    arrows,
    sample: roadSample,
    queryPropsInRect,
  };
}
