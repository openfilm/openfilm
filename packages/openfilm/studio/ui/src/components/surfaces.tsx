/**
 * The surfaces of plugins: a plugin's workbench is a whole surface of its own, shown in the panes' place beside the
 * library and the app's chat, as the canvas is. It is given the project and nothing of another plugin's: it reads and
 * writes the film itself with the editor's own parts (editor/use-film for the film and its edits, plugins/film/src/player/Preview for
 * the picture, plugins/film/src/player/player for the clock), so no workbench reaches into another.
 *
 * OpenFilm's own workbenches are elements their plugins bring (plugins/<id>: its package.json's `browser`), which the
 * shell lays out where the layout says (shell/workbenches: the edit among the page's panels, the canvas in its box).
 * Any other is shown here, in the panes' place. One someone made is a web page (its skill's `index.html`,
 * lib/project-plugins), shown in a frame on the plugins' own origin (studio/server/plugin-pages.mjs): it is told
 * where the project's files are (`?project=`, their address there), reads them from there, and writes them (PUT) once
 * the person lets it; it cannot reach the editor. One that brings a program (studio/server/plugin-programs.mjs) is
 * shown what its program serves, started when its workbench is first shown, once the person lets it run. One that
 * brings an element (its package.json's `browser`: a module whose default export is a custom element) is not in a
 * frame at all: the module is loaded into this page and the element put where the workbench is, so it does all a
 * workbench of OpenFilm's own does (menus over the library, drags from it, the editor's API), again once the person
 * lets it run. The shell shows the one picked without knowing which there are.
 */
import React from 'react';
import { useT } from '@/i18n';
import { claimantOf } from '@/lib/links';
import { usePlugins, type Plugin } from '@/lib/plugins';
import { sourcesApi, SourceError } from '@/lib/project-sources';

export interface SurfaceProps {
  projectId: string;
  /** the project's folder on this computer */
  folder: string;
}

/**
 * A plugin's surface by its workbench's name: its element (one of OpenFilm's own, or one someone made once the person
 * lets it run), the page of one someone made, or what its program serves; one this build has nothing to show for says so.
 */
export function PluginSurface({ id, page, files, title, program, runs, inApp, element, keep, ...props }: SurfaceProps & { id: string; page?: string; files?: string; title?: string; program?: boolean; runs?: boolean; inApp?: boolean; element?: string; keep?: boolean }) {
  const t = useT();
  if (element) return <ElementSurface key={element} url={element} plugin={id} files={files} projectId={props.projectId} folder={props.folder} keep={keep} />;
  if (inApp) return <p className={NOTE}>{t('assetDrawer.surfaceNotAllowed')}</p>;
  if (program) return <ProgramSurface key={`${id}:${props.projectId}:${runs ? 1 : 0}`} uid={id} projectId={props.projectId} title={title ?? id} />;
  if (page) return <iframe key={page} src={`${page}${files ? `?project=${encodeURIComponent(files)}` : ''}`} title={title ?? id} allow="autoplay" className="min-h-0 min-w-0 flex-1 border-0 bg-[var(--bg-panel)]" />;
  return <p className="m-auto max-w-[360px] px-8 text-center text-[13px] leading-relaxed text-[var(--text-muted)]">{t('assetDrawer.surfaceMissing')}</p>;
}

/** How a plugin's surface or element says something in its place: it is starting, it is not let run, it failed. */
export const NOTE = 'm-auto max-w-[420px] whitespace-pre-wrap px-8 text-center text-[13px] leading-relaxed text-[var(--text-muted)]';

/** The surface of a plugin that brings a program: the program started (or found running), then what it serves. */
function ProgramSurface({ uid, projectId, title }: { uid: string; projectId: string; title: string }) {
  const t = useT();
  const [state, setState] = React.useState<{ url: string } | { error: string; refused?: boolean } | null>(null);
  React.useEffect(() => {
    let live = true;
    sourcesApi.startPlugin(uid, projectId).then(
      (url) => { if (live) setState({ url }); },
      (e) => { if (live) setState({ error: e instanceof Error ? e.message : String(e), refused: e instanceof SourceError && e.status === 403 }); },
    );
    return () => { live = false; };
  }, [uid, projectId]);
  if (!state) return <p className={NOTE}>{t('assetDrawer.surfaceStarting')}</p>;
  if ('error' in state) return <p className={NOTE}>{state.refused ? t('assetDrawer.surfaceNotAllowed') : `${t('assetDrawer.surfaceFailed')}\n\n${state.error}`}</p>;
  return <iframe src={state.url} title={title} allow="autoplay" className="min-h-0 min-w-0 flex-1 border-0 bg-[var(--bg-panel)]" />;
}

