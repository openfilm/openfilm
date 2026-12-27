// @ts-check
/**
 * A zip opened into a folder: a skill or a plugin someone was sent, or downloaded, as one file (src/skills-cli.mjs
 * previewArchive). What it holds is not trusted: nothing is written outside the folder, a link in it is left out, and
 * one that would come to more than it may is refused before it is written. Its names are read as they were written, on
 * a Chinese Windows too, whose own zips say nothing of their encoding.
 */
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

const MOST_FILES = 5000, MOST_BYTES = 300 * 1024 * 1024;
const END = 0x06054b50, ENTRY = 0x02014b50, LOCAL = 0x04034b50;
/* what a Mac adds of its own */
const LEFT = /(?:^|\/)(?:__MACOSX|\.DS_Store|\.git)(?:\/|$)/;

/** @param {string} why */
const refused = (why) => Object.assign(new Error(why), { code: 'zip' });

/** @param {Buffer} bytes @param {boolean} utf8 */
function nameOf(bytes, utf8) {
  if (utf8) return bytes.toString('utf8');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('gb18030').decode(bytes); }
}

/** Open the zip `file` into the folder `into`. → how many files were written. @param {string} file @param {string} into */
export function unzip(file, into) {
  if (statSync(file).size > MOST_BYTES) throw refused('The zip is too large.');
  const zip = readFileSync(file);
  let end = zip.length - 22;
  while (end >= 0 && end > zip.length - 22 - 65536 && zip.readUInt32LE(end) !== END) end--;
  if (end < 0 || zip.readUInt32LE(end) !== END) throw refused('This is not a zip, or it is not whole.');
  const many = zip.readUInt16LE(end + 10);
  if (many > MOST_FILES) throw refused('The zip holds too many files.');
  let at = zip.readUInt32LE(end + 16), total = 0, written = 0;
  try {
    for (let n = 0; n < many; n++) {
      if (zip.readUInt32LE(at) !== ENTRY) throw refused('The zip cannot be read.');
      const flags = zip.readUInt16LE(at + 8), how = zip.readUInt16LE(at + 10), packed = zip.readUInt32LE(at + 20), size = zip.readUInt32LE(at + 24);
      const nameLength = zip.readUInt16LE(at + 28), mode = zip.readUInt32LE(at + 38) >>> 16, local = zip.readUInt32LE(at + 42);
      const name = nameOf(zip.subarray(at + 46, at + 46 + nameLength), Boolean(flags & 0x800)).replaceAll('\\', '/');
      at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
      if (!name || name.endsWith('/') || LEFT.test(name) || (mode & 0xf000) === 0xa000) continue;
      if (name.startsWith('/') || /^[a-z]:/i.test(name) || name.includes('\0') || name.split('/').includes('..')) throw refused('The zip names a place outside its folder.');
      if (flags & 1) throw refused('The zip is locked with a password.');
      if (how !== 0 && how !== 8) throw refused('The zip is packed in a way that cannot be read here.');
      total += size;
      if (total > MOST_BYTES) throw refused('What the zip holds is too large.');
      if (zip.readUInt32LE(local) !== LOCAL) throw refused('The zip cannot be read.');
      const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28), body = zip.subarray(from, from + packed);
      const data = how === 8 ? inflateRawSync(body, { maxOutputLength: Math.max(1, size) }) : body;
      if (data.length !== size) throw refused('The zip is not whole.');
      const to = join(into, ...name.split('/'));
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, data);
      if (mode & 0o111 && process.platform !== 'win32') chmodSync(to, 0o755);
      written++;
    }
  } catch (e) {
    /* a length that points outside the file, or a piece that does not inflate */
    throw /** @type {any} */ (e)?.code === 'zip' ? e : refused('The zip cannot be read.');
  }
  return written;
}
