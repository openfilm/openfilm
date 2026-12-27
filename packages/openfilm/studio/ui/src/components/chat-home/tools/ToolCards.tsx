/**
 * Tools as they stand in the window of all of them: a skill by its picture, a connector on a line, a voice by its face.
 * A skill and a connector have the one button there is to press, in sight: installed, or used once they are.
 */
import * as React from 'react';
import { Loader2, Mic, Pause, Play } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { isPrivateVoice } from '@/lib/private-voices';
import { useNearViewport } from '../../MediaPreview';
import { fillIn } from '../../library-page/words';
import type { Hearing } from '../hearing';
import { Cover } from '../Shown';
import { Stand, usePlaying } from '../ThingCover';
import { ThingIcon, coverOf, filmOf, madeBy, type Thing } from '../things';
import { ActButton, KeepButton, MoreButton, TagOf } from './bits';
import type { Doing } from './do';
import { Orb } from './Orb';
import { SceneShown } from './Preview';
import { makerName } from './ToolSide';
import type { Tools } from './use-tools';
import css from './ToolCards.module.css';

export interface CardProps { thing: Thing; tools: Tools; doing: Doing; hearing: Hearing; onMore: (event: React.MouseEvent, thing: Thing) => void }

/** A press anywhere on it opens it, but on what has a press of its own; so do Enter and the space bar. */
export const opens = (open: () => void) => ({
  role: 'button', tabIndex: 0, onClick: open,
  onKeyDown: (event: React.KeyboardEvent) => { if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) { event.preventDefault(); open(); } },
}) as const;

/** What it makes, still; its film while it `plays`. */
export function SkillPicture({ thing, plays, near = true }: { thing: Thing; plays: boolean; near?: boolean }) {
  const language = useLanguage(), cover = coverOf(thing);
  if (!near) return null;
  if (cover) return <Cover poster={cover} film={filmOf(thing) ?? null} playing={plays} />;
  return thing.kind === 'scene' ? <SceneShown thing={thing} language={language} playing={plays} /> : <Stand thing={thing} size={52} />;
}

export function SkillCard({ thing, tools, doing, onMore }: CardProps) {
  const t = useT(), language = useLanguage();
  const [ref, near] = useNearViewport<HTMLDivElement>(500), { playing, on } = usePlaying();
  const community = madeBy(thing) === 'community', installs = tools.installs(thing);
  return (
    <div ref={ref} className={css.skill} data-see={thing.id} {...on} {...opens(() => doing.see(thing))} onContextMenu={(event) => onMore(event, thing)}>
      <span className={css.picture}>
        <SkillPicture thing={thing} plays={playing} near={near} />
      </span>
      <span className={css.said}>
        <b title={thing.name}>{thing.name}</b>
        <small title={thing.said ?? thing.gist}>{community ? [makerName(thing, t), doing.newer(thing) ? t('homeTools.isNewer') : installs ? fillIn(t('homeTools.installs'), { n: installs.toLocaleString(language) }) : ''].filter(Boolean).join(' · ') : thing.gist}</small>
      </span>
      <ActButton thing={thing} doing={doing} quiet small />
    </div>
  );
}

/** The first of them, large and moving; and three on a line each beside it. */
export function FirstSkills({ things: [first, ...rest], doing, onMore }: { things: readonly Thing[] } & Pick<CardProps, 'doing' | 'onMore'>) {
  const still = React.useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  if (!first) return null;
  return (
    <div className={css.first}>
      <div data-see={first.id} {...opens(() => doing.see(first))} onContextMenu={(event) => onMore(event, first)}>
        <span className={css.picture}><SkillPicture thing={first} plays={!still} /></span>
        <span className={css.line}><span><b>{first.name}</b><small>{first.gist}</small></span><ActButton thing={first} doing={doing} /></span>
      </div>
      <div>{rest.map((thing) => <Beside key={thing.id} thing={thing} doing={doing} onMore={onMore} />)}</div>
    </div>
  );
}
function Beside({ thing, doing, onMore }: Pick<CardProps, 'thing' | 'doing' | 'onMore'>) {
  const { playing, on } = usePlaying();
  return (
    <div data-see={thing.id} {...on} {...opens(() => doing.see(thing))} onContextMenu={(event) => onMore(event, thing)}>
      <span className={css.picture}><SkillPicture thing={thing} plays={playing} /></span>
      <span><b>{thing.name}</b><small>{thing.gist}</small></span>
      <ActButton thing={thing} doing={doing} quiet small />
    </div>
  );
}

