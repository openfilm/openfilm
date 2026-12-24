/**
 * A film's page in the Community (`example:<id>`, lib/plugins-window `openExample`), drawn by library/FilmPage: what is
 * done with it here. 做同款: the film got into a new project of one's own (as the Community's films are got: from its
 * repository, or from OpenFilm's service for one shared from OpenFilm), which then opens. Over a project (one is
 * open): it, or a chapter of it, pointed at in its chat for the agent to follow; how it was made asked there; a board a
 * plugin kept of it taken into the project. The films are the Community's alone: no other window has pages of them.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { chat } from '@/studio';
import { commandTo } from '@/studio/hub';
import { usePluginsOf } from '@/lib/project-plugins';
import { openProject } from '@/lib/navigate';
import { closePlugins, showPluginsLine } from '@/lib/plugins-window';
import { sourcesApi, type Example, type ExampleKept } from '@/lib/project-sources';
import { keepRemix } from '@/lib/remix-downloads';
import { useFilms, type FilmExample } from '@/lib/film-pages';
import { GitHubDialog } from '../ProjectSources';
import { useInSidePage } from '../SidePage';
import { FilmPage, FilmPageSkeleton, type FilmPart } from './FilmPage';

/**
 * 做同款 from anywhere a film is shown: the dialog that gets it into a new project, then that project opened; minimized,
 * its download goes on in the sidebar's card (components/RemixingNotice), which opens the project once it is ready.
 */
export function useRemix(): { remix: (film: Example) => void; dialog: React.ReactNode } {
  const [getting, setGetting] = React.useState<Example | null>(null);
  const dialog = getting ? (
    <GitHubDialog url={getting.url} start title={getting.title}
      onDone={(made) => { setGetting(null); closePlugins(); openProject(made); }}
      onMinimize={(job) => { keepRemix({ id: job.id, title: getting.title, url: getting.url }); setGetting(null); }}
      onClose={() => setGetting(null)} />
  ) : null;
  return { remix: (film) => { if (!film.videoOnly && film.url && film.remixable !== false) setGetting(film); }, dialog };
}

export function ExamplePage({ id, projectId, onBack }: { id: string; projectId: string | null; onBack: () => void }) {
  const t = useT();
  const inPage = useInSidePage();
  const films = useFilms();
  const film = films?.find((e) => e.id === id) ?? null;
  const { remix, dialog } = useRemix();
  const refOf = (e: Example) => ({ kind: 'example' as const, id: e.id, title: e.title, url: e.url, ...(e.description ? { description: e.description } : {}) });
  /* over a project (one is open): the film, or a part of it, pointed at in its chat; how it was made asked there;
     what a plugin kept of it taken into the project */
  const refer = projectId && chat.refer ? (e: FilmExample, part: FilmPart) => {
    void sourcesApi.exampleFolder(e.id).catch(() => {});
    chat.refer?.({ ...refOf(e), ...(part ? { start: part.from, end: part.to, ...(part.segment ? { segment: part.segment } : {}) } : {}) });
    closePlugins();
  } : undefined;
  const explain = projectId && chat.ask ? (e: FilmExample, kept: readonly ExampleKept[]) => {
    void sourcesApi.exampleFolder(e.id).catch(() => {});
    const files = kept.map((k) => ({ path: k.path, plugin: k.plugin }));
    chat.ask?.({ text: t(files.length ? 'gallery.explainAskKept' : 'gallery.explainAsk'), refs: [{ ...refOf(e), ...(files.length ? { files } : {}) }] });
    closePlugins();
  } : undefined;
  /* what a plugin kept of it (its board) taken into the project: asked of that plugin's workbench, while it is on here,
     which brings it in and shows itself */
  const plugins = usePluginsOf(projectId);
  const useKept = projectId ? (e: FilmExample, kept: ExampleKept) => {
    if (!plugins.some((p) => p.on && p.workbench === kept.workbench)) return;
    closePlugins();
    commandTo(kept.workbench, { type: 'take-example', example: e.id });
  } : undefined;

  return (
    <>
      {film ? (
        <FilmPage key={film.id} film={film} films={films ?? []} onRemix={remix} {...(inPage ? {} : { onBack })}
          {...(!film.videoOnly ? { onReference: refer, onExplain: explain, onUseKept: useKept } : {})} />
      ) : films ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 py-24 text-center" data-community-example-page={id}>
          <p role="status" className="text-[14px] text-[var(--text-muted)]">{t('film.missing')}</p>
          <button type="button" onClick={() => showPluginsLine('examples')} className="text-[13.5px] font-medium text-[var(--accent)] hover:underline">{t('film.allFilms')}</button>
        </div>
      ) : <FilmPageSkeleton id={id} />}
      {dialog}
    </>
  );
}
