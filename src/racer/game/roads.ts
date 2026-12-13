// @ts-nocheck -- imported game code, written for looser TypeScript settings
export interface TrackNode {
  x: number;
  y: number;
  s: number;
  tx: number;
  ty: number;
  nx: number; // unit right-hand normal relative to driving tangent
  ny: number;
  curv: number; // signed smoothed curvature (+ right bend, - left bend)
  halfW: number;
  curbLeft: number; // [0..1] red/cream apex rumble strip blend
  curbRight: number;
  racingOffset: number; // normalized lateral offset [-0.58..0.58] of worn darker apex line
  gravelW: number; // warm sand/gravel runoff width beyond curb
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

const CONTROL_POINTS: readonly [number, number][] = [
  [0, 390],       // straight exit back onto start boulevard
  [0, 20],        // grand checkered start/finish straight
  [0, -420],      // blazing acceleration stretch under overhead gantry
  [58, -890],     // fast entry sweep right
  [480, -1260],   // Sweeping bayfront right-hander
  [1120, -1290],  // gleaming coastal oceanfront boulevard
  [1650, -1040],  // high-speed cliffside bend
  [1830, -560],   // right arc approaching Sakura valley
  [1490, -110],   // iconic flowing left-hand Sakura S-curve
  [1610, 410],    // switchback right launching to east headland
  [2180, 500],    // peninsula flat-out spur
  [2440, 960],    // ultra-wide Harbor Panorama hairpin bowl
  [1920, 1360],   // slingshot hairpin exit
  [1180, 1300],   // sunlit pine ridge fast shadow corridor
  [490, 1210],    // wide flowing stadium sweeper
  [65, 880],      // final apex right curving onto start grid
];

type Waypoints = readonly [number, number][];
export type Circuit = 'coast' | 'maple';
export type RouteId = Circuit | 'bridge' | 'quarry' | 'tunnel' | 'needle';

export interface Point { x: number; y: number }
export interface Projection extends Omit<TrackNode, 'x' | 'y'> {
  dist: number;
  signedDist: number;
  cx: number;
  cy: number;
}
export interface Road {
  id: RouteId;
  nodes: TrackNode[];
  segLen: number;
  totalLength: number;
  closed: boolean;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  project: (x: number, y: number) => Projection;
}
export type Roads = Record<RouteId, Road>;

export const TUNNEL = { x: 1792, north: 706, south: 1108, halfW: 58 };
export const BRIDGE = { north: -2170, south: -1180, halfW: 78, towers: [-1970, -1380] };
export const SEA_DIVIDE = -1790;

export function buildRoads(): Roads {
  const coast = circuit('coast', CONTROL_POINTS, 20);
  const maple = circuit('maple', [
    [0, -2630], [0, -2950], [0, -3330], [215, -3580], [565, -3660],
    [685, -3940], [526, -4260], [766, -4520], [1130, -4490],
    [1480, -4150], [1940, -4200], [2290, -4040], [2330, -3660],
    [1990, -3400], [1640, -3230], [1770, -3030], [2230, -2900],
    [2320, -2590], [1950, -2320], [1420, -2410], [1150, -2700],
    [870, -2680], [548, -2380], [194, -2370],
  ], -2840);

  // Every spur begins and ends inside another road. Keeping the two middle
  // tunnel spans collinear makes the portals exactly as wide as the pavement.
  const bridge = link('bridge', [[0, -665], [0, -2610]], BRIDGE.halfW);
  const quarry = link('quarry', [
    [16, -233], [226, -510], [500, -717], [733, -913], [930, -1122],
    [1108, -1233], [1294, -1244],
  ], 55);
  const tunnel = link('tunnel', [
    [1550, 340], [1680, 502], [1780, 636], [1792, 690], [1792, 814],
    [1792, 1000], [1792, 1120], [1783, 1185], [1678, 1292], [1490, 1350],
  ], TUNNEL.halfW);
  const needle = link('needle', [
    [1172, 1295], [930, 1226], [697, 1055], [486, 1004], [364, 837],
    [208, 761], [146, 584], [28, 373], [0, 246],
  ], 42);
  return { coast, maple, bridge, quarry, tunnel, needle };
}

export function at(road: Road, distance: number, offset = 0): TrackNode {
  const { totalLength, nodes, segLen, closed } = road;
  const s = closed ? ((distance % totalLength) + totalLength) % totalLength : clamp(distance, 0, totalLength);
  const i = Math.min(Math.floor(s / segLen), nodes.length - (closed ? 1 : 2));
  const a = nodes[i];
  const b = nodes[(i + 1) % nodes.length];
  const t = (s - a.s) / segLen;
  const dx = lerp(a.tx, b.tx, t);
  const dy = lerp(a.ty, b.ty, t);
  const norm = Math.hypot(dx, dy);
  const tx = dx / norm;
  const ty = dy / norm;
  return {
    ...a, s, tx, ty, nx: -ty, ny: tx,
    x: lerp(a.x, b.x, t) - ty * offset,
    y: lerp(a.y, b.y, t) + tx * offset,
    halfW: lerp(a.halfW, b.halfW, t),
  };
}

// Resample both loops and open paths at the same distance interval, so
// collision tests, arc-length markings and prop placement share one spline.
function spline(controls: Waypoints, closed: boolean) {
  const nCtrl = controls.length;
  const dense: { x: number; y: number; s: number }[] = [];
  const subSteps = 60;

  let accumS = 0;
  for (let i = 0; i < nCtrl - (closed ? 0 : 1); i++) {
    const p0 = controls[closed ? (i - 1 + nCtrl) % nCtrl : Math.max(0, i - 1)];
    const p1 = controls[i];
    const p2 = controls[(i + 1) % nCtrl];
    const p3 = controls[closed ? (i + 2) % nCtrl : Math.min(i + 2, nCtrl - 1)];
    const last = !closed && i === nCtrl - 2;
    for (let k = 0; k < subSteps + (last ? 1 : 0); k++) {
      const t = k / subSteps;
      const x = catmullRom(p0[0], p1[0], p2[0], p3[0], t);
      const y = catmullRom(p0[1], p1[1], p2[1], p3[1], t);
      if (dense.length > 0) {
        const prev = dense[dense.length - 1];
        accumS += Math.hypot(x - prev.x, y - prev.y);
      }
      dense.push({ x, y, s: accumS });
    }
  }
  const closeDist = Math.hypot(
    dense[0].x - dense[dense.length - 1].x,
    dense[0].y - dense[dense.length - 1].y
  );
  const totalLength = closed ? accumS + closeDist : accumS;

  // Resample uniformly every ~12 world pixels for silky seamless curves, curbs & start striping
  const nodeCount = Math.round(totalLength / 12);
  const segLen = totalLength / nodeCount;
  const rawPts: { x: number; y: number; s: number }[] = [];

  let di = 0;
  for (let i = 0; i < nodeCount + (closed ? 0 : 1); i++) {
    const targetS = i * segLen;
    while (di < dense.length - 1 && dense[di + 1].s < targetS) di++;
    const a = dense[di];
    const b = dense[(di + 1) % dense.length];
    const bs = di === dense.length - 1 ? totalLength : b.s;
    const span = Math.max(1e-5, bs - a.s);
    const frac = (targetS - a.s) / span;
    rawPts.push({
      x: lerp(a.x, b.x, frac),
      y: lerp(a.y, b.y, frac),
      s: targetS,
    });
  }
  return { rawPts, segLen, totalLength };
}

function link(id: RouteId, points: Waypoints, width: number) {
  const { rawPts, segLen, totalLength } = spline(points, false);
  const nodes = rawPts.map((p, i) => {
    const prev = rawPts[Math.max(0, i - 1)];
    const next = rawPts[Math.min(i + 1, rawPts.length - 1)];
    const length = Math.hypot(next.x - prev.x, next.y - prev.y);
    const tx = (next.x - prev.x) / length;
    const ty = (next.y - prev.y) / length;
    const merge = clamp(1 - Math.min(p.s, totalLength - p.s) / 230, 0, 1);
    return {
      ...p, tx, ty, nx: -ty, ny: tx, curv: 0, halfW: width + merge * 19,
      curbLeft: 0, curbRight: 0, racingOffset: 0, gravelW: 6,
    };
  });
  return makeRoad(id, nodes, false, segLen);
}

function circuit(id: Circuit, controls: Waypoints, startY: number): Road {
  const { rawPts, segLen, totalLength } = spline(controls, true);
  const nodeCount = rawPts.length;

  // Position the lap seam on a straight, behind its start line.
  let bestStart = 0;
  let bestStartD = Infinity;
  for (let i = 0; i < nodeCount; i++) {
    const d = Math.hypot(rawPts[i].x, rawPts[i].y - startY);
    if (d < bestStartD) {
      bestStartD = d;
      bestStart = i;
    }
  }

  const ordered: { x: number; y: number; s: number }[] = [];
  for (let i = 0; i < nodeCount; i++) {
    const src = rawPts[(bestStart + i) % nodeCount];
    ordered.push({ x: src.x, y: src.y, s: i * segLen });
  }

  // Compute tangents & raw signed curvature
  const txArr = new Float32Array(nodeCount);
  const tyArr = new Float32Array(nodeCount);
  const rawCurv = new Float32Array(nodeCount);

  for (let i = 0; i < nodeCount; i++) {
    const prev = ordered[(i - 1 + nodeCount) % nodeCount];
    const next = ordered[(i + 1) % nodeCount];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    txArr[i] = dx / len;
    tyArr[i] = dy / len;
  }

  for (let i = 0; i < nodeCount; i++) {
    const p = (i - 2 + nodeCount) % nodeCount;
    const n = (i + 2) % nodeCount;
    const cross = txArr[p] * tyArr[n] - tyArr[p] * txArr[n];
    const dot = clamp(txArr[p] * txArr[n] + tyArr[p] * tyArr[n], -1, 1);
    const dTheta = Math.atan2(cross, dot);
    rawCurv[i] = dTheta / (4 * segLen);
  }

  // Wide Gaussian blur across curvature for silky road widening & apex curb tapering
  const smoothCurv = (idx: number, radius: number): number => {
    let sum = 0;
    let wsum = 0;
    for (let k = -radius; k <= radius; k++) {
      const r = k / (radius * 0.55);
      const w = Math.exp(-r * r);
      sum += rawCurv[(idx + k + nodeCount) % nodeCount] * w;
      wsum += w;
    }
    return sum / wsum;
  };

  const nodes: TrackNode[] = [];
  for (let i = 0; i < nodeCount; i++) {
    const c = smoothCurv(i, 12);
    const cWide = smoothCurv(i, 26);
    const cLead = smoothCurv((i + 9) % nodeCount, 15);
    const cTrail = smoothCurv((i - 10 + nodeCount) % nodeCount, 15);
    const absC = Math.abs(cWide);

    // The mountain course has tighter straights. Both widen at the apexes.
    const halfW = id === 'coast' ? 102 + clamp(absC * 12500, 0, 21) : 86 + clamp(absC * 8800, 0, 19);

    // Red-and-ivory serrated apex rumble strips hugging inside apexes, outside exits & start straight
    const distFromStart = Math.min(ordered[i].s, totalLength - ordered[i].s);
    const startCurb = clamp(1 - (distFromStart - 190) / 70, 0, 1);

    const insideRight = clamp((c - 0.00058) / 0.00062, 0, 1);
    const insideLeft = clamp((-c - 0.00058) / 0.00062, 0, 1);
    const exitLeft = clamp((cTrail - 0.00105) / 0.00075, 0, 1) * 0.92;
    const exitRight = clamp((-cTrail - 0.00105) / 0.00075, 0, 1) * 0.92;

    const curbRight = Math.max(startCurb, insideRight, exitRight);
    const curbLeft = Math.max(startCurb, insideLeft, exitLeft);

    // Ideal subtle darker worn rubber groove naturally arcing from outside into each apex
    const racingOffset = clamp(cLead * 265, -0.52, 0.52);

    const gravelW = id === 'coast' ? 28 + clamp(absC * 9200, 0, 18) : 18 + clamp(absC * 6100, 0, 12);
    const tx = txArr[i];
    const ty = tyArr[i];
    const nx = -ty;
    const ny = tx;

    const { x, y, s } = ordered[i];
    nodes.push({
      x,
      y,
      s,
      tx,
      ty,
      nx,
      ny,
      curv: c,
      halfW,
      curbLeft,
      curbRight,
      racingOffset,
      gravelW,
    });
  }

  return makeRoad(id, nodes, true, segLen);
}

interface Segment {
  a: TrackNode;
  b: TrackNode;
  dx: number;
  dy: number;
  lengthSq: number;
}

function fraction(s: Segment, x: number, y: number) {
  return clamp(((x - s.a.x) * s.dx + (y - s.a.y) * s.dy) / s.lengthSq, 0, 1);
}

function distanceSq(s: Segment, x: number, y: number) {
  const t = fraction(s, x, y);
  const dx = x - (s.a.x + t * s.dx);
  const dy = y - (s.a.y + t * s.dy);
  return dx * dx + dy * dy;
}

function nearest(segments: Segment[], x: number, y: number) {
  let best = segments[0];
  let min = distanceSq(best, x, y);
  for (let i = 1; i < segments.length; i++) {
    const d = distanceSq(segments[i], x, y);
    if (d < min) {
      best = segments[i];
      min = d;
    }
  }
  return best;
}

// If one point on the road beats an entire segment at all four corners,
// it beats it everywhere inside the cell (each pairwise bisector is a line).
function spatialIndex(parent: (x: number, y: number) => Segment[], size: number) {
  const cells = new Map<number, Segment[]>();
  return (wx: number, wy: number) => {
    const ix = Math.floor(wx / size);
    const iy = Math.floor(wy / size);
    const key = (ix << 16) | (iy & 0xffff);
    const cached = cells.get(key);
    if (cached) return cached;
    const x = ix * size;
    const y = iy * size;
    const mx = x + size / 2;
    const my = y + size / 2;
    const segments = parent(mx, my);
    const best = nearest(segments, mx, my);
    const t = fraction(best, mx, my);
    const dx = best.a.x + t * best.dx - x;
    const dy = best.a.y + t * best.dy - y;
    const left = dx * dx + 1e-6;
    const right = (dx - size) ** 2 + 1e-6;
    const top = dy * dy;
    const bottom = (dy - size) ** 2;
    const candidates = segments.filter(s =>
      distanceSq(s, x, y) <= left + top || distanceSq(s, x + size, y) <= right + top ||
      distanceSq(s, x, y + size) <= left + bottom || distanceSq(s, x + size, y + size) <= right + bottom
    );
    cells.set(key, candidates);
    return candidates;
  };
}

function makeRoad(id: RouteId, nodes: TrackNode[], closed: boolean, segLen: number): Road {
  const count = nodes.length - (closed ? 0 : 1);
  const totalLength = segLen * count;
  const segments = nodes.slice(0, count).map((a, i) => {
    const b = nodes[(i + 1) % nodes.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    return { a, b, dx, dy, lengthSq: dx * dx + dy * dy };
  });
  const lookup = spatialIndex(spatialIndex(() => segments, 128), 16);
  const xs = nodes.map(n => n.x);
  const ys = nodes.map(n => n.y);
  return {
    id, nodes, closed, segLen, totalLength,
    minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys),
    project(x, y) {
      const seg = nearest(lookup(x, y), x, y);
      const { a, b } = seg;
      const t = fraction(seg, x, y);
      const cx = a.x + seg.dx * t;
      const cy = a.y + seg.dy * t;
      const dx = lerp(a.tx, b.tx, t);
      const dy = lerp(a.ty, b.ty, t);
      const len = Math.sqrt(dx * dx + dy * dy);
      const tx = dx / len;
      const ty = dy / len;
      const s = a.s + segLen * t;
      return {
        cx, cy, tx, ty, nx: -ty, ny: tx,
        s: closed && s >= totalLength ? 0 : s,
        signedDist: (y - cy) * tx - (x - cx) * ty,
        dist: Math.sqrt((x - cx) ** 2 + (y - cy) ** 2),
        halfW: lerp(a.halfW, b.halfW, t),
        curv: lerp(a.curv, b.curv, t),
        curbLeft: lerp(a.curbLeft, b.curbLeft, t),
        curbRight: lerp(a.curbRight, b.curbRight, t),
        racingOffset: lerp(a.racingOffset, b.racingOffset, t),
        gravelW: lerp(a.gravelW, b.gravelW, t),
      };
    },
  };
}
