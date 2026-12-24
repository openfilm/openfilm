// @ts-check
/**
 * What there is to learn from a video or a picture one likes (the Library's 灵感): where its shots begin, the five
 * colours it is made of (picture-cuts.mjs), and the page it was found on. The first two are worked out the first time
 * it is opened, one film at a time, and kept with what else is known of the file (library-facts.mjs).
 *
 *   GET /api/saved/look?path=saved/…  →  { length?: ms, shots?: ms[] (where each begins, the first at 0), colors: '#rrggbb'[], from?: address }
 */
import { execFile } from 'node:child_process';
import { lstat, readFile, stat, writeFile } from 'node:fs/promises';
import { frame, probe } from './derived.mjs';
import { readable } from './files.mjs';
import { keepFact, keptFacts, libraryFacts } from './library-facts.mjs';
import { coloursOf, coloursOfPicture, cutsOf, FPS, LONGEST_MS, tinyFrames } from './picture-cuts.mjs';
import { libraryRel, libraryRoot } from './saved.mjs';

/** Under this name macOS keeps, beside a file, the addresses it was saved from. */
const WHERE_FROM = 'com.apple.metadata:kMDItemWhereFroms';
const VIDEO = /\.(mp4|m4v|mov|webm|mkv|avi|mts|m2ts|mpg|mpeg|3gp|ogv|wmv|flv)$/i;

/** One at a time: a film is read as fast as the computer can. @type {Promise<unknown>} */
let last = Promise.resolve();
/** @template T @param {() => Promise<T>} run @returns {Promise<T>} */
const inTurn = (run) => { const next = last.then(run, run); last = next.catch(() => {}); return next; };
/** Being worked out: who asks meanwhile waits for the same. @type {Map<string, Promise<{ c?: number[], p: string[] }>>} */
const under = new Map();

/** @param {string} path a place in the library (`saved/…`) */
export async function takenApart(path) {
  const root = await libraryRoot();
  const rel = libraryRel(path);
  const at = readable(root, rel);
  const is = await stat(at);
  const kind = VIDEO.test(rel) ? 'video' : 'image';
  const file = { path, kind, size: is.size, mtime: is.mtimeMs };
  const [facts, from] = await Promise.all([kind === 'video' ? probe(root, rel).catch(() => null) : null, cameFrom(at)]);
  const length = facts?.duration ? Math.round(facts.duration * 1000) : 0;
  let known = (await keptFacts([file])).get(path);
  if (!known) { await libraryFacts([file], 5000, [], true); known = (await keptFacts([file])).get(path); }
  let made = /** @type {{ c?: number[], p?: string[] }} */ (known?.p ? known : {});
  if (!made.p) {
    const key = `${path}\n${is.size}\n${is.mtimeMs}`;
    let asked = under.get(key);
    if (!asked) {
      asked = inTurn(async () => {
        if (kind === 'image' || !length || length > LONGEST_MS) return { p: await coloursOfPicture(await frame(root, rel, length ? Math.min(length / 3, 60_000) : 0, 480)).catch(() => []) };
        const frames = await tinyFrames(at);
        /* two frames of every second are enough for its colours */
        return { c: cutsOf(frames), p: coloursOf(frames, FPS / 2) };
      }).finally(() => under.delete(key));
      under.set(key, asked);
    }
    const now = await asked.catch(() => ({ p: /** @type {string[]} */ ([]) }));
    if (now.p.length) keepFact(file, now);
    made = now;
  }
  return { ...(length ? { length } : {}), ...(made.c ? { shots: [0, ...made.c] } : {}), colors: made.p ?? [], ...(from ? { from } : {}) };
}

/** @param {string} command @param {string[]} args @param {string} [input] @returns {Promise<string>} */
const said = (command, args, input) => new Promise((resolve) => {
  const child = execFile(command, args, { timeout: 4000, windowsHide: true, maxBuffer: 1 << 20 }, (error, out) => resolve(error ? '' : String(out)));
  child.stdin?.on('error', () => {});
  child.stdin?.end(input);
});
const web = (/** @type {string} */ address) => { try { return /^https?:$/.test(new URL(address).protocol); } catch { return false; } };

/**
 * The page a file was saved from, as the system wrote it down when a browser saved it: macOS beside the file (the
 * address of the file and then of the page), Windows in the file's second stream. Nothing where nobody did, or the file
 * came another way. @param {string} path @returns {Promise<string | undefined>}
 */
export async function cameFrom(path) {
  if (process.platform === 'darwin') {
    const hex = (await said('/usr/bin/xattr', ['-px', WHERE_FROM, path])).replace(/\s+/g, '');
    if (!hex) return undefined;
    const list = whereFroms(Buffer.from(hex, 'hex')).filter(web);
    return list[1] ?? list[0];
  }
  if (process.platform === 'win32') {
    const zone = await readFile(`${path}:Zone.Identifier`, 'utf8').catch(() => '');
    const line = (/** @type {string} */ name) => new RegExp(`^${name}=(.+)$`, 'mi').exec(zone)?.[1].trim();
    return [line('ReferrerUrl'), line('HostUrl')].find((one) => one && web(one));
  }
  return undefined;
}

