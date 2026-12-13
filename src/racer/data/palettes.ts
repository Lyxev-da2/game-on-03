// @ts-nocheck -- imported game code, written for looser TypeScript settings
import { DitherMode, PaintFinish, PaintId, RGB } from '../types/sprite';

// Classic 4x4 ordered Bayer threshold matrix normalized centered in [-0.5, +0.5]
export const BAYER_4X4: readonly number[] = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
].map((v) => (v + 0.5) / 16 - 0.5);

// Punchy 2x2 crosshatch Bayer matrix normalized in [-0.5, +0.5]
export const BAYER_2X2: readonly number[] = [
  0, 2,
  3, 1,
].map((v) => (v + 0.5) / 4 - 0.5);

export function sampleDither(mode: DitherMode, x: number, y: number): number {
  if (mode === 'off') return 0;
  if (mode === 'bayer2') {
    return BAYER_2X2[((y & 1) << 1) | (x & 1)] * 0.96;
  }
  return BAYER_4X4[((y & 3) << 2) | (x & 3)] * 1.02;
}

export function quantizeRamp(
  ramp: readonly RGB[],
  value: number,
  ditherOffset: number
): RGB {
  const maxIdx = ramp.length - 1;
  const clamped = value < 0 ? 0 : value > 1 ? 1 : value;
  const scaled = clamped * maxIdx + ditherOffset;
  let idx = Math.floor(scaled + 0.5);
  if (idx < 0) idx = 0;
  else if (idx > maxIdx) idx = maxIdx;
  return ramp[idx];
}

// Shared hue-shifted automotive alloy ramps
const ALLOY_GOLD: readonly RGB[] = [
  [48, 34, 22],
  [96, 70, 38],
  [156, 120, 66],
  [212, 178, 114],
  [250, 234, 184],
];

const ALLOY_SILVER: readonly RGB[] = [
  [44, 50, 66],
  [88, 98, 120],
  [142, 154, 176],
  [198, 210, 228],
  [244, 249, 255],
];

const ALLOY_BRONZE: readonly RGB[] = [
  [38, 27, 22],
  [78, 56, 42],
  [126, 92, 66],
  [178, 138, 102],
  [226, 194, 156],
];

const ALLOY_GUNMETAL: readonly RGB[] = [
  [26, 30, 40],
  [54, 62, 78],
  [90, 102, 124],
  [136, 150, 174],
  [194, 208, 228],
];

// Shared brake caliper accents
const CALIPER_RED: readonly RGB[] = [
  [104, 16, 28],
  [196, 32, 42],
  [255, 102, 86],
];

const CALIPER_GOLD: readonly RGB[] = [
  [112, 74, 14],
  [208, 148, 24],
  [255, 218, 94],
];

const CALIPER_TEAL: readonly RGB[] = [
  [14, 84, 88],
  [34, 168, 162],
  [122, 242, 224],
];

// Shared heritage stripe ramps
const STRIPE_CREAM: readonly RGB[] = [
  [76, 70, 82],
  [124, 117, 126],
  [174, 166, 166],
  [214, 206, 196],
  [240, 234, 220],
  [255, 252, 244],
];

const STRIPE_CARBON_RED: readonly RGB[] = [
  [66, 14, 26],
  [116, 20, 34],
  [168, 30, 40],
  [214, 48, 48],
  [245, 96, 74],
  [255, 168, 130],
];

const STRIPE_GRAPHITE: readonly RGB[] = [
  [18, 21, 30],
  [34, 40, 54],
  [56, 65, 84],
  [84, 96, 120],
  [120, 134, 160],
  [164, 178, 204],
];

