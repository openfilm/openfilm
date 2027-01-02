// @ts-check
/**
 * PowerShell can exit successfully after printing the same diagnostic on every
 * loop iteration. Pi may already have cut this to the tail of the output. Count
 * only copies we can see and keep the first and last, including their locations.
 */
const POWERSHELL_END = /^\s*\+\s*FullyQualifiedErrorId\s*:/i;
const DIAGNOSTIC = /^\s*(?:[\w.]*(?:error|exception)|fatal)\s*:|:\s*(?:permission denied|command not found|no such file or directory)\s*$/i;
const MAX_BLOCK_LINES = 16;

/** @param {string} text */
function shorten(text) {
  // Empty separator lines can vary even within a single PowerShell error.
  // Keep offsets into the original so unrelated text and line endings stay intact.
  const lines = [];
  for (const match of text.matchAll(/[^\r\n]+/g)) {
    const value = match[0];
    if (value.trim()) lines.push({ value, start: match.index, powershell: POWERSHELL_END.test(value), error: DIAGNOSTIC.test(value) });
  }
  let result = '';
  let from = 0;
  for (let i = 0; i < lines.length; i++) {
    // Only group multiple lines for recognized diagnostic formats. A repeated
    // line of regular output interleaved with errors can be meaningful data.
    const traceback = lines[i].value.startsWith('Traceback (most recent call last):');
    let size = 0;
    for (let j = i; j < lines.length && j < i + MAX_BLOCK_LINES; j++) {
      if (lines[j].powershell || (lines[j].error && (j === i || traceback))) {
        size = j - i + 1;
        break; // Never count two different alternating errors as one.
      }
    }
    if (!size || i + 3 * size > lines.length) continue;
    let end = i + size;
    while (end < lines.length && lines[end].value === lines[end - size].value) end++;
    const count = Math.floor((end - i) / size);
    if (count < 3) continue;
    const second = lines[i + size].start;
    const last = lines[i + (count - 1) * size].start;
    const newline = text.endsWith('\r\n', second) ? '\r\n' : text[second - 1];
    const note = `[OpenFilm omitted ${count - 2} of ${count} identical errors in this output.]${newline}`;
    if (last - second > note.length) {
      result += text.slice(from, second) + note;
      from = last;
    }
    i += count * size - 1;
  }
  return from ? result + text.slice(from) : text;
}

/** Pi keeps the original status, truncation details and path to the full output.
 * @param {any[]} content
 */
export function summarizeCommandErrors(content) {
  let changed = false;
  const blocks = content.map((block) => {
    if (block.type !== 'text' || typeof block.text !== 'string') return block;
    const text = shorten(block.text);
    if (text === block.text) return block;
    changed = true;
    return { ...block, text };
  });
  return changed ? { content: blocks } : undefined;
}
