/** How the files are laid out, all of it in what one button opens: on the wall or as a list, how large, with their names or without, and in what order. */
import * as React from 'react';
import { Check, LayoutGrid, List, Minus, Plus, WandSparkles } from 'lucide-react';
import { useSpaceText } from '@/i18n/library-files';
import { useT } from '@/i18n';
import { nextSize } from '@/lib/wall-layout';
import { Popover } from '../Popover';
import { SettingsSwitch } from '../settings/ui';
import css from './arrange.module.css';
import page from './page.module.css';
import { setFileView, SIZES, SORTS, useFileView } from './view';
import { looksCell } from './Wall';

const STEP = 0.2;
/** How large the things are: drawn along, or a step at a time with − and ＋. `off`: as they are shown now they have one size. */
export function Zoom({ size, of, onSize, looks = String, least = false, most = false, off = false }: { off?: boolean; /** no smaller or no larger can be seen here, before the end is reached */ least?: boolean; most?: boolean; size: number; of: { min: number; max: number }; onSize: (size: number) => void; /** how the things look at a size: a press goes on until they look another way */ looks?: (size: number) => string }) {
  const words = useSpaceText();
  const step = (by: number) => onSize(nextSize(size, by, of, looks));
  return <div className={css.zoom} role="group" aria-label={words('size')} data-library-size="" data-off={off ? '' : undefined}>
    <button type="button" className={page.icon} data-library-smaller="" title={words('smaller')} aria-label={words('smaller')} disabled={off || least || size <= of.min} onClick={() => step(-STEP)}><Minus size={14} strokeWidth={1.8} aria-hidden /></button>
    <input type="range" disabled={off} min={of.min} max={of.max} step={0.05} value={size} title={words('size')} aria-label={words('size')} style={{ '--at': `${((size - of.min) / (of.max - of.min)) * 100}%` } as React.CSSProperties}
      onChange={(event) => onSize(event.target.valueAsNumber)} onDoubleClick={() => onSize(1)} />
    <button type="button" className={page.icon} data-library-larger="" title={words('larger')} aria-label={words('larger')} disabled={off || most || size >= of.max} onClick={() => step(STEP)}><Plus size={14} strokeWidth={1.8} aria-hidden /></button>
  </div>;
}
function SizeSlider({ off }: { off: boolean }) {
  const { size } = useFileView();
  return <Zoom off={off} size={size} of={SIZES} onSize={(next) => setFileView({ size: next })} looks={(next) => looksCell.get()?.(next / size) ?? String(next)} />;
}

/** `onTidy`: what puts all of them in order; `news`: there is something new for it. */
export function ArrangeButton({ audio = false, onTidy, news = false }: { audio?: boolean; onTidy?: (() => void) | undefined; news?: boolean }) {
  const t = useT();
  const words = useSpaceText();
  const [open, setOpen] = React.useState(false);
  const { as, named, sort, grouped } = useFileView();
  const wall = as === 'wall';
  const Now = wall ? LayoutGrid : List;
  const row = (name: string, on: boolean, can: boolean, onChange: (on: boolean) => void) => <div className={css.names} data-off={can ? undefined : ''}><span>{name}</span><SettingsSwitch label={name} checked={on} disabled={!can} onChange={onChange} /></div>;
  return (
    <Popover open={open} onOpenChange={setOpen} align="end" clampToViewport trigger={
      <button type="button" className={`${page.icon} ${page.dotted}`} aria-expanded={open} aria-haspopup="dialog" data-library-arrange="" title={t('libraryPage.arrange')} aria-label={t('libraryPage.arrange')}><Now size={16} strokeWidth={1.8} aria-hidden />{news ? <i title={t('libraryPage.tidySome')} /> : null}</button>
    }>
      <div className={css.panel} role="dialog" aria-label={t('libraryPage.arrange')} data-library-arrange-panel="">
        <div className={css.ways} role="radiogroup" aria-label={t('libraryPage.layout')}>
          {([['wall', LayoutGrid], ['list', List]] as const).map(([way, Icon]) => <button key={way} type="button" role="radio" aria-checked={as === way} data-as={way} onClick={() => setFileView({ as: way })}><Icon size={15} strokeWidth={1.7} aria-hidden />{t(`libraryPage.as_${way}`)}</button>)}
        </div>
        {/* every row stays where it is, whatever is pressed: what does nothing now is dimmed, not taken away from under the pointer */}
        {audio ? null : <div className={css.shown}>
          <SizeSlider off={!wall} />
          {row(t('libraryPage.showNames'), named, wall, (on) => setFileView({ named: on }))}
          {row(words('groupFiles'), grouped, wall && (sort === 'new' || sort === 'old'), (on) => setFileView({ grouped: on }))}
        </div>}
        <hr />
        <div role="radiogroup" aria-label={t('libraryPage.sort')}>
          {SORTS.map((one) => <button key={one} type="button" className={css.order} role="radio" aria-checked={sort === one} data-sort={one} onClick={() => setFileView({ sort: one })}><span>{t(`libraryPage.sort_${one}`)}</span>{sort === one ? <Check size={14} strokeWidth={2} aria-hidden /> : null}</button>)}
        </div>
        {onTidy ? <>
          <hr />
          <button type="button" className={`${css.order} ${page.dotted}`} data-library-tidy="" onClick={() => { setOpen(false); onTidy(); }}><span className={css.tidy}><WandSparkles size={14} strokeWidth={1.8} aria-hidden />{t('libraryPage.tidy')}</span>{news ? <i title={t('libraryPage.tidySome')} /> : null}</button>
        </> : null}
      </div>
    </Popover>
  );
}