export const PAINT_FINISHES: readonly PaintFinish[] = [
  {
    id: 'rosso',
    name: 'Rosso Corsa',
    code: 'RC-89',
    swatch: '#d92f2f',
    swatchHighlight: '#ff8a63',
    paintRamp: [
      [34, 9, 26],    // deep plum-wine shadow
      [72, 13, 35],   // rich cool burgundy
      [122, 19, 38],  // velvet shadowed carmine
      [178, 28, 38],  // iconic Rosso Corsa crimson
      [218, 46, 44],  // blazing sunlit scarlet
      [246, 94, 66],  // glossy coral-vermilion ridge
      [255, 174, 128], // pinpoint warm lacquer sparkle
    ],
    alloyRamp: ALLOY_GOLD,
    caliperRamp: CALIPER_GOLD,
    stripeRamp: STRIPE_CREAM,
    seatRamp: [
      [68, 16, 28],
      [134, 28, 38],
      [194, 54, 54],
    ],
    engineRamp: [
      [74, 16, 26],
      [146, 28, 36],
      [214, 58, 52],
      [246, 152, 118],
    ],
    rimGlow: [248, 92, 72],
  },
  {
    id: 'cobalt',
    name: 'Bayside Cobalt',
    code: 'TV-2',
    swatch: '#2769c9',
    swatchHighlight: '#7fd1ff',
    paintRamp: [
      [12, 18, 48],
      [20, 36, 88],
      [28, 66, 144],
      [42, 108, 202],
      [72, 156, 232],
      [130, 206, 248],
      [212, 244, 255],
    ],
    alloyRamp: ALLOY_SILVER,
    caliperRamp: CALIPER_GOLD,
    stripeRamp: STRIPE_CREAM,
    seatRamp: [
      [22, 42, 82],
      [42, 82, 146],
      [78, 134, 204],
    ],
    engineRamp: [
      [62, 68, 86],
      [112, 124, 148],
      [172, 186, 210],
      [234, 242, 252],
    ],
    rimGlow: [74, 166, 242],
  },
  {
    id: 'emerald',
    name: 'Touge Emerald',
    code: 'KG-07',
    swatch: '#1f8a64',
    swatchHighlight: '#82e6ad',
    paintRamp: [
      [9, 28, 30],
      [14, 54, 50],
      [21, 90, 74],
      [32, 134, 98],
      [60, 178, 126],
      [122, 220, 160],
      [204, 250, 212],
    ],
    alloyRamp: ALLOY_BRONZE,
    caliperRamp: CALIPER_GOLD,
    stripeRamp: STRIPE_CREAM,
    seatRamp: [
      [68, 46, 28],
      [122, 84, 48],
      [174, 126, 76],
    ],
    engineRamp: [
      [88, 62, 34],
      [148, 108, 56],
      [208, 166, 98],
      [248, 226, 168],
    ],
    rimGlow: [58, 184, 130],
  },
  {
    id: 'ivory',
    name: 'Champ Ivory',
    code: 'NH-0',
    swatch: '#e8e5dc',
    swatchHighlight: '#ffffff',
    paintRamp: [
      [38, 42, 62],
      [68, 74, 100],
      [108, 114, 138],
      [158, 162, 178],
      [206, 205, 206],
      [238, 235, 225],
      [255, 253, 246],
    ],
    alloyRamp: ALLOY_BRONZE,
    caliperRamp: CALIPER_RED,
    stripeRamp: STRIPE_CARBON_RED,
    seatRamp: [
      [82, 16, 28],
      [162, 28, 40],
      [226, 62, 58],
    ],
    engineRamp: [
      [86, 16, 26],
      [164, 28, 36],
      [224, 56, 52],
      [252, 146, 120],
    ],
    rimGlow: [212, 218, 232],
  },
  {
    id: 'tangerine',
    name: 'Solar Papaya',
    code: 'SP-94',
    swatch: '#f0741f',
    swatchHighlight: '#ffd275',
    paintRamp: [
      [42, 15, 28],
      [86, 26, 32],
      [144, 46, 28],
      [204, 78, 26],
      [242, 122, 34],
      [255, 176, 68],
      [255, 232, 148],
    ],
    alloyRamp: ALLOY_GUNMETAL,
    caliperRamp: CALIPER_TEAL,
    stripeRamp: STRIPE_GRAPHITE,
    seatRamp: [
      [84, 38, 18],
      [154, 72, 26],
      [220, 120, 44],
    ],
    engineRamp: [
      [62, 68, 86],
      [112, 124, 148],
      [172, 186, 210],
      [236, 244, 254],
    ],
    rimGlow: [248, 134, 52],
  },
  {
    id: 'violet',
    name: 'Midnight Iris',
    code: 'LP-2',
    swatch: '#7b3fb8',
    swatchHighlight: '#d89eff',
    paintRamp: [
      [20, 12, 42],
      [42, 22, 78],
      [74, 36, 124],
      [114, 56, 174],
      [158, 92, 216],
      [206, 146, 244],
      [244, 222, 255],
    ],
    alloyRamp: ALLOY_GOLD,
    caliperRamp: CALIPER_GOLD,
    stripeRamp: STRIPE_CREAM,
    seatRamp: [
      [48, 26, 82],
      [94, 48, 144],
      [148, 92, 202],
    ],
    engineRamp: [
      [86, 62, 36],
      [150, 110, 58],
      [212, 168, 102],
      [248, 228, 172],
    ],
    rimGlow: [164, 96, 230],
  },
];

