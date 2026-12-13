// @ts-nocheck -- imported game code, written for looser TypeScript settings
import {
  CarDataset,
  DitherMode,
  FLAG_CARBON_WEAVE,
  FLAG_EMISSIVE_CORE,
  FLAG_PANEL_SEAM,
  FLAG_STRIPE_MASK,
  LAYER_COUNT,
  LayerMeta,
  MAT,
  MaterialId,
  PaintFinish,
  RGB,
  SLICE_H,
  SLICE_W,
  SpriteLayer,
} from '../types/sprite';
import { MAT_RAMPS, quantizeRamp, sampleDither } from '../data/palettes';

const CX = (SLICE_W - 1) * 0.5; // 17.5
const WHEEL_FY = 14.0;
const WHEEL_RY = 45.0;

export const LAYER_METADATA: readonly LayerMeta[] = [
  {
    index: 0,
    number: '01',
    name: 'Tire Contact Patch',
    zone: 'Chassis',
    detail: 'Staggered slick contact patches with longitudinal water-evacuation grooves and low flat undertray rails.',
  },
  {
    index: 1,
    number: '02',
    name: 'Splitter & Diffuser',
    zone: 'Chassis',
    detail: 'Full forged-carbon front splitter blade, corner aero flicks, low side-skirt blades, and triple-fin Venturi diffuser.',
  },
  {
    index: 2,
    number: '03',
    name: 'Valance & Quad Exhaust',
    zone: 'Chassis',
    detail: 'Front intercooler intake mouth, brake-duct inlets, concave alloy lower barrels, and quad burnt-titanium tailpipes.',
  },
  {
    index: 3,
    number: '04',
    name: 'Wheel Hubs & Intake',
    zone: 'Body',
    detail: 'Center-lock chrome wheel hubs, twin-spoke star rims, inboard brake calipers, recessed rear plate bay, and lower door scoops.',
  },
  {
    index: 4,
    number: '05',
    name: 'Widebody Equator',
    zone: 'Body',
    detail: 'Peak widebody fender flares, deep coke-bottle waist intakes, front amber side markers, and rear brake extractor grilles.',
  },
  {
    index: 5,
    number: '06',
    name: 'Lower Optics & Tails',
    zone: 'Body',
    detail: 'Lower crystal twin-projector headlight buckets, recessed full-width smoked taillight trough, quad ruby afterburner rings, and reverse lamps.',
  },
  {
    index: 6,
    number: '07',
    name: 'Upper Optics & Arches',
    zone: 'Body',
    detail: 'Swept flush quartz headlights, nose crest badge, amber wraparound corners, tucked upper wheel tread, and upper ruby taillight rings.',
  },
  {
    index: 7,
    number: '08',
    name: 'Fender Crowns & Hood',
    zone: 'Body',
    detail: 'Continuous arched fender crowns, sloping wedge hood with twin NACA extractor louvers, flush door handles, and cantilevered rear tail brow.',
  },
  {
    index: 8,
    number: '09',
    name: 'Beltline & Aero Mirrors',
    zone: 'Body',
    detail: 'Upper shoulder ridge, hood cowl wipers, twin aero mirror stalks, RHD cockpit dash & shifter, and mid-engine twin-turbo plenum bay.',
  },
  {
    index: 9,
    number: '10',
    name: 'Canopy Base & Mirrors',
    zone: 'Cabin',
    detail: 'Teardrop painted side mirror caps, curved wraparound windshield base, RHD steering wheel, bucket seats, ducktail lip, and wing pylon anchors.',
  },
  {
    index: 10,
    number: '11',
    name: 'Lower Greenhouse',
    zone: 'Cabin',
    detail: 'Strongly raked tinted windshield glass, frameless side panes, dark B-pillar notch, louvered mid-engine hatch slats, and rear wing uprights.',
  },
  {
    index: 11,
    number: '12',
    name: 'Mid Cabin & Endplates',
    zone: 'Cabin',
    detail: 'Tapering A-pillars, cockpit headrest bolsters, swept flying C-pillar buttresses, swan-neck wing stalks, and notched wing endplate skirts.',
  },
  {
    index: 12,
    number: '13',
    name: 'Upper Canopy Taper',
    zone: 'Cabin',
    detail: 'Tightly pinched tumblehome glass crown, upper sunstrip tint, high rear engine extractor louver, curving swan-necks, and wide endplates.',
  },
  {
    index: 13,
    number: '14',
    name: 'Cantrails & GT Wing',
    zone: 'Aero',
    detail: 'Tapered roof cantrails wrapping upper windshield glass and wide swept forged-carbon rear GT wing main airfoil blade.',
  },
  {
    index: 14,
    number: '15',
    name: 'Coupe Roof & Gurney',
    zone: 'Aero',
    detail: 'Sleek taut widebody coupe roof deck with recessed aero rain channels, elevated rear Gurney flap, and painted wing endplate caps.',
  },
  {
    index: 15,
    number: '16',
    name: 'Double-Bubble Crown',
    zone: 'Aero',
    detail: 'Broad low-drag twin double-bubble stamped roof skin transitioning cleanly across Bayer-dithered lacquer clearcoat bands.',
  },
  {
    index: 16,
    number: '17',
    name: 'Roof Scoop & Strakes',
    zone: 'Aero',
    detail: 'Homologation GT1 central dorsal air-intake roof snorkel with dark recessed carbon mouth and twin rear vortex generator ribs.',
  },
];

// Wheel longitudinal half-span for each vertical layer z (0..6)
const TIRE_HALF_LEN = [2.85, 4.05, 4.72, 5.05, 4.72, 4.0, 2.75] as const;

