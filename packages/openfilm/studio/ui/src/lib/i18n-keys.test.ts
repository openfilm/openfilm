import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mediaFormats } from '../components/library/media-pack-files.ts';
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

test('media pack filters, the format guide and counts have labels in every language', () => {
  for (const type of ['all', ...mediaFormats.map(format => format.type)] as const) {
    const key = `filter_${type}` as const;
    for (const [language, words] of Object.entries({ en, zhCN, ja, ko, es })) {
      assert.ok(words.media[key]?.trim(), `${language}: media.${key}`);
    }
  }
});

/* a share's problem is looked up by its code through a table (CommunityShare's PROBLEM, FILM_PROBLEM and REFUSALS), which
   the test above cannot read; one a language leaves out is said in English, as a film's render out of memory was in Chinese */
test('every share problem said by its code is a phrase in each language', () => {
  const file = readFileSync(join(src, 'components/library/CommunityShare.tsx'), 'utf8');
  const body = (pattern: RegExp) => pattern.exec(file)?.[1] ?? '';
  const named = (table: string) => [...table.matchAll(/:\s*'(\w+)'/g)].map(([, key]) => key);
  const problem = body(/export const PROBLEM\b[^=]*= \{([^}]*)\}/);
  const saidFirst = new Set([...problem.matchAll(/(?:^|,)\s*'?([\w-]+)'?\s*:/g)].map(([, code]) => code));
  const refusals = [...body(/const REFUSALS = new Set\(\[([^\]]*)\]\)/).matchAll(/'([\w-]+)'/g)].map(([, code]) => code);
  const phrases = {
    PROBLEM: named(problem),
    FILM_PROBLEM: named(body(/export const FILM_PROBLEM\b[^=]*= \{([^}]*)\}/)),
    /* a refusal PROBLEM does not say first is said as shareError_<its code> */
    REFUSALS: refusals.filter((code) => !saidFirst.has(code)).map((code) => `shareError_${code.replace('-', '_')}`),
  };
  const missing: string[] = [];
  for (const [table, keys] of Object.entries(phrases)) {
    assert.ok(keys.length, `CommunityShare.tsx's ${table} read`);
    for (const key of keys) {
      for (const [language, words] of Object.entries({ en, zhCN, ja, ko, es })) {
        if (typeof (words.assetDrawer as Record<string, unknown> | undefined)?.[key] !== 'string') missing.push(`${language}: ${table} ${key}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});
