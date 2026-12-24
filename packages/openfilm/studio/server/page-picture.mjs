// @ts-check
/**
 * A picture a page cannot draw, as one it can: a HEIC photo (what an iPhone takes), a TIFF, a camera's raw file.
 * Chat's home shows the person's photos before there is a project to put them in (studio/ui components/chat-home): the
 * page sends a file's bytes (`POST /api/picture`) and gets back a JPEG of it, the right way up and no larger than a page
 * shows a photo. macOS reads these with ImageIO, its own; elsewhere there is nothing to read them with (501), and the
 * page names the file instead.
 */
import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { HttpError } from './http.mjs';

const run = promisify(execFile);

/** The most bytes read: a phone's photo is a few megabytes, a camera's raw file a few tens. */
export const MOST_BYTES = 200 << 20;
/** The longest side of what comes back: as large as a page shows a photo, on a screen of twice the pixels. */
export const SIDE = 1600;

/* ImageIO, from JavaScript for Automation: the file's own picture (its primary one), turned as its camera says, at most
   so many pixels on its longest side and never larger than it is, written as a JPEG. Given inline: in the app a file of
   its own lies in its archive, where osascript cannot read it. */
const SCRIPT = `ObjC.import('Foundation'); ObjC.import('ImageIO'); ObjC.import('CoreGraphics');
function run(argv) {
  const source = $.CGImageSourceCreateWithURL($.NSURL.fileURLWithPath(argv[0]), $());
  if (!source || !Number($.CGImageSourceGetCount(source))) throw Error('not a picture');
  const image = $.CGImageSourceCreateThumbnailAtIndex(source, $.CGImageSourceGetPrimaryImageIndex(source), $({ kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: Number(argv[2]) }));
  if (!image) throw Error('not a picture');
  const out = $.CGImageDestinationCreateWithURL($.NSURL.fileURLWithPath(argv[1]), $('public.jpeg'), 1, $());
  $.CGImageDestinationAddImage(out, image, $({ kCGImageDestinationLossyCompressionQuality: 0.82 }));
  if (!$.CGImageDestinationFinalize(out)) throw Error('not written');
}`;

/* each takes a core for a moment: a few at once, the rest after them (a folder of photos dropped asks for them all) */
const AT_ONCE = 3;
let reading = 0;
/** @type {(() => void)[]} */
const waiting = [];
const turn = () => (reading < AT_ONCE ? (reading++, Promise.resolve()) : new Promise((go) => { waiting.push(() => go(undefined)); }));
const done = () => { const next = waiting.shift(); if (next) next(); else reading--; };

/**
 * The JPEG a page can draw of a picture sent as it is.
 * @param {AsyncIterable<Buffer>} body its bytes
 * @param {{ platform?: string, most?: number, side?: number }} [options] where this runs; the most bytes taken; its
 *   longest side, where another size is wanted than a page shows
 * @returns {Promise<Buffer>}
 */
export async function pagePicture(body, { platform = process.platform, most = MOST_BYTES, side = SIDE } = {}) {
  if (platform !== 'darwin') throw new HttpError(501, 'This system cannot read that picture.', { code: 'cannot-read' });
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-picture-'));
  try {
    const from = join(dir, 'picture'), to = join(dir, 'picture.jpg');
    let size = 0;
    await pipeline(body, async function* taken(source) {
      for await (const chunk of source) {
        size += chunk.length;
        if (size > most) throw new HttpError(413, `A picture of at most ${Math.round(most / (1 << 20))} MB.`, { code: 'too-big' });
        yield chunk;
      }
    }, createWriteStream(from));
    if (!size) throw new HttpError(400, 'The picture is empty.', { code: 'empty' });
    await turn();
    try {
      await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCRIPT, from, to, String(side)], { timeout: 60_000 });
    } catch {
      throw new HttpError(415, 'That is not a picture this computer can read.', { code: 'not-a-picture' });
    } finally { done(); }
    return await readFile(to);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
