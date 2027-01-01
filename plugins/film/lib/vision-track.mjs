// A project asset, shared by sequential playback, arbitrary seeks and parallel renders.
// OFM1 + JSON length + frame count (little endian), JSON prompts, offset/size pairs, PNGs.
export const validTrack = id => typeof id === 'string' && /^t[0-9a-f]{64}$/.test(id);
export const totalFrames = ({ from, to, fps }) => Math.ceil((to - from) * fps - 1e-7);
export function frameAt(track, time) {
  const n = totalFrames(track);
  if (time < track.from - 1 / track.fps || time >= track.to + 1 / track.fps)
    throw new Error('The clip extends beyond the tracked range. Track the new range.');
  return Math.max(0, Math.min(n - 1, Math.floor((time - track.from) * track.fps + 1e-5)));
}

export function trackSpec({ src, from, to, fps, keys }) {
  if (typeof src !== 'string' || src.length > 4096 || /[\\:\0]/.test(src) ||
      src.split('/').some(part => !part || part.startsWith('.')) || !/\.(mp4|mov|webm|mkv|avi|m4v|mts|m2ts|mpg|mpeg|mxf|ts|ogv)$/i.test(src))
    throw new Error('Choose a video in this project.');
  const count = totalFrames({ from, to, fps });
  if (![from, to, fps].every(Number.isFinite) || from < 0 || to > 86400 || fps <= 0 || fps > 240 || count < 1 || count > 360000)
    throw new Error('Invalid source range or tracking frame rate.');
  if (!Array.isArray(keys) || !keys.length || keys.length > 512) throw new Error('Select a subject to track.');
  const coord = x => Number.isFinite(x) && x >= 0 && x <= 1;
  const seen = new Set();
  keys = keys.map(({ frame, points = [], box }) => {
    if (!Number.isInteger(frame) || frame < 0 || frame >= count || seen.has(frame))
      throw new Error('Each selection must refer to a distinct frame of the clip.');
    seen.add(frame);
    if (!Array.isArray(points) || points.length > 64 || !points.every(p =>
      Array.isArray(p) && p.length === 3 && coord(p[0]) && coord(p[1]) && [0, 1].includes(p[2])))
      throw new Error('Points must be [x, y, 1 or 0] with coordinates from 0 to 1.');
    if (box != null && !(Array.isArray(box) && box.length === 4 && box.every(coord) && box[0] < box[2] && box[1] < box[3]))
      throw new Error('A box needs distinct top left and bottom right corners.');
    if (!box && !points.some(p => p[2])) throw new Error('Start each correction with a positive point or box.');
    return { frame, points, ...(box ? { box } : {}) };
  }).sort((a, b) => a.frame - b.frame);
  return { src, from, to, fps, keys };
}

export async function trackIndex(read) {
  const header = new DataView(await read(0, 12));
  const bytes = header.getUint32(4, true), count = header.getUint32(8, true);
  if (header.getUint32(0) !== 0x4f464d31 || bytes > 2 ** 21 || count < 1 || count > 360000)
    throw new Error('Invalid cutout file.');
  const buf = await read(12, bytes + count * 8);
  const spec = trackSpec(JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 0, bytes))));
  if (totalFrames(spec) !== count) throw new Error('Incomplete cutout file.');
  const index = new DataView(buf, bytes);
  return { spec, async png(i) {
    if (!Number.isInteger(i) || i < 0 || i >= count) throw new Error('Invalid mask frame.');
    const offset = index.getUint32(i * 8, true), size = index.getUint32(i * 8 + 4, true);
    if (offset < 12 + buf.byteLength || !size || size > 2 ** 21) throw new Error('Invalid mask index.');
    return read(offset, size);
  } };
}

// filmElsewhere renders a temporary film under the original timeline's
// .openfilm/cache/export/<job>/. Its video paths point back to that timeline.
export function trackPaths(moduleUrl) {
  const film = new URL('../', moduleUrl);
  const scratch = film.pathname.match(/\/(\.openfilm\/cache\/export\/[^/]+)\/$/);
  const back = scratch ? '../'.repeat(scratch[1].split('/').length) : '';
  return { cutouts: new URL(back + 'cutouts/', film), source: src => back + src };
}

const paths = trackPaths(import.meta.url);
const tracks = new Map();
async function readTrack(id) {
  if (!validTrack(id)) throw new Error('Select and track a subject first.');
  const url = new URL(id + '.ofmask', paths.cutouts);
  return trackIndex(async (start, length) => {
    const res = await fetch(url, { headers: { Range: 'bytes=' + start + '-' + (start + length - 1) } });
    if (res.status !== 206 || Number(res.headers.get('content-length')) !== length) {
      await res.body?.cancel();
      throw new Error('Missing or incomplete cutout file. Track the clip again.');
    }
    return res.arrayBuffer();
  });
}

export async function trackedMatte(id, time, source) {
  if (!tracks.has(id)) {
    if (tracks.size >= 4) tracks.delete(tracks.keys().next().value);
    tracks.set(id, readTrack(id).catch(error => { tracks.delete(id); throw error; }));
  }
  const track = await tracks.get(id);
  if (source && source !== paths.source(track.spec.src)) throw new Error('This cutout belongs to another video. Track the new source.');
  const bytes = await track.png(frameAt(track.spec, time));
  const view = new DataView(bytes);
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(16) !== 512 || view.getUint32(20) !== 512)
    throw new Error('Invalid cutout mask.');
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const ctx = new OffscreenCanvas(512, 512).getContext('2d');
  try { ctx.drawImage(image, 0, 0); } finally { image.close(); }
  const rgba = ctx.getImageData(0, 0, 512, 512).data, data = new Uint8Array(512 * 512);
  for (let i = 0; i < data.length; i++) data[i] = rgba[i * 4 + 3];
  return { w: 512, h: 512, data };
}
