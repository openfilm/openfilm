import * as React from 'react';
import { sampleColors, type FileColor } from './file-color-sample.ts';
import { mediaFetch } from './media-queue.ts';
import { savedSources } from './saved.ts';
import type { WorkspaceResource } from './workspace-resources.ts';

export { FILE_COLORS, type FileColor } from './file-color-sample.ts';

const palettes = new Map<string, FileColor[]>();
const empty: ReadonlySet<string> = new Set();
type ImageJob = { path: string; url: string };
type Result = { matches: ReadonlySet<string>; pending: boolean };

function thumbnail(file: WorkspaceResource): ImageJob[] {
  if (file.kind !== 'image' || file.link?.missing) return [];
  const { path, mtimeMs } = file;
  // The server's poster keeps alpha. SVG support in ffmpeg is optional, so draw small vectors as images.
  const smallVector = /\.svg$/i.test(path) && file.size > 0 && file.size <= 256 * 1024;
  const url = savedSources.poster?.(file) ?? (smallVector ? savedSources.file(file)
    : `/api/saved/media?what=poster&path=${encodeURIComponent(path)}&v=${Math.round(mtimeMs)}`);
  return [{ path, url }];
}

async function palette(url: string, signal: AbortSignal) {
  const res = await mediaFetch(url, { signal }, 'background');
  if (!res.ok) return [];
  const blob = await res.blob();
  signal.throwIfAborted();
  const src = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = src;
    await image.decode();
    signal.throwIfAborted();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 40;
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];
    ctx.drawImage(image, 0, 0, 40, 40);
    const colors = sampleColors(ctx.getImageData(0, 0, 40, 40).data);
    palettes.set(url, colors);
    if (palettes.size > 8192) palettes.delete(palettes.keys().next().value!);
    return colors;
  } finally { URL.revokeObjectURL(src); }
}

/** Only an active color filter scans. Reuse the sampled colors across filters, never image data. */
export function useFileColors(files: readonly WorkspaceResource[], color: FileColor | undefined): Result {
  const enabled = Boolean(color);
  const images = React.useMemo(() => enabled ? files.flatMap(thumbnail) : [], [files, enabled]);
  const [result, setResult] = React.useState<Result & { jobs: ImageJob[]; color: FileColor }>();
  // Probing dimensions can replace the listing repeatedly without changing the images.
  const previous = result?.jobs;
  const jobs = previous && (images === previous || (images.length === previous.length
    && images.every(({ url }, i) => previous[i].url === url))) ? previous : images;
  React.useEffect(() => {
    if (!color || !jobs.length) { setResult(undefined); return; }
    const controller = new AbortController();
    const { signal } = controller;
    const matches = new Set<string>();
    setResult({ jobs, color, matches: empty, pending: true });
    let next = 0, updated = Date.now();
    const scan = async () => {
      while (!signal.aborted && next < jobs.length) {
        const { path, url } = jobs[next++];
        const colors = palettes.get(url) ?? await palette(url, signal).catch(() => []);
        if (signal.aborted) return;
        if (colors.includes(color)) matches.add(path);
        if (Date.now() - updated > 150) {
          updated = Date.now();
          setResult({ jobs, color, matches: new Set(matches), pending: true });
        }
      }
    };
    void Promise.all([scan(), scan()]).then(() => {
      if (!signal.aborted) setResult({ jobs, color, matches, pending: false });
    });
    return () => controller.abort();
  }, [jobs, color]);
  if (!color || !jobs.length) return { matches: empty, pending: false };
  return result?.jobs === jobs && result.color === color
    ? { matches: result.matches, pending: result.pending } : { matches: empty, pending: true };
}
