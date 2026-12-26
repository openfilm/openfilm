/** ＋ on what is ready-made: put among one's own; ✓ there, and pressed again it is taken out. The same mark on every kind, as on the home's cards. */
import { Check, LoaderCircle, Plus } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { brandActions, type Brand } from '@/lib/library-brands';
import type { Role } from '@/lib/library-roles';
import { say, sayError } from '@/lib/library-undo';
import { dropRole } from './role-acts';
import { turnReadyBrand, turnReadyRole, useBeingAdded, useOwnBrand, useOwnRole } from './subject-ready';
import css from './subjects.module.css';
import type { Thing } from './things';
import { fillIn } from './words';

/** One's own copy of a brand taken out, wherever one is. */
async function dropCopy(brand: Brand, t: (key: string) => string): Promise<void> {
  try { await brandActions.drop(brand.id); } catch { sayError(t('libraryPage.failed')); return; }
  say(fillIn(t('libraryPage.brandGone'), { name: brand.name }), { undo: () => brandActions.back(brand.id) });
}
const NO_ROLE = { id: '' } as Role, NO_BRAND = { id: '' } as Brand;
/** Whether one's own has it, and what ＋ does; nothing for what is one's own itself. */
export function useTake(thing: Thing | null): { own: Role | Brand | undefined; busy: boolean; turn: () => Promise<void> } | null {
  const t = useT();
  const lang = useLanguage();
  const role = thing?.kind === 'role' && thing.role.ready ? thing.role : null;
  const brand = thing?.kind === 'brand' && thing.brand.ready ? thing.brand : null;
  const ownRole = useOwnRole(role ?? NO_ROLE), ownBrand = useOwnBrand(brand ?? NO_BRAND);
  const busy = useBeingAdded(role?.id ?? brand?.id ?? '');
  if (role) return { own: ownRole, busy, turn: () => turnReadyRole(role, lang, t, (own) => dropRole(own, t)) };
  if (brand) return { own: ownBrand, busy, turn: () => turnReadyBrand(brand, lang, t, (own) => dropCopy(own, t)) };
  return null;
}
export function Take({ thing }: { thing: Thing }) {
  const t = useT();
  const take = useTake(thing);
  if (!take) return null;
  const words = t(take.own ? 'homeTools.unkeepIt' : 'homeTools.keepIt');
  return <button type="button" className={css.take} aria-pressed={Boolean(take.own)} aria-label={`${words} ${thing.name}`} title={words} disabled={take.busy} data-library-take="" onDoubleClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}
    onKeyDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); void take.turn(); }}>{take.busy ? <LoaderCircle size={15} strokeWidth={1.8} /> : take.own ? <Check size={15} strokeWidth={2} /> : <Plus size={16} strokeWidth={1.8} />}</button>;
}
