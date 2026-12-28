/**
 * The models a film says it was made with (library/FilmModelField on its publish page; the Films page's filter; its own
 * page), so that whoever watches it knows what made it and can find others made the same way (River, 2026-12-10:
 * "sharing a film, pick the models it was made with, several at once; films can be filtered by model… when a model
 * isn't there, a short text of one's own").
 *
 * The names offered are language models only: the twenty makers', each maker's models as its own pages list them, the
 * newest first (lib/film-model-list). One not there is written as the person writes it: one line of at most 40
 * characters. A film names at most 8; the same name once, whatever its case (@openfilm/core communityFilmModelsSchema,
 * as the service keeps them).
 */
import { FILM_MODEL_MAKERS } from './film-model-list.ts';

export interface ModelChoice { name: string; maker: string }

/** The most models a film names, and the most characters one runs to. */
export const FILM_MODELS_MOST = 8;
export const FILM_MODEL_LENGTH = 40;

let made: readonly ModelChoice[] | null = null;
/** Every model offered, each once: by maker, in the makers' order, each maker's the newest first. */
export function modelChoices(): readonly ModelChoice[] {
  if (made) return made;
  const seen = new Set<string>();
  const out: ModelChoice[] = [];
  for (const { maker, models } of FILM_MODEL_MAKERS) {
    for (const [name] of models) {
      const key = name.toLowerCase();
      if (seen.has(key) || name.length > FILM_MODEL_LENGTH) continue;
      seen.add(key);
      out.push({ name, maker });
    }
  }
  return (made = out);
}

/** A model as written: trimmed, its runs of spaces one; '' when nothing is left, it runs past 40 or holds a control character. */
export function modelName(text: string): string {
  const name = text.trim().replace(/\s+/g, ' ');
  return name && name.length <= FILM_MODEL_LENGTH && !/[\p{Cc}\p{Cf}]/u.test(name) ? name : '';
}

/** The one offered of that name (whatever its case), or null for one written by hand. */
export function modelChoice(name: string): ModelChoice | null {
  const key = name.trim().toLowerCase();
  return modelChoices().find((m) => m.name.toLowerCase() === key) ?? null;
}

/** Whether a list of names holds this one, whatever its case. */
export const hasModel = (names: readonly string[], name: string) => names.some((n) => n.toLowerCase() === name.trim().toLowerCase());

/** `names` with `name` added, as it is offered when it is (its own spelling), at the end; as it was when it is there already or there are 8. */
export function withModel(names: readonly string[], name: string): string[] {
  const written = modelName(name);
  if (!written || hasModel(names, written) || names.length >= FILM_MODELS_MOST) return [...names];
  return [...names, modelChoice(written)?.name ?? written];
}

/**
 * What a typed text finds among the models offered, not those chosen: the one of that very name first, then names
 * that begin with it, then those with a word that does, then any that hold it, its maker's name included (the list's
 * order within each); with nothing typed, every one in the list's order (by maker).
 */
export function findModels(typed: string, chosen: readonly string[], most = Infinity): ModelChoice[] {
  const q = typed.trim().toLowerCase().replace(/\s+/g, ' ');
  const open = modelChoices().filter((m) => !hasModel(chosen, m.name));
  if (!q) return open.slice(0, most);
  const rank = (m: ModelChoice) => {
    const name = m.name.toLowerCase();
    if (name === q) return 0;
    if (name.startsWith(q)) return 1;
    if (name.split(/[\s\-_.]+/).some((word) => word.startsWith(q))) return 2;
    return name.includes(q) || `${m.maker} ${m.name}`.toLowerCase().includes(q) ? 3 : -1;
  };
  return open.map((m, i) => ({ m, r: rank(m), i })).filter((x) => x.r >= 0).sort((a, b) => a.r - b.r || a.i - b.i).slice(0, most).map((x) => x.m);
}

/** The models some films were made with, the most films first (then by name), each as the first film wrote it. */
export function modelsAmong(films: ReadonlyArray<{ models?: readonly string[] }>): string[] {
  const counts = new Map<string, { name: string; n: number }>();
  for (const f of films) for (const m of new Set((f.models ?? []).map((x) => x.toLowerCase()))) {
    const was = counts.get(m);
    counts.set(m, { name: was?.name ?? f.models!.find((x) => x.toLowerCase() === m)!, n: (was?.n ?? 0) + 1 });
  }
  return [...counts.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).map((x) => x.name);
}

/*
 * The Films page asked for some films from a film's page: those made with a model, of a kind or style (a pick's word,
 * lib/film-kinds), or with a tag (`find`, what its own search looks for: "#rain"). Told at once while it is open, else kept until it opens.
 */
export interface FilmsAsk { model?: string; sort?: string; find?: string }
const askedListeners = new Set<(ask: FilmsAsk) => void>();
let asked: FilmsAsk | null = null;
export function askFilms(ask: FilmsAsk): void {
  if (askedListeners.size) for (const hear of askedListeners) hear(ask);
  else asked = ask;
}
/** What was asked for before the Films page opened, once (null: nothing). */
export function takeFilmsAsk(): FilmsAsk | null {
  const ask = asked;
  asked = null;
  return ask;
}
/** Hear each ask while the Films page is open; the way to stop. */
export function onFilmsAsk(hear: (ask: FilmsAsk) => void): () => void {
  askedListeners.add(hear);
  return () => { askedListeners.delete(hear); };
}
