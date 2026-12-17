/*
 * The words an export folder that refused the export gets in the tray: Windows' own on Windows (a folder such as
 * C:\Users is for administrators), the Mac's settings on a Mac; each said in every language.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { destinationAccessKey } from './destination-access.ts';

test('a refused folder is told in Windows\' words on Windows, as before elsewhere', () => {
  assert.equal(destinationAccessKey('denied', 'Win32'), 'deniedWindows');
  assert.equal(destinationAccessKey('denied', 'MacIntel'), 'denied');
  assert.equal(destinationAccessKey('readOnly', 'Win32'), 'readOnly');
  assert.equal(destinationAccessKey('notDirectory', 'Win32'), 'notDirectory');
});

test('every language has the words for each refusal', () => {
  for (const lang of ['en', 'zh-CN', 'ja', 'ko', 'es']) {
    const words = JSON.parse(readFileSync(new URL(`../../i18n/${lang}.json`, import.meta.url), 'utf8'));
    const access = words.exportTray.destinationAccess;
    for (const key of ['denied', 'deniedWindows', 'readOnly', 'notDirectory']) {
      assert.equal(typeof access?.[key], 'string', `${lang}: ${key}`);
    }
    assert.doesNotMatch(access.deniedWindows, /macOS/, lang);
  }
});
