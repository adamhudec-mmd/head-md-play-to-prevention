'use strict';
/* =====================================================================
   DREAMROT.EXE — drag & drop image corruptor
   Everything runs in one WebGL fragment shader; sliders = uniforms.
   ===================================================================== */

const $ = (s) => document.querySelector(s);

/* ---------------------------------------------------------------------
   PARAMETERS  (id → uniform "u" + Id)
   --------------------------------------------------------------------- */
const R = (id, label, min, max, step, value, hint = '') => ({ type: 'range', id, label, min, max, step, value, hint });
const C = (id, label, value) => ({ type: 'color', id, label, value });
const S = (id, label, options, value, hint = '') => ({ type: 'select', id, label, options, value, hint });
const N = (id, label, min, max, value, hint = '') => ({ type: 'count', id, label, min, max, step: 1, value, hint });

// lo-fi palette: 2–16 colors (+ / − in the panel); slots past the count are ignored
const PAL_MAX = 16;
const PAL_DEFAULTS = ['#311538', '#ff97d2', '#ffee00', '#a8f3fa',
  '#5a2a6e', '#c2416b', '#ff7a59', '#ffc46b', '#7fd6a2', '#3c8dbc', '#1f2b5c', '#e8e1d0',
  '#9b5de5', '#f15bb5', '#00bbf9', '#00f5d4'];

const GROUPS = [
  // sticky: presets, Randomize, Mutate and Reset never touch this group
  { name: 'Lo-fi palette · stays on across presets', id: 'lofi', sticky: true, open: true, params: [
    S('palMode', 'Palette', [['Off', 0], ['4 colors · by brightness', 1], ['4 colors · nearest match', 2]], 1,
      'By brightness: darkest areas → color 1 … brightest → the last color\nNearest match: each pixel takes the closest palette color'),
    R('pixelate', 'Pixel size', 0, 40, 1, 5, 'Low-res: size of one big pixel (0 = full resolution)'),
    R('palBias', 'Dark ↔ light', -0.5, 0.5, 0.01, 0, 'Push more of the image toward the dark or the light colors'),
    R('palDither', 'Dither', 0, 1, 0.01, 0, 'Checkerboard mixing between neighbouring palette colors (0 = flat)'),
    N('palCount', 'Colors', 2, PAL_MAX, 4, 'How many colors the palette has'),
    ...PAL_DEFAULTS.map((c, k) => C('p' + k, `Color ${k + 1}`, c)),
  ]},
  { name: 'Distort', open: true, params: [
    R('curve', 'CRT curve', 0, 1, 0.01, 0, 'Barrel distortion like an old monitor'),
    R('waveAmp', 'Wave', 0, 1, 0.01, 0, 'Wobbly sine warp'),
    R('waveFreq', 'Wave freq', 0.5, 20, 0.1, 3),
    R('melt', 'Melt / drip', 0, 1, 0.01, 0, 'Columns of the image drip downward'),
    R('swirl', 'Swirl', -12, 12, 0.1, 0, 'Twist around the center'),
    R('boil', 'Clay boil', 0, 1, 0.01, 0, 'Stop-motion jitter, like hand-made animation re-drawn every frame'),
    R('boilFps', 'Boil fps', 1, 24, 1, 8, 'How many times per second the boil re-rolls'),
    R('glitch', 'Glitch', 0, 1, 0.01, 0, 'Torn rows, displaced blocks, VHS tracking'),
    S('mirror', 'Symmetry', [['None', 0], ['Left → Right', 1], ['Top → Bottom', 2], ['Quad', 3]], 0, 'Uncanny mirrored symmetry'),
    R('kaleido', 'Kaleidoscope', 0, 16, 1, 0, 'Number of kaleidoscope segments (0 = off)'),
  ]},
  { name: 'Signal', open: false, params: [
    R('rgbShift', 'RGB split', 0, 20, 0.1, 0, 'Chromatic aberration'),
    R('ghost', 'Ghost', 0, 1, 0.01, 0, 'Double vision'),
    R('ghostOffset', 'Ghost offset', -1, 1, 0.01, 0.3),
  ]},
  { name: 'Color', open: true, params: [
    R('brightness', 'Brightness', -0.5, 0.5, 0.01, 0),
    R('contrast', 'Contrast', 0, 3, 0.01, 1),
    R('saturation', 'Saturation', 0, 3, 0.01, 1),
    R('hue', 'Hue shift', 0, 1, 0.01, 0),
    R('hueSpeed', 'Hue cycle', 0, 1, 0.01, 0, 'Animated hue rotation'),
    R('clay', 'Clay relief', 0, 2, 0.01, 0, 'Fake lit plasticine bumps (uses Line width)'),
    R('invert', 'Invert', 0, 1, 0.01, 0),
  ]},
  { name: 'Gradient map', open: true, params: [
    R('gradMix', 'Amount', 0, 1, 0.01, 0, 'Replace colors with the 4-color gradient by brightness'),
    R('gradBands', 'Bands', 1, 12, 0.1, 1, 'Repeat the gradient → psychedelic contour bands'),
    R('gradShift', 'Offset', 0, 2, 0.01, 0),
    R('gradCycle', 'Cycle speed', 0, 1, 0.01, 0, 'Animated palette cycling'),
    C('c0', 'Shadows', '#2a0845'),
    C('c1', 'Low mids', '#ff4fd8'),
    C('c2', 'High mids', '#fff04a'),
    C('c3', 'Highlights', '#48ffe0'),
  ]},
  { name: 'Ink & Paper', open: false, params: [
    R('ink', 'Ink lines', 0, 1, 0.01, 0, 'Edge-detected outlines'),
    R('inkThresh', 'Line threshold', 0.02, 1, 0.01, 0.3, 'Lower = more lines'),
    R('inkWidth', 'Line width', 0.5, 6, 0.1, 1.5),
    R('inkFill', 'Paper fill', 0, 1, 0.01, 0, 'Wash the image out to the paper color (line-art only at 1)'),
    R('threshold', 'Threshold', 0, 1, 0.01, 0, 'Hard 2-tone: ink color / paper color'),
    R('threshLevel', 'Thresh level', 0, 1, 0.01, 0.5),
    C('inkColor', 'Ink', '#000000'),
    C('paperColor', 'Paper', '#ffffff'),
  ]},
  { name: 'Crunch', open: false, params: [
    R('posterize', 'Posterize', 0, 16, 1, 0, 'Levels per channel (0 = off)'),
    R('dither', 'Dither', 0, 1, 0.01, 0, 'Dithering, 90s style (pick the pattern under Dither type)'),
    S('ditherType', 'Dither type', [['Bayer 8×8', 0], ['RGB noise', 1], ['C64 palette', 2]], 0,
      'Bayer 8×8: the classic ordered cross-hatch\n'
      + 'RGB noise: a different scatter for red, green and blue (Iestyn\'s Portal 2 dither, as in Shadertoy MslGR8)\n'
      + 'C64 palette: each pixel is checkered between its two closest Commodore 64 colors (as in Shadertoy MtjGRd); Colors / ch. is ignored'),
    R('ditherLevels', 'Colors / ch.', 2, 8, 1, 4, '6 = the old 216-color web-safe palette'),
    R('ditherScale', 'Dither size', 1, 8, 1, 2),
    R('ditherTexture', 'Texture', 0, 1, 0.01, 0,
      'Fakes a webcam feed under the dither: blotchy uneven light, a little color drift, sensor noise,\n'
      + 'and no pure black or white, so flat colors get a living dithered texture instead of one fixed pattern'),
    R('soften', 'Soften', 0, 1, 0.01, 0, 'Out-of-focus blur before the crunch, so edges melt into dithered gradients'),
  ]},
  { name: 'Screen', open: false, params: [
    R('scanlines', 'Scanlines', 0, 1, 0.01, 0),
    R('scanSize', 'Scanline size', 1, 12, 0.1, 3),
    R('grain', 'Grain', 0, 1, 0.01, 0),
    R('vignette', 'Vignette', 0, 1.5, 0.01, 0),
    R('flicker', 'Flicker', 0, 1, 0.01, 0),
  ]},
];

const ALL = GROUPS.flatMap((g) => g.params);
const BY_ID = Object.fromEntries(ALL.map((p) => [p.id, p]));
const DEFAULTS = Object.fromEntries(ALL.map((p) => [p.id, p.value]));
const uName = (id) => 'u' + id[0].toUpperCase() + id.slice(1);
const STICKY = new Set(GROUPS.filter((g) => g.sticky).flatMap((g) => g.params.map((p) => p.id)));
const pickSticky = (obj) => Object.fromEntries([...STICKY].map((id) => [id, obj[id]]));

/* ---------------------------------------------------------------------
   PRESETS
   --------------------------------------------------------------------- */
