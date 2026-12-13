// @ts-nocheck -- imported game code, written for looser TypeScript settings
import { SEA_DIVIDE, TUNNEL } from './roads';
import type { Circuit, Projection, Roads, RouteId } from './roads';

export const CURB_WIDTH = 12;
export const SAND_WIDTH = 56;

export interface TrackSample extends Projection {
  route: RouteId;
  island: Circuit;
  surface: 'asphalt' | 'curb' | 'gravel' | 'grass' | 'sand' | 'water';
  curbSide: -1 | 0 | 1;
  coastSigned: number;
  otherEdge: number;
  runoff: number;
}

export function smoothstep(a: number, b: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function tunnelLight(x: number, y: number) {
  const depth = Math.min(y - TUNNEL.north, TUNNEL.south - y);
  return smoothstep(-18, 54, depth) * (1 - smoothstep(TUNNEL.halfW - 6, TUNNEL.halfW + 9, Math.abs(x - TUNNEL.x)));
}

// Coastlines only depend on the two island outlines, not the inland cuts.
function coastline(island: Circuit, x: number, y: number, n: Projection, warp: number) {
  if (island === 'maple') {
    if (n.signedDist < 0) {
      // World-space contours remain continuous where two headlands meet.
      const bluff = 197 + 25 * Math.sin(x * 0.004 + y * 0.003) + 12 * Math.cos(y * 0.008 - x * 0.004);
      return n.dist - bluff + warp * 0.57;
    }
    const u = (x - 1000) / 365;
    const v = (y + 3390) / 455;
    return (0.82 - Math.sqrt(u * u + v * v)) * 320 + warp;
  }
  if (n.signedDist < 0) {
    const outside = -n.signedDist - (n.halfW + CURB_WIDTH + n.gravelW);
    const northBay = 1 - smoothstep(-1080, -520, y);
    const eastHead = smoothstep(1720, 2180, x);
    const westCoast = 1 - smoothstep(-40, 320, x);
    const southCliff = smoothstep(1050, 1360, y);
    const scenicHug = 68 - northBay * 58 - eastHead * 52 - westCoast * 26 - southCliff * 38;
    return outside - Math.max(4, scenicHug) + warp * 0.42;
  }
  const u = (x - 770) / 430;
  const v = (y - 40) / 480;
  return (0.76 - Math.sqrt(u * u + v * v)) * 320 + warp * 0.55;
}

export function surfaceSampler(roads: Roads, noise: (x: number, y: number) => number, includeLinks = true) {
  const branches = includeLinks ? [roads.bridge, roads.quarry, roads.tunnel, roads.needle] : [];

  return (x: number, y: number): TrackSample => {
    const island = y < SEA_DIVIDE ? 'maple' : 'coast';
    const main = roads[island].project(x, y);
    let road = main;
    let route: RouteId = island;
    let otherEdge = Infinity;
    let edge = main.dist - main.halfW;
    for (let i = 0; i < branches.length; i++) {
      const branch = branches[i];
      if (x < branch.minX - 220 || x > branch.maxX + 220 ||
          y < branch.minY - 220 || y > branch.maxY + 220) continue;
      const alt = branch.project(x, y);
      const altEdge = alt.dist - alt.halfW;
      // The continuous main pavement wins in the overlapping part of a fork.
      // Keep the other distance for tapering lines and dropping curbs at junctions.
      const mainShoulder = edge < CURB_WIDTH + main.gravelW;
      if (edge > 0 && altEdge < edge && (!mainShoulder || altEdge <= 13)) {
        otherEdge = Math.min(otherEdge, edge);
        road = alt;
        edge = altEdge;
        route = branch.id;
      } else {
        otherEdge = Math.min(otherEdge, altEdge);
      }
    }

    const { dist, signedDist, s, cx, cy, tx, ty, nx, ny, halfW, curv, curbLeft, curbRight, racingOffset, gravelW } = road;
    const mainRoad = route === island;
    // Skip 3-octave coastline noise while squarely on pavement (only needed off-road or on the bridge).
    const coastSigned =
      edge <= 0 && route !== 'bridge'
        ? -100
        : coastline(island, x, y, main, (noise(x * 0.0019, y * 0.0019) - 0.5) * 68);
    const bridgeDeck = route === 'bridge' && coastSigned > -18;
    const curbSide = mainRoad && edge > 0 && edge <= CURB_WIDTH && otherEdge > 1 ? (signedDist < 0 ? -1 : 1) : 0;
    const stripe = curbSide === -1 ? curbLeft : curbRight;
    let surface: TrackSample['surface'];
    if (edge <= 0) surface = route === 'quarry' ? 'gravel' : 'asphalt';
    else if (curbSide && stripe > 0.35) surface = 'curb';
    else if (edge <= (bridgeDeck ? 10 : mainRoad ? CURB_WIDTH + gravelW : 13)) surface = 'gravel';
    else if (coastSigned > SAND_WIDTH) surface = 'water';
    else if (coastSigned > 0) surface = 'sand';
    else surface = 'grass';

    // Last resort beyond the visible guardrails: the car cannot reach open water.
    const shore = Math.max(32, edge + SAND_WIDTH - coastSigned - 15);
    const runoff = Math.min(mainRoad ? 110 : 78, shore);
    return {
      dist, signedDist, s, cx, cy, tx, ty, nx, ny, halfW, curv, curbLeft, curbRight, racingOffset, gravelW,
      route, island, surface, curbSide, coastSigned, otherEdge, runoff,
    };
  };
}