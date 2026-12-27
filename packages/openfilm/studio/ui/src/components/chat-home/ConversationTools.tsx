/**
 * The tools where a conversation is written: the same card as on Chat's home (ToolMenu), over the button at its foot, and
 * the same window of all of them. The button opens it, and so does a `/` in the words, which what follows it looks in.
 * One that is used is a tag in what is being written: a skill by its name, a connector and a voice as what the agent is
 * told of them. The button and the words are the app's own (`button`, `control`, `typed`).
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { useLanguage, useT } from '@/i18n';
import type { ConversationToolsProps } from '@/lib/conversation-tools';
import { studioHost } from '@/lib/host';
import { installError } from '@/lib/install-error';
import { connectorReference } from '@/lib/library-references';
import { connectorIdOf } from '@/lib/project-plugins';
import { projectNameFrom } from '@/lib/project-name';
import { sayScene } from '@/lib/scene-say';
import { pickedFirst } from '@/lib/scenes';
import { ConnectorKeyDialog, useConnectorStates } from '../library/ConnectorPanel';
import { Toast, useToast } from '../Toast';
import { useHearing } from './hearing';
import { isKeptThing, useThings, type Thing } from './things';
import { ToolCard } from './ToolMenu';
import { ToolsPanel, kindOf, listAt, placeOf, type Place } from './ToolsPanel';
import type { CardKeys } from './tools/CardPair';
import { useDoing } from './tools/do';
import type { Asking } from './tools/shared';
import { useTools } from './tools/use-tools';
import { useBegin } from './use-begin';
import { namedOf, skillFor } from './use-thing';

type Given = Pick<ConversationToolsProps, 'own' | 'onOwn' | 'control'>;

export function ConversationTools({ button, typed, ...given }: ConversationToolsProps) {
  const { control } = given;
  const from = React.useRef<HTMLButtonElement>(null), keys = React.useRef<CardKeys>(null);
  const [ask, setAsk] = React.useState<{ query: string; own: boolean } | null>(null);
  /* read once they are likely to be asked for, and kept: what is being installed goes on with the card away */
  const [wanted, setWanted] = React.useState(false);
  /* closed with what was typed left there as words: it stays closed until something else is asked for */
  const left = React.useRef(false);
  React.useImperativeHandle(typed, () => ({
    on: (next) => {
      if (!next?.query) left.current = false;
      if (left.current) return;
      if (next) setWanted(true);
      setAsk((now) => (next ? { query: next.query, own: false } : now?.own ? now : null));
    },
    key: (key) => keys.current?.key(key) ?? false,
  }), []);
  const shut = () => { if (ask && !ask.own) control.take(); setAsk(null); };
  const asking: Asking = {
    open: Boolean(ask), asked: ask?.query ?? '', own: Boolean(ask?.own), keys,
    onAsked: (query) => { if (ask && !ask.own) control.take(); setAsk({ query, own: true }); },
    onPress: () => { if (ask) shut(); else { setWanted(true); setAsk({ query: '', own: true }); } },
    onClose: (why) => { if (ask?.query && !ask.own) { left.current = true; setAsk(null); } else shut(); if (why === 'escape') control.focus(); },
    onTaken: shut,
  };
  return <>
    {button({ ref: from, 'aria-haspopup': 'dialog', 'aria-expanded': Boolean(ask), onPointerEnter: () => setWanted(true), onMouseDown: (event) => event.preventDefault(), onClick: asking.onPress })}
    {wanted ? <Tools {...given} asking={asking} from={from} /> : null}
  </>;
}

function Tools({ own, onOwn, control, asking, from }: Given & { asking: Asking; from: React.RefObject<HTMLButtonElement | null> }) {
  const t = useT(), language = useLanguage();
  const [day] = React.useState(() => new Date());
  const [place, setPlace] = React.useState<Place | null>(null);
  const tools = useTools(useThings(day, NONE), useConnectorStates()), hearing = useHearing(), toast = useToast();
  const { busy, failed, begin } = useBegin();
  const aside = (then: () => void) => { asking.onTaken(); setPlace(null); hearing.stop(); then(); };
  /** `words`: one of what there is to say to it, after its tag. */
  const say = async (thing: Thing, words?: string) => {
    if (isKeptThing(thing)) { if (thing.keep.ref) studioHost?.refer?.(thing.keep.ref); }
    else {
      const skill = await skillFor(thing);
      if (skill) { studioHost?.useSkill?.({ ...namedOf(skill, thing.name), ...(words ? { say: words } : {}) }); return; }
      if (thing.kind === 'connector') studioHost?.refer?.(connectorReference({ id: connectorIdOf(thing.plugin), title: thing.name, server: Object.keys(thing.plugin.mcpServers ?? {})[0], icon: thing.plugin.appIcon }, t('libraryKinds.connector')));
      else if (thing.kind === 'scene' && !words) {
        /* one that works on a video is for the project's own; a film made from nothing asks for none */
        const { scene } = thing, here = t('homeTools.projectVideos'), files = scene.kind === 'edit' || scene.kind === 'effect' ? [here] : [];
        control.write(sayScene(scene, { picked: pickedFirst(scene, language), files, video: here }, language, t).text);
        return;
      }
    }
    if (words) control.write(words); else control.focus();
  };
  const doing = useDoing({
    tools, hearing, toast,
    onUse: (thing, words) => aside(() => { say(thing, words).catch((error: unknown) => toast.showError(installError(error, t))); }),
    onWrite: (words) => aside(() => control.write(words)),
    onSee: (thing, part) => { asking.onTaken(); hearing.stop(); setPlace((now) => ({ ...(now ? listAt(now) : { page: kindOf(thing), sift: '' }), thing: thing.id, part })); },
    onPublish: (kind, thing) => { asking.onTaken(); hearing.stop(); setPlace((now) => ({ ...(now ? listAt(now) : { page: kind, sift: '' }), publish: { kind, ...(thing ? { thing: thing.id } : {}) } })); },
    onMake: (how) => { asking.onTaken(); hearing.stop(); setPlace((now) => ({ ...(now ? listAt(now) : { page: 'kind' in how ? how.kind : 'voices' as const, sift: '' }), make: how })); },
  });
  return <>
    {asking.open ? <ToolCard over tools={tools} doing={doing} hearing={hearing} own={own} onOwn={(skill) => aside(() => onOwn(skill))} asking={asking} from={from}
      onRecord={() => doing.make({ what: 'record' })} onAll={(kind) => { asking.onTaken(); hearing.stop(); setPlace(placeOf(kind)); }} /> : null}
    {place ? <ToolsPanel tools={tools} doing={doing} hearing={hearing} place={place} onPlace={setPlace} toast={toast} making={{ busy, failed }}
      onStart={(text, name, begun) => begin({ name: projectNameFrom(name, t('project.untitled')), text, skills: [], refs: [], files: [] }, () => { begun(); setPlace(null); })}
      onGive={(file) => aside(() => { control.attach([file]); control.focus(); })} onClose={() => { hearing.stop(); setPlace(null); }} /> : null}
    {doing.dialogs}
    {createPortal(<><ConnectorKeyDialog /><Toast toast={toast.current} /></>, document.body)}
  </>;
}
/* nothing is put on a home here */
const NONE = {};
