// @ts-nocheck -- imported game code, written for looser TypeScript settings
import type { TrackData, TrackSample } from './track';
import { inPuddle, type Material } from './roadside';
import { resolveContacts } from './collision';

export interface InputState {
  throttle: number; // [0..1]
  brake: number; // [0..1]
  steer: number; // [-1 left .. +1 right]
  handbrake: boolean;
}

export interface WheelPoint {
  x: number;
  y: number;
  surface: TrackSample['surface'];
  wet: boolean;
}

export interface CarState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number; // 0 = North (-Y), +clockwise
  omega: number;
  speed: number;
  vFwd: number;
  vLat: number;
  slipAngle: number; // radians between heading & velocity vector

  steerSmoothed: number;
  steerVisual: number; // animated front wheel counter-steer angle

  isDrifting: boolean;
  driftDir: -1 | 0 | 1; // direction nose is pitched into during slide
  driftStrength: number; // [0..1] visual intensity of slip & tire smoke
  driftCharge: number; // accumulated drift duration seconds
  driftTier: 0 | 1 | 2 | 3;

  boostTimer: number;
  boostTier: 0 | 1 | 2 | 3;

  gear: number; // 1..6
  rpm: number; // [0.16..1.0]
  shiftCutTimer: number;
  throttleWasOff: boolean;

  // Damped coilover suspension kinematics driving real 17-layer sprite-stack offsets
  roll: number;
  rollVel: number;
  pitch: number;
  pitchVel: number;
  heave: number;
  heaveVel: number;

  brakeVisual: number;
  reversing: boolean;
  wasStanding: boolean;
  sunLit: number;
  surface: TrackSample['surface'];
  curbPhase: number;
  idleTime: number;
  contactTime: number;
  impactDelay: number;

  wheels: [WheelPoint, WheelPoint, WheelPoint, WheelPoint]; // FL, FR, RL, RR
  prevWheels: [WheelPoint, WheelPoint, WheelPoint, WheelPoint];
  exhausts: [{ x: number; y: number }, { x: number; y: number }];
}

export interface PhysicsEvents {
  gearShiftPop: boolean;
  offThrottlePop: boolean;
  boostTriggeredTier: 0 | 1 | 2 | 3;
  launchChirp: boolean;
  curbIntensity: number;
  curbPulse: boolean;
  wallScrape: { x: number; y: number; intensity: number; material: Material } | null;
  splash: number;
  coneHit: number;
}

const WHEEL_HALF_TRACK_F = 12.6;
const WHEEL_HALF_TRACK_R = 13.0;
const WHEEL_OFFSET_F = -15.6; // ahead toward nose (-Y)
const WHEEL_OFFSET_R = 15.8; // aft toward tail (+Y)
const EXHAUST_OFFSET_X = 7.2;
const EXHAUST_OFFSET_Y = 27.6;

const BASE_TOP_SPEED = 415;

const GEAR_THRESHOLDS = [0, 92, 162, 232, 302, 372, 560] as const;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

const WHEEL_OFFSETS: readonly [number, number][] = [
  [-WHEEL_HALF_TRACK_F, WHEEL_OFFSET_F],
  [WHEEL_HALF_TRACK_F, WHEEL_OFFSET_F],
  [-WHEEL_HALF_TRACK_R, WHEEL_OFFSET_R],
  [WHEEL_HALF_TRACK_R, WHEEL_OFFSET_R],
];

function updateAttachmentsInPlace(
  car: CarState,
  cosA: number,
  sinA: number,
  track: TrackData
): void {
  const { x, y, wheels, exhausts } = car;
  for (let i = 0; i < 4; i++) {
    const [lx, ly] = WHEEL_OFFSETS[i];
    const wx = x + lx * cosA - ly * sinA;
    const wy = y + lx * sinA + ly * cosA;
    const w = wheels[i];
    w.x = wx;
    w.y = wy;
    w.surface = track.sample(wx, wy).surface;
    w.wet = inPuddle(track.puddles, wx, wy);
  }
  exhausts[0].x = x - EXHAUST_OFFSET_X * cosA - EXHAUST_OFFSET_Y * sinA;
  exhausts[0].y = y - EXHAUST_OFFSET_X * sinA + EXHAUST_OFFSET_Y * cosA;
  exhausts[1].x = x + EXHAUST_OFFSET_X * cosA - EXHAUST_OFFSET_Y * sinA;
  exhausts[1].y = y + EXHAUST_OFFSET_X * sinA + EXHAUST_OFFSET_Y * cosA;
}

