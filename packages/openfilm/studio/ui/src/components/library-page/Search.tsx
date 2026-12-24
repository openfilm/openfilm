/**
 * What the search found, in all there is. One's own files first, by why each is found: what its picture shows, what is
 * said in it, its name, the folder it is in, what was written of it; then each ready-made kind, a row of each. The kind
 * one came from is first. Where there is nothing, or nothing that fits: look on the free sites, or have it made.
 */
import * as React from 'react';
import { Play, Sparkles } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { CAPTIONS, FREE, refOf, TIDY, useLibrarySpot } from '@/lib/library-kinds';
import { useLibraryPlace } from '@/lib/library-place';
import { answers, findFiles, findItems, narrowed, whyFound, type Asked, type Known } from '@/lib/library-search';
import { useRoles } from '@/lib/library-roles';
import { useLibraryVoices } from '@/lib/library-voices';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { useMediaImage } from '@/lib/media-queue';
import { usePrivateVoices } from '@/lib/private-voices';
import { SAVED } from '@/lib/saved';
import { voiceFinds } from '@/lib/voice-words';
import { ConnectorKeyDialog } from '../library/ConnectorPanel';
import { useNearViewport } from '../MediaPreview';
import { Away } from './Away';
import { cell } from './cell';
import { Services, useServicesFound } from './Connectors';
import { queryCell, searchIn, useDesk } from './desk';
import { cellShape } from './FileCell';
import { FilterBand, FilterButton } from './FilterBand';
import { Blank, Frame, Section, type Chip } from './Frame';
import { KIND_ASKED, useHere, type FileKind } from './here';
import { InfoButton } from './Info';
import { useItems, type ItemKind } from './items';
import { FilesWall, useLaid, useStacks } from './laid';
import { LikedWall } from './Liked';
import { useHeardFrom, usePlaying } from './listen';
import { useMoments } from './moments';
import { bandCell, dropConditions, labelOf, pressCondition, useKnown } from './narrow';
import page from './page.module.css';
import { Grown } from './parted';
import { usePlace } from './place';
import { roomCell } from './room';
import { useSays, type Line, type Says } from './says';
import { Drawn, useAcross } from './shelves';
import { useSkills } from './Skills';
import css from './search.module.css';
import { tellAgent } from './tell-agent';
import { fileThing, itemThing, likedThing, ownVoiceThing, roleThing, voiceThing, type Thing, type ThingOf } from './things';
import tiles from './tiles.module.css';
import { inRows } from './Wall';
import { awaySaid, clock, fillIn } from './words';

type File = ThingOf<'file'>;
type Ready = ItemKind | 'voice' | 'skill' | 'role' | 'ref' | 'connector';
/** In the order the left column has them; what one learns from stands after one's own, how captions look after the titles. */
const READY: readonly Ready[] = ['role', 'ref', 'template', 'music', 'sound', 'text', 'caption', 'sticker', 'effect', 'transition', 'filter', 'skill', 'voice', 'connector'];
const ROWS = 2;
/** How many lines said are shown among the other parts, and how many services. */
const LINES = 6;
const SERVICES = 4;
/** The kind looked at alone, or what is in the place one came from, for as long as the search is there. */
const chipCell = cell<'' | 'here' | 'files' | Ready>('');
const NO_FILES: readonly OwnFile[] = [];
const NO_WORDS: readonly string[] = [];
const KINDS: readonly FileKind[] = ['video', 'image', 'audio', 'other'];

/* ── the ready-made ones ── */
function useReady(asked: Asked): ReadonlyMap<Ready, readonly Thing[]> {
  const lang = useLanguage();
  const items = useItems();
  const voices = useLibraryVoices()?.voices;
  const mine = usePrivateVoices().voices;
  const skills = useSkills();
  const roles = useRoles();
  const { liked } = useLibraryWall();
  return React.useMemo(() => {
    const { words, conditions } = asked;
    const found = new Map<Ready, readonly Thing[]>();
    /* the conditions are of one's own files: a shape, a day, a camera */
    if (!words.length || conditions.length) return found;
    for (const kind of READY) {
      if (kind === 'connector') continue; /* no thing to pick: a row with its own button */
      const things: readonly Thing[] = kind === 'ref' ? liked.filter((file) => answers(words, `${file.name} ${file.note ?? ''}`)).map(likedThing)
        : kind === 'role' ? (roles ?? []).filter((role) => answers(words, `${role.name} ${role.about ?? ''}`)).map(roleThing)
        : kind === 'skill' ? skills.filter(({ skill }) => answers(words, `${skill.title} ${skill.gist}`))
        : kind === 'voice' ? [...mine.filter((voice) => answers(words, voice.name)).map(ownVoiceThing), ...(voices ?? []).filter((voice) => !voice.pair && answers(words, voiceFinds(voice, lang))).map(voiceThing)]
        : findItems((items?.[kind] ?? []).map((thing) => thing.item), words).map((item) => itemThing(item, lang));
      if (things.length) found.set(kind, things);
    }
    return found;
  }, [asked, items, voices, mine, skills, roles, liked, lang]);
}

