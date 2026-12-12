// @ts-check
/**
 * The film's page source (the film library's `pages`, plugin-hooks.mjs): what the projects' origin (pages.mjs) serves of
 * a project for the film. Pages get the host flag (the film's clock, plugins/film/lib/host.mjs) before any of their scripts, as
 * `look` and `render` give it, so a film draws there exactly as it renders; the timeline page (the preview) gets the
 * bridge and the stage, a web page the bridge too. A project with no film yet plays an empty one. Heavy footage plays
 * from its proxy, footage a browser does not decode from a copy it plays, a video graded by LUTs from its graded copy;
 * a stretch of the film rendered for the preview is served from its cache (`/__film/preview/<key>.mp4`).
 */
import { readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { GL_COUNT, HOST_FLAG, folderFiles } from '../lib/host.mjs';
import { referenceSource } from 'openfilm/kernel/media-links';
import { DEFAULT_STAGE, filmHtml } from '../lib/film-doc.mjs';
import { clipKind } from 'openfilm/kernel/media-kind';
import { isProjectFolder } from 'openfilm/kernel/project-folder';
import { readPrefs } from 'openfilm/kernel/server/prefs';
import { partsProxy, readyProxy, undecodable } from 'openfilm/kernel/server/proxies';
import { gradedCopy, gradeSoon, madeCopy, preparePreviewMatrix, readyPreviewMatrix } from 'openfilm/kernel/seekable';
import { isPreviewKey, previewDir } from './preview-cache.mjs';

const BRIDGE = readFileSync(new URL('./bridge.js', import.meta.url), 'utf8');
const STAGE = readFileSync(new URL('./stage.js', import.meta.url), 'utf8');
/*
 * A page in the preview's film draws at the pixels the viewer shows it at: its devicePixelRatio is the one the editor
 * put in the film's address (`film-dpr`, plugins/film/src/player/Preview.tsx), so a canvas sized by it (SPEC §3) is no larger than what is
 * seen. The film's own videos and pictures, and every page drawn for an export, are as the screen is.
 */
const PAGE_SCALE = `(()=>{try{if(parent===window)return;const k=Number(new URL(parent.location.href).searchParams.get('film-dpr'));if(k>0)Object.defineProperty(window,'devicePixelRatio',{configurable:true,get:()=>k})}catch{}})();`;

/** The film a project with none yet is previewed as: empty, at the stage's first size. */
const NO_ASSETS = filmHtml({ stage: { ...DEFAULT_STAGE }, tracks: [] });

/**
 * What the film serves of the projects (pages.mjs PageSource): each folder's files, with the film's scripts in its
 * pages and its videos swapped for the copies they play, and the preview's renders.
 * @param {{ editorOrigin: string, policy: () => Record<string, string> }} context
 * @returns {import('openfilm/kernel/server/pages').PageSource}
 */
export function pageSource({ editorOrigin, policy }) {
  /* Studio's scripts, told the editor's origin (the only one they answer) */
  const scripts = (/** @type {string[]} */ ...list) => list.map((js) => `<script>${js.replaceAll('__EDITOR__', JSON.stringify(editorOrigin))}</script>`).join('');
  return {
    files: (root) => folderFiles(root, {
      inject: `<script>${HOST_FLAG}${GL_COUNT}${PAGE_SCALE}</script>${scripts(BRIDGE)}`,
      timelineInject: `<script>${HOST_FLAG}</script>${scripts(BRIDGE, STAGE)}`,
      staleRevisionPage: `<!doctype html>${scripts("parent.postMessage({ source: 'openfilm-film', type: 'revision-stale' }, __EDITOR__);")}`,
      /* a project with no film yet (src/project-folder.mjs): the preview plays an empty one, which Cut fills as it
         starts the film; nothing is written. Only a project's own folder: a version's snapshot cleared is not found */
      ...(isProjectFolder(root) ? { noFilm: NO_ASSETS } : {}),
      headers: policy(),
      prepare: (file, query, source) => {
        if ((process.platform === 'darwin' || process.platform === 'win32') && !query?.has('of-grade') && clipKind(file) === 'video') {
          return preparePreviewMatrix(source, root);
        }
      },
      /* heavy footage is played from its proxy once it is made, while proxies are on, and footage the editor's browser
         does not decode whether they are or not (proxies.mjs); else from a copy made for footage a render's browser does
         not decode, or that seeks slowly (src/seekable.mjs), when there is one (looked for again each time: copies are
         made on Studio's thread, not this one). A video graded by LUTs is played from its graded copy, the one an export
         draws, asked for by its key (`?of-grade`), proxies on or off */
      swap: (file, query) => {
        if (clipKind(file) !== 'video') return null;
        const graded = gradedCopy(root, query?.get('of-grade') ?? '');
        if (graded) return graded;
        const { proxies } = readPrefs();
        const rel = relative(root, file).split(sep).join('/');
        /* the part a clip plays (`?of-time=from,to`, timeline.mjs): from a proxy of the film's parts of a long video
           when the part is in it (proxies.mjs partsProxy) */
        const time = query?.get('of-time')?.split(',').map(Number);
        const parts = proxies.on && time?.length === 2 && time.every(Number.isFinite) ? partsProxy(root, rel, proxies.height, time[0], time[1]) : null;
        return parts ?? (proxies.on || undecodable(root, rel) ? readyProxy(root, rel, proxies.height) : null) ?? readyPreviewMatrix(referenceSource(root, file) ?? file, root) ?? madeCopy(referenceSource(root, file) ?? file, root, { recheck: true });
      },
      /* a video graded by LUTs: its graded copy begun in the project's cache, the preview playing it as it is meanwhile */
      grade: (/** @type {string} */ file, /** @type {string[]} */ luts, /** @type {[number, number] | null} */ time) => gradeSoon(file, luts, root, time),
    }),
    /* a stretch of the film rendered for the preview to play in its place (preview-cache.mjs): its cache, not the
       project's files */
    route: ({ root, plain, req, res, query }) => {
      const render = /^\/__film\/preview\/([0-9a-f]+)\.mp4$/.exec(plain);
      if (!render || !isPreviewKey(render[1])) return false;
      if (!folderFiles(previewDir(root), { headers: policy() })(req, res, `/${render[1]}.mp4`, query)) res.writeHead(403, policy()).end();
      return true;
    },
  };
}
