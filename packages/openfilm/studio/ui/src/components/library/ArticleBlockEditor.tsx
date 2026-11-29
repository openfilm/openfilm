/**
 * An article's blocks, written as Notion writes a page and read as they were written: one component for both, the
 * article editor's (library/ArticleWritePage) and the reading page's (library/ArticlePage, `editable` false), so what
 * the author sees is what the reader sees.
 *
 * It is BlockNote (ProseMirror) with Notion's ways: "/" for any block, typed to narrow it; a block's handle at its
 * left to drag it or open its menu (turn into, colour, duplicate, delete), "+" to add one; selected words get a bar
 * (bold, italic, underline, strike, code, link, colour, turn into); Markdown as it is typed (# heading, - list, 1.
 * list, [] to-do, > quote, ``` code, ---, **bold**, *italic*, `code`, ~~strike~~); Tab and Shift+Tab nest; pictures, clips and sounds dropped or pasted in;
 * Markdown and HTML pasted become blocks. In the app's language and shades. Loaded only when an article is written
 * or read (it is large).
 */
import * as React from 'react';
import { filterSuggestionItems } from '@blocknote/core';
import * as locales from '@blocknote/core/locales';
import { syntaxHighlighter } from '@blocknote/code-block';
import { SuggestionMenuController, useCreateBlockNote } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/mantine';
import '@blocknote/mantine/style.css';
import { useLanguage, useT } from '@/i18n';
import { useThemeChanges } from '@/lib/theme-changes';
import type { DocBlock } from '@/lib/article-doc';
import { articleSchema, slashItems, withKnownLanguages, type ArticleEditor } from './article-blocks';
import { inlineMarkdown } from './article-marks';
import styles from './ArticleBlockEditor.module.css';

const DICTIONARY: Record<string, locales.Dictionary> = { en: locales.en, 'zh-CN': locales.zh, ja: locales.ja, ko: locales.ko, es: locales.es };

export interface ArticleBlockEditorProps {
  /** the blocks it opens with (read once, as it mounts) */
  initial: readonly DocBlock[] | null;
  editable: boolean;
  /** the blocks as they are now, after every change */
  onChange?: (blocks: DocBlock[]) => void;
  /** a picture, clip or sound put in: → what the document names it by */
  uploadFile?: (file: File) => Promise<string>;
  /** what the document names a medium by → where it is shown from now */
  resolveFileUrl?: (url: string) => Promise<string>;
  /** the editor itself, for importing into it */
  onEditor?: (editor: ArticleEditor) => void;
}

export default function ArticleBlockEditor({ initial, editable, onChange, uploadFile, resolveFileUrl, onEditor }: ArticleBlockEditorProps) {
  const t = useT();
  const language = useLanguage();
  useThemeChanges();
  const theme = typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  const base = DICTIONARY[language] ?? locales.en;
  const editor = useCreateBlockNote({
    schema: articleSchema,
    ...(initial?.length ? { initialContent: withKnownLanguages(initial) as never } : {}),
    dictionary: { ...base, placeholders: { ...base.placeholders, emptyDocument: t('articleEditor.placeholder'), default: t('articleEditor.placeholderLine') } },
    ...(uploadFile ? { uploadFile } : {}),
    ...(resolveFileUrl ? { resolveFileUrl } : {}),
    tables: { splitCells: true, cellBackgroundColor: true, cellTextColor: true, headers: true },
    /* code coloured as it is written and read; **bold**, *italic*, `code`, ~~strike~~ as they are typed */
    extensions: [syntaxHighlighter, inlineMarkdown],
    trailingBlock: editable,
  }, [language]);
  React.useEffect(() => { onEditor?.(editor); }, [editor, onEditor]);
  return (
    <BlockNoteView editor={editor} editable={editable} theme={theme} slashMenu={false} className={styles.editor} data-article-blocks={editable ? 'edit' : 'read'}
      onChange={() => onChange?.(editor.document as unknown as DocBlock[])}>
      <SuggestionMenuController triggerCharacter="/" getItems={async (query) => filterSuggestionItems(slashItems(editor, t), query)} />
    </BlockNoteView>
  );
}
