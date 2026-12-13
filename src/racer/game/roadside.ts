// @ts-nocheck -- imported game code, written for looser TypeScript settings
import { at, BRIDGE, TUNNEL } from './roads';
import type { Point, Road, Roads, RouteId } from './roads';
import type { PropKind, StartGantry, TrackData, WorldProp } from './track';

export interface Rail {
  a: Point;
  b: Point;
  style: 'steel' | 'vermilion' | 'tunnel' | 'timber';
  index: number;
}

export type Material = 'timber' | 'steel' | 'stone' | 'rubber';
export interface Solid {
  a: Point;
  b: Point;
  radius: number;
  material: Material;
}

export interface Puddle extends Point {
  rx: number;
  ry: number;
  seed: number;
}

export interface Roadside {
  cones: Point[];
  puddles: Puddle[];
  nearSolids: (x: number, y: number) => readonly Solid[];
}

// The same irregular boundary is used for painted reflections and wet tire contacts.
export function puddleDepth(p: Puddle, x: number, y: number): number {
  const dx = (x - p.x) / p.rx;
  const dy = (y - p.y) / p.ry;
  if (Math.abs(dx) > 1.25 || Math.abs(dy) > 1.25) return -1;
  return 0.95 - dx * dx - dy * dy + 0.16 * Math.sin(x * 0.32 + y * 0.23 + p.seed)
    + 0.12 * Math.sin(dx * 4.6 - dy * 5.8 + p.seed) + 0.06 * Math.cos(x * 0.76 - y * 0.41);
}

export function inPuddle(puddles: Puddle[], x: number, y: number) {
  for (const p of puddles) {
    if (Math.abs(x - p.x) < 54 && Math.abs(y - p.y) < 40 && puddleDepth(p, x, y) > 0) return true;
  }
  return false;
}

function courseDetails(roads: Roads) {
  const cones: Point[] = [];
  const puddles: Puddle[] = [];
  function row(route: RouteId, s: number, side: number, count: number, taper = 0) {
    for (let i = 0; i < count; i++) {
      const { x, y } = at(roads[route], s + i * 29, side + i * taper);
      cones.push({ x, y });
    }
  }
  row('coast', -30, -87, 3, 6);
  row('coast', 93, 85, 2, -6);
  row('coast', 315, 30, 3, 18);
  row('coast', 735, -84, 3, 7);
  row('coast', 1190, -100, 3);
  row('coast', 2220, -81, 3, 8);
  row('coast', 3100, 102, 4, -3);
  row('coast', 4480, 49, 3, -6);
  row('coast', 5755, -96, 3, 8);
  row('coast', 7195, 58, 3, -6);
  row('coast', 8250, -105, 3, 4);
  row('quarry', 420, 45, 3, -5);
  row('tunnel', 383, -45, 2);
  row('needle', 483, 34, 2);
  row('bridge', 670, -68, 3, 5);
  row('maple', -38, 75, 3, -5);
  row('maple', 860, -87, 4, 5);
  row('maple', 2190, 78, 3, -4);
  row('maple', 3220, -68, 2);
  row('maple', 5050, 70, 3, -4);
  row('maple', 6610, -78, 3);
  row('maple', 8730, -82, 4, 4);

  function pool(route: RouteId, s: number, side: number, rx: number, ry: number) {
    const { x, y } = at(roads[route], s, side);
    puddles.push({ x, y, rx, ry, seed: puddles.length * 7.17 });
  }
  pool('coast', -26, 60, 23, 9);
  pool('coast', 117, -62, 18, 8);
  pool('coast', 282, 7, 33, 13);
  pool('coast', 572, -72, 20, 12);
  pool('coast', 1640, -45, 35, 14);
  pool('coast', 2700, 38, 25, 19);
  pool('coast', 3660, 14, 32, 23);
  pool('coast', 4820, -52, 38, 14);
  pool('coast', 6470, -26, 28, 18);
  pool('coast', 7940, 56, 32, 13);
  pool('quarry', 910, -19, 21, 11);
  pool('tunnel', 937, 13, 22, 12);
  pool('bridge', 1565, 31, 21, 9);
  pool('needle', 980, 13, 13, 8);
  pool('maple', 246, -42, 25, 15);
  pool('maple', 1623, 15, 23, 15);
  pool('maple', 2147, -45, 33, 18);
  pool('maple', 4050, 43, 23, 16);
  pool('maple', 4610, 6, 35, 15);
  pool('maple', 5770, 26, 26, 19);
  pool('maple', 7750, -45, 39, 19);
  pool('maple', 8930, 39, 24, 10);
  return { cones, puddles };
}