const PRESETS = {
  'Clean slate': {},
  // no relief, no glow, no vignette — just a slightly punchier image for the palette lock to bite into
  'Flat 4-color': { contrast: 1.15 },
  'Hylics: Clay Fever': {
    saturation: 2.2, contrast: 1.3, clay: 0.7, inkWidth: 2, gradMix: 0.85, gradBands: 2, gradCycle: 0.08,
    posterize: 6, boil: 0.5, boilFps: 8, grain: 0.12, vignette: 0.35,
    c0: '#2a0845', c1: '#ff4fd8', c2: '#fff04a', c3: '#48ffe0',
  },
  'Hylics: Flesh Sunset': {
    saturation: 1.8, contrast: 1.2, clay: 1.0, inkWidth: 2.5, gradMix: 0.9, gradBands: 3, posterize: 5,
    waveAmp: 0.15, waveFreq: 2, boil: 0.35, boilFps: 6, vignette: 0.3,
    c0: '#3b0a2a', c1: '#e8456b', c2: '#ffb36b', c3: '#b6ff7a',
  },
  'OMORI: White Space': {
    saturation: 0, ink: 1, inkThresh: 0.22, inkWidth: 1.4, inkFill: 1,
    inkColor: '#000000', paperColor: '#ffffff', boil: 0.25, boilFps: 6, grain: 0.08,
  },
  'OMORI: Black Space': {
    saturation: 0, contrast: 1.3, ink: 1, inkThresh: 0.2, inkWidth: 1.6, inkFill: 0.9,
    inkColor: '#ffffff', paperColor: '#000000', boil: 0.45, boilFps: 5, grain: 0.25,
    vignette: 0.7, flicker: 0.15, ghost: 0.25, ghostOffset: 0.15,
  },
  'OMORI: Headspace': {
    saturation: 0.8, brightness: 0.06, gradMix: 0.55, posterize: 6, ink: 0.85, inkThresh: 0.3, inkWidth: 1.3,
    inkColor: '#2a2340', boil: 0.2, boilFps: 6, grain: 0.12,
    c0: '#5a4a8a', c1: '#8fc3e6', c2: '#f6bcd5', c3: '#fff7dc',
  },
  'OMORI: Red Hands': {
    saturation: 0, contrast: 1.8, threshold: 1, threshLevel: 0.45, ink: 1, inkThresh: 0.25, inkWidth: 2,
    inkColor: '#000000', paperColor: '#b30000', melt: 0.3, boil: 0.6, boilFps: 10,
    grain: 0.3, flicker: 0.25, vignette: 0.9,
  },
  'Hypnospace: Zone 99': {
    dither: 1, ditherLevels: 4, ditherScale: 2, saturation: 1.4, contrast: 1.1,
    scanlines: 0.35, scanSize: 3, curve: 0.18, rgbShift: 1.5, vignette: 0.4, grain: 0.05,
  },
  'Hypnospace: Web-safe': {
    dither: 1, ditherLevels: 6, ditherScale: 1, saturation: 1.6, rgbShift: 0.8,
  },
  'Hypnospace: Malware': {
    dither: 1, ditherLevels: 2, ditherScale: 2, glitch: 0.45, rgbShift: 5, gradMix: 0.6, gradBands: 2,
    scanlines: 0.3, flicker: 0.2, curve: 0.1,
    c0: '#000080', c1: '#ff00ff', c2: '#00ffff', c3: '#ffff00',
  },
  'Something Is Wrong': {
    mirror: 1, melt: 0.45, ghost: 0.45, ghostOffset: 0.2, saturation: 0.35, contrast: 1.5, rgbShift: 2,
    grain: 0.3, vignette: 1, flicker: 0.3, boil: 0.7, boilFps: 12, gradMix: 0.45,
    c0: '#000000', c1: '#3a0000', c2: '#8a1a1a', c3: '#d8d0b0',
  },
  'Dream Rot': {
    swirl: 3, melt: 0.6, waveAmp: 0.4, hueSpeed: 0.3, gradMix: 0.75, gradBands: 4, gradCycle: 0.2,
    saturation: 1.6, posterize: 8, vignette: 0.5,
    c0: '#10002b', c1: '#7b2cbf', c2: '#ff70a6', c3: '#e9ff70',
  },
  'Mirror Cult': {
    kaleido: 6, contrast: 1.4, saturation: 1.3, gradMix: 0.5, gradBands: 2, clay: 0.5, inkWidth: 2,
    boil: 0.3, vignette: 0.9, grain: 0.15,
  },
  // the three dither presets below follow Shadertoy MllSzj, MslGR8 and MtjGRd
  'Dither: Ordered RGB': { dither: 1, ditherLevels: 2, ditherScale: 2, contrast: 1.1 },
  'Dither: RGB noise': { dither: 1, ditherType: 1, ditherLevels: 3, ditherScale: 1, saturation: 1.2 },
  'Dither: C64 palette': { dither: 1, ditherType: 2, ditherScale: 2, saturation: 1.3, contrast: 1.1 },
  // MllSzj as it looks on a webcam: flat colors get a fake camera feed under the 8-color dither
  'Dither: Textured RGB': {
    dither: 1, ditherLevels: 2, ditherScale: 1, ditherTexture: 0.8, soften: 0.5, contrast: 1.35, saturation: 1.6,
  },
};
const PRESET_NOTES = {
  'Dither: Ordered RGB': 'Ordered Bayer dithering, one bit per channel: only 8 pure colors (after Shadertoy MllSzj)',
  'Dither: RGB noise': 'Iestyn\'s RGB noise dither: red, green and blue each get their own scatter (after Shadertoy MslGR8, hornet\'s banding removal)',
  'Dither: C64 palette': '8×8 Bayer checkering between the two closest of 16 Commodore 64 colors (after Shadertoy MtjGRd, Flyguy\'s palette dithering)',
  'Dither: Textured RGB': '8-color ordered dithering with a fake webcam feed underneath (soft focus, uneven light, sensor noise),\nso even flat colors come out textured (Shadertoy MllSzj on a camera)',
};

/* ---------------------------------------------------------------------
   SHADERS
   --------------------------------------------------------------------- */
const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2  uRes;
uniform float uUnit, uTime, uStepTime, uSeed, uBypass;
uniform float uLoop;   // seamless loop length in seconds (0 = off); uTime then runs 0 → uLoop and wraps
uniform float uAlpha;  // 1 = keep the image's transparency (texture is premultiplied), 0 = transparent areas read as black

uniform float uPixelate, uCurve, uWaveAmp, uWaveFreq, uMelt, uSwirl, uBoil, uGlitch, uMirror, uKaleido;
uniform float uRgbShift, uGhost, uGhostOffset;
uniform float uBrightness, uContrast, uSaturation, uHue, uHueSpeed, uClay, uInvert;
uniform float uGradMix, uGradBands, uGradShift, uGradCycle;
uniform vec3  uC0, uC1, uC2, uC3;
uniform float uInk, uInkThresh, uInkWidth, uInkFill, uThreshold, uThreshLevel;
uniform vec3  uInkColor, uPaperColor;
uniform float uPosterize, uDither, uDitherType, uDitherLevels, uDitherScale, uDitherTexture, uSoften;
uniform float uScanlines, uScanSize, uGrain, uVignette, uFlicker;
uniform float uPalMode, uPalBias, uPalDither;
#define PAL_MAX 16
uniform vec3  uPal[PAL_MAX];
uniform float uPalCount;   // how many of uPal are used (2–16)

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

// How far (in turns) something moving at 'rate' turns/second has gone. In a seamless loop it
// is nudged to a whole number of turns per loop, so the last frame flows into the first;
// motions too slow for a full turn sway back and forth at their normal speed instead of
// being sped up. Without a loop this is just time × rate.
float turns(float rate) {
  if (uLoop <= 0.0) return uTime * rate;
  float c = floor(abs(rate) * uLoop + 0.5);
  if (c >= 1.0) return uTime * sign(rate) * c / uLoop;
  return rate * uLoop / 6.2831853 * sin(6.2831853 * uTime / uLoop);
}
float ph(float radPerSec) { return 6.2831853 * turns(radPerSec / 6.2831853); }

// melt noise drifts through time; in a loop the end is blended back into the start
float meltNoise(float x) {
  if (uLoop <= 0.0) return noise(vec2(x, uTime * 0.15));
  float p = uTime / uLoop;
  return mix(noise(vec2(x, uTime * 0.15)), noise(vec2(x, (uTime - uLoop) * 0.15)), p);
}

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}
vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

float bayer2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
float bayer8(vec2 a) { return bayer4(0.5 * a) * 0.25 + bayer2(a); }

vec3 grad4(float t) {
  t = clamp(t, 0.0, 1.0) * 3.0;
  if (t < 1.0) return mix(uC0, uC1, t);
  if (t < 2.0) return mix(uC1, uC2, t - 1.0);
  return mix(uC2, uC3, t - 2.0);
}

// texture read, premultiplied: rgb is already multiplied by alpha, so transparent areas are
// black with alpha 0 (exactly the old filled-with-black look when transparency is off).
// With transparency kept, anything pushed in from beyond the image edge is clear.
vec4 tex(vec2 uv) {
  if (uAlpha > 0.5 && (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0)) return vec4(0.0);
  return texture2D(uTex, uv);
}
vec2 lumAt(vec2 uv) { vec4 c = tex(uv); return vec2(lum(c.rgb), c.a); }   // brightness + opacity

// box-filtered sample: a big pixel shows the average of its area, not one random speck.
// Soften turns it into a round out-of-focus blur: 24 taps on a golden-angle spiral.
vec4 samp(vec2 uv, vec2 box) {
  if (uSoften > 0.0) {
    vec2 r = max(box * 0.5, uSoften * 10.0 * uUnit / uRes);
    vec4 s = vec4(0.0);
    for (int i = 0; i < 24; i++) {
      float fi = float(i) + 0.5;
      float a = fi * 2.3999632;
      s += tex(uv + vec2(cos(a), sin(a)) * sqrt(fi / 24.0) * r);
    }
    return s / 24.0;
  }
  if (box.x == 0.0) return tex(uv);
  vec4 s = vec4(0.0);
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++)
      s += tex(uv + vec2(float(x), float(y)) * box * 0.33);
  return s / 9.0;
}

float cdist(vec3 a, vec3 b) { vec3 d = a - b; return dot(d * d, vec3(0.3, 0.59, 0.11)); }

