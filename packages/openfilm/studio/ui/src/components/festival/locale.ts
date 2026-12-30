import { useLanguage } from '@/i18n';
import { startsAtRelease, boundaries } from './schedule';

// Keep campaign copy independent of the rest of the desktop's language packs.
export const useFestivalEnglish = () => useLanguage() !== 'zh-CN';

export function localWindow(id: string): string {
  const [, contest, close] = boundaries;
  const local = new Intl.DateTimeFormat('en', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  });
  if (id === 'beta') return local.format(new Date(contest[1]));
  const start = startsAtRelease(id) ? contest : boundaries[0];
  // Dates are end-inclusive in the UI, half-open in the schedule.
  return local.formatRange(new Date(start[1]), new Date(Date.parse(close[1]) - 60_000));
}
