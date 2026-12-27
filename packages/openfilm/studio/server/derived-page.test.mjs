// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { firstPage } from './derived.mjs';

/** A PDF of one empty page, 200 by 280 points. */
function pdf() {
  const parts = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 280] >>'];
  let text = '%PDF-1.4\n';
  const at = parts.map((part, i) => { const from = text.length; text += `${i + 1} 0 obj\n${part}\nendobj\n`; return from; });
  const table = text.length;
  text += `xref\n0 4\n0000000000 65535 f \n${at.map((from) => `${String(from).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return text;
}

test('a PDF has a picture of its first page, and nothing else has one', async () => {
  const root = await mkdtemp(join(tmpdir(), 'of-page-'));
  try {
    await writeFile(join(root, 'script.pdf'), pdf());
    await writeFile(join(root, 'notes.txt'), 'Day one');
    await assert.rejects(firstPage(root, 'notes.txt'), { status: 404 });
    if (process.platform !== 'darwin') { await assert.rejects(firstPage(root, 'script.pdf'), { status: 404 }); return; }
    const picture = await firstPage(root, 'script.pdf');
    assert.equal(picture.toString('hex', 0, 8), '89504e470d0a1a0a');
    /* upright, as the page is */
    assert.equal(picture.readUInt32BE(20), 640);
    assert.ok(picture.readUInt32BE(16) < 640);
  } finally { await rm(root, { recursive: true, force: true }); }
});
