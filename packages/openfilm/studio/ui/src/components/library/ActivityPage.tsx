/**
 * An activity of the Community (lib/activities), on a page of its own: what it is and until when, what is won, how it
 * goes, who won, and the films made for it. How one takes part is the console's to say: by publishing a film with its
 * tag, which the publish page has on it already when it is come to from here, by handing in such a film with the address
 * of its post elsewhere, by one press with the account, or at an address.
 */
import * as React from 'react';
import { ArrowUpRight, Check, Gift, Hash, Loader2, Trophy } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { activitySchedule } from '../../i18n/activity-schedule';
import { activityPicture, entered, inLanguage, openJoin, prizeName, useActivities, useActivityDays, useJoined, withoutPicture, type Activity } from '@/lib/activities';
import { askEntry } from '@/lib/community-share';
import { filmEntry, useFilms } from '@/lib/film-pages';
import { PickList } from '../chat-home/tools/PickList';
import { ArticleBody, parseDoc } from './Article';
import { useRemix } from './ExamplePage';
import { FilmCard } from './FilmCard';
import { ActivitySchedule } from './ActivitySchedule';
import { ActivityTitle } from './ActivityCards';
import { useMyWorks } from './MyWorks';
import styles from './ActivityPage.module.css';

/* an address as it is read: the site and what follows, without what says nothing */
const shown = (link: string) => link.replace(/^https:\/\/(?:www\.)?/, '').replace(/\/$/, '');

/** The button one takes part by, as the console has it. */
function Join({ activity }: { activity: Activity }) {
  const t = useT(), language = useLanguage(), join = activity.join, joining = useJoined(activity), { joined, count, busy, failed, turn } = joining;
  if (!activity.running || !join) return null;
  const words = inLanguage(join.label, language) || t(join.by === 'signup' ? 'activity.signUp' : join.by === 'post' ? 'activity.handIn' : 'activity.join');
  const wrong = failed ? t(failed === 'link' ? 'activity.wrongLink' : failed === 'film' ? 'activity.wrongFilm' : 'activity.notSent') : '';
  if (join.by === 'post') return <HandIn activity={activity} joining={joining} words={words} told={wrong} />;
  if (join.by !== 'signup') return <button type="button" className={styles.join} onClick={() => (join.link ? openJoin(join.link) : askEntry(activity.tag!))} data-activity-join={join.by}>{words}</button>;
  return (
    <div className={styles.signup}>
      <button type="button" className={styles.join} data-joined={joined || undefined} disabled={busy || joined} onClick={turn} data-activity-join="signup">
        {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : joined ? <Check size={16} strokeWidth={2} aria-hidden /> : null}{joined ? t('activity.signedUp') : words}
      </button>
      {joined ? <button type="button" className={styles.leave} disabled={busy} onClick={turn} data-activity-leave="">{t('activity.takeBack')}</button> : null}
      <span role="status">{wrong || (count ? t('activity.signedUps').replace('{n}', new Intl.NumberFormat(language).format(count)) : '')}</span>
    </div>
  );
}

