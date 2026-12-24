/**
 * What is in hand beside a film, at the foot of the Library and over the words one writes: what it is, where it would
 * go, and the two things there are to do with it, said to the AI or put into the film. With nothing in hand, that which
 * the page in front is of, when it is one thing: someone of one's films, a brand, a clip saved to look at. Words of the
 * film waiting to be read aloud (lib/speak-words) are told on the page of voices, and are what the one picked there says.
 */
import * as React from 'react';
import { AudioLines } from 'lucide-react';
import { useT } from '@/i18n';
import { handKey } from '@/lib/film-hand';
import { markUrl, useBrands, type Brand } from '@/lib/library-brands';
import { refOf, useLibrarySpot } from '@/lib/library-kinds';
import { letGoAll, usePicked } from '@/lib/library-picked';
import { useRoles } from '@/lib/library-roles';
import type { LibraryVoice } from '@/lib/library-voices';
import { useLibraryWall } from '@/lib/library-wall';
import { useWordsToSpeak, wordsSpoken } from '@/lib/speak-words';
import { SpeakDialog } from '../library/SpeakDialog';
import { brandAt } from '../library-page/Brands';
import { useDesk } from '../library-page/desk';
import { ImgOr } from '../library-page/ImgOr';
import { kindOf } from '../library-page/items';
import { heardNow, hush, stopHearing } from '../library-page/listen';
import { Picture } from '../library-page/Picture';
import { comingCell } from '../library-page/stock-take';
import { useStretch } from '../library-page/stretch';
import { likedThing, opens, roleThing, type Thing } from '../library-page/things';
import { wordsCell } from '../library-page/tried';
import { fillIn } from '../library-page/words';
import { puttingCell } from './film-desk';
import { inHand } from './in-hand';
import css from './room.module.css';
import { missed, sayWhere } from './say-where';
import { useSide } from './side';
import { accessOf, serviceOf, type Voices } from './tell';

/** The one thing the page in front is of, with nothing picked on it. */
function usePageOf(): { thing?: Thing | undefined; brand?: Brand | undefined } {
  const spot = useLibrarySpot();
  const roles = useRoles();
  const brands = useBrands();
  const { byPath } = useLibraryWall();
  if (spot.kind === 'brand') return { brand: brandAt(brands?.list ?? [], spot.at) };
  if (spot.kind === 'role') { const role = spot.at ? roles?.find((one) => one.id === spot.at) : undefined; return role ? { thing: roleThing(role) } : {}; }
  const ref = spot.kind === 'files' ? refOf(spot.at) : null;
  const file = ref ? byPath.get(ref) : undefined;
  const thing = file && likedThing(file);
  return thing && opens(thing) ? { thing } : {};
}

