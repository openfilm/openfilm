/**
 * The plugins a project has: OpenFilm's own (lib/plugins), then the ones someone made, among the person's own, this
 * project's, and those installed. A skill shows nowhere but in the conversation; a plugin is one that also shows
 * outside it: it brings a surface the person works in, a web page at its folder's root (openfilm/src/skills.mjs
 * SKILL_PAGE) or an element put in the editor's own page (its `browser` module). Code of its own that runs on this
 * computer (its server.mjs, in the plugin host) is no surface. Commands alone (its package.json's `bin`) leave a
 * skill a skill. A plugin someone made is one like any other: its skill is what an agent is given, its surface is its
 * workbench, and its switch is the skill's.
 */
import { useEffect, useMemo, useState } from 'react';
import { inPersonsOrder, pluginHere, usePlugins, useWorkbenchOrder, type Plugin } from './plugins.ts';
import { seenSkills, watchSkills, type SkillEntry } from './project-sources.ts';

/**
 * A skill that is a plugin, as one: with a surface, its workbench is named by its uid; one whose openfilm.json asks for
 * a tab of the library shows its surface there instead, and has no workbench. A workbench is laid out among the
 * page's panels in the blocks its openfilm.json declares (lib/blocks), its own keyed by its uid.
 */
export const pluginOfSkill = (skill: SkillEntry): Plugin => {
  /* its workbench, laid out in its blocks, and where the page has it (lib/work-modes); one that adds to another
     workbench (its openfilm.json's `extends`) has none of its own unless it says it is a view or has blocks */
  const surface = skill.tab || (skill.extends?.length && !skill.view && !skill.blocks) ? {} : {
    workbench: skill.uid, ...(skill.blocks ? { blocks: skill.blocks } : {}),
    ...(skill.start ? { start: true } : {}), ...(skill.view ? { view: skill.view } : {}), ...(skill.kept ? { kept: true } : {}), ...(skill.web ? { web: true } : {}),
    ...(skill.fixedLayout ? { fixedLayout: true } : {}), ...(skill.history ? { history: true } : {}),
  };
  return {
    id: skill.uid, title: skill.shown?.title ?? { en: skill.name }, summary: skill.shown?.summary ?? { en: skill.description },
    ...(skill.icon ? { icon: skill.icon } : {}), ...(skill.appIcon ? { appIcon: skill.appIcon } : {}), skills: [skill.name], on: !skill.off, skill: skill.uid,
    ...(skill.commands?.length ? { commands: skill.commands } : {}), ...(skill.tab ? { tab: skill.tab } : {}),
    ...(skill.surface ? { ...surface, page: skill.surface } : {}), ...(skill.files ? { files: skill.files } : {}),
    ...(skill.inApp ? { ...surface, inApp: true, runs: Boolean(skill.runs), ...(skill.element ? { element: skill.element } : {}) } : {}),
    ...(skill.extends?.length ? { extends: skill.extends } : {}),
    ...(skill.connector ? { connector: skill.connector, ...(skill.mcpServers ? { mcpServers: skill.mcpServers } : {}) } : {}),
  };
};

/** The id a connector is signed in to by at the app's door: its own, else the plugin's (one of OpenFilm's own). */
export const connectorIdOf = (plugin: Plugin): string => plugin.connector ?? plugin.id;

/**
 * Whether a skill is a plugin: it shows outside the conversation (openfilm/src/skills.mjs isPlugin); one of Discover's
 * is one before it is installed too (its `page` or `inApp`, said before it is got). One whose server code runs the
 * service it brings is shown as that service (Settings › Services), and one with server code alone draws nothing: no
 * workbench. A connector is one too, listed with the connectors (its `connector`), with no workbench.
 */
export const isPlugin = (skill: SkillEntry): boolean => Boolean(skill.surface || skill.page || skill.inApp || skill.connector);

/** An imported folder belongs to exactly one of the three tool lists. */
export const toolKindOfSkill = (skill: SkillEntry) => skill.connector ? 'connector' : isPlugin(skill) ? 'plugin' : 'skill';

/** The skills of a list that are plugins, installed. */
export const skillPlugins = (skills: readonly SkillEntry[]): Plugin[] => skills.filter((k) => isPlugin(k) && k.installed !== false).map(pluginOfSkill);

/** OpenFilm's own and those someone made, in the order the person put them in (Community › Mine). */
export function usePluginsOf(projectId: string | null): readonly Plugin[] {
  const plugins = usePlugins();
  const order = useWorkbenchOrder();
  const [skills, setSkills] = useState<SkillEntry[]>(() => seenSkills(projectId) ?? []);
  useEffect(() => {
    let live = true;
    const stop = watchSkills(projectId, (list) => { if (live) setSkills(list); });
    return () => { live = false; stop(); };
  }, [projectId]);
  return useMemo(() => inPersonsOrder([...plugins, ...skillPlugins(skills).filter(pluginHere)], order), [plugins, skills, order]);
}
