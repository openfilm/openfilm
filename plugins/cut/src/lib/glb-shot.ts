import runtime from './glb-shot-runtime.js?raw';
import { GLB_MAX_BYTES, glbDigest, readGlbModel } from './glb-shot-runtime.js';

export const GLB_SHOT_SECONDS = 6;
export const glbShotProps = JSON.stringify([
  { name: 'Title', type: 'text', at: '#headline' }, { name: 'Subtitle', type: 'text', at: '#subline' },
  { name: 'Camera orbit (0 reverses, 2 holds, 4 forward)', type: 'var', var: '--orbit' },
]);

export function glbShotAsset(path: string, size: number) {
  return path.length <= 600 && /^assets\/.+\.glb$/iu.test(path) && !/[\\:#?%\u0000-\u001f\u007f]/u.test(path)
    && path.split('/').every(part => !!part && !part.startsWith('.')) && Number.isSafeInteger(size) && size >= 32 && size <= GLB_MAX_BYTES;
}

function mediaUrl(root: string, path: string) {
  const base = new URL(root, location.href);
  if (!['http:', 'https:'].includes(base.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
    || base.username || base.password || !base.pathname.endsWith('/')) throw Error('Not a local project');
  const file = new URL(path.split('/').map(encodeURIComponent).join('/'), base);
  if (file.origin !== base.origin || !file.pathname.startsWith(base.pathname)) throw Error('Invalid local asset');
  file.searchParams.set('of-original', '1');
  return file;
}

export async function readLocalGlb(root: string, path: string, size: number, signal: AbortSignal) {
  if (!glbShotAsset(path, size)) throw Error('Invalid GLB source');
  const response = await fetch(mediaUrl(root, path), { signal, redirect: 'error', cache: 'no-store' });
  if (!response.ok || Number(response.headers.get('content-length')) !== size) {
    await response.body?.cancel();
    throw Error('GLB source changed');
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== size) throw Error('GLB source changed');
  const result = { model: readGlbModel(bytes), sha: await glbDigest(bytes) };
  signal.throwIfAborted();
  return result;
}
export type ReviewedGlbShot = Awaited<ReturnType<typeof readLocalGlb>>;

const htmlText = (value: string) => value.replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[ch]!);

/** Keep a project-relative source reference and its reviewed SHA-256; no code or URL comes from the model. */
export function glbShotPage(path: string, size: number, sha: string) {
  if (!glbShotAsset(path, size) || !/^[a-f0-9]{64}$/.test(sha)) throw Error('Invalid GLB shot');
  const encoded = '../' + path.split('/').map(encodeURIComponent).join('/');
  const title = path.split('/').at(-1)!.replace(/\.glb$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 55) || '3D model';
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>3D model shot</title>
<style>
:root{--orbit:3;color-scheme:dark}*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}
body{display:grid;grid-template-columns:35% 65%;font-family:system-ui,sans-serif;color:#f3f8ff;
  background:radial-gradient(ellipse at 73% 47%,#2a4659,#122237 42%,#0a1323 85%)}
header{position:relative;z-index:1;align-self:center;margin-left:16%;padding:2vmin 0;border-top:2px solid #8defd1;min-width:0}
header span{font-size:2vmin;letter-spacing:.17em;font-weight:750;text-transform:uppercase;color:#8defd1}
h1{margin:.29em 0 .24em;font-size:8vmin;letter-spacing:-.055em;line-height:1;overflow-wrap:anywhere;text-wrap:balance}
p{margin:0;font-size:2.7vmin;color:#c5d8e8;line-height:1.3;text-wrap:balance}
canvas{width:100%;height:100%;min-width:0;min-height:0;display:block}
@media (max-aspect-ratio:1/1){
 body{grid-template:35% 65% / 100%;background:radial-gradient(ellipse at 50% 66%,#2a4659,#122237 46%,#0a1323 94%)}
 header{align-self:end;margin:0 10%;padding:3vmin 0 0}header span{font-size:3vmin}h1{font-size:10.8vmin}p{font-size:3.65vmin}
}
</style></head>
<body><header><span>3D MODEL</span><h1 id="headline">${htmlText(title)}</h1><p id="subline">A closer look</p></header><canvas aria-hidden="true"></canvas>
<script type="module">
${runtime}
let shot;
window.film={duration:${GLB_SHOT_SECONDS},frameReadsOverrides:true,
 async ready(){
  const response=await fetch(${JSON.stringify(encoded)},{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!response.ok||Number(response.headers.get('content-length'))!==${size}){
   await response.body?.cancel();throw Error('The reviewed GLB size changed');
  }
  const bytes=await response.arrayBuffer();
  if(bytes.byteLength!==${size}||await glbDigest(bytes)!==${JSON.stringify(sha)})throw Error('The reviewed GLB changed');
  shot=mountGlbCamera(document.querySelector('canvas'),readGlbModel(bytes));
 },
 frame(t){shot.draw(t,Number(getComputedStyle(document.documentElement).getPropertyValue('--orbit'))-2)}
};
</script></body></html>
`;
}
