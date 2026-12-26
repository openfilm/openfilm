/** One tool on the second card (CardPair): what it does, seen and in a few words, and what is done with it. */
import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { useLanguage, useT, type Language } from '@/i18n';
import { languageOf, type LibraryVoice } from '@/lib/library-voices';
import { isPrivateVoice } from '@/lib/private-voices';
import { makerOf } from '@/lib/project-sources';
import { languageName, mannersOf, usesOf, wordOfUse } from '@/lib/voice-words';
import { fillIn } from '../../library-page/words';
import type { Hearing } from '../hearing';
import { madeBy, pointsOf, type Thing } from '../things';
import { ActButton, KeepButton, MoreButton, Needs, TagOf } from './bits';
import { skillOf, type Doing } from './do';
import { Preview, saidOf } from './Preview';
import type { Tools } from './use-tools';
import bits from './bits.module.css';
import css from './CardPair.module.css';

type T = (path: string) => string;
/** Who made it, in a word or two. */
export function makerName(thing: Thing, t: T): string {
  const who = madeBy(thing), skill = skillOf(thing);
  return who === 'openfilm' ? 'OpenFilm' : who === 'mine' ? t('homeTools.byMe') : skill ? makerOf(skill) : '';
}
/** What sort of voice it is and who speaks it. */
export function voiceSaid(voice: LibraryVoice, tools: Tools, language: Language, t: T): { by: string[]; facts: [string, string][] } {
  const service = tools.library?.providers.find(({ id }) => id === voice.provider)?.name, code = languageOf(voice), mine = isPrivateVoice(voice);
  const facts: [string, string][] = mine ? [] : [
    [t('homeTools.voiceFor'), usesOf(voice).map((use) => wordOfUse(use, language)).join(' · ')],
    [t('homeTools.voiceLike'), mannersOf(voice, language, 4).join(' · ')],
  ];
  return { by: [mine ? t('homeTools.myVoice') : voice.gender === 'f' || voice.gender === 'm' ? t(`homeTools.sex_${voice.gender}`) : '', code ? languageName(code, language) : '', mine ? '' : service ?? ''].filter(Boolean), facts: facts.filter(([, said]) => said) };
}
/** What stands in its way, told before anything else. */
export function warningOf(thing: Thing, tools: Tools, doing: Doing, t: T): string {
  if (thing.kind === 'connector' && tools.stateOf(thing)?.expired) return fillIn(t('homeTools.expiredNote'), { name: thing.name });
  const needs = doing.newer(thing)?.needsOpenFilm;
  return needs ? fillIn(t('gallery.verNeeds'), { version: needs }) : '';
}

export function ToolSide({ thing, tools, doing, hearing, onMore }: { thing: Thing; tools: Tools; doing: Doing; hearing: Hearing; onMore: (event: React.MouseEvent, thing: Thing) => void }) {
  const t = useT(), language = useLanguage();
  const voice = tools.voiceOf(thing), act = doing.act(thing), newer = doing.newer(thing), warning = warningOf(thing, tools, doing, t);
  const told = voice && voiceSaid(voice, tools, language, t), installs = tools.installs(thing), [say] = saidOf(thing, language);
  const points = thing.kind === 'connector' ? (thing.plugin.showcase?.highlights?.[language] ?? thing.plugin.showcase?.highlights?.en ?? pointsOf(thing, language)).slice(0, 3) : [];
  return <>
    <div className={css.seen}><Preview thing={thing} tools={tools} hearing={hearing} /></div>
    <div className={css.about}>
      <div>
        <div className={css.name}>
          <h3 title={thing.name}>{thing.name}</h3>
          <KeepButton thing={thing} tools={tools} doing={doing} />
          <MoreButton thing={thing} doing={doing} onMore={onMore} />
        </div>
        <div className={css.by}>
          {told ? told.by.map((word) => <span key={word}>{word}</span>) : <>
            <span>{makerName(thing, t)}</span>
            {installs ? <span>{fillIn(t('homeTools.installs'), { n: installs.toLocaleString(language) })}</span> : <span>{thing.kind === 'connector' ? t(`libraryPage.con_${tools.purposeOf(thing)}`) : t(`assetDrawer.skillCat_${tools.sortOf(thing)}`)}</span>}
          </>}
          {doing.tag(thing) ? <span><TagOf thing={thing} doing={doing} /></span> : null}
        </div>
      </div>
      {warning ? <p data-warn="">{warning}</p> : null}
      {voice ? null : <p>{thing.kind === 'connector' ? thing.said ?? thing.gist : thing.gist}</p>}
      {told?.facts.length ? <dl className={css.facts}>{told.facts.map(([name, said]) => <React.Fragment key={name}><dt>{name}</dt><dd title={said}>{said}</dd></React.Fragment>)}</dl> : null}
      {points.length && (act.what !== 'use' || !say) ? <div className={css.can}>{points.map((point) => <div key={point.title}><b>{point.title}</b>{point.text}</div>)}</div> : null}
      <Needs thing={thing} />
      {say && act.what === 'use' ? <button type="button" data-say="" onClick={() => doing.use(thing, say.say)}>{say.say}</button> : null}
    </div>
    <footer>
      <ActButton thing={thing} doing={doing} small />
      {doing.going(thing) === 'connecting' || (thing.kind === 'connector' && tools.stateOf(thing)?.signingIn) ? <button type="button" className={bits.second} data-small="" onClick={() => doing.cancel(thing)}>{t('homeTools.cancel')}</button> : null}
      {newer && !newer.needsOpenFilm && act.what === 'use' ? <button type="button" className={bits.second} data-small="" onClick={() => doing.update(thing)}>{t('homeTools.update')}</button> : null}
      {act.run ? <kbd>{t('homeTools.enter')}</kbd> : null}
      {voice ? null : <button type="button" className={bits.words} data-see={thing.id} onClick={() => doing.see(thing)}>{t('homeTools.details')}<ChevronRight strokeWidth={1.7} aria-hidden /></button>}
    </footer>
  </>;
}