function gauss(d: number, sigma: number): number {
  const r = d / sigma;
  return Math.exp(-r * r);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function planformHalfWidth(
  y: number,
  noseTipY: number,
  tailTipY: number,
  inset: number,
  extraFlare = 0
): number {
  if (y < noseTipY || y > tailTipY) return 0;

  const frontFlare = (1.42 + extraFlare) * gauss(y - WHEEL_FY, 5.6);
  const rearFlare = (2.18 + extraFlare * 1.15) * gauss(y - 44.4, 6.7);
  const waistPull = -1.05 * gauss(y - 28.6, 5.8);

  let w = 13.55 + frontFlare + rearFlare + waistPull;

  const noseShoulder = 12.6;
  if (y < noseShoulder) {
    const denom = Math.max(1.2, noseShoulder - noseTipY);
    const u = clamp((noseShoulder - y) / denom, 0, 1);
    w *= Math.pow(Math.max(0, 1 - Math.pow(u, 2.25)), 0.44);
  }

  const tailShoulder = 49.0;
  if (y > tailShoulder) {
    const denom = Math.max(1.2, tailTipY - tailShoulder);
    const u = clamp((y - tailShoulder) / denom, 0, 1);
    w *= Math.pow(Math.max(0, 1 - Math.pow(u, 3.25)), 0.29);
  }

  return Math.max(0, w - inset);
}

function idxOf(x: number, y: number): number {
  return y * SLICE_W + x;
}

function createEmptyLayer(meta: LayerMeta): SpriteLayer {
  const n = SLICE_W * SLICE_H;
  return {
    meta,
    width: SLICE_W,
    height: SLICE_H,
    mat: new Uint8Array(n),
    shadeBias: new Float32Array(n),
    nx: new Float32Array(n),
    ny: new Float32Array(n),
    nz: new Float32Array(n),
    ao: new Float32Array(n),
    flags: new Uint8Array(n),
    pixelCount: 0,
  };
}

function put(
  layer: SpriteLayer,
  x: number,
  y: number,
  mat: MaterialId,
  bias = 0,
  flags = 0
): void {
  if (x < 0 || x >= SLICE_W || y < 0 || y >= SLICE_H) return;
  const i = idxOf(x, y);
  layer.mat[i] = mat;
  layer.shadeBias[i] = bias;
  layer.flags[i] = flags;
}

function addHintNormal(
  hx: Float32Array,
  hy: Float32Array,
  hz: Float32Array,
  hw: Float32Array,
  x: number,
  y: number,
  nx: number,
  ny: number,
  nz: number,
  weight: number
): void {
  if (x < 0 || x >= SLICE_W || y < 0 || y >= SLICE_H) return;
  const i = idxOf(x, y);
  hx[i] += nx * weight;
  hy[i] += ny * weight;
  hz[i] += nz * weight;
  hw[i] += weight;
}

function paintWheelAt(
  layer: SpriteLayer,
  z: number,
  x: number,
  y: number,
  ax: number,
  axleY: number,
  isFront: boolean
): boolean {
  if (z < 0 || z > 6) return false;
  const halfLen = TIRE_HALF_LEN[z];
  const dy = y - axleY;
  const ady = Math.abs(dy);
  if (ady > halfLen) return false;

  const innerX = isFront ? 9.8 : 9.4;
  const outerX = isFront ? 14.9 : 15.35;
  if (ax < innerX || ax > outerX) return false;

  // Chamfer outermost top/bottom tread corner slightly so the shoulder rolls cleanly
  const edgeCorner = ady > halfLen - 0.65 && (ax > outerX - 0.85 || ax < innerX + 0.7);
  if (edgeCorner) return false;

  // Deep-dish concave 5-spoke motorsport alloy face (2.4px shell depth prevents scanline skip at low side tilt!)
  const wy = dy / 3.35;
  const wz = (z - 3.0) / 2.25;
  const rimR = Math.hypot(wy, wz);
  const inRimDepth = ax >= outerX - 2.35;
  const isOutermostLip = ax >= outerX - 1.15;

  if (z >= 1 && z <= 5 && inRimDepth && rimR <= 1.12) {
    // Gleaming machined outer alloy dish barrel ring
    if (rimR >= 0.76) {
      const lipBias = isOutermostLip ? 0.24 + wz * 0.1 : -0.02 + wz * 0.06;
      put(layer, x, y, MAT.ALLOY, lipBias);
      return true;
    }

    // Bright chrome center-lock lug hub
    if (rimR <= 0.38) {
      put(layer, x, y, MAT.CHROME, isOutermostLip ? 0.3 : 0.12);
      return true;
    }

    // Bold motorsport 5-spoke star arms legible even at pure side profile
    const angle = Math.atan2(wz, wy);
    const spokeWave = Math.cos(angle * 5 + (isFront ? 0.22 : 0.52));
    if (spokeWave > 0.08) {
      put(layer, x, y, MAT.ALLOY, isOutermostLip ? 0.18 : 0.02);
      return true;
    }

    // Inboard painted Brembo brake caliper tucked cleanly behind spoke cutouts
    const inwardSide = isFront ? dy > 0.25 : dy < -0.25;
    if (inwardSide && Math.abs(wz) < 0.78 && rimR > 0.38 && rimR < 0.82) {
      put(layer, x, y, MAT.CALIPER, 0.2);
      return true;
    }

    // Dark recessed wheel barrel pocket framing spokes crisply
    put(layer, x, y, MAT.VENT, -0.14);
    return true;
  }

  // Sculpted matte tire tread with subtle longitudinal rain grooves on outer/top bands
  const groove =
    (Math.abs(ax - (innerX + 1.55)) < 0.52 || Math.abs(ax - (outerX - 1.75)) < 0.52) &&
    (z === 0 || z === 1 || z === 5 || z === 6);
  const sidewallBias = isOutermostLip ? 0.1 - Math.abs(wz) * 0.06 : groove ? -0.24 : 0.02;
  put(layer, x, y, MAT.RUBBER, sidewallBias);
  return true;
}

function inWheelWellCutout(y: number, z: number): boolean {
  if (z < 0 || z > 6) return false;
  const pad = z <= 4 ? 0.85 : z === 5 ? 0.72 : 0.5;
  const halfLen = TIRE_HALF_LEN[z] + pad;
  return Math.abs(y - WHEEL_FY) <= halfLen || Math.abs(y - WHEEL_RY) <= halfLen;
}

function isStripeBand(ax: number): boolean {
  return ax >= 1.1 && ax <= 2.9;
}

function canopyHalfWidth(y: number, z: number): number {
  // z in 9..13 — athletic squared-off rounded exotic GT coupe greenhouse with crisp tumblehome
  const t = (z - 9) / 4;
  const yCenter = 32.8 + t * 0.9;
  const maxW = lerp(12.35, 9.0, Math.pow(t, 0.95));

  const frontEdge = lerp(17.6, 24.8, t);
  const rearEdge = lerp(50.2, 42.4, t);
  if (y < frontEdge || y > rearEdge) return 0;

  if (y < yCenter) {
    const u = clamp((yCenter - y) / Math.max(1, yCenter - frontEdge), 0, 1);
    return maxW * Math.pow(Math.max(0, 1 - Math.pow(u, 2.75)), 0.37);
  }
  const u = clamp((y - yCenter) / Math.max(1, rearEdge - yCenter), 0, 1);
  return maxW * Math.pow(Math.max(0, 1 - Math.pow(u, 2.55)), 0.4);
}

function wingLeadingY(ax: number): number {
  const n = clamp(ax / 14.5, 0, 1);
  return 51.55 + n * n * 1.2;
}

export function buildCarDataset(): CarDataset {
  const layers: SpriteLayer[] = LAYER_METADATA.map((meta) => createEmptyLayer(meta));
  const hintX = layers.map(() => new Float32Array(SLICE_W * SLICE_H));
  const hintY = layers.map(() => new Float32Array(SLICE_W * SLICE_H));
  const hintZ = layers.map(() => new Float32Array(SLICE_W * SLICE_H));
  const hintW = layers.map(() => new Float32Array(SLICE_W * SLICE_H));

  // Per-layer sculpted envelope tuning for z = 0..8
  const noseTips = [99, 1.75, 2.55, 2.35, 2.75, 3.45, 4.75, 6.7, 10.1];
  const tailTips = [0, 57.3, 56.6, 56.25, 56.55, 56.15, 56.05, 56.5, 55.85];
  const sideInsets = [0, 0.15, 0.72, 0.28, 0.0, 0.06, 0.36, 0.88, 1.72];
  const flareBoost = [0, -0.35, -0.1, 0.25, 0.42, 0.48, 0.28, -0.05, -0.35];

  for (let z = 0; z < LAYER_COUNT; z++) {
    const layer = layers[z];
    const hx = hintX[z];
    const hy = hintY[z];
    const hz = hintZ[z];
    const hw = hintW[z];

    for (let y = 0; y < SLICE_H; y++) {
      for (let x = 0; x < SLICE_W; x++) {
        const dx = x - CX;
        const ax = Math.abs(dx);
        const sgnX = dx < 0 ? -1 : 1;

        // ------------------------------------------------------------------
        // LAYER 01 (z = 0): Tire contact patches & tucked flat undertray
        // ------------------------------------------------------------------
        if (z === 0) {
          if (paintWheelAt(layer, z, x, y, ax, WHEEL_FY, true)) continue;
          if (paintWheelAt(layer, z, x, y, ax, WHEEL_RY, false)) continue;

          // Subtle recessed central chassis floor pan rails suspended tightly between axles
          if (y >= 19 && y <= 40 && ax <= 8.6) {
            const isRail = Math.abs(ax - 7.5) < 0.7 || Math.abs(ax - 2.5) < 0.6;
            put(layer, x, y, MAT.VENT, isRail ? 0.12 : -0.15);
          }
          continue;
        }

        // ------------------------------------------------------------------
        // LAYER 02 (z = 1): Carbon front splitter, skirt blades & Venturi diffuser
        // ------------------------------------------------------------------
        if (z === 1) {
          if (paintWheelAt(layer, z, x, y, ax, WHEEL_FY, true)) continue;
          if (paintWheelAt(layer, z, x, y, ax, WHEEL_RY, false)) continue;

          const w = planformHalfWidth(y, noseTips[1], tailTips[1], sideInsets[1], flareBoost[1]);
          if (w <= 0) continue;

          const inWell = inWheelWellCutout(y, z);
          const maxAx = inWell ? 8.8 : w;
          if (ax > maxAx) continue;

          // Recessed rear triple-channel Venturi diffuser with strake tunnels
          if (y >= 54.0) {
            const isStrake =
              ax <= 0.75 ||
              Math.abs(ax - 4.4) <= 0.65 ||
              Math.abs(ax - 8.6) <= 0.65 ||
              Math.abs(ax - (maxAx - 0.5)) <= 0.65;
            if (y > 55.6 && !isStrake) continue; // crisp open diffuser channel gaps!
            put(
              layer,
              x,
              y,
              isStrake ? MAT.CARBON : MAT.VENT,
              isStrake ? 0.16 : -0.18,
              FLAG_CARBON_WEAVE
            );
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.1, 0.72, 0.65, 1.5);
            continue;
          }

          // Front carbon splitter edge highlight + outer mini dive flick accent
          const isFrontLip = y < 6.8 && ax > w - 2.4;
          const isSideBlade = y >= 19.2 && y <= 39.8 && ax >= w - 1.85;
          const bias = isFrontLip ? 0.2 : isSideBlade ? 0.15 : -0.1;
          put(layer, x, y, MAT.CARBON, bias, FLAG_CARBON_WEAVE);
          addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.2, y < 10 ? -0.35 : 0.0, 0.9, 1.2);
          continue;
        }

        // ------------------------------------------------------------------
        // LAYERS 03..07 (z = 2..6): Sculpted lower body, arches, optics & exhaust
        // ------------------------------------------------------------------
        if (z >= 2 && z <= 6) {
          if (paintWheelAt(layer, z, x, y, ax, WHEEL_FY, true)) continue;
          if (paintWheelAt(layer, z, x, y, ax, WHEEL_RY, false)) continue;

          // Quad burnt-titanium exhaust tips protruding cleanly beneath rear valance
          if (z === 2 && y >= 55.2 && y <= 57.4) {
            const pipeInner = Math.abs(ax - 5.95) <= 0.85;
            const pipeOuter = Math.abs(ax - 8.45) <= 0.85;
            if (pipeInner || pipeOuter) {
              const isTip = y >= 56.2;
              put(layer, x, y, isTip ? MAT.EXHAUST : MAT.CHROME, isTip ? 0.2 : 0.04);
              addHintNormal(hx, hy, hz, hw, x, y, 0, 0.82, 0.56, 2.0);
              continue;
            }
          }
          // Subtle upper exhaust bevel edge on z = 3
          if (z === 3 && y >= 55.5 && y <= 56.9) {
            const pipeInner = Math.abs(ax - 5.95) <= 0.72;
            const pipeOuter = Math.abs(ax - 8.45) <= 0.72;
            if (pipeInner || pipeOuter) {
              put(layer, x, y, MAT.EXHAUST, 0.28);
              addHintNormal(hx, hy, hz, hw, x, y, 0, 0.75, 0.65, 2.0);
              continue;
            }
          }

          let w = planformHalfWidth(y, noseTips[z], tailTips[z], sideInsets[z], flareBoost[z]);
          if (w <= 0) continue;

          // Carve crisp sculpted side-door boomerang intake tuck right before rear widebody flare
          const inDoorChannel = y >= 21.0 && y <= 37.5;
          if (inDoorChannel && z >= 3 && z <= 5) {
            const scoopDepth =
              y >= 31.8 && y <= 37.4
                ? 1.15 * gauss(y - 35.6, 1.9) * (z === 4 ? 1.0 : 0.78)
                : 0.28 * gauss(y - 27.5, 4.4);
            w -= scoopDepth;
          }

          // Wheel well hollow opening with tight dark inner liner
          const inWell = inWheelWellCutout(y, z);
          const maxAx = inWell ? 8.95 : w;
          if (ax > maxAx) continue;

          if (inWell && ax > 7.4) {
            put(layer, x, y, MAT.VENT, -0.25);
            continue;
          }

          // Rear side-door mid-engine cooling duct vent cavity tucked inside the haunch leading shoulder
          if (z >= 3 && z <= 5 && y >= 35.4 && y <= 38.6 && ax >= w - 1.45) {
            const isFrontHaunchLip = y >= 37.7;
            if (!isFrontHaunchLip) {
              put(layer, x, y, z === 4 ? MAT.VENT : MAT.CARBON, z === 4 ? -0.22 : 0.02);
              addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.72, -0.62, 0.28, 1.6);
              continue;
            }
          }

          // Front nose: lower carbon intercooler grille & twin brake ducts (z = 2..3)
          if (z >= 2 && z <= 3 && y <= noseTips[z] + 2.4) {
            if (ax <= 6.2) {
              if (y < noseTips[z] + 0.55) continue; // subtly recessed aggressive shark mouth
              const meshTick = ((x + z) & 1) === 0 ? 0.08 : -0.2;
              put(layer, x, y, z === 2 ? MAT.CARBON : MAT.VENT, meshTick);
              addHintNormal(hx, hy, hz, hw, x, y, 0, -0.94, 0.28, 1.8);
              continue;
            }
            if (ax >= 8.2 && ax <= 11.4 && y <= noseTips[z] + 2.6) {
              put(layer, x, y, MAT.VENT, -0.14);
              addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.32, -0.88, 0.28, 1.6);
              continue;
            }
          }

          // Subtle sculpted black front chin eyebrow lip slit on z = 4 center
          if (z === 4 && y <= noseTips[4] + 1.0 && ax <= 5.6) {
            put(layer, x, y, MAT.CARBON, 0.05);
            addHintNormal(hx, hy, hz, hw, x, y, 0, -0.92, 0.38, 1.4);
            continue;
          }

          // Flush angled twin-projector quartz headlights & wraparound amber blinkers (deep 3px shell)
          if (z >= 5 && z <= 6) {
            const sweepOffset = (ax - 5.0) * 0.32;
            const hlFront = noseTips[z] - 0.15 + sweepOffset * 0.42;
            const hlBack = hlFront + (z === 5 ? 2.55 : 3.45);
            if (ax >= 5.0 && ax <= 12.1 && y >= hlFront && y <= hlBack && ax <= w - 0.05) {
              const nearOuterEdge = ax > w - 1.55 || ax > 10.75;
              if (nearOuterEdge) {
                put(layer, x, y, MAT.AMBER, 0.24, FLAG_EMISSIVE_CORE);
              } else {
                const isProjA = Math.abs(ax - 6.85) < 1.0 && y < hlFront + 2.3;
                const isProjB = Math.abs(ax - 9.4) < 1.0 && y < hlFront + 2.5;
                const isBackBezel = z === 6 && (y > hlBack - 0.65 || ax < 5.55);
                if (isBackBezel) {
                  put(layer, x, y, MAT.TRIM, 0.04);
                } else {
                  const isCore = isProjA || isProjB;
                  put(
                    layer,
                    x,
                    y,
                    MAT.HEADLIGHT,
                    isCore ? 0.38 : 0.14,
                    isCore ? FLAG_EMISSIVE_CORE : 0
                  );
                }
              }
              addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.28, -0.68, 0.67, 2.2);
              continue;
            }
          }

          // Tiny crisp chrome center nose emblem crest on z = 6
          if (z === 6 && ax <= 0.8 && y >= noseTips[6] + 0.5 && y <= noseTips[6] + 1.9) {
            put(layer, x, y, MAT.CHROME, 0.26);
            addHintNormal(hx, hy, hz, hw, x, y, 0, -0.52, 0.85, 2.0);
            continue;
          }

          // Compact amber front fender side-marker dots aft of front wheel arch
          if ((z === 4 || z === 5) && y >= 19.6 && y <= 21.1 && ax >= w - 0.85) {
            put(layer, x, y, MAT.AMBER, 0.14);
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.95, 0, 0.3, 1.6);
            continue;
          }

          // Rear lower bumper diffuser surround, plate recess & extractor side grilles (z = 2..4)
          if (z >= 2 && z <= 4 && y >= tailTips[z] - 1.95) {
            if (z === 2 && ax <= 10.6) {
              put(layer, x, y, MAT.CARBON, -0.04, FLAG_CARBON_WEAVE);
              addHintNormal(hx, hy, hz, hw, x, y, 0, 0.92, 0.35, 1.5);
              continue;
            }
            if ((z === 3 || z === 4) && ax <= 4.35) {
              // Subtle recess inset for crisp miniature license plate
              if (y > tailTips[z] - 0.45 && ax <= 3.6) continue;
              const isPlate = ax <= 3.1 && y >= tailTips[z] - 1.35;
              put(layer, x, y, isPlate ? MAT.PLATE : MAT.VENT, isPlate ? (z === 4 ? 0.14 : -0.02) : -0.2);
              addHintNormal(hx, hy, hz, hw, x, y, 0, 0.96, 0.25, 1.8);
              continue;
            }
            if ((z === 3 || z === 4) && ax >= 7.8 && ax <= 11.4) {
              const bar = (x & 1) === 0 ? -0.18 : 0.08;
              put(layer, x, y, MAT.VENT, bar);
              addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.24, 0.92, 0.28, 1.6);
              continue;
            }
          }

          // Iconic full-width recessed smoked rear taillight bank w/ QUAD RUBY AFTERBURNERS (deep 2.8px)
          if ((z === 5 || z === 6) && y >= tailTips[z] - 2.85 && ax <= 12.6) {
            // Corner amber wraparound turn signal peeking slightly onto rear quarters
            if (ax >= 11.15 && ax <= 12.6) {
              put(layer, x, y, MAT.AMBER, 0.22, FLAG_EMISSIVE_CORE);
              addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.45, 0.85, 0.25, 2.0);
              continue;
            }
            // Bold twin circular outer afterburner (ax = 9.0) & inner afterburner (ax = 4.9)
            const dOuter = Math.abs(ax - 9.0);
            const dInner = Math.abs(ax - 4.9);
            const isOuterPod = dOuter <= 1.52;
            const isInnerPod = dInner <= 1.52;
            if (isOuterPod || isInnerPod) {
              const distCenter = isOuterPod ? dOuter : dInner;
              const isHotCore = distCenter <= 0.72;
              put(
                layer,
                x,
                y,
                MAT.TAILLIGHT,
                isHotCore ? 0.42 : 0.14,
                isHotCore ? FLAG_EMISSIVE_CORE : 0
              );
              addHintNormal(hx, hy, hz, hw, x, y, 0, 0.96, 0.26, 2.2);
              continue;
            }
            // Slim crisp reverse lamp accents flanking center emblem
            if (ax >= 1.45 && ax <= 2.75 && z === 5) {
              put(layer, x, y, MAT.PLATE, 0.28);
              addHintNormal(hx, hy, hz, hw, x, y, 0, 0.96, 0.26, 2.0);
              continue;
            }
            // Smoked horizontal tail bar & chrome crest center dot
            if (ax <= 3.1 && z === 6) {
              if (ax <= 0.65) {
                put(layer, x, y, MAT.CHROME, 0.28);
              } else {
                put(layer, x, y, MAT.TAILLIGHT, 0.04);
              }
              addHintNormal(hx, hy, hz, hw, x, y, 0, 0.96, 0.26, 2.0);
              continue;
            }
            // Obsidian dark smoked acrylic separator bezel framing the four glowing pods
            put(layer, x, y, MAT.VENT, -0.25);
            addHintNormal(hx, hy, hz, hw, x, y, 0, 0.96, 0.24, 1.8);
            continue;
          }

          // Subtle rocker trim carbon accent right along door underside at z = 2
          if (z === 2 && y >= 19.2 && y <= 40.0 && ax >= w - 1.15) {
            put(layer, x, y, MAT.CARBON, 0.08, FLAG_CARBON_WEAVE);
            continue;
          }

          // Sculpted body paint with subtle vertical roll curvature & panel seam accents
          const doorFrontSeam = Math.abs(y - 20.6) < 0.42 && ax > w - 1.3;
          const doorRearSeam = Math.abs(y - 36.2) < 0.42 && ax > w - 1.3 && z === 6;
          const archRimHighlight =
            (z === 5 || z === 6) &&
            (Math.abs(Math.abs(y - WHEEL_FY) - (TIRE_HALF_LEN[z] + 1.15)) < 0.95 ||
              Math.abs(Math.abs(y - WHEEL_RY) - (TIRE_HALF_LEN[z] + 1.15)) < 0.95) &&
            ax > w - 1.6;
          const lowerCrease = z === 3 && y >= 21.5 && y <= 35.0 && ax > w - 1.15;

          const allowStripe =
            z >= 4 &&
            y <= noseTips[z] + (z === 6 ? 3.2 : 1.5) &&
            isStripeBand(ax) &&
            !(z === 6 && ax <= 0.8);

          let bias = (z - 4.0) * 0.05;
          if (archRimHighlight) bias += 0.14;
          if (lowerCrease) bias -= 0.12;
          if (doorFrontSeam || doorRearSeam) bias -= 0.22;

          // Sloping bright upper nose shelf bevel at z = 5..6
          const flags =
            (allowStripe ? FLAG_STRIPE_MASK : 0) |
            (doorFrontSeam || doorRearSeam ? FLAG_PANEL_SEAM : 0);

          put(layer, x, y, MAT.PAINT, bias, flags);

          // Rich outward curving automotive fender normal
          const edgeRatio = clamp(ax / Math.max(1, w), 0, 1);
          const nzRoll = lerp(0.92, (z - 3.1) * 0.25, Math.pow(edgeRatio, 1.5));
          const nySlope =
            y < 10.5
              ? -0.64 * clamp((10.5 - y) / 7.5, 0, 1)
              : y > 52.0
                ? 0.68 * clamp((y - 52.0) / 4.5, 0, 1)
                : 0;
          const nxRoll = sgnX * Math.pow(edgeRatio, 1.15) * (z === 6 ? 0.72 : 0.92);
          addHintNormal(hx, hy, hz, hw, x, y, nxRoll, nySlope, nzRoll, 2.2);
          continue;
        }

        // ------------------------------------------------------------------
        // LAYER 08 (z = 7): Fender crowns sweeping smoothly over arches,
        // sloping wedge hood, twin NACA hood louvers & overhanging tail brow
        // ------------------------------------------------------------------
        if (z === 7) {
          // Front fender crests hug slightly further forward than center wedge nose
          const fenderLead = -1.1 * gauss(ax - 9.8, 3.1);
          const localNose = noseTips[7] + fenderLead;
          const w = planformHalfWidth(y, localNose, tailTips[7], sideInsets[7], flareBoost[7]);
          if (w <= 0 || ax > w) continue;

          // Flush recessed dark horizontal door handles nestled on shoulder curve
          if (y >= 31.2 && y <= 33.4 && ax >= w - 1.1) {
            put(layer, x, y, MAT.TRIM, -0.1);
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.85, 0, 0.52, 1.8);
            continue;
          }

          // Tapered twin NACA / GT3 hood heat extractor vents flaring cleanly aft beside center stripe
          if (y >= 9.6 && y <= 14.9) {
            const vt = (y - 9.6) / 5.3;
            const vInner = lerp(4.7, 3.85, vt);
            const vOuter = lerp(6.35, 7.25, vt);
            if (ax >= vInner && ax <= vOuter) {
              const isLouverBar = y === 11 || y === 13;
              put(
                layer,
                x,
                y,
                isLouverBar ? MAT.CARBON : MAT.VENT,
                isLouverBar ? 0.16 : -0.22
              );
              addHintNormal(hx, hy, hz, hw, x, y, 0, -0.35, 0.92, 1.8);
              continue;
            }
          }

          // Subtle side corner aero gill slits aft of rear crown tapering into tail brow
          const isRearBrowLip = y >= 55.35;
          const hoodEdgeSeam = Math.abs(ax - 8.35) < 0.42 && y >= 7.2 && y <= 17.6;
          const deckSeam = Math.abs(ax - 8.85) < 0.42 && y >= 41.0 && y <= 54.6;
          const stripeOk =
            isStripeBand(ax) && (y <= 17.5 || y >= 51.0);

          let bias = 0.08;
          if (isRearBrowLip) bias += 0.14;
          if (hoodEdgeSeam || deckSeam) bias -= 0.18;
          // Raised front & rear arched fender haunch highlight shoulder
          const frontCrownBoost = 0.14 * gauss(y - WHEEL_FY, 4.8) * gauss(ax - 11.4, 2.2);
          const rearCrownBoost = 0.16 * gauss(y - 44.6, 5.5) * gauss(ax - 12.2, 2.4);
          bias += frontCrownBoost + rearCrownBoost;

          put(
            layer,
            x,
            y,
            MAT.PAINT,
            bias,
            (stripeOk ? FLAG_STRIPE_MASK : 0) |
              (hoodEdgeSeam || deckSeam ? FLAG_PANEL_SEAM : 0)
          );

          const edgeRatio = clamp(ax / Math.max(1, w), 0, 1);
          const fenderDomeX =
            sgnX *
            (0.48 * Math.pow(edgeRatio, 1.35) +
              0.24 * ((ax - 10.6) / 3.2) * gauss(y - WHEEL_FY, 5.2));
          const slopeY =
            y < 18.0
              ? -0.38 * clamp((18.0 - y) / 11.5, 0.12, 1)
              : y > 51.0
                ? 0.22 * clamp((y - 51.0) / 5.0, 0, 1)
                : 0;
          addHintNormal(hx, hy, hz, hw, x, y, fenderDomeX, slopeY, 0.86, 2.6);
          continue;
        }

        // ------------------------------------------------------------------
        // LAYER 09 (z = 8): Upper shoulder beltline, hood plane, cowl wipers,
        // side mirror aero stalks, RHD cockpit interior base & mid-engine bay
        // ------------------------------------------------------------------
        if (z === 8) {
          // Sturdy dark aerodynamic side mirror stalks anchored seamlessly into door shoulder
          const stalkY = 20.9 + (ax - 11.4) * 0.24;
          if (ax >= 11.2 && ax <= 15.45 && Math.abs(y - stalkY) <= 1.12) {
            put(layer, x, y, MAT.CARBON, 0.06);
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.25, -0.3, 0.92, 1.8);
            continue;
          }

          // Subtle curved hood leading line dipping gently forward in center
          const cowlFenderReach = -1.85 * gauss(ax - 10.1, 2.8);
          const localNose = noseTips[8] + cowlFenderReach;
          const w = planformHalfWidth(y, localNose, tailTips[8], sideInsets[8], flareBoost[8]);
          if (w <= 0 || ax > w) continue;

          // Dark recessed hood wiper cowl plenum tucked right ahead of windshield
          if (y >= 16.2 && y <= 18.0 && ax <= 9.8) {
            const wiperA = Math.abs(y - (16.8 + (dx + 4.5) * 0.11)) < 0.48 && dx >= -7.8 && dx <= 1.2;
            const wiperB = Math.abs(y - (16.75 + (dx - 3.5) * 0.12)) < 0.48 && dx >= -0.2 && dx <= 8.2;
            put(layer, x, y, wiperA || wiperB ? MAT.CARBON : MAT.VENT, wiperA || wiperB ? 0.2 : -0.18);
            addHintNormal(hx, hy, hz, hw, x, y, 0, -0.25, 0.96, 1.8);
            continue;
          }

          // Twin trailing rear hood NACA vent exit channels
          if (ax >= 4.2 && ax <= 7.0 && y >= 10.8 && y <= 14.4) {
            const isSlit = y === 12 || y === 14;
            put(layer, x, y, isSlit ? MAT.VENT : MAT.CARBON, isSlit ? -0.18 : 0.12);
            addHintNormal(hx, hy, hz, hw, x, y, 0, -0.25, 0.96, 1.8);
            continue;
          }

          // Detailed RHD cockpit floor / Alcantara dash / shifter / twin racing bucket seats
          const inCabin = y >= 18.6 && y <= 39.2 && ax <= w - 2.3;
          if (inCabin) {
            // Swept upper instrument dashboard & driver binnacle hump (right-hand drive: dx > 0)
            if (y <= 23.2) {
              const isGaugePod = dx >= 1.8 && dx <= 6.8 && y >= 19.6 && y <= 22.8;
              put(layer, x, y, isGaugePod ? MAT.CARBON : MAT.INTERIOR, isGaugePod ? 0.14 : -0.02);
              continue;
            }
            // Center transmission tunnel & anodized chrome gated shift knob
            if (ax <= 1.25) {
              const isKnob = y >= 26.0 && y <= 27.4 && ax <= 0.75;
              put(layer, x, y, isKnob ? MAT.CHROME : MAT.CARBON, isKnob ? 0.28 : 0.04);
              continue;
            }
            // Twin racing bucket seats with colored contrast bolsters
            if (y >= 28.5 && y <= 37.8 && ax >= 2.0 && ax <= 7.2) {
              const isBolster = ax <= 2.95 || ax >= 6.25 || y >= 36.2;
              put(layer, x, y, isBolster ? MAT.SEAT : MAT.INTERIOR, isBolster ? 0.1 : -0.06);
              continue;
            }
            put(layer, x, y, MAT.INTERIOR, -0.14);
            continue;
          }

          // Exposed mid-engine twin-turbo intake plenum bay between sculpted rear deck flanks!
          const engineHalfW = lerp(7.2, 5.4, clamp((y - 40.5) / 11.2, 0, 1));
          if (y >= 40.2 && y <= 51.6 && ax <= engineHalfW) {
            if (ax <= 0.85 && y >= 41.2 && y <= 50.4) {
              // Central brushed intake balance runner spine
              put(layer, x, y, MAT.CHROME, 0.12);
            } else if (ax >= 1.9 && ax <= 4.1 && y >= 41.5 && y <= 49.8) {
              // Twin anodized twin-turbo cam covers with crisp transverse cooling ribs
              const rib = (y & 1) === 0 ? 0.22 : -0.06;
              put(layer, x, y, MAT.ENGINE, rib);
            } else {
              put(layer, x, y, MAT.VENT, -0.2);
            }
            addHintNormal(hx, hy, hz, hw, x, y, 0, 0.1, 0.99, 1.5);
            continue;
          }

          // Sleek dark carbon rear extractor strip flanking the ducktail lip
          if (y >= 52.8 && y <= 54.5 && ax <= 4.6) {
            put(layer, x, y, MAT.VENT, -0.16);
            continue;
          }

          const stripeOk = isStripeBand(ax) && (y <= 15.8 || y >= 54.6);
          const edgeRatio = clamp(ax / Math.max(1, w), 0, 1);
          const haunchRidge =
            0.16 * gauss(y - 44.2, 5.6) * gauss(ax - (w - 1.6), 1.8) +
            0.12 * gauss(y - WHEEL_FY, 4.4) * gauss(ax - (w - 1.4), 1.7);
          const hoodPowerDome = y < 16.0 ? 0.14 * gauss(ax, 3.8) : 0;

          put(
            layer,
            x,
            y,
            MAT.PAINT,
            0.1 + haunchRidge + hoodPowerDome,
            stripeOk ? FLAG_STRIPE_MASK : 0
          );

          const domeNx =
            sgnX *
            (0.46 * Math.pow(edgeRatio, 1.45) +
              (y < 16.0 ? 0.22 * (ax / 7.5) * gauss(ax - 3.8, 3.2) : 0));
          const domeNy =
            y < 16.5 ? -0.28 * clamp((16.5 - y) / 7.0, 0.2, 1) : y > 52.5 ? 0.18 : 0;
          addHintNormal(hx, hy, hz, hw, x, y, domeNx, domeNy, 0.9, 2.8);
          continue;
        }

        // ------------------------------------------------------------------
        // LAYER 10 (z = 9): Teardrop painted aero mirror caps, subtle ducktail
        // trailing lip, rear wing swan-neck bases & lower wraparound canopy base
        // ------------------------------------------------------------------
        if (z === 9) {
          // Sculpted teardrop painted aero mirror housings + snug dark stalk bridge root
          const mx = (ax - 15.1) / 2.05;
          const my = (y - 21.85) / 1.48;
          if (mx * mx + my * my <= 1.0) {
            const isMirrorLens = y >= 22.75 && ax >= 14.0 && ax <= 16.4;
            put(
              layer,
              x,
              y,
              isMirrorLens ? MAT.MIRROR : MAT.PAINT,
              isMirrorLens ? 0.2 : 0.14 - my * 0.1
            );
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * mx * 0.45, my * 0.55 - 0.15, 0.78, 2.5);
            continue;
          }
          if (ax >= 11.6 && ax <= 13.8 && Math.abs(y - 21.35) <= 0.92) {
            put(layer, x, y, MAT.CARBON, 0.04);
            continue;
          }

          // Solid twin matte-carbon swan-neck rear GT wing lower pylon anchor mounts
          if (ax >= 5.0 && ax <= 6.7 && y >= 49.9 && y <= 53.2) {
            put(layer, x, y, MAT.CARBON, 0.08);
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.55, 0.1, 0.82, 1.8);
            continue;
          }

          // Sleek subtle integrated rear ducktail flip trailing edge across the stern
          const tailW = planformHalfWidth(y, 48.0, 56.15, 2.1, -0.3);
          if (y >= 54.0 && tailW > 0 && ax <= tailW) {
            const isTrailingLip = y >= 55.1;
            put(
              layer,
              x,
              y,
              MAT.PAINT,
              isTrailingLip ? 0.26 : 0.14,
              isStripeBand(ax) ? FLAG_STRIPE_MASK : 0
            );
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.16, -0.35, 0.92, 2.6);
            continue;
          }

          // Subtle muscular outer shoulder crest tapering back gracefully over rear haunches
          if (y >= 41.2 && y <= 54.2) {
            const bw = planformHalfWidth(y, 38.0, 55.7, 2.55, -0.35);
            if (ax >= bw - 2.35 && ax <= bw && bw > 6.5) {
              put(layer, x, y, MAT.PAINT, 0.16);
              addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.52, -0.05, 0.85, 2.4);
              continue;
            }
          }

          // Base perimeter of raked wraparound fighter canopy
          const cw = canopyHalfWidth(y, 9);
          if (cw <= 0 || ax > cw) continue;

          // Raked curved front windshield lower edge glass & dark frame seal
          const frontCurveY = 18.0 + Math.pow(ax / 11.2, 2) * 3.1;
          if (y < frontCurveY + 2.4) {
            const isSeal = y < frontCurveY + 0.55;
            const isAPillar = ax > cw - 1.25 && y > frontCurveY + 1.1;
            put(layer, x, y, isAPillar ? MAT.TRIM : isSeal ? MAT.TRIM : MAT.GLASS, isSeal ? -0.08 : 0.04);
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.25, -0.76, 0.6, 2.8);
            continue;
          }

          // Flying rear painted C-pillar buttresses framing louvered engine hatch glass
          if (y >= 39.2) {
            if (ax > cw - 2.15) {
              put(layer, x, y, MAT.PAINT, 0.14);
              addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.56, 0.24, 0.79, 2.6);
              continue;
            }
            const isLouver = y === 42 || y === 45 || y === 48;
            if (isLouver) {
              put(layer, x, y, MAT.CARBON, 0.14);
              addHintNormal(hx, hy, hz, hw, x, y, 0, 0.42, 0.9, 2.0);
            } else if (ax >= 2.0 && ax <= 3.8 && y <= 47.8) {
              // Crimson twin-turbo intake subtly peering up through recessed tinted rear hatch!
              put(layer, x, y, MAT.ENGINE, -0.02);
              addHintNormal(hx, hy, hz, hw, x, y, 0, 0.45, 0.88, 1.8);
            } else {
              put(layer, x, y, MAT.GLASS, -0.14);
              addHintNormal(hx, hy, hz, hw, x, y, 0, 0.52, 0.85, 2.4);
            }
            continue;
          }

          // Side frameless cabin window base
          if (ax > cw - 1.35) {
            const isBPillar = y >= 33.4 && y <= 34.8;
            put(layer, x, y, isBPillar ? MAT.TRIM : MAT.GLASS, isBPillar ? -0.06 : 0.0);
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.84, 0, 0.54, 2.6);
            continue;
          }

          // Cockpit RHD steering wheel ring & sculpted racing bucket backrests (visible in slice view!)
          const steerD = Math.hypot(dx - 4.3, y - 24.4);
          if (steerD >= 1.15 && steerD <= 2.15) {
            put(layer, x, y, MAT.CARBON, 0.18);
            continue;
          }
          if (y >= 32.0 && y <= 38.0 && ax >= 2.2 && ax <= 6.8) {
            const isBolster = ax <= 3.0 || ax >= 6.0 || y >= 36.6;
            put(layer, x, y, isBolster ? MAT.SEAT : MAT.INTERIOR, isBolster ? 0.16 : -0.02);
            continue;
          }
          put(layer, x, y, MAT.INTERIOR, -0.16);
          continue;
        }

        // ------------------------------------------------------------------
        // LAYERS 11..13 (z = 10..12): Raked wraparound greenhouse glass,
        // tumblehome taper, flying C-pillars, swan-neck wing pylons & endplates
        // ------------------------------------------------------------------
        if (z >= 10 && z <= 12) {
          // Twin matte-carbon swan-neck uprights sweeping cleanly aft (unbroken 1.7px width)
          const pylonShift = (z - 9) * 0.48;
          if (ax >= 5.0 && ax <= 6.7 && y >= 50.0 + pylonShift && y <= 53.3 + pylonShift) {
            put(layer, x, y, MAT.CARBON, 0.1 + (z - 10) * 0.03);
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.58, 0.12, 0.8, 1.8);
            continue;
          }

          // Compact aggressive GT3 rear wing endplate lower blade entering at z = 12
          if (z === 12 && ax >= 13.8 && ax <= 15.15 && y >= 51.6 && y <= 55.9) {
            const isOuterPaint = ax >= 14.3;
            put(layer, x, y, isOuterPaint ? MAT.PAINT : MAT.CARBON, isOuterPaint ? 0.08 : 0.04);
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.9, 0, 0.4, 2.2);
            continue;
          }

          const cw = canopyHalfWidth(y, z);
          if (cw <= 0 || ax > cw) continue;

          const t = z - 10; // 0, 1, 2
          const frontBase = 20.5 + t * 2.4;
          const frontCurveY = frontBase + Math.pow(ax / Math.max(4, cw), 2) * (2.6 - t * 0.45);
          const rearGlassStart = 39.0 - t * 0.4;

          // Raked panoramic wraparound windshield glass
          if (y < frontCurveY + 2.65) {
            const isAPillar = ax > cw - 1.3 && y > frontCurveY + 0.6;
            const isSunstrip = z === 12 && y > frontCurveY + 1.35 && !isAPillar;
            // Sweeping subtle baked glass highlight cue reinforcing live view specular
            const diagBand = Math.exp(-Math.pow((dx + (y - frontBase) * 1.15 - 1.2) / 3.0, 2));
            const secondBand = Math.exp(-Math.pow((dx + (y - frontBase) * 1.15 + 4.4) / 1.35, 2));
            const glassBias = (isSunstrip ? -0.18 : 0.02) + diagBand * 0.3 + secondBand * 0.18;
            put(layer, x, y, isAPillar ? MAT.TRIM : MAT.GLASS, isAPillar ? 0.02 : glassBias);
            addHintNormal(
              hx,
              hy,
              hz,
              hw,
              x,
              y,
              sgnX * 0.34 * (ax / Math.max(1, cw)),
              -0.72,
              0.61,
              3.2
            );
            continue;
          }

          // Rear tapered flying C-pillar buttresses & slatted engine bay glass canopy
          if (y >= rearGlassStart) {
            const pillarThickness = lerp(2.25, 1.9, t / 2);
            if (ax > cw - pillarThickness) {
              put(layer, x, y, MAT.PAINT, 0.16 + t * 0.03);
              addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.56, 0.28, 0.78, 2.8);
              continue;
            }
            const louverRow = (y === 41 || y === 44 || y === 46) && z <= 11;
            const upperVent = z === 12 && y >= 40.4;
            if (louverRow || upperVent) {
              put(layer, x, y, MAT.CARBON, 0.16);
              addHintNormal(hx, hy, hz, hw, x, y, 0, 0.44, 0.89, 2.2);
            } else {
              const glassGlint = 0.2 * gauss(dx - 1.8 + (y - 40) * 0.5, 2.4);
              put(layer, x, y, MAT.GLASS, -0.06 + glassGlint);
              addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.12, 0.58, 0.8, 2.8);
            }
            continue;
          }

          // Side window frameless glass panes with sleek B-pillar tuck
          if (ax > cw - 1.55) {
            const isBPillar = Math.abs(y - 33.8) <= 0.65;
            const sideGlint = 0.22 * gauss(y - (26.5 + t * 1.4), 2.8);
            put(layer, x, y, isBPillar ? MAT.TRIM : MAT.GLASS, isBPillar ? 0.0 : -0.04 + sideGlint);
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.8, 0, 0.6, 3.0);
            continue;
          }

          // Upper cockpit racing seat headrests & titanium half-roll-cage crossbar
          if (z === 10 && y >= 34.4 && y <= 37.6 && ax >= 2.8 && ax <= 5.9) {
            put(layer, x, y, MAT.SEAT, 0.16);
            continue;
          }
          if (z === 11 && y >= 35.0 && y <= 37.2 && ax >= 3.2 && ax <= 5.5) {
            put(layer, x, y, MAT.SEAT, 0.2);
            continue;
          }
          if (z === 11 && Math.abs(y - 37.9) <= 0.55 && ax <= cw - 2.1) {
            put(layer, x, y, MAT.CHROME, 0.14); // rear titanium roll bar!
            continue;
          }
          // Upper inner dark tinted headliner base on z = 12 to keep solid silhouette at grazing tilt
          if (z === 12) {
            put(layer, x, y, MAT.TRIM, -0.14);
          } else {
            put(layer, x, y, MAT.INTERIOR, -0.18);
          }
          continue;
        }

        // ------------------------------------------------------------------
        // LAYER 14 (z = 13): Upper tapered glass header / roof cantrails &
        // WIDE SWEPT FORGED-CARBON GT REAR WING MAIN AIRFOIL BLADE
        // ------------------------------------------------------------------
        if (z === 13) {
          // Sleek compact trapezoidal wing endplates bracketing airfoil blade
          if (ax >= 13.75 && ax <= 15.15 && y >= 51.1 && y <= 56.5) {
            const isOuterPaint = ax >= 14.25;
            put(layer, x, y, isOuterPaint ? MAT.PAINT : MAT.CARBON, isOuterPaint ? 0.12 : 0.1);
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.86, 0.08, 0.5, 2.4);
            continue;
          }
          // Substantial wide swept forged-carbon GT rear wing main airfoil blade (3.9px chord)
          if (ax < 14.05) {
            const leadY = wingLeadingY(ax);
            const chord = lerp(4.0, 3.25, Math.pow(ax / 14.05, 1.5));
            if (y >= leadY && y <= leadY + chord) {
              const chordT = (y - leadY) / chord;
              const isSwanBracket = ax >= 5.0 && ax <= 6.7 && chordT < 0.6;
              const bias = isSwanBracket ? 0.24 : lerp(0.24, -0.06, chordT);
              put(layer, x, y, MAT.CARBON, bias, FLAG_CARBON_WEAVE);
              addHintNormal(
                hx,
                hy,
                hz,
                hw,
                x,
                y,
                sgnX * 0.06,
                lerp(-0.42, 0.22, chordT),
                0.9,
                2.8
              );
              continue;
            }
          }

          // Upper greenhouse rim transitioning cleanly into sweeping painted roof cantrails
          const rw = canopyHalfWidth(y, 13);
          if (rw <= 0 || ax > rw) continue;

          const frontCurve = 24.85 + Math.pow(ax / 9.0, 2.2) * 1.6;
          if (y < frontCurve + 1.45 && ax < rw - 1.5) {
            const band = Math.exp(-Math.pow((dx + 1.4) / 2.9, 2));
            put(layer, x, y, y < frontCurve + 0.45 ? MAT.TRIM : MAT.GLASS, -0.04 + band * 0.28);
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.28, -0.68, 0.67, 3.0);
            continue;
          }
          if (y > 41.2 && ax < rw - 1.9) {
            put(layer, x, y, MAT.CARBON, 0.06);
            addHintNormal(hx, hy, hz, hw, x, y, 0, 0.48, 0.87, 2.4);
            continue;
          }
          // Twin outer painted aerodynamic roof cantrails hugging glass flanks
          if (ax >= rw - 1.95 || y < frontCurve + 2.3 || y > 40.2) {
            const edgeRatio = clamp(ax / Math.max(1, rw), 0, 1);
            put(
              layer,
              x,
              y,
              MAT.PAINT,
              0.08,
              isStripeBand(ax) && y >= frontCurve + 1.4 ? FLAG_STRIPE_MASK : 0
            );
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.56 * edgeRatio, y < 27.5 ? -0.45 : y > 40 ? 0.38 : 0, 0.78, 3.0);
            continue;
          }
          put(layer, x, y, MAT.TRIM, -0.14);
          continue;
        }

        // ------------------------------------------------------------------
        // LAYER 15 (z = 14): Sleek broad rounded-rectangle exotic coupe roof
        // deck, elevated wing trailing Gurney flap & flush painted endplate lip
        // ------------------------------------------------------------------
        if (z === 14) {
          if (ax >= 13.85 && ax <= 15.15 && y >= 51.8 && y <= 56.65) {
            const isOuterPaint = ax >= 14.3;
            put(layer, x, y, isOuterPaint ? MAT.PAINT : MAT.CARBON, isOuterPaint ? 0.16 : 0.14);
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.72, 0.12, 0.68, 2.4);
            continue;
          }
          // Crisp elevated trailing carbon Gurney flap along wing back edge
          if (ax < 14.05) {
            const leadY = wingLeadingY(ax);
            const chord = lerp(4.0, 3.25, Math.pow(ax / 14.05, 1.5));
            const trailY = leadY + chord;
            if (y >= trailY - 1.15 && y <= trailY + 0.35) {
              put(layer, x, y, MAT.CARBON, 0.28, FLAG_CARBON_WEAVE);
              addHintNormal(hx, hy, hz, hw, x, y, 0, -0.35, 0.93, 2.6);
              continue;
            }
          }

          // Broad taut coupe roof perimeter (athletic superellipse p = 3.1, NOT a stubby egg!)
          const rdy = (y - 33.7) / 8.05;
          const rdx = ax / 8.55;
          if (Math.pow(rdx, 3.05) + Math.pow(Math.abs(rdy), 3.15) <= 1.0) {
            const isRainChannel = Math.abs(ax - 7.1) < 0.42 && y >= 27.2 && y <= 40.1;
            const isRearSpoilerTrim = y >= 40.9 && ax <= 5.8;
            if (isRearSpoilerTrim) {
              put(layer, x, y, MAT.CARBON, 0.08);
              addHintNormal(hx, hy, hz, hw, x, y, 0, 0.36, 0.93, 2.6);
              continue;
            }
            const roofNx = sgnX * Math.pow(rdx, 1.45) * 0.52;
            const roofNy = Math.sign(rdy) * Math.pow(Math.abs(rdy), 1.7) * 0.46;
            put(
              layer,
              x,
              y,
              MAT.PAINT,
              0.08 - (isRainChannel ? 0.18 : 0),
              (isStripeBand(ax) ? FLAG_STRIPE_MASK : 0) | (isRainChannel ? FLAG_PANEL_SEAM : 0)
            );
            addHintNormal(hx, hy, hz, hw, x, y, roofNx, roofNy, 0.84, 3.2);
          }
          continue;
        }

        // ------------------------------------------------------------------
        // LAYER 16 (z = 15): Broad taut low-drag stamped double-bubble roof
        // crown curving seamlessly inward just 1.3px for flat supercar silhouette
        // ------------------------------------------------------------------
        if (z === 15) {
          // Crisp low trailing cap finishing the outer rear wing endplates neatly
          if (ax >= 13.95 && ax <= 15.05 && y >= 53.6 && y <= 56.4) {
            put(layer, x, y, MAT.PAINT, 0.18);
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.6, 0.14, 0.78, 2.4);
            continue;
          }

          const rdy = (y - 33.7) / 6.75;
          const rdx = ax / 7.05;
          if (Math.pow(rdx, 3.25) + Math.pow(Math.abs(rdy), 3.25) <= 1.0) {
            // Subtle sculptural double-bubble reflection contour across flat glossy stamped aluminum
            const bubbleSwell = gauss(ax - 3.6, 1.95);
            const spineDip = -0.1 * gauss(ax, 1.25);
            const bubbleNx = sgnX * ((ax - 3.55) / 4.2) * 0.42;
            const roofNy = rdy * 0.32;
            put(
              layer,
              x,
              y,
              MAT.PAINT,
              0.06 + bubbleSwell * 0.12 + spineDip,
              isStripeBand(ax) ? FLAG_STRIPE_MASK : 0
            );
            addHintNormal(hx, hy, hz, hw, x, y, bubbleNx, roofNy, 0.91, 3.6);
          }
          continue;
        }

        // ------------------------------------------------------------------
        // LAYER 17 (z = 16): Homologation GT1 central dorsal roof air-intake
        // snorkel scoop (NSX-R GT / McLaren F1 style) & twin rear aero strakes
        // ------------------------------------------------------------------
        if (z === 16) {
          if (y >= 27.6 && y <= 38.6) {
            const st = (y - 27.6) / 11.0; // 0 intake mouth -> 1 tapering rear tail spine
            const scoopW = st < 0.22 ? lerp(1.9, 2.25, st / 0.22) : lerp(2.25, 0.55, Math.pow((st - 0.22) / 0.78, 1.3));
            if (ax <= scoopW) {
              const isMouth = y <= 29.3 && ax <= scoopW - 0.55;
              const isLip = y <= 28.6 && !isMouth;
              put(
                layer,
                x,
                y,
                isMouth ? MAT.VENT : isLip ? MAT.CARBON : MAT.PAINT,
                isMouth ? -0.25 : isLip ? 0.16 : 0.14 - st * 0.08,
                !isMouth && !isLip && isStripeBand(ax) ? FLAG_STRIPE_MASK : 0
              );
              addHintNormal(
                hx,
                hy,
                hz,
                hw,
                x,
                y,
                sgnX * (ax / Math.max(0.6, scoopW)) * 0.58,
                isMouth ? -0.82 : st * 0.34,
                0.8,
                3.0
              );
              continue;
            }
          }

          // Twin sleek low-profile carbon roof trailing vortex generator strake fins
          if (Math.abs(ax - 4.75) <= 0.48 && y >= 39.0 && y <= 40.9) {
            put(layer, x, y, MAT.CARBON, 0.18);
            addHintNormal(hx, hy, hz, hw, x, y, sgnX * 0.45, 0.2, 0.87, 2.2);
          }
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // Compute pixel counts, hybrid smooth voxel normals & local ambient occlusion
  // --------------------------------------------------------------------------
  const isOccupied = (x: number, y: number, z: number): number => {
    if (x < 0 || x >= SLICE_W || y < 0 || y >= SLICE_H || z < 0 || z >= LAYER_COUNT) {
      return 0;
    }
    return layers[z].mat[idxOf(x, y)] !== MAT.EMPTY ? 1 : 0;
  };

  for (let z = 0; z < LAYER_COUNT; z++) {
    const layer = layers[z];
    let count = 0;
    for (let y = 0; y < SLICE_H; y++) {
      for (let x = 0; x < SLICE_W; x++) {
        const i = idxOf(x, y);
        if (layer.mat[i] === MAT.EMPTY) continue;
        count++;

        // Voxel outward surface gradient across local 3D neighborhood
        let gx = 0;
        let gy = 0;
        let gz = 0;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              if (dx === 0 && dy === 0 && dz === 0) continue;
              const d2 = dx * dx + dy * dy + dz * dz * 1.4;
              if (d2 > 5.2) continue;
              const occ = isOccupied(x + dx, y + dy, z + dz);
              if (occ === 0) {
                const w = 1 / d2;
                gx += dx * w;
                gy += dy * w;
                gz += dz * w * 1.15;
              }
            }
          }
        }
        const glen = Math.hypot(gx, gy, gz);
        if (glen > 0.001) {
          gx /= glen;
          gy /= glen;
          gz /= glen;
        } else {
          gz = 1;
        }

        // Blend discrete voxel normal with analytic automotive curvature loft hint
        const hw = hintW[z][i];
        let nx = gx;
        let ny = gy;
        let nz = gz;
        if (hw > 0) {
          nx = gx * 0.42 + (hintX[z][i] / hw) * 0.58 * clamp(hw * 0.5, 0.4, 1.25);
          ny = gy * 0.42 + (hintY[z][i] / hw) * 0.58 * clamp(hw * 0.5, 0.4, 1.25);
          nz = gz * 0.42 + (hintZ[z][i] / hw) * 0.58 * clamp(hw * 0.5, 0.4, 1.25);
        }
        const nlen = Math.hypot(nx, ny, nz) || 1;
        layer.nx[i] = nx / nlen;
        layer.ny[i] = ny / nlen;
        layer.nz[i] = nz / nlen;

        // Soft vertical & pocket ambient occlusion
        let upperOcc = 0;
        let upperSamples = 0;
        for (let dz = 1; dz <= 2; dz++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (z + dz >= LAYER_COUNT) continue;
              upperSamples++;
              upperOcc += isOccupied(x + dx, y + dy, z + dz);
            }
          }
        }
        const canopyShadow = upperSamples > 0 ? upperOcc / upperSamples : 0;
        const heightBounce = 0.72 + 0.28 * (z / (LAYER_COUNT - 1));
        layer.ao[i] = clamp(heightBounce * (1 - canopyShadow * 0.28), 0.42, 1.05);
      }
    }
    layer.pixelCount = count;
  }

  // Union footprint mask & ground-contact AO mask
  const footprint = new Uint8Array(SLICE_W * SLICE_H);
  const contactMask = new Uint8Array(SLICE_W * SLICE_H);
  for (let y = 0; y < SLICE_H; y++) {
    for (let x = 0; x < SLICE_W; x++) {
      const i = idxOf(x, y);
      for (let z = 0; z < LAYER_COUNT; z++) {
        if (layers[z].mat[i] !== MAT.EMPTY) {
          footprint[i] = 1;
          if (z <= 1) contactMask[i] = 1;
          break;
        }
      }
    }
  }

  return {
    width: SLICE_W,
    height: SLICE_H,
    layerCount: LAYER_COUNT,
    layers,
    footprint,
    contactMask,
  };
}

