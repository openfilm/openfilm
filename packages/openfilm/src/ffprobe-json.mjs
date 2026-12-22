// @ts-check
/**
 * JSON from a `ffprobe -of json` stdout. Endpoint security software injected into a child process can print a line
 * after ffprobe's JSON: parse as-is first, then between its first `{` and its last `}`.
 */
import { redact } from './problems.mjs';

/** The last `max` characters of text on one line (whitespace folded to single spaces).
 * @param {string} text @param {number} [max] */
export function ffprobeOutputTail(text, max = 200) {
  // Redact before trimming so a cut cannot separate a token from its label.
  const s = redact(String(text)).replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : '…' + s.slice(-(max - 1));
}

export class FfprobeParseError extends SyntaxError {
  /** @param {string} stdout */
  constructor(stdout) {
    const last = stdout.lastIndexOf('}'), after = last < 0 ? '' : stdout.slice(last + 1).trim();
    const tail = ffprobeOutputTail(after || stdout);
    super(`ffprobe output could not be parsed as JSON (output tail: ${tail || 'empty output'})`);
    this.tail = tail;
  }
}

/** Parse `ffprobe` stdout: as-is first, then between the first `{` and last `}`. @param {string} text @returns {any} */
export function parseFfprobeJson(text) {
  const s = String(text);
  try { return JSON.parse(s); } catch { /* retry without surrounding lines */ }
  try { return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); } catch { /* fail below */ }
  throw new FfprobeParseError(s);
}
