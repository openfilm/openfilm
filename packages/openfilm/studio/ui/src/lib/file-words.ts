/** The files whose words can be read here, and the letters they are written in. */
export const isWords = (name: string): boolean => /\.(txt|md|markdown|srt|vtt|ass|ssa|lrc|csv|tsv|json|log)$/i.test(name);

/**
 * A text file's words: UTF-8 (a spoiled byte in it or not), UTF-16 with its mark, else the Chinese a Windows text file
 * is often in. `cut`: only its beginning was read, up to a byte: a letter left in half at the end is no sign of another
 * writing.
 */
export function lettersOf(bytes: Uint8Array, cut = false): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  for (let less = 0; less <= (cut ? 3 : 0); less++) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(less ? bytes.subarray(0, bytes.length - less) : bytes); } catch { /* a letter in half, or another writing */ }
  }
  /* UTF-8 with a byte or two spoiled is still UTF-8: most of its letters read. Chinese in GBK read so is mostly
     spoiled */
  const words = new TextDecoder('utf-8').decode(bytes);
  const spoiled = words.split('\uFFFD').length - 1;
  const read = [...words].filter((letter) => letter > '\x7F' && letter !== '\uFFFD').length;
  return read > spoiled * 3 ? words : new TextDecoder('gb18030').decode(bytes);
}
