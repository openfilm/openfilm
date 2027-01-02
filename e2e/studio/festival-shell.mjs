/** Build an isolated Studio test entry in memory, with production festival mode and no .env file. */
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../packages/openfilm/', import.meta.url));
const fixture = root + 'studio/ui/src/components/festival/test-shell.tsx';
// Replace only the shell integrations and heavyweight artwork outside these flows.
const defaults = {
  '@/lib/host': 'export const studioHost={festivalStatus:async()=>({enabled:true,freeChat:true,sale:true,startsAt:Date.parse("2026-12-30T00:00:00+08:00"),now:Date.now()})};',
  '@/lib/keepsakes': 'export const keepsakeScope=()=>window.owner,useKeepsakeScope=keepsakeScope,watchKeepsakeScope=()=>{};',
  '@/lib/sign-in-gate': 'export const requireAccount=()=>false,askedToSignIn=()=>{};',
  '@/lib/plugins-window': 'export const openPlugins=()=>{},closePlugins=()=>{},usePluginsWindow=()=>({sub:null});',
  '@/lib/community-share': 'export const askEntry=()=>{},askPublishKind=(...args)=>{window.publish=args; window.view(null)};',
  '@/lib/chat-hand': 'export const handToChat=()=>{};',
  '@/lib/side-history': 'export const sideHistory={open:place=>{window.libraryPlace=place}};',
  '@/lib/library-kinds': 'export const TOOL_PUBLISH="publish";',
  '../library-page/material-cells': 'export const publishMaterial=kind=>{window.materialKind=kind};',
  '../library-page/new-role': 'export const publishSubject=type=>{window.subjectType=type};',
  '@/lib/activities': 'export const useActivities=()=>[],activityPicture=null,inLanguage=null,openActivity=null,withoutPicture=null;',
  '@/i18n': 'export const useLanguage=()=>"en";',
  './FestivalArt': 'export const DoorTitle=()=>null, FilmTitle=DoorTitle, PoolLine=DoorTitle, WhaleMark=DoorTitle;',
  '../BrandLogo': 'export const BrandLogo=()=>null;',
};

/** `artwork`: the real pictures and medals go into the bundle, for what is drawn from them. */
export async function bundleFestival(shell, overrides = {}, preview = false, artwork = false) {
  const stubs = { ...defaults, ...overrides };
  const require = createRequire(root + 'package.json');
  const { build } = await import(pathToFileURL(require.resolve('vite')).href);
  const result = await build({
    root, configFile:false, envFile:false, publicDir:false, logLevel:'error',
    define:{ 'import.meta.env.VITE_OPENFILM_FESTIVAL_2027':'"1"', 'import.meta.env.VITE_OPENFILM_FESTIVAL_PREVIEW':preview ? '"1"' : '"0"' },
    esbuild:{jsx:'automatic'},
    plugins:[{
      name:'standalone-festival-test',enforce:'pre',
      resolveId(id) {
        if (id === fixture) return id;
        if (id.startsWith('../../lib/') && Object.hasOwn(stubs, '@/lib/' + id.slice(10))) {
          return '\0@/lib/' + id.slice(10);
        }
        if (Object.hasOwn(stubs,id)) return '\0' + id;
        if (!artwork && /\.(webp|glb\.gz\?url)$/.test(id)) return '\0poster';
      },
      load(id) {
        if (id === fixture) return shell;
        if (id === '\0poster') return 'export default "data:,"';
        if (id.startsWith('\0')) return stubs[id.slice(1)];
      },
    }],
    build:{ write:false, minify:false, ...(artwork ? { assetsInlineLimit:Infinity } : {}), rollupOptions:{ input:fixture, output:{format:'iife',inlineDynamicImports:true} } },
  });
  const css = result.output.filter(file => file.type === 'asset' && file.fileName.endsWith('.css')).map(file => file.source).join('\n');
  return `document.head.appendChild(document.createElement('style')).textContent=${JSON.stringify(css)};\n` + result.output.find(file => file.type === 'chunk').code;
}