/* a module's address → the name its element is defined under: a module is loaded, and its class defined, once. Names
   are counted as classes are defined, not as modules are asked for: several may load at once */
const elementTags = new Map<string, Promise<string>>();
const tagsDefined = new Map<string, string>();
let defined = 0;
/** The name a module's element is defined under, if its module was loaded already (none: not yet). */
export const elementTagNow = (url: string): string | undefined => tagsDefined.get(url);

/* a module's address → it loaded, for what it does as it loads */
const loadedModules = new Map<string, Promise<unknown>>();
/* each plugin's module activated, by plugin and address (a module changed has another address, and is activated again) */
const activated = new Set<string>();
/**
 * A plugin's module that adds to another workbench (its manifest's `extends`), loaded once and activated: its
 * `activate({ plugin })` called with the plugin's id (OpenFilm's own) or uid (one someone made, `alice/grade`), as a
 * code editor activates an extension, so what it adds is named for it (plugins/cut/src/extend). One that failed to
 * load is tried again when asked again; one whose `activate` threw is said in the console.
 */
export function activatePlugin(plugin: string, url: string): Promise<void> {
  let loading = loadedModules.get(url);
  if (!loading) {
    loading = import(/* @vite-ignore */ url);
    loadedModules.set(url, loading);
    loading.catch(() => { loadedModules.delete(url); });
  }
  return loading.then((module) => {
    const key = `${plugin}\n${url}`;
    if (activated.has(key)) return;
    activated.add(key);
    const activate = (module as { activate?: unknown } | null)?.activate;
    if (typeof activate !== 'function') return;
    try { (activate as (context: { plugin: string }) => void)({ plugin }); } catch (e) { console.warn(`The ${plugin} plugin's activate failed:`, e); }
  });
}
export function elementTag(url: string): Promise<string> {
  let tag = elementTags.get(url);
  if (!tag) {
    tag = import(/* @vite-ignore */ url).then((module: { default?: unknown }) => {
      const made = module.default;
      if (typeof made !== 'function' || !(made.prototype instanceof HTMLElement)) throw new Error('The default export of its module is not a custom element (a class that extends HTMLElement).');
      /* one its author defined under a name of their own keeps that name */
      const named = (customElements as unknown as { getName?: (c: unknown) => string | null }).getName?.(made);
      if (named) return named;
      let name = '';
      do name = `openfilm-plugin-${++defined}`; while (customElements.get(name));
      customElements.define(name, made as CustomElementConstructor);
      return name;
    });
    elementTags.set(url, tag);
    tag.then((name) => { tagsDefined.set(url, name); }, () => { elementTags.delete(url); });
  }
  return tag;
}

/* a module's address → the name its preview element (its `Preview` export) is defined under, null when it brings none */
const previewTags = new Map<string, Promise<string | null>>();
let previews = 0;
/**
 * The name a plugin's preview element is defined under: its module's `Preview` export, a custom element that draws a
 * file of the kind its workbench opens, only looked at (an example's board, on its page in the Community). Null: the
 * module brings none. Its module is loaded once: asking early warms it.
 */
export function previewTag(url: string): Promise<string | null> {
  let tag = previewTags.get(url);
  if (!tag) {
    tag = import(/* @vite-ignore */ url).then((module: { Preview?: unknown }) => {
      const made = module.Preview;
      if (typeof made !== 'function' || !(made.prototype instanceof HTMLElement)) return null;
      const named = (customElements as unknown as { getName?: (c: unknown) => string | null }).getName?.(made);
      if (named) return named;
      let name = '';
      do name = `openfilm-preview-${++previews}`; while (customElements.get(name));
      customElements.define(name, made as CustomElementConstructor);
      return name;
    });
    previewTags.set(url, tag);
    tag.catch(() => { previewTags.delete(url); });
  }
  return tag;
}