export function ConnectorCard({ thing, doing, onMore }: CardProps) {
  return (
    <div className={css.connector} data-see={thing.id} {...opens(() => doing.see(thing))} onContextMenu={(event) => onMore(event, thing)}>
      <ThingIcon thing={thing} size={38} />
      <span className={css.said}><b title={thing.name}>{thing.name}</b><small title={thing.said ?? thing.gist}>{doing.tag(thing)?.tone ? <TagOf thing={thing} doing={doing} /> : thing.gist}</small></span>
      <ActButton thing={thing} doing={doing} quiet small />
    </div>
  );
}

/** Pressed, it is heard, and pressed again it stops: there is nothing more to open. Only one's own is renamed or deleted, from its three dots. */
export function VoiceCard({ thing, tools, doing, hearing, onMore }: CardProps) {
  const t = useT(), voice = tools.voiceOf(thing);
  if (!voice) return null;
  const act = doing.act(thing), ready = act.what === 'use', sounds = hearing.now?.id === thing.id ? hearing.now : null, tag = doing.tag(thing);
  const press = () => { if (!ready) act.run?.(); else if (hearing.can(thing)) hearing.hear(thing); };
  const Glyph = act.what === 'wait' || sounds?.coming ? Loader2 : !ready ? Mic : sounds ? Pause : Play;
  return (
    <div className={css.voice} data-voice={thing.id} onPointerEnter={() => hearing.warm(thing)} data-on={sounds ? '' : undefined} data-waits={ready ? undefined : ''} aria-pressed={Boolean(sounds)} aria-label={`${ready ? t(sounds ? 'homePage.quiet' : 'homePage.hear').replace('{name}', thing.name) : `${thing.name} ${act.words}`}`} {...opens(press)} onContextMenu={(event) => onMore(event, thing)}>
      <span className={css.face}>
        <Orb voice={voice} size={66} playing={Boolean(sounds && !sounds.coming)} level={hearing.level} />
        <Glyph className={Glyph === Loader2 ? 'animate-spin' : undefined} {...(Glyph === Play || Glyph === Pause ? { fill: 'currentColor', strokeWidth: 0 } : {})} aria-hidden />
      </span>
      <b title={thing.name}>{thing.name}</b>
      <span className={css.how}>
        {ready ? <><small title={thing.gist}>{thing.gist}</small><ActButton thing={thing} doing={doing} quiet small /></> : <small data-tone={tag?.tone}>{act.what === 'record' ? t('homeTools.tooShort') : act.what === 'wait' ? t('homeTools.aMinute') : tag?.words}</small>}
      </span>
      {ready ? <KeepButton thing={thing} tools={tools} doing={doing} className={css.keep} /> : null}
      {isPrivateVoice(voice) ? <MoreButton thing={thing} doing={doing} onMore={onMore} className={css.more} /> : null}
    </div>
  );
}

const CARD = { skills: SkillCard, connectors: ConnectorCard, voices: VoiceCard } as const;
export function Cards({ kind, things, ...rest }: { kind: keyof typeof CARD; things: readonly Thing[] } & Omit<CardProps, 'thing'>) {
  const Drawn = CARD[kind];
  return <div className={css[kind]}>{things.map((thing) => <Drawn key={thing.id} thing={thing} {...rest} />)}</div>;
}