/* ── one's own ── */
interface Reason { id: string; name: string; files: readonly OwnFile[] }
interface Own { reasons: readonly Reason[]; said: readonly { file: OwnFile; line: Line }[]; /** each once */ all: readonly OwnFile[]; /** those that answer the words, whatever else is asked of them */ whole: readonly OwnFile[] }
/** `every`: among which. */
function useOwn(asked: Asked, says: Says, every: readonly OwnFile[], known: Known): Own {
  const t = useT();
  return React.useMemo(() => {
    const { words, conditions } = asked;
    const files = narrowed(every, conditions, known);
    const here = new Map(files.map((file) => [file.path, file]));
    const taken = new Set<string>();
    /* each is shown once, under the best reason it has */
    const rest = (list: readonly OwnFile[]) => list.filter((file) => !taken.has(file.path) && taken.add(file.path));
    const said = says.said.flatMap((line) => { const file = here.get(line.path); return file ? [{ file, line }] : []; });
    if (!words.length) return { reasons: [{ id: 'all', name: '', files }], said: [], all: files, whole: every };
    const why = whyFound(findFiles(files, { words, conditions: [] }, known), words);
    const of = { words: words.join(' ') };
    const reasons: Reason[] = [
      { id: 'shown', name: fillIn(t('libraryPage.shownIn'), of), files: rest(says.shown.flatMap(({ path }) => here.get(path) ?? [])) },
      { id: 'named', name: fillIn(t('libraryPage.namedIn'), of), files: rest(why.named) },
      ...why.folders.map((folder) => ({ id: `in:${folder.dir}`, name: fillIn(t('libraryPage.inFolder'), { name: folder.name }), files: rest(folder.files) })),
      { id: 'noted', name: fillIn(t('libraryPage.notedIn'), of), files: rest(why.noted) },
      { id: 'taken', name: fillIn(t('libraryPage.takenWith'), of), files: rest(why.taken) },
    ].filter((reason) => reason.files.length);
    for (const { file } of said) taken.add(file.path);
    const all = files.filter((file) => taken.has(file.path));
    if (!conditions.length) return { reasons, said, all, whole: all };
    const answer = new Set([...says.shown, ...says.said, ...findFiles(every, { words, conditions: [] }, known)].map((one) => one.path));
    return { reasons, said, all, whole: every.filter((file) => answer.has(file.path)) };
  }, [asked, says.shown, says.said, every, known, t]);
}

