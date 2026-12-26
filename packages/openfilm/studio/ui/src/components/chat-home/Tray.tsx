/**
 * What is picked on Chat's home, in a drawer that comes out under the place to write: a tab for each, and of the one in
 * front what it makes (its cover, which opens all there is to say of it), what it does, a few things one could say to it,
 * and what is its alone: the file it cannot go without, what there is to choose, a service to connect, a voice to hear.
 * So there is one place for each: what was pressed is under the words, the files one brought are over them.
 *
 * It is as high whatever is in front, so that nothing under it moves as one goes from one to the next.
 */
import * as React from 'react';
import { ArrowUpRight, Check, ChevronDown, ChevronRight, CornerDownRight, ImagePlus, Loader2, Pause, Play, Plug, Video, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { TAKES, placed, type HeldFile } from '@/lib/held-files';
import type { ThingId } from '@/lib/home-page';
import type { HostConnector } from '@/lib/host';
import { choicesOf, languageSaid, type PickId } from '@/lib/scene-picks';
import { asksOf, linkIn, picksOf, type FileBlank, type FileCalled, type Picked } from '@/lib/scenes';
import { ContextMenu } from '../ContextMenu';
import { HeldThumb } from './HeldFiles';
import type { Hearing } from './hearing';
import { Stand, ThingCover, hasCover, usePlaying } from './ThingCover';
import { hasMore, ThingIcon, triesOf, type Thing } from './things';
import { lackingOf } from './use-thing';
import { WatchedFace, WatchedLines, useWatching } from './Watched';
import styles from './Tray.module.css';

export interface TrayProps {
  things: readonly Thing[];
  /** the one in front */
  front: ThingId | undefined; onFront: (id: ThingId) => void;
  picked: Readonly<Partial<Record<ThingId, Picked>>>; onPick: (id: ThingId, pick: PickId, choice: string) => void;
  files: readonly HeldFile[]; words: string;
  onFile: (ask: FileBlank) => void;
  /** a connector's, while it is not connected (null: it is, or needs not be) */
  connector: (thing: Thing) => { state: HostConnector | undefined; busy: boolean } | null; onConnect: (thing: Thing) => void;
  hearing: Hearing;
  /** asked for what is missing: it shakes, again each time */
  asked: number;
  onSay: (words: string, thing: Thing) => void; onView: (thing: Thing) => void; onRemove: (thing: Thing) => void;
}

/* as many tabs as have their names beside their icons; of more, only the one in front has */
const NAMED = 4;
/* the drawer goes back this long */
const CLOSES = 300;

/** What is chosen of a few, with the others in its menu. */
function Choice({ id, value, onPick }: { id: PickId; value: string | undefined; onPick: (choice: string) => void }) {
  const t = useT();
  const language = useLanguage();
  const button = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number; top: number } | null>(null);
  const said = (choice: string) => (id === 'language' ? languageSaid(choice, language) : t(`chatPick.${id}_${choice}`));
  return (
    <>
      <button ref={button} type="button" className={styles.choice} aria-haspopup="menu" aria-expanded={Boolean(at)} aria-label={t(`chatPick.${id}`)} title={t(`chatPick.${id}`)} data-tray-choice={id}
        onClick={() => { const box = button.current!.getBoundingClientRect(); setAt(at ? null : { x: box.left, y: box.bottom + 6, top: box.top - 6 }); }}>
        <span>{t(`chatPick.${id}`)}</span>{value ? said(value) : null}<ChevronDown size={13} strokeWidth={2} aria-hidden />
      </button>
      {at ? <ContextMenu x={at.x} y={at.y} flipTo={at.top} trigger={button} items={choicesOf(id, language).map((choice) => ({ id: choice, label: said(choice), checked: choice === value, onSelect: () => onPick(choice) }))} onClose={() => setAt(null)} /> : null}
    </>
  );
}

