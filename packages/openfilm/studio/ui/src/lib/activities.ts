/**
 * The Community's activities (studio/server/community-activities.mjs): what one takes part in, written and changed at any
 * time in OpenFilm's own console, how one takes part among it. One with prizes closes at a moment, is judged for some days,
 * and then says who won, whose credits come with it. The one running is on Chat's home (components/chat-home/ActivityDeck), all of them,
 * those that ended among them, are under 活动 there and on a page of their own (library/ActivitiesPage), and each has its page in the
 * Community (library/ActivityPage).
 */
import { useKeepsakeScope } from './keepsakes.ts';
import * as React from 'react';
import { useLanguage, useT, type Language } from '@/i18n';
import { activityDeadline } from './activity-words';
import { subscribeCommunityIndex } from './community-live';
import { openPlugins, type PluginsLine } from './plugins-window';
import { askedToSignIn, requireAccount } from './sign-in-gate';

type Said = Readonly<Record<string, string>>;
export interface Activity {
  id: string; title: Said; text: Said;
  /** what is given for it, in a few words */
  reward: Said;
  /** how it goes, in Markdown */
  body: Said;
  /** how one takes part: with a film of its tag, with one and the address of its post elsewhere, by one press with the account, or at an address; null: it is only read about.
   *  `label`: what the button says, where the console has words of its own for it */
  join: { by: 'film' | 'post' | 'signup' | 'link'; label: Said; link: string | null } | null;
  /** its films carry it */
  tag: string | null;
  /** what is won, in credits, and how many win it, the first prize first */
  prizes: readonly { credits: number; places: number }[];
  /** who won, by prize: with a film, as the Community names it (`example:<owner>/<name>`), and its post elsewhere where one was handed in */
  winners: readonly { prize: number; film: string | null; link: string | null; name: string }[];
  from: string; until: string | null;
  /** the moment it closes, and in how many days after it the winners are named (0: not said) */
  closes: string | null; judging: number;
  state: 'on' | 'judging' | 'over';
  /** it is on */
  running: boolean; picture: boolean;
}

/** The words in a language; English is always there. */
export const inLanguage = (said: Said, language: Language): string => said[language] ?? said[language.split('-')[0]!] ?? said.en ?? '';
export const activityPicture = (activity: Activity): string => `/api/activities/${encodeURIComponent(activity.id)}/picture`;
/** A picture that could not be read is not drawn: what is under it stands, and never the browser's broken sign. */
export const withoutPicture = (event: React.SyntheticEvent<HTMLImageElement>): void => { event.currentTarget.style.visibility = 'hidden'; };
/** One's page in the Community; `fromHome`: come to from Chat's home, and left for it. */
export const openActivity = (id: string, fromHome = false): void => openPlugins({ line: `activity:${id}`, ...(fromHome ? { fromHome: { query: '', category: null } } : {}) });
/** The page of all of them; `fromHome`: as for one. */
export const openActivities = (fromHome = false): void => openPlugins({ line: 'activities', ...(fromHome ? { fromHome: { query: '', category: null } } : {}) });
/** Its films: those with its tag. */
export const entered = (activity: Activity, tags: readonly string[] | undefined): boolean => Boolean(activity.tag && tags?.some((tag) => tag.toLowerCase() === activity.tag!.toLowerCase()));

// Home, the deck and the Events tab share one read, one retry and one deadline clock.
let known: readonly Activity[] | null = null;
const readers = new Set<() => void>();
let stop: (() => void) | undefined;
const endsAt = (item: Activity) => item.closes ? Date.parse(item.closes) : item.until ? Date.parse(item.until + 'T24:00:00') : Infinity;

/** Even when Studio is unreachable, a cached listing cannot extend submissions past their deadline. */
function publish(all: readonly Activity[]) {
  const now = Date.now();
  const next = all.map((item): Activity => {
    if (item.state !== 'on') return item.running ? { ...item, running: false } : item;
    if (!item.running || !(endsAt(item) <= now)) return item;
    return { ...item, running: false, state: item.prizes.length && !item.winners.length ? 'judging' : 'over' };
  });
  if (known === all && next.every((item, i) => item === all[i])) return;
  known = next;
  for (const notify of readers) notify();
}

