/** How the files are laid out: on the wall or as a list, how large, with their names or without, and in what order. */
import * as React from 'react';
import { Check, Image, LayoutGrid, List } from 'lucide-react';
import { useT } from '@/i18n';
import { Popover } from '../Popover';
import { SettingsSwitch } from '../settings/ui';
import css from './arrange.module.css';
import page from './page.module.css';
import { setFileView, SIZES, SORTS, useFileView } from './view';

export function ArrangeButton() {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const { as, size, names, sort } = useFileView();
  const Mark = as === 'list' ? List : LayoutGrid;
  return (
    <Popover open={open} onOpenChange={setOpen} align="end" clampToViewport trigger={
      <button type="button" className={`${page.button} ${page.quietButton} ${page.small}`} aria-expanded={open} aria-haspopup="dialog" data-library-arrange=""><Mark size={14} strokeWidth={1.8} aria-hidden />{t('libraryPage.arrange')}</button>
    }>
      <div className={css.panel} role="dialog" aria-label={t('libraryPage.arrange')} data-library-arrange-panel="">
        <div className={css.ways} role="radiogroup" aria-label={t('libraryPage.layout')}>
          {([['wall', LayoutGrid], ['list', List]] as const).map(([way, Icon]) => <button key={way} type="button" role="radio" aria-checked={as === way} data-as={way} onClick={() => setFileView({ as: way })}><Icon size={15} strokeWidth={1.7} aria-hidden />{t(`libraryPage.as_${way}`)}</button>)}
        </div>
        {as === 'wall' ? <>
          <label className={css.size}><Image size={13} strokeWidth={1.8} aria-hidden /><input type="range" min={SIZES.min} max={SIZES.max} step={0.05} value={size} aria-label={t('libraryPage.pictureSize')} onChange={(event) => setFileView({ size: Number(event.target.value) })} /><Image size={18} strokeWidth={1.6} aria-hidden /></label>
          <div className={css.names}><span>{t('libraryPage.showNames')}</span><SettingsSwitch label={t('libraryPage.showNames')} checked={names} onChange={(on) => setFileView({ names: on })} /></div>
        </> : null}
        <hr />
        <div role="radiogroup" aria-label={t('libraryPage.sort')}>
          {SORTS.map((one) => <button key={one} type="button" className={css.order} role="radio" aria-checked={sort === one} data-sort={one} onClick={() => setFileView({ sort: one })}><span>{t(`libraryPage.sort_${one}`)}</span>{sort === one ? <Check size={14} strokeWidth={2} aria-hidden /> : null}</button>)}
        </div>
      </div>
    </Popover>
  );
}
