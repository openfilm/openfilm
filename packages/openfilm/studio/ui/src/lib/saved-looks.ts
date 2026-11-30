/**
 * The text looks the person saved (a look is a text's variables, `--color`, `--stroke`…), kept on this computer for any
 * project, in step across the windows and the inspectors open: the library drawer lists them among the text it offers,
 * and a plugin's inspector saves and drops them (the film's caption looks, its text's).
 */
import React from 'react';

export interface SavedLook { id: string; vars: Record<string, string> }
const SAVED_KEY = 'openfilm.captionPresets';
const MAX_SAVED = 24;

function readSaved(): SavedLook[] {
  try {
    const list = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((x): x is SavedLook => !!x && typeof x.id === 'string' && !!x.vars && typeof x.vars === 'object').slice(0, MAX_SAVED) : [];
  } catch { return []; }
}
function writeSaved(list: SavedLook[]) {
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, MAX_SAVED))); } catch { /* kept for this window only */ }
  window.dispatchEvent(new Event(SAVED_KEY));
}

/** The looks the person saved, kept in step across the inspectors open: the list, a look saved, one dropped. */
export function useSavedLooks(): [SavedLook[], (vars: Record<string, string>) => void, (id: string) => void] {
  const [saved, setSaved] = React.useState(readSaved);
  React.useEffect(() => {
    const again = () => setSaved(readSaved());
    window.addEventListener(SAVED_KEY, again);
    window.addEventListener('storage', again);
    return () => { window.removeEventListener(SAVED_KEY, again); window.removeEventListener('storage', again); };
  }, []);
  const save = React.useCallback((vars: Record<string, string>) => writeSaved([{ id: `s${Date.now().toString(36)}`, vars }, ...readSaved()]), []);
  const drop = React.useCallback((id: string) => writeSaved(readSaved().filter((x) => x.id !== id)), []);
  return [saved, save, drop];
}
