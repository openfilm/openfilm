/**
 * Something picked on Chat's home, as the page is while it is: over the place to write its icon, come from where it was
 * pressed, with its name and what it does (UseHead); in the place to write what it cannot go without, as an empty place
 * for it (Need); and beside the buttons there what is to choose for it, each on a menu with one taken already
 * (UseTools). × puts it away, and the home is there again.
 */
import * as React from 'react';
import { ChevronDown, ImagePlus, Loader2, Plug, Video, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import type { HostConnector } from '@/lib/host';
import { choicesOf, languageSaid, type PickId } from '@/lib/scene-picks';
import { picksOf, type FileBlank, type FileCalled, type Picked } from '@/lib/scenes';
import { ContextMenu } from '../ContextMenu';
import { ThingIcon, type Thing } from './things';
import styles from './Home.module.css';

const FACE = 68;

export function UseHead({ thing, from, onAbout, onClose }: {
  thing: Thing;
  /** where its icon was as it was pressed */
  from: DOMRect | undefined;
  onAbout: (() => void) | undefined; onClose: () => void;
}) {
  const t = useT();
  const face = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    const el = face.current;
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const to = el.getBoundingClientRect();
    el.animate(from ? [{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width})` }, { transform: 'none' }] : [{ transform: 'scale(.8)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: from ? 380 : 240, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  }, [thing.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={styles.head} data-home-using={thing.id}>
      <span ref={face} className={styles.face}><ThingIcon thing={thing} size={FACE} /></span>
      <h1 key={thing.id}>
        <span>{thing.name}<button type="button" aria-label={t('homePage.putAway').replace('{name}', thing.name)} onClick={onClose} data-put-away=""><X size={16} strokeWidth={2} aria-hidden /></button></span>
        {thing.gist ? <small>{thing.gist}{onAbout ? <button type="button" onClick={onAbout} data-home-preview="">{t('homePage.intro')}</button> : null}</small> : null}
      </h1>
    </div>
  );
}

export interface Lacking { ask: FileBlank; calls: FileCalled | undefined }

/** The file it cannot go without, while there is none: its place among those held. `asked`: it shakes, again each time. */
export function Need({ lacking, asked, onFile }: { lacking: Lacking; asked: number; onFile: () => void }) {
  const t = useT();
  const Mark = lacking.ask === 'video' || lacking.ask === 'footage' ? Video : ImagePlus;
  return (
    <button key={asked} type="button" className={styles.need} data-asked={asked || undefined} onClick={onFile} data-home-file={lacking.ask}>
      <Mark size={20} strokeWidth={1.6} aria-hidden /><span>{t(lacking.ask === 'video' ? 'homePage.pickVideo' : `chatHome.pick_${lacking.calls ?? lacking.ask}`)}</span>
    </button>
  );
}

function Choice({ id, value, onPick }: { id: PickId; value: string | undefined; onPick: (choice: string) => void }) {
  const t = useT();
  const language = useLanguage();
  const button = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number; top: number } | null>(null);
  const said = (choice: string) => (id === 'language' ? languageSaid(choice, language) : t(`chatPick.${id}_${choice}`));
  return (
    <>
      <button ref={button} type="button" className={styles.choice} aria-haspopup="menu" aria-expanded={Boolean(at)} data-scene-choice={id}
        onClick={() => { const box = button.current!.getBoundingClientRect(); setAt(at ? null : { x: box.left, y: box.bottom + 4, top: box.top - 4 }); }}>
        <span>{t(`chatPick.${id}`)}</span>{value ? <b>{said(value)}</b> : null}<ChevronDown size={13} strokeWidth={2} aria-hidden />
      </button>
      {at ? <ContextMenu x={at.x} y={at.y} flipTo={at.top} trigger={button} dense items={choicesOf(id, language).map((choice) => ({ id: choice, label: said(choice), checked: choice === value, onSelect: () => onPick(choice) }))} onClose={() => setAt(null)} /> : null}
    </>
  );
}

export function UseTools({ thing, picked, connector, asked, onPick, onConnect }: {
  thing: Thing; picked: Picked;
  /** a connector's, while it is not connected (null: it is, or needs not be) */
  connector: { state: HostConnector | undefined; busy: boolean } | null;
  asked: number;
  onPick: (id: PickId, choice: string) => void; onConnect: () => void;
}) {
  const t = useT();
  return (
    <>
      {connector ? <button key={asked} type="button" className={styles.connect} data-asked={asked || undefined} disabled={connector.busy} onClick={onConnect} data-home-connect="">
        {connector.busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Plug size={14} strokeWidth={1.9} aria-hidden />}{t(connector.busy ? 'homePage.connecting' : 'homePage.connect')}</button> : null}
      {thing.kind === 'scene' ? picksOf(thing.scene).map((id) => <Choice key={id} id={id} value={picked[id]} onPick={(choice) => onPick(id, choice)} />) : null}
    </>
  );
}
