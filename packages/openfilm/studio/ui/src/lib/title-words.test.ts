import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

type Lines = { own?: number; clear?: number[] } & Record<string, unknown>;
const titles = JSON.parse(readFileSync(new URL('./title-words.json', import.meta.url), 'utf8')) as Record<string, Lines>;

test('every title says in each language what it says in the others: line for line, none left empty', () => {
  assert.equal(Object.keys(titles).length, 75);
  for (const [title, lines] of Object.entries(titles)) {
    const many = (lines['zh-CN'] as string[]).length;
    for (const lang of ['zh-CN', 'es', 'ja', 'ko']) {
      const said = lines[lang] as string[];
      assert.equal(said?.length, many, `${title} ${lang}`);
      assert.ok(said.every((line) => typeof line === 'string' && line.trim()), `${title} ${lang}`);
    }
    /* English is what its page has */
    assert.deepEqual(Object.keys(lines).filter((key) => !['own', 'clear', 'zh-CN', 'es', 'ja', 'ko'].includes(key)), [], title);
    if (lines.own !== undefined) assert.ok(lines.own >= 0 && lines.own < many, title);
    for (const line of lines.clear ?? []) assert.ok(line !== lines.own && line >= 0 && line < many, title);
  }
});
