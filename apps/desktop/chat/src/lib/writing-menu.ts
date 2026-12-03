/**
 * The chat's agents and their models, read for a menu Studio draws itself: Settings › Services › Translation lists
 * them as its other services' menus list models (Studio's ModelsSection TranslateRow), from what the composer's agent
 * menu (ModelPopover) offers. A choice is kept by Studio, not here: it reads the menu for that choice, and each pick
 * gives the choice it makes (`writingModel`'s shape: the agent and its options), which Studio keeps. What Studio asks
 * of it is quick work (translating), so a model starts at its lightest thinking (effort-levels.mjs), off where it
 * offers that: nothing chosen yet, and each model picked; an effort set in the menu is kept as it is.
 *
 *   const menu = writingMenu(saved);   // saved: { agent, options } or null (then the chat's agent)
 *   menu.agents                        // the agents switched on, each ready one with its models
 *   keep(menu.pick('codex', 'gpt-6.2-sol'));
 */
import { isSpeed, menuOptions } from '@/lib/agent-menu-rows';
import type { LocalAgentId } from '@/lib/desktop-bridge';
import { lightestEffort } from '../../../src/effort-levels.mjs';
import { agentModelSummary, agentOptions, currentAgent, effectivePrefs, offeredChoices, offeredOption, optionValue, shownAgents, useLocalAgents } from '@/state/local-agent-store';

type State = ReturnType<typeof useLocalAgents.getState>;
type Prefs = State['prefs'];
type Value = string | number | boolean;
/** A choice kept elsewhere: the agent, and its options over that agent's own. */
export type WritingChoice = { agent: LocalAgentId; options: Record<string, Value> };

const isValue = (value: unknown): value is Value => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

/** What an agent with these picks would write with: the agent and every option the menu offers it; null when it isn't ready. */
export function writingModel(state: State, agent: LocalAgentId, chosen: Prefs): WritingChoice | null {
  if (!shownAgents(state.roster).some((entry) => entry.id === agent && entry.status === 'ready')) return null;
  const options = agentOptions({ ...state, prefs: chosen }, agent);
  const prefs = effectivePrefs(chosen, agent, state.roster, options);
  const picked: Record<string, Value> = {};
  for (const option of menuOptions(options, '').filter((row) => offeredOption(agent, state.roster, row))) {
    const value = optionValue(options, prefs, option.id);
    if (isValue(value)) picked[option.id] = value;
  }
  return { agent, options: picked };
}

/** The picks a kept choice stands for: its agent's options over the chat's. */
function prefsOf(state: State, chosen: WritingChoice | null): Prefs {
  if (!chosen) return state.prefs;
  const id = chosen.agent;
  return { ...state.prefs, [id]: { ...state.prefs[id], ...chosen.options } };
}

/** An agent's options, the picks in effect for it, and the rows the menu offers. */
function viewOf(state: State, agent: LocalAgentId, prefs: Prefs) {
  const options = agentOptions({ ...state, prefs }, agent);
  const effective = effectivePrefs(prefs, agent, state.roster, options);
  const rows = options?.length ? menuOptions(options, '').filter((o) => offeredOption(agent, state.roster, o)) : [];
  return { options, effective, rows };
}

/** The picks with `agent`'s model at its lightest effort (as the main process asks it with no effort chosen); as they are when it offers no choice of one. */
function lightest(state: State, agent: LocalAgentId, prefs: Prefs): Prefs {
  const row = viewOf(state, agent, prefs).rows.find((o) => o.category === 'thought_level' && !o.fixed);
  const value = row ? lightestEffort(offeredChoices(agent, row, null).filter((c) => !c.disabled).map((c) => c.value)) : null;
  return row && value != null ? { ...prefs, [agent]: { ...prefs[agent], [row.id]: value } } : prefs;
}

