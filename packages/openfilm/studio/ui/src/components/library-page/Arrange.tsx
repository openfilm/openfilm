/** How the files are laid out: on the wall or as a list, how large, with their names or without, and in what order. */
import * as React from 'react';
import { Check, Image, LayoutGrid, List, Minus, PanelsTopLeft, Plus, WandSparkles } from 'lucide-react';
import { useSpaceText } from '@/i18n/library-files';
import { useT } from '@/i18n';
import { Popover } from '../Popover';
import { SettingsSwitch } from '../settings/ui';
import css from './arrange.module.css';
import page from './page.module.css';
import { setFileView, SIZES, SORTS, useFileView } from './view';

/** How large the pictures are, over them. */
export function SizeSlider() {
  const words = useSpaceText();
  const { size } = useFileView();
  return <label className={css.zoom} title={words('size')} data-library-size="">
    <Minus size={14} strokeWidth={1.8} aria-hidden />
    <input type="range" min={SIZES.min} max={SIZES.max} step={0.05} value={size} aria-label={words('size')} style={{ '--at': `${((size - SIZES.min) / (SIZES.max - SIZES.min)) * 100}%` } as React.CSSProperties}
      onChange={(event) => setFileView({ size: event.target.valueAsNumber })} onDoubleClick={() => setFileView({ size: 1 })} />
    <Plus size={14} strokeWidth={1.8} aria-hidden />
  </label>;
}

/** `onTidy`: what puts all of them in order; `news`: there is something new for it. */
export function ArrangeButton({ audio = false, onTidy, news = false }: { audio?: boolean; onTidy?: (() => void) | undefined; news?: boolean }) {
  const t = useT();
  const words = useSpaceText();
  const [open, setOpen] = React.useState(false);
  const { as, size, named, sort, grouped } = useFileView();
  /* how large they are is set over them, where there is room for that */
  const over = open && Boolean(document.querySelector('[data-library-size]')?.getClientRects().length);
  return (
    <Popover open={open} onOpenChange={setOpen} align="end" clampToViewport trigger={
      <button type="button" className={`${page.icon} ${page.dotted}`} aria-expanded={open} aria-haspopup="dialog" data-library-arrange="" title={t('libraryPage.arrange')} aria-label={t('libraryPage.arrange')}><PanelsTopLeft size={17} strokeWidth={1.6} aria-hidden />{news ? <i title={t('libraryPage.tidySome')} /> : null}</button>
    }>
      <div className={css.panel} role="dialog" aria-label={t('libraryPage.arrange')} data-library-arrange-panel="">
        <div className={css.ways} role="radiogroup" aria-label={t('libraryPage.layout')}>
          {([['wall', LayoutGrid], ['list', List]] as const).map(([way, Icon]) => <button key={way} type="button" role="radio" aria-checked={as === way} data-as={way} onClick={() => setFileView({ as: way })}><Icon size={15} strokeWidth={1.7} aria-hidden />{t(`libraryPage.as_${way}`)}</button>)}
        </div>
        {as === 'wall' && !audio ? <>
          {over ? null : <label className={css.size}><Image size={13} strokeWidth={1.8} aria-hidden /><input type="range" min={SIZES.min} max={SIZES.max} step={0.05} value={size} aria-label={t('libraryPage.pictureSize')} onChange={(event) => setFileView({ size: Number(event.target.value) })} /><Image size={18} strokeWidth={1.6} aria-hidden /></label>}
          <div className={css.names}><span>{t('libraryPage.showNames')}</span><SettingsSwitch label={t('libraryPage.showNames')} checked={named} onChange={(on) => setFileView({ named: on })} /></div>
          {sort === 'new' || sort === 'old' ? <div className={css.names}><span>{words('groupFiles')}</span><SettingsSwitch label={words('groupFiles')} checked={grouped} onChange={on => setFileView({ grouped: on })} /></div> : null}
        </> : null}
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
