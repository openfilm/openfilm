/**
 * One's own files by the shoot they are of, as the Library's wall shows them: nobody has to put them in order first.
 * A folder is a shoot, by its own name; one that holds many days' work (a phone's whole camera roll, the folder new
 * files land in) is told apart by the day, as are files in no folder at all. The newest first, in a shoot too.
 */
import type { OwnFile } from './library-wall';

export interface Shoot {
  id: string;
  /** the folder's name; none: a day */
  name: string | null;
  /** the folder it is in, from the library's top ('' for none) */
  dir: string;
  /** its first and last moment (ms) */
  from: number;
  to: number;
  files: OwnFile[];
}

/** A folder of no more than this many files is one shoot, whatever days they are from. */
const FEW = 60;
/** One of more is too when it is a few days' work: a trip. */
const DAYS = 5;
const DAY = 86400e3;

export const dayOf = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const newest = (a: OwnFile, b: OwnFile) => b.takenMs - a.takenMs || a.path.localeCompare(b.path, undefined, { numeric: true });

/** `landing`: the folder new files land in, told apart by the day however few they are. */
export function shootsOf(files: readonly OwnFile[], landing = ''): Shoot[] {
  const byDir = new Map<string, OwnFile[]>();
  for (const file of files) { const list = byDir.get(file.dir); if (list) list.push(file); else byDir.set(file.dir, [file]); }
  const shoots: Shoot[] = [];
  const add = (id: string, name: string | null, dir: string, list: OwnFile[]) => {
    list.sort(newest);
    shoots.push({ id, name, dir, from: list.at(-1)!.takenMs, to: list[0]!.takenMs, files: list });
  };
  for (const [dir, list] of byDir) {
    const times = list.map((file) => file.takenMs);
    const span = Math.max(...times.slice(0, 50_000)) - Math.min(...times.slice(0, 50_000));
    if (dir && dir !== landing && (list.length <= FEW || span < DAYS * DAY)) { add(`dir:${dir}`, dir.split('/').at(-1)!, dir, [...list]); continue; }
    const byDay = new Map<string, OwnFile[]>();
    for (const file of list) { const day = dayOf(file.takenMs); const same = byDay.get(day); if (same) same.push(file); else byDay.set(day, [file]); }
    for (const [day, same] of byDay) add(`day:${dir}:${day}`, null, dir, same);
  }
  /* the days of files in no folder and of the landing folder are the same days */
  const loose = new Map<string, Shoot>();
  const out = shoots.filter((shoot) => {
    if (shoot.name !== null || (shoot.dir && shoot.dir !== landing)) return true;
    const day = dayOf(shoot.to);
    const same = loose.get(day);
    if (!same) { loose.set(day, shoot); return true; }
    same.files = [...same.files, ...shoot.files].sort(newest);
    same.from = Math.min(same.from, shoot.from);
    same.to = Math.max(same.to, shoot.to);
    return false;
  });
  return out.sort((a, b) => b.to - a.to || a.id.localeCompare(b.id));
}

/**
 * When a shoot was, as one says it: 今天, 昨天, 12月16日, 12月16日 – 18日, with the year when it is not this one. The
 * language's own words and order, from the browser. `inside`: in the middle of a sentence (yesterday, not Yesterday).
 */
export function whenOf(from: number, to: number, lang: string, now = Date.now(), inside = false): string {
  const today = dayOf(now);
  const one = dayOf(from) === dayOf(to);
  if (one) {
    const ago = dayOf(to) === today ? 0 : dayOf(to) === dayOf(now - DAY) ? -1 : null;
    if (ago !== null) {
      const said = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(ago, 'day');
      return inside ? said : said.charAt(0).toLocaleUpperCase(lang) + said.slice(1);
    }
  }
  const year = new Date(now).getFullYear();
  const format = new Intl.DateTimeFormat(lang, { month: 'long', day: 'numeric', ...(new Date(to).getFullYear() === year && new Date(from).getFullYear() === year ? {} : { year: 'numeric' }) });
  return one ? format.format(to) : format.formatRange(from, to);
}