export function writingMenu(chosen: WritingChoice | null) {
  const state = useLocalAgents.getState();
  const agent = chosen?.agent ?? currentAgent(state);
  /* nothing chosen yet: the chat's agent and model, at the lightest thinking it is asked with */
  const prefs = chosen ? prefsOf(state, chosen) : lightest(state, agent, state.prefs);
  const shown = shownAgents(state.roster);
  const ready = (id: LocalAgentId) => shown.some((a) => a.id === id && a.status === 'ready');
  const here = viewOf(state, agent, prefs);
  const summary = agentModelSummary(here.options, here.effective);

  const agents = shown.map((a) => {
    const on = a.status === 'ready';
    const view = on ? (a.id === agent ? here : viewOf(state, a.id, prefs)) : null;
    const row = view?.rows.find((o) => o.category === 'model');
    const choices = !row ? [] : row.fixed ? row.options ?? [] : offeredChoices(a.id, row, null);
    const value = row && view ? (row.fixed ? row.options?.[0]?.value : optionValue(view.options, view.effective, row.id)) : null;
    return {
      id: a.id,
      name: a.name,
      ready: on,
      /* still being looked at (found, connected): not something to set up */
      checking: a.status === 'checking' || a.status === 'waiting',
      model: typeof value === 'string' ? value : null,
      models: choices.filter((c) => typeof c.value === 'string')
        .map((c) => ({ value: c.value as string, name: c.name, ...(c.disabled ? { disabled: true } : {}) })),
    };
  });

  /* the agent in effect's other choices: its reasoning effort, its speed (one it offers no choice of is not a choice) */
  const rows = ready(agent) ? here.rows.filter((o) => o.category !== 'model' && !o.fixed).map((o) => {
    const value = optionValue(here.options, here.effective, o.id);
    return {
      id: o.id,
      kind: (o.category === 'thought_level' ? 'effort' : isSpeed(o) ? 'speed' : 'other') as 'effort' | 'speed' | 'other',
      name: o.name,
      value: isValue(value) ? value : null,
      choices: offeredChoices(agent, o, value).filter((c) => isValue(c.value))
        .map((c) => ({ value: c.value as Value, name: c.name, ...(c.disabled ? { disabled: true } : {}) })),
    };
  }) : [];

  return {
    agent,
    model: ready(agent) ? summary.model : null,
    effort: ready(agent) && here.rows.some((o) => o.category === 'thought_level' && !o.fixed) ? summary.effort : null,
    agents,
    rows,
    /** the choice of an agent's model, at its lightest thinking (its other options as they are for it) */
    pick(id: LocalAgentId, model: string): WritingChoice | null {
      const now = useLocalAgents.getState();
      const row = viewOf(now, id, prefs).rows.find((o) => o.category === 'model');
      return writingModel(now, id, lightest(now, id, { ...prefs, [id]: { ...prefs[id], [row?.id ?? 'model']: model } }));
    },
    /** the choice with one of the agent in effect's other options changed */
    set(row: string, value: Value): WritingChoice | null {
      return writingModel(useLocalAgents.getState(), agent, { ...prefs, [agent]: { ...prefs[agent], [row]: value } });
    },
  };
}

/** Read the agents (once, as the menu is first shown); opening it, ask the roster again and each ready agent's models. */
export function loadWritingMenu(opening?: LocalAgentId): void {
  const state = useLocalAgents.getState();
  state.hydrate();
  if (!opening) return;
  void state.refresh();
  for (const a of shownAgents(state.roster)) {
    if (a.status !== 'ready') continue;
    /* the agent in effect, its catalog asked again as the composer's menu does; another, only when nothing of its models is known */
    if (a.id === opening) void state.ensureOptions(a.id, { retry: true });
    else if (agentOptions(state, a.id) === undefined) void state.ensureOptions(a.id);
  }
}

export const watchWritingMenu = (listener: () => void): (() => void) => useLocalAgents.subscribe(() => listener());