/** What one of ours is made of: the files held that go into it, or the place for what it cannot go without. */
function Material({ ask, calls, files, needed, asked, onFile }: { ask: FileBlank; calls: FileCalled | undefined; files: readonly HeldFile[]; needed: boolean; asked: number; onFile: () => void }) {
  const t = useT();
  const Mark = ask === 'video' || ask === 'footage' ? Video : ImagePlus;
  if (files.length) {
    return (
      <button type="button" className={styles.given} onClick={onFile} data-tray-given={ask}>
        <span>{files.slice(0, 3).map((file) => <HeldThumb key={file.key} file={file} />)}</span>{t('homePage.given').replace('{n}', String(files.length))}<Check size={13} strokeWidth={2.4} aria-hidden />
      </button>
    );
  }
  return (
    <button key={needed ? asked : 'may'} type="button" className={styles.need} data-needed={needed || undefined} data-asked={(needed && asked) || undefined} onClick={onFile} data-home-file={needed ? ask : undefined}>
      <Mark size={15} strokeWidth={1.8} aria-hidden />{t(ask === 'video' ? 'homePage.pickVideo' : `chatHome.pick_${calls ?? ask}`)}
    </button>
  );
}

function Front({ thing, picked, files, words, asked, connector, hearing, onPick, onFile, onConnect, onSay, onView }: Omit<TrayProps, 'things' | 'front' | 'onFront' | 'picked' | 'onPick' | 'connector' | 'onConnect' | 'onSay' | 'onView' | 'onRemove'> & {
  thing: Thing; picked: Picked; connector: { state: HostConnector | undefined; busy: boolean } | null;
  onPick: (id: PickId, choice: string) => void; onConnect: () => void; onSay: (words: string) => void; onView: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  const { playing, on } = usePlaying();
  const scene = thing.kind === 'scene' ? thing.scene : null;
  /* what it is made of: the first file it asks for, and any other there is one of */
  const asks = scene ? asksOf(scene).filter((ask): ask is FileBlank => ask in TAKES) : [];
  /* every file held goes with what is said: all that are of a kind it asks for are its */
  const givenTo = (ask: FileBlank) => (scene ? files.filter((file) => placed(asksOf(scene), {}, [file])[ask]) : []);
  const [lacking] = lackingOf([thing], files, words);
  const linked = scene?.needs === 'video' && !lacking && !givenTo('video').length;
  /* the video to follow is watched as soon as there is one, by its link or held, and stands in the place of ours */
  const it = useWatching(linked ? linkIn(words) : scene?.needs === 'video' ? givenTo('video')[0]?.path ?? '' : '');
  const material = asks.filter((ask, i) => (i === 0 && !linked) || givenTo(ask).length > 0);
  const picks = scene ? picksOf(scene) : [], heard = hearing.can(thing), sounds = hearing.now?.id === thing.id;
  const more = material.length + picks.length > 0 || Boolean(connector) || heard;
  const tries = triesOf(thing, language, t).slice(0, more ? 2 : 3);
  const face = it ? <WatchedFace it={it} /> : hasCover(thing) ? <ThingCover thing={thing} playing={playing} /> : <Stand thing={thing} size={54} />;
  return (
    <div className={styles.front} {...on}>
      {hasMore(thing) ? (
        <button type="button" className={styles.face} aria-label={t('homePage.viewOne').replace('{name}', thing.name)} onClick={onView} data-tray-face="">{face}<i aria-hidden><ArrowUpRight size={14} strokeWidth={2.2} /></i></button>
      ) : <span className={styles.face} data-tray-face="">{face}</span>}
      <div className={styles.told}>
        {it ? <WatchedLines it={it} /> : <p title={thing.said ?? thing.gist}>{thing.gist}</p>}
        {tries.length && !it ? <ul>{tries.map((line) => <li key={line}><button type="button" title={line} onClick={() => onSay(line)} data-try=""><CornerDownRight size={14} strokeWidth={1.8} aria-hidden /><span>{line}</span></button></li>)}</ul> : null}
        {more ? (
          <div className={styles.set} data-many={material.length + picks.length + Number(Boolean(connector)) > 3 || undefined}>
            {material.map((ask) => <Material key={ask} ask={ask} calls={scene?.needs === ask ? scene.calls : undefined} files={givenTo(ask)} needed={lacking?.ask === ask} asked={asked} onFile={() => onFile(ask)} />)}
            {connector ? (
              <button key={asked} type="button" className={styles.connect} data-asked={asked || undefined} disabled={connector.busy} onClick={onConnect} data-home-connect="">
                {connector.busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Plug size={14} strokeWidth={2} aria-hidden />}{t(connector.busy ? 'homePage.connecting' : 'homePage.connect')}
              </button>
            ) : null}
            {heard ? (
              <button type="button" className={styles.choice} aria-pressed={sounds} onClick={() => hearing.hear(thing)} data-tray-hear="">
                {sounds && hearing.now?.coming ? <Loader2 size={13} className="animate-spin" aria-hidden /> : sounds ? <Pause size={13} fill="currentColor" strokeWidth={0} aria-hidden /> : <Play size={13} fill="currentColor" strokeWidth={0} aria-hidden />}{t(sounds ? 'homePage.quietNow' : 'homePage.hearIt')}
              </button>
            ) : null}
            {picks.map((id) => <Choice key={id} id={id} value={picked[id]} onPick={(choice) => onPick(id, choice)} />)}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function Tray({ things, front, onFront, picked, onPick, connector, onConnect, onSay, onView, onRemove, ...told }: TrayProps) {
  const t = useT();
  const open = things.length > 0;
  /* what was in it is seen going back with it */
  const last = React.useRef(things), [closing, setClosing] = React.useState(false);
  if (open) last.current = things;
  React.useEffect(() => {
    if (open) { setClosing(true); return undefined; }
    const gone = window.setTimeout(() => setClosing(false), CLOSES);
    return () => window.clearTimeout(gone);
  }, [open]);
  /* it comes out from nothing: closed for the first moment it is there */
  const [out, setOut] = React.useState(false);
  React.useEffect(() => { const frame = requestAnimationFrame(() => setOut(open)); return () => cancelAnimationFrame(frame); }, [open]);
  const shown = open ? things : last.current, at = shown.find(({ id }) => id === front) ?? shown.at(-1);
  const tabs = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { tabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [at?.id]);
  if ((!open && !closing) || !at) return null;
  const turn = (event: React.KeyboardEvent, thing: Thing) => {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (event.key === 'Backspace' || event.key === 'Delete') { event.preventDefault(); event.stopPropagation(); onRemove(thing); return; }
    if (!by) return;
    event.preventDefault();
    const next = shown[(shown.indexOf(thing) + by + shown.length) % shown.length]!;
    onFront(next.id);
    requestAnimationFrame(() => tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
  };
  return (
    <div className={styles.tray} data-open={(open && out) || undefined} inert={!open} data-home-tray="">
      <div className={styles.inside}>
        <div className={styles.head}>
          <div ref={tabs} role="tablist" aria-label={t('homePage.using')} className={styles.tabs} data-many={shown.length > NAMED || undefined}>
            {shown.map((thing) => {
              const wants = lackingOf([thing], told.files, told.words).length > 0 || Boolean(connector(thing));
              return (
                <span key={thing.id} className={styles.tab} data-front={thing.id === at.id || undefined} data-home-using={thing.id}>
                  <button type="button" role="tab" aria-selected={thing.id === at.id} tabIndex={thing.id === at.id ? 0 : -1} title={thing.name} onClick={() => onFront(thing.id)} onKeyDown={(event) => turn(event, thing)}>
                    <span data-face="" data-wants={wants || undefined}><ThingIcon thing={thing} size={22} /></span><b>{thing.name}</b>
                  </button>
                  <button type="button" tabIndex={-1} aria-label={t('homePage.putAway').replace('{name}', thing.name)} onClick={() => onRemove(thing)} data-put-away=""><X size={13} strokeWidth={2.2} aria-hidden /></button>
                </span>
              );
            })}
          </div>
          {hasMore(at) ? <button type="button" className={styles.all} onClick={() => onView(at)} data-tray-view="">{t('homePage.details')}<ChevronRight size={14} strokeWidth={2} aria-hidden /></button> : null}
        </div>
        <Front key={at.id} {...told} thing={at} picked={picked[at.id] ?? {}} connector={connector(at)} onPick={(id, choice) => onPick(at.id, id, choice)} onConnect={() => onConnect(at)} onSay={(words) => onSay(words, at)} onView={() => onView(at)} />
      </div>
    </div>
  );
}
