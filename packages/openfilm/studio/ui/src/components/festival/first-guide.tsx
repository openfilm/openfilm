/** A short introduction to the events in the festival catalog. Participation stays on each event's page. */
import * as React from 'react';
import type { Season } from '../first/season';
import { listedOffer, useFestival } from './campaign';
import { categoryLabel, localizedEvents, type Category, type FestivalEvent } from './catalog';
import { briefFor } from './i18n/briefs';
import { calendar, calendarEn, guideLabels } from './i18n/calendar';
import { festivalLabels } from './i18n/labels';
import { guideCalendar } from './guide-calendar';
import { beijingDate, opensAt } from './schedule';
import { opening, useFestivalEnglish } from './locale';
import { poolCredits, poolFor, totalPool } from './prizes';
import { GuideCover } from './GuideCover';
import { cardCaption } from './FestivalCover';

function Flower() {
  return (
    <svg viewBox="-104 -104 208 208" fill="currentColor" aria-hidden="true">
      {[8, 68, 128, 188, 248, 308].map(angle => (
        <path key={angle} transform={`rotate(${angle})`} d="M0-9C-20-24-42-64-20-88Q-8-99 0-87Q21-106 30-78C37-51 12-29 0-9" />
      ))}
    </svg>
  );
}

// Use the fixed tiers for both totals. Participation and referral bonuses are separate.
function poolText(pool: typeof totalPool, en: boolean) {
  const cards = '$' + pool.usd.toLocaleString('en-US');
  const credits = en ? poolCredits(pool.points, true) : `${pool.points / 10_000} 万积分`;
  return en ? `${cards} Apple Gift Cards + ${credits}` : `${cards} 礼品卡 + ${credits}`;
}

function rewards({ id, subtitle, contest }: FestivalEvent, en: boolean) {
  const text = guideLabels(en);
  if (contest) return {
    reward: { label: text.eventPool, value: poolText(poolFor(id), en) },
    total: { label: text.contestTotal, value: poolText(totalPool, en) },
  };
  let value = subtitle;
  if (id === 'joint') value = text.joint;
  if (id === 'ideas') value = text.ideas;
  const offer = id === 'free' || id === 'sale';
  const label = offer ? text.offer : text.reward;
  return { reward: { label, value } };
}

/** Keep the descriptions short where the event's introduction repeats the reward. */
function say(id: string, en: boolean) {
  const text = guideLabels(en);
  switch (id) {
    case 'share': return text.share;
    case 'free': return text.free;
    case 'sale': return text.sale ?? briefFor(id, true).intro;
    case 'red': return text.red;
    case 'thanks': return briefFor(id, en).instructions[0][1];
    default: {
      const { intro } = briefFor(id, en);
      return en ? intro.replaceAll('\n', ' ') : intro;
    }
  }
}

const order: readonly Category[] = ['creative', 'perks', 'special'];
export function useSeason(): Season | null {
  const festival = useFestival();
  const en = useFestivalEnglish();
  return React.useMemo(() => {
    const { visible, phase, startsAt } = festival;
    if (!visible || (phase !== 'early' && phase !== 'open')) return null;
    const events = localizedEvents(en).filter(event => !event.badge && listedOffer(event.id, festival));
    const days = guideCalendar(startsAt, events.map(event => event.id));
    if (!days.length) return null;
    const end = (en ? calendarEn : calendar)[2]![0];
    const when = (id: string) => {
      const { date, time } = opening(id, startsAt, en);
      return `${date}${time === '00:00' ? '' : ' ' + time} — ${end} 23:59`;
    };
    return {
      label: festivalLabels(en).festivalName, Flower, today: festival.today, days, locale: en ? 'en' : 'zh-CN',
      groups: order.map(category => ({
        name: categoryLabel(category, en),
        things: events.filter(event => event.category === category).map(event => ({
          key: event.id, name: event.title, caption: event.contest ? cardCaption(event, en) : event.title,
          picture: <GuideCover event={event} en={en} />,
          say: say(event.id, en), ...rewards(event, en),
          start: beijingDate(opensAt(event.id, startsAt)), when: when(event.id) + guideLabels(en).zone,
        })),
      })),
      words: guideLabels(en).words,
    };
  }, [festival, en]);
}
