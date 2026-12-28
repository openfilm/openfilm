/**
 * The second level under a group of the Community's films (lib/film-kinds): its kinds, and at the right the styles its
 * films have; under the styles' own place, the styles. The same on the home's inspiration and on the Films page, in the
 * colour of the words around it. Only what some film has; nothing while no group is chosen.
 */
import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { useT } from '@/i18n';
import { isPicked, kindsAmong, STYLES, stylesAmong, type FilmPick, type FilmSorted } from '@/lib/film-kinds';
import { useKindName } from '@/lib/film-pages';
import { ContextMenu } from '../ContextMenu';
import styles from './FilmKinds.module.css';

export function FilmKinds({ films, pick, onPick, className }: { films: readonly FilmSorted[]; pick: FilmPick; onPick: (pick: FilmPick) => void; className?: string }) {
  const t = useT();
  const name = useKindName();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  if (!pick.group) return null;
  const own = pick.group === STYLES;
  const field = own ? 'style' : 'kind';
  const looks = stylesAmong(films, pick);
  const ids = own ? looks : kindsAmong(films, pick.group);
  /* a kind with no film of the style chosen lets go of the style */
  const choose = (id: string) => { const next = { ...pick, [field]: id }; onPick(films.some((f) => isPicked(f, next)) ? next : { ...next, style: '' }); };
  return (
    <div className={className ? `${styles.row} ${className}` : styles.row} role="group" aria-label={name(pick.group)} data-film-kinds={pick.group}>
      {['', ...ids].map((id) => (
        <button key={id} type="button" className={styles.kind} aria-pressed={pick[field] === id} data-film-kind={id} onClick={() => choose(id)}>
          {id ? name(id) : t('communityHome.profileAll')}
        </button>
      ))}
      {own || !looks.length ? null : (
        <button ref={trigger} type="button" className={`${styles.kind} ${styles.look}`} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-film-style={pick.style} data-on={pick.style ? '' : undefined}
          onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: box.right, y: box.bottom + 6 }); }}>
          {name(pick.style || STYLES)}<ChevronDown size={14} strokeWidth={2} aria-hidden />
        </button>
      )}
      {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" trigger={trigger} onClose={() => setMenu(null)}
        items={['', ...looks].map((id) => ({ id: id || 'any', label: id ? name(id) : t('communityHome.profileAll'), checked: pick.style === id, onSelect: () => onPick({ ...pick, style: id }) }))} /> : null}
    </div>
  );
}