// Expand each footprint by the car's reach once, instead of checking an entire
// island (or allocating a new list of nearby obstacles) at each physics tick.
function collisionGrid(props: WorldProp[], gates: StartGantry[]) {
  const grid = new Map<number, Solid[]>();
  const empty: Solid[] = [];
  const bucket = (v: number) => Math.floor(v / 96);
  const key = (x: number, y: number) => (x << 16) | (y & 65535);
  function add(material: Material, radius: number, a: Point, b: Point = a) {
    const solid = { material, radius, a, b };
    const pad = 36 + radius;
    for (let y = bucket(Math.min(a.y, b.y) - pad); y <= bucket(Math.max(a.y, b.y) + pad); y++) {
      for (let x = bucket(Math.min(a.x, b.x) - pad); x <= bucket(Math.max(a.x, b.x) + pad); x++) {
        const k = key(x, y);
        const group = grid.get(k);
        if (group) group.push(solid);
        else grid.set(k, [solid]);
      }
    }
  }
  for (const p of props) {
    if (p.rail) {
      const { style, a, b } = p.rail;
      const material = style === 'timber' ? 'timber' : style === 'tunnel' ? 'stone' : 'steel';
      add(material, style === 'tunnel' ? 6 : 3, a, b);
    } else if (p.kind === 'rock_lg' || p.kind === 'rock_sm' || p.kind === 'basalt') {
      add('stone', p.kind === 'basalt' ? 21 : p.kind === 'rock_lg' ? 12 : 7, p);
    } else if (p.kind === 'tires') add('rubber', 8, p);
    else if (p.kind === 'chevron' || p.kind === 'marker') add('steel', 4, { x: p.x - 5, y: p.y }, { x: p.x + 5, y: p.y });
    else if (p.kind === 'bollard' || p.kind === 'lamp' || p.kind === 'lantern') add('steel', 3.5, p);
    else if (p.kind !== 'bush') add('timber', p.radius > 20 ? 8 : 6, p);
  }
  for (const side of [-1, 1]) {
    for (const g of gates) {
      add('steel', 6, { x: g.x + g.nx * side * g.halfSpan, y: g.y + g.ny * side * g.halfSpan });
    }
    for (const y of BRIDGE.towers) add('steel', 11, { x: side * 89, y });
    // Continuous stone portal walls. The drawing and collision share the same
    // inner face, so the detailed masonry below is not just scenery.
    const wallX = TUNNEL.x + side * (TUNNEL.halfW + 8);
    add('stone', 7, { x: wallX, y: TUNNEL.north }, { x: wallX, y: TUNNEL.south });
  }
  return (x: number, y: number) => grid.get(key(bucket(x), bucket(y))) ?? empty;
}