function computeAttachments(
  x: number,
  y: number,
  angle: number,
  track: TrackData
): {
  wheels: [WheelPoint, WheelPoint, WheelPoint, WheelPoint];
  exhausts: [{ x: number; y: number }, { x: number; y: number }];
} {
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const wheel = (lx: number, ly: number): WheelPoint => {
    const wx = x + lx * cosA - ly * sinA;
    const wy = y + lx * sinA + ly * cosA;
    return { x: wx, y: wy, surface: track.sample(wx, wy).surface, wet: inPuddle(track.puddles, wx, wy) };
  };
  return {
    wheels: [
      wheel(-WHEEL_HALF_TRACK_F, WHEEL_OFFSET_F),
      wheel(WHEEL_HALF_TRACK_F, WHEEL_OFFSET_F),
      wheel(-WHEEL_HALF_TRACK_R, WHEEL_OFFSET_R),
      wheel(WHEEL_HALF_TRACK_R, WHEEL_OFFSET_R),
    ],
    exhausts: [
      { x: x - EXHAUST_OFFSET_X * cosA - EXHAUST_OFFSET_Y * sinA, y: y - EXHAUST_OFFSET_X * sinA + EXHAUST_OFFSET_Y * cosA },
      { x: x + EXHAUST_OFFSET_X * cosA - EXHAUST_OFFSET_Y * sinA, y: y + EXHAUST_OFFSET_X * sinA + EXHAUST_OFFSET_Y * cosA },
    ],
  };
}

export function createInitialCarState(track: TrackData): CarState {
  const { x, y, angle } = track.startPos;
  const att = computeAttachments(x, y, angle, track);
  const cloneWheels = (): [WheelPoint, WheelPoint, WheelPoint, WheelPoint] => [
    { ...att.wheels[0] },
    { ...att.wheels[1] },
    { ...att.wheels[2] },
    { ...att.wheels[3] },
  ];
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    angle,
    omega: 0,
    speed: 0,
    vFwd: 0,
    vLat: 0,
    slipAngle: 0,
    steerSmoothed: 0,
    steerVisual: 0,
    isDrifting: false,
    driftDir: 0,
    driftStrength: 0,
    driftCharge: 0,
    driftTier: 0,
    boostTimer: 0,
    boostTier: 0,
    gear: 1,
    rpm: 0.17,
    shiftCutTimer: 0,
    throttleWasOff: true,
    roll: 0,
    rollVel: 0,
    pitch: 0,
    pitchVel: 0,
    heave: 0,
    heaveVel: 0,
    brakeVisual: 0.16,
    reversing: false,
    wasStanding: true,
    sunLit: 1,
    surface: 'asphalt',
    curbPhase: 0,
    idleTime: 0,
    contactTime: 0,
    impactDelay: 0,
    wheels: att.wheels,
    prevWheels: cloneWheels(),
    exhausts: att.exhausts,
  };
}

export function resetCarToNearestRoad(car: CarState, track: TrackData): void {
  // At a fork reset to the nearest centerline, not necessarily the pavement
  // on top. Preserve the direction of travel on the two-way bridge.
  let route = track.sample(car.x, car.y).route;
  let info = track.roads[route].project(car.x, car.y);
  for (const branch of Object.values(track.roads)) {
    const point = branch.project(car.x, car.y);
    if (point.dist < info.dist) {
      route = branch.id;
      info = point;
    }
  }
  car.x = info.cx;
  car.y = info.cy;
  const returning = route === 'bridge' && (Math.abs(car.vy) > 5 ? car.vy > 0 : Math.cos(car.angle) < 0);
  car.angle = Math.atan2(info.tx, -info.ty);
  if (returning) car.angle += Math.PI;
  car.vx = 0;
  car.vy = 0;
  car.omega = 0;
  car.contactTime = 0;
  car.impactDelay = 0;
  car.steerSmoothed = car.steerVisual = 0;
  car.speed = 0;
  car.vFwd = 0;
  car.vLat = 0;
  car.slipAngle = 0;
  car.isDrifting = false;
  car.driftDir = 0;
  car.driftStrength = 0;
  car.driftCharge = 0;
  car.driftTier = 0;
  car.boostTimer = 0;
  car.boostTier = 0;
  car.roll = 0;
  car.rollVel = 0;
  car.pitch = 0;
  car.pitchVel = 0;
  car.heave = 2.6;
  car.heaveVel = 0;
  const att = computeAttachments(car.x, car.y, car.angle, track);
  car.wheels = att.wheels;
  car.prevWheels = [
    { ...att.wheels[0] },
    { ...att.wheels[1] },
    { ...att.wheels[2] },
    { ...att.wheels[3] },
  ];
  car.exhausts = att.exhausts;
}

