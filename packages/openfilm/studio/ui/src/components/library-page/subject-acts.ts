/** What is changed of a subject from its page, its menus and its small windows alike: each with a way back. */
import * as React from 'react';
import { useLanguage, useT, type Language } from '@/i18n';
import { readRoles, roleActions, RoleError, type PictureSays, type Role, type RoleChange, type RoleLook, type RolePicture } from '@/lib/library-roles';
import { say, sayError } from '@/lib/library-undo';
import { HAS_LOOKS, lacks, looksOf, VIEWS } from '../../../../../src/role-parts.mjs';
import { cell } from './cell';
import { subjectIs } from './SubjectParts';
import { subjectWord, type SubjectWord } from '@/i18n/subject-pages';

export type Words = (key: SubjectWord, values?: Readonly<Record<string, string | number>>) => string;
export type Shown = RolePicture & { shows: string };
export interface LookOf { id: string; name: string; pictures: Shown[] }
export const looksIn = (role: Role): LookOf[] => looksOf(role);

/** What went wrong, in the words of what was being done. */
export function roleTrouble(error: unknown, t: (key: string) => string): string {
  if (error instanceof RoleError) {
    if (error.code === 'no-service') return t('libraryPage.noDrawer');
    if (error.code === 'balance') return t('libraryPage.drawNoCredits');
    if (error.status === 415) return t('libraryPage.photosUnread');
    if (error.status === 409) return t('libraryPage.roleFull');
  }
  return t('libraryPage.failed');
}

/* what the server asks of a picture: all that is said of it, and nothing of how it is shown */
const told = ({ file, view, look, name, plain, cut, half, ratio }: RolePicture) => ({ file, ...(view ? { view } : {}), ...(look ? { look } : {}), ...(name ? { name } : {}), ...(plain ? { plain } : {}), ...(cut ? { cut } : {}), ...(half ? { half } : {}), ...(ratio === undefined ? {} : { ratio }) });
export type Told = ReturnType<typeof told>;
export const toldOf = (role: Role): Told[] => role.pictures.map(told);

/** Changed, and with `words` said, with its way back: `back` where what it was is more than what `change` names. */
export async function changeRole(role: Role, change: RoleChange, t: (key: string) => string, words?: string, back?: RoleChange): Promise<boolean> {
  /* one that is ready-made is nobody's to change */
  if (role.ready) return false;
  const was: RoleChange = back ?? {
    ...('pictures' in change ? { pictures: toldOf(role) } : {}), ...('looks' in change ? { looks: role.looks ?? [] } : {}), ...('inks' in change ? { inks: role.inks ?? [] } : {}),
    ...('voice' in change ? { voice: role.voice ?? null } : {}), ...('note' in change ? { note: role.note ?? '' } : {}), ...('about' in change ? { about: role.about ?? '' } : {}), ...('name' in change ? { name: role.name } : {}),
  };
  try { await roleActions.change(role.id, change); } catch (error) { sayError(roleTrouble(error, t)); return false; }
  if (words) say(words, { undo: () => roleActions.change(role.id, was) });
  return true;
}

/** Another look of it, without pictures yet; the first one has a name from then on. */
export async function addLook(role: Role, name: string, words: Words, t: (key: string) => string): Promise<string | null> {
  const subject = subjectIs(role);
  if (!HAS_LOOKS.includes(subject)) return null;
  const id = `l${Date.now().toString(36)}`;
  const first: RoleLook[] = role.looks?.length ? role.looks : [{ id: 'l0', name: words(`first_${subject}` as SubjectWord) }];
  return await changeRole(role, { looks: [...first, { id, name }] }, t) ? id : null;
}

/* ── drawn for it ── */

/** One on its way: which of its views, of which look. `failed`: it did not come. */
export interface Coming { job: number; view: string; look: string; name: string; failed?: string }
const comingCell = cell<Readonly<Record<string, readonly Coming[]>>>({}, true);
const NONE: readonly Coming[] = [];
export const useComing = (id: string): readonly Coming[] => comingCell.use()[id] ?? NONE;
const setComing = (id: string, next: (had: readonly Coming[]) => readonly Coming[]) => {
  const { [id]: had = NONE, ...rest } = comingCell.get();
  const now = next(had);
  comingCell.set(now.length ? { ...rest, [id]: now } : rest);
};
/** Those that did not come are no longer shown. */
export const letGoFailed = (id: string, one?: Coming): void => setComing(id, (had) => had.filter((each) => !each.failed || (one && each !== one)));
let jobs = 0;

/** Views of it drawn, whichever page one is on meanwhile: each is there as soon as it is drawn. `how.views` none: those the look lacks. */
export async function drawInto(role: Role, how: { views?: readonly string[] | undefined; look?: string | undefined; words?: string | undefined; name?: string | undefined }, t: (key: string) => string): Promise<void> {
  const looks = looksIn(role);
  const at = looks.find((one) => one.id === how.look) ?? looks[0]!;
  const look = how.look ?? at.id;
  const views = how.views ?? lacks(subjectIs(role), at.pictures);
  if (!views.length) return;
  const job = (jobs += 1);
  const name = how.name ?? '';
  letGoFailed(role.id);
  setComing(role.id, (had) => [...had, ...views.map((view) => ({ job, view, look, name }))]);
  const gone = (view: string, failed?: string) => setComing(role.id, (had) => had.flatMap((one) => (one.job !== job || one.view !== view || one.failed ? [one] : failed ? [{ ...one, failed }] : [])));
  try {
    const id = await roleActions.more(role.id, { views, ...(look ? { look } : {}), ...(how.words ? { words: how.words } : {}), ...(name ? { name } : {}) });
    const seen = new Set<number>();
    for (;;) {
      await new Promise((done) => setTimeout(done, 1200));
      const now = await roleActions.drawn(id);
      if (now.pictures.some((one, i) => one && !seen.has(i))) await readRoles();
      now.pictures.forEach((one, i) => {
        if (!one || seen.has(i)) return;
        seen.add(i);
        gone(views[i]!, 'failed' in one ? t(one.failed === 'balance' ? 'libraryPage.drawNoCredits' : 'libraryPage.drawFailed') : undefined);
      });
      if (!now.left) break;
    }
  } catch (error) {
    sayError(roleTrouble(error, t));
    setComing(role.id, (had) => had.filter((one) => one.job !== job));
  }
}

/** Its pictures by what they show, for a menu of them. */
export const viewsOf = (role: Role): readonly string[] => VIEWS[subjectIs(role)];
export const wordsIn = (lang: Language): Words => (key, values) => subjectWord(lang, key, values);
export function useSaid(): { t: (key: string) => string; words: Words } {
  const t = useT();
  const lang = useLanguage();
  const words = React.useCallback<Words>((key, values) => subjectWord(lang, key, values), [lang]);
  return { t, words };
}
export type { PictureSays };
