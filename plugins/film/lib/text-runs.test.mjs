// Some characters of a line of words in a look of their own (an override's `runs`, SPEC §1): read and written back by
// film.html as they are, and drawn so by the film's host in a render. The report of 2026-12-01: a title with
// its first two characters in another font and size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { filmHtml, readFilmFile } from './film-doc.mjs';
import { render } from './render.mjs';

const LINE = '走行政序列 · 九级到一级';
const RUN = { from: 0, to: 2, style: { fontFamily: "'ZCOOL KuaiLe', sans-serif", fontSize: '1.5em', color: '#ffd400' } };
const W = 640, H = 360;

/** A film of one line of words over black: `runs` on its words, or none. */
function film(runs) {
  const overrides = [{ at: ':root', style: { '--clip-length': '2s', '--size': '12vh', '--color': '#ffffff', '--weight': '400' } }, { at: '.t', text: LINE, ...(runs ? { runs } : {}) }];
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=${W}, height=${H}"></head><body>
<section><iframe id="title" src="saved/openfilm/text-text/text.html#t=0,2" size="${W}x${H}" style="left: 0px; top: 0px; width: ${W}px; height: ${H}px"
  overrides='${JSON.stringify(overrides).replace(/'/g, '&#39;')}'></iframe></section>
<section><iframe id="bg" src="bg.html#t=0,2"></iframe></section>
</body></html>
`;
}

test('film.html keeps some characters\' own look as it reads and writes them; a bad stretch is said', () => {
  const read = readFilmFile(film([RUN]));
  assert.deepEqual(read.problems, []);
  const words = read.value.tracks[0].clips[0].overrides.find((o) => o.at === '.t');
  assert.deepEqual(words.runs, [RUN]);
  const again = readFilmFile(filmHtml(read.value));
  assert.deepEqual(again.problems, []);
  assert.deepEqual(again.value.tracks[0].clips[0].overrides, read.value.tracks[0].clips[0].overrides, 'written and read again: the same');
  const problems = (runs) => readFilmFile(film(runs)).problems.join('\n');
  assert.match(problems([{ from: 0, to: 99, style: { color: 'red' } }]), /runs\[0\]: from and to are whole numbers of characters into the text \(0 to 13/);
  assert.match(problems([{ from: 2, to: 4, style: { color: 'red' } }, { from: 3, to: 5, style: { color: 'red' } }]), /runs\[1\]: stretches go in order and apart/);
  assert.match(problems([{ from: 0, to: 2, style: {} }]), /runs\[0\]: style has to be 1 to 24 properties/);
  assert.match(problems([{ from: 0, to: 2, style: { color: 'red' }, size: 3 }]), /runs\[0\]: unrecognised field: size/);
  const noWords = readFilmFile(film(null).replace(`"text":"${LINE}"`, `"runs":[{"from":0,"to":1,"style":{"color":"red"}}]`));
  assert.match(noWords.problems.join('\n'), /runs style stretches of its text: write the words with them/);
});

test('two characters drawn in their own font, size and color in a render; the rest of the line as it was', { timeout: 240_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-text-runs-'));
  try {
    const text = join(dir, 'saved', 'openfilm', 'text-text');
    mkdirSync(text, { recursive: true });
    cpSync(fileURLToPath(new URL('library/text/text/files/', import.meta.resolve('openfilm/package.json'))), text, { recursive: true });
    writeFileSync(join(dir, 'bg.html'), '<!doctype html><body style="margin:0;background:#000"><script>window.film={frame(){}}</script></body>');
    /** The picture at 1 s of the film rendered with `runs`: its yellow and white pixels' boxes. */
    const drawn = async (runs, name) => {
      writeFileSync(join(dir, 'film.html'), film(runs));
      const { out } = await render([dir, '0.5-1.5'], { out: join(dir, `${name}.mp4`), fps: 10, workers: 1, hardware: false, silent: true, onProgress() {} });
      const px = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.5', '-i', out, '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
      assert.equal(px.length, W * H * 3);
      const box = (match) => {
        const b = { n: 0, x0: W, y0: H, x1: -1, y1: -1 };
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const i = (y * W + x) * 3;
          if (!match(px[i], px[i + 1], px[i + 2])) continue;
          b.n++; b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
        }
        return { ...b, h: b.y1 - b.y0 + 1 };
      };
      return { yellow: box((r, g, b) => r > 200 && g > 170 && b < 100), white: box((r, g, b) => r > 200 && g > 200 && b > 200) };
    };
    const plain = await drawn(null, 'plain');
    assert.equal(plain.yellow.n, 0, 'no characters of their own: all of the line white');
    assert.ok(plain.white.n > 500, `the line drawn (${plain.white.n} white pixels)`);
    const styled = await drawn([RUN], 'styled');
    assert.ok(styled.yellow.n > 300, `走行 drawn yellow (${styled.yellow.n} pixels)`);
    assert.ok(styled.white.n > 300, 'the rest of the line still white');
    assert.ok(styled.yellow.x1 < styled.white.x0 + 4, 'the yellow characters come first, before the white ones');
    assert.ok(styled.yellow.h > styled.white.h * 1.25, `走行 half again as large as the rest (${styled.yellow.h} px tall, the rest ${styled.white.h})`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
