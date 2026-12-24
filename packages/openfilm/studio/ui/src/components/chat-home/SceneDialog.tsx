/**
 * A card's dialog: what it makes, playing at the left as it is picked to look (SceneStage), and at the right the little
 * there is to give it (lib/scenes), over one button that does the next thing: it picks the file the card cannot go
 * without while there is none, then makes the film. What the page holds already is in it where it fits. Nothing has to
 * be chosen, each choice having one of its own; what is chosen is said in the first message of the film's conversation.
 *
 * An idea (`card.idea`) is a card for whoever has nothing in mind, its words written already, and a way to another.
 */
import * as React from 'react';
import { CircleAlert, Loader2, PenLine, ShieldCheck, Shuffle } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { TAKES, hold, letGo, placed, type Given, type HeldFile } from '@/lib/held-files';
import { studioHost } from '@/lib/host';
import { itemByCid, prepareLibraryItem, useLibraryIndex } from '@/lib/library';
import { placesOf } from '@/lib/scene-begin';
import { isLook } from '@/lib/scene-picks';
import { joined, sayScene } from '@/lib/scene-say';
import { asksOf, linkIn, pageIn, pickedFirst, type Blank, type FileBlank, type Picked, type Scene } from '@/lib/scenes';
import { useFileDialog, useFilesSaid } from './HeldFiles';
import { HomeDialog, type Left } from './HomeDialog';
import { KindMark } from './Kinds';
import { FilesField, LineField, PasteField, PickField } from './SceneFields';
import { SceneStage, useDrawn } from './SceneStage';
import { useBegin } from './use-begin';
import styles from './Dialog.module.css';

/** A card to open: in one of its looks, as an idea, or with a link pasted for it already. */
export interface OpenCard { scene: Scene; look?: string | undefined; idea?: boolean; pasted?: string }

interface Told {
  card: OpenCard;
  /** what the page holds */
  held: readonly HeldFile[];
  /** its film is begun, with these files */
  onBegun: (files: readonly HeldFile[]) => void;
  onAnother: () => void;
}

const TITLE = 'scene-dialog-title';
const isFile = (ask: Blank): ask is FileBlank => ask in TAKES;

