import { useLanguage } from '@/i18n';
import { startsAtRelease, boundaries } from './schedule';

// Keep campaign copy independent of the rest of the desktop's language packs.
export const useFestivalEnglish = () => useLanguage() !== 'zh-CN';

export function opening(id: string, startsAt: number, en: boolean, full = false) {
  const time = Math.max(startsAt, Date.parse(boundaries[startsAtRelease(id) ? 1 : 0][1]));
  const iso = new Date(time + 8 * 3600_000).toISOString();
  const date = en ? new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', day: 'numeric', month: 'short', ...(full ? {year:'numeric'} : {}),
  }).format(time) : iso.slice(full ? 0 : 5, 10).replaceAll('-', '.');
  return { date, time: iso.slice(11, 16) };
}

export function localWindow(id: string, startsAt: number): string {
  const [, contest, close] = boundaries;
  const local = new Intl.DateTimeFormat('en', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  });
  if (id === 'beta') return local.format(new Date(contest[1]));
  const start = startsAtRelease(id) ? contest : boundaries[0];
  // Dates are end-inclusive in the UI, half-open in the schedule.
  return local.formatRange(new Date(Math.max(startsAt, Date.parse(start[1]))), new Date(Date.parse(close[1]) - 60_000));
}
