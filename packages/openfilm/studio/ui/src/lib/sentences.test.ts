import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sentencesOf } from './sentences.ts';

test('a text in its sentences: names with dots, what is quoted and versions stay whole, in each language', () => {
  assert.deepEqual(sentencesOf('Connect and sign in once in your browser, then just ask in the chat, for example "Share this in Frame.io?". Videos go up to 100 MB each. The agent asks you first.', 'en'),
    ['Connect and sign in once in your browser, then just ask in the chat, for example "Share this in Frame.io?".', 'Videos go up to 100 MB each.', 'The agent asks you first.']);
  assert.deepEqual(sentencesOf('这台电脑上要有剪映 11.9.1 或更新的版本。点一次「连接」，之后在对话里直接说，比如「谁还没批这条视频？」。它会先问你。', 'zh-CN'),
    ['这台电脑上要有剪映 11.9.1 或更新的版本。', '点一次「连接」，之后在对话里直接说，比如「谁还没批这条视频？」。', '它会先问你。']);
  /* a name in lower case that a later sentence starts with stays so; the first starts as a sentence does */
  assert.deepEqual(sentencesOf('一度「接続」します。monday.com の中を変える前には確認されます。', 'ja'), ['一度「接続」します。', 'monday.com の中を変える前には確認されます。']);
  assert.deepEqual(sentencesOf('conecta e inicia sesión una vez. El agente te pregunta antes.', 'es'), ['Conecta e inicia sesión una vez.', 'El agente te pregunta antes.']);
  assert.deepEqual(sentencesOf('', 'en'), []);
});