function watchActivities() {
  let timer: number | undefined, request: AbortController | undefined;
  let first = true;
  function schedule(delay: number) {
    window.clearTimeout(timer);
    if (document.hidden) return;
    // Studio omits future listings. Date-only events start on the local day, timed ones at UTC midnight.
    const now = Date.now(), day = new Date(now);
    const next = Math.min(day.setHours(24, 0, 0, 0), new Date(now).setUTCHours(24, 0, 0, 0),
      ...(known ?? []).filter(item => item.running).map(endsAt).filter(at => at > now));
    timer = window.setTimeout(read, Math.min(delay, next - now));
  }
  async function read() {
    if (known) publish(known);
    request?.abort();
    const current = request = new AbortController();
    schedule(15_000);
    try {
      const res = await fetch('/api/activities', { cache: 'no-store', signal: AbortSignal.any([current.signal, AbortSignal.timeout(12_000)]) });
      if (!res.ok) throw new Error(String(res.status));
      const { activities } = await res.json() as { activities: Activity[] };
      if (!Array.isArray(activities) || activities.some(item => !item?.id || !item.title || !item.text || !item.reward
        || !Array.isArray(item.prizes) || !Array.isArray(item.winners) || !['on', 'judging', 'over'].includes(item.state))) {
        throw new Error('Invalid activities');
      }
      if (current.signal.aborted) return;
      publish(activities);
      // A startup read may be the saved index while Studio revalidates it in the background.
      schedule(first ? 6_000 : activities.length ? 120_000 : 30_000);
    } catch {
      if (current.signal.aborted) return;
      if (!known) publish([]);
      schedule(first ? 2_000 : 15_000);
    }
    first = false;
  }
  const resume = () => { if (!document.hidden) void read(); };
  const off = subscribeCommunityIndex(resume);
  window.addEventListener('focus', resume);
  window.addEventListener('online', resume);
  document.addEventListener('visibilitychange', resume);
  void read();
  return () => {
    off();
    request?.abort();
    window.clearTimeout(timer);
    window.removeEventListener('focus', resume);
    window.removeEventListener('online', resume);
    document.removeEventListener('visibilitychange', resume);
  };
}

function subscribe(notify: () => void) {
  readers.add(notify);
  stop ??= watchActivities();
  return () => {
    readers.delete(notify);
    if (!readers.size) { stop?.(); stop = undefined; }
  };
}
/** All of them, those running first. Null while waiting for the initial read. */
export function useActivities(): readonly Activity[] | null {
  return React.useSyncExternalStore(subscribe, () => known, () => null);
}

/** What a prize is called: 0 is the first. */
export const prizeName = (t: (key: string) => string, prize: number): string => (prize < 3 ? t(`activity.prize${prize + 1}`) : t('activity.prizeN').replace('{n}', String(prize + 1)));

