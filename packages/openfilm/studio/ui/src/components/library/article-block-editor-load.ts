/**
 * The article editor (library/ArticleBlockEditor), fetched once for everyone who needs it: a post read ahead as the
 * pointer rests on it (library/ArticlesPage), a post read (library/ArticlePage), an article or a film's README written.
 *
 * One import, waited on by all: the build fetches the editor's stylesheet before its module only for the first import
 * of it, and lets a second one through at once. A post opened while it was still being read ahead was then drawn by an
 * editor with no stylesheet yet, its words out past the column (none of its 54 each side), and drew in as it came
 * (River, 2026-12-20: the first post opened flashes its words very wide, then they draw in).
 */
import * as React from 'react';

type EditorModule = typeof import('./ArticleBlockEditor');

let loading: Promise<EditorModule> | null = null;

/** The editor's module, with its stylesheet in; fetched again after one that failed. */
export function loadArticleBlockEditor(): Promise<EditorModule> {
  loading ??= import('./ArticleBlockEditor').catch((e: unknown) => { loading = null; throw e; });
  return loading;
}

/** The editor as a lazy component, drawn once its module and stylesheet are both in. */
export const ArticleBlockEditor = React.lazy(loadArticleBlockEditor);
