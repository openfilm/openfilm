/** A mood board as one picture or as a page of a PDF: all of it, on the ground it is seen on. */
import { boundsOf, endsOf } from '@/lib/board-layout';
import type { Board, BoardPicture, BoardThing } from '@/lib/library-boards';
import type { OwnFile } from '@/lib/library-wall';
import { arrowLines, nameHigh } from './board-marks';
import { boardPicture } from './board-picture';

export type BoardFile = 'png' | 'pdf';
/** Space around it, and how large it comes to be: its longer side, and all of it (what a page can draw). */
const EDGE = 48, LONGEST = 8192, MOST = 48_000_000;

const loaded = (src: string): Promise<HTMLImageElement | null> => new Promise((done) => { const image = new Image(); image.onload = () => done(image); image.onerror = () => done(null); image.src = src; });

export async function exportBoard(board: Board, kind: BoardFile, files: ReadonlyMap<string, OwnFile>): Promise<void> {
  const sheet = document.querySelector<HTMLElement>(`[data-board="${CSS.escape(board.id)}"]`);
  /* with the names over its parts */
  const all = boundsOf(board.things.map((one) => (one.kind === 'part' ? { ...one, y: one.y - nameHigh(one.size), h: one.h + nameHigh(one.size) } : one)));
  const things = ([['part'], ['picture', 'text', 'colour'], ['arrow']] as const).flatMap((kinds) => board.things.filter((one) => (kinds as readonly BoardThing['kind'][]).includes(one.kind)));
  if (!sheet || !all) throw new Error('board');
  const [w, h] = [all.w + 2 * EDGE, all.h + 2 * EDGE];
  /* its pictures as sharp as twice what they are at 100 %, as far as that can be drawn */
  const k = Math.min(2, LONGEST / Math.max(w, h), Math.sqrt(MOST / (w * h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * k);
  canvas.height = Math.round(h * k);
  const draw = canvas.getContext('2d');
  if (!draw) throw new Error('nothing to draw on');
  draw.fillStyle = getComputedStyle(sheet).backgroundColor;
  draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.setTransform(k, 0, 0, k, (EDGE - all.x) * k, (EDGE - all.y) * k);
  draw.imageSmoothingQuality = 'high';
  await document.fonts.ready;
  for (const thing of things) {
    if (thing.kind === 'picture') {
      const file = files.get(thing.path);
      const image = file && !file.link?.missing ? await loaded(boardPicture(file, (thing.w / (thing.crop?.w ?? 1)) * k)) : null;
      if (image) drawPicture(draw, thing, image);
      continue;
    }
    const el = sheet.querySelector<HTMLElement>(`[data-board-thing="${CSS.escape(thing.id)}"]`);
    if (!el) continue;
    if (thing.kind === 'colour') {
      const said = el.querySelector('span')!;
      const foot = said.offsetHeight;
      draw.save();
      draw.beginPath();
      draw.roundRect(thing.x, thing.y, thing.w, thing.h, Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0);
      draw.clip();
      draw.fillStyle = getComputedStyle(el).backgroundColor;
      draw.fillRect(thing.x, thing.y, thing.w, thing.h);
      draw.fillStyle = thing.colour;
      draw.fillRect(thing.x, thing.y, thing.w, thing.h - foot);
      draw.restore();
      const { color, fontFamily, fontSize, fontWeight, paddingLeft } = getComputedStyle(said);
      draw.fillStyle = color;
      draw.font = `${fontWeight} ${fontSize} ${fontFamily}`;
      draw.textBaseline = 'middle';
      draw.fillText(thing.colour.slice(1).toUpperCase(), thing.x + Number.parseFloat(paddingLeft), thing.y + thing.h - foot / 2);
    } else if (thing.kind === 'part') {
      const said = el.querySelector('span')!, { color, fontFamily, fontWeight } = getComputedStyle(said);
      ground(draw, el, thing);
      draw.fillStyle = color;
      draw.font = `${fontWeight} ${thing.size}px ${fontFamily}`;
      draw.textBaseline = 'middle';
      draw.fillText(thing.name, thing.x, thing.y - nameHigh(thing.size) / 2, thing.w);
    } else if (thing.kind === 'arrow') {
      const { line, head } = arrowLines(endsOf(thing), thing.size);
      draw.strokeStyle = getComputedStyle(el.querySelector('path:last-child')!).stroke;
      draw.lineWidth = thing.size;
      draw.lineCap = 'round';
      draw.lineJoin = 'round';
      draw.stroke(new Path2D(line));
      draw.stroke(new Path2D(head));
    } else {
      if (thing.note) ground(draw, el, thing);
      drawText(draw, el, thing.x, thing.y);
    }
  }
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, kind === 'png' ? 'image/png' : 'image/jpeg', 0.94));
  if (!blob) throw new Error('blob');
  const url = URL.createObjectURL(kind === 'png' ? blob : await pdfOf(blob, canvas.width, canvas.height));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${board.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'board'}.${kind}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** What something stands on, with its corners as they are on the page. */
function ground(draw: CanvasRenderingContext2D, el: Element, { x, y, w, h }: BoardThing): void {
  const { backgroundColor, borderTopLeftRadius } = getComputedStyle(el);
  draw.beginPath();
  draw.roundRect(x, y, w, h, Number.parseFloat(borderTopLeftRadius) || 0);
  draw.fillStyle = backgroundColor;
  draw.fill();
}
function drawPicture(draw: CanvasRenderingContext2D, { x, y, w, h, crop, flip, grey }: BoardPicture, image: HTMLImageElement): void {
  const part = crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const { naturalWidth: wide, naturalHeight: high } = image;
  draw.save();
  if (grey) draw.filter = 'grayscale(1)';
  if (flip) { draw.translate(2 * x + w, 0); draw.scale(-1, 1); }
  draw.drawImage(image, part.x * wide, part.y * high, part.w * wide, part.h * high, x, y, w, h);
  draw.restore();
}

/** Line by line as it is broken on the page. */
function drawText(draw: CanvasRenderingContext2D, el: HTMLElement, x: number, y: number): void {
  const node = el.firstChild;
  if (!(node instanceof Text)) return;
  const { color, fontFamily, fontSize, fontWeight, lineHeight, paddingLeft, paddingTop } = getComputedStyle(el);
  const high = Number.parseFloat(lineHeight);
  const lines: string[] = [];
  const range = document.createRange();
  let top: number | null = null;
  let at = 0;
  for (const letter of node.data) {
    range.setStart(node, at);
    range.setEnd(node, at += letter.length);
    if (letter === '\n') { lines.push(''); top = null; continue; }
    const rect = range.getClientRects()[0];
    if (rect && top !== null && Math.abs(rect.top - top) > rect.height * 0.5) lines.push('');
    if (rect) top = rect.top;
    if (!lines.length) lines.push('');
    lines[lines.length - 1] += letter;
  }
  draw.fillStyle = color;
  draw.font = `${fontWeight} ${fontSize} ${fontFamily}`;
  draw.textBaseline = 'middle';
  lines.forEach((line, i) => draw.fillText(line, x + Number.parseFloat(paddingLeft), y + Number.parseFloat(paddingTop) + (i + 0.5) * high));
}

/** One page with the picture on all of it, at 150 dots an inch. */
export async function pdfOf(jpeg: Blob, wide: number, high: number): Promise<Blob> {
  const k = Math.min(72 / 150, 14_400 / Math.max(wide, high));
  const [w, h] = [(wide * k).toFixed(2), (high * k).toFixed(2)];
  const parts: BlobPart[] = [];
  const starts: number[] = [];
  let length = 0;
  const say = (part: string | Blob) => { parts.push(part); length += typeof part === 'string' ? new TextEncoder().encode(part).length : part.size; };
  const object = (body: string, stream?: string | Blob) => { starts.push(length); say(`${starts.length} 0 obj\n${body}\n`); if (stream !== undefined) { say('stream\n'); say(stream); say('\nendstream\n'); } say('endobj\n'); };
  const page = `q ${w} 0 0 ${h} 0 0 cm /P Do Q`;
  say('%PDF-1.4\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P 5 0 R >> >> /Contents 4 0 R >>`);
  object(`<< /Length ${page.length} >>`, page);
  object(`<< /Type /XObject /Subtype /Image /Width ${wide} /Height ${high} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.size} >>`, jpeg);
  const from = length;
  say(`xref\n0 ${starts.length + 1}\n0000000000 65535 f \n${starts.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${starts.length + 1} /Root 1 0 R >>\nstartxref\n${from}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
