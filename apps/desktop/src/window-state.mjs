/**
 * What the window looked like when it was last closed: where it was, how wide the chat was, whether it was shown,
 * which tabs were open, which language its page was in; the editors in windows of their own (workbench-windows.mjs);
 * which version of the welcome was gone through, and the port Studio takes while its own is in use. The last two are here
 * and not in the page's storage: that is kept by address, so on another port it starts empty.
 * Kept in the app's data folder. Reads no Electron module, so `node --test` can use it.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readBenchWindows } from './workbench-windows.mjs';

export const CHAT_MIN = 340;
export const CHAT_DEFAULT = 420;
export const STUDIO_MIN = 640;
export const WINDOW_MIN = { width: CHAT_MIN + STUDIO_MIN, height: 600 };

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
/** The version of the welcome there was before the file told of it. */
const GUIDE_BEFORE = 1;

/** The saved state, made sensible: anything missing or odd is the default. */
export function readWindowState(dir) {
  let raw = {}, before = false;
  try { raw = JSON.parse(readFileSync(join(dir, 'window.json'), 'utf8')); before = true; } catch { /* first launch */ }
  const b = raw.bounds;
  const bounds = b && [b.x, b.y, b.width, b.height].every(finite)
    ? { x: Math.round(b.x), y: Math.round(b.y), width: Math.max(WINDOW_MIN.width, Math.round(b.width)), height: Math.max(WINDOW_MIN.height, Math.round(b.height)) }
    : null;
  return {
    bounds,
    maximized: raw.maximized === true,
    chatWidth: finite(raw.chatWidth) ? Math.max(CHAT_MIN, Math.round(raw.chatWidth)) : CHAT_DEFAULT,
    chatOpen: raw.chatOpen !== false,
    /* the tabs as left (tabs.mjs reads them with care) */
    tabs: raw.tabs && typeof raw.tabs === 'object' && Array.isArray(raw.tabs.tabs) ? {
      tabs: raw.tabs.tabs.slice(0, 50), active: Number(raw.tabs.active) || 0,
      ...(Array.isArray(raw.tabs.offSidebar) ? { offSidebar: raw.tabs.offSidebar.filter(id => typeof id === 'string' && id) } : {}),
    } : null,
    /* the language Studio was last shown in, for what the app shows before a page is up */
    language: typeof raw.language === 'string' && raw.language.length <= 20 ? raw.language : null,
    /* the editors in windows of their own, where each was and whether it was open (workbench-windows.mjs reads them with care) */
    windows: readBenchWindows(raw.windows),
    /* the version of the welcome gone through (0: none yet); a file from before this was kept is of someone who has used the app */
    guide: Number.isInteger(raw.guide) && raw.guide >= 0 ? raw.guide : before ? GUIDE_BEFORE : 0,
    /* the port Studio had last while its own was taken by another program; null: never was */
    sparePort: Number.isInteger(raw.sparePort) && raw.sparePort > 1023 && raw.sparePort < 65534 ? raw.sparePort : null,
  };
}

export function writeWindowState(dir, state) {
  const file = join(dir, 'window.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(state)}\n`);
  renameSync(`${file}.tmp`, file);
}

/** Where a window with these bounds goes: on a display it overlaps, else centered on the main one. */
export function placeOnDisplays(bounds, displays, fallback) {
  if (!bounds) return fallback;
  const visible = displays.some(({ workArea: a }) => bounds.x < a.x + a.width - 80 && bounds.x + bounds.width > a.x + 80
    && bounds.y < a.y + a.height - 40 && bounds.y + 20 > a.y - 20);
  return visible ? bounds : { ...fallback, width: bounds.width, height: bounds.height };
}