// Precomputed shoulder curve (x^1.28 * 0.52) for x in [0, 1.08] avoids per-voxel Math.pow.
const SHOULDER_LUT = new Float32Array(257);
for (let i = 0; i <= 256; i++) {
  SHOULDER_LUT[i] = Math.pow((i / 256) * 1.08, 1.28) * 0.52;
}

// Evaluate hue-shifted dithered RGB color for any voxel sample in world light space
export function shadeVoxel(
  mat: MaterialId,
  flags: number,
  shadeBias: number,
  ao: number,
  wnx: number,
  wny: number,
  wnz: number,
  objX: number,
  objY: number,
  objZ: number,
  paint: PaintFinish,
  ditherMode: DitherMode,
  lightsOn: boolean,
  racingStripe: boolean,
  brakeIntensity = 0,
  reversing = false,
  sunLit = 1
): RGB {
  // Golden-hour directional sun from upper-left + cool coastal twilight skylight bounce fill
  const keyDot = wnx * -0.58 + wny * -0.22 + wnz * 0.78;
  const fillDot = wnx * 0.6 + wny * 0.38 + wnz * 0.38;
  const key = clamp(keyDot, 0, 1) * (0.48 + 0.56 * sunLit);
  const fill = clamp(fillDot, 0, 1);

  // Crisp glossy clearcoat specular half-vector reflection sliding smoothly over curved lacquer
  const hx = -0.35;
  const hy = 0.22;
  const hz = 0.91;
  const ndh = clamp(wnx * hx + wny * hy + wnz * hz, 0, 1);

  // Object-space staggered Bayer dither lookup so checkerboard clings organically to sculpted curves
  const dither = sampleDither(ditherMode, objX + (objZ & 1), objY + objZ);

  const isWeave = (flags & FLAG_CARBON_WEAVE) !== 0;
  const weaveDelta = isWeave ? ((((objX + objY + objZ) & 1) === 0) ? 0.085 : -0.075) : 0;
  const isStripe = racingStripe && (flags & FLAG_STRIPE_MASK) !== 0 && mat === MAT.PAINT;
  const isCore = (flags & FLAG_EMISSIVE_CORE) !== 0;

  if (mat === MAT.PAINT || isStripe) {
    // Deep velvet shadow stops, vivid sunlit clearcoat body, sparkling golden-hour ridge highlight
    const n2 = ndh * ndh;
    const n4 = n2 * n2;
    const n8 = n4 * n4;
    const spec = n8 * n4 * n2 * ndh * (0.14 + 0.3 * sunLit);
    const kIdx = key <= 0 ? 0 : key >= 1.08 ? 256 : (key * (256 / 1.08) + 0.5) | 0;
    const shoulder = SHOULDER_LUT[kIdx];
    const heightLift = objZ * (0.13 / (LAYER_COUNT - 1));
    const baseLum = 0.08 + shoulder + fill * 0.11 + heightLift + shadeBias * 0.34;
    const lum = baseLum * (0.76 + 0.24 * ao) + spec;
    return quantizeRamp(isStripe ? paint.stripeRamp : paint.paintRamp, lum, dither * 0.98);
  }

  if (mat === MAT.GLASS) {
    // Dual sleek crisp diagonal studio softbox reflections gliding over deep dark petrol tint
    const sweepCoord = wnx * 1.4 - wny * 0.78 + 0.14;
    const s1 = sweepCoord * 3.1;
    const s2 = (sweepCoord - 0.52) * 5.6;
    const primaryRibbon = Math.exp(-s1 * s1);
    const secondaryRibbon = Math.exp(-s2 * s2) * 0.65;
    const n2 = ndh * ndh;
    const n4 = n2 * n2;
    const n8 = n4 * n4;
    const crispGlint = n8 * n8 * n4 * 0.38;
    const lum = 0.1 + key * 0.22 + (primaryRibbon + secondaryRibbon) * 0.38 + crispGlint + shadeBias * 0.44;
    return quantizeRamp(MAT_RAMPS.glass, lum, dither * 0.9);
  }

  if (mat === MAT.CARBON) {
    const n2 = ndh * ndh;
    const n4 = n2 * n2;
    const spec = n4 * n4 * 0.24;
    const lum = (0.2 + key * 0.44 + fill * 0.12 + spec + weaveDelta + shadeBias * 0.45) * ao;
    return quantizeRamp(MAT_RAMPS.carbon, lum, dither * 0.88);
  }

  if (mat === MAT.RUBBER) {
    const lum = (0.22 + key * 0.42 + fill * 0.14 + shadeBias * 0.5) * clamp(ao + 0.08, 0.5, 1.05);
    return quantizeRamp(MAT_RAMPS.rubber, lum, dither * 0.72);
  }

  if (mat === MAT.ALLOY) {
    const n2 = ndh * ndh;
    const spec = n2 * n2 * n2 * 0.32;
    const lum = 0.24 + key * 0.5 + fill * 0.18 + spec + shadeBias * 0.48;
    return quantizeRamp(paint.alloyRamp, lum, dither * 0.8);
  }

  if (mat === MAT.CHROME) {
    const n2 = ndh * ndh;
    const sky = clamp(0.32 + key * 0.48 + n2 * n2 * n2 * ndh * 0.4 + shadeBias * 0.4, 0, 1);
    return quantizeRamp(MAT_RAMPS.chrome, sky, dither * 0.65);
  }

  if (mat === MAT.HEADLIGHT) {
    if (lightsOn) {
      const lum = isCore ? 0.98 : clamp(0.62 + key * 0.25 + shadeBias * 0.55, 0.35, 1);
      return quantizeRamp(MAT_RAMPS.headlightOn, lum, dither * 0.5);
    }
    const lum = 0.24 + key * 0.48 + Math.pow(ndh, 8) * 0.3 + shadeBias * 0.35;
    return quantizeRamp(MAT_RAMPS.headlightOff, lum, dither * 0.7);
  }

  if (mat === MAT.TAILLIGHT) {
    if (lightsOn || brakeIntensity > 0.05) {
      const boost = brakeIntensity * 0.44;
      const lum = isCore
        ? clamp(0.84 + boost, 0.84, 1)
        : clamp(0.46 + boost + key * 0.12 + shadeBias * 0.54, 0.25, 1);
      return quantizeRamp(MAT_RAMPS.taillightOn, lum, dither * 0.42);
    }
    const lum = 0.28 + key * 0.42 + shadeBias * 0.35;
    return quantizeRamp(MAT_RAMPS.taillightOff, lum, dither * 0.7);
  }

  if (mat === MAT.AMBER) {
    if (lightsOn) {
      const lum = clamp(0.58 + key * 0.2 + (isCore ? 0.16 : 0) + shadeBias * 0.5, 0.3, 1);
      return quantizeRamp(MAT_RAMPS.amberOn, lum, dither * 0.55);
    }
    return quantizeRamp(MAT_RAMPS.amberOff, 0.35 + key * 0.4 + shadeBias * 0.3, dither * 0.65);
  }

  if (mat === MAT.CALIPER) {
    return quantizeRamp(paint.caliperRamp, 0.38 + key * 0.42 + shadeBias * 0.45, dither * 0.5);
  }

  if (mat === MAT.ENGINE) {
    const lum = 0.3 + key * 0.45 + shadeBias * 0.55;
    return quantizeRamp(paint.engineRamp, lum, dither * 0.65);
  }

  if (mat === MAT.SEAT) {
    return quantizeRamp(paint.seatRamp, 0.3 + key * 0.42 + shadeBias * 0.5, dither * 0.65);
  }

  if (mat === MAT.EXHAUST) {
    const heat = clamp(0.28 + key * 0.45 + ((objX + objZ) & 1) * 0.14 + shadeBias * 0.5, 0, 1);
    return quantizeRamp(MAT_RAMPS.exhaust, heat, dither * 0.6);
  }

  if (mat === MAT.PLATE) {
    if (reversing && objZ === 5) {
      return [255, 253, 245];
    }
    return quantizeRamp(MAT_RAMPS.plate, (lightsOn ? 0.62 : 0.4) + key * 0.3 + shadeBias * 0.4, dither * 0.5);
  }

  if (mat === MAT.INTERIOR) {
    return quantizeRamp(MAT_RAMPS.interior, (0.28 + key * 0.38 + shadeBias * 0.5) * ao, dither * 0.7);
  }

  if (mat === MAT.MIRROR) {
    return quantizeRamp(MAT_RAMPS.mirror, 0.35 + key * 0.45 + shadeBias * 0.45, dither * 0.6);
  }

  if (mat === MAT.TRIM) {
    return quantizeRamp(MAT_RAMPS.trim, (0.26 + key * 0.42 + shadeBias * 0.45) * ao, dither * 0.7);
  }

  // MAT.VENT / shadowed aperture
  return quantizeRamp(MAT_RAMPS.vent, 0.25 + key * 0.28 + shadeBias * 0.55, dither * 0.55);
}