/** The module of the plugin on whose workbench opens `path` (its manifest's `opens`), when it brings an element; null: none. */
export function previewerOf(plugins: readonly Plugin[], path: string): string | null {
  const claims = plugins.flatMap((p) => (p.on && p.workbench && p.element && p.opens?.length ? [[p.element, p.opens] as const] : []));
  return claimantOf(path, claims, claims.map(([element]) => element));
}
/** `previewerOf` with the plugins as they are now. */
export function usePreviewerOf(path: string): string | null {
  const plugins = usePlugins();
  return React.useMemo(() => previewerOf(plugins, path), [plugins, path]);
}

/** A preview element, as it is told what to draw. */
type PreviewElement = HTMLElement & { content?: unknown; fileUrl?: (path: string) => string };

/**
 * The file `path`, drawn only to be looked at by the plugin on whose workbench opens it (its module's `Preview`),
 * filling the box it is put in: told the file's `content` (a JSON file's value, else its text) and `fileUrl`, where a
 * file it names is read. Nothing while none on draws one.
 */
export function FilePreview({ path, content, fileUrl }: { path: string; content: unknown; fileUrl: (path: string) => string }) {
  const url = usePreviewerOf(path);
  const host = React.useRef<HTMLDivElement>(null);
  const element = React.useRef<PreviewElement | null>(null);
  const told = React.useRef({ content, fileUrl });
  told.current = { content, fileUrl };
  React.useEffect(() => {
    if (!url) return undefined;
    let live = true;
    void previewTag(url).then((tag) => {
      if (!live || !tag || !host.current) return;
      const made = document.createElement(tag) as PreviewElement;
      Object.assign(made, told.current);
      Object.assign(made.style, { position: 'absolute', inset: '0' });
      host.current.append(made);
      element.current = made;
    }, () => {});
    return () => { live = false; element.current?.remove(); element.current = null; };
  }, [url]);
  React.useEffect(() => { if (element.current) Object.assign(element.current, { content, fileUrl }); }, [content, fileUrl]);
  return <div ref={host} className="absolute inset-0" />;
}

/* the elements kept for the page's life (a library tab's), by what each was made with; out of sight while not shown,
   in a place of the page's own, so each stays connected and keeps what it holds */
const keptElements = new Map<string, HTMLElement>();
let parking: HTMLElement | null = null;
const parked = (): HTMLElement => {
  if (!parking) {
    parking = document.createElement('div');
    parking.hidden = true;
    parking.setAttribute('data-plugin-parking', '');
    document.body.append(parking);
  }
  return parking;
};

/**
 * The surface of a plugin that brings an element: its module loaded into this page, and one element of it put here.
 * It is told the project by attributes: `project-id` (for `openfilm/studio`), `project` (where the project's files are
 * read and written, as a plugin's page is told) and `folder` (the project's folder on this computer); and `plugin`, its
 * workbench's name, which others put files into it by (`openfilm/studio` addTo, provide). `keep`: one element for the
 * page's life, moved here each time it is shown and kept out of sight meanwhile (a library tab's, which keeps its state
 * as the person goes to another tab or closes the drawer); else one made each time, and taken out as it goes.
 */
function ElementSurface({ url, plugin, files, projectId, folder, keep = false }: { url: string; plugin: string; files?: string | undefined; projectId: string; folder: string; keep?: boolean | undefined }) {
  const t = useT();
  const host = React.useRef<HTMLDivElement>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true, element: HTMLElement | null = null;
    const key = JSON.stringify([url, plugin, files ?? '', projectId, folder]);
    elementTag(url).then((tag) => {
      if (!live || !host.current) return;
      element = keep ? keptElements.get(key) ?? null : null;
      if (!element) {
        element = document.createElement(tag);
        element.setAttribute('project-id', projectId);
        element.setAttribute('plugin', plugin);
        if (files) element.setAttribute('project', files);
        if (folder) element.setAttribute('folder', folder);
        Object.assign(element.style, { display: 'block', flex: '1 1 0', minWidth: '0', minHeight: '0' });
        if (keep) keptElements.set(key, element);
      }
      host.current.append(element);
    }, (e) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; if (element && keep) parked().append(element); else element?.remove(); };
  }, [url, plugin, files, projectId, folder, keep]);
  if (error) return <p className={NOTE}>{`${t('assetDrawer.surfaceFailed')}\n\n${error}`}</p>;
  return <div ref={host} className="flex min-h-0 min-w-0 flex-1" />;
}
