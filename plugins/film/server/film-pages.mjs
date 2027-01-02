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
import { DEFAULT_STAGE, filmHtml } from '../lib/film-doc.mjs';
import { clipKind, isPage } from 'openfilm/kernel/media-kind';
import { servable } from 'openfilm/kernel/server/pages';
import { isProjectFolder } from 'openfilm/kernel/project-folder';
import { readPrefs } from 'openfilm/kernel/server/prefs';
import { dragProxy, partsProxy, readyProxy, undecodable } from 'openfilm/kernel/server/proxies';
import { gradedCopy, gradeSoon, madeCopy, preparePreviewMatrix, readyPreviewMatrix } from 'openfilm/kernel/seekable';
import { isPreviewKey, previewDir } from './preview-cache.mjs';
import { pageFrame } from './pageframes.mjs';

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
  /* A video can ask for its bytes in many ranges. Pin the choice (null for the original) per load, including
     the project, both checked paths and requested part. Drop idle loads, and cap the list across all projects. */
  /** @type {Map<string, { copy: string | null, expires: NodeJS.Timeout }>} */
  const loads = new Map();
  /** @param {string} root @param {string} file @param {string} source @param {URLSearchParams | undefined} query */
  const loadKey = (root, file, source, query) => query?.has('of-load') && !query.has('of-grade')
    ? JSON.stringify([root, file, source, query.toString()]) : '';
  return {
    files: (root) => folderFiles(root, {
      /* a still moment shows its own picture, right before a key frame too, and the timeline passes quickly over where
         that takes long (timeline.mjs passedOver). Not of a video whose pictures the preview decodes itself
         (`of-native`: hevc-preview.mjs): it has them at rest, and Play would wait longer for the player */
      everyPicture: (video, query) => !(query?.has('of-native') && video.hlg && video.width * video.height >= 3840 * 2160),
      inject: `<script>${HOST_FLAG}${GL_COUNT}${PAGE_SCALE}</script>${scripts(BRIDGE)}`,
      timelineInject: `<script>${HOST_FLAG}window.filmHost.studioPreview=true;window.filmHost.macScrub=${process.platform === 'darwin' && process.env.OPENFILM_MAC_SCRUB !== '0'};</script>${scripts(BRIDGE, STAGE)}`,
      staleRevisionPage: `<!doctype html>${scripts("parent.postMessage({ source: 'openfilm-film', type: 'revision-stale' }, __EDITOR__);")}`,
      /* a project with no film yet (src/project-folder.mjs): the preview plays an empty one, which Cut fills as it
         starts the film; nothing is written. Only a project's own folder: a version's snapshot cleared is not found */
      ...(isProjectFolder(root) ? { noFilm: NO_ASSETS } : {}),
      headers: policy(),
      prepare: (file, query, source) => {
        if ((process.platform === 'darwin' || process.platform === 'win32') && !query?.has('of-grade') && clipKind(file) === 'video' && !loads.has(loadKey(root, file, source, query))) {
          return preparePreviewMatrix(source, root);
        }
      },
      /* heavy footage is played from its proxy once it is made, while proxies are on, and footage the editor's browser
         does not decode whether they are or not (proxies.mjs); else from a copy made for footage a render's browser does
         not decode, or that seeks slowly (src/seekable.mjs), when there is one (looked for again each time: copies are
         made on Studio's thread, not this one). A video graded by LUTs is played from its graded copy, the one an export
         draws, asked for by its key (`?of-grade`), proxies on or off */
      swap: (file, query, source = file) => {
        if (clipKind(file) !== 'video') return null;
        const load = loadKey(root, file, source, query);
        const hit = loads.get(load);
        if (hit) {
          hit.expires.refresh();
          loads.delete(load);
          loads.set(load, hit);
          return hit.copy;
        }
        const graded = gradedCopy(root, query?.get('of-grade') ?? '');
        if (graded) return graded;
        const { proxies } = readPrefs();
        const rel = relative(root, file).split(sep).join('/');
        /* the part a clip plays (`?of-time=from,to`, timeline.mjs): from a proxy of the film's parts of a long video
           when the part is in it (proxies.mjs partsProxy) */
        const time = query?.get('of-time')?.split(',').map(Number);
        const lookup = query?.has('of-scrub') ? dragProxy : partsProxy;
        /* `of-live-src`: an editor's paused live-LUT preview asks for its source itself, not a proxy of it, so the same
           frame drawn through a live LUT is decoded from the same picture in every session (proxies can finish later) */
        const liveSrc = query?.has('of-live-src');
        const parts = !liveSrc && proxies.on && time?.length === 2 && time.every(Number.isFinite) ? lookup(root, rel, proxies.height, time[0], time[1]) : null;
        const copy = parts ?? (!liveSrc && (proxies.on || undecodable(root, rel)) ? readyProxy(root, rel, proxies.height) : null) ?? readyPreviewMatrix(source, root) ?? madeCopy(source, root, { recheck: true });
        if (load) {
          loads.set(load, { copy, expires: setTimeout(() => loads.delete(load), 5 * 60_000).unref() });
          if (loads.size > 128) {
            const oldest = loads.keys().next().value;
            if (oldest) { clearTimeout(loads.get(oldest)?.expires); loads.delete(oldest); }
          }
        }
        return copy;
      },
      /* a video graded by LUTs or treated (steadied, its noise out…): its copy begun in the project's cache, the preview playing it as it is meanwhile */
      grade: (/** @type {string} */ file, /** @type {string[]} */ luts, /** @type {[number, number] | null} */ time, /** @type {import('../lib/film-doc.mjs').Treat | null | undefined} */ treat) => {
        const { proxies } = readPrefs();
        return gradeSoon(file, luts, root, time, treat ?? null, proxies.on ? proxies.height : 0);
      },
    }),
    /* a stretch of the film rendered for the preview to play in its place (preview-cache.mjs): its cache, not the
       project's files */
    route: async ({ root, plain, req, res, query }) => {
      // Use the same dependency-checked thumbnail as Cut, on the film's own origin. Never
      // start a renderer for a passing pointer or expose the project's cache directory.
      if (plain === '/__film/scrub-poster') {
        const file = query.get('of') ?? '';
        const w = Number(query.get('w')), h = Number(query.get('h'));
        const size = w === DEFAULT_STAGE.w && h === DEFAULT_STAGE.h ? null : { w, h };
        const picture = isPage(file) && servable(root, file) && Number.isSafeInteger(w) && w > 0 && Number.isSafeInteger(h) && h > 0
          ? await pageFrame(root, '', file, -1, 480, null, size, true, true).catch(() => null) : null;
        const headers = { ...policy(), 'cache-control': 'no-store' };
        if (!picture) res.writeHead(204, headers).end();
        else res.writeHead(200, { ...headers, 'content-type': 'image/webp', 'content-length': picture.length }).end(req.method === 'HEAD' ? undefined : picture);
        return true;
      }
      const render = /^\/__film\/preview\/([0-9a-f]+)\.mp4$/.exec(plain);
      if (!render || !isPreviewKey(render[1])) return false;
      if (!folderFiles(previewDir(root), { headers: policy() })(req, res, `/${render[1]}.mp4`, query)) res.writeHead(403, policy()).end();
      return true;
    },
  };
}
