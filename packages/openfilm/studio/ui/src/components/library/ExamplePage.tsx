/**
 * An example film's page in the Community (`example:<id>`, lib/plugins-window `openExample`): the film with its parts,
 * what it is and whose, and what to do with it: copied into a new project to change (got as the Community's examples
 * are, from its repository), or, over a film, pointed at in its chat for the agent to follow, its canvas laid down on
 * the film's, or how it was made asked. The examples are the Community's alone: no other window has pages of them.
 */
import * as React from 'react';
import { ArrowLeft } from 'lucide-react';
import { useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { openProject } from '@/lib/navigate';
import { closePlugins, exampleCanvasNow } from '@/lib/plugins-window';
import { seenExamples, sourcesApi, type Example } from '@/lib/project-sources';
import { ExampleDetail, type ExamplePart } from '../ExamplesGallery';
import { GitHubDialog } from '../ProjectSources';
import { useInSidePage } from '../SidePage';
import { tutorialsApi, type CommunityTutorial, type CommunityTutorialRead } from '@/lib/community-tutorials';
import { ArticleBody, ArticleLayout, ArticleToc, articleStyles, parseDoc, readingMinutes } from './Article';

/**
 * A shared film's notes (作品说明: the Community's document naming it as its film), set under it as its page's text,
 * said to be its notes over their title, their contents beside them.
 */
function FilmDocument({ meta, read }: { meta: CommunityTutorial; read: CommunityTutorialRead }) {
  const t = useT();
  const doc = React.useMemo(() => parseDoc(read.body), [read.body]);
  const pictures = React.useMemo(() => new Map(read.pictures.map((p) => [p.path.toLowerCase(), p.url])), [read.pictures]);
  return (
    <section className="mt-14 border-t border-[var(--border)] pt-11" data-film-document={`${meta.owner}/${meta.name}`}>
      <ArticleLayout aside={<ArticleToc headings={doc.headings} />}>
        <p className={articleStyles.kicker}>
          <span>{t('article.label')}</span>
          <span aria-hidden>·</span>
          <span>{t('article.minutes').replace('{n}', String(readingMinutes(read.body)))}</span>
        </p>
        <h2 className={articleStyles.title} style={{ fontSize: 27 }}>{read.title}</h2>
        {read.about ? <p className={articleStyles.lede}>{read.about}</p> : null}
        <div className="mt-8"><ArticleBody blocks={doc.blocks} picture={(path) => pictures.get(path.toLowerCase()) ?? null} /></div>
      </ArticleLayout>
    </section>
  );
}

export function ExamplePage({ id, projectId, onBack }: { id: string; projectId: string | null; onBack: () => void }) {
  const t = useT();
  const inPage = useInSidePage();
  const [examples, setExamples] = React.useState<Example[] | null>(() => seenExamples());
  React.useEffect(() => { let live = true; void sourcesApi.examples().then((list) => { if (live) setExamples(list); }); return () => { live = false; }; }, []);
  const example = examples?.find((e) => e.id === id) ?? null;
  /* its notes (作品说明): the Community's document whose film is this one (an example shared from OpenFilm,
     `<owner>.<name>` here, `example:<owner>/<name>` there) */
  const [doc, setDoc] = React.useState<{ meta: CommunityTutorial; read: CommunityTutorialRead } | null>(null);
  React.useEffect(() => {
    let live = true;
    setDoc(null);
    const dot = id.indexOf('.');
    if (dot < 1) return () => { live = false; };
    const film = `example:${id.slice(0, dot)}/${id.slice(dot + 1)}`;
    void tutorialsApi.list().then(async (list) => {
      const meta = list.find((d) => d.film === film);
      if (!meta || !live) return;
      const read = await tutorialsApi.read(meta.owner, meta.name);
      if (live) setDoc({ meta, read });
    }).catch(() => {});
    return () => { live = false; };
  }, [id]);
  /* "Start from this": the film got into a new project, which is then opened (the Community is left for it) */
  const [getting, setGetting] = React.useState<Example | null>(null);
  const scroller = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [id]);
  const kindLabel = (c: string) => { const key = `gallery.cat.${c}`; const label = t(key); return label === key ? c : label; };
  const refOf = (e: Example) => ({ kind: 'example' as const, id: e.id, title: e.title, url: e.url, ...(e.description ? { description: e.description } : {}) });
  /* over a film (a project is open): the example, or a part of it, pointed at in its chat; how it was made asked there;
     its canvas laid down on the film's */
  const refer = projectId && studioHost?.refer ? (e: Example, part: ExamplePart) => {
    void sourcesApi.exampleFolder(e.id).catch(() => {});
    studioHost?.refer?.({ ...refOf(e), ...(part ? { start: part.from, end: part.to, ...(part.segment ? { segment: part.segment } : {}) } : {}) });
    closePlugins();
  } : undefined;
  const explain = projectId && studioHost?.ask ? (e: Example, canvas: boolean) => {
    void sourcesApi.exampleFolder(e.id).catch(() => {});
    studioHost?.ask?.({ text: t(canvas ? 'gallery.explainAskCanvas' : 'gallery.explainAsk'), refs: [{ ...refOf(e), ...(canvas ? { canvas: true } : {}) }] });
    closePlugins();
  } : undefined;
  const layCanvas = projectId ? exampleCanvasNow() : null;
  const layOnCanvas = layCanvas ? (e: Example) => { closePlugins(); layCanvas(e.id); } : undefined;

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]" data-community-example-page={id}>
      <div className="pb-12 pt-6" style={{ paddingInline: 'var(--page-x, 24px)' }}>
        {/* the window's corner has the steps back (a window of its own has none: its way back is here) */}
        {inPage ? null : (
          <button type="button" onClick={onBack} className="mb-4 flex h-[30px] items-center gap-1.5 rounded-lg pl-1 pr-2.5 text-[13px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <ArrowLeft size={16} strokeWidth={1.75} />{t('gallery.back')}
          </button>
        )}
        {example ? (
          <ExampleDetail key={example.id} example={example} className="" categoryLabel={kindLabel}
            onStart={(e) => setGetting(e)}
            {...(refer ? { onReference: refer } : {})} {...(layOnCanvas ? { onUseCanvas: layOnCanvas } : {})} {...(explain ? { onExplain: explain } : {})}>
            {doc ? <FilmDocument meta={doc.meta} read={doc.read} /> : null}
          </ExampleDetail>
        ) : (
          <p role="status" className="py-14 text-center text-[13px] text-[var(--text-muted)]">{examples ? t('gallery.empty') : t('gallery.loading')}</p>
        )}
      </div>
      {getting ? (
        <GitHubDialog url={getting.url} start title={getting.title}
          onDone={(made) => { setGetting(null); closePlugins(); openProject(made); }}
          onClose={() => setGetting(null)} />
      ) : null}
    </div>
  );
}
