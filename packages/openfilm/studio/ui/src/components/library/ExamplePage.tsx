/**
 * An example film's page in the Community (`example:<id>`, lib/plugins-window `openExample`): the film with its parts,
 * what it is and whose, and what to do with it: copied into a new project to change (got as the Community's examples
 * are, from its repository), or, over a film, pointed at in its chat for the agent to follow, its canvas laid down on
 * the film's, or how it was made asked. The examples are the Community's alone: no other window has pages of them.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { chat } from '@/studio';
import { commandTo } from '@/studio/hub';
import { usePluginsOf } from '@/lib/project-plugins';
import { openProject } from '@/lib/navigate';
import { closePlugins } from '@/lib/plugins-window';
import { seenExamples, sourcesApi, type Example, type ExampleKept } from '@/lib/project-sources';
import { ExampleDetail, type ExamplePart } from '../ExamplesGallery';
import { GitHubDialog } from '../ProjectSources';
import { useInSidePage } from '../SidePage';
import { tutorialsApi } from '@/lib/community-tutorials';
import { ArticleBody, parseDoc } from './Article';

/* a picture its description names, as a path in its folder: `./` and %-escapes undone (none from elsewhere) */
const inFolder = (path: string) => { let p = path.replace(/^<|>$/g, '').replace(/^\.\//, ''); try { p = decodeURI(p); } catch { /* written plain */ } return p; };

/**
 * A film's 说明, the long part of its description under its 简介 (Figma's About, a repository's README): the README.md
 * it was shared with, its pictures its own files; one shared before that has its notes instead (the Community's
 * document naming it as its film), shown the same way. Nothing while neither is read.
 */
function FilmDescription({ id, title }: { id: string; /** its name: a README's first heading saying only that is the page's own title, not shown twice */ title: string }) {
  const [said, setSaid] = React.useState<{ body: string; picture: (path: string) => string | null } | null>(null);
  React.useEffect(() => {
    let live = true;
    setSaid(null);
    const notes = async () => {
      /* from before README.md: the Community's document whose film is this one (`<owner>.<name>` here, `example:<owner>/<name>` there) */
      const dot = id.indexOf('.');
      if (dot < 1) return;
      const film = `example:${id.slice(0, dot)}/${id.slice(dot + 1)}`;
      /* only the film's own maker's: anyone may name a film in a document, and its page shows its maker's words alone */
      const meta = (await tutorialsApi.list()).find((d) => d.film === film && d.owner.toLowerCase() === id.slice(0, dot).toLowerCase());
      if (!meta || !live) return;
      const read = await tutorialsApi.read(meta.owner, meta.name);
      const pictures = new Map(read.pictures.map((p) => [p.path.toLowerCase(), p.url]));
      if (live) setSaid({ body: read.body, picture: (path) => pictures.get(path.toLowerCase()) ?? null });
    };
    void sourcesApi.exampleReadme(id).then((readme) => {
      if (!live) return undefined;
      if (readme?.text.trim()) { setSaid({ body: readme.text, picture: (path) => (/^[a-z][\w+.-]*:/i.test(path) ? null : sourcesApi.exampleFileUrl(id, inFolder(path))) }); return undefined; }
      return notes();
    }).catch(() => notes().catch(() => {}));
    return () => { live = false; };
  }, [id]);
  const doc = React.useMemo(() => (said ? parseDoc(said.body) : null), [said]);
  if (!said || !doc) return null;
  const plain = (text: string) => text.replace(/[`*_~]/g, '').trim().toLowerCase();
  const first = doc.blocks[0];
  const blocks = first?.t === 'h' && first.level === 1 && plain(first.text) === plain(title) ? doc.blocks.slice(1) : doc.blocks;
  return <div className="mt-8 max-w-[760px]" data-film-description=""><ArticleBody blocks={blocks} picture={said.picture} /></div>;
}

export function ExamplePage({ id, projectId, onBack }: { id: string; projectId: string | null; onBack: () => void }) {
  const t = useT();
  const inPage = useInSidePage();
  const [examples, setExamples] = React.useState<Example[] | null>(() => seenExamples());
  React.useEffect(() => { let live = true; void sourcesApi.examples().then((list) => { if (live) setExamples(list); }); return () => { live = false; }; }, []);
  const example = examples?.find((e) => e.id === id) ?? null;
  /* "Start from this": the film got into a new project, which is then opened (the Community is left for it) */
  const [getting, setGetting] = React.useState<Example | null>(null);
  const kindLabel = (c: string) => { const key = `gallery.cat.${c === 'music-video' ? 'music' : c}`; const label = t(key); return label === key ? c : label; };
  const refOf = (e: Example) => ({ kind: 'example' as const, id: e.id, title: e.title, url: e.url, ...(e.description ? { description: e.description } : {}) });
  /* over a project (one is open): the example, or a part of it, pointed at in its chat; how it was made asked there;
     what a plugin kept of it taken into the project */
  const refer = projectId && chat.refer ? (e: Example, part: ExamplePart) => {
    void sourcesApi.exampleFolder(e.id).catch(() => {});
    chat.refer?.({ ...refOf(e), ...(part ? { start: part.from, end: part.to, ...(part.segment ? { segment: part.segment } : {}) } : {}) });
    closePlugins();
  } : undefined;
  const explain = projectId && chat.ask ? (e: Example, kept: readonly ExampleKept[]) => {
    void sourcesApi.exampleFolder(e.id).catch(() => {});
    const files = kept.map((k) => ({ path: k.path, plugin: k.plugin }));
    chat.ask?.({ text: t(files.length ? 'gallery.explainAskKept' : 'gallery.explainAsk'), refs: [{ ...refOf(e), ...(files.length ? { files } : {}) }] });
    closePlugins();
  } : undefined;
  /* what a plugin kept of it (its board) taken into the project: asked of that plugin's workbench, while it is on here,
     which brings it in and shows itself */
  const plugins = usePluginsOf(projectId);
  const useKept = projectId ? (e: Example, kept: ExampleKept) => {
    if (!plugins.some((p) => p.on && p.workbench === kept.workbench)) return;
    closePlugins();
    commandTo(kept.workbench, { type: 'take-example', example: e.id });
  } : undefined;

  return (
    <>
      {example ? (
        <ExampleDetail key={example.id} example={example} categoryLabel={kindLabel} {...(inPage ? {} : { onBack })}
          onStart={(e) => setGetting(e)}
          {...(refer ? { onReference: refer } : {})} {...(useKept ? { onUseKept: useKept } : {})} {...(explain ? { onExplain: explain } : {})}
          description={<FilmDescription id={example.id} title={example.title} />} />
      ) : (
        <p role="status" className="py-14 text-center text-[13px] text-[var(--text-muted)]" data-community-example-page={id}>{examples ? t('gallery.empty') : t('gallery.loading')}</p>
      )}
      {getting ? (
        <GitHubDialog url={getting.url} start title={getting.title}
          onDone={(made) => { setGetting(null); closePlugins(); openProject(made); }}
          onClose={() => setGetting(null)} />
      ) : null}
    </>
  );
}
