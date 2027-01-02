import { useRecord, type Winners } from './festival-client';
import { festivalLabels } from './i18n/labels';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CalendarDays, ChevronRight, X } from 'lucide-react';
import { activityPicture, inLanguage, openActivity, withoutPicture, type Activity } from '@/lib/activities';
import { activityDeadline } from '../../lib/activity-words';
import { useLanguage } from '@/i18n';
import { usePluginsWindow } from '@/lib/plugins-window';
import { MenuSelect, type MenuGroup } from '../MenuSelect';
import { PoolSummary } from './Awards';
import { tierNames } from './i18n/awards';
import { calendar, calendarEn, timeline } from './i18n/calendar';
import { changeGuestPage, listedOffer, festivalPrefix, previewPhase, showFestival, useFestival, useFestivalRetry } from './campaign';
import { categoryLabel, entryName, firstEditionsLast, getEvent, localizedEvents, outsideFestival, type FestivalEvent } from './catalog';
import { cardCaption, FestivalCover } from './FestivalCover';
import { BrandLogo } from '../BrandLogo';
import { PoolLine } from './FestivalArt';
import { useGiftOpened } from './FestivalPerks';
import { opening, localWindow, useFestivalEnglish } from './locale';
import { poolFor, poolCredits } from './prizes';
import { communityOpen, eventOpen, eventStatus, publishedIds, type Phase } from './schedule';
import { festivalModal } from './dialog';
import styles from './FestivalHub.module.css';

const filters = ['all', 'live', 'creative', 'perks', 'special'] as const;
const currentCalendarRow: Partial<Record<Phase, number>> = { early: 0, open: 1, review: 3, payout: 4 };

export function FestivalUnavailable() {
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  const { checking, retry } = useFestivalRetry();
  return <p className={styles.offline} role="status" lang={en ? 'en' : 'zh-CN'}>
    {t.festivalOffline}
    <button type="button" disabled={checking} onClick={retry}>{checking ? t.checking : t.retry}</button>
  </p>;
}

function previewGroups(en: boolean): MenuGroup[] {
  const t = festivalLabels(en);
  return [
    { choices: [{ value: '', label: t.currentTime, shown: t.now }] },
    { label: t.previewZone, choices: [
      { value: 'before', label: t.comingSoon, makes: t.dec29 },
      { value: 'early', label: t.perksOpen, makes: t.decemberRange },
      { value: 'open', label: t.contestsOpen, makes: t.contestPeriod },
      { value: 'review', label: t.previewJudging, makes: t.reviewWindow },
      { value: 'payout', label: t.resultsRewards, makes: t.payoutWindow },
      { value: 'ended', label: t.festivalOver, makes: t.fromJan25 },
    ] },
  ];
}

function FestivalDialog({ kind, close }: { kind: 'awards' | 'calendar'; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  const { startsAt, phase } = useFestival();
  const heading = kind === 'calendar'
    ? t.calendarTitle
    : t.grandTotal;
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog {...festivalModal} ref={ref} aria-labelledby={title} className={styles.dialog} onCancel={close}
    onClick={e => { if (e.target === ref.current) close(); }}>
    <article>
      <header>
        <h2 id={title}>{heading}</h2>
        <button type="button" aria-label={t.close} onClick={close}><X size={17} /></button>
      </header>
      {kind === 'awards' ? <PoolSummary /> : <>
        <div className={styles.keepsakes} role="group" aria-label={t.launchBadges}>
          {['beta', 'debut'].map(id => {
            const badge = getEvent(id, en);
            return <button key={id} type="button" onClick={() => { close(); showFestival(id); }}>
              <img src={badge.image} alt="" draggable={false} />
              <span><strong>{badge.title}</strong><small>{badge.subtitle}</small></span>
              <ChevronRight size={14} aria-hidden />
            </button>;
          })}
        </div>
        {en && <div className={styles.local}>
          <strong>{t.localTime}</strong>
          <dl>
            <dt>{t.localPerks}</dt><dd>{localWindow('free', startsAt)}</dd>
            <dt>{t.localContests}</dt><dd>{localWindow('film', startsAt)}</dd>
          </dl>
        </div>}
        <p className={styles.zone}>{t.calendarZone}</p>
        <ol>{(en ? calendarEn : calendar).map(([date, name, copy], index) =>
          <li key={date} aria-current={currentCalendarRow[phase] === index ? 'step' : undefined}>
            <time>{index === 0 ? opening('free', startsAt, en).date : date}</time><div><b>{name}</b><p>{copy}</p></div></li>)}</ol>
      </>}
    </article>
  </dialog>;
}

function Results({initial}: {initial:string}) {
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  const [id, setId] = useState(initial);
  const {data, busy, error, run} = useRecord<Winners>('results', en);
  const winners = data?.winners.filter(entry => entry.event === id) ?? [];
  const tiers = en ? tierNames.en : tierNames.zh;
  const labels = id === 'promo' ? tiers.slice(1, 4)
    : id === 'joint' ? [t.selectedFilmmakers]
    : tiers;
  const heading = id === 'contribute' && winners.length
    ? t.communityWinners
    : t.festivalResults;
  return <section className={styles.results}>
    <h3>{heading}</h3>
    <div role="group" aria-label={t.resultsByEvent}>{publishedIds.map(key =>
      <button type="button" aria-pressed={id === key} key={key} onClick={() => setId(key)}>{entryName(getEvent(key, en))}</button>)}</div>
    {id === 'contribute' && winners.some(w => w.prize < 4) && <p>{t.makerAwardNote}</p>}
    {winners.length ? labels.map((tier, index) => {
      const names = winners.filter(w => id === 'joint' || w.prize === index).map(w => w.timecode ? w.name + ' · ' + w.timecode : w.name);
      return names.length ? <p key={tier}><b>{tier}</b>{names.join(t.separator)}</p> : null;
    }) : <p role="status">{busy ? t.loadingResults : error ? <button onClick={() => run()}>{error} {t.retry}</button> : t.unpublished}</p>}
  </section>;
}

function deadlineFor(item: Activity, en: boolean) {
  if (item.closes) return activityDeadline(item.closes, en ? 'en' : 'zh-CN');
  // Date-only deadlines are calendar days, so a local UTC offset must not shift them.
  if (!item.until) return '';
  const t = festivalLabels(en);
  return en ? t.deadline + new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(item.until)) : item.until.slice(5).replace('-', '.') + t.deadline;
}