/** What is in the dialog; a new one for another card. `take`: where files dropped on the dialog go. */
function Inside({ card: { scene, look, idea = false, pasted: link = '' }, held, onBegun, onAnother, take }: Told & { take: React.RefObject<(files: File[]) => void> }) {
  const t = useT();
  const language = useLanguage();
  const said = useFilesSaid();
  const { busy, failed, begin } = useBegin();
  const { needs, kind } = scene, asks = asksOf(scene), ofTemplate = kind === 'template';
  const [title = '', gist = '', lineName = t('chatHome.templateLine'), example = t('chatHome.templateExample')] = scene.words[language] ?? scene.words.en ?? [];

  /* what its film is made from, got while this is read: it is there the moment the button is pressed */
  useLibraryIndex();
  const template = scene.template ? itemByCid(`template/${scene.template}`) : null;
  const places = template ? placesOf(template) : 0;
  const tune = template?.music ?? (scene.music ? itemByCid(`music/${scene.music}`)?.id : undefined);
  const made = template?.id;
  React.useEffect(() => { for (const id of [made, tune]) if (id) void prepareLibraryItem(id); }, [made, tune]);

  const [given, setGiven] = React.useState<Given>(() => placed(asks, {}, held));
  const [line, setLine] = React.useState(idea ? example : '');
  const [pasted, setPasted] = React.useState(link);
  /* more to say about it; null: not asked for */
  const [note, setNote] = React.useState<string | null>(null);
  const [chosen, setChosen] = React.useState<Picked>(() => (look && scene.look ? { [scene.look]: look } : {}));
  /* asked for what is missing: its field shakes, again each time */
  const [shake, setShake] = React.useState(0);
  /* what the last files given were not: the card has no place for that kind */
  const [wrong, setWrong] = React.useState<string | null>(null);

  /* ── the files ── */
  /* those given here, let go with the dialog unless a film took them; the page's are the page's */
  const own = React.useRef<HeldFile[]>([]);
  React.useEffect(() => () => letGo(own.current), []);
  const files = asks.filter(isFile);
  /* what is chosen beside how it looks */
  const others = scene.picks?.filter((id) => !isLook(id)) ?? [];
  take.current = (dropped) => {
    /* one told by its path alone needs one */
    const next = hold(dropped, (file) => studioHost?.folders?.pathOf(file) ?? '').filter((f) => f.kind !== 'file' || f.path);
    own.current.push(...next);
    const fits = next.filter((file) => Object.keys(placed(asks, {}, [file])).length);
    setWrong(fits.length === next.length && next.length ? null : files[0] ? t('chatHome.wrong').replace('{what}', t(`chatHome.what_${files[0]}`)) : t('chatHome.wrongNone'));
    setGiven((now) => placed(asks, now, fits));
  };
  const dialog = useFileDialog((picked) => take.current(picked));
  const ofAsk = (ask: FileBlank): readonly HeldFile[] => given[ask] ?? [];
  const change = (ask: FileBlank, to: (files: readonly HeldFile[]) => readonly HeldFile[]) => { setWrong(null); setGiven((now) => ({ ...now, [ask]: to(now[ask] ?? []) })); };
  const pick = (ask: FileBlank) => dialog.open(TAKES[ask]);

  /* ── what is shown of them ── */
  const shownFiles = React.useMemo(() => files.filter((ask) => ask !== 'sound' && ask !== 'song' && ask !== 'file' && ask !== 'video').flatMap((ask) => given[ask] ?? []), [given]); // eslint-disable-line react-hooks/exhaustive-deps
  const drawn = useDrawn(shownFiles);
  /* a film made of what is given is as tall or as wide as most of that is, unless one says otherwise */
  const follows = needs === 'footage' || needs === 'pictures' ? scene.picks?.find((id) => id === 'shape' || id === 'frame') : undefined;
  /* written, its look is as written: none of those to pick from is */
  const written = line.trim(), saidLook = scene.orSaid && written ? scene.look : undefined;
  const picked: Picked = {
    ...pickedFirst(scene, language),
    ...(follows && drawn.length ? { [follows]: drawn.filter(({ ratio }) => ratio < 0.95).length * 2 > drawn.length ? 'tall' : 'wide' } : {}),
    ...chosen,
    ...(saidLook ? { [saidLook]: undefined } : {}),
  };
  const choose = (id: keyof Picked, choice: string) => { if (id === saidLook) setLine(''); setChosen((now) => ({ ...now, [id]: choice })); };

  /* ── what is said ── */
  /** What was given for a blank, as a sentence says it. */
  const saidFor = (ask: Blank): string => {
    if (ask === 'line') return written;
    if (ask === 'page') return pageIn(pasted);
    const ofIt = said(ofAsk(ask), ask === 'sound');
    return ofIt || (ask === 'video' ? linkIn(pasted) : '');
  };
  const start = () => {
    const left = places ? ofAsk('pictures').length - places : 0;
    const { name, text } = sayScene(scene, { line: written, page: saidFor('page'), video: saidFor('video'), note: note ?? '', files: files.flatMap((ask) => (ask === 'video' ? [] : saidFor(ask) || [])), picked }, language, t);
    const taken = files.flatMap(ofAsk);
    begin({
      name,
      text: [text, ...(left > 0 ? [t('chatHome.addTheRest')] : [])].join(joined(language) ? '' : ' '),
      files: taken,
      template: template ? { item: template, title, music: template.music ? undefined : scene.music, shape: picked.frame } : undefined,
    }, () => onBegun(taken));
  };
  const missing = needs && !saidFor(needs) ? needs : null;
  const picks = missing && isFile(missing) && missing !== 'video' ? missing : null;
  const next = () => {
    if (picks) pick(picks);
    else if (missing) setShake((n) => n + 1);
    else start();
  };

  /* where the caret goes as it opens: the words it cannot go without, else its button */
  const button = React.useRef<HTMLButtonElement>(null);
  const words = React.useRef<HTMLTextAreaElement>(null);
  const more = React.useRef<HTMLTextAreaElement>(null);
  const writes = needs === 'line' || (!needs && asks[0] === 'line');
  React.useEffect(() => { if (missing === 'line' && shake) words.current?.focus(); }, [shake]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { if (!writes && needs !== 'video' && needs !== 'page') button.current?.focus({ preventScroll: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <SceneStage scene={scene} picked={picked} onPick={choose} own={drawn} said={line} />
      <form className={styles.form} data-busy={busy || undefined} onSubmit={(event) => { event.preventDefault(); if (!busy) next(); }} data-scene-dialog={scene.id}>
        <div className={styles.scroll}>
          <header>
            {idea ? <span className={styles.forYou}><Shuffle size={14} strokeWidth={2.1} aria-hidden />{t('chatHome.ideaFor')}<button type="button" disabled={busy} onClick={onAnother} data-scene-another="">{t('chatHome.another')}</button></span> : <KindMark kind={kind} named />}
            <h2 id={TITLE}>{title}</h2>
            <p>{gist || t('chatHome.templateGist')}</p>
          </header>
          {asks.map((ask) => {
            if (ask === 'line') return <LineField key={ask} id="scene-line" name={lineName} optional={needs !== 'line'} value={line} example={example} shake={missing === 'line' ? shake : 0} wrong={missing === 'line' && shake ? t('chatHome.needLine') : null} focused={writes} onChange={setLine} field={words} />;
            if (ask === 'video' || ask === 'page') return <PasteField key={ask} ask={ask} pasted={pasted} file={ask === 'video' ? ofAsk(ask)[0] : undefined} shake={missing === ask ? shake : 0} wrong={wrong ?? (missing === ask && shake ? t(`chatHome.need_${ask}`) : null)} onPasted={setPasted} onPick={() => pick('video')} onRemove={(file) => change('video', (now) => now.filter((f) => f !== file))} />;
            return (
              <FilesField key={ask} ask={ask} calls={needs === ask ? scene.calls : undefined} files={ofAsk(ask)} places={ask === 'pictures' ? places : 0} optional={needs !== ask} behind={drawn.find(({ from }) => from === ofAsk(ask)[0]?.url)?.still} wrong={ask === files[0] ? wrong : null} onPick={() => pick(ask)}
                onRemove={(file) => change(ask, (now) => now.filter((f) => f !== file))}
                onMove={(from, to) => change(ask, (now) => { const moved = [...now]; moved.splice(to, 0, ...moved.splice(from, 1)); return moved; })} />
            );
          })}
          {files.length ? null : wrong ? <p role="alert" className={styles.wrong}>{wrong}</p> : null}
          {others.length ? <div className={styles.picks}>{others.map((id) => <PickField key={id} id={id} value={picked[id]} onPick={(choice) => choose(id, choice)} />)}</div> : null}
          {asks.includes('line') ? null : note === null
            ? <button type="button" className={styles.addNote} onClick={() => { setNote(''); requestAnimationFrame(() => more.current?.focus()); }} data-scene-note=""><PenLine size={14} strokeWidth={1.9} aria-hidden />{t('chatHome.note')}</button>
            : <LineField id="scene-note" name={t('chatHome.note')} optional value={note} hint={t('chatHome.noteHint')} shake={0} focused={false} onChange={setNote} field={more} />}
        </div>
        <footer>
          {failed ? <p role="alert" className={styles.failed}><CircleAlert size={16} strokeWidth={2} aria-hidden />{failed}</p> : null}
          <button ref={button} type="submit" className={styles.make} disabled={busy} data-scene-make="">
            {busy ? <><Loader2 size={17} strokeWidth={2.2} className="animate-spin" aria-hidden />{t('chatHome.making')}</> : t(picks ? `chatHome.pick_${scene.calls ?? picks}` : `chatHome.go_${kind}`)}
          </button>
          <small><ShieldCheck size={14} strokeWidth={1.8} aria-hidden />{t(`chatHome.cost_${ofTemplate ? 'template' : scene.cost ?? (kind === 'edit' ? 'edit' : 'none')}`)}</small>
        </footer>
        {dialog.input}
      </form>
    </>
  );
}

export function SceneDialog({ card, onClose, from, onPrevious, onNext, ...told }: Told & Left) {
  const take = React.useRef<(files: File[]) => void>(() => {});
  return (
    <HomeDialog label={TITLE} onClose={onClose} from={from} onPrevious={onPrevious} onNext={onNext} onFiles={(files) => take.current(files)}>
      <Inside key={`${card.scene.id} ${card.look ?? ''}`} card={card} {...told} take={take} />
    </HomeDialog>
  );
}