export function stepPhysics(
  car: CarState,
  input: InputState,
  track: TrackData,
  dt: number
): PhysicsEvents {
  const events: PhysicsEvents = {
    gearShiftPop: false,
    offThrottlePop: false,
    boostTriggeredTier: 0,
    launchChirp: false,
    curbIntensity: 0,
    curbPulse: false,
    wallScrape: null,
    coneHit: 0,
    splash: 0,
  };

  for (let i = 0; i < 4; i++) {
    car.prevWheels[i].x = car.wheels[i].x;
    car.prevWheels[i].y = car.wheels[i].y;
    car.prevWheels[i].surface = car.wheels[i].surface;
    car.prevWheels[i].wet = car.wheels[i].wet;
  }

  car.idleTime += dt;
  car.contactTime = Math.max(0, car.contactTime - dt);
  car.impactDelay = Math.max(0, car.impactDelay - dt);
  const centerInfo = track.sample(car.x, car.y);
  car.surface = centerInfo.surface;

  const isGravel = car.surface === 'gravel' || car.surface === 'sand';
  const isGrass = car.surface === 'grass' || car.surface === 'water';

  // Forward unit vector (angle = 0 points North: 0, -1) and Right unit vector (+1, 0)
  const fx = Math.sin(car.angle);
  const fy = -Math.cos(car.angle);
  const rx = Math.cos(car.angle);
  const ry = Math.sin(car.angle);

  let vFwd = car.vx * fx + car.vy * fy;
  let vLat = car.vx * rx + car.vy * ry;
  const prevVFwd = vFwd;
  const prevVLat = vLat;

  // Ultra-snappy yet velvety steering filter
  const steerRate = Math.abs(input.steer) > Math.abs(car.steerSmoothed) ? 14.5 : 18.0;
  car.steerSmoothed = lerp(car.steerSmoothed, input.steer, 1 - Math.exp(-steerRate * dt));

  // Automatic drift turbo is removed. These fields stay at zero for save/visual compatibility.
  car.boostTimer = 0;
  car.boostTier = 0;

  // Off-throttle turbo backfire pop when snapping off full gas at fiery RPM
  const throttleActive = input.throttle > 0.25;
  if (!throttleActive && !car.throttleWasOff && car.rpm > 0.72 && vFwd > 210) {
    events.offThrottlePop = true;
  }
  car.throttleWasOff = !throttleActive;

  // Expressive fiery launch chirp when mashing throttle off the starting line
  if (car.wasStanding && input.throttle > 0.5 && !input.handbrake) {
    car.wasStanding = false;
    events.launchChirp = true;
    car.pitchVel += 12.5;
    car.heaveVel += 10;
  } else if (Math.abs(vFwd) < 16 && input.throttle < 0.1) {
    car.wasStanding = true;
  }

  // Decide forgiving surface top speed multiplier
  const surfaceSpeedMult = isGrass ? 0.7 : isGravel ? (centerInfo.route === 'quarry' ? 0.92 : 0.87) : 1.0;
  const targetTop = BASE_TOP_SPEED * surfaceSpeedMult;

  if (car.shiftCutTimer > 0) {
    car.shiftCutTimer = Math.max(0, car.shiftCutTimer - dt);
  }

  // Punchy exhilarating acceleration, strong confident brakes & smooth reverse
  let reversing = false;
  let brakeGlow = 0;

  if (input.throttle > 0.01) {
    const speedRatio = clamp(Math.max(0, vFwd) / targetTop, 0, 1.25);
    const torqueCurve = lerp(1.38, 0.34, Math.pow(Math.min(1, speedRatio), 0.78));
    const shiftMult = car.shiftCutTimer > 0 ? 0.45 : 1.0;
    const accel = 520 * torqueCurve * input.throttle * shiftMult;
    if (vFwd < targetTop) {
      vFwd = Math.min(targetTop, vFwd + accel * dt);
    }
  }

  if (input.brake > 0.01) {
    if (vFwd > 18) {
      vFwd = Math.max(0, vFwd - 640 * input.brake * dt);
      brakeGlow = input.brake;
    } else {
      reversing = true;
      vFwd = Math.max(-155, vFwd - 340 * input.brake * dt);
      brakeGlow = 0.28;
    }
  } else if (input.handbrake && vFwd > 55) {
    // Light speed scrub keeps the drift fast without letting it run away.
    vFwd -= 62 * dt;
    brakeGlow = 0.82;
  } else if (Math.abs(vFwd) < 8 && input.throttle < 0.05) {
    // Subtle glowing brake poise while parked idling on the scenic start straight
    brakeGlow = 0.32;
  }

  // Natural smooth aerodynamic + rolling resistance drag
  const rollingDrag = input.throttle > 0.05 ? (isGrass ? 1.05 : isGravel ? 0.42 : 0.09) : 0.78;
  vFwd *= Math.exp(-rollingDrag * dt);
  if (Math.abs(vFwd) > targetTop) {
    vFwd = lerp(vFwd, Math.sign(vFwd) * targetTop, 1 - Math.exp(-2.8 * dt));
  }
  if (Math.abs(vFwd) < 2 && input.throttle < 0.05 && input.brake < 0.05) {
    vFwd = 0;
  }

  // --------------------------------------------------------------------------
  // Buttery Expressive Arcade Drift State Machine
  // --------------------------------------------------------------------------
  const absFwd = Math.abs(vFwd);
  const absLat = Math.abs(vLat);
  const slipRaw = absFwd > 25 ? Math.atan2(vLat, Math.max(25, vFwd)) : 0;
  const absSlip = Math.abs(slipRaw);

  // Drifting starts only from an explicit handbrake input. Fast corners and brake taps
  // now remain pure grip driving, so the car never slides without the player asking.
  const wantsHandbrakeDrift =
    input.handbrake && vFwd > 140 && (Math.abs(car.steerSmoothed) > 0.22 || absLat > 55);

  if (!car.isDrifting) {
    if (wantsHandbrakeDrift) {
      car.isDrifting = true;
      const dirSource =
        Math.abs(car.steerSmoothed) > 0.12 ? car.steerSmoothed : -vLat;
      car.driftDir = dirSource >= 0 ? 1 : -1;
      // A small, predictable rear slip angle starts the drift without sideways whiplash.
      const kick = input.handbrake ? 20 : 10;
      vLat -= car.driftDir * kick;
      car.rollVel += -car.driftDir * 7;
    }
  } else {
    // Allow slick Scandinavian flick reversal if violently snapping full opposite while holding drift
    if (
      input.handbrake &&
      car.driftDir !== 0 &&
      car.steerSmoothed * car.driftDir < -0.78 &&
      absSlip < 0.2
    ) {
      car.driftDir = (car.driftDir * -1) as -1 | 1;
      vLat -= car.driftDir * 22;
      car.rollVel += -car.driftDir * 9;
    }

    const exitTooSlow = vFwd < 84;
    // Releasing the handbrake or unwinding the wheel ends the slide immediately,
    // with grip restored naturally. There is no automatic speed surge.
    const released =
      !input.handbrake &&
      (car.steerSmoothed * car.driftDir < 0.3 || absSlip < 0.28);
    if (exitTooSlow || released) {
      // Remove a little sideways energy, but never teleport velocity back into forward speed.
      vLat *= exitTooSlow ? 0.9 : 0.74;
      car.omega *= 0.78;
      car.isDrifting = false;
      car.driftDir = 0;
      car.driftCharge = 0;
      car.driftTier = 0;
    }
  }

  // Turn authority with intuitive counter-steer modulation inside sweeping powerslides
  const speedTurnFactor = clamp(absFwd / 82, 0, 1) * (1 - clamp((absFwd - 280) / 860, 0, 0.26));
  const reverseSign = vFwd >= -4 ? 1 : -1;

  let targetOmega: number;
  if (car.isDrifting && car.driftDir !== 0) {
    // Steering into the slide tightens the arc; counter-steering opens it up.
    const sameSign = car.steerSmoothed * car.driftDir;
    const baseArc = input.handbrake ? 1.05 : 0.82;
    const modulation = sameSign >= 0 ? sameSign * 0.75 : sameSign * 0.84;
    targetOmega = car.driftDir * (baseArc + modulation) * clamp(vFwd / 170, 0.6, 1.0);
    // A gentle throttle hold keeps the slide alive without accelerating beyond top speed.
    if (input.throttle > 0.2 && vFwd < targetTop * 0.96 && !isGrass) {
      vFwd += 42 * dt;
    }
  } else {
    // The car can still pivot out of a nose-on contact at walking speed.
    const againstWall = car.contactTime > 0 && (input.throttle > 0 || input.brake > 0);
    const gripTurn = Math.max(againstWall ? 1.95 : 0, 2.72 * speedTurnFactor);
    targetOmega = car.steerSmoothed * gripTurn * reverseSign;
  }

  const omegaResp = car.isDrifting ? 6.8 : 14.2;
  car.omega = lerp(car.omega, targetOmega, 1 - Math.exp(-omegaResp * dt));
  car.angle += car.omega * dt;

  // Re-project velocity to preserve real slide inertia across heading rotation!
  const nfx = Math.sin(car.angle);
  const nfy = -Math.cos(car.angle);
  const nrx = Math.cos(car.angle);
  const nry = Math.sin(car.angle);
  const worldVX = fx * vFwd + rx * vLat;
  const worldVY = fy * vFwd + ry * vLat;
  vFwd = worldVX * nfx + worldVY * nfy;
  vLat = worldVX * nrx + worldVY * nry;

  // Lateral tire traction: crisp planted bite under grip, buttery long arcs during drift & gravel rally slides
  let latGrip = isGrass ? 3.2 : isGravel ? 3.45 : 7.8;
  if (car.isDrifting) {
    latGrip = input.handbrake ? 2.3 : 2.9;
    if (isGravel) latGrip *= 0.84;
  }
  const wet = car.wheels.some(wheel => wheel.wet);
  vLat *= Math.exp(-latGrip * (wet ? 0.9 : 1) * dt);

  // A firmer slip envelope keeps every slide readable and recoverable.
  if (vFwd > 60) {
    const maxLat = vFwd * (car.isDrifting ? 0.9 : 0.78);
    if (Math.abs(vLat) > maxLat) {
      const excess = Math.abs(vLat) - maxLat;
      vLat = Math.sign(vLat) * (maxLat + excess * 0.25);
    }
  }

  car.vx = nfx * vFwd + nrx * vLat;
  car.vy = nfy * vFwd + nry * vLat;
  car.x += car.vx * dt;
  car.y += car.vy * dt;

  // Beyond the visible shoulders, keep the center on the island or a connected road.
  const postInfo = track.sample(car.x, car.y);
  const maxCorridor = postInfo.halfW + postInfo.runoff;
  if (postInfo.dist > maxCorridor) {
    const inNX = (postInfo.cx - car.x) / postInfo.dist;
    const inNY = (postInfo.cy - car.y) / postInfo.dist;
    car.x = postInfo.cx - inNX * maxCorridor;
    car.y = postInfo.cy - inNY * maxCorridor;
    car.contactTime = 0.2;
    const vn = car.vx * inNX + car.vy * inNY;
    if (vn < 0) {
      car.vx -= inNX * vn * 1.1;
      car.vy -= inNY * vn * 1.1;
    }
  }
  resolveContacts(car, track, nfx, nfy, events);

  // Recompute body-local final velocity components & tire attachments
  car.vFwd = car.vx * nfx + car.vy * nfy;
  car.vLat = car.vx * nrx + car.vy * nry;
  car.speed = Math.hypot(car.vx, car.vy);
  car.slipAngle = car.vFwd > 30 ? Math.atan2(car.vLat, car.vFwd) : 0;

  updateAttachmentsInPlace(car, nrx, nry, track);

  // Count curb-clipping tires for visceral vibration rumble & subtle apex drift-boost charge bonus
  let curbWheels = 0;
  for (let i = 0; i < 4; i++) {
    if (car.wheels[i].surface === 'curb') curbWheels++;
  }
  if (curbWheels > 0 && car.speed > 55) {
    events.curbIntensity = clamp((curbWheels / 2) * (car.speed / 280), 0.15, 1);
    const prevStep = Math.floor(car.curbPhase);
    car.curbPhase += (car.speed / 21) * dt;
    if (Math.floor(car.curbPhase) !== prevStep) {
      events.curbPulse = true;
      car.heaveVel += 12 * events.curbIntensity;
    }
  }

  // Drift strength & 3-tier diegetic boost charge progression
  const lateralSlideNorm = clamp((Math.abs(car.vLat) - 34) / 135, 0, 1);
  const targetDriftStrength =
    car.speed > 90 ? clamp(Math.max(lateralSlideNorm, car.isDrifting ? 0.58 + Math.abs(car.slipAngle) * 0.55 : 0), 0, 1) : 0;
  car.driftStrength = lerp(car.driftStrength, targetDriftStrength, 1 - Math.exp(-12 * dt));

  if (car.isDrifting && Math.abs(car.slipAngle) > 0.2 && car.speed > 115) {
    const angleBonus = clamp(Math.abs(car.slipAngle) / 0.58, 0.78, 1.55);
    const apexBonus = curbWheels > 0 ? 1.4 : 1.0;
    car.driftCharge += dt * angleBonus * apexBonus;
    car.driftTier =
      car.driftCharge >= 1.9 ? 3 : car.driftCharge >= 1.05 ? 2 : car.driftCharge >= 0.38 ? 1 : 0;
  } else if (!car.isDrifting) {
    car.driftCharge = Math.max(0, car.driftCharge - dt * 3.5);
    car.driftTier = 0;
  }

  // Simulated crisp 6-speed motorsport sequential gearbox & RPM curve
  const wheelSpeed = Math.max(0, car.vFwd) + (car.isDrifting ? 22 : 0);
  let targetGear = 1;
  for (let g = 1; g <= 6; g++) {
    if (wheelSpeed >= GEAR_THRESHOLDS[g - 1]) targetGear = g;
  }
  if (targetGear > car.gear && input.throttle > 0.35 && car.vFwd > 65) {
    car.gear = targetGear;
    car.shiftCutTimer = 0.055;
    car.pitchVel += 10.5;
    events.gearShiftPop = true;
  } else if (targetGear < car.gear && wheelSpeed < GEAR_THRESHOLDS[car.gear - 1] - 18) {
    car.gear = targetGear;
  }
  const gLow = GEAR_THRESHOLDS[car.gear - 1] * 0.72;
  const gHigh = GEAR_THRESHOLDS[car.gear];
  const gearFrac = clamp((wheelSpeed - gLow) / Math.max(30, gHigh - gLow), 0, 1);
  const idleRpm = 0.16 + Math.sin(car.idleTime * 11) * 0.012;
  const targetRpm =
    reversing
      ? clamp(0.24 + Math.abs(car.vFwd) / 240, 0.24, 0.78)
      : clamp(idleRpm + gearFrac * 0.84 + (input.handbrake && input.throttle > 0.3 ? 0.12 : 0), idleRpm, 1);
  car.rpm = lerp(car.rpm, targetRpm, 1 - Math.exp(-13 * dt));

  // Damped spring physics animating authentic 3D sprite-stack body roll, squat/dive pitch & heave
  const accelFwd = (car.vFwd - prevVFwd) / Math.max(dt, 0.001);
  const accelLat = (car.vLat - prevVLat) / Math.max(dt, 0.001) + car.omega * car.vFwd;
  const targetRoll = clamp((-accelLat / 560) - Math.sin(car.slipAngle) * car.driftStrength * 0.45, -1.45, 1.45);
  const targetPitch = clamp(
    (accelFwd / 540) - brakeGlow * 0.42,
    -1.25,
    1.45
  );
  const idleBreathe = car.speed < 25 ? Math.sin(car.idleTime * 18.5) * 0.24 : 0;
  const gravelFlutter = isGravel && car.speed > 45 ? Math.sin(car.idleTime * 48) * 0.48 : 0;
  const targetHeave = idleBreathe + gravelFlutter;

  car.rollVel += ((targetRoll - car.roll) * 185 - car.rollVel * 14.5) * dt;
  car.roll = clamp(car.roll + car.rollVel * dt, -1.65, 1.65);

  car.pitchVel += ((targetPitch - car.pitch) * 165 - car.pitchVel * 14.2) * dt;
  car.pitch = clamp(car.pitch + car.pitchVel * dt, -1.5, 1.65);

  car.heaveVel += ((targetHeave - car.heave) * 260 - car.heaveVel * 16.5) * dt;
  car.heave = clamp(car.heave + car.heaveVel * dt, -1.6, 3.2);

  // Authentic animated front wheel counter-steer angle (pivots deep into velocity during sideways slides!)
  const counterTarget =
    car.driftStrength > 0.18 && car.vFwd > 65
      ? clamp(car.slipAngle * 0.92 + car.steerSmoothed * 0.22, -0.58, 0.58)
      : car.steerSmoothed * 0.46;
  car.steerVisual = lerp(car.steerVisual, counterTarget, 1 - Math.exp(-16 * dt));

  car.brakeVisual = lerp(car.brakeVisual, brakeGlow, 1 - Math.exp(-20 * dt));
  car.reversing = reversing;

  return events;
}