/** A film shared in the Community and its post elsewhere, handed in together: one an account, others in their place until it closes. */
function HandIn({ activity, joining: { joined, film, link, busy, failed, turn, hand }, words, told }: { activity: Activity; joining: ReturnType<typeof useJoined>; words: string; told: string }) {
  const t = useT(), { read, reload } = useMyWorks(), works = read && read !== 'failed' ? read.works : [];
  /* come back to from publishing, or after it was done on another computer: as they are now */
  React.useEffect(reload, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, write] = React.useState<string | null>(null), [picked, pick] = React.useState<string | null>(null), [again, setAgain] = React.useState(false), writing = !joined || !link || again;
  /* those first shared since it began, the newest first; one still in review will do */
  const films = works.filter((work) => work.kind === 'film' && ['listed', 'reviewing', 'uploading'].includes(work.state) && work.versions.every(({ at }) => at >= activity.from))
    .map((work) => ({ id: `example:${work.key.replace(/^films\//, '')}`, name: work.title }));
  const titled = (id: string) => films.find((one) => one.id === id)?.name ?? works.find((work) => `example:${work.key.replace(/^films\//, '')}` === id)?.title ?? id.slice(id.indexOf('/') + 1);
  if (film && !films.some((one) => one.id === film)) films.push({ id: film, name: titled(film) });
  const chosen = picked ?? film ?? films[0]?.id ?? null;
  const share = () => askEntry(activity.tag!);
  return (
    <div className={styles.signup} data-activity-join="post">
      {writing ? (
        <form className={styles.both} onSubmit={(event) => { event.preventDefault(); void hand(chosen, draft ?? link ?? '').then((done) => { if (done) { write(null); pick(null); setAgain(false); } }); }}
          onKeyDown={(event) => { if (event.key === 'Escape' && again) { event.stopPropagation(); setAgain(false); } }}>
          <div className={styles.hand} data-activity-films-of="">
            {chosen ? <span><PickList id="activity-film" words={titled(chosen)} label={t('activity.pickFilm')} options={films} value={chosen} on onChange={pick} /></span> : <p>{t('activity.noFilm')}</p>}
            <button type="button" className={styles.join} data-quiet={chosen ? '' : undefined} onClick={share} data-activity-share="">{t('activity.share')}</button>
          </div>
          <div className={styles.hand}>
            <input type="text" inputMode="url" autoComplete="off" spellCheck={false} maxLength={2000} required value={draft ?? (again ? link ?? '' : '')} aria-label={t('activity.handLink')} placeholder={t('activity.handLink')} aria-invalid={failed === 'link' || undefined}
              onChange={(event) => write(event.target.value)} data-activity-link="" />
            <button type="submit" className={styles.join} disabled={busy}>{busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : null}{words}</button>
          </div>
        </form>
      ) : (
        <>
          <span className={styles.handed} data-activity-handed=""><Check size={16} strokeWidth={2} aria-hidden />{t('activity.handed')}{film ? <b>{titled(film)}</b> : null}<a href={link!} target="_blank" rel="noreferrer noopener">{shown(link!)}</a></span>
          <button type="button" className={styles.leave} disabled={busy} onClick={() => setAgain(true)} data-activity-again="">{t('activity.handAgain')}</button>
          <button type="button" className={styles.leave} disabled={busy} onClick={turn} data-activity-leave="">{t('activity.handBack')}</button>
        </>
      )}
      <span role="status" data-failed={failed || undefined}>{told}</span>
    </div>
  );
}

/** What is won: each prize, its credits, and how many win it. */
function Prizes({ activity }: { activity: Activity }) {
  const t = useT(), number = new Intl.NumberFormat(useLanguage());
  return (
    <div data-activity-prizes="">
      <ul className={styles.prizes}>
        {activity.prizes.map(({ credits, places }, prize) => (
          <li key={prize}><span>{prizeName(t, prize)}</span><b>{number.format(credits)}</b><span>{t(places === 1 ? 'activity.place' : 'activity.places').replace('{n}', number.format(places))}</span></li>
        ))}
      </ul>
      {activity.running && !activity.closes && activity.judging ? <p className={styles.note}>{t('activity.judged').replace('{n}', String(activity.judging))}</p> : null}
    </div>
  );
}

