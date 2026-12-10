import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { failedUpdate, lastInstallResult, readInstallResult } from './install-log.mjs';

/* as build/installer.nsh OpenFilmLogLine writes them: the time, the installer's version, two spaces apart */
const LOG = [
  '2026-12-01 09:00:00  0.5.3  install into E:\\Apps\\OpenFilm',
  '2026-12-01 09:00:30  0.5.3  result ok',
  '2026-12-05 10:00:00  0.5.4  update into E:\\Apps\\OpenFilm',
  '2026-12-05 10:00:40  0.5.4  could not rename E:\\Apps\\OpenFilm\\resources',
  '2026-12-05 10:00:41  0.5.4  put back the version that was installed',
  '2026-12-05 10:00:41  0.5.4  result failed busy E:\\Apps\\OpenFilm\\resources\\runtime\\node',
  '',
].join('\r\n');

test('the last result in the installer\'s log is the one read, with why it failed', () => {
  assert.deepEqual(lastInstallResult(LOG), { at: '2026-12-05 10:00:41', version: '0.5.4', ok: false, reason: 'busy' });
  assert.deepEqual(lastInstallResult(`${LOG}2026-12-05 11:00:00  0.5.4  result ok\r\n`), { at: '2026-12-05 11:00:00', version: '0.5.4', ok: true, reason: null });
  /* an installation still under way, or stopped where nothing could write its result, has none yet: the earlier one stands */
  assert.equal(lastInstallResult(`${LOG}2026-12-05 12:00:00  0.5.5  update into E:\\Apps\\OpenFilm\r\n`)?.version, '0.5.4');
  assert.equal(lastInstallResult(''), null);
  assert.equal(lastInstallResult('something else entirely'), null);
  /* before ten in the morning 0.5.4's installer wrote the hour with one digit */
  assert.deepEqual(lastInstallResult(`${LOG}2026-12-08 9:05:00  0.5.4  result ok\r\n`), { at: '2026-12-08 9:05:00', version: '0.5.4', ok: true, reason: null });
});

test('the log is read as the installer writes it, UTF-16 with a byte order mark, and a missing one is no result', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'of-install-log-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  assert.equal(readInstallResult(dataDir), null);
  await mkdir(join(dataDir, 'logs'));
  /* a folder name in Chinese, as a person's may be */
  const text = LOG.replace(/E:\\Apps/g, 'E:\\软件');
  await writeFile(join(dataDir, 'logs', 'install.log'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
  assert.deepEqual(readInstallResult(dataDir), { at: '2026-12-05 10:00:41', version: '0.5.4', ok: false, reason: 'busy' });
  await writeFile(join(dataDir, 'logs', 'install.log'), text);
  assert.equal(readInstallResult(dataDir)?.reason, 'busy');
});

test('only a failed update to a newer version than the one running counts as an update that did not install', () => {
  const failed = lastInstallResult(LOG);
  assert.equal(failedUpdate(failed, '0.5.3'), '0.5.4');
  /* it installed after all (a later run), or this is that version, or the log is of an older installer */
  assert.equal(failedUpdate(failed, '0.5.4'), null);
  assert.equal(failedUpdate(failed, '0.6.0'), null);
  assert.equal(failedUpdate({ ...failed, ok: true, reason: null }, '0.5.3'), null);
  assert.equal(failedUpdate(null, '0.5.3'), null);
});
