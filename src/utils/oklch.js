// OKLCH: a colour as lightness (0 to 1), chroma (from 0, how vivid) and hue
// (degrees), where equal steps look equal. Colours are passed around as
// { l, c, h } and come from and go to hex.

import { colors } from "quasar";

const { hexToRgb, rgbToHex } = colors;

// More chroma than any colour a screen shows has
export const MAX_CHROMA = 0.33;

const toLinear = (c) => {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};
const fromLinear = (c) =>
  255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

export const toOklch = (hex) => {
  const { r, g, b } = hexToRgb(hex);
  const [lr, lg, lb] = [r, g, b].map(toLinear);
  const l = Math.cbrt(
    0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb
  );
  const m = Math.cbrt(
    0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb
  );
  const s = Math.cbrt(
    0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb
  );
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    l: L,
    c: Math.sqrt(A * A + B * B),
    h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360,
  };
};

// Linear sRGB, which is outside 0 to 1 for a colour no screen shows
export const oklchToLinear = ({ l, c, h }) => {
  const A = c * Math.cos((h * Math.PI) / 180);
  const B = c * Math.sin((h * Math.PI) / 180);
  const l_ = Math.pow(l + 0.3963377774 * A + 0.2158037573 * B, 3);
  const m_ = Math.pow(l - 0.1055613458 * A - 0.0638541728 * B, 3);
  const s_ = Math.pow(l - 0.0894841775 * A - 1.291485548 * B, 3);
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
};

export const inGamut = (color) =>
  oklchToLinear(color).every((c) => c >= -0.0005 && c <= 1.0005);

// The colour's chroma, or the most a screen can show at its lightness and
// hue if that's less
export const clipChroma = (color) => {
  if (inGamut(color)) {
    return color.c;
  }
  let low = 0;
  let high = color.c;
  for (let i = 0; i < 16; i++) {
    const c = (low + high) / 2;
    if (inGamut({ ...color, c })) {
      low = c;
    } else {
      high = c;
    }
  }
  return low;
};

// The colour as [r, g, b] from 0 to 255, as vivid as a screen can show it
export const oklchToRgb = (color) => {
  const clamp = (v) => Math.min(1, Math.max(0, v));
  return oklchToLinear({ ...color, c: clipChroma(color) }).map((v) =>
    Math.round(fromLinear(clamp(v)))
  );
};

// The colour as hex; with `alpha` (0 to 1) below 1, as hex with alpha
export const fromOklch = (color, alpha = 1) => {
  const [r, g, b] = oklchToRgb(color);
  return rgbToHex(
    alpha < 1 ? { r, g, b, a: Math.round(alpha * 100) } : { r, g, b }
  );
};

// How opaque a hex colour is, from 0 to 1
export const alphaOf = (hex) => {
  const { a } = hexToRgb(hex);
  return a === undefined ? 1 : a / 100;
};

export const opaque = (hex) => rgbToHex({ ...hexToRgb(hex), a: undefined });

// `over` drawn on `under`, as one opaque colour
export const composite = (under, over) => {
  const top = hexToRgb(over);
  const bottom = hexToRgb(under);
  const a = top.a === undefined ? 1 : top.a / 100;
  const mix = (channel) =>
    Math.round(top[channel] * a + bottom[channel] * (1 - a));
  return rgbToHex({ r: mix("r"), g: mix("g"), b: mix("b") });
};

// The way from one hue to another, in degrees, the short way round
export const hueDelta = (from, to) => ((to - from + 540) % 360) - 180;

// Fill a canvas's ImageData with every lightness (top to bottom, 1 to 0) and
// chroma (left to right, 0 to MAX_CHROMA) of a hue; what no screen shows is
// left clear
export const paintHuePlane = (image, hue) => {
  const { width, height, data } = image;
  const cos = Math.cos((hue * Math.PI) / 180);
  const sin = Math.sin((hue * Math.PI) / 180);
  let i = 0;
  for (let y = 0; y < height; y++) {
    const l = 1 - y / (height - 1);
    for (let x = 0; x < width; x++, i += 4) {
      const c = (x / (width - 1)) * MAX_CHROMA;
      const A = c * cos;
      const B = c * sin;
      const l_ = Math.pow(l + 0.3963377774 * A + 0.2158037573 * B, 3);
      const m_ = Math.pow(l - 0.1055613458 * A - 0.0638541728 * B, 3);
      const s_ = Math.pow(l - 0.0894841775 * A - 1.291485548 * B, 3);
      const r = 4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_;
      const g = -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_;
      const b = -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_;
      if (
        r < -0.0005 ||
        r > 1.0005 ||
        g < -0.0005 ||
        g > 1.0005 ||
        b < -0.0005 ||
        b > 1.0005
      ) {
        data[i + 3] = 0;
        continue;
      }
      data[i] = fromLinear(Math.min(1, Math.max(0, r)));
      data[i + 1] = fromLinear(Math.min(1, Math.max(0, g)));
      data[i + 2] = fromLinear(Math.min(1, Math.max(0, b)));
      data[i + 3] = 255;
    }
  }
  return image;
};
