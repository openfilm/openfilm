/** The picture of a file as large as it is seen on a mood board: made small for a board seen from afar, so that hundreds of them move as one. */
import { savedSources } from '@/lib/saved';
import type { OwnFile } from '@/lib/library-wall';

/** The widths they are made in; larger than the last, the file itself is shown. */
const WIDTHS = [320, 640, 1280] as const;
const enc = encodeURIComponent;
const stamp = (file: OwnFile) => Math.round(file.mtimeMs);
/** One a page can draw as it is. */
const DRAWN = /\.(jpe?g|png|webp|avif|gif|svg)$/i;

/** `width`: how many points of the screen the whole picture is wide. */
export function boardPicture(file: OwnFile, width: number): string {
  const itself = file.kind === 'image' && DRAWN.test(file.name);
  if (itself && (/\.(svg|gif)$/i.test(file.name) || file.size < 120_000)) return savedSources.file(file);
  const w = WIDTHS.find((one) => one >= width * 0.8);
  if (itself && (!w || (file.w && file.w <= w && file.size < 1_500_000))) return savedSources.file(file);
  /* what may be clear in places keeps that */
  if (/\.(png|webp|avif)$/i.test(file.name)) return w && w <= 640 ? `/api/saved/media?what=poster&path=${enc(file.path)}&v=${stamp(file)}` : savedSources.file(file);
  return `/api/saved/media?what=frame&ms=${file.kind === 'video' && (file.durationMs ?? 0) > 2200 ? 1000 : 0}&w=${w ?? 1280}&path=${enc(file.path)}&v=${stamp(file)}`;
}
