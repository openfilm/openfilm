/**
 * The services one can connect (连接器), and what is done with one: connected through the app's own sign-in
 * (library/ConnectorPanel), let go of again, said to the AI.
 */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { givesOf, inOrderOfUse, purposeOf, type Purpose } from '@/lib/connector-uses';
import { studioHost, type HostConnector } from '@/lib/host';
import { connectorReference } from '@/lib/library-references';
import { say, sayError } from '@/lib/library-undo';
import { isConnector, isInstalled, setPluginOn, usePlugins, type Plugin } from '@/lib/plugins';
import { connectorIdOf, pluginOfSkill } from '@/lib/project-plugins';
import { seenSkills, sourcesApi, watchSkills, type SkillEntry } from '@/lib/project-sources';
import { connectConnector } from '../library/ConnectorPanel';
import { usePluginWords, useSkillWords } from '../PluginWords';
import { useDesk } from './desk';
import { fillIn, listed, spaced } from './words';

/** `id`: at the app's door. `skill`: somebody else's, or one's own by its address. */
export interface Service { id: string; title: string; summary: string; purpose: Purpose; plugin: Plugin; skill?: SkillEntry }

/** Every one there is here, in the order they are looked for. */
export function useServices(): readonly Service[] {
  const { projectId } = useDesk();
  const lang = useLanguage();
  const plugins = usePlugins();
  const pluginWords = usePluginWords();
  const skillWords = useSkillWords();
  const [skills, setSkills] = React.useState<readonly SkillEntry[]>(() => seenSkills(projectId) ?? []);
  React.useEffect(() => {
    let live = true;
    const stop = watchSkills(projectId, (list) => { if (live) setSkills(list); });
    return () => { live = false; stop(); };
  }, [projectId]);
  return React.useMemo(() => inOrderOfUse<Service>([
    ...plugins.filter((plugin) => isConnector(plugin) && !plugin.soon).map((plugin) => ({ id: connectorIdOf(plugin), purpose: purposeOf(plugin.id, plugin.profile?.category), plugin, ...pluginWords(plugin) })),
    ...skills.filter((skill) => skill.connector && skill.installed !== false).map((skill) => { const plugin = pluginOfSkill(skill); return { id: connectorIdOf(plugin), purpose: purposeOf(plugin.id, skill.profile?.category), plugin, skill, ...skillWords(skill) }; }),
  ], lang), [plugins, skills, lang]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** What one has of it, as the language says it: 视频、图片、音乐. */
export function useGives(): (service: Pick<Service, 'id' | 'summary'>) => string {
  const t = useT();
  const lang = useLanguage();
  return React.useCallback(({ id, summary }) => {
    const words = givesOf(id).map((word) => t(`connectorUses.${word}`));
    if (!words.length) return summary;
    const said = listed(words, lang);
    return said.slice(0, 1).toLocaleUpperCase(lang) + said.slice(1);
  }, [t, lang]);
}

/** One worked through its company's own command line has nothing to sign in to here: the AI sets it up, by its skill. */
export const byCommand = ({ plugin }: Service): boolean => Boolean(plugin.commandLine && !plugin.mcpServers);
/** Whether one works with it already: signed in, or its sign-in has run out; or turned on, where that is all there is to it. */
export const inUse = (service: Service, state: HostConnector | undefined): boolean =>
  Boolean(service.skill) || (isInstalled(service.plugin) && service.plugin.on && (byCommand(service) || Boolean(state?.connected || state?.expired)));

export interface Joining {
  /** it can be used now */
  joined: boolean;
  /** its sign-in is going on, in the browser or in the app it is of */
  waits: boolean;
  /** why it is not connected, in the person's words */
  wrong: string;
  busy: boolean; connect: () => void; cancel: () => void; leave: () => void;
  /** a tag in what one writes to the AI; none where there is no writing beside it */
  tell?: () => void;
}
export function useJoining(service: Service, state: HostConnector | undefined): Joining {
  const t = useT();
  const lang = useLanguage();
  const { beside, place, projectId } = useDesk();
  const [busy, setBusy] = React.useState(false);
  const { id, title, plugin, skill } = service;
  const command = byCommand(service);
  const said = (words: string) => spaced(fillIn(t(words), { name: title }), lang);
  const failed = () => sayError(said('libraryPage.conFailed'));
  /* its skill, a tag in what one writes to the AI; `words`: with these beside it */
  const bySkill = async (words?: string) => {
    const its = (await sourcesApi.skills(projectId)).find((one) => one.core && one.uid === `openfilm/${plugin.id}`);
    if (!its) throw new Error(`no skill for ${plugin.id}`);
    studioHost?.useSkill?.({ name: its.as ?? its.uid.replace('/', '-'), description: its.description, title, ...(words ? { say: words } : {}), ...(place === 'film' ? {} : { newConversation: true }) });
  };
  const refer = () => beside?.tell?.(connectorReference({ id, title, server: Object.keys(plugin.mcpServers ?? {})[0], icon: plugin.appIcon }, t('libraryKinds.connector')));
  const tell = !beside?.tell ? undefined : command ? () => { bySkill().catch(failed); } : refer;
  const doing = (work: () => Promise<unknown>) => { if (busy) return; setBusy(true); work().catch(failed).finally(() => setBusy(false)); };
  const waits = Boolean(state?.signingIn);
  return {
    joined: inUse(service, state) && !state?.expired && (command || Boolean(state?.connected)), waits, busy,
    wrong: waits || state?.connected || !state?.error ? ''
      : fillIn(t(state.away ? 'assetDrawer.connectorAway' : state.turnedAway ? 'assetDrawer.connectorTurnedAway' : 'assetDrawer.connectorFailed'), { name: title, why: state.error }),
    connect: () => doing(async () => {
      if (skill) { if (skill.off) await sourcesApi.setSkillOn(skill.uid, true); } else if (!isInstalled(plugin) || !plugin.on) await setPluginOn(plugin.id, true);
      if (command) { await bySkill(said('libraryPage.conSetUp')); return; }
      if ((await connectConnector(id))?.ok) say(said('libraryPage.conJoined'), tell ? { also: { label: t('filmLibrary.tell'), run: tell } } : {});
    }),
    cancel: () => { void studioHost?.connectors?.cancel(id); },
    leave: () => doing(async () => {
      if (!command) await studioHost?.connectors?.disconnect(id);
      if (skill) await sourcesApi.removeSkill(skill.uid, projectId); else await setPluginOn(plugin.id, false);
      if (skill) await sourcesApi.skills(projectId);
    }),
    ...(tell ? { tell } : {}),
  };
}
