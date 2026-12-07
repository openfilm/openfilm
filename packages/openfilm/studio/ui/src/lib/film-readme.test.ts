import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRichReadme, joinReadme, readmeFromIndex, splitReadme } from './film-readme.ts';

test('the article a 说明 goes with is its last paragraph that is only a link to a post', () => {
  const text = '# 片名\n\n怎么做的。\n\n[制作过程](https://openfilm.dev/tutorials/river/making-of)\n';
  assert.deepEqual(splitReadme(text), {
    body: '# 片名\n\n怎么做的。',
    post: { owner: 'river', name: 'making-of', title: '制作过程', href: 'https://openfilm.dev/tutorials/river/making-of' },
  });
  /* a link inside a sentence, or to anything but a post, is the 说明's own */
  assert.equal(splitReadme('看[这篇](https://openfilm.dev/tutorials/river/a)。').post, null);
  assert.equal(splitReadme('[站点](https://openfilm.dev/films/river/a)').post, null);
  assert.deepEqual(splitReadme('只有字'), { body: '只有字', post: null });
});

test('written back, the article goes at the end, and the 说明 empty of both is empty', () => {
  const post = { title: '制作过程', href: 'https://openfilm.dev/tutorials/river/making-of' };
  assert.equal(joinReadme('怎么做的。', post), '怎么做的。\n\n[制作过程](https://openfilm.dev/tutorials/river/making-of)\n');
  assert.equal(joinReadme('', post), '[制作过程](https://openfilm.dev/tutorials/river/making-of)\n');
  assert.equal(joinReadme('  ', null), '');
  /* brackets in a title would end the link early */
  assert.equal(joinReadme('', { ...post, title: '[新] 过程' }), '[新  过程](https://openfilm.dev/tutorials/river/making-of)\n');
  const { body, post: back } = splitReadme(joinReadme('a\n\nb', post));
  assert.equal(body, 'a\n\nb');
  assert.equal(back?.name, 'making-of');
});

test('pictures, headings, lists, tables, code and HTML make a 说明 one for the large editor', () => {
  for (const rich of ['# 标题', '![](a.png)', '- 一\n- 二', '1. 一', '```\ncode\n```', '| a | b |', '> 引', '<video src="a.mp4">']) assert.equal(isRichReadme(rich), true, rich);
  for (const plain of ['一句话。', '两段。\n\n第二段，**粗**也行。', '价格 - 不贵']) assert.equal(isRichReadme(plain), false, plain);
});

test('the index\'s 说明 is shown at once unless it was written in the person\'s language too (then that one is read)', () => {
  const preview = { text: '# Rain\n\nOn a window.', whole: true, languages: ['ja', 'zh-TW'] };
  assert.equal(readmeFromIndex(preview, null), preview);
  assert.equal(readmeFromIndex(preview, 'en'), preview);
  assert.equal(readmeFromIndex(preview, 'ja'), undefined);
  /* the same language anywhere, as Studio picks one */
  assert.equal(readmeFromIndex(preview, 'zh-CN'), undefined);
  assert.equal(readmeFromIndex({ text: 'x', whole: false }, 'zh-CN')?.whole, false);
  assert.equal(readmeFromIndex(undefined, 'en'), undefined);
  assert.equal(readmeFromIndex({ text: '  ', whole: true }, 'en'), undefined);
});
