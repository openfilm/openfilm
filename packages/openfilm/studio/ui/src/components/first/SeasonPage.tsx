/** The dated feature is a suggestion. The actual event window stays visible on each card. */
import * as React from 'react';
import { ArrowLeft, CalendarDays, ChevronRight, List } from 'lucide-react';
import type { Season, SeasonThing } from './season';
import css from './season.module.css';

function mondayIndex(date: string) {
  return (new Date(date).getUTCDay() + 6) % 7;
}

function Calendar({ season, date, select, onBack }: {
  season: Season; date: string; select: (date: string) => void; onBack: () => void;
}) {
  const { days, locale, Flower, words, today } = season;
  const current = new Date(date);
  const month = locale === 'zh-CN'
    ? `${current.getUTCFullYear()} 年 ${current.getUTCMonth() + 1} 月`
    : current.toLocaleDateString(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' });
  const weekday = current.toLocaleDateString(locale, { weekday: 'long', timeZone: 'UTC' });
  const week = locale === 'zh-CN' ? [...'一二三四五六日'] : ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  const dayLabel = new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: 'UTC' });

  function move(event: React.KeyboardEvent) {
    const at = days.findIndex(day => day.date === date);
    const to = {
      ArrowDown: at + 7, ArrowUp: at - 7, ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: days.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    select(days[Math.min(days.length - 1, Math.max(0, to))].date);
  }

  return (
    <aside className={css.calendar}>
      <button type="button" className={css.back} data-first-back="" onClick={onBack}>
        <ArrowLeft size={17} strokeWidth={1.6} aria-hidden />{words.back}
      </button>
      <div className={css.leaf}>
        <time dateTime={date}>
          <b>{date.slice(-2)}</b>
          <span>{month}<small>{weekday}</small></span>
        </time>
        <div role="group" aria-label={words.dates} className={css.days} onKeyDown={move}>
          {week.map(name => <span key={name} aria-hidden>{name}</span>)}
          {days.map(day => (
            <button key={day.date} type="button" data-season-day={day.date} aria-label={dayLabel.format(new Date(day.date))}
              style={{ gridColumn: mondayIndex(day.date) + 1 }} aria-pressed={date === day.date}
              aria-current={day.date === today ? 'date' : undefined} tabIndex={date === day.date ? 0 : -1}
              onClick={() => select(day.date)}>
              {Number(day.date.slice(-2))}
            </button>
          ))}
        </div>
      </div>
      <div className={css.flower}><Flower /></div>
    </aside>
  );
}

function Directory({ season, choose }: { season: Season; choose: (item: SeasonThing) => void }) {
  return (
    <div className={css.directory}>
      {season.groups.map(group => group.things.length > 0 && (
        <section key={group.name}>
          <h2>{group.name}</h2>
          {group.things.map(item => (
            <button type="button" key={item.key} data-season-thing={item.key} onClick={() => choose(item)}>
              {item.name}<ChevronRight size={15} strokeWidth={1.5} aria-hidden />
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

export function SeasonPage({ season, onBack }: { season: Season; onBack: () => void }) {
  const { label, days, groups, words } = season;
  const [selected, setSelected] = React.useState<string | null>(null);
  const [manual, setManual] = React.useState<string | null>(null);
  const [all, setAll] = React.useState(false);
  const page = React.useRef<HTMLDivElement>(null);
  const day = days.find(one => one.date === (selected ?? season.today)) ?? days[0];
  const events = groups.flatMap(group => group.things);
  const chosen = events.find(item => item.key === manual && item.start <= day.date);
  const feature = chosen ?? events.find(item => item.key === day.key)!;

  function select(date: string, item?: SeasonThing) {
    setSelected(date);
    setAll(false);
    setManual(item?.key ?? null);
  }

  // A paused offer can disappear while selected. Fall back to the feature for this date.
  React.useEffect(() => { if (manual && !chosen) setManual(null); }, [manual, chosen]);
  React.useLayoutEffect(() => {
    const selector = all ? '[data-season-thing]' : '[data-season-day][aria-pressed="true"]';
    page.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }, [day.date, all]);

  return (
    <div ref={page} className={css.page} lang={season.locale} data-first-season-page="">
      <Calendar season={season} date={day.date} select={select} onBack={onBack} />
      <section className={css.program}>
        <header>
          <h1>{label}</h1>
          <button type="button" data-season-all="" className={css.toggle} aria-expanded={all}
            onClick={() => { setAll(!all); setManual(null); }}>
            {all ? <CalendarDays size={16} aria-hidden /> : <List size={17} aria-hidden />}
            {all ? words.pick : words.all}
          </button>
        </header>
        {all
          ? <Directory season={season} choose={item => select(item.start > day.date ? item.start : day.date, item)} />
          : <div className={css.detail} aria-live="polite" aria-atomic="true" data-season-shown={feature.key}>
            <article key={feature.key}>
              <div className={css.picture}>{feature.picture}</div>
              <div className={css.caption}>{chosen ? words.all : words.pick}</div>
              <h2>{feature.caption}</h2>
              <p>{feature.say}</p>
              <dl>
                <dt>{words.when}</dt><dd>{feature.when}</dd>
                <dt>{feature.reward.label}</dt><dd>{feature.reward.value}</dd>
                {feature.total && <><dt>{feature.total.label}</dt><dd>{feature.total.value}</dd></>}
              </dl>
            </article>
          </div>}
      </section>
    </div>
  );
}
