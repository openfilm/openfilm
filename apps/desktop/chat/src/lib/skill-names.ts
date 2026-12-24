/**
 * The skills a message can name, wherever it is written (a project's composer, Chat's home): OpenFilm's (the
 * project's, the person's own, the official ones) and, of the agent's own, those it has. One named is a pill, which
 * turns into the skill's name when the message goes, its SKILL.md after it.
 */
import React from 'react';
import { useT, useUiLocale } from '@/i18n';
import { skillReferenceId, skillReferencePackage, type MentionProvider, type PromptReference } from '@/components/prompt-editor';
import type { NamedSkill } from 'openfilm/studio-ui/lib/host.ts';
import { app, type SkillListing } from '../app-bridge';

/** The skill a pill names, as `first` takes it: what a draft kept is the pill alone. */
export const namedSkill = (pill: PromptReference): NamedSkill => ({ name: skillReferencePackage(pill.id) ?? pill.label, description: '', title: pill.label });

/**
 * `project`: its folder ('' where no project is open: the person's own and the official ones); `first`: those named
 * already as this starts (a draft come back to).
 */
export function useSkillNames(project: string, agent: string, first: readonly NamedSkill[] = []) {
  const t = useT();
  const locale = useUiLocale();
  const [listing, setListing] = React.useState<SkillListing | null>(null);
  const reload = React.useCallback(async () => {
    const next = await app.skills?.list(project, agent).catch(() => null);
    if (next) setListing(next);
  }, [project, agent]);
  React.useEffect(() => { void reload(); }, [reload]);

  /* the words of those named from a card or Try now, as they came */
  const picked = React.useRef(new Map<string, NamedSkill>(first.map((skill) => [skill.name, skill])));
  /* a skill as people see it, in the language shown: its title, and what its page says (none: its name and the
     agent's description) */
  const words = React.useCallback((name: string, description = '') => {
    const shown = listing?.openfilm.find((s) => s.name === name)?.shown;
    const came = picked.current.get(name);
    const about = description || came?.description || '';
    const pick = (of?: Record<string, string>) => (of ? of[locale] ?? of[locale.split('-')[0]!] ?? of.en ?? Object.values(of)[0] : undefined);
    const summary = pick(shown?.summary);
    return {
      title: pick(shown?.title) ?? came?.title ?? name,
      summary: summary ?? about,
      text: shown ? [summary, ...(pick(shown.details)?.split('\n') ?? [])].filter((w): w is string => Boolean(w)) : about ? [about] : [],
    };
  }, [listing, locale]);

  /* the pills of those named in the message being written */
  const [pills, setPills] = React.useState<PromptReference[]>(() => first.map((skill) => ({ id: skillReferenceId(skill.name), kind: 'skill', label: skill.title ?? skill.name })));
  const pill = React.useCallback((skill: NamedSkill): PromptReference => {
    picked.current.set(skill.name, skill);
    /* its title alone: what it does is in its hover card */
    const made: PromptReference = { id: skillReferenceId(skill.name), kind: 'skill', label: skill.title ?? words(skill.name, skill.description).title };
    setPills((list) => (list.some((p) => p.id === made.id) ? list : [...list, made]));
    return made;
  }, [words]);

  /* OpenFilm's, and of the agent's own those it has (let in, or all when it cannot be told) */
  const nameable = React.useMemo(() => [
    ...(listing?.openfilm ?? []),
    ...(listing?.own.skills ?? []).filter((s) => !listing?.own.filtered || s.allowed),
  ], [listing]);

  /* the `/` menu: each the pill the Skills button makes. Every one, uncut: an agent's own can be a hundred or more,
     and a person may not remember the name to type. Each its name over what it does, with where it comes from when not
     OpenFilm's or the person's (this project's, the agent's own); typing finds one (the search line says so), and
     Manage skills at the foot opens the person's skills: the Library's 插件和技能 › 技能, not the Community's (what
     there is to add) */
  const menu = React.useMemo<MentionProvider>(() => ({
    id: 'skills',
    groupLabel: t('skills.button'),
    limit: Infinity,
    /* `/` names a skill; `@` points at things */
    trigger: '/',
    search: t('skills.search'),
    detailed: true,
    footer: { id: 'skills:manage', label: t('skills.manage'), run: () => app.showExamples?.({ kind: 'your-skills' }) },
    items: nameable.map((skill) => {
      const said = words(skill.name, skill.description);
      const badge = !('source' in skill) ? t('skills.badgeAgent') : skill.source === 'project' ? t('skills.badgeProject') : undefined;
      return {
        id: skillReferenceId(skill.name),
        kind: 'skill' as const,
        label: said.title,
        /* what it does, under its name */
        ...(said.summary ? { detail: said.summary, describes: true } : {}),
        ...(badge ? { badge } : {}),
        keywords: [skill.name],
        select: () => pill(skill),
      };
    }),
  }), [nameable, words, pill, t]);

  return { listing, reload, words, pill, pills, setPills, nameable, menu };
}