export function ActivityPage({ id }: { id: string }) {
  const t = useT(), language = useLanguage();
  const all = useActivities(), activity = all?.find((one) => one.id === id), daysOf = useActivityDays();
  // A deadline alone never publishes a contest. Wait for its official results.
  const published = activity?.state === 'over' && (!activity.prizes.length || activity.winners.length > 0);
  const films = useFilms(published ? undefined : null);
  const { remix, dialog } = useRemix();
  const words = activity ? inLanguage(activity.body, language) : '', doc = React.useMemo(() => parseDoc(words), [words]);
  if (!activity) return <div className={styles.page} data-community-scroll="" aria-busy={!all}>{all ? <p className={styles.none}>{t('activity.gone')}</p> : null}</div>;
  const { days, stands } = daysOf(activity), text = inLanguage(activity.text, language), reward = activity.prizes.length ? '' : inLanguage(activity.reward, language);
  const filmOf = (entry: string | null) => (entry ? films?.find((film) => filmEntry(film) === entry) : undefined);
  const won = new Set(activity.winners.map(({ film }) => film)), others = (published ? films ?? [] : []).filter((film) => !won.has(filmEntry(film) ?? '') && entered(activity, film.tags));
  /* the films first, in the order of their prizes; one no longer listed, by its maker's name */
  const winning = activity.winners.flatMap((one) => { const film = filmOf(one.film); return film ? [{ ...one, shown: film }] : []; }), named = activity.winners.filter((one) => !filmOf(one.film));
  const scheduled = !!(activity.prizes.length && activity.closes && activity.judging);
  const body = words ? <section className={styles.body}><ArticleBody blocks={doc.blocks} /></section> : null;
  return (
    <div className={styles.page} data-community-scroll="" data-activity-page={id} data-activity-state={activity.state}>
      <div className={styles.column}>
        <header className={styles.head} data-plain={activity.picture ? undefined : ''}>
          {activity.picture ? <img src={activityPicture(activity)} alt="" draggable={false} onError={withoutPicture} /> : null}
          <div>
            <p className={styles.when}><b data-running={activity.running || undefined}>{stands}</b>{scheduled && activity.state === 'judging' ? activitySchedule[language].closed : days}</p>
            <h1><ActivityTitle activity={activity} /></h1>
            {text ? <p className={styles.text}>{text}</p> : null}
            {activity.prizes.length ? <Prizes activity={activity} /> : null}
            {reward || activity.tag ? (
              <dl>
                {reward ? <div><dt><Gift size={15} strokeWidth={1.8} aria-hidden />{t('activity.reward')}</dt><dd>{reward}</dd></div> : null}
                {activity.tag ? <div><dt><Hash size={15} strokeWidth={1.8} aria-hidden />{t('activity.tag')}</dt><dd>{activity.tag}</dd></div> : null}
              </dl>
            ) : null}
            {activity.running && <Join activity={activity} />}
          </div>
        </header>
        {published && activity.winners.length ? (
          <section data-activity-winners="">
            <h2><Trophy size={18} strokeWidth={1.8} aria-hidden />{t('activity.winnersOf')}</h2>
            {winning.length ? <div className={styles.grid}>{winning.map(({ prize, link, shown: film }) => <div key={film.id} data-activity-winner={prize}><p className={styles.prize}>{prizeName(t, prize)}{link ? <a href={link} target="_blank" rel="noreferrer noopener"><span>{shown(link)}</span><ArrowUpRight size={14} strokeWidth={1.8} aria-hidden /></a> : null}</p><FilmCard film={film} onRemix={remix} /></div>)}</div> : null}
            {named.length ? (
              <ul className={styles.named}>{named.map((one, i) => (
                <li key={i} data-activity-winner={one.prize}><span>{prizeName(t, one.prize)}</span><b>{one.name}</b>{one.link ? <a href={one.link} target="_blank" rel="noreferrer noopener">{shown(one.link)}<ArrowUpRight size={14} strokeWidth={1.8} aria-hidden /></a> : null}</li>
              ))}</ul>
            ) : null}
          </section>
        ) : null}
        {scheduled ? <div className={styles.details}>
          {body}
          <ActivitySchedule activity={activity} />
        </div> : body}
        {published && activity.tag && films && (!activity.prizes.length || others.length > 0) ? (
          <section data-activity-films="">
            <h2>{t('activity.films')}{others.length ? <small>{others.length}</small> : null}</h2>
            {others.length ? <div className={styles.grid}>{others.map((film) => <FilmCard key={film.id} film={film} onRemix={remix} />)}</div> : <p className={styles.none}>{t('activity.noFilms')}</p>}
          </section>
        ) : null}
      </div>
      {dialog}
    </div>
  );
}