/** Show the exact deadline while an activity is open, then its results date or calendar range. */
export function useActivityDays(): (activity: Activity) => { days: string; stands: string } {
  const language = useLanguage(), t = useT();
  return ({ from, until, running, closes, judging, state }) => {
    const said = t(state === 'judging' ? 'activity.judging' : running ? 'activity.running' : 'activity.over');
    if (closes && running) return { days: activityDeadline(closes, language), stands: said };
    if (closes && judging && state === 'judging') return { days: t('activity.judgedBy').replace('{when}', new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric', timeZone: 'Asia/Shanghai' }).format(new Date(Date.parse(closes) + judging * 86_400_000))), stands: said };
    const day = new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric', timeZone: 'UTC' }), start = new Date(from);
    return { days: until ? day.formatRange(start, new Date(until)) : t('activity.since').replace('{day}', day.format(start)), stands: said };
  };
}

/** How long is left of it, in whole days, then in whole hours; empty: it is not on, or has no end. */
export function useTimeLeft(): (activity: Activity) => string {
  const language = useLanguage(), t = useT(), [now, look] = React.useState(Date.now);
  React.useEffect(() => { const timer = window.setInterval(() => look(Date.now()), 60_000); return () => window.clearInterval(timer); }, []);
  return ({ running, closes, until }) => {
    /* a day ends with it, by this computer's clock */
    const end = closes ? new Date(closes) : until ? new Date(`${until}T24:00:00`) : null;
    if (!running || !end) return '';
    const hours = Math.floor((end.getTime() - now) / 3_600_000);
    if (hours < 1) return t('activity.soon');
    const time = new Intl.NumberFormat(language, { style: 'unit', unit: hours < 24 ? 'hour' : 'day', unitDisplay: 'long' }).formatToParts(hours < 24 ? hours : Math.floor(hours / 24));
    return t('activity.left').replace('{time}', time.map(({ value }) => value.trim()).filter(Boolean).join(language === 'ko' ? '' : ' '));
  };
}

/** Opens the address one takes part at: a place of the Community here, any other in the browser. */
export function openJoin(link: string): void {
  const place = 'openfilm://community/';
  if (link.startsWith(place)) openPlugins({ line: link.slice(place.length) as PluginsLine });
  else window.open(link, '_blank', 'noopener');
}

/** The address in what was pasted (a site's share button copies words around it); null: there is none. */
export function addressIn(pasted: string): string | null {
  const found = /https?:\/\/[^\s"'<>\\，。；！、）】]+/i.exec(pasted)?.[0] ?? /^(?:[\w-]+\.)+[a-z]{2,}\/\S+$/i.exec(pasted.trim())?.[0];
  if (!found) return null;
  try { const at = new URL(/^https?:/i.test(found) ? found : `https://${found}`); at.protocol = 'https:'; return at.href; } catch { return null; }
}

interface Handed { film: string; link: string }
/** `film`, `link`: the film the person handed in, as the Community names it, and its post elsewhere */
export interface Joined { joined: boolean; count: number | null; film?: string | null; link?: string | null }
export interface Joining extends Joined { busy: boolean; failed: 'sent' | 'film' | 'link' | null; turn: () => void; hand: (film: string | null, pasted: string) => Promise<boolean> }
/** Whether the person signed up for it, or handed in a film and its post, and how many did. `turn` signs up, or takes it back; `hand` hands both in, in the place of those before; asked to sign in first where they are not. */
export function useJoined(activity: Activity | undefined): Joining {
  const scope = useKeepsakeScope();
  const id = activity?.join?.by === 'signup' || activity?.join?.by === 'post' ? activity.id : null;
  const [stands, setStands] = React.useState<Joined>({ joined: false, count: null });
  const [busy, setBusy] = React.useState(false), [failed, setFailed] = React.useState<Joining['failed']>(null);
  const ask = React.useCallback(async (method: 'GET' | 'POST' | 'DELETE', handed?: Handed) => {
    const res = await fetch(`/api/activities/${encodeURIComponent(id!)}/join`, { method, ...(handed ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(handed) } : {}) }), body = await res.json().catch(() => ({})) as Joined & { code?: unknown };
    if (!res.ok) throw Object.assign(new Error(String(res.status)), { code: body.code });
    return body;
  }, [id]);
  React.useEffect(() => {
    if (!id || !scope) return;
    let live = true;
    void ask('GET').then((read) => { if (live) setStands(read); }, () => { /* not known: one may still sign up */ });
    return () => { live = false; };
  }, [id, ask, scope]);
  const send = async (method: 'POST' | 'DELETE', handed?: Handed): Promise<boolean> => {
    const again = () => void send(method, handed);
    if (!id || !requireAccount('join', again)) return false;
    setBusy(true);
    setFailed(null);
    try { setStands(await ask(method, handed)); return true; } catch (error) {
      if (!askedToSignIn(error, 'join', again)) { const { code } = error as { code?: unknown }; setFailed(code === 'invalid_link' ? 'link' : code === 'invalid_film' ? 'film' : 'sent'); }
      return false;
    } finally { setBusy(false); }
  };
  return { ...stands, busy, failed, turn: () => void send(stands.joined ? 'DELETE' : 'POST'), hand: async (film, pasted) => {
    const link = addressIn(pasted);
    if (film && link) return send('POST', { film, link });
    setFailed(film ? 'link' : 'film');
    return false;
  } };
}
