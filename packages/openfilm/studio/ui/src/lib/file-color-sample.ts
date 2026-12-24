export const FILE_COLORS = {
  red: '#ED5353', orange: '#F78B36', yellow: '#F2CA39', green: '#49BC71', cyan: '#39C6CF',
  blue: '#4784F1', purple: '#9B66E5', pink: '#F274AE', white: '#FFFFFF', gray: '#969696', black: '#171717',
};
export type FileColor = keyof typeof FILE_COLORS;

function family(r: number, g: number, b: number): FileColor {
  const high = Math.max(r, g, b), low = Math.min(r, g, b), range = high - low;
  if (high < 44) return 'black';
  if (range < Math.max(15, high * 0.13)) return low >= 215 ? 'white' : 'gray';
  const hue = 60 * (high === r ? (g - b) / range : high === g ? 2 + (b - r) / range : 4 + (r - g) / range);
  const h = hue < 0 ? hue + 360 : hue;
  if (h < 15 || h >= 347) return low > 125 && high > 205 ? 'pink' : 'red';
  if (h < 42) return 'orange';
  if (h < 70) return 'yellow';
  if (h < 164) return 'green';
  if (h < 195) return 'cyan';
  if (h < 255) return 'blue';
  return h < 299 ? 'purple' : 'pink';
}

/** Count visible area. A little color on a plain background matters more than shadows or highlights. */
export function sampleColors(rgba: Uint8ClampedArray): FileColor[] {
  const counts = new Map<FileColor, number>();
  let total = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const weight = rgba[i + 3];
    if (weight < 64) continue;
    const color = family(rgba[i], rgba[i + 1], rgba[i + 2]);
    counts.set(color, (counts.get(color) ?? 0) + weight);
    total += weight;
  }
  return [...counts.keys()].filter(color => {
    const neutral = color === 'black' || color === 'white' || color === 'gray';
    return counts.get(color)! >= total * (neutral ? 0.24 : 0.1);
  });
}