export function SearchPage({ asked: typed }: { asked: Asked }) {
  const t = useT();
  const lang = useLanguage();
  const desk = useDesk();
  const wall = useLibraryWall();
  const spot = useLibrarySpot();
  const front = refOf(spot.at) !== null ? 'ref' : spot.at === CAPTIONS ? 'caption' : spot.kind;
  /* what is typed is there at once; what it finds follows */
  const asked = React.useDeferredValue(typed);
  const words = asked.words.join(' ');
  const says = useSays(words);
  const known = useKnown(asked.conditions, bandCell.use() && desk.tools);
  /* the place among one's files one came from: what is found is told apart there */
  const from = spot.kind === 'files' && refOf(spot.at) === null && spot.at !== TIDY && spot.at !== FREE ? spot.at : '';
  const place = usePlace(from, known);
  const every = React.useMemo(() => [...wall.files, ...wall.packed], [wall.files, wall.packed]);
  const everywhere = useOwn(asked, says, every, known);
  const inside = useOwn(asked, says, from ? place.files : NO_FILES, known);
  const ready = useReady(asked);
  const services = useServicesFound(asked.conditions.length ? NO_WORDS : asked.words);
  const chosen = chipCell.use();
  const here = chosen === 'here' && inside.all.length > 0;
  const own = here ? inside : everywhere;
  const room = roomCell.use();
  const at = useLibraryPlace();
  const across = useAcross();
  const stack = useStacks();
  React.useEffect(() => () => chipCell.set('', at), [at]);
  /* a clip among them is shown, and played, from where it is seen */
  useMoments(says.shown);

  const kinds = React.useMemo(() => {
    const all: ('files' | Ready)[] = [...(everywhere.all.length ? ['files' as const] : []), ...READY.filter((kind) => (kind === 'connector' ? services.length > 0 : ready.has(kind)))];
    return all.sort((a, b) => Number(b === front) - Number(a === front));
  }, [everywhere.all.length, ready, services.length, front]);
  const chip = here || kinds.includes(chosen as Ready) ? chosen : '';
  /* one kind has it all: that kind, whole */
  const only = here ? 'files' : (chip as '' | 'files' | Ready) || (kinds.length === 1 ? kinds[0]! : '');

  /* every part with what is shown of it, in the order it is seen */
  const parts = React.useMemo(() => {
    const list: { id: string; name: React.ReactNode; note?: string; all: number; shown?: number; kind: 'files' | Ready; things: readonly Thing[]; body: React.ReactNode }[] = [];
    for (const kind of only ? [only] : kinds) {
      if (kind === 'connector') {
        const some = only ? services : services.slice(0, SERVICES);
        list.push({ id: kind, name: only ? null : t('libraryKinds.connector'), all: services.length, shown: some.length, kind, things: [], body: <><Services of={some} /><ConnectorKeyDialog /></> });
        continue;
      }
      if (kind !== 'files') {
        const all = ready.get(kind)!;
        if (kind === 'ref') {
          const liked = all as readonly ThingOf<'liked'>[];
          list.push({ id: kind, name: only ? null : t('libraryKinds.ref'), all: all.length, kind, things: only ? liked : liked.slice(0, inRows(liked, cellShape, ROWS, room, at)), body: <LikedWall things={liked} {...(only ? {} : { rows: ROWS })} /> });
          continue;
        }
        const things = only ? all : all.slice(0, across(kind));
        list.push({ id: kind, name: only ? null : t(`libraryKinds.${kind}`), all: all.length, kind, things, body: only ? <Grown things={all} of={`search:${kind}:${words}`} draw={(shown) => <Drawn kind={kind} things={shown} />} /> : <Drawn kind={kind} things={things} /> });
        continue;
      }
      const lines = only ? own.said : own.said.slice(0, LINES);
      const quotes = lines.length ? [{ id: 'said', name: fillIn(t('libraryPage.saidIn'), { words }), note: t('libraryPage.saidNote'), all: own.said.length, kind, things: [...new Set(lines.map(({ file }) => fileThing(file)))], body: <div className={css.quotes}>{lines.map(({ file, line }) => <Quote key={`${line.path}:${line.at}`} thing={fileThing(file)} line={line} words={asked.words} />)}</div> }] : [];
      const walls = own.reasons.map((reason) => {
        const { files, of } = stack(reason.files);
        const things = files.map(fileThing);
        return { id: reason.id, name: reason.name, ...(reason.id === 'shown' ? { note: t('libraryPage.seenNote') } : {}), all: things.length, kind, things: only ? things : things.slice(0, inRows(things, cellShape, ROWS, room, at)), body: <FilesWall parts={[{ id: reason.id, things, ...(only ? {} : { rows: ROWS }) }]} of={of} /> };
      });
      /* what a picture shows, then what is said, then names */
      list.push(...walls.filter((one) => one.id === 'shown'), ...quotes, ...walls.filter((one) => one.id !== 'shown'));
    }
    return list;
  }, [only, kinds, ready, services, own, words, asked.words, across, stack, room, at, t]);
  const order = React.useMemo(() => [...new Map(parts.flatMap((part) => part.things).map((thing) => [thing.key, thing])).values()], [parts]);

  const chips: Chip[] = kinds.length > 1 || (inside.all.length && inside.all.length < everywhere.all.length) ? [{ id: '', label: t('libraryPage.everything') }, ...(inside.all.length ? [{ id: 'here', label: fillIn(t('libraryPage.inPlace'), { name: place.title }), count: inside.all.length }] : []), ...kinds.map((kind) => ({ id: kind, label: t(`libraryKinds.${kind}`), count: kind === 'files' ? everywhere.all.length : kind === 'connector' ? services.length : ready.get(kind)!.length }))] : [];
  const settled = (wall.error || (says.settled && wall.ready)) && asked === typed;
  /* in Studio they are over what is found, with the filter */
  const conditions = !desk.tools ? typed.conditions.map((id) => ({ id, label: labelOf(id, lang, known.seen), onDrop: () => pressCondition(id, lang) })) : undefined;
  const filters = desk.tools && (everywhere.whole.length > 0 || typed.conditions.length > 0);
  const elsewhere = words ? <>
    <button type="button" className={`${page.button} ${page.quietButton} ${page.small}`} data-library-web="" onClick={() => searchIn('files', words, FREE)}>{t('libraryPage.onWeb')}</button>
    <button type="button" className={`${page.button} ${page.outlined} ${page.small}`} data-library-have-made="" onClick={() => tellAgent(desk, fillIn(t('libraryPage.sayMake'), { words }))}><Sparkles size={14} strokeWidth={1.8} />{fillIn(t('libraryPage.haveMade'), { words })}</button>
  </> : <button type="button" className={`${page.button} ${page.soft}`} onClick={() => { queryCell.set(''); dropConditions(lang); }}>{t('libraryPage.showAll')}</button>;
  const kindOn = KINDS.find((id) => typed.conditions.includes(KIND_ASKED[id])) ?? '';
  useHere(own.whole.length ? { all: own.whole, shown: own.all, kind: kindOn, onKind: (id) => { if (kindOn) pressCondition(KIND_ASKED[kindOn], lang); if (id) pressCondition(KIND_ASKED[id], lang); }, narrows: true } : null);
  return (
    <Frame at={`search:${only}:${queryCell.get()}`} title={typed.words.length ? fillIn(t('libraryPage.quoted'), { words: typed.words.join(' ') }) : t('libraryPage.results')} conditions={conditions} order={order}
      say={wall.away && parts.length ? fillIn(t('libraryPage.awayNow'), { what: awaySaid(t, wall.away) }) : says.left && words ? fillIn(t('libraryPage.seenLooking'), { n: says.of - says.left, of: says.of }) : undefined} chips={chips} chip={chip} onChip={(id) => chipCell.set(id as Ready)} tools={filters ? <><FilterButton on={typed.conditions.length > 0} /><InfoButton /></> : undefined}
      band={filters ? <FilterBand files={own.whole} asked={typed} known={known} within={here && place.dir ? `${SAVED}/${place.dir}` : undefined} keeps={!here || Boolean(place.dir)} /> : undefined}>
      {!parts.length ? (!settled ? null
        : wall.away ? <Away at={wall.away} />
        /* not all of it is looked at yet: there may be some */
        : words && says.left ? <Blank title={fillIn(t('libraryPage.seenNotYet'), { words })} actions={elsewhere}>{t('libraryPage.seenNotYetNote')}</Blank>
        : words ? <Blank title={fillIn(t('libraryPage.notFound'), { words })} actions={elsewhere}>{t('libraryPage.notFoundNote')}</Blank>
        : <Blank title={t('libraryPage.noneMeet')} actions={elsewhere} />)
        : !words ? <Plain files={own.all} />
        : <>
          {parts.map((part) => (
            <React.Fragment key={part.id}>
              {part.name ? <Section name={part.name} note={part.note} {...(part.all > (part.id === 'said' ? LINES : part.shown ?? part.things.length) && !only ? { more: part.all, onMore: () => chipCell.set(part.kind) } : {})} /> : null}
              {part.body}
            </React.Fragment>
          ))}
          <div className={page.foot}><span style={{ marginInlineEnd: 4 }}>{t('libraryPage.nothingFits')}</span>{elsewhere}</div>
        </>}
    </Frame>
  );
}

