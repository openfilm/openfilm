import { test } from 'node:test';
import assert from 'node:assert/strict';

/** A dictionary as a system shows it: its module read afresh, with that system's `navigator.platform`. */
async function dictionaryOn(platform: string, file: string, name: string) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { platform }, configurable: true });
  try {
    return (await import(`../i18n/${file}?${platform}`))[name];
  } finally {
    if (before) Object.defineProperty(globalThis, 'navigator', before);
  }
}

/** A dictionary's words as a system shows them, but those that name the system's own trash as it is. */
async function wordsOn(platform: string, file: string, name: string): Promise<string> {
  /* the Recycle Bin's refusals (recycle.*) come only from a Windows server, whatever shows them: they name it as it is;
     so does a desktop chat's Delete (desktopNavigation.deleteBody): its files go to the system's own trash */
  const { recycle, desktopNavigation: { deleteBody, ...navigation }, ...words } = await dictionaryOn(platform, file, name);
  return JSON.stringify({ ...words, desktopNavigation: navigation });
}

test('OpenFilm’s recycle bin has one name on every system', async () => {
  for (const platform of ['Win32', 'MacIntel', 'Linux x86_64']) {
    const zh = await wordsOn(platform, 'zh-CN.ts', 'zhCN');
    assert.ok(zh.includes('移到回收站') && !zh.includes('废纸篓'), platform);
    const en = await wordsOn(platform, 'en.ts', 'en');
    assert.ok(en.includes('moves to the Recycle Bin') && !/trash/i.test(en), platform);
    assert.ok((await wordsOn(platform, 'ja.ts', 'ja')).includes('ごみ箱'), platform);
    assert.ok((await wordsOn(platform, 'es.ts', 'es')).includes('la Papelera de reciclaje'), platform);
  }
});

test('a desktop chat deleted goes to the system\'s own trash, and its words name it as that system does', async () => {
  const body = async (platform: string, file: string, name: string) => (await dictionaryOn(platform, file, name)).desktopNavigation.deleteBody as string;
  assert.match(await body('MacIntel', 'en.ts', 'en'), /the Trash/);
  assert.match(await body('Win32', 'en.ts', 'en'), /the Recycle Bin/);
  assert.match(await body('MacIntel', 'zh-CN.ts', 'zhCN'), /废纸篓/);
  assert.match(await body('Win32', 'zh-CN.ts', 'zhCN'), /回收站/);
});
