import { Makers } from './Makers';
import { festivalLabels } from './i18n/labels';
import * as React from 'react';
import { ArrowDown, ArrowUpRight, Box, ChevronDown, ChevronRight, Download, Trophy } from 'lucide-react';
import { categoryLabel, getEvent } from './catalog';
import { listedOffer, showFestival, useFestival } from './campaign';
import { poolCredits, poolFor } from './prizes';
import { eventOpen, eventStatus, publishedIds } from './schedule';
import { AwardTable } from './Awards';
import { BrandLogo } from '../BrandLogo';
import { FestivalBadge } from './FestivalBadge';
import inviteBadge from './art/stills/invite-badge.webp';
import { DoorTitle, FilmTitle, WhaleMark } from './FestivalArt';
import { openGift, useGiftOpened } from './FestivalPerks';
import { briefFor } from './i18n/briefs';
import { opening, localWindow, useFestivalEnglish } from './locale';
import { OfferArt } from './OfferArt';
import { FestivalFilm } from './FestivalFilm';
import { WishBox } from './WishBox';
import { ContestPanel } from './ContestPanel';
import { PrivateScreening } from './PrivateScreening';
import { studioHost } from '@/lib/host';
import { openPlugins } from '@/lib/plugins-window';
import { useOwner, withAccount, useRecord, request, explain, type Perks } from './festival-client';
import { Participation, Notice, beginFilm } from './Participation';
import panel from './Participation.module.css';
import styles from './FestivalDetail.module.css';

// The official film taken apart, on the asset host. A changed kit goes up under a new name: files there are kept for good.
const ENTRY_KIT = 'https://openfilm.dev/library/festival/2027/OpenFilm-First-Solo-Flight-Kit.zip';

function Offer({en, thanks, open, preview, close}: {en: boolean; thanks: boolean; open: boolean; preview: boolean; close: () => void}) {
  const t = festivalLabels(en);
  const {data, error, busy, run} = useRecord<Perks>('perks', en);
  return <Participation en={en} title={getEvent(thanks ? 'thanks' : 'sale', en).title} close={close}>
    <Notice en={en} busy={busy} error={error} refresh={run}/>
    {data && <>
      {thanks && <p>{data.thanksClaimed
        ? t.thanksPaid
        : !open ? explain({code:'not_open'},en)
        : data.thanksEligible ? t.thanksEligible
        : t.thanksUnavailable}</p>}
      {!data.discount && !thanks && <Notice en={en} busy={busy} error={explain({code:'not_open'},en)} refresh={run}/>}
      {data.discount && <div className={panel.info}>
        <h3>{t.discountRates}</h3>
        <p>{t.confirmOfferPrice}</p>
      </div>}
      {!preview && (thanks || data.discount) && <div className={panel.actions}><button type="button" className={panel.primary}
        onClick={() => window.open('https://openfilm.dev/account#credits', '_blank', 'noopener,noreferrer')}>
        {t.manageSubscription} <ArrowUpRight size={15}/>
      </button></div>}
    </>}
  </Participation>;
}