// Render an individual raw 36x60 top-down sprite slice onto a target 2D canvas
export function renderSliceToCanvas(
  canvas: HTMLCanvasElement,
  layer: SpriteLayer,
  paint: PaintFinish,
  ditherMode: DitherMode,
  lightsOn: boolean,
  racingStripe: boolean,
  includeOutline = true
): void {
  const pad = includeOutline ? 1 : 0;
  const outW = layer.width + pad * 2;
  const outH = layer.height + pad * 2;
  if (canvas.width !== outW) canvas.width = outW;
  if (canvas.height !== outH) canvas.height = outH;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const img = ctx.createImageData(outW, outH);
  const data = img.data;
  const z = layer.meta.index;

  for (let y = 0; y < layer.height; y++) {
    for (let x = 0; x < layer.width; x++) {
      const i = y * layer.width + x;
      const mat = layer.mat[i] as MaterialId;
      if (mat === MAT.EMPTY) continue;

      const rgb = shadeVoxel(
        mat,
        layer.flags[i],
        layer.shadeBias[i],
        layer.ao[i],
        layer.nx[i],
        layer.ny[i],
        layer.nz[i],
        x,
        y,
        z,
        paint,
        ditherMode,
        lightsOn,
        racingStripe
      );
      const o = ((y + pad) * outW + (x + pad)) * 4;
      data[o] = rgb[0];
      data[o + 1] = rgb[1];
      data[o + 2] = rgb[2];
      data[o + 3] = 255;
    }
  }

  if (includeOutline) {
    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        const o = (y * outW + x) * 4;
        if (data[o + 3] !== 0) continue;
        const hasNeighbor =
          (x > 0 && data[o - 1] === 255) ||
          (x < outW - 1 && data[o + 7] === 255) ||
          (y > 0 && data[o - outW * 4 + 3] === 255) ||
          (y < outH - 1 && data[o + outW * 4 + 3] === 255);
        if (hasNeighbor) {
          data[o] = 7;
          data[o + 1] = 9;
          data[o + 2] = 15;
          data[o + 3] = 215;
        }
      }
    }
  }

  ctx.putImageData(img, 0, 0);
}