/** Conditions and no words, asked from another kind's page: one's own files that meet them, by shoot. */
function Plain({ files }: { files: readonly OwnFile[] }) {
  const laid = useLaid(files);
  return <FilesWall parts={laid.parts} of={laid.of} />;
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A line someone said, with the words asked for lit in it: pressed, it is heard from that moment. */
const Quote = React.memo(function Quote({ thing, line, words }: { thing: File; line: Line; words: readonly string[] }) {
  const { file } = thing;
  const from = line.at / 1000;
  const [ref, near] = useNearViewport<HTMLDivElement>(600);
  const picture = useMediaImage(file.kind === 'video' ? `/api/saved/media?what=frame&ms=${Math.round(line.at)}&w=240&path=${encodeURIComponent(file.path)}&v=${Math.round(file.mtimeMs)}` : undefined, near, 'visible');
  const heard = useHeardFrom(thing.key) === from;
  const playing = usePlaying(thing.key);
  const lit = React.useMemo(() => line.text.split(new RegExp(`(${words.map(escaped).join('|')})`, 'giu')), [line.text, words]);
  return (
    <div ref={ref} className={css.quote} data-thing={thing.key} data-from={from} data-heard={heard || undefined} role="button" tabIndex={0} draggable aria-pressed={heard}>
      <span className={css.moment}>
        {picture ? <img src={picture} alt="" draggable={false} /> : null}
        {heard && playing === 'playing' ? <span className={tiles.bars} aria-hidden><i /><i /><i /></span> : <Play size={14} fill="currentColor" strokeWidth={0} />}
      </span>
      <span className={css.line}>
        <b title={line.text}>{lit.map((piece, i) => (i % 2 ? <em key={i}>{piece}</em> : piece))}</b>
        <small>{file.name} · {clock(line.at)}</small>
      </span>
    </div>
  );
});
