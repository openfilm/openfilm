/**
 * The Community's activities (studio/server/community-activities.mjs): what one takes part in, written and changed at any
 * time in OpenFilm's own console, how one takes part among it. One with prizes closes at a moment, is judged for some days,
 * and then says who won, whose credits come with it. The one running is on Chat's home (components/chat-home/ActivityDeck), all of them,
 * those that ended among them, are under 活动 there and on a page of their own (library/ActivitiesPage), and each has its page in the
 * Community (library/ActivityPage).
 */
import * as React from 'react';
import { useLanguage, useT, type Language } from '@/i18n';
import { useCommunityIndexEra } from './community-live';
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

/* as they were read last, so that what is drawn again is there at once */
let known: readonly Activity[] | null = null;
/** All of them, those running first; null: still being read. Read again when what the Community lists changes. */
export function useActivities(): readonly Activity[] | null {
  const [all, setAll] = React.useState(known), era = useCommunityIndexEra(), [closed, close] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    let live = true;
    void fetch('/api/activities').then(async (res) => { if (!res.ok) throw new Error(String(res.status)); return (await res.json() as { activities: Activity[] }).activities; })
      .then((read) => { known = read; if (live) setAll(read); }, () => { if (live) setAll((now) => now ?? []); });
    return () => { live = false; };
  }, [era, closed]);
  /* and as one closes */
  React.useEffect(() => {
    const next = Math.min(...(all ?? []).flatMap((one) => (one.running && one.closes ? [Date.parse(one.closes)] : []))) - Date.now();
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(close, Math.min(Math.max(next, 0) + 1000, 86_400_000));
    return () => window.clearTimeout(timer);
  }, [all]);
  return all;
}

/** What a prize is called: 0 is the first. */
export const prizeName = (t: (key: string) => string, prize: number): string => (prize < 3 ? t(`activity.prize${prize + 1}`) : t('activity.prizeN').replace('{n}', String(prize + 1)));

/** When it is, and how it stands: in days, as they are said in the language; one with a moment it closes at, until when, by this computer's clock. */
export function useActivityDays(): (activity: Activity) => { days: string; stands: string } {
  const language = useLanguage(), t = useT();
  return ({ from, until, running, closes, judging, state }) => {
    const said = t(state === 'judging' ? 'activity.judging' : running ? 'activity.running' : 'activity.over');
    if (closes && running) return { days: t('activity.closes').replace('{when}', new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(closes))), stands: said };
    if (closes && judging && state === 'judging') return { days: t('activity.judgedBy').replace('{when}', new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric' }).format(new Date(Date.parse(closes) + judging * 86_400_000))), stands: said };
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
  const id = activity?.join?.by === 'signup' || activity?.join?.by === 'post' ? activity.id : null;
  const [stands, setStands] = React.useState<Joined>({ joined: false, count: null });
  const [busy, setBusy] = React.useState(false), [failed, setFailed] = React.useState<Joining['failed']>(null);
  const ask = React.useCallback(async (method: 'GET' | 'POST' | 'DELETE', handed?: Handed) => {
    const res = await fetch(`/api/activities/${encodeURIComponent(id!)}/join`, { method, ...(handed ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(handed) } : {}) }), body = await res.json().catch(() => ({})) as Joined & { code?: unknown };
    if (!res.ok) throw Object.assign(new Error(String(res.status)), { code: body.code });
    return body;
  }, [id]);
  React.useEffect(() => {
    if (!id) return;
    let live = true;
    const read = () => void ask('GET').then((read) => { if (live) setStands(read); }, () => { /* not known: one may still sign up */ });
    read();
    /* somebody else is signed in now */
    window.addEventListener('openfilm:account', read);
    return () => { live = false; window.removeEventListener('openfilm:account', read); };
  }, [id, ask]);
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
