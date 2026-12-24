/**
 * What is picked on Chat's home, over the words in the place to write: a chip for each, with its icon, its name and what
 * is chosen for it. Pressed, one has what there is to choose, what it is, and the way out; × takes it out as well.
 * After them stands what they cannot go without, as empty places for it, each once (Need).
 */
import * as React from 'react';
import { ChevronDown, Compass, ImagePlus, Loader2, Plug, Video, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import type { HostConnector } from '@/lib/host';
import { choicesOf, languageSaid, type PickId } from '@/lib/scene-picks';
import { picksOf, type Picked } from '@/lib/scenes';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { ThingIcon, type Thing } from './things';
import { chosenOf, type Lacking } from './use-thing';
import styles from './Home.module.css';

/** The file they cannot go without, while there is none. `asked`: it shakes, again each time. */
export function Need({ lacking, asked, onFile }: { lacking: Lacking; asked: number; onFile: () => void }) {
  const t = useT();
  const Mark = lacking.ask === 'video' || lacking.ask === 'footage' ? Video : ImagePlus;
  return (
    <button key={asked} type="button" className={styles.need} data-asked={asked || undefined} onClick={onFile} data-home-file={lacking.ask}>
      <Mark size={17} strokeWidth={1.7} aria-hidden /><span>{t(lacking.ask === 'video' ? 'homePage.pickVideo' : `chatHome.pick_${lacking.calls ?? lacking.ask}`)}</span>
    </button>
  );
}

export function Chip({ thing, picked, connector, asked, onPick, onConnect, onView, onRemove }: {
  thing: Thing; picked: Picked;
  /** a connector's, while it is not connected (null: it is, or needs not be) */
  connector: { state: HostConnector | undefined; busy: boolean } | null;
  asked: number;
  onPick: (id: PickId, choice: string) => void; onConnect: () => void;
  /** what it is, for one that has a page or a dialog */
  onView: (() => void) | undefined;
  onRemove: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  const button = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number; top: number } | null>(null);
  const picks = thing.kind === 'scene' ? picksOf(thing.scene) : [], chosen = chosenOf(thing, picked, language, t);
  const said = (id: PickId, choice: string) => (id === 'language' ? languageSaid(choice, language) : t(`chatPick.${id}_${choice}`));
  const choices = (id: PickId): ContextMenuEntry[] => choicesOf(id, language).map((choice) => ({ id: `${id}-${choice}`, label: said(id, choice), checked: choice === picked[id], onSelect: () => onPick(id, choice) }));
  const items: ContextMenuEntry[] = [
    ...picks.map((id): ContextMenuEntry => ({ id, label: picked[id] ? `${t(`chatPick.${id}`)}：${said(id, picked[id])}`.replace('：', language === 'zh-CN' || language === 'ja' ? '：' : ': ') : t(`chatPick.${id}`), submenu: choices(id) })),
    { id: 'line', separator: true },
    ...(onView ? [{ id: 'view', label: t('homePage.about'), icon: <Compass size={15} />, onSelect: onView }] : []),
    { id: 'out', label: t('homePage.takeOut'), icon: <X size={15} />, onSelect: onRemove },
  ];
  return (
    <span className={styles.chip} data-home-using={thing.id}>
      <button ref={button} type="button" title={thing.name} aria-haspopup="menu" aria-expanded={Boolean(at)} data-chip=""
        onClick={() => { const box = button.current!.getBoundingClientRect(); setAt(at ? null : { x: box.left, y: box.bottom + 6, top: box.top - 6 }); }}>
        <span data-face=""><ThingIcon thing={thing} size={24} /></span><b>{thing.name}</b>
        {chosen.length ? <small>{chosen.slice(0, 2).join(' · ')}</small> : null}
        {picks.length ? <ChevronDown size={13} strokeWidth={2.1} aria-hidden /> : null}
      </button>
      {connector ? <button key={asked} type="button" className={styles.connect} data-asked={asked || undefined} disabled={connector.busy} onClick={onConnect} data-home-connect="">
        {connector.busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Plug size={13} strokeWidth={2} aria-hidden />}{t(connector.busy ? 'homePage.connecting' : 'homePage.connect')}</button> : null}
      <button type="button" aria-label={t('homePage.putAway').replace('{name}', thing.name)} onClick={onRemove} data-put-away=""><X size={14} strokeWidth={2.1} aria-hidden /></button>
      {at ? <ContextMenu x={at.x} y={at.y} flipTo={at.top} trigger={button} items={items} onClose={() => setAt(null)} /> : null}
    </span>
  );
}
