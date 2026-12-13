// @ts-nocheck -- imported game code, written for looser TypeScript settings
import {
  CarDataset,
  FLAG_EMISSIVE_CORE,
  FLAG_PANEL_SEAM,
  LAYER_COUNT,
  MAT,
  MaterialId,
  PaintFinish,
} from '../types/sprite';
import { BAYER_4X4, OUTLINE_INK } from '../data/palettes';
import { shadeVoxel } from '../engine/carBuilder';
import { SHADOW_DIR_X, SHADOW_DIR_Y, SQUASH_Y } from './track';

const BUF_W = 116;
const BUF_H = 116;
const CX_BUF = BUF_W >> 1; // 58
const CY_BUF = (BUF_H >> 1) + 9; // room for 17 stacked vertical layers rising toward -Y

const LIGHT_W = 188;
const LIGHT_H = 172;
const LIGHT_CX = LIGHT_W >> 1;
const LIGHT_CY = LIGHT_H >> 1;

const KINGPIN_Y = 14.0;
const KINGPIN_LX = 17.5 - 12.35; // 5.15
const KINGPIN_RX = 17.5 + 12.35; // 29.85

const GLOW_OFFSETS = [
  -BUF_W, BUF_W, -1, 1,
  -BUF_W - 1, -BUF_W + 1, BUF_W - 1, BUF_W + 1,
  -2 * BUF_W, 2 * BUF_W, -2, 2,
];
const GLOW_WEIGHTS = [0.34, 0.14, 0.11];
const BRAKE_WEIGHTS = [0.44, 0.2, 0.22];

interface LayerBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface DynamicCarRenderParams {
  angle: number; // radians; 0 = heading North (-Y), +clockwise
  steerVisual: number; // radians visual front wheel turn angle
  roll: number; // lateral coilover body lean (-1.5 .. +1.5)
  pitch: number; // longitudinal squat (+) / nose-dive (-) (-1.5 .. +1.5)
  heave: number; // subtle vertical body bounce offset in px
  brake: number; // [0..1] brake lamp intensification
  reversing: boolean;
  sunLit: number; // [0.28..1] dynamic golden sunlight vs cool tree/gantry shadow
  boostTimer: number; // > 0 fiery exhaust boost under-glow
  boostTier: number; // 1 | 2 | 3
  driftTier: number; // 0 | 1 | 2 | 3 subtle diffuser heat glint while drifting
  paint: PaintFinish;
  racingStripe: boolean;
}