export const PAINT_MAP: Record<PaintId, PaintFinish> = PAINT_FINISHES.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<PaintId, PaintFinish>
);

// Material ramps shared across liveries
export const MAT_RAMPS = {
  carbon: [
    [13, 16, 25],
    [23, 28, 41],
    [36, 43, 61],
    [54, 64, 88],
    [79, 92, 122],
  ] as readonly RGB[],
  rubber: [
    [10, 11, 17],
    [19, 22, 31],
    [32, 36, 49],
    [48, 54, 71],
  ] as readonly RGB[],
  chrome: [
    [36, 43, 58],
    [82, 94, 118],
    [144, 158, 182],
    [206, 218, 236],
    [250, 253, 255],
  ] as readonly RGB[],
  glass: [
    [8, 13, 28],
    [13, 23, 46],
    [21, 39, 72],
    [35, 67, 108],
    [62, 114, 156],
    [118, 182, 214],
    [214, 244, 255],
  ] as readonly RGB[],
  headlightOn: [
    [146, 164, 188],
    [216, 228, 238],
    [255, 244, 206],
    [255, 253, 242],
  ] as readonly RGB[],
  headlightOff: [
    [28, 36, 52],
    [58, 72, 96],
    [108, 126, 152],
    [168, 188, 212],
  ] as readonly RGB[],
  taillightOn: [
    [98, 12, 26],
    [182, 22, 38],
    [244, 46, 56],
    [255, 118, 92],
    [255, 214, 170],
  ] as readonly RGB[],
  taillightOff: [
    [28, 10, 18],
    [58, 16, 28],
    [98, 24, 38],
  ] as readonly RGB[],
  amberOn: [
    [96, 36, 10],
    [186, 78, 16],
    [248, 142, 30],
    [255, 226, 122],
  ] as readonly RGB[],
  amberOff: [
    [42, 20, 12],
    [82, 38, 16],
    [124, 62, 24],
  ] as readonly RGB[],
  vent: [
    [7, 9, 15],
    [13, 16, 25],
    [22, 27, 40],
  ] as readonly RGB[],
  interior: [
    [18, 20, 29],
    [31, 35, 49],
    [48, 54, 73],
    [68, 76, 100],
  ] as readonly RGB[],
  exhaust: [
    [32, 36, 58],
    [66, 78, 132],
    [136, 98, 178],
    [216, 158, 108],
  ] as readonly RGB[],
  plate: [
    [84, 90, 108],
    [152, 160, 178],
    [218, 224, 234],
  ] as readonly RGB[],
  trim: [
    [10, 12, 19],
    [19, 23, 34],
    [32, 38, 54],
  ] as readonly RGB[],
  mirror: [
    [24, 42, 68],
    [64, 108, 146],
    [154, 212, 236],
  ] as readonly RGB[],
} as const;

export const OUTLINE_INK: RGB = [8, 10, 16];
export const CREASE_DARKEN = 0.62;