// palette dither: find the two palette colors closest to c, work out how far c sits
// from the first toward the second, and let the Bayer threshold th pick one in that ratio.
// The 16 colors are the Commodore 64's (Pepto's measured values).
vec3 c64Dither(vec3 c, float th) {
  vec3 P[16];
  P[0]  = vec3(  0.0,   0.0,   0.0);   // black
  P[1]  = vec3(255.0, 255.0, 255.0);   // white
  P[2]  = vec3(104.0,  55.0,  43.0);   // red
  P[3]  = vec3(112.0, 164.0, 178.0);   // cyan
  P[4]  = vec3(111.0,  61.0, 134.0);   // purple
  P[5]  = vec3( 88.0, 141.0,  67.0);   // green
  P[6]  = vec3( 53.0,  40.0, 121.0);   // blue
  P[7]  = vec3(184.0, 199.0, 111.0);   // yellow
  P[8]  = vec3(111.0,  79.0,  37.0);   // orange
  P[9]  = vec3( 67.0,  57.0,   0.0);   // brown
  P[10] = vec3(154.0, 103.0,  89.0);   // light red
  P[11] = vec3( 68.0,  68.0,  68.0);   // dark grey
  P[12] = vec3(108.0, 108.0, 108.0);   // grey
  P[13] = vec3(154.0, 210.0, 132.0);   // light green
  P[14] = vec3(108.0,  94.0, 181.0);   // light blue
  P[15] = vec3(149.0, 149.0, 149.0);   // light grey
  vec3 c1 = vec3(0.0), c2 = vec3(0.0);
  float d1 = 1e9, d2 = 1e9;
  for (int k = 0; k < 16; k++) {
    vec3 p = P[k] / 255.0;
    float d = cdist(c, p);
    if (d < d1) { d2 = d1; c2 = c1; d1 = d; c1 = p; }
    else if (d < d2) { d2 = d; c2 = p; }
  }
  vec3 w = vec3(0.3, 0.59, 0.11), e = c2 - c1;
  float t = clamp(dot((c - c1) * w, e) / max(dot(e * w, e), 1e-6), 0.0, 1.0);
  return th < t ? c2 : c1;
}

