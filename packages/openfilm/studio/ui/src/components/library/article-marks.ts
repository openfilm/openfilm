/**
 * Marks as Notion takes them while words are typed: **bold**, *italic*, `code` and ~~strike~~ become the mark as the
 * closing sign is typed (BlockNote reads them only when Markdown is pasted). Not inside code, nor where the block
 * takes no marks.
 */
import { createExtension } from '@blocknote/core';
import { InputRule, inputRules } from '@tiptap/pm/inputrules';

/* each sign, the words between it (no space just inside), and the mark it makes; a sign doubled is not its half */
const RULES = [
  { find: /(?:^|[^*])(\*\*([^*\s](?:[^*]*[^*\s])?)\*\*)$/, mark: 'bold' },
  { find: /(?:^|[^*])(\*([^*\s](?:[^*]*[^*\s])?)\*)$/, mark: 'italic' },
  { find: /(?:^|[^`])(`([^`\s](?:[^`]*[^`\s])?)`)$/, mark: 'code' },
  { find: /(?:^|[^~])(~~([^~\s](?:[^~]*[^~\s])?)~~)$/, mark: 'strike' },
] as const;

const rules = RULES.map(({ find, mark }) => new InputRule(find, (state, match, start, end) => {
  const type = state.schema.marks[mark];
  const full = match[1], words = match[2];
  if (!type || !full || !words) return null;
  /* the signs and words already written (the last sign is being typed) */
  const from = start + (match[0].length - full.length);
  const $from = state.doc.resolve(from);
  if ($from.parent.type.spec.code || !$from.parent.type.allowsMarkType(type)) return null;
  const code = state.schema.marks.code;
  if (code && state.doc.rangeHasMark(from, end, code)) return null;
  const tr = state.tr.replaceWith(from, end, state.schema.text(words, [...$from.marks(), type.create()]));
  /* what is typed next is not in the mark */
  tr.removeStoredMark(type);
  return tr;
}));

export const inlineMarkdown = createExtension({ key: 'inlineMarkdown', prosemirrorPlugins: [inputRules({ rules })] });
