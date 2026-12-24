import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARTICLE_VIDEO_BYTES, oversizedArticleVideo, articleSlug, docToMarkdown, headingsOf, mediaOf, plainText, withMedia, type DocBlock } from './article-doc.ts';

test('article video size is checked before transfer, including clips without a MIME type', () => {
  const file = { name: 'movie.MOV', size: 200 * 1024 ** 2, type: '' };
  assert.equal(oversizedArticleVideo(file), false);
  assert.equal(oversizedArticleVideo({ ...file, size: file.size + 1 }), true);
  assert.equal(oversizedArticleVideo({ name: 'clip', type: 'video/mp4', size: ARTICLE_VIDEO_BYTES + 1 }), true);
  assert.equal(oversizedArticleVideo({ name: 'a.wav', type: 'audio/wav', size: ARTICLE_VIDEO_BYTES + 1 }), false);
});

const SHA = 'a'.repeat(64);
const text = (t: string, styles: Record<string, unknown> = {}) => ({ type: 'text', text: t, styles });
const DOC: DocBlock[] = [
  { id: 'h1', type: 'heading', props: { level: 1 }, content: [text('Shoot the rain')] },
  { type: 'paragraph', content: [text('Light it '), text('from behind', { bold: true }), text(', see '), { type: 'link', href: 'https://openfilm.dev/docs/', content: [text('the docs')] }, text(' <now>.')] },
  { type: 'bulletListItem', content: [text('one')], children: [{ type: 'bulletListItem', content: [text('nested')] }] },
  { type: 'numberedListItem', content: [text('first')] },
  { type: 'numberedListItem', content: [text('second')] },
  { type: 'checkListItem', props: { checked: true }, content: [text('done')] },
  { type: 'image', props: { url: `pictures/${SHA}.jpg`, caption: 'The street' } },
  { type: 'video', props: { url: `pictures/${SHA}.mp4` } },
  { type: 'codeBlock', props: { language: 'bash' }, content: [text('npx openfilm render')] },
  { type: 'callout', props: { tone: 'tip' }, content: [text('Backlight it.')] },
  { type: 'prompt', content: [text('Make it rain.')] },
  { type: 'film', props: { film: 'mira.rain-night', title: 'Rain night' } },
  { type: 'compare', props: { before: `pictures/${'b'.repeat(64)}.jpg`, after: `pictures/${'c'.repeat(64)}.jpg`, beforeLabel: 'Flat', afterLabel: 'Graded' } },
  { type: 'table', content: { type: 'tableContent', rows: [{ cells: [[text('Model')], [text('Cost')]] }, { cells: [[text('Seedance')], [text('2')]] }] } },
  { type: 'divider' },
];

test('an article\'s blocks as Markdown: no HTML, its media named by their paths, OpenFilm\'s cards as articles wrote them', () => {
  const md = docToMarkdown(DOC);
  assert.ok(!/<\s*[a-z!/]/i.test(md.replace(/```[\s\S]*?```|`[^`\n]*`/g, '')), md);
  for (const part of [
    '## Shoot the rain', 'Light it **from behind**, see [the docs](https://openfilm.dev/docs/) &lt;now>.', '- one\n\n  - nested', '1. first\n\n2. second', '- [x] done',
    `![The street](pictures/${SHA}.jpg)`, `![](pictures/${SHA}.mp4)`, '```bash\nnpx openfilm render\n```', '> [!TIP]\n> Backlight it.', '```prompt\nMake it rain.\n```',
    '[Rain night](https://openfilm.dev/films/mira/rain-night)', '| Model | Cost |\n| --- | --- |\n| Seedance | 2 |', '---',
  ]) assert.ok(md.includes(part), `${part}\n--- in ---\n${md}`);
});

test('its media, renamed; its words; its sections; a name for it', () => {
  assert.deepEqual(mediaOf(DOC), [`pictures/${SHA}.jpg`, `pictures/${SHA}.mp4`, `pictures/${'b'.repeat(64)}.jpg`, `pictures/${'c'.repeat(64)}.jpg`]);
  assert.deepEqual(mediaOf(withMedia(DOC, (u) => u.replace('pictures/', 'blob:'))).every((u) => u.startsWith('blob:')), true);
  assert.match(plainText(DOC), /Shoot the rain\nLight it from behind/);
  assert.deepEqual(headingsOf(DOC), [{ id: 'h1', text: 'Shoot the rain', level: 1 }]);
  assert.match(articleSlug('Shoot the rain, then cut'), /^shoot-the-rain-then-cut-[a-z0-9]{1,5}$/);
  assert.match(articleSlug('用画布搭分镜'), /^article-[a-z0-9]{1,5}$/);
});
