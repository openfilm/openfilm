import { beijingDate, beijingMidnight, boundaries, DAY, opensAt } from './schedule.ts';

// An editorial pick for each date, in order from Dec 30. These don't change participation windows.
const features = ['ideas', 'sale', 'film', 'whale', 'free', 'share', 'red', 'thanks', 'contribute', 'invite', 'promo', 'joint'];

export function guideCalendar(startsAt: number, listed: readonly string[]) {
  const from = Date.parse(boundaries[0][1]);
  const until = Date.parse(boundaries[2][1]);
  const first = beijingMidnight(opensAt('hub', startsAt));
  const days = [];
  for (let day = first; day < until; day += DAY) {
    const pick = features[(day - from) / DAY];
    // If the offer is paused, feature a different activity available on that date.
    const available = listed.filter(id => opensAt(id, startsAt) < day + DAY);
    const key = available.includes(pick) ? pick : available[0];
    if (key) days.push({ date: beijingDate(day), key });
  }
  return days;
}
