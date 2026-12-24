// Isolate the packet-count step of resuming a render. No browser or GPU.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { framesIn } from '../lib/direct.mjs';
import { checkedParts } from '../lib/render-resume.mjs';

const dir = mkdtempSync(join(tmpdir(), 'film-checkpoints-'));
try {
  const files = Array.from({ length: 16 }, (_, i) => join(dir, i + '.mp4'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=3',
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', files[0]]);
  for (const file of files.slice(1)) copyFileSync(files[0], file);
  for (const lanes of [1, 3, 3, 1, 1, 3]) {
    const start = performance.now();
    let filesChecked = 0;
    for (const { chunk, result } of await checkedParts(files, lanes, file => framesIn(file))) {
      assert.equal(chunk, files[filesChecked++]);
      assert.equal(result, 90);
    }
    assert.equal(filesChecked, files.length);
    console.log(JSON.stringify({ lanes, filesChecked, ms: Math.round(performance.now() - start) }));
  }
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
