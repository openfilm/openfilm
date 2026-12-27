/**
 * The colours at the edge of a round picture, by place round it: what the light round the person's picture on the
 * account's page is coloured with (apps/desktop/src/account/halo.js draws it, in a document of its own that has no
 * picture to read).
 */

/** How many places round the picture a colour is given for (halo.js EDGE). */
export const EDGE_PLACES = 60;
const ACROSS = 64;

/** Red, green and blue at each place, from the right clockwise, of a picture's pixels (`across` × `across`, RGBA). */
export function edgeOfPixels(data: Uint8ClampedArray, across = ACROSS): number[] {
  const edge: number[] = [];
  for (let i = 0; i < EDGE_PLACES; i += 1) {
    const angle = (i / EDGE_PLACES) * Math.PI * 2;
    const sum = [0, 0, 0];
    let read = 0;
    for (let out = 0.5; out < 0.97; out += 0.06, read += 1) {
      const at = (Math.round((across - 1) / 2 * (1 + Math.sin(angle) * out)) * across + Math.round((across - 1) / 2 * (1 + Math.cos(angle) * out))) * 4;
      for (let c = 0; c < 3; c += 1) sum[c]! += data[at + c]!;
    }
    edge.push(...sum.map((v) => Math.round(v / read)));
  }
  return edge;
}

/** Where a picture may be read: the Community's own address only sends on, the place it sends to lets any page read it. */
export const readableAddress = (src: string): string => src.replace(/^https:\/\/openfilm\.dev\/library\/community\//, 'https://assets.openfilm.dev/library/community/');

/** A picture's edge (null: it is not one this page may read, or did not come). */
export async function pictureEdge(src: string): Promise<number[] | null> {
  try {
    const picture = new Image();
    picture.crossOrigin = 'anonymous';
    picture.referrerPolicy = 'no-referrer';
    picture.src = readableAddress(src);
    await picture.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = ACROSS;
    const at = canvas.getContext('2d', { willReadFrequently: true });
    if (!at) return null;
    const side = Math.min(picture.naturalWidth, picture.naturalHeight);
    at.imageSmoothingQuality = 'high';
    at.drawImage(picture, (picture.naturalWidth - side) / 2, (picture.naturalHeight - side) / 2, side, side, 0, 0, ACROSS, ACROSS);
    return edgeOfPixels(at.getImageData(0, 0, ACROSS, ACROSS).data);
  } catch { return null; }
}
