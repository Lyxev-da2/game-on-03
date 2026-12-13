// @ts-nocheck -- imported game code, written for looser TypeScript settings
import type { CarState, PhysicsEvents } from './physics';
import type { Material } from './roadside';
import type { TrackData } from './track';

export const BODY_RADIUS = 13.5;
export const AXIS_HALF = 14;

// The car is a capsule swept along its longitudinal axis. At 120 Hz even
// the fastest step travels less than four pixels, well inside its radius.
export function resolveContacts(
  car: CarState, track: TrackData, fx: number, fy: number, events: PhysicsEvents
) {
  const solids = track.nearSolids(car.x, car.y);
  if (!solids.length) return;
  let deepest = 0;
  let normalX = 0;
  let normalY = 0;
  let offset = 0;
  let material: Material = 'stone';

  // On disjoint line segments the nearest pair must contain an endpoint.
  // Test both bumpers and both ends of a guardrail; trunks are zero-length rails.
  function test(x: number, y: number, along: number, radius: number, kind: Material) {
    const dx = car.x + fx * along - x;
    const dy = car.y + fy * along - y;
    const d2 = dx * dx + dy * dy;
    if (d2 >= radius * radius) return;
    const d = Math.sqrt(d2);
    if (radius - d <= deepest) return;
    deepest = radius - d;
    normalX = d > 1e-6 ? dx / d : -fx;
    normalY = d > 1e-6 ? dy / d : -fy;
    offset = along;
    material = kind;
  }

  for (let pass = 0; pass < 4; pass++) {
    deepest = 0;
    for (const o of solids) {
      const { a, b } = o;
      const radius = BODY_RADIUS + o.radius;
      const first = (a.x - car.x) * fx + (a.y - car.y) * fy;
      test(a.x, a.y, Math.max(-AXIS_HALF, Math.min(AXIS_HALF, first)), radius, o.material);
      if (a === b) continue;
      const last = (b.x - car.x) * fx + (b.y - car.y) * fy;
      test(b.x, b.y, Math.max(-AXIS_HALF, Math.min(AXIS_HALF, last)), radius, o.material);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lengthSq = dx * dx + dy * dy;
      for (let s = -AXIS_HALF; s <= AXIS_HALF; s += 2 * AXIS_HALF) {
        const t = ((car.x + fx * s - a.x) * dx + (car.y + fy * s - a.y) * dy) / lengthSq;
        if (t > 0 && t < 1) test(a.x + t * dx, a.y + t * dy, s, radius, o.material);
      }
    }
    if (!deepest) break;
    car.x += normalX * (deepest + 0.03);
    car.y += normalY * (deepest + 0.03);
    car.contactTime = 0.24;
    const inward = -(car.vx * normalX + car.vy * normalY);
    if (inward <= 0) continue;

    // Remove only the inward velocity. A side scrape keeps its forward speed,
    // while a direct hit rebounds just enough to let the player steer away.
    const speed = Math.hypot(car.vx, car.vy);
    const impact = Math.min(inward / 260, 1);
    const bounce = impact * restitution(material);
    const friction = 1 - 0.12 * impact * inward / speed;
    car.vx = (car.vx + normalX * inward) * friction + normalX * inward * bounce;
    car.vy = (car.vy + normalY * inward) * friction + normalY * inward * bounce;
    const side = normalY * fx - normalX * fy;
    car.omega += side * (offset / AXIS_HALF) * impact * 1.1;
    if (car.impactDelay > 0 || inward < 13) continue;
    car.impactDelay = 0.095;
    car.rollVel -= side * impact * 15;
    car.heaveVel += impact * 9;
    events.wallScrape = {
      material, intensity: Math.max(impact, Math.min(0.28, speed / 1300)),
      x: car.x + fx * offset - normalX * BODY_RADIUS,
      y: car.y + fy * offset - normalY * BODY_RADIUS,
    };
  }
}

function restitution(material: Material) {
  return material === 'rubber' ? 0.32 : material === 'timber' ? 0.18 : 0.13;
}