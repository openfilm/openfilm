import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPreferences, writePreferences } from './chat-ipc.mjs';
import { LANGUAGES } from './i18n/language.mjs';
import { TRAY_WORDS } from './i18n/tray.mjs';
import { closeAnswer, closeQuestion, closesToTray, trayMenuTemplate, trayWords } from './tray.mjs';

test('× puts the window in the notification area on Windows only, unless turned off', () => {
  assert.equal(closesToTray('win32', {}), true, 'on before anything is kept');
  assert.equal(closesToTray('win32', { tray: true }), true);
  assert.equal(closesToTray('win32', { tray: false }), false);
  assert.equal(closesToTray('darwin', { tray: true }), false, 'a Mac keeps its window in the Dock');
  assert.equal(closesToTray('linux', {}), false);
});

test('the choice is kept with the app\'s preferences, and saying it once is the app\'s own', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-tray-prefs-'));
  assert.equal(readPreferences(dir).tray, true);
  assert.equal(readPreferences(dir).trayTold, false);
  writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ notify: true }));
  assert.equal(readPreferences(dir).tray, true, 'older preferences have no choice: on');
  writePreferences(dir, { trayTold: true });
  writePreferences(dir, { tray: false });
  const kept = JSON.parse(readFileSync(join(dir, 'preferences.json'), 'utf8'));
  assert.deepEqual([kept.tray, kept.trayTold, kept.notify], [false, true, true], 'each write keeps the others');
});

test('its menu and its notice are in each of the app\'s languages, with the app\'s name', () => {
  const keys = Object.keys(TRAY_WORDS.en).sort();
  for (const language of LANGUAGES) {
    assert.deepEqual(Object.keys(TRAY_WORDS[language] ?? {}).sort(), keys, language);
    const words = trayWords(language, 'OpenFilm Dev');
    for (const text of Object.values(words)) assert.ok(!text.includes('{name}'), `${language}: ${text}`);
    assert.ok(words.quit.includes('OpenFilm Dev'));
  }
  assert.equal(trayWords('fr', 'OpenFilm').open, 'Open OpenFilm', 'any other language: English');
  const done = [];
  const menu = trayMenuTemplate(trayWords('zh-CN', 'OpenFilm'), { show: () => done.push('show'), quit: () => done.push('quit') });
  assert.deepEqual(menu.map((item) => item.label ?? item.type), ['打开 OpenFilm', 'separator', '退出 OpenFilm']);
  menu[0].click();
  menu[2].click();
  assert.deepEqual(done, ['show', 'quit']);
});

test('× asks until the person says for good: kept running, quit, or cancelled; Settings saying it asks no more', () => {
  const question = closeQuestion(trayWords('zh-CN', 'OpenFilm'));
  assert.deepEqual(question.buttons, ['在后台运行', '退出 OpenFilm', '取消']);
  assert.deepEqual([question.defaultId, question.cancelId, question.checkboxChecked], [0, 2, true]);
  assert.ok(question.detail.includes('Ctrl+Q'));
  assert.deepEqual(closeAnswer({ response: 0, checkboxChecked: true }), { choice: 'tray', keep: { tray: true, closeAsked: true, trayTold: true } });
  assert.deepEqual(closeAnswer({ response: 1, checkboxChecked: true }), { choice: 'quit', keep: { tray: false, closeAsked: true, trayTold: true } });
  assert.deepEqual(closeAnswer({ response: 1, checkboxChecked: false }), { choice: 'quit', keep: null }, 'asked again next time');
  assert.deepEqual(closeAnswer({ response: 2, checkboxChecked: true }), { choice: 'stay', keep: null });
  const dir = mkdtempSync(join(tmpdir(), 'of-close-prefs-'));
  assert.equal(readPreferences(dir).closeAsked, false);
  writePreferences(dir, { tray: false, closeAsked: true });
  writePreferences(dir, { notify: true });
  assert.deepEqual([readPreferences(dir).tray, readPreferences(dir).closeAsked], [false, true], 'kept with the rest');
});