/**
 * Files brought in keep the page they were saved from. A clone on the same disk has it already, and Windows copies it
 * along; a copy macOS made onto another disk has lost it, and it is written there again.
 * @param {[from: string, to: string][]} pairs
 */
export async function carrySources(pairs) {
  if (process.platform !== 'darwin') return;
  for (const [from, to] of pairs) {
    const [source, copy] = await Promise.all([stat(from), lstat(to)]).catch(() => []);
    if (!source?.isFile() || !copy?.isFile() || source.dev === copy.dev) continue;
    await carrySource(from, to);
  }
}
/** @param {string} from @param {string} to */
export async function carrySource(from, to) {
  const hex = (await said('/usr/bin/xattr', ['-px', WHERE_FROM, from])).replace(/\s+/g, '');
  if (hex) await said('/usr/bin/xattr', ['-wx', WHERE_FROM, hex, to]);
}

/**
 * Where one got from the web came from, written down as a browser does: beside the file, where the system and whoever
 * the file is given to look for it. @param {string} path @param {{ file: string, page: string }} from
 */
export async function markSource(path, { file, page }) {
  const from = [file, page].filter(web);
  if (process.platform === 'darwin' && from.length) await said('/usr/bin/xattr', ['-wx', WHERE_FROM, whereFromsOf(from).toString('hex'), path]);
  if (process.platform === 'win32') await writeFile(`${path}:Zone.Identifier`, ['[ZoneTransfer]', 'ZoneId=3', ...(web(page) ? [`ReferrerUrl=${page}`] : []), ...(web(file) ? [`HostUrl=${file}`] : []), ''].join('\r\n')).catch(() => {});
}

/** A binary property list that is these words in order, as macOS writes one. @param {readonly string[]} words */
export function whereFromsOf(words) {
  /** @type {Buffer[]} */
  const parts = [Buffer.from('bplist00', 'latin1'), Buffer.from([0xa0 | words.length, ...words.map((_, i) => i + 1)])];
  let at = parts[0].length + parts[1].length;
  const offsets = [8];
  for (const word of words) {
    offsets.push(at);
    const plain = /^[\x20-\x7e]*$/.test(word);
    const kind = plain ? 0x50 : 0x60;
    const size = Buffer.from([kind | 15, 0x11, word.length >> 8, word.length & 255]);
    const part = Buffer.concat([word.length < 15 ? Buffer.from([kind | word.length]) : size, plain ? Buffer.from(word, 'latin1') : Buffer.from(word, 'utf16le').swap16()]);
    parts.push(part);
    at += part.length;
  }
  const table = Buffer.alloc(offsets.length * 2);
  offsets.forEach((offset, i) => table.writeUInt16BE(offset, i * 2));
  const tail = Buffer.alloc(32);
  tail[6] = 2;
  tail[7] = 1;
  tail.writeBigUInt64BE(BigInt(offsets.length), 8);
  tail.writeBigUInt64BE(BigInt(at), 24);
  return Buffer.concat([...parts, table, tail]);
}

/** The words in a binary property list that is a list of words, in order (all that `kMDItemWhereFroms` is). @param {Buffer} plist @returns {string[]} */
export function whereFroms(plist) {
  if (plist.toString('latin1', 0, 6) !== 'bplist' || plist.length < 40) return [];
  const tail = plist.length - 32;
  const [offsetSize, refSize] = [plist[tail + 6], plist[tail + 7]];
  const [count, top, table] = [8, 16, 24].map((at) => Number(plist.readBigUInt64BE(tail + at)));
  const whole = (/** @type {number} */ at, /** @type {number} */ size) => plist.readUIntBE(at, size);
  const place = (/** @type {number} */ i) => whole(table + i * offsetSize, offsetSize);
  /** Its kind, how long it is, and where it begins. @param {number} at */
  const read = (at) => {
    const kind = plist[at] >> 4;
    let size = plist[at] & 15;
    let from = at + 1;
    if (size === 15) { const bytes = 1 << (plist[from] & 15); size = whole(from + 1, bytes); from += 1 + bytes; }
    return { kind, size, from };
  };
  try {
    const list = read(place(top));
    if (list.kind !== 10 || count > 64) return [];
    return Array.from({ length: list.size }, (_, i) => {
      const { kind, size, from } = read(place(whole(list.from + i * refSize, refSize)));
      return kind === 5 ? plist.toString('latin1', from, from + size) : kind === 6 ? Buffer.from(plist.subarray(from, from + size * 2)).swap16().toString('utf16le') : '';
    });
  } catch { return []; }
}