export function buildRoadside(
  roads: Roads, props: WorldProp[], sample: TrackData['sample'],
  gantry: StartGantry, mapleGate: StartGantry, random: () => number
): Roadside {
  let id = props.length + 1;
  const branches = [roads.quarry, roads.needle, roads.tunnel, roads.bridge];
  for (let i = props.length - 1; i >= 0; i--) {
    const p = props[i];
    if (branches.some(road => {
      const n = road.project(p.x, p.y);
      return n.dist < n.halfW + 14 + p.radius;
    })) props.splice(i, 1);
  }

  function place(kind: PropKind, pt: Point, radius: number, height: number, variant = 0, rail?: Rail) {
    const p: WorldProp = {
      id: id++, kind, x: pt.x, y: pt.y, radius, shadowHeight: height,
      shadowRadius: radius + 2, castShadow: !rail, phase: random() * Math.PI * 2,
      variant, dirX: 0, dirY: 0, rail,
    };
    props.push(p);
    return p;
  }

  function free(pt: Point, radius: number) {
    return !props.some(p => (p.x - pt.x) ** 2 + (p.y - pt.y) ** 2 < (radius + p.radius) ** 2);
  }

  function rail(a: Point, b: Point, style: Rail['style'], index: number) {
    const p = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    place('rail', p, 9, 8, 0, { a, b, style, index });
  }

  function guard(road: Road, from: number, to: number, side: number, style: Rail['style']) {
    const count = Math.ceil((to - from) / 22);
    let prev: Point | undefined;
    for (let i = 0; i <= count; i++) {
      const s = from + (to - from) * i / count;
      const pt = at(road, s, side * (at(road, s).halfW + (road.closed ? 25 : 6)));
      const edge = sample(pt.x, pt.y);
      if (edge.route !== road.id || edge.otherEdge < 14 || edge.dist - edge.halfW < 3) {
        prev = undefined;
        continue;
      }
      if (prev) rail(prev, pt, style, i);
      prev = pt;
    }
  }

  // Only the dangerous shoulders get fencing. Forks and most gravel runoff stay open.
  for (const [a, b] of [[1290, 1720], [2370, 2910], [3030, 3370], [5040, 5620], [5950, 6330], [6690, 7140], [7820, 8420]]) {
    guard(roads.coast, a, b, -1, 'steel');
  }
  for (const [a, b, side] of [[410, 990, -1], [1290, 1750, 1], [1880, 2720, -1], [3080, 3510, 1],
    [3780, 4700, -1], [4860, 5410, 1], [5830, 6380, -1], [7050, 7490, -1], [7710, 8130, 1], [8350, 8720, -1]]) {
    guard(roads.maple, a, b, side, 'timber');
  }
  guard(roads.needle, 520, 730, -1, 'steel');
  guard(roads.needle, 814, 1090, 1, 'steel');

  for (const side of [-1, 1]) {
    const x = side * (BRIDGE.halfW + 6);
    const start = side < 0 ? -2370 : -2260;
    const end = side < 0 ? -974 : -1160;
    for (let y = start; y < end; y += 24) {
      rail({ x, y }, { x, y: Math.min(y + 24, end) }, 'vermilion', (y - start) / 24);
    }
  }

  function tires(road: Road, from: number, count: number, side: number) {
    for (let i = 0; i < count; i++) {
      const s = from + i * 16;
      const p = at(road, s, side * (at(road, s).halfW + (road.closed ? 21 : 10)));
      const edge = sample(p.x, p.y);
      if (edge.dist - edge.halfW >= 6) place('tires', p, 8, 12, i % 4 < 2 ? 0 : 1);
    }
  }
  tires(roads.coast, -118, 6, 1);
  tires(roads.coast, 354, 6, -1);
  tires(roads.coast, 3830, 7, 1);
  tires(roads.needle, 487, 11, 1);
  tires(roads.needle, 884, 9, -1);
  tires(roads.needle, 1110, 7, 1);
  tires(roads.maple, 1520, 10, -1);
  tires(roads.maple, 5160, 7, -1);
  tires(roads.maple, 6860, 8, 1);

  // Roadside pictograms: maple leaf, coastal waves, stone portal, gravel and switchback.
  const markers: [number, number, number][] = [
    [-131, -711, 0], [125, -1222, 1], [139, -257, 3],
    [1639, 588, 2], [1081, 1167, 4], [-135, -2560, 1],
  ];
  for (const [x, y, icon] of markers) {
    for (let i = props.length - 1; i >= 0; i--) {
      const p = props[i];
      if (!p.rail && Math.hypot(p.x - x, p.y - y) < 20 + p.radius) props.splice(i, 1);
    }
    place('marker', { x, y }, 14, 23, icon);
  }

  // A few additional pines and cliff rocks outline the cuts on the old island.
  for (const road of [roads.quarry, roads.tunnel, roads.needle]) {
    for (let s = 350; s < road.totalLength - 245; s += 39) {
      for (const side of [-1, 1]) {
        const pt = at(road, s, side * (at(road, s).halfW + 34 + 22 * random()));
        const q = sample(pt.x, pt.y);
        if (q.dist - q.halfW < 26 || !free(pt, 17)) continue;
        const rock = random() < 0.48;
        place(rock ? 'rock_lg' : 'pine_sm', pt, rock ? 15 : 19, rock ? 10 : 26, Math.floor(random() * 3));
      }
    }
  }

  const maple = roads.maple;
  for (const side of [-1, 1]) {
    for (let s = 0; s < maple.totalLength; s += 205) {
      const p = at(maple, s, side * (at(maple, s).halfW + 22));
      const q = sample(p.x, p.y);
      if (q.dist < q.halfW + 10 || !free(p, 9)) continue;
      const lamp = place('lantern', p, 6, 23);
      lamp.dirX = -side * p.nx;
      lamp.dirY = -side * p.ny;
    }
    for (let tier = 0; tier < 3; tier++) {
      for (let s = 0; s < maple.totalLength; s += 32 + random() * 13) {
        const p = at(maple, s, side * (at(maple, s).halfW + 52 + tier * 62 + random() * 32));
        const q = sample(p.x, p.y);
        if (q.dist < q.halfW + 34 || q.coastSigned > 6) continue;
        const r = random();
        const kind = r < 0.52 ? 'maple' : r < 0.76 ? 'cedar' : r < 0.89 ? 'basalt' : 'bush';
        const radius = kind === 'bush' ? 12 : kind === 'cedar' ? 17 : 25;
        if (!free(p, radius * 0.85)) continue;
        const autumnTint = Math.sin(s / 188) + (random() - 0.5) * 1.6;
        const variant = kind === 'maple' ? (autumnTint < -0.3 ? 0 : autumnTint > 0.5 ? 1 : 2) : Math.floor(random() * 3);
        place(kind, p, radius, kind === 'maple' ? 40 : kind === 'cedar' ? 44 : kind === 'basalt' ? 23 : 8, variant);
      }
    }
  }
  return { ...courseDetails(roads), nearSolids: collisionGrid(props, [gantry, mapleGate]) };
}