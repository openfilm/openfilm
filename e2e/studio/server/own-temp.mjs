/**
 * A temporary folder of a test file's own, gone once its process ends: importing this is enough, as every tmpdir() after
 * it is inside. For the tests of the version history, which write footage of many megabytes.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const own = mkdtempSync(join(tmpdir(), 'of-tests-'));
/* where each system says it is, for the processes a test starts too */
for (const name of ['TMPDIR', 'TEMP', 'TMP']) process.env[name] = own;
/* at the very end: what a test started may still write after its last assertion */
process.once('exit', () => { try { rmSync(own, { recursive: true, force: true, maxRetries: 5 }); } catch { /* held by another program: left, as it would have been */ } });
