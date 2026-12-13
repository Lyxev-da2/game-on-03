// @ts-nocheck -- imported game code, written for looser TypeScript settings
export const SLICE_W = 36;
export const SLICE_H = 60;
export const LAYER_COUNT = 17;

export type MaterialId =
  | 0 // empty
  | 1 // body paint
  | 2 // carbon fiber / aero trim
  | 3 // tire rubber
  | 4 // alloy wheel rim
  | 5 // chrome / lug / badge / exhaust inner
  | 6 // tinted glass
  | 7 // headlight quartz
  | 8 // taillight ruby
  | 9 // amber signal / side marker
  | 10 // recessed vent / grille / shadow arch
  | 11 // interior Alcantara
  | 12 // interior seat bolster / stitch accent
  | 13 // engine bay plenum / anodized valve cover
  | 14 // brake caliper
  | 15 // burnt titanium exhaust tip
  | 16 // reverse lamp / rear plate pale detail
  | 17 // rubber wiper / dark window seal / B-pillar
  | 18 // racing stripe candidate (overlays paint when enabled)
  | 19; // side mirror rear glass

export const MAT = {
  EMPTY: 0,
  PAINT: 1,
  CARBON: 2,
  RUBBER: 3,
  ALLOY: 4,
  CHROME: 5,
  GLASS: 6,
  HEADLIGHT: 7,
  TAILLIGHT: 8,
  AMBER: 9,
  VENT: 10,
  INTERIOR: 11,
  SEAT: 12,
  ENGINE: 13,
  CALIPER: 14,
  EXHAUST: 15,
  PLATE: 16,
  TRIM: 17,
  STRIPE: 18,
  MIRROR: 19,
} as const satisfies Record<string, MaterialId>;

export type DitherMode = 'bayer4' | 'bayer2' | 'off';

export type PaintId =
  | 'rosso'
  | 'cobalt'
  | 'emerald'
  | 'ivory'
  | 'tangerine'
  | 'violet';

export type RGB = readonly [number, number, number];

export interface PaintFinish {
  id: PaintId;
  name: string;
  code: string;
  swatch: string;
  swatchHighlight: string;
  paintRamp: readonly RGB[]; // 7 hue-shifted stops: deep shadow -> warm/bright specular
  alloyRamp: readonly RGB[]; // 5 metallic stops
  caliperRamp: readonly RGB[]; // 3 vivid accent stops
  stripeRamp: readonly RGB[]; // 6 stripe stops matched harmoniously to paint
  seatRamp: readonly RGB[]; // 3 bucket seat bolster accent stops
  engineRamp: readonly RGB[]; // 4 mid-engine manifold stops
  rimGlow: RGB; // subtle studio ambient reflection bounce tint
}

export interface LayerMeta {
  index: number; // 0..16
  number: string; // "01".."17"
  name: string;
  zone: 'Chassis' | 'Body' | 'Cabin' | 'Aero';
  detail: string;
}

export interface SpriteLayer {
  meta: LayerMeta;
  width: number;
  height: number;
  mat: Uint8Array;
  // Bias shifted into [-1, 1] for hand-sculpted panel creases, specular pops & grooves
  shadeBias: Float32Array;
  // Smooth unit normals blended between discrete 17-layer voxel gradient & automotive loft
  nx: Float32Array;
  ny: Float32Array;
  nz: Float32Array;
  // Ambient occlusion factor [0..1] (1 = fully exposed, lower = occluded pocket)
  ao: Float32Array;
  // Flags bitmask: bit 0 = carbon weave enabled, bit 1 = stripe eligible, bit 2 = emissive core
  flags: Uint8Array;
  pixelCount: number;
}

export const FLAG_CARBON_WEAVE = 1;
export const FLAG_STRIPE_MASK = 2;
export const FLAG_EMISSIVE_CORE = 4;
export const FLAG_PANEL_SEAM = 8;

export interface CarDataset {
  width: number;
  height: number;
  layerCount: number;
  layers: SpriteLayer[];
  // Union footprint silhouette for cast ground shadow (boolean 0/1)
  footprint: Uint8Array;
  // Lower tire & chassis footprint for tight dark contact ambient occlusion
  contactMask: Uint8Array;
}

export interface RenderOptions {
  angleDeg: number; // 0..360 rotation around vertical axis
  tiltDeg: number; // 20 (low hero stance) .. 90 (pure flat top-down)
  explode: number; // 1.0 (flush seamless) .. 3.8 (exploded stack wafers)
  paint: PaintFinish;
  ditherMode: DitherMode;
  lightsOn: boolean;
  racingStripe: boolean;
  maxVisibleLayer: number; // 0..16 cutaway upper cap
  soloLayer: number | null; // optional isolated single layer index
  highlightLayer: number | null; // hovered/selected emphasis inside full stack
  buildProgress: number; // 0..1 optional subtle lift animation during stack build
}
