import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { en } from '../i18n/en.ts';
import { es } from '../i18n/es.ts';
import { ja } from '../i18n/ja.ts';
import { ko } from '../i18n/ko.ts';
import { zhCN } from '../i18n/zh-CN.ts';

const src = fileURLToPath(new URL('..', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const at = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'i18n' ? [] : sources(at);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts') ? [at] : [];
  });
}

const phrase = (path: string) => path.split('.').reduce<unknown>((at, key) => (at && typeof at === 'object' ? (at as Record<string, unknown>)[key] : undefined), en);

/* a path in no table comes back as itself (i18n/index.ts), so a typo would show on screen as `timeline.menuDelete` */
test('every path the UI looks up by name is a phrase in English', () => {
  const missing: string[] = [];
  for (const file of sources(src)) {
    /* t('a.b'), and each branch of t(x ? 'a.b' : 'c.d') */
    for (const [, args] of readFileSync(file, 'utf8').matchAll(/\bt\(([^()]*)\)/g)) {
      for (const [, path] of args.matchAll(/(?:^|[?:])\s*['"]([a-zA-Z]\w*(?:\.\w+)+)['"]/g)) {
        if (!path.startsWith('plugin.') && typeof phrase(path) !== 'string') missing.push(`${relative(src, file)}: ${path}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

/* a share's problem is looked up by its code through a table (CommunityShare's PROBLEM and FILM_PROBLEM), which the test
   above cannot read; one a language leaves out is said in English, as a film's render out of memory was in Chinese */
test('every share problem said by its code is a phrase in each language', () => {
  const file = readFileSync(join(src, 'components/library/CommunityShare.tsx'), 'utf8');
  const missing: string[] = [];
  for (const name of ['PROBLEM', 'FILM_PROBLEM']) {
    const table = new RegExp(`export const ${name}\\b[^=]*= \\{([^}]*)\\}`).exec(file)?.[1] ?? '';
    const keys = [...table.matchAll(/:\s*'(\w+)'/g)].map(([, key]) => key);
    assert.ok(keys.length, `CommunityShare.tsx's ${name} read`);
    for (const key of keys) {
      for (const [language, words] of Object.entries({ en, zhCN, ja, ko, es })) {
        if (typeof (words.assetDrawer as Record<string, unknown> | undefined)?.[key] !== 'string') missing.push(`${language}: ${name} ${key}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});
