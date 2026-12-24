/** What can be done to a brand from its page, its menu and the rows it is dropped on alike. */
import type { Project } from '@/api';
import { api } from '@/api';
import { lookup } from '@/i18n';
import { brandActions, type Brand, type BrandChange, wasOf } from '@/lib/library-brands';
import { readFilms } from '@/lib/library-put';
import { say, sayError } from '@/lib/library-undo';
import { openProject } from '@/lib/navigate';
import { sideHistory } from '@/lib/side-history';
import { askCell } from './ask';
import { brandTrouble } from './BrandNew';
import type { Desk } from './desk';
import { fillIn } from './words';

const t = lookup;
/** Changed; `words`: said, with its way back. */
export async function changeBrand(brand: Brand, change: BrandChange, words?: string): Promise<boolean> {
  try { await brandActions.change(brand.id, change); } catch { sayError(t('libraryPage.failed')); return false; }
  if (words) say(words, { undo: () => brandActions.change(brand.id, wasOf(brand, change)) });
  return true;
}
export function renameBrand(brand: Brand): void {
  askCell.set({
    title: t('libraryPage.brandName'), value: brand.name, action: t('libraryPage.save'),
    run: async (name) => { if (name !== brand.name && await changeBrand(brand, { name })) say(fillIn(t('libraryPage.renamed'), { name }), { undo: () => brandActions.change(brand.id, { name: brand.name }) }); },
  });
}
/** Gone, with a way back. */
export async function dropBrand(desk: Pick<Desk, 'go'>, brand: Brand): Promise<void> {
  try { await brandActions.drop(brand.id); } catch { sayError(t('libraryPage.failed')); return; }
  desk.go({ kind: 'brand', at: '' });
  say(fillIn(t('libraryPage.brandGone'), { name: brand.name }), { undo: async () => { await brandActions.back(brand.id); desk.go({ kind: 'brand', at: brand.id }); } });
}
/** Another logo, or an opening or ending of one's own; what was there before is a step away. */
export async function giveBrand(brand: Brand, of: 'mark' | 'opening' | 'ending', path: string): Promise<boolean> {
  if (!path) return false;
  /* a brand without colors takes them from its first logo: they go again with it */
  const was: BrandChange = of === 'mark' ? { mark: brand.mark ?? null, ...(brand.inks.length ? {} : { inks: [] }) } : { films: { [of]: brand.films?.[of] ?? null } };
  try { await brandActions.file(brand.id, of, path); } catch (error) { sayError(of === 'mark' ? brandTrouble(error, t) : t('libraryPage.brandFilmUnread')); return false; }
  say(t(`libraryPage.brandGiven_${of}`), { undo: () => brandActions.change(brand.id, was) });
  return true;
}
/** Into a film: its logo, opening, ending, corner mark, name strap and music, or these parts of it. */
export async function putBrand(desk: Pick<Desk, 'projectId'>, brand: Brand, film: Project, parts?: readonly string[]): Promise<void> {
  const open = film.id === desk.projectId ? { label: t('libraryPage.backToFilm'), run: () => sideHistory.leave() } : { label: t('libraryPage.openFilm'), run: () => openProject(film.id) };
  try {
    const { fresh } = await brandActions.into(brand.id, film.id, { person: t('libraryPage.brandPerson'), role: t('libraryPage.brandPersonRole') }, parts);
    if (!fresh.length) { say(fillIn(t('libraryPage.brandInAlready'), { film: film.name }), { also: open }); return; }
    say(fillIn(t('libraryPage.brandIn'), { name: brand.name, film: film.name }), { undo: () => brandActions.outOf(film.id, fresh), also: open });
  } catch { sayError(fillIn(t('libraryPage.putFailed'), { film: film.name })); }
}
/** A new film, with it in it. */
export async function putBrandInNew(desk: Pick<Desk, 'projectId'>, brand: Brand): Promise<void> {
  try { const film = await api.newProject(); await readFilms(); await putBrand(desk, brand, film); } catch { sayError(t('libraryPage.beginFailed')); }
}