function CommunityCard({ item, fromHome, en }: { item: Activity; fromHome: boolean; en: boolean }) {
  const t = festivalLabels(en);
  const language = en ? 'en' : 'zh-CN';
  const deadline = item.running ? deadlineFor(item, en) : '';
  const note = item.winners?.length ? item.winners.map(w => w.name).join(t.separator)
    : inLanguage(item.reward, language) || inLanguage(item.text, language);
  return <button type="button" className={styles.liveCard} data-activity-open={item.id}
    onClick={() => {
      if (fromHome) changeGuestPage(null);
      openActivity(item.id, fromHome);
    }}>
    {item.picture && <span className={styles.picture}>
      <img alt="" loading="lazy" src={activityPicture(item)} onError={withoutPicture} />
    </span>}
    <span className={styles.descriptor}>
      <strong>{inLanguage(item.title, language)}</strong>
      {note && <span>{note}</span>}
      {deadline && <small>{deadline}</small>}
    </span>
    <ChevronRight size={16} />
  </button>;
}

function FestivalCard({ event, phase, opened, showStatus, en }: {
  event: FestivalEvent; phase: Phase; opened: boolean; showStatus: boolean; en: boolean;
}) {
  const t = festivalLabels(en);
  const { title, id, contest } = event;
  const caption = cardCaption(event, en);
  const status = eventStatus(phase, id, en);
  const pool = poolFor(id);
  const cards = '$' + pool.usd.toLocaleString('en-US') + t.appleValue;
  const note = id === 'red' && opened ? t.giftOpened : caption;
  const credits = poolCredits(pool.points, en);
  return <button className={styles.card} type="button" data-event={id} onClick={() => showFestival(id)}
    aria-label={[title, note, contest && cards + ' + ' + credits, status].filter(Boolean).join(t.listSeparator)}>
    <FestivalCover event={event} en={en} />
    {contest ? <span className={styles.reward}>
      <span>
        <strong>{caption}</strong>{cards} <span>+ {credits}</span>
        {showStatus && <small>{status}</small>}
      </span>
      <ChevronRight size={15} />
    </span> : <span className={styles.descriptor}>
      <strong>{title}</strong>
      <span>{note}</span>
      {showStatus && <small>{status}</small>}
    </span>}
  </button>;
}

const groups = [
  ['creative', (e: FestivalEvent) => e.category === 'creative'],
  ['perks', (e: FestivalEvent) => e.category === 'perks'],
  ['special', (e: FestivalEvent) => e.category === 'special' && !e.badge],
  ['badges', (e: FestivalEvent) => e.badge],
] as const;

