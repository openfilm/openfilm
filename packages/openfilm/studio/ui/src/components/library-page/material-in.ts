/** Files of this computer brought in as one's own of a ready-made kind: chosen, those that are none of it told apart, and kept in one's own pack of it. */
import { lookup } from '@/i18n';
import { materialWords, type Material } from '@/i18n/materials';
import { say, sayError } from '@/lib/library-undo';
import { ownPacks, ownPacksNow } from '@/lib/own-packs';
import { pickFromComputer, savedActions } from '@/lib/saved';
import { gradeOfCube } from '../../../../../src/color/cube-grade.mjs';
import { pageProblem } from '../../../../../src/own-page.mjs';
import { bringFiles, nameIn } from './own-files';
import { showPart } from './parted';
import { bareName } from './things';
import { fillIn } from './words';

/** What a file of each kind may be; none: there is no file of it to bring in. */
export const BRINGS: Readonly<Partial<Record<Material, { fits: RegExp; says: string }>>> = {
  music: { fits: /\.(m4a|mp3|wav|aac|flac|ogg|opus|aiff?|caf)$/i, says: 'MP3, WAV, M4A' }, sound: { fits: /\.(m4a|mp3|wav|aac|flac|ogg|opus|aiff?|caf)$/i, says: 'MP3, WAV, M4A' },
  sticker: { fits: /\.(png|webp|gif|avif|svg)$/i, says: 'PNG, WebP' }, filter: { fits: /\.cube$/i, says: '.cube' },
  template: { fits: /\.html?$/i, says: '.html' }, effect: { fits: /\.html?$/i, says: '.html' }, transition: { fits: /\.html?$/i, says: '.html' },
};
/** One's own pack of a kind: the first there is, made when there is none. */
export async function packOfKind(kind: Material): Promise<string> {
  const had = (await ownPacksNow()).find((pack) => pack.kind === kind && !pack.presets);
  if (had) return had.path;
  const made = await ownPacks.create(materialWords().mine[kind], kind);
  if (!made) throw new Error('pack');
  return made.path;
}

/** Those that landed and can be read as one of the kind: what a table of colours loses is said, what can not be drawn goes back out. */
async function looked(kind: Material, path: string): Promise<boolean> {
  if (kind !== 'filter' && kind !== 'template' && kind !== 'effect' && kind !== 'transition') return true;
  const text = await fetch(`/api/saved/file?path=${encodeURIComponent(path)}`).then((got) => (got.ok ? got.text() : null)).catch(() => null);
  if (text === null) return true;
  if (kind !== 'filter') return pageProblem(text) !== 'no-film';
  try {
    if (gradeOfCube(text).off > 0.06) say(fillIn(materialWords().cubeOff, { name: bareName(nameIn(path)) }));
    return true;
  } catch { return false; }
}
export async function bringMaterial(kind: Material): Promise<void> {
  const way = BRINGS[kind];
  if (!way) return;
  const words = materialWords();
  const chosen = await pickFromComputer(words.bring[kind], false).catch(() => []);
  if (chosen === 'no-dialog') { sayError(lookup('media.noDialog')); return; }
  if (!chosen.length) return;
  const good = chosen.filter((path) => way.fits.test(path));
  const left = chosen.filter((path) => !good.includes(path)).map(nameIn);
  let landed: readonly string[] = [];
  if (good.length) try { landed = await bringFiles(good, await packOfKind(kind)); } catch { sayError(lookup('libraryPage.failed')); return; }
  let kept = landed.length;
  for (const path of landed) if (!await looked(kind, path)) { left.push(nameIn(path)); kept -= 1; await savedActions.unmake(path).catch(() => null); }
  if (left.length) sayError(fillIn(words.notTaken, { names: left.slice(0, 3).join(', ') + (left.length > 3 ? ' …' : ''), formats: way.says }));
  if (kept) showPart(kind, 'mine');
}