void main() {
  if (uBypass > 0.5) {
    vec4 o = texture2D(uTex, vUv);
    gl_FragColor = uAlpha > 0.5 ? vec4(o.rgb / max(o.a, 1e-4), o.a) : vec4(o.rgb, 1.0);
    return;
  }
  float aspect = uRes.x / uRes.y;

  /* ---- low-res grid: the whole frame is snapped to big pixels ---- */
  float cellPx = uPixelate > 0.5 ? max(1.0, floor(uPixelate * uUnit + 0.5)) : 1.0;
  vec2 fc  = (floor(gl_FragCoord.xy / cellPx) + 0.5) * cellPx;   // center of this big pixel
  vec2 suv = fc / uRes;
  vec2 box = cellPx > 1.5 ? vec2(cellPx) / uRes : vec2(0.0);
  vec2 uv  = suv;

  /* ---- CRT barrel ---- */
  vec2 cc = uv * 2.0 - 1.0;
  cc *= 1.0 + uCurve * 0.35 * dot(cc, cc);
  float outside = step(1.0, max(abs(cc.x), abs(cc.y)));
  uv = cc * 0.5 + 0.5;

  /* ---- symmetry ---- */
  if (uMirror > 0.5 && uMirror < 1.5)      uv.x = 0.5 - abs(uv.x - 0.5);
  else if (uMirror > 1.5 && uMirror < 2.5) uv.y = 0.5 + abs(uv.y - 0.5);
  else if (uMirror > 2.5)                  uv = vec2(0.5 - abs(uv.x - 0.5), 0.5 + abs(uv.y - 0.5));

  /* ---- kaleidoscope ---- */
  if (uKaleido > 0.5) {
    vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
    float r = length(p);
    float a = atan(p.y, p.x);
    float seg = 6.2831853 / uKaleido;
    a = mod(a, seg);
    a = abs(a - seg * 0.5);
    uv = r * vec2(cos(a), sin(a)) / vec2(aspect, 1.0) + 0.5;
  }

  /* ---- swirl ---- */
  if (abs(uSwirl) > 0.001) {
    vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
    float r = length(p);
    float k = max(0.0, 1.0 - r / 0.75);
    float ang = uSwirl * k * k;
    float s = sin(ang), c = cos(ang);
    p = mat2(c, -s, s, c) * p;
    uv = p / vec2(aspect, 1.0) + 0.5;
  }

  /* ---- wave ---- */
  uv.x += uWaveAmp * 0.04 * sin(uv.y * uWaveFreq * 6.2831 + ph(1.7));
  uv.y += uWaveAmp * 0.025 * sin(uv.x * uWaveFreq * 4.1 + ph(1.1));

  /* ---- melt: pull pixels from above so things drip down ---- */
  if (uMelt > 0.0) {
    float drip = pow(meltNoise(uv.x * 30.0 + uSeed * 7.0), 2.5)
               + 0.35 * noise(vec2(uv.x * 140.0 + uSeed * 3.0, 3.0));
    uv.y += uMelt * drip * 0.35 * (1.2 - uv.y);
  }

  /* ---- clay boil: stepped noise displacement ---- */
  if (uBoil > 0.0) {
    vec2 q = uv * vec2(aspect, 1.0) * 6.0;
    vec2 b  = vec2(noise(q + uStepTime * 31.7 + uSeed * 11.0),
                   noise(q + vec2(17.3, 9.1) - uStepTime * 23.3)) - 0.5;
    vec2 b2 = vec2(noise(q * 5.0 + uStepTime * 51.1),
                   noise(q * 5.0 + vec2(3.7, 1.9) - uStepTime * 47.9)) - 0.5;
    uv += b * uBoil * 0.025 + b2 * uBoil * 0.006;
  }

  /* ---- glitch ---- */
  if (uGlitch > 0.0) {
    float gt = floor(uTime * 12.0) + uSeed * 100.0;
    float rows = floor(mix(10.0, 60.0, hash(vec2(gt, 1.0))));
    float row = floor(uv.y * rows);
    if (hash(vec2(row, gt)) < uGlitch * 0.45)
      uv.x += (hash(vec2(row, gt + 5.0)) - 0.5) * 0.25 * uGlitch;
    vec2 blk = floor(uv * vec2(10.0, 14.0));
    if (hash(blk + gt * 0.37) < uGlitch * 0.12)
      uv += (vec2(hash(blk + gt + 1.3), hash(blk + gt + 2.7)) - 0.5) * 0.2;
    float band = fract(turns(0.13) + uSeed);
    uv.x += uGlitch * 0.03 * smoothstep(0.04, 0.0, abs(uv.y - band)) * sin(uv.y * 400.0 + ph(30.0));
  }

  /* ---- sample with RGB split (premultiplied: color and opacity travel together) ---- */
  vec4 pm;
  if (uRgbShift > 0.0) {
    vec2 sh = vec2(uRgbShift * uUnit / uRes.x, uRgbShift * uUnit * 0.3 / uRes.y);
    vec4 sr = samp(uv + sh, box), sg = samp(uv, box), sb = samp(uv - sh, box);
    pm = vec4(sr.r, sg.g, sb.b, max(sr.a, max(sg.a, sb.a)));   // colored fringes spill past the edge
  } else {
    pm = samp(uv, box);
  }

  /* ---- ghost / double vision ---- */
  if (uGhost > 0.0) {
    vec2 go = vec2(uGhostOffset * 0.06, -uGhostOffset * 0.03) + 0.004 * vec2(sin(ph(1.3)), cos(ph(1.1)));
    pm = mix(pm, samp(uv + go, box), uGhost * 0.5);
  }

  // from here on col is the plain color and alpha its opacity (always 1 without transparency)
  float alpha = uAlpha > 0.5 ? clamp(pm.a, 0.0, 1.0) : 1.0;
  vec3 col = uAlpha > 0.5 ? pm.rgb / max(pm.a, 1e-4) : pm.rgb;

  /* ---- sobel (ink lines + clay relief) ---- */
  vec2 grad = vec2(0.0);
  float edge = 0.0;
  if (uInk > 0.0 || uClay > 0.0) {
    vec2 px = vec2(max(uInkWidth * uUnit, cellPx)) / uRes;
    vec2 tl = lumAt(uv + px * vec2(-1.0,  1.0));
    vec2 t  = lumAt(uv + px * vec2( 0.0,  1.0));
    vec2 tr = lumAt(uv + px * vec2( 1.0,  1.0));
    vec2 l  = lumAt(uv + px * vec2(-1.0,  0.0));
    vec2 r  = lumAt(uv + px * vec2( 1.0,  0.0));
    vec2 bl = lumAt(uv + px * vec2(-1.0, -1.0));
    vec2 b  = lumAt(uv + px * vec2( 0.0, -1.0));
    vec2 br = lumAt(uv + px * vec2( 1.0, -1.0));
    vec2 gx = -tl - 2.0 * l - bl + tr + 2.0 * r + br;
    vec2 gy =  tl + 2.0 * t + tr - bl - 2.0 * b - br;
    // .x = brightness edges; with transparency the cut-out shape counts as an edge too,
    // so ink outlines the silhouette and clay bevels it whatever color the button is
    grad = vec2(gx.x, gy.x) + uAlpha * vec2(gx.y, gy.y);
    edge = length(grad);
  }

  /* ---- basic color ---- */
  col += uBrightness;
  col = (col - 0.5) * uContrast + 0.5;
  col = mix(vec3(lum(col)), col, uSaturation);
  col = clamp(col, 0.0, 1.0);
  if (uHue > 0.0 || uHueSpeed > 0.0) {
    vec3 h = rgb2hsv(col);
    h.x = fract(h.x + uHue + turns(uHueSpeed * 0.2));
    col = hsv2rgb(h);
  }

  /* ---- clay relief (lit from top-left) ---- */
  if (uClay > 0.0) {
    float light = dot(grad, vec2(-0.7071, 0.7071));
    col *= 1.0 + light * uClay * 0.8;
    col += pow(max(light, 0.0), 3.0) * uClay * 0.4;
    col = clamp(col, 0.0, 1.0);
  }

  /* ---- gradient map ---- */
  if (uGradMix > 0.0) {
    float tt = lum(col) * uGradBands + uGradShift + 2.0 * turns(uGradCycle * 0.15);
    tt = 1.0 - abs(1.0 - mod(tt, 2.0));   // ping-pong so bands don't seam
    col = mix(col, grad4(tt), uGradMix);
  }

  /* ---- posterize ---- */
  if (uPosterize >= 2.0) {
    float n = uPosterize - 1.0;
    col = floor(clamp(col, 0.0, 1.0) * n + 0.5) / n;
  }

  /* ---- threshold to ink/paper ---- */
  if (uThreshold > 0.0) {
    float bw = step(uThreshLevel, lum(col));
    col = mix(col, mix(uInkColor, uPaperColor, bw), uThreshold);
  }

  /* ---- paper fill + ink lines ---- */
  col = mix(col, uPaperColor, uInkFill);
  if (uInk > 0.0) {
    // ink laid over the image; outside the shape it adds opacity, so outlines show on clear areas
    float line = smoothstep(uInkThresh, uInkThresh * 1.4 + 0.05, edge) * uInk;
    float na = line + alpha * (1.0 - line);
    col = (uInkColor * line + col * alpha * (1.0 - line)) / max(na, 1e-4);
    alpha = na;
  }

  /* ---- dither: Bayer 8×8 / RGB noise / C64 palette ---- */
  if (uDither > 0.0) {
    // whole pixels per dither cell, so a size-1 pattern stays a crisp 1-pixel grid
    vec2 dp = floor(fc / max(cellPx, floor(uDitherScale * uUnit + 0.5)));
    vec3 src = clamp(col, 0.0, 1.0);
    if (uDitherTexture > 0.0) {
      // fake camera feed under the dither, so flat colors don't sit on one fixed pattern:
      // no pure 0 / 1, blotchy uneven light, a slow color drift, and per-cell sensor noise
      vec2 tp = fc / uUnit + uSeed * 173.0;
      float light = noise(tp / 140.0) * 0.6 + noise(tp / 45.0) * 0.4 - 0.5;
      vec3 drift = vec3(noise(tp / 90.0 + 11.0), noise(tp / 90.0 + 37.0), noise(tp / 90.0 + 59.0)) - 0.5;
      vec3 sensor = vec3(hash(dp + uSeed * 91.0), hash(dp + 17.3 + uSeed * 91.0), hash(dp + 41.9 + uSeed * 91.0)) - 0.5;
      src = mix(vec3(0.5), src, 1.0 - 0.08 * uDitherTexture);
      src = clamp(src + (light * 0.3 + drift * 0.12 + sensor * 0.14) * uDitherTexture, 0.0, 1.0);
    }
    vec3 q;
    if (uDitherType > 1.5) {
      q = c64Dither(src, bayer8(dp));
    } else {
      // per-channel threshold in 0..1: Bayer is the same for r, g and b; Iestyn's RGB noise
      // (Portal 2, via Vlachos GDC 2015 and Shadertoy MslGR8) gives each channel its own scatter
      vec3 th = uDitherType > 0.5
        ? fract(vec3(dot(vec2(171.0, 231.0), dp)) / vec3(103.0, 71.0, 97.0))
        : vec3(bayer8(dp));
      float n = uDitherLevels - 1.0;
      q = clamp(floor(src * n + th) / n, 0.0, 1.0);
    }
    col = mix(col, q, uDither);
  }

  /* ---- invert ---- */
  col = mix(col, 1.0 - col, uInvert);

  /* ---- screen ---- */
  if (uScanlines > 0.0) {
    float s = 0.5 + 0.5 * cos(fc.y / (uScanSize * uUnit) * 6.2831);
    col *= 1.0 - uScanlines * 0.6 * s;
    float roll = fract(suv.y - turns(0.07));
    col += uScanlines * 0.08 * smoothstep(0.9, 1.0, roll);
  }
  col += (hash(fc + fract(uTime * 7.13) * 517.0) - 0.5) * uGrain * 0.5;
  col *= 1.0 - uFlicker * 0.35 * hash(vec2(floor(uTime * 18.0), uSeed * 10.0));
  col *= 1.0 - uVignette * smoothstep(0.25, 0.85, length(suv - 0.5) * 1.2);
  col = mix(col, vec3(0.0), outside);
  alpha *= 1.0 - outside * uAlpha;
  col = clamp(col, 0.0, 1.0);

  /* ---- palette lock: the final image uses ONLY the palette colors (2–16) ---- */
  if (uPalMode > 0.5) {
    float bd = (bayer8(floor(fc / cellPx)) - 0.5) * uPalDither;
    if (uPalMode < 1.5) {
      // by brightness: the brightness range is cut into equal bands, darkest band → color 1
      float t = (lum(col) + uPalBias) * uPalCount + bd;
      float i = clamp(floor(t), 0.0, uPalCount - 1.0);
      for (int k = 0; k < PAL_MAX; k++) if (float(k) == i) col = uPal[k];
    } else {
      // nearest match: the closest palette color
      vec3 c = col + uPalBias + bd * 0.5;
      vec3 best = uPal[0];
      float bdist = cdist(c, uPal[0]);
      for (int k = 1; k < PAL_MAX; k++) {
        if (float(k) >= uPalCount) break;
        float d = cdist(c, uPal[k]);
        if (d < bdist) { bdist = d; best = uPal[k]; }
      }
      col = best;
    }
    alpha = step(0.5, alpha);   // palette lock = only these colors + fully clear, no soft edges
  }

  gl_FragColor = vec4(col * step(0.002, alpha), alpha);
}`;

/* ---------------------------------------------------------------------
   WEBGL SETUP
   --------------------------------------------------------------------- */
const canvas = $('#gl');
const stage = $('#stage');
const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: false, premultipliedAlpha: false });
if (!gl) {
  document.body.innerHTML = '<h1 style="color:#fff;padding:40px">WebGL is not available in this browser :(</h1>';
  throw new Error('no webgl');
}

function compile(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
const prog = gl.createProgram();
gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
gl.linkProgram(prog);
if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
gl.useProgram(prog);

gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
const aPos = gl.getAttribLocation(prog, 'aPos');
gl.enableVertexAttribArray(aPos);
gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

const locCache = {};
const loc = (name) => (name in locCache ? locCache[name] : (locCache[name] = gl.getUniformLocation(prog, name)));

const tex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, tex);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);   // the shader reads premultiplied color + opacity
gl.uniform1i(loc('uTex'), 0);

const MAX_SRC = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 4096);

let texAlpha = false;      // the uploaded image keeps its transparent background
function upload(im) {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im.src);
  texAlpha = !!(im.hasAlpha && im.keepAlpha);
}

/* ---------------------------------------------------------------------
   STATE
   --------------------------------------------------------------------- */
let state = { ...DEFAULTS };
let images = [];          // { name, src: canvas, thumb: dataURL, hasAlpha?, keepAlpha?, placeholder? }
let current = -1;
let time = 0;
let animate = true;
let seed = Math.random();
let bypass = false;
let dirty = true;
let busy = false;         // true while exporting (pauses preview drawing)
let activePreset = 'Clean slate';
let uiMode = 'image';     // 'image' (corruptor) or 'type' (type lab, see type.js)

const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

/* ---------------------------------------------------------------------
   DRAW
   --------------------------------------------------------------------- */
const palData = new Float32Array(PAL_MAX * 3);
function draw(w, h) {
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    fitCanvas();
  }
  gl.viewport(0, 0, w, h);
  gl.uniform2f(loc('uRes'), w, h);
  gl.uniform1f(loc('uUnit'), Math.max(w, h) / 1000);
  // seamless loop: the clock wraps at the GIF length and the shader times every motion to it
  const loop = loopLength();
  const t = loop ? ((time % loop) + loop) % loop : time;
  gl.uniform1f(loc('uTime'), t);
  gl.uniform1f(loc('uLoop'), loop);
  const fps = state.boilFps;
  gl.uniform1f(loc('uStepTime'), Math.floor(t * fps) / fps);
  gl.uniform1f(loc('uSeed'), seed);
  gl.uniform1f(loc('uBypass'), bypass ? 1 : 0);
  gl.uniform1f(loc('uAlpha'), texAlpha ? 1 : 0);
  for (const p of ALL) {
    const l = loc(uName(p.id));
    if (!l) continue;
    if (p.type === 'color') gl.uniform3fv(l, hexToRgb(state[p.id]));
    else gl.uniform1f(l, +state[p.id]);
  }
  for (let k = 0; k < PAL_MAX; k++) palData.set(hexToRgb(state['p' + k]), k * 3);
  gl.uniform3fv(loc('uPal'), palData);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
}

function previewSize(src) {
  const max = +$('#previewRes').value || Infinity;
  const s = Math.min(1, max / Math.max(src.width, src.height));
  return [Math.max(1, Math.round(src.width * s)), Math.max(1, Math.round(src.height * s))];
}

function fitCanvas() {
  if (!images[current]) return;
  const src = images[current].src;
  const r = stage.getBoundingClientRect();
  const pad = 16;
  const s = Math.min((r.width - pad) / src.width, (r.height - pad) / src.height);
  canvas.style.width = Math.max(1, Math.floor(src.width * s)) + 'px';
  canvas.style.height = Math.max(1, Math.floor(src.height * s)) + 'px';
}
new ResizeObserver(fitCanvas).observe(stage);

let last = performance.now();
let frames = 0, fpsT = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (animate) { time += dt; dirty = true; }
  if (dirty && !busy && images[current] && uiMode === 'image') {
    const [w, h] = previewSize(images[current].src);
    draw(w, h);
    dirty = false;
    frames++;
  }
  fpsT += dt;
  if (fpsT > 0.5) {
    $('#fpsInfo').textContent = Math.round(frames / fpsT) + ' fps';
    frames = 0; fpsT = 0;
  }
  requestAnimationFrame(frame);
}

/* ---------------------------------------------------------------------
   UI: build slider groups
   --------------------------------------------------------------------- */
const controls = {};   // id → { input, output, label }

function fmt(p, v) {
  if (p.step >= 1) return String(Math.round(v));
  return (+v).toFixed(p.step < 0.1 ? 2 : 1);
}

function buildUI() {
  const panel = $('#panel');
  for (const g of GROUPS) {
    const det = document.createElement('details');
    det.className = 'group';
    det.open = g.open;
    det.innerHTML = `<summary>${g.name}</summary>`;

    const colors = g.params.filter((p) => p.type === 'color');
    for (const p of g.params) {
      if (p.type === 'color' || p.type === 'count') continue;   // drawn in the Colors row
      const row = document.createElement('div');
      row.className = 'row';
      const label = document.createElement('label');
      label.textContent = p.label;
      label.title = (p.hint ? p.hint + '\n' : '') + 'Double-click to reset';
      label.addEventListener('dblclick', () => setParam(p.id, p.value));
      row.appendChild(label);

      let input;
      const output = document.createElement('output');
      if (p.type === 'range') {
        input = document.createElement('input');
        input.type = 'range';
        input.min = p.min; input.max = p.max; input.step = p.step;
        input.addEventListener('input', () => setParam(p.id, +input.value, true));
        input.addEventListener('dblclick', () => setParam(p.id, p.value));
      } else {
        input = document.createElement('select');
        for (const [name, val] of p.options) input.add(new Option(name, val));
        input.addEventListener('change', () => setParam(p.id, +input.value, true));
      }
      row.appendChild(input);
      row.appendChild(output);
      det.appendChild(row);
      controls[p.id] = { input, output, label, p };
    }

    if (colors.length) {
      const row = document.createElement('div');
      row.className = 'row colors';
      const label = document.createElement('label');
      label.textContent = 'Colors';
      label.title = colors.length > 4 ? 'Palette colors, darkest band first\nDouble-click to reset to the 4 default colors'
        : colors.map((c) => c.label).join(' → ') + '\nDouble-click to reset';
      label.addEventListener('dblclick', () => {
        colors.forEach((c) => setParam(c.id, c.value));
        if (g.id === 'lofi') setParam('palCount', BY_ID.palCount.value);
      });
      const sw = document.createElement('div');
      sw.className = 'swatches';
      colors.forEach((c, k) => {
        const input = document.createElement('input');
        input.type = 'color';
        input.title = c.label;
        input.addEventListener('input', () => setParam(c.id, input.value, true));
        controls[c.id] = { input, p: c };
        if (g.id !== 'lofi') { sw.appendChild(input); return; }
        // lo-fi swatches: hover shows × to remove that color, right-click removes it too
        const wrap = document.createElement('span');
        wrap.className = 'sw';
        const x = document.createElement('span');
        x.className = 'x';
        x.textContent = '×';
        x.title = 'Remove this color';
        x.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); removePaletteColor(k); });
        input.title = `${c.label} · click to change, drag onto another color to swap them, right-click to remove`;
        input.addEventListener('contextmenu', (e) => { e.preventDefault(); removePaletteColor(k); });
        wrap.dataset.k = k;
        wrap.addEventListener('pointerdown', (e) => startSwatchDrag(e, k));
        wrap.append(input, x);
        sw.appendChild(wrap);
        controls[c.id].wrap = wrap;
      });
      if (g.id === 'lofi') {
        controls.palCount = { p: BY_ID.palCount, label };
        const minus = document.createElement('button');
        minus.className = 'btn small pal-minus';
        minus.textContent = '−';
        minus.title = 'Remove the last color';
        minus.addEventListener('click', () => removePaletteColor(state.palCount - 1));
        const plus = document.createElement('button');
        plus.className = 'btn small pal-plus';
        plus.textContent = '+';
        plus.title = 'Add a color: it goes between the two neighbouring colors that differ most,\nso the light → dark order stays; click it to pick your own color';
        plus.addEventListener('click', addPaletteColor);
        const btns = document.createElement('span');   // − + ⟳ stay together when the swatches wrap
        btns.className = 'pal-btns';
        btns.append(minus, plus);
        sw.appendChild(btns);
        controls.palCount.btns = btns;
        controls.palCount.minus = minus;
        controls.palCount.plus = plus;
      }
      if (g.name === 'Gradient map') {
        const b = document.createElement('button');
        b.className = 'btn small';
        b.textContent = '🎲';
        b.title = 'Random palette';
        b.addEventListener('click', () => { applyValues({ ...state, ...randomPalette() }); });
        sw.appendChild(b);
      }
      if (g.id === 'lofi') {
        const b = document.createElement('button');
        b.className = 'btn small';
        b.textContent = '⟳';
        b.title = 'Rotate which color goes to shadows / mids / highlights';
        b.addEventListener('click', () => {
          const n = state.palCount;
          const cols = palColors();
          cols.unshift(cols.pop());
          cols.forEach((c, k) => setParam('p' + k, c));
          status(`🎨 rotated ${n} colors`);
        });
        controls.palCount.btns.appendChild(b);
      }
      row.appendChild(label);
      row.appendChild(sw);
      det.appendChild(row);
      if (g.id === 'lofi') det.appendChild(buildSavedPalettes());
    }
    panel.appendChild(det);
  }
}

function syncControl(id) {
  const c = controls[id];
  if (!c) return;
  if (id === 'palCount') { syncPaletteCount(); markSavedPalette(); return; }
  const v = state[id];
  c.input.value = v;
  if (c.output) c.output.textContent = c.p.type === 'range' ? fmt(c.p, v) : '';
  if (c.label) c.label.classList.toggle('changed', v !== c.p.value);
  if (id === 'pixelate') updateResInfo();
  if (c.wrap) markSavedPalette();   // a lo-fi swatch changed
}
const syncAll = () => ALL.forEach((p) => syncControl(p.id));

/* ---- lo-fi palette size ---- */
const palColors = () => Array.from({ length: state.palCount }, (_, k) => state['p' + k]);
const hexRgb255 = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbHex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

function syncPaletteCount() {
  const n = state.palCount;
  const c = controls.palCount;
  c.label.textContent = `Colors · ${n}`;
  c.minus.disabled = n <= BY_ID.palCount.min;
  c.plus.disabled = n >= PAL_MAX;
  for (let k = 0; k < PAL_MAX; k++) {
    const w = controls['p' + k].wrap;
    w.hidden = k >= n;
    w.classList.toggle('locked', n <= BY_ID.palCount.min);   // no × when only 2 are left
  }
  const sel = controls.palMode.input;
  sel.options[1].text = `${n} colors · by brightness`;
  sel.options[2].text = `${n} colors · nearest match`;
}

function setPalette(cols) {
  cols.forEach((c, k) => setParam('p' + k, c));
  setParam('palCount', cols.length);
}

// new color halfway between the two neighbours that differ most, so the dark → light order holds
function addPaletteColor() {
  const cols = palColors();
  if (cols.length >= PAL_MAX) { status(`the palette is full (${PAL_MAX} colors)`); return; }
  const rgb = cols.map(hexRgb255);
  let at = 0, best = -1;
  for (let k = 0; k < rgb.length - 1; k++) {
    const d = rgb[k].reduce((s, v, i) => s + [0.3, 0.59, 0.11][i] * (v - rgb[k + 1][i]) ** 2, 0);
    if (d > best) { best = d; at = k; }
  }
  cols.splice(at + 1, 0, rgbHex(rgb[at].map((v, i) => (v + rgb[at + 1][i]) / 2)));
  setPalette(cols);
  flashSwatch(at + 1);
  status(`🎨 added color ${at + 2}: ${cols.length} colors (click it to pick your own)`);
}

function flashSwatch(k) {
  const w = controls['p' + k].wrap;
  w.classList.remove('new'); void w.offsetWidth; w.classList.add('new');
  clearTimeout(w.flashT);
  w.flashT = setTimeout(() => w.classList.remove('new'), 1300);
}

function swapPaletteColors(a, b) {
  const ca = state['p' + a], cb = state['p' + b];
  setParam('p' + a, cb, true);
  setParam('p' + b, ca, true);
  flashSwatch(a); flashSwatch(b);
  status(`🎨 swapped colors ${a + 1} ↔ ${b + 1}` + (state.palMode === 2 ? ' (with nearest match the order does not change the image)' : ''));
}

/* ---- drag a lo-fi swatch onto another one to swap the two colors ---- */
let swDrag = null;        // { k, x, y, id, on, ghost, over } while the pointer is down on a swatch
let swJustDropped = false;

function startSwatchDrag(e, k) {
  if (e.button !== 0 || e.target.classList.contains('x')) return;
  swDrag = { k, x: e.clientX, y: e.clientY, id: e.pointerId, on: false, ghost: null, over: null };
}

window.addEventListener('pointermove', (e) => {
  const d = swDrag;
  if (!d || e.pointerId !== d.id) return;
  if (!d.on) {
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;   // a click, not a drag (yet)
    d.on = true;
    d.ghost = document.createElement('div');
    d.ghost.className = 'sw-ghost';
    d.ghost.style.background = state['p' + d.k];
    document.body.appendChild(d.ghost);
    controls['p' + d.k].wrap.classList.add('dragging');
    document.body.classList.add('sw-dragging');
    window.getSelection()?.removeAllRanges();
  }
  d.ghost.style.left = e.clientX + 'px';
  d.ghost.style.top = e.clientY + 'px';
  const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.sw');
  const over = el && !el.hidden && +el.dataset.k !== d.k ? el : null;
  if (over !== d.over) {
    d.over?.classList.remove('drop');
    over?.classList.add('drop');
    d.over = over;
  }
});

function endSwatchDrag(e, drop) {
  const d = swDrag;
  if (!d || e.pointerId !== d.id) return;
  swDrag = null;
  if (!d.on) return;
  d.ghost.remove();
  controls['p' + d.k].wrap.classList.remove('dragging');
  document.body.classList.remove('sw-dragging');
  d.over?.classList.remove('drop');
  swJustDropped = true;   // swallow the click that follows, so the color picker does not open
  setTimeout(() => { swJustDropped = false; }, 0);
  if (drop && d.over) swapPaletteColors(d.k, +d.over.dataset.k);
}
window.addEventListener('pointerup', (e) => endSwatchDrag(e, true));
window.addEventListener('pointercancel', (e) => endSwatchDrag(e, false));
window.addEventListener('click', (e) => { if (swJustDropped) { e.preventDefault(); e.stopPropagation(); } }, true);

function removePaletteColor(k) {
  const cols = palColors();
  if (cols.length <= BY_ID.palCount.min) { status(`the palette needs at least ${BY_ID.palCount.min} colors`); return; }
  cols.splice(k, 1);
  setPalette(cols);
  status(`🎨 removed color ${k + 1}: ${cols.length} colors`);
}

/* ---- saved palettes: kept in this browser (localStorage) ---- */
const PAL_KEY = 'dreamrot.palettes';
const isHex = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
let savedPals = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(PAL_KEY));
    return Array.isArray(v) ? v.filter((s) => s && typeof s.name === 'string' && Array.isArray(s.colors)
      && s.colors.length >= BY_ID.palCount.min && s.colors.length <= PAL_MAX && s.colors.every(isHex)) : [];
  } catch { return []; }
})();
const storePals = () => { try { localStorage.setItem(PAL_KEY, JSON.stringify(savedPals)); return true; } catch { return false; } };
const samePal = (a, b) => a.length === b.length && a.every((c, k) => c.toLowerCase() === b[k].toLowerCase());

function buildSavedPalettes() {
  const row = document.createElement('div');
  row.className = 'row colors';
  const label = document.createElement('label');
  label.textContent = 'Saved';
  label.title = 'Your saved palettes, kept in this browser\nClick one to load it · hover it and click × to delete it';
  const box = document.createElement('div');
  box.className = 'swatches pal-saved';
  const list = document.createElement('span');
  list.className = 'pal-list';
  const save = document.createElement('button');
  save.className = 'btn small';
  save.textContent = '+ Save palette';
  save.title = 'Save the current colors under a name, to load them again later';
  save.addEventListener('click', saveCurrentPalette);
  box.append(list, save);
  row.append(label, box);
  controls.savedPals = { list };
  renderSavedPalettes();
  return row;
}

function renderSavedPalettes() {
  const { list } = controls.savedPals;
  list.innerHTML = '';
  savedPals.forEach((s, i) => {
    const b = document.createElement('button');
    b.className = 'btn small pal-chip';
    b.dataset.i = i;
    b.title = `${s.name} · ${s.colors.length} colors\nClick to load · × to delete`;
    const strip = document.createElement('span');
    strip.className = 'strip';
    for (const c of s.colors) {
      const d = document.createElement('i');
      d.style.background = c;
      strip.appendChild(d);
    }
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = s.name;
    const x = document.createElement('span');
    x.className = 'x';
    x.textContent = '×';
    x.title = 'Delete this saved palette';
    x.addEventListener('click', (e) => { e.stopPropagation(); deleteSavedPalette(i); });
    b.append(strip, name, x);
    b.addEventListener('click', () => loadSavedPalette(i));
    list.appendChild(b);
  });
  markSavedPalette();
}

// highlight the saved palette that matches the current colors
function markSavedPalette() {
  if (!controls.savedPals) return;
  const cur = palColors();
  controls.savedPals.list.querySelectorAll('.pal-chip').forEach((b) =>
    b.classList.toggle('active', samePal(savedPals[+b.dataset.i].colors, cur)));
}

function saveCurrentPalette() {
  const cols = palColors();
  const same = savedPals.find((s) => samePal(s.colors, cols));
  if (same) { status(`these colors are already saved as "${same.name}"`); return; }
  let n = savedPals.length + 1;
  while (savedPals.some((s) => s.name === `palette ${n}`)) n++;
  let name = prompt('Name this palette:', `palette ${n}`);
  if (name === null) return;
  name = name.trim().slice(0, 40);
  if (!name) return;
  const at = savedPals.findIndex((s) => s.name === name);
  if (at >= 0) {
    if (!confirm(`Replace the saved palette "${name}" with the current colors?`)) return;
    savedPals[at] = { name, colors: cols };
  } else {
    savedPals.push({ name, colors: cols });
  }
  renderSavedPalettes();
  status(storePals() ? `🎨 saved palette "${name}" (${cols.length} colors)`
    : `🎨 "${name}" saved for now, but this browser blocks storage, so it will be gone after a reload`);
}

function loadSavedPalette(i) {
  const s = savedPals[i];
  setPalette(s.colors.slice());
  let note = '';
  if (!state.palMode) { setParam('palMode', 1); note = ' (palette lock turned on)'; }
  status(`🎨 loaded "${s.name}": ${s.colors.length} colors${note}`);
}

function deleteSavedPalette(i) {
  const s = savedPals[i];
  if (!confirm(`Delete the saved palette "${s.name}"?`)) return;
  savedPals.splice(i, 1);
  storePals();
  renderSavedPalettes();
  status(`🎨 deleted palette "${s.name}"`);
}

function setParam(id, v, fromUser = false) {
  state[id] = v;
  syncControl(id);
  if (fromUser && !STICKY.has(id)) markPreset(null);
  dirty = true;
}

// presets/randomize/reset replace everything except the sticky lo-fi palette group
function applyValues(values, presetName = null) {
  state = { ...DEFAULTS, ...values, ...pickSticky(state) };
  syncAll();
  markPreset(presetName);
  dirty = true;
}

/* ---------------------------------------------------------------------
   PRESETS (built-in + localStorage)
   --------------------------------------------------------------------- */
const LS_KEY = 'dreamrot.presets';
const loadCustom = () => { try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { return {}; } };
const saveCustom = (obj) => localStorage.setItem(LS_KEY, JSON.stringify(obj));

function renderPresets() {
  const box = $('#presets');
  box.innerHTML = '';
  const add = (name, values, custom) => {
    const b = document.createElement('button');
    b.className = 'btn' + (name === activePreset ? ' active' : '');
    b.textContent = name;
    b.dataset.name = name;
    if (!custom && PRESET_NOTES[name]) b.title = PRESET_NOTES[name];
    b.addEventListener('click', () => applyValues(values, name));
    if (custom) {
      const x = document.createElement('span');
      x.className = 'del';
      x.textContent = '×';
      x.title = 'Delete preset';
      x.addEventListener('click', (e) => {
        e.stopPropagation();
        const all = loadCustom();
        delete all[name];
        saveCustom(all);
        renderPresets();
      });
      b.appendChild(x);
    }
    box.appendChild(b);
  };
  for (const [n, v] of Object.entries(PRESETS)) add(n, v, false);
  for (const [n, v] of Object.entries(loadCustom())) add(n, v, true);
}

function markPreset(name) {
  activePreset = name;
  document.querySelectorAll('#presets .btn').forEach((b) => b.classList.toggle('active', b.dataset.name === name));
}

$('#btnSavePreset').addEventListener('click', () => {
  const name = prompt('Name this preset:', 'my nightmare');
  if (!name) return;
  const diff = {};
  for (const p of ALL) if (!STICKY.has(p.id) && state[p.id] !== p.value) diff[p.id] = state[p.id];
  const all = loadCustom();
  all[name] = diff;
  saveCustom(all);
  activePreset = name;
  renderPresets();
  status(`Saved preset "${name}"`);
});

/* ---------------------------------------------------------------------
   RANDOMIZE / MUTATE
   --------------------------------------------------------------------- */
function hslHex(h, s, l) {
  h = ((h % 1) + 1) % 1;
  const f = (n) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return '#' + f(0) + f(8) + f(4);
}

function randomPalette() {
  const h = Math.random();
  const spread = 0.15 + Math.random() * 0.35;
  return {
    c0: hslHex(h, 0.5 + Math.random() * 0.4, 0.05 + Math.random() * 0.1),
    c1: hslHex(h + spread, 0.8 + Math.random() * 0.2, 0.4 + Math.random() * 0.2),
    c2: hslHex(h + spread * 2, 0.85 + Math.random() * 0.15, 0.55 + Math.random() * 0.15),
    c3: hslHex(h + spread * 3, 0.7 + Math.random() * 0.3, 0.75 + Math.random() * 0.2),
  };
}

const snap = (p, v) => {
  v = Math.min(p.max, Math.max(p.min, v));
  return +(Math.round(v / p.step) * p.step).toFixed(4);
};

// Params that wreck everything when randomized too often get lower odds
const RANDOM_ODDS = { invert: 0.08, kaleido: 0.1, mirror: 0.15, threshold: 0.12, inkFill: 0.15, swirl: 0.15, brightness: 0.2, soften: 0.12 };

function randomize() {
  const v = { ...DEFAULTS };
  for (const p of ALL) {
    if (p.type === 'color' || STICKY.has(p.id)) continue;
    const odds = RANDOM_ODDS[p.id] ?? 0.35;
    if (Math.random() > odds) continue;
    if (p.type === 'select') {
      v[p.id] = p.options[1 + Math.floor(Math.random() * (p.options.length - 1))][1];
    } else {
      v[p.id] = snap(p, p.min + (p.max - p.min) * Math.pow(Math.random(), 1.6));
    }
  }
  if (Math.random() < 0.6) v.gradMix = snap(BY_ID.gradMix, 0.4 + Math.random() * 0.6);
  Object.assign(v, randomPalette());
  if (Math.random() < 0.3) {
    const dark = Math.random() < 0.5;
    v.inkColor = dark ? '#ffffff' : '#000000';
    v.paperColor = dark ? '#000000' : hslHex(Math.random(), 0.3, 0.92);
  }
  seed = Math.random();
  applyValues(v);
  status('🎲 randomized');
}

function mutate() {
  const v = { ...state };
  for (const p of ALL) {
    if (p.type !== 'range' || STICKY.has(p.id)) continue;
    const touched = v[p.id] !== p.value;
    if (!touched && Math.random() > 0.12) continue;
    v[p.id] = snap(p, v[p.id] + (Math.random() - 0.5) * (p.max - p.min) * 0.18);
  }
  applyValues(v);
  status('🧬 mutated');
}

/* ---------------------------------------------------------------------
   IMAGES
   --------------------------------------------------------------------- */
function loadImage(url) {
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = url;
  });
}

// the image is kept with its transparency; the shader decides whether clear areas stay clear
function makeSource(drawable, w, h) {
  const s = Math.min(1, MAX_SRC / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  c.getContext('2d').drawImage(drawable, 0, 0, c.width, c.height);
  return c;
}

// does any pixel let the background through?
function hasTransparency(c) {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return true;
  return false;
}

function makeThumb(src, alpha = false) {
  const t = document.createElement('canvas');
  t.height = 68;
  t.width = Math.max(1, Math.round((src.width / src.height) * 68));
  t.getContext('2d').drawImage(src, 0, 0, t.width, t.height);
  return alpha ? t.toDataURL('image/png') : t.toDataURL('image/jpeg', 0.8);
}

async function addFiles(files) {
  const list = [...files].filter((f) => f.type.startsWith('image/'));
  if (!list.length) { status('no images in that drop'); return; }
  // drop the placeholder once real images arrive
  images = images.filter((im) => !im.placeholder);
  let added = 0, clear = 0;
  for (const f of list) {
    const url = URL.createObjectURL(f);
    try {
      const img = await loadImage(url);
      const src = makeSource(img, img.naturalWidth, img.naturalHeight);
      // JPEGs can't be transparent; everything else is checked. Transparent images keep it by default.
      const hasAlpha = !/jpe?g/i.test(f.type) && hasTransparency(src);
      if (hasAlpha) clear++;
      images.push({ name: (f.name || 'pasted').replace(/\.[^.]+$/, ''), src, thumb: makeThumb(src, hasAlpha), hasAlpha, keepAlpha: hasAlpha });
      added++;
    } catch {
      status(`could not read ${f.name}`);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  if (added) {
    select(images.length - added);
    const note = clear ? ` · ${clear > 1 ? clear + ' have' : added > 1 ? '1 has' : 'it has'} a transparent background, kept clear (untick "Transparent BG" to fill it)` : '';
    status(`fed ${added} image${added > 1 ? 's' : ''}${note}`);
  } else {
    if (!images.length) images.push(makePlaceholder());
    select(Math.min(Math.max(current, 0), images.length - 1));
  }
}

function select(i) {
  if (!images.length) { current = -1; renderTray(); return; }
  current = Math.max(0, Math.min(images.length - 1, i));
  upload(images[current]);
  syncAlphaUI();
  fitCanvas();
  updateResInfo();
  dirty = true;
  renderTray();
}

function updateResInfo() {
  const im = images[current];
  if (!im) return;
  const { width: w, height: h } = im.src;
  const px = state.pixelate;
  // crisp block edges when scaling the preview on screen
  canvas.style.imageRendering = px > 0.5 ? 'pixelated' : 'auto';
  if (px < 0.5) { $('#resInfo').textContent = `${w}×${h}`; return; }
  const cell = Math.max(1, Math.round(px * Math.max(w, h) / 1000));
  $('#resInfo').textContent = `${w}×${h} → ${Math.ceil(w / cell)}×${Math.ceil(h / cell)} big px`;
}

function removeImage(i) {
  images.splice(i, 1);
  if (!images.length) {
    images.push(makePlaceholder());
    select(0);
    return;
  }
  select(i <= current ? current - 1 : current);
}

function renderTray() {
  const tray = $('#tray');
  tray.innerHTML = '';
  images.forEach((im, i) => {
    const d = document.createElement('div');
    d.className = 'thumb' + (i === current ? ' active' : '');
    d.title = im.name;
    d.innerHTML = `<img src="${im.thumb}" alt=""><span class="x" title="Remove">×</span>`;
    d.addEventListener('click', () => select(i));
    d.querySelector('.x').addEventListener('click', (e) => { e.stopPropagation(); removeImage(i); });
    tray.appendChild(d);
  });
  if (images.length === 1 && images[0].placeholder) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.textContent = '← test image. drag & drop / paste / open your own pictures — as many as you want.';
    tray.appendChild(e);
  }
}

function makePlaceholder() {
  const c = document.createElement('canvas');
  c.width = 1200; c.height = 800;
  const x = c.getContext('2d');
  // sky
  const g = x.createLinearGradient(0, 0, 0, 520);
  g.addColorStop(0, '#1b2a6b'); g.addColorStop(0.6, '#f7a6c4'); g.addColorStop(1, '#ffe9a8');
  x.fillStyle = g; x.fillRect(0, 0, 1200, 520);
  // sun
  x.fillStyle = '#fff4c2';
  x.beginPath(); x.arc(880, 250, 120, 0, Math.PI * 2); x.fill();
  // checker floor
  for (let r = 0; r < 12; r++) {
    const y0 = 520 + r * r * 2.2, y1 = 520 + (r + 1) * (r + 1) * 2.2;
    for (let k = 0; k < 24; k++) {
      x.fillStyle = (r + k) % 2 ? '#2b1a3a' : '#e8dcc8';
      x.fillRect(k * 50, y0, 50, y1 - y0 + 1);
    }
  }
  // figure
  x.fillStyle = '#3a2a4a';
  x.beginPath(); x.moveTo(330, 760); x.lineTo(420, 520); x.lineTo(510, 760); x.fill();
  x.fillStyle = '#f2e6d8';
  x.beginPath(); x.arc(420, 420, 110, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#000';
  x.beginPath(); x.ellipse(380, 405, 16, 26, 0, 0, Math.PI * 2); x.fill();
  x.beginPath(); x.ellipse(460, 405, 16, 26, 0, 0, Math.PI * 2); x.fill();
  x.lineWidth = 5; x.strokeStyle = '#000';
  x.beginPath(); x.moveTo(395, 480); x.lineTo(445, 480); x.stroke();
  // text
  x.font = 'bold 54px monospace';
  x.textAlign = 'center';
  x.lineWidth = 8; x.strokeStyle = '#000'; x.fillStyle = '#fff';
  x.strokeText('DROP IMAGES ANYWHERE', 600, 110);
  x.fillText('DROP IMAGES ANYWHERE', 600, 110);
  return { name: 'test', src: c, thumb: makeThumb(c), placeholder: true };
}

/* ---------------------------------------------------------------------
   EXPORT / RECORD
   --------------------------------------------------------------------- */
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

const canvasBlob = () => new Promise((res) => canvas.toBlob(res, 'image/png'));

async function exportIndex(i) {
  const im = images[i];
  const wasBypass = bypass;
  bypass = false;
  if (i !== current) upload(im);
  draw(im.src.width, im.src.height);
  const blob = await canvasBlob();
  bypass = wasBypass;
  if (i !== current) upload(images[current]);
  download(blob, `${im.name}_dreamrot.png`);
}

async function exportCurrent() {
  if (busy || !images[current]) return;
  busy = true;
  status('rendering full resolution…');
  try { await exportIndex(current); status('saved ✔'); }
  finally { busy = false; dirty = true; }
}

async function exportAll() {
  if (busy) return;
  const idx = images.map((im, i) => (im.placeholder ? -1 : i)).filter((i) => i >= 0);
  if (!idx.length) { status('no images loaded yet'); return; }
  busy = true;
  try {
    for (let k = 0; k < idx.length; k++) {
      status(`rendering ${k + 1}/${idx.length}…`);
      await exportIndex(idx[k]);
      await new Promise((r) => setTimeout(r, 250)); // let the browser breathe between downloads
    }
    status(`saved ${idx.length} images ✔`);
  } finally { busy = false; dirty = true; }
}

let recorder = null;
function toggleRecord() {
  if (recorder) { recorder.stop(); return; }
  if (gifJob) return;
  if (!canvas.captureStream || !window.MediaRecorder) { status('recording is not supported in this browser'); return; }
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']
    .find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) { status('no supported video format'); return; }
  const secs = +$('#recSecs').value;
  const stream = canvas.captureStream(30);
  const chunks = [];
  recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 10e6 });
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const wasAnim = animate;
  setAnimate(true);
  const btn = $('#btnRecord');
  btn.classList.add('rec');
  btn.textContent = '⏹ Stop';
  const timer = setTimeout(() => recorder && recorder.stop(), secs * 1000);
  recorder.onstop = () => {
    clearTimeout(timer);
    const ext = mime.includes('mp4') ? 'mp4' : 'webm';
    download(new Blob(chunks, { type: mime }), `${images[current]?.name || 'dreamrot'}_dreamrot.${ext}`);
    recorder = null;
    setAnimate(wasAnim);
    btn.classList.remove('rec');
    btn.textContent = '⏺ Record';
    status('video saved ✔');
  };
  recorder.start();
  status(`recording ${secs}s…`);
}

/* ---------------------------------------------------------------------
   GIF: step the effect clock frame by frame (exact GIF timing, not real
   time), find the colors in a first pass, encode in a second pass.
   --------------------------------------------------------------------- */
// frame delay (1/100 s, the GIF unit), frame count and exact length from the toolbar menus
function gifTiming() {
  const delay = Math.round(100 / +$('#gifFps').value);
  const n = Math.max(1, Math.round((+$('#recSecs').value * 100) / delay));
  return { delay, n, secs: (n * delay) / 100 };
}
// 0 = no loop; otherwise the preview and the GIF repeat exactly every this many seconds
const loopLength = () => ($('#chkLoop').checked ? gifTiming().secs : 0);

let gifJob = null;
async function exportGif() {
  if (gifJob) { gifJob.cancel = true; return; }           // second click = cancel
  if (busy || recorder || !images[current]) return;
  const im = images[current];
  const s = Math.min(1, +$('#gifSize').value / Math.max(im.src.width, im.src.height));
  const w = Math.max(1, Math.round(im.src.width * s));
  const h = Math.max(1, Math.round(im.src.height * s));
  const { delay, n } = gifTiming();                         // frame n would equal frame 0 when looping

  const job = (gifJob = { cancel: false });
  const btn = $('#btnGif');
  btn.classList.add('rec');
  busy = true;
  const t0 = time, wasBypass = bypass;
  bypass = false;
  const px = new Uint8Array(w * h * 4);
  const frameAt = (i) => {
    time = t0 + (i * delay) / 100;
    draw(w, h);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  };
  const progress = async (pct, what) => {
    btn.textContent = `⏹ GIF ${pct}%`;
    status(`GIF ${w}×${h}: ${what}… (click the button again to cancel)`);
    await new Promise((r) => setTimeout(r, 0));
    if (job.cancel) throw new Error('cancelled');
  };

  try {
    const pb = new DreamrotGIF.PaletteBuilder(w * h * n, undefined, texAlpha);   // clear pixels → GIF transparency
    for (let i = 0; i < n; i++) {
      pb.add(frameAt(i));
      if (i % 3 === 0) await progress(Math.round((i / n) * 35), `finding colors, frame ${i + 1}/${n}`);
    }
    const pal = pb.finish(256);
    const enc = new DreamrotGIF.Encoder(w, h, pal);
    const idx = new Uint8Array(w * h);
    for (let i = 0; i < n; i++) {
      enc.addFrame(DreamrotGIF.indexFrame(frameAt(i), w, h, pal, true, idx), delay);
      if (i % 2 === 0) await progress(35 + Math.round((i / n) * 65), `encoding frame ${i + 1}/${n}`);
    }
    const bytes = enc.finish();
    download(new Blob([bytes], { type: 'image/gif' }), `${im.name}_dreamrot.gif`);
    const size = bytes.length > 1048576 ? (bytes.length / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes.length / 1024)) + ' KB';
    const still = enc.frames === 1 && n > 1 ? ' · nothing moves: turn on Boil, Glitch, Wave, Hue cycle… to animate it' : '';
    const looped = loopLength() && enc.frames > 1 ? ', seamless loop' : '';
    const clear = pal.transparent >= 0 ? ' + transparent' : '';
    status(`GIF saved ✔ ${w}×${h}, ${enc.frames} frame${enc.frames > 1 ? 's' : ''}, ${pal.colorCount} colors${clear}, ${size}${looped}${still}`);
  } catch (err) {
    status(err.message === 'cancelled' ? 'GIF cancelled' : 'GIF failed: ' + err.message);
    if (err.message !== 'cancelled') console.error(err);
  } finally {
    time = t0;
    bypass = wasBypass;
    busy = false;
    dirty = true;
    gifJob = null;
    btn.classList.remove('rec');
    btn.textContent = '🎞 Save GIF';
  }
}

/* ---------------------------------------------------------------------
   MISC UI
   --------------------------------------------------------------------- */
let statusTimer;
const idleHint = () => (uiMode === 'type'
  ? 'Type in the box. Drop a .ttf / .otf / .woff to use your own font. Hold Space (outside the text) = original font.'
  : 'Drop images anywhere. Space = original, R = randomize, M = mutate, G = save GIF, ←/→ = switch image.');
function status(msg) {
  $('#status').textContent = msg;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { $('#status').textContent = idleHint(); }, 4000);
}

function setAnimate(on) {
  animate = on;
  $('#chkAnimate').checked = on;
  dirty = true;
}

function setBypass(on) {
  bypass = on;
  $('#compareTag').classList.toggle('show', on);
  $('#btnCompare').classList.toggle('on', on);
  dirty = true;
}

$('#btnOpen').addEventListener('click', () => $('#fileInput').click());
$('#fileInput').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
$('#btnRandom').addEventListener('click', randomize);
$('#btnMutate').addEventListener('click', mutate);
$('#btnReseed').addEventListener('click', () => { seed = Math.random(); dirty = true; status('🌀 new seed'); });
$('#btnReset').addEventListener('click', () => applyValues({}, 'Clean slate'));
$('#chkAnimate').addEventListener('change', (e) => setAnimate(e.target.checked));
$('#btnSave').addEventListener('click', exportCurrent);
$('#btnSaveAll').addEventListener('click', exportAll);
$('#btnRecord').addEventListener('click', toggleRecord);
$('#btnGif').addEventListener('click', exportGif);

// transparent background: per image, only offered when the image has see-through pixels
function syncAlphaUI() {
  const im = images[current];
  const chk = $('#chkAlpha');
  chk.checked = texAlpha;
  chk.disabled = !(im && im.hasAlpha);
  chk.parentElement.classList.toggle('off', chk.disabled);
  canvas.classList.toggle('alpha', texAlpha);   // checkerboard behind the preview
}
$('#chkAlpha').addEventListener('change', (e) => {
  const im = images[current];
  if (!im || !im.hasAlpha) return;
  im.keepAlpha = e.target.checked;
  texAlpha = im.keepAlpha;
  syncAlphaUI();
  dirty = true;
  status(texAlpha
    ? 'transparent background on: Save PNG / Save GIF keep it clear'
    : 'transparent background off: clear areas are filled and colored by the effects');
});
$('#chkLoop').addEventListener('change', (e) => {
  dirty = true;
  status(e.target.checked
    ? `🔁 seamless loop on: the preview now repeats every ${gifTiming().secs}s, exactly like the GIF will`
    : 'seamless loop off');
});
['#recSecs', '#gifFps'].forEach((id) => $(id).addEventListener('change', () => { dirty = true; }));
$('#previewRes').addEventListener('change', () => { dirty = true; });

const cmp = $('#btnCompare');
cmp.addEventListener('pointerdown', () => setBypass(true));
['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => cmp.addEventListener(ev, () => setBypass(false)));

const typing = (e) => e.target.matches('input[type=text], textarea, select');
window.addEventListener('keydown', (e) => {
  if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (uiMode === 'type') {
    // type lab: only Space (hold = show the original font)
    if (e.code === 'Space') { e.preventDefault(); if (!e.repeat && window.typeCompare) window.typeCompare(true); }
    return;
  }
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) setBypass(true); return; }
  if (e.target.matches('input[type=range]') && (e.key.startsWith('Arrow'))) return;
  switch (e.key.toLowerCase()) {
    case 'r': randomize(); break;
    case 'm': mutate(); break;
    case 'a': setAnimate(!animate); break;
    case 's': exportCurrent(); break;
    case 'g': exportGif(); break;
    case 'arrowleft': select(current - 1); break;
    case 'arrowright': select(current + 1); break;
  }
});
const releaseCompare = () => { setBypass(false); if (window.typeCompare) window.typeCompare(false); };
window.addEventListener('keyup', (e) => { if (e.code === 'Space') releaseCompare(); });
window.addEventListener('blur', releaseCompare);

// fonts go to the type lab, everything else to the image corruptor
const FONT_FILE = /\.(ttf|otf|woff2?)$/i;
function routeFiles(files) {
  const list = [...files];
  const fonts = list.filter((f) => FONT_FILE.test(f.name));
  const rest = list.filter((f) => !FONT_FILE.test(f.name));
  if (fonts.length && window.typeLoadFile) window.typeLoadFile(fonts[0]);
  if (rest.length || !fonts.length) addFiles(rest);
}

// drag & drop anywhere
const overlay = $('#dropOverlay');
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; overlay.classList.add('show'); });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; overlay.classList.remove('show'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  overlay.classList.remove('show');
  if (e.dataTransfer?.files?.length) routeFiles(e.dataTransfer.files);
});

// paste from clipboard
window.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.items || [])]
    .filter((it) => it.kind === 'file')
    .map((it) => it.getAsFile())
    .filter(Boolean);
  if (files.length) routeFiles(files);
});

/* ---------------------------------------------------------------------
   GO
   --------------------------------------------------------------------- */
buildUI();
renderPresets();
images.push(makePlaceholder());
select(0);
applyValues(PRESETS['Flat 4-color'], 'Flat 4-color');
requestAnimationFrame(frame);