export function Bar({ voices, sought }: { voices: Voices; /** something is looked for: the page in front is of what was found */ sought: boolean }) {
  const t = useT();
  const desk = useDesk();
  const side = useSide();
  const { hand } = side;
  const picked = usePicked<Thing>().list;
  const page = usePageOf();
  const typed = wordsCell.use().text;
  const coming = comingCell.use();
  const putting = puttingCell.use();
  const [speaking, setSpeaking] = React.useState<LibraryVoice | null>(null);
  const things = picked.length ? picked : !sought && page.thing ? [page.thing] : [];
  const brand = !things.length && !sought ? page.brand : undefined;
  const one = things.length === 1 ? things[0]! : null;
  const part = useStretch(one?.kind === 'file' ? one.file.path : null);
  const waiting = useWordsToSpeak();
  const toRead = side.speak ? waiting : null;
  const read = toRead?.text.replace(/\s+/g, ' ') ?? '';
  const voicesHere = useLibrarySpot().kind === 'voice' && !sought;

  /* what is heard and no longer picked (the pick was let go of, or went to something else) stops */
  React.useEffect(() => { const now = heardNow(); if (now && picked.length && !picked.some((thing) => thing.key === now)) stopHearing(); if (!picked.length) stopHearing(); }, [picked]);
  React.useEffect(() => () => { letGoAll('film'); stopHearing(); }, []);

  if (!things.length && !brand) {
    return toRead && voicesHere ? (
      <div className={css.bar} role="status" data-words-to-speak="">
        <span className={css.mark}><AudioLines size={17} strokeWidth={1.7} aria-hidden /></span>
        <span className={css.words}><b title={toRead.text}>{read}</b><small>{t('voiceSpeak.pickFor')}</small></span>
        <button type="button" className={css.quiet} onClick={wordsSpoken}>{t('voiceSpeak.putAway')}</button>
      </div>
    ) : null;
  }
  const tell = desk.beside?.tell;
  const say = (key: string, values: Record<string, string | number> = {}) => fillIn(t(`filmLibrary.${key}`), values);
  const main = (label: string, run: () => void) => ({ label, run });
  const toTell = tell ? main(say('tell'), () => tell(brand ?? things)) : null;

  let name = brand?.name ?? (one ? one.name : undefined) ?? say('files', { n: things.length });
  let where = '';
  let act: { label: string; run: () => void } | null = null;
  let quiet = toTell;
  if (brand) { where = say('toBrand'); act = toTell; quiet = null; }
  else if (!one) { where = say('inTurn'); const label = desk.beside?.putWords(things); act = label ? main(label, () => void desk.put(things)) : null; }
  else if (one.kind === 'liked') { where = say('toLookAt'); act = toTell; quiet = null; }
  else if (one.kind === 'role') { where = say(one.role.kind === 'person' ? 'toCast' : 'toCastIt'); act = toTell; quiet = null; }
  else if (one.kind === 'skill') { where = one.skill.gist ?? ''; act = main(t('libraryPage.useSkill'), () => desk.enlarge(one)); quiet = null; }
  else if (one.kind === 'voice' || one.kind === 'own-voice') {
    const { voice } = one;
    const can = accessOf(voice, voices);
    where = read || say('toSay');
    /* in the film's editor it says a line at once; in Chat the AI has it say what the film needs */
    if (side.speak) act = main(toRead ? t('voiceSpeak.read') : say('speak'), () => { hush(); if (can) setSpeaking(voice); else side.onServices(); }); else { act = toTell; quiet = null; }
  } else if (one.kind === 'file' && one.file.kind === 'other') { where = say('toRead'); act = toTell; quiet = null; }
  else {
    const label = desk.beside?.putWords(things) ?? null;
    const held = inHand(one, typed, part);
    const trying = Boolean(held && hand?.tried && handKey(hand.tried) === handKey(held));
    const place = held && hand?.ready ? (trying && hand.where) || hand.whereOf(held) : null;
    const getting = (one.kind === 'stock' && coming.has(one.stock.uid)) || (trying && Boolean(hand?.busy) && !putting) || (side.coming && putting);
    where = getting ? say('getting') : place ? sayWhere(place, t, one.kind === 'item' && kindOf(one.item) === 'sticker') : '';
    /* it has no place there now: why, and the AI, who can make one */
    if (place?.on === 'none' && !missed(place)) { act = toTell; quiet = null; }
    else if (hand || side.give ? label : false) act = main(label!, () => void desk.put(things));
    else if (side.showFilm) act = main(t('libraryPage.backToFilm'), side.showFilm);
    else if (label) act = main(label, () => void desk.put(things));
  }
  const heap = things.slice(0, 3);
  const mark = brand && markUrl(brand);
  return (
    <div className={css.bar} role="toolbar" aria-label={name} data-film-bar="" data-keep-picked="" aria-busy={putting || undefined}>
      {brand ? <span className={css.mark}>{mark ? <ImgOr src={mark} or={brand.name.slice(0, 1)} /> : brand.name.slice(0, 1)}</span>
        : one ? <span className={css.thumb}><Picture thing={one} /></span> : <span className={css.heap}>{heap.map((thing) => <Picture key={thing.key} thing={thing} square />)}</span>}
      <span className={css.words}><b title={name}>{name}</b>{where ? <small title={where} data-film-where="">{where}</small> : null}</span>
      {quiet ? <button type="button" className={css.quiet} data-film-tell="" disabled={putting} onClick={quiet.run}>{quiet.label}</button> : null}
      {act ? <button type="button" className={css.main} data-room-main="" disabled={putting} onClick={act.run}>{act.label}</button> : null}
      {speaking && side.speak ? <SpeakDialog voice={speaking} service={serviceOf(speaking, voices).name} onClose={() => setSpeaking(null)}
        {...(toRead ? { words: toRead.text, onAdded: wordsSpoken } : {})} onSpeak={(text) => side.speak!(speaking, accessOf(speaking, voices)!, text, toRead?.atMs)} /> : null}
    </div>
  );
}
