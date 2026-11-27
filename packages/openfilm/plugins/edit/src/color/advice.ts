/**
 * What the color workbench advises for each shot: its finished picture measured by the plugin's server code
 * (plugins/color grade.mjs adviceOf, the same findings `openfilm color look` tells an agent), asked again a moment
 * after anything the pictures are made of changes (a clip's style, a file of its grade), and what the person chose to
 * ignore, kept for the project in this browser.
 */
import * as React from 'react';
import { pluginApi } from 'openfilm/studio';

export type Finding =
  | { kind: 'log' }
  | { kind: 'clipped' | 'crushed'; share: number }
  | { kind: 'dark' | 'bright'; ire: number }
  | { kind: 'cast'; cast: 'warm' | 'cool' | 'green' | 'magenta'; kelvin: number; tint: number }
  | { kind: 'skin'; degrees: number }
  | { kind: 'jump'; from: string; ire: number; kelvin: number };
export interface ShotAdvice { id: string; middle: number; kelvin: number; findings: Finding[] }

const server = pluginApi('color');

/** A short stand-in for a text, to tell when it changed. */
function hashOf(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/**
 * Each shot's advice, by id (null until first read), and whether it is being worked out. `made`: what the pictures
 * are made of, as text (each clip's file, cut and style, and the texts of its grade's files): asked again when it
 * changes.
 */
export function useAdvice(projectId: string, made: string): { advice: ReadonlyMap<string, ShotAdvice> | null; busy: boolean } {
  const [advice, setAdvice] = React.useState<ReadonlyMap<string, ShotAdvice> | null>(null);
  const [busy, setBusy] = React.useState(false);
  const key = React.useMemo(() => hashOf(made), [made]);
  React.useEffect(() => {
    let live = true;
    setBusy(true);
    const t = window.setTimeout(() => {
      server.get<{ clips: ShotAdvice[] }>(`projects/${encodeURIComponent(projectId)}/advice`)
        .then((got) => { if (live) setAdvice(new Map(got.clips.map((c) => [c.id, c]))); })
        .catch(() => { if (live) setAdvice((was) => was ?? new Map()); })
        .finally(() => { if (live) setBusy(false); });
    }, 700);
    return () => { live = false; window.clearTimeout(t); };
  }, [projectId, key]);
  return { advice, busy };
}

/** What the person chose to ignore in this project: `<clip id>:<kind>` (meant as it is: a white page, a night). */
export function useIgnored(projectId: string): [ReadonlySet<string>, (clip: string, kind: Finding['kind']) => void] {
  const storeKey = `openfilm.color.ignored.${projectId}`;
  const [ignored, setIgnored] = React.useState<ReadonlySet<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(storeKey) ?? '[]') as string[]); } catch { return new Set(); }
  });
  const ignore = React.useCallback((clip: string, kind: Finding['kind']) => {
    setIgnored((was) => {
      const next = new Set(was).add(`${clip}:${kind}`);
      try { localStorage.setItem(storeKey, JSON.stringify([...next])); } catch { /* this visit only */ }
      return next;
    });
  }, [storeKey]);
  return [ignored, ignore];
}