function isWheelMat(m: MaterialId): boolean {
  return (
    m === MAT.RUBBER ||
    m === MAT.ALLOY ||
    m === MAT.CHROME ||
    m === MAT.CALIPER
  );
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// Fast exp(-x) LUT for x in [0, 4] used by headlight & taillight Bayer pools.
const EXP_LUT_SIZE = 256;
const EXP_LUT_SCALE = EXP_LUT_SIZE / 4;
const EXP_NEG_LUT = new Float32Array(EXP_LUT_SIZE + 1);
for (let i = 0; i <= EXP_LUT_SIZE; i++) {
  EXP_NEG_LUT[i] = Math.exp(-(i / EXP_LUT_SCALE));
}
function fastExpNeg(x: number): number {
  if (x >= 4) return 0;
  return EXP_NEG_LUT[(x * EXP_LUT_SCALE + 0.5) | 0];
}

export class DynamicCarSprite {
  private readonly dataset: CarDataset;
  private readonly bounds: LayerBounds[];
  private readonly halfW: number;
  private readonly halfH: number;

  readonly spriteCanvas: HTMLCanvasElement;
  private readonly spriteCtx: CanvasRenderingContext2D;
  private readonly spriteImg: ImageData;
  private readonly spriteData: Uint8ClampedArray;
  private readonly occLayer: Int8Array;
  private readonly occMat: Uint8Array;
  private readonly occFlags: Uint8Array;
  private readonly emR: Float32Array;
  private readonly emG: Float32Array;
  private readonly emB: Float32Array;
  private readonly glowPixels = new Uint16Array(BUF_W * BUF_H);
  private glowCount = 0;
  private prevShadowKey = NaN;
  private prevLightKey = NaN;
  private prevBodyKey = '';
  private prevSpriteRect = { x0: 0, y0: 0, x1: BUF_W - 1, y1: BUF_H - 1 };
  private prevShadowRect = { x0: 0, y0: 0, x1: BUF_W - 1, y1: BUF_H - 1 };

  readonly shadowCanvas: HTMLCanvasElement;
  private readonly shadowCtx: CanvasRenderingContext2D;
  private readonly shadowImg: ImageData;
  private readonly shadowData: Uint8ClampedArray;

  readonly lightCanvas: HTMLCanvasElement;
  private readonly lightCtx: CanvasRenderingContext2D;
  private readonly lightImg: ImageData;
  private readonly lightData: Uint8ClampedArray;

  constructor(dataset: CarDataset) {
    this.dataset = dataset;
    this.halfW = (dataset.width - 1) * 0.5;
    this.halfH = (dataset.height - 1) * 0.5;

    this.bounds = dataset.layers.map((layer) => {
      let minX = layer.width;
      let maxX = -1;
      let minY = layer.height;
      let maxY = -1;
      for (let y = 0; y < layer.height; y++) {
        for (let x = 0; x < layer.width; x++) {
          if (layer.mat[y * layer.width + x] !== MAT.EMPTY) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      // Small safety margin for kingpin-rotated front wheels on lower slices
      const pad = layer.meta.index <= 6 ? 2 : 0;
      return {
        minX: minX - pad,
        maxX: maxX + pad,
        minY: minY - pad,
        maxY: maxY + pad,
      };
    });

    this.spriteCanvas = document.createElement('canvas');
    this.spriteCanvas.width = BUF_W;
    this.spriteCanvas.height = BUF_H;
    this.spriteCtx = this.spriteCanvas.getContext('2d')!;
    this.spriteImg = this.spriteCtx.createImageData(BUF_W, BUF_H);
    this.spriteData = this.spriteImg.data;
    const total = BUF_W * BUF_H;
    this.occLayer = new Int8Array(total);
    this.occMat = new Uint8Array(total);
    this.occFlags = new Uint8Array(total);
    this.emR = new Float32Array(total);
    this.emG = new Float32Array(total);
    this.emB = new Float32Array(total);

    this.shadowCanvas = document.createElement('canvas');
    this.shadowCanvas.width = BUF_W;
    this.shadowCanvas.height = BUF_H;
    this.shadowCtx = this.shadowCanvas.getContext('2d')!;
    this.shadowImg = this.shadowCtx.createImageData(BUF_W, BUF_H);
    this.shadowData = this.shadowImg.data;

    this.lightCanvas = document.createElement('canvas');
    this.lightCanvas.width = LIGHT_W;
    this.lightCanvas.height = LIGHT_H;
    this.lightCtx = this.lightCanvas.getContext('2d')!;
    this.lightImg = this.lightCtx.createImageData(LIGHT_W, LIGHT_H);
    this.lightData = this.lightImg.data;
  }

  private renderShadow(p: DynamicCarRenderParams, cosA: number, sinA: number): void {
    const invSquash = 1 / SQUASH_Y;
    const fp = this.dataset.footprint;
    const sw = this.dataset.width;
    const sh = this.dataset.height;
    const halfW = this.halfW;
    const halfH = this.halfH;

    const sData = this.shadowData;
    sData.fill(0);
    const lift = Math.max(0, p.heave);
    const shiftX = SHADOW_DIR_X * (7.2 + lift * 0.9);
    const shiftWY = SHADOW_DIR_Y * (7.2 + lift * 0.9);

    const radiusX = (sw * Math.abs(cosA) + sh * Math.abs(sinA)) * 0.5;
    const radiusY = (sw * Math.abs(sinA) + sh * Math.abs(cosA)) * 0.5 * SQUASH_Y;
    const x0 = Math.max(0, Math.floor(CX_BUF - radiusX));
    const x1 = Math.min(BUF_W - 1, Math.ceil(CX_BUF + radiusX + shiftX));
    const y0 = Math.max(0, Math.floor(CY_BUF - radiusY));
    const y1 = Math.min(BUF_H - 1, Math.ceil(CY_BUF + radiusY + shiftWY * SQUASH_Y));
    const castAlpha = Math.round(98 * (0.65 + 0.35 * p.sunLit));
    const shiftLX = -shiftX * cosA - shiftWY * sinA;
    const shiftLY = shiftX * sinA - shiftWY * cosA;
    for (let sy = y0; sy <= y1; sy++) {
      const wy = (sy - CY_BUF) * invSquash;
      const row = sy * BUF_W;
      const dx0 = x0 - CX_BUF;
      let clxF = dx0 * cosA + wy * sinA + halfW + 0.5;
      let clyF = -dx0 * sinA + wy * cosA + halfH + 0.5;
      const bayerRow = (sy & 3) << 2;
      for (let sx = x0; sx <= x1; sx++, clxF += cosA, clyF -= sinA) {
        const clx = Math.floor(clxF);
        const cly = Math.floor(clyF);
        let alpha = 0;
        if (clx >= 0 && clx < sw && cly >= 0 && cly < sh && fp[cly * sw + clx]) {
          alpha = 152;
        } else {
          const slx = Math.floor(clxF + shiftLX);
          const sly = Math.floor(clyF + shiftLY);
          if (slx >= 0 && slx < sw && sly >= 0 && sly < sh && fp[sly * sw + slx]) {
            alpha = BAYER_4X4[bayerRow | (sx & 3)] > -0.34 ? castAlpha : 52;
          }
        }
        if (alpha > 0) {
          const o = (row + sx) * 4;
          sData[o] = 8;
          sData[o + 1] = 11;
          sData[o + 2] = 24;
          sData[o + 3] = alpha;
        }
      }
    }
    const pr = this.prevShadowRect;
    const ux0 = Math.min(pr.x0, x0);
    const uy0 = Math.min(pr.y0, y0);
    const ux1 = Math.max(pr.x1, x1);
    const uy1 = Math.max(pr.y1, y1);
    this.shadowCtx.putImageData(this.shadowImg, 0, 0, ux0, uy0, ux1 - ux0 + 1, uy1 - uy0 + 1);
    pr.x0 = x0; pr.y0 = y0; pr.x1 = x1; pr.y1 = y1;
  }

  private renderLights(p: DynamicCarRenderParams, cosA: number, sinA: number): void {
    const invSquash = 1 / SQUASH_Y;
    const lData = this.lightData;
    lData.fill(0);
    const brakeBoost = p.brake;
    const isBoosting = p.boostTimer > 0.01;
    const glowActive = isBoosting || p.driftTier > 0;
    const isCyanGlow = (isBoosting && p.boostTier >= 3) || (!isBoosting && p.driftTier >= 3);
    const steerSweep = p.steerVisual * 14;
    const maxRear = 46 + brakeBoost * 24 + (isBoosting ? 18 : 0);
    const rearAlpha = 70 + brakeBoost * 62 + (isBoosting ? 54 : 0);
    const jetStrength = isBoosting ? 1.35 : 0.45 + p.driftTier * 0.16;
    const beamLimit = -22 - 60 * (1 - Math.sqrt(0.06));

    // Tight rotated AABB enclosing both front headlight & rear taillight cones.
    const lxMax = 52;
    const fx0 = -lxMax * cosA - beamLimit * sinA;
    const fx1 = lxMax * cosA - beamLimit * sinA;
    const fx2 = -lxMax * cosA - maxRear * sinA;
    const fx3 = lxMax * cosA - maxRear * sinA;
    const fy0 = (-lxMax * sinA + beamLimit * cosA) * SQUASH_Y;
    const fy1 = (lxMax * sinA + beamLimit * cosA) * SQUASH_Y;
    const fy2 = (-lxMax * sinA + maxRear * cosA) * SQUASH_Y;
    const fy3 = (lxMax * sinA + maxRear * cosA) * SQUASH_Y;
    const lx0 = Math.max(0, Math.floor(LIGHT_CX + Math.min(fx0, fx1, fx2, fx3)));
    const lx1 = Math.min(LIGHT_W - 1, Math.ceil(LIGHT_CX + Math.max(fx0, fx1, fx2, fx3)));
    const ly0 = Math.max(0, Math.floor(LIGHT_CY + Math.min(fy0, fy1, fy2, fy3)));
    const ly1 = Math.min(LIGHT_H - 1, Math.ceil(LIGHT_CY + Math.max(fy0, fy1, fy2, fy3)));
    const rearSpanInv = 1 / (maxRear - 24);
    const rearSpreadSlope = 0.4 + brakeBoost * 0.14;
    const rearGain = 0.68 + brakeBoost * 0.85;

    for (let sy = ly0; sy <= ly1; sy++) {
      const wy = (sy - LIGHT_CY) * invSquash;
      const dx0 = lx0 - LIGHT_CX;
      let lx = dx0 * cosA + wy * sinA;
      let ly = -dx0 * sinA + wy * cosA;
      const row = sy * LIGHT_W;
      const bayerRow = (sy & 3) << 2;
      for (let sx = lx0; sx <= lx1; sx++, lx += cosA, ly -= sinA) {
        if (ly <= beamLimit || ly >= maxRear || (ly >= -22 && ly <= 24)) continue;

        // Both cones have the same falloff, so only the nearer lamp can win.
        if (ly < -22) {
          if (lx >= 52 || lx <= -52) continue;
          const distF = -22 - ly;
          const t = distF * (1 / 60);
          const aimX = lx - steerSweep * t * t;
          const spread = 4.2 + distF * 0.34;
          const offset = ((aimX < 0 ? -aimX : aimX) - 8.6 - distF * 0.08) / spread;
          const o2 = offset * offset;
          if (o2 > 3) continue;
          const fall = (1 - t) * (1 - t);
          const intensity = fastExpNeg(o2) * fall;
          if (intensity > 0.06) {
            const d = BAYER_4X4[bayerRow | (sx & 3)];
            const q = clamp(Math.floor(intensity * 3.4 + d * 0.96 + 0.05), 0, 3) / 3;
            if (q > 0) {
              const o = (row + sx) * 4;
              lData[o] = 255;
              lData[o + 1] = 244;
              lData[o + 2] = 202;
              lData[o + 3] = Math.round(q * 66);
            }
          }
          continue;
        }

        // Rear crimson taillight + dramatic glowing brake lamp reflection halo + boost diffuser flare
        if (lx < 38 && lx > -38) {
          const d = BAYER_4X4[bayerRow | (sx & 3)];
          const distB = ly - 24;
          const t = distB * rearSpanInv;
          const spread = 5.4 + distB * rearSpreadSlope;
          const offset = ((lx < 0 ? -lx : lx) - 7.2) / spread;
          const fall = (1 - t) * (1 - t);
          let rr = 242;
          let gg = 38;
          let bb = 54;
          let intensity = fastExpNeg(offset * offset) * fall * rearGain;
          if (glowActive) {
            const cr = lx / (8 + distB * 0.28);
            const centerCone = fastExpNeg(cr * cr) * fall * jetStrength;
            if (centerCone > intensity * 0.65) {
              if (isCyanGlow) {
                rr = 112;
                gg = 236;
                bb = 255;
              } else {
                rr = 255;
                gg = 158;
                bb = 62;
              }
              intensity = Math.max(intensity, centerCone);
            }
          }
          if (intensity > 0.06) {
            const q = clamp(Math.floor(intensity * 3.5 + d * 0.96 + 0.05), 0, 3) / 3;
            if (q > 0) {
              const o = (row + sx) * 4;
              lData[o] = rr;
              lData[o + 1] = gg;
              lData[o + 2] = bb;
              lData[o + 3] = Math.round(q * rearAlpha);
            }
          }
        }
      }
    }
    this.lightCtx.putImageData(this.lightImg, 0, 0);
  }

  render(p: DynamicCarRenderParams): void {
    const cosA = Math.cos(p.angle);
    const sinA = Math.sin(p.angle);
    const invSquash = 1 / SQUASH_Y;
    const sw = this.dataset.width;
    const sh = this.dataset.height;
    const halfW = this.halfW;
    const halfH = this.halfH;

    // Quantize pose to sub-pixel precision so steady/straight/120Hz frames skip redundant rasterization & uploads.
    const qAngle = Math.round(p.angle * 320);
    const qSun = Math.round(p.sunLit * 40);
    const qHeave = Math.round(Math.max(0, p.heave) * 8);
    const shadowKey = qAngle * 4096 + qSun * 64 + qHeave;
    if (shadowKey !== this.prevShadowKey) {
      this.prevShadowKey = shadowKey;
      this.renderShadow(p, cosA, sinA);
    }

    const qSteer = Math.round(p.steerVisual * 64);
    const qBrake = Math.round(p.brake * 32);
    const boostBit = p.boostTimer > 0.01 ? 1 : 0;
    const lightKey = (((qAngle * 128 + (qSteer + 64)) * 36 + qBrake) * 32) + p.driftTier * 8 + p.boostTier * 2 + boostBit;
    if (lightKey !== this.prevLightKey) {
      this.prevLightKey = lightKey;
      this.renderLights(p, cosA, sinA);
    }

    const qRoll = Math.round(p.roll * 40);
    const qPitch = Math.round(p.pitch * 40);
    const qBodyHeave = Math.round(p.heave * 10);
    const bodyKey = `${qAngle}|${qSteer}|${qRoll}|${qPitch}|${qBodyHeave}|${qBrake}|${qSun}|${p.reversing ? 1 : 0}|${p.racingStripe ? 1 : 0}|${p.paint.id}`;
    if (bodyKey === this.prevBodyKey) return;
    this.prevBodyKey = bodyKey;

    const data = this.spriteData;
    const occLayer = this.occLayer;
    const occMat = this.occMat;
    const occFlags = this.occFlags;
    data.fill(0);
    occLayer.fill(-1);

    // Pre-compute kingpin front wheel inverse turn cosine/sine when wheel angle is perceptible
    const steerAbs = Math.abs(p.steerVisual);
    const turnWheels = steerAbs > 0.04;
    const wCos = turnWheels ? Math.cos(-p.steerVisual) : 1;
    const wSin = turnWheels ? Math.sin(-p.steerVisual) : 0;
    const steerCos = Math.cos(p.angle + p.steerVisual);
    const steerSin = Math.sin(p.angle + p.steerVisual);

    // Car-local right & aft vectors projected into scratchpad screen pixel space for real coilover lean
    const rightSX = cosA;
    const rightSY = sinA * SQUASH_Y;
    const aftSX = -sinA;
    const aftSY = cosA * SQUASH_Y;

    const layerStep = 1.0;
    let left = BUF_W;
    let top = BUF_H;
    let right = 0;
    let bottom = 0;

    // Opaque layers: visit the roof first so only the visible voxel is shaded.
    for (let z = LAYER_COUNT - 1; z >= 0; z--) {
      const layer = this.dataset.layers[z];
      const b = this.bounds[z];
      if (b.maxX < b.minX) continue;

      // Rubber tire contact patches stay glued firmly to the tarmac; sprung body leans cleanly on z >= 2!
      const sprung = z <= 1 ? 0 : (z - 1) / (LAYER_COUNT - 2);
      const rollAmt = sprung * p.roll * 2.25;
      const pitchAmt = sprung * p.pitch * 2.05;
      const heaveAmt = z === 0 ? 0 : p.heave * (0.35 + 0.65 * sprung);

      const ox = CX_BUF + rightSX * rollAmt + aftSX * pitchAmt;
      const oy = CY_BUF - z * layerStep + rightSY * rollAmt + aftSY * pitchAmt - heaveAmt;

      // Compute razor-tight rotated screen AABB for this specific slice
      const cMinX = b.minX - halfW;
      const cMaxX = b.maxX - halfW;
      const cMinY = b.minY - halfH;
      const cMaxY = b.maxY - halfH;
      const xs0 = cMinX * cosA - cMinY * sinA;
      const xs1 = cMaxX * cosA - cMinY * sinA;
      const xs2 = cMinX * cosA - cMaxY * sinA;
      const xs3 = cMaxX * cosA - cMaxY * sinA;
      const ys0 = (cMinX * sinA + cMinY * cosA) * SQUASH_Y;
      const ys1 = (cMaxX * sinA + cMinY * cosA) * SQUASH_Y;
      const ys2 = (cMinX * sinA + cMaxY * cosA) * SQUASH_Y;
      const ys3 = (cMaxX * sinA + cMaxY * cosA) * SQUASH_Y;

      const x0 = Math.max(2, Math.floor(ox + Math.min(xs0, xs1, xs2, xs3)) - 1);
      const x1 = Math.min(BUF_W - 3, Math.ceil(ox + Math.max(xs0, xs1, xs2, xs3)) + 1);
      const y0 = Math.max(2, Math.floor(oy + Math.min(ys0, ys1, ys2, ys3)) - 1);
      const y1 = Math.min(BUF_H - 3, Math.ceil(oy + Math.max(ys0, ys1, ys2, ys3)) + 1);
      left = Math.min(left, x0);
      top = Math.min(top, y0);
      right = Math.max(right, x1);
      bottom = Math.max(bottom, y1);

      const matArr = layer.mat;
      const flagsArr = layer.flags;
      const biasArr = layer.shadeBias;
      const aoArr = layer.ao;
      const nxArr = layer.nx;
      const nyArr = layer.ny;
      const nzArr = layer.nz;
      const checkFrontWheel = turnWheels && z <= 6;

      for (let sy = y0; sy <= y1; sy++) {
        const wy = (sy - oy) * invSquash;
        const dx0 = x0 - ox;
        let lxF = dx0 * cosA + wy * sinA + halfW;
        let lyF = -dx0 * sinA + wy * cosA + halfH;
        const row = sy * BUF_W;

        for (let sx = x0; sx <= x1; sx++, lxF += cosA, lyF -= sinA) {
          const di = row + sx;
          if (occLayer[di] !== -1) continue;
          let lx = Math.floor(lxF + 0.5);
          let ly = Math.floor(lyF + 0.5);

          let mat: MaterialId = MAT.EMPTY;
          let si = 0;
          let nRotCos = cosA;
          let nRotSin = sinA;

          if (checkFrontWheel && lyF >= 6.5 && lyF <= 21.8 && (lxF <= 9.2 || lxF >= 25.8)) {
            // Pivot sample smoothly around front left / right steering kingpin axis
            const kpx = lxF < 17.5 ? KINGPIN_LX : KINGPIN_RX;
            const rdx = lxF - kpx;
            const rdy = lyF - KINGPIN_Y;
            const wlx = Math.floor(kpx + rdx * wCos - rdy * wSin + 0.5);
            const wly = Math.floor(KINGPIN_Y + rdx * wSin + rdy * wCos + 0.5);
            if (wlx >= 0 && wlx < sw && wly >= 0 && wly < sh) {
              const wsi = wly * sw + wlx;
              const wm = matArr[wsi] as MaterialId;
              if (isWheelMat(wm)) {
                mat = wm;
                si = wsi;
                lx = wlx;
                ly = wly;
                nRotCos = steerCos;
                nRotSin = steerSin;
              }
            }
            // Fall through strictly for non-wheel body fender voxels overhanging the arch rim
            if (mat === MAT.EMPTY && lx >= 0 && lx < sw && ly >= 0 && ly < sh) {
              const bsi = ly * sw + lx;
              const bm = matArr[bsi] as MaterialId;
              if (bm !== MAT.EMPTY && !isWheelMat(bm)) {
                mat = bm;
                si = bsi;
              }
            }
          } else if (lx >= 0 && lx < sw && ly >= 0 && ly < sh) {
            si = ly * sw + lx;
            mat = matArr[si] as MaterialId;
          }

          if (mat === MAT.EMPTY) continue;

          const lnx = nxArr[si];
          const lny = nyArr[si];
          const lnz = nzArr[si];
          const wnx = lnx * nRotCos - lny * nRotSin;
          const wny = lnx * nRotSin + lny * nRotCos;

          const rgb = shadeVoxel(
            mat,
            flagsArr[si],
            biasArr[si],
            aoArr[si],
            wnx,
            wny,
            lnz,
            lx,
            ly,
            z,
            p.paint,
            'bayer4',
            true,
            p.racingStripe,
            p.brake,
            p.reversing,
            p.sunLit
          );

          const o = di * 4;
          // Delicate golden-hour sunset tint warmth in sun, cool twilight blue kiss in shade
          if (p.sunLit < 0.96 && mat !== MAT.HEADLIGHT && mat !== MAT.TAILLIGHT && mat !== MAT.AMBER) {
            const shadeMix = (1 - p.sunLit) * 0.28;
            data[o] = Math.round(rgb[0] * (1 - shadeMix) + 12 * shadeMix);
            data[o + 1] = Math.round(rgb[1] * (1 - shadeMix) + 18 * shadeMix);
            data[o + 2] = Math.round(rgb[2] * (1 - shadeMix) + 44 * shadeMix);
          } else {
            data[o] = rgb[0];
            data[o + 1] = rgb[1];
            data[o + 2] = rgb[2];
          }
          data[o + 3] = 255;
          occLayer[di] = z;
          occMat[di] = mat;
          occFlags[di] = flagsArr[si];
        }
      }
    }

    this.finishSprite(left, top, right, bottom, p.brake);
    const pr = this.prevSpriteRect;
    const nx0 = Math.max(0, left - 2);
    const ny0 = Math.max(0, top - 2);
    const nx1 = Math.min(BUF_W - 1, right + 2);
    const ny1 = Math.min(BUF_H - 1, bottom + 2);
    const ux0 = Math.min(pr.x0, nx0);
    const uy0 = Math.min(pr.y0, ny0);
    const ux1 = Math.max(pr.x1, nx1);
    const uy1 = Math.max(pr.y1, ny1);
    this.spriteCtx.putImageData(this.spriteImg, 0, 0, ux0, uy0, ux1 - ux0 + 1, uy1 - uy0 + 1);
    pr.x0 = nx0; pr.y0 = ny0; pr.x1 = nx1; pr.y1 = ny1;
  }

  private finishSprite(left: number, top: number, right: number, bottom: number, brake: number): void {
    const data = this.spriteData;
    const occLayer = this.occLayer;
    const occMat = this.occMat;
    const occFlags = this.occFlags;
    // Restrict outline and crease checks to the stack's projected bounds plus one ink pixel.
    for (let sy = top - 1; sy <= bottom + 1; sy++) {
      const row = sy * BUF_W;
      for (let sx = left - 1; sx <= right + 1; sx++) {
        const i = row + sx;
        const zHere = occLayer[i];
        if (zHere === -1) {
          if (
            occLayer[i - BUF_W] !== -1 ||
            occLayer[i + BUF_W] !== -1 ||
            occLayer[i - 1] !== -1 ||
            occLayer[i + 1] !== -1
          ) {
            const o = i * 4;
            data[o] = OUTLINE_INK[0];
            data[o + 1] = OUTLINE_INK[1];
            data[o + 2] = OUTLINE_INK[2];
            data[o + 3] = 255;
          }
          continue;
        }
        const m = occMat[i];
        if (m === MAT.HEADLIGHT || m === MAT.TAILLIGHT || m === MAT.AMBER) {
          const braking = brake > 0.25 && m === MAT.TAILLIGHT;
          if (braking || (occFlags[i] & FLAG_EMISSIVE_CORE) !== 0) {
            this.spreadGlow(i, m, brake, braking);
          }
          continue;
        }
        const zAbove = occLayer[i - BUF_W];
        const zLeft = occLayer[i - 1];
        const zBelow = occLayer[i + BUF_W];
        if ((zAbove !== -1 && zAbove - zHere >= 2) || (zLeft !== -1 && zLeft - zHere >= 3)) {
          const o = i * 4;
          data[o] = Math.round(data[o] * 0.72);
          data[o + 1] = Math.round(data[o + 1] * 0.72);
          data[o + 2] = Math.round(data[o + 2] * 0.79);
        } else if (zBelow !== -1 && zHere - zBelow >= 3) {
          const o = i * 4;
          data[o] = Math.round(data[o] * 0.78);
          data[o + 1] = Math.round(data[o + 1] * 0.78);
          data[o + 2] = Math.round(data[o + 2] * 0.84);
        } else if ((occFlags[i] & FLAG_PANEL_SEAM) !== 0) {
          const o = i * 4;
          data[o] = Math.round(data[o] * 0.85);
          data[o + 1] = Math.round(data[o + 1] * 0.84);
          data[o + 2] = Math.round(data[o + 2] * 0.9);
        }
      }
    }

    // Composite and clear just the pixels touched by the lamp kernels.
    for (let k = 0; k < this.glowCount; k++) {
      const i = this.glowPixels[k];
      const ar = this.emR[i];
      const ag = this.emG[i];
      const ab = this.emB[i];
      this.emR[i] = this.emG[i] = this.emB[i] = 0;
      const o = i * 4;
      if (data[o + 3] === 0) {
        data[o] = Math.round(ar * 1.45);
        data[o + 1] = Math.round(ag * 1.45);
        data[o + 2] = Math.round(ab * 1.45);
        data[o + 3] = Math.min(215, Math.round(Math.max(ar, ag, ab) * 0.95));
      } else {
        data[o] = Math.round(data[o] + ar * 0.62);
        data[o + 1] = Math.round(data[o + 1] + ag * 0.62);
        data[o + 2] = Math.round(data[o + 2] + ab * 0.62);
      }
    }
    this.glowCount = 0;
  }

  private spreadGlow(i: number, material: number, brake: number, braking: boolean): void {
    const scale = material === MAT.TAILLIGHT ? 1 + brake * 0.92 : 1;
    const r = 255 * scale;
    const g = material === MAT.TAILLIGHT ? (52 + brake * 36) * scale : material === MAT.AMBER ? 152 : 242;
    const b = material === MAT.TAILLIGHT ? 64 * scale : material === MAT.AMBER ? 44 : 198;
    const weights = braking ? BRAKE_WEIGHTS : GLOW_WEIGHTS;
    for (let k = 0; k < GLOW_OFFSETS.length; k++) {
      const idx = i + GLOW_OFFSETS[k];
      const w = weights[k >> 2];
      if (this.emR[idx] === 0) this.glowPixels[this.glowCount++] = idx;
      this.emR[idx] = Math.max(this.emR[idx], r * w);
      this.emG[idx] = Math.max(this.emG[idx], g * w);
      this.emB[idx] = Math.max(this.emB[idx], b * w);
    }
  }

  drawLights(ctx: CanvasRenderingContext2D, sx: number, sy: number): void {
    ctx.drawImage(this.lightCanvas, Math.round(sx) - LIGHT_CX, Math.round(sy) - LIGHT_CY);
  }

  drawShadow(ctx: CanvasRenderingContext2D, sx: number, sy: number): void {
    ctx.drawImage(this.shadowCanvas, Math.round(sx) - CX_BUF, Math.round(sy) - CY_BUF);
  }

  drawBody(ctx: CanvasRenderingContext2D, sx: number, sy: number): void {
    ctx.drawImage(this.spriteCanvas, Math.round(sx) - CX_BUF, Math.round(sy) - CY_BUF);
  }
}