export function FestivalHub({ all, fromHome = false, children, resultsFor }: {
  all: readonly Activity[] | null; fromHome?: boolean; children?: ReactNode; resultsFor?: string;
}) {
  const { sub } = usePluginsWindow();
  const initial = resultsFor ?? (!fromHome && publishedIds.find(key => festivalPrefix + key === sub) || 'film');
  const festival = useFestival();
  const { phase, preview, selected } = festival;
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  const language = useLanguage();
  const events = localizedEvents(en).filter(event => listedOffer(event.id, festival));
  const opened = useGiftOpened();
  const [filter, setFilter] = useState<typeof filters[number]>('all');
  const [dialog, setDialog] = useState<'calendar' | 'awards' | null>(null);
  const announced = phase === 'payout' || phase === 'ended';
  const live = all?.filter(item => outsideFestival(item) && communityOpen(item, selected)).sort(firstEditionsLast) ?? [];
  const active = events.filter(event => eventOpen(phase, event.id));
  const count = active.length + live.length;
  const listed = filter === 'all' ? events : filter === 'live' ? active : events.filter(event => event.category === filter);
  const community = live.length > 0 && (filter === 'all' || filter === 'live' || filter === 'creative') &&
    <section aria-label={t.communityLive} data-activities="on">
      <h3>{t.communityEvents}<span className={styles.status} data-live="">{t.liveStatus}</span></h3>
      <div className={styles.community}>{live.map(item => <CommunityCard key={item.id} item={item} fromHome={fromHome} en={en} />)}</div>
    </section>;
  const sections = groups.map(([kind, match]) => {
    const items = listed.filter(match);
    if (!items.length) return null;
    const heading = kind === 'badges' ? t.launchBadges : t[kind];
    const status = eventStatus(phase, items[0].id, en);
    const shared = items.every(item => eventStatus(phase, item.id, en) === status);
    const running = eventOpen(phase, items[0].id);
    return <section key={kind} aria-label={heading} data-band={kind}>
      <h3>{heading}{shared && <span className={styles.status} data-live={running ? '' : undefined}>
        {running ? t.openUntil : status}
      </span>}</h3>
      <div className={styles.row} data-size={items.length}>
        {items.map(event => <FestivalCard key={event.id} event={event} phase={phase} opened={opened} showStatus={!shared} en={en} />)}
      </div>
    </section>;
  });

  // Both home catalogs keep the full archive. The Community page supplies its own localized archive.
  const history = !fromHome && (!children || language === 'zh-CN' || language === 'en') ? children : (['judging', 'over'] as const).map(state => {
    const items = all?.filter(item => outsideFestival(item) && item.state === state);
    return items?.length ? <section key={state} data-activities={state}>
      <h3>{state === 'judging' ? t.communityJudging : t.communityPast}</h3>
      <div className={styles.community}>{items.map(item => <CommunityCard key={item.id} item={item} fromHome={fromHome} en={en} />)}</div>
    </section> : null;
  });
  return <div className={styles.hub} lang={en ? 'en' : 'zh-CN'} data-festival-phase={phase} data-filter={filter}>
    <header className={styles.sky}>
      <div className={styles.projection} aria-hidden />
      <div className={styles.premiere}>
        <span aria-hidden><BrandLogo /></span>
        <strong>OpenFilm 1.0</strong>
        <span>{t.releaseDate}</span>
      </div>
      <h2>{en ? <>{t.festivalName} <span>2027</span></> : <><span>2027</span> {t.festivalName}</>}</h2>
      <button type="button" className={styles.prizes} aria-haspopup="dialog" onClick={() => setDialog('awards')}>
        <PoolLine /><ChevronRight size={15} />
      </button>
      <div className={styles.dateline}>
        <button type="button" className={styles.calendar} aria-label={t.viewCalendar} aria-haspopup="dialog" onClick={() => setDialog('calendar')}>
          <CalendarDays size={14} />{t.festivalDates.replace('{date}', opening('free', festival.startsAt, en).date)}<ChevronRight size={13} />
        </button>
        <span>{timeline[phase][en ? 1 : 0]}</span>
      </div>
    </header>
    <div className={styles.bar}>
      <div className={styles.filters} role="group" aria-label={t.categories}>{filters.map(name =>
        <button key={name} type="button" aria-pressed={filter === name} onClick={() => setFilter(name)}>
          {name === 'all' || name === 'live' ? t[name] : categoryLabel(name, en)}
          {name === 'live' && <span> {count}</span>}
        </button>)}</div>
      {preview && <MenuSelect block={false} menuWidth="content" label={t.previewPeriod} prefix={t.preview}
        className={styles.switcher} value={selected ?? ''} groups={previewGroups(en)}
        onPick={value => previewPhase(value ? value as Phase : null)} />}
    </div>
    {announced && filter === 'all' && <Results key={initial} initial={initial} />}
    {filter === 'live' && !count && <p className={styles.empty} role="status">
      {!all ? t.loadingEvents
        : phase === 'before' ? t.openingDate
        : t.noEvents}
    </p>}
    {sections}
    {community}
    {filter === 'all' && history}
    {dialog && <FestivalDialog kind={dialog} close={() => setDialog(null)} />}
  </div>;
}
