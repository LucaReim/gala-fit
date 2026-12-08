/**
 * Plot colors, ported from the lab's matplotlib plotting script:
 *  - wavelengthToRgb: real color of a visible wavelength (Bruton's algorithm),
 *    used for single spectra (series analysis off).
 *  - cmapBlueOrange: the "blue_to_orange" color map (_CMAP_BLUE_ORANGE),
 *    used for all plots when series analysis is on.
 */
import { HC_EV_NM } from './config.js?v=202612081223';

/**
 * Approximate sRGB color of a wavelength in nm, as [R, G, B] in 0..1.
 * Returns black outside 380–780 nm, like the original function.
 */
export function wavelengthToRgbArray(nm) {
  const w = Number(nm);
  let R = 0, G = 0, B = 0;
  if (w >= 380 && w < 440) { R = -(w - 440) / (440 - 380); G = 0; B = 1; }
  else if (w >= 440 && w < 490) { R = 0; G = (w - 440) / (490 - 440); B = 1; }
  else if (w >= 490 && w < 510) { R = 0; G = 1; B = -(w - 510) / (510 - 490); }
  else if (w >= 510 && w < 580) { R = (w - 510) / (580 - 510); G = 1; B = 0; }
  else if (w >= 580 && w < 645) { R = 1; G = -(w - 645) / (645 - 580); B = 0; }
  else if (w >= 645 && w <= 780) { R = 1; G = 0; B = 0; }
  let factor = 0;
  if (w >= 380 && w < 420) factor = 0.3 + 0.7 * (w - 380) / (420 - 380);
  else if (w >= 420 && w <= 700) factor = 1;
  else if (w > 700 && w <= 780) factor = 0.3 + 0.7 * (780 - w) / (780 - 700);
  return [R * factor, G * factor, B * factor];
}

export function wavelengthToRgb(nm) {
  const [r, g, b] = wavelengthToRgbArray(nm);
  return `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`;
}

/** Color of a peak at the given energy (eV). Outside the visible range: gray. */
export function peakColor(energyEv) {
  if (!Number.isFinite(energyEv) || energyEv <= 0) return OUTSIDE_VISIBLE;
  const nm = HC_EV_NM / energyEv;
  return nm >= 380 && nm <= 780 ? wavelengthToRgb(nm) : OUTSIDE_VISIBLE;
}
export const OUTSIDE_VISIBLE = 'rgb(110,110,110)';

// matplotlib LinearSegmentedColormap.from_list("blue_to_orange", [...]):
// equally spaced stops, linear interpolation in RGB.
const BLUE_ORANGE = ['#56B4E9', '#0072B2', '#332288', '#D55E00', '#E69F00']
  .map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));

/** Color at position f (0..1) on _CMAP_BLUE_ORANGE. */
export function cmapBlueOrange(f) {
  const x = Math.min(Math.max(Number.isFinite(f) ? f : 0, 0), 1) * (BLUE_ORANGE.length - 1);
  const i = Math.min(Math.floor(x), BLUE_ORANGE.length - 2);
  const t = x - i;
  const c = BLUE_ORANGE[i].map((v, k) => Math.round(v + (BLUE_ORANGE[i + 1][k] - v) * t));
  return `rgb(${c.join(',')})`;
}

/** n colors spread evenly over the color map (like np.linspace(0, 1, n)). */
export function cmapColors(n) {
  return Array.from({ length: n }, (_, k) => cmapBlueOrange(n > 1 ? k / (n - 1) : 0));
}