export function FestivalDetail({ id }: { id: string }) {
  const festival = useFestival();
  const { phase, preview } = festival;
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  const [dialog, setDialog] = React.useState(false);
  const [viewBadge, setViewBadge] = React.useState(false);
  const opened = useGiftOpened();
  const owner = useOwner();
  const [checking, setChecking] = React.useState(false);
  const alive = React.useRef(false);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [giftError, setGiftError] = React.useState('');
  React.useEffect(() => { setGiftError(''); setDialog(false); setViewBadge(false); }, [id]);
  const awards = React.useRef<HTMLElement>(null);
  if (!listedOffer(id, festival)) return null;
  const item = getEvent(id, en), brief = briefFor(id, en), pool = poolFor(id), related = getEvent(brief.related, en);
  const badge = id === 'beta' || id === 'debut';
  const published = publishedIds.includes(id);
  const open = eventOpen(phase, id);
  const results = published && (phase === 'payout' || phase === 'ended');
  const status = eventStatus(phase, id, en);
  const received = id === 'red' && opened;
  const preparing = phase === 'early' && (id === 'film' || id === 'whale');
  const entries = published || id === 'share';
  const history = (entries || id === 'thanks') && (phase === 'review' || phase === 'payout' || phase === 'ended');
  const showAction = id !== 'ideas' && ((open && !received) || badge || results || preparing);
  const accountAction = () => withAccount(() => setDialog(true));
  const start = opening(id, festival.startsAt, en);
  const windowLabel = en ? localWindow(id, festival.startsAt) : '';
  const awardTitle = t.prizes;
  const schedule = id === 'beta' ? [
    [start.date, t.issuedToBeta],
  ] : [
    [start.date, t.opensAtMidnight.replace('{time}', start.time)],
    [t.jan10, id === 'invite'
      ? t.signupEnd
      : t.closesAtEndOfDay],
    ...(published ? [
      [t.reviewWindow, id === 'invite' ? t.referralChecks : t.judging],
      [t.jan18, id === 'joint' ? t.selections : t.winnersAnnounced],
      [t.payoutWindow, id === 'joint' ? t.postersSent : t.prizesSent],
    ] : []),
  ];
  const note = id === 'share' ? t.shareReview
    : id === 'debut' ? t.debutQualification
      : id === 'invite' ? t.referralPeriod : '';
  const progress = received ? (preview ? t.previewOpened : t.giftOpened)
    : preparing ? t.earlyEntry
    : open ? (en ? t.openDeadline : status + t.openDeadline) : status;
  const viewLabel = t.preview3d;
  const milestone = phase === 'ended' || phase === 'before' ? -1
    : id === 'beta' ? (phase === 'early' ? -1 : 0) : open ? 0 : !published ? 1 : phase === 'review' ? 2 : phase === 'payout' ? schedule.length - 1 : -1;
  function act() {
    if (badge) setViewBadge(true);
    else if (results) showFestival('hub', id);
    else if (id === 'red' && open) { setGiftError(''); openGift(en, setGiftError); }
    else if (id === 'free') {
      if (preview) { setGiftError(en ? 'Preview only. Your model is unchanged.' : '本地预览不会切换实际模型。'); return; }
      withAccount(async () => {
        if (checking) return;
        setChecking(true);
        setGiftError('');
        try {
          const { freeChat } = await request<Perks>('perks');
          if (!alive.current) return;
          if (freeChat !== 'available') throw {code:freeChat === 'sign_in' ? 'desktop_sign_in_required' : 'festival_unavailable'};
          if (!studioHost?.chooseFestivalChat?.()) throw {code:'festival_model_unavailable'};
          beginFilm();
        } catch (error) { setGiftError(explain(error,en)); }
        finally { setChecking(false); }
      });
    }
    else if (preparing) beginFilm();
    else accountAction();
  }
  return (
    <div className={styles.page} lang={en ? 'en' : 'zh-CN'} data-festival-detail={id}>
      {id === 'contribute' ? <Makers en={en} open={open} results={results} history={history}
        progress={progress} schedule={schedule} milestone={milestone} windowLabel={windowLabel}
        act={act} onHistory={accountAction} onBadge={() => setViewBadge(true)} />
        : <article className={styles.column} data-edition={id}>
        <header className={styles.hero} data-theme={id}>
          <div className={styles.stage}>
            {badge ? <button type="button" className={styles.exhibit} onClick={() => setViewBadge(true)}
              aria-label={viewLabel} aria-haspopup="dialog">
              <img src={item.image} draggable={false} alt="" />
              <span><Box size={15} />{viewLabel}</span>
            </button> : <img src={item.image} draggable={false} alt="" />}
            {id === 'whale' && <FestivalFilm en={en} />}
            {id === 'sale' && <OfferArt id={id} en={en} />}
          </div>
          <div className={styles.copy}>
            <div className={styles.label}><BrandLogo size={15} /><span>{categoryLabel(item.category, en)}</span><i /><span>{item.subtitle}</span></div>
            <h1>{id === 'film' ? <FilmTitle /> : id === 'whale' ? <DoorTitle /> : <>{id === 'free' && <WhaleMark />}{item.title}</>}</h1>
            <p>{brief.intro}</p>
            {item.contest && <button type="button" className={styles.pool} onClick={() => {
              awards.current?.focus({ preventScroll: true });
              awards.current?.scrollIntoView({ block: 'start' });
            }}>
              <Trophy size={16} aria-hidden /><span>{t.prizePool}</span>
              <b>${pool.usd.toLocaleString('en-US')} {t.appleUsd} + {poolCredits(pool.points, en)}</b><ArrowDown size={14} aria-hidden />
            </button>}
            {id === 'ideas' && phase !== 'before' && <WishBox key={owner} en={en} open={open} />}
            <div className={styles.row}>
              {showAction && <button type="button" className={styles.action} disabled={checking} aria-busy={checking} onClick={act}>
                {results ? t.viewResults : preparing ? t.startEarly : brief.action}<ArrowUpRight size={15} aria-hidden />
              </button>}
              {history && <button className={styles.more} type="button" onClick={accountAction}>
                {results ? t.myAwards : t.myActivity}<ChevronRight size={14}/>
              </button>}
              {badge && !preview && <button className={styles.more} type="button" onClick={() => withAccount(() => openPlugins({ line: 'me' }))}>
                {t.myBadges}<ChevronRight size={14}/>
              </button>}
              {id === 'whale' && <a className={styles.more} href={ENTRY_KIT} target="_blank" rel="noopener noreferrer">
                <Download size={14} aria-hidden />{t.entryKit} · ZIP 121 MB
              </a>}
              {giftError && <span role="alert">{giftError}</span>}
              <span role="status" data-open={open || undefined}>{progress}</span>
            </div>
          </div>
        </header>
        <div className={styles.body}>
          <section className={styles.rules}>
            <h2>{brief.section}</h2>
            <ol>
              {brief.instructions.map(([heading, body], i) => <li key={heading}>
                <span aria-hidden>0{i + 1}</span><div><h3>{heading}</h3><p>{body}</p></div>
              </li>)}
            </ol>
            {id === 'film' && <PrivateScreening en={en}/>}
            <details className={styles.answer}>
              <summary>{brief.answer[0]}<ChevronDown size={15} aria-hidden /></summary>
              <p>{brief.answer[1]}</p>
            </details>
          </section>
          <aside className={styles.aside}>
            {id === 'invite' && <button type="button" aria-haspopup="dialog" className={styles.referrer} data-medal={id}
              onClick={() => setViewBadge(true)}>
              <img src={inviteBadge} alt="" draggable={false} />
              <span>{t.referrerBadge}<small><Box size={13} />{viewLabel}</small></span>
              <ChevronRight size={16} />
            </button>}
            <section className={styles.notes}>
              <h2>{t.schedule}<small>{t.beijingTime}</small></h2>
              <dl>{schedule.map(([date, detail], i) => <div key={date} aria-current={i === milestone ? 'step' : undefined}><dt>{date}</dt><dd>{detail}</dd></div>)}</dl>
              {note && <p>{note}</p>}
              {windowLabel && <section className={styles.localTime}>
                <h3>Your local time</h3>
                <p>{windowLabel}</p>
              </section>}
            </section>
            {listedOffer(related.id, festival) && <button type="button" className={styles.related} onClick={() => showFestival(related.id)}>
              <img src={related.image} data-badge={related.badge || undefined} alt="" draggable={false} />
              <span><small>{categoryLabel(related.category, en)}</small>{related.id === 'film' ? related.subtitle : related.title}</span>
              <ChevronRight size={16} />
            </button>}
          </aside>
        </div>
        {item.contest && <section className={styles.prizes} ref={awards} tabIndex={-1} aria-label={awardTitle}>
          <h2>{awardTitle}<small>{pool.count} {t.rankedPrizes}</small></h2>
          <AwardTable id={id} />
        </section>}
      </article>}
      {viewBadge && (badge || id === 'invite' || id === 'contribute') &&
        <FestivalBadge id={id} en={en} onClose={() => setViewBadge(false)} />}
      {dialog && entries && (open || history) && <ContestPanel key={id + owner} en={en} title={item.title} id={id} open={open} close={() => setDialog(false)}/>}
      {dialog && (open || history) && (id === 'sale' || id === 'thanks') && <Offer key={id + owner} en={en} thanks={id === 'thanks'} open={open} preview={preview} close={() => setDialog(false)}/>}
    </div>
  );
}
