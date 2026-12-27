import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { filmHtml } from '../lib/film-doc.mjs';
import { changeProjectFilm, lastGoodInfo, readProjectFilm, restoreLastGoodFilm, revOf, settleProjectFilm } from './film.mjs';
import { validateTextFile } from '../server.mjs';
const GOOD = filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'v1', src: 'assets/a.mp4', time: [0, 5] }] }] });
const BROKEN = [
  '<!doctype html>',
  '<html>',
  '<body>',
  '<section>',
  '  <clip src="assets/a.mp4" id="bad"></clip>',
  '</section>',
  '</body>',
  '</html>',
].join('\n');

test('validateTextFile checks film.html and timelines/*/film.html only, requiring UTF-8 text that parses as a film', () => {
  assert.equal(validateTextFile('film.html', GOOD), null);
  assert.equal(validateTextFile('timelines/T/film.html', GOOD), null);
  assert.equal(validateTextFile('title.html', '<div>page</div>'), null, 'ordinary page HTML is not a film');
  assert.equal(validateTextFile('.openfilm/cache/backup/film.html', 'scratch'), null, 'Studio cache files are not checked');

  const bad = validateTextFile('timelines/T/film.html', BROKEN);
  assert.equal(bad?.status, 422);
  assert.match(bad.message, /film\.html:5:/);
  assert.equal(validateTextFile('film.html', '').status, 422, 'empty text is refused');
  assert.equal(validateTextFile('film.html', '   \n').status, 422, 'whitespace only is refused');
  assert.equal(validateTextFile('film.html', GOOD + '\u0000').status, 422, 'NUL bytes (UTF-16 read as UTF-8) refused');
  assert.equal(validateTextFile('film.html', GOOD, { bytewise: true })?.status, 415, 'non-UTF-8 bytes refused');
});
test('an unreadable film.html is written to studio.log output and problems.jsonl once per broken revision', (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-film-log-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const home = join(scratch, 'home');
  const root = join(scratch, 'Project');
  mkdirSync(root, { recursive: true });
  const filmPath = join(root, 'film.html');
  writeFileSync(filmPath, BROKEN);

  const filmModule = pathToFileURL(resolve(fileURLToPath(new URL('./film.mjs', import.meta.url)))).href;
  const code = [
    `import { readProjectFilm } from ${JSON.stringify(filmModule)};`,
    `const root = ${JSON.stringify(root)};`,
    'await readProjectFilm(root);',
    'await readProjectFilm(root);', // same rev: not logged twice
    `const fs = await import('node:fs');`,
    `fs.writeFileSync(root + '/film.html', fs.readFileSync(root + '/film.html', 'utf8').replace('id="bad"', 'id="bad2"'));`,
    'await readProjectFilm(root);', // a second broken rev: logged once more
  ].join('\n');
  const scriptPath = join(scratch, 'read.mjs');
  writeFileSync(scriptPath, code);
  /* like studio/client.mjs and T4: child stdout+stderr redirected straight into home/logs/studio.log */
  const studioLog = join(home, 'logs', 'studio.log');
  mkdirSync(join(home, 'logs'), { recursive: true });
  const fd = openSync(studioLog, 'a');
  try {
    const r = spawnSync(process.execPath, [scriptPath], {
      env: { ...process.env, OPENFILM_HOME: home },
      stdio: ['ignore', fd, fd],
    });
    assert.equal(r.status, 0);
  } finally { closeSync(fd); }

  const logText = readFileSync(studioLog, 'utf8');
  const logLines = logText.split('\n').filter((l) => l.includes('film unreadable:'));
  assert.equal(logLines.length, 2, `each broken revision written once, never double-written: ${logText}`);
  assert.ok(logLines.every((l) => l.startsWith('film unreadable:')), `no self-prepended extra ISO timestamp: ${logLines}`);
  assert.match(logLines[0], /film\.html:5:/);
  assert.ok(logLines[0].includes(root));

  const problems = readFileSync(join(home, 'logs', 'problems.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const filmProblems = problems.filter((p) => p.area === 'studio' && p.step === 'film.html');
  assert.equal(filmProblems.length, 2, 'problems.jsonl gets one entry per broken revision');
  assert.ok(filmProblems.every((p) => p.project === root && p.what.includes('film.html:5:')));
});

test('the last readable version is cached and restored over a broken file only, syncing ledgers; broken files are never overwritten', async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-film-restore-'));
  const prevHome = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = join(scratch, 'home');
  t.after(() => { if (prevHome === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = prevHome; rmSync(scratch, { recursive: true, force: true }); });
  const root = join(scratch, 'Proj');
  mkdirSync(root, { recursive: true });
  const filmPath = join(root, 'film.html');
  writeFileSync(filmPath, GOOD);

  assert.equal(await restoreLastGoodFilm(root), null, 'nothing to restore before any good read');
  const first = await readProjectFilm(root);
  assert.ok(first.doc);
  for (let i = 0; i < 40 && !existsSync(join(root, '.openfilm', 'cache', 'film-last-good.json')); i++) {
    await new Promise((done) => setTimeout(done, 50));
  }
  const snapFile = join(root, '.openfilm', 'cache', 'film-last-good.json');
  assert.ok(existsSync(snapFile), 'good read saved its snapshot');

  // A redundant image end tag must not hide other errors or let the broken edit replace the snapshot (#887).
  const still = '<img id="still" src="still.png#t=0,1"></img>';
  assert.equal(validateTextFile('film.html', `<section>${still}</section>`), null);
  const mixed = `<section>${still}\n<audio src="bed.wav" reverse></audio>\n<video src="a.mp4" style="scale: 2"></video></section>`;
  const refused = validateTextFile('film.html', mixed);
  assert.equal(refused.status, 422);
  assert.match(refused.message, /film\.html:2: .*reverse applies/);
  assert.match(refused.message, /film\.html:3: .*scale would move/);
  writeFileSync(filmPath, mixed);
  await settleProjectFilm(root, { stable: true });
  assert.equal(readFileSync(filmPath, 'utf8'), mixed);
  assert.equal((await lastGoodInfo(root)).rev, first.rev);

  writeFileSync(filmPath, BROKEN);
  await settleProjectFilm(root, { stable: true });
  assert.equal(readFileSync(filmPath, 'utf8'), BROKEN, 'settle never writes over broken film.html');
  await assert.rejects(changeProjectFilm(root, (value) => ({ value })), /cannot|clip|track|film/i);
  assert.equal(readFileSync(filmPath, 'utf8'), BROKEN, 'changeProjectFilm never writes over broken film.html');

  const restored = await restoreLastGoodFilm(root);
  assert.ok(restored?.doc, 'restore returns a readable film');
  assert.equal(restored.rev, first.rev);
  assert.equal(readFileSync(filmPath, 'utf8'), GOOD, 'disk bytes are the previous good text again');
  assert.equal((await lastGoodInfo(root)).rev, first.rev);

  // Restore is refused on a healthy file.
  await assert.rejects(restoreLastGoodFilm(root), (e) => e.kind === 'conflict');
  assert.equal(readFileSync(filmPath, 'utf8'), GOOD);

  // Broken backups are never written over film.html.
  writeFileSync(filmPath, BROKEN);
  writeFileSync(snapFile, '{ not valid json');
  assert.equal(await restoreLastGoodFilm(root), null, 'corrupt JSON snapshot treated as none (route answers 404, not 500)');
  writeFileSync(snapFile, JSON.stringify({ rev: 'wrong-hash', savedAt: 1, text: GOOD }));
  assert.equal(await restoreLastGoodFilm(root), null, 'rev/text mismatch refused as null');
  writeFileSync(snapFile, JSON.stringify({ rev: revOf(BROKEN), savedAt: 1, text: BROKEN }));
  await assert.rejects(restoreLastGoodFilm(root), /cannot be read/);
  assert.equal(readFileSync(filmPath, 'utf8'), BROKEN, 'target bytes untouched in all refused cases');
});
