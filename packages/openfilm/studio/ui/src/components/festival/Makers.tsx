import { useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUpRight, Box, ChevronDown, ChevronRight, Plus, X } from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import { getEvent, categoryLabel } from './catalog';
import { showFestival } from './campaign';
import { briefFor } from './i18n/briefs';
import { festivalLabels } from './i18n/labels';
import { makerCategories, makerExamples, makerLabel, makerLabels } from './i18n/makers';
import { poolCredits, poolFor } from './prizes';
import { AwardTable } from './Awards';
import { MakersArtwork } from './MakersArtwork';
import { ResourcePicture } from './ResourcePicture';
import badge from './art/stills/contribute-badge.webp';
import s from './Makers.module.css';

function ScoreGuide({en}: {en:boolean}) {
  const text = makerLabels(en);
  return <section className={s.scoring}>
    <h2>{text.judging}<small>{text.maximum}</small></h2>
    <dl className={s.weights}>
      {text.base.map((label,i) => <div key={label}>
        <dt>{label}</dt>
        <dd>{[40,35,25][i]} <small>{text.points}</small></dd>
      </div>)}
    </dl>
    <h3>{text.quality}</h3>
    <p>{text.qualityRule}</p>
    <h3>{text.category}</h3>
    <p>{text.categoryRule}</p>
    <table aria-label={text.checks}>
      <thead><tr><th scope="col">{text.resource}</th><th scope="col">{text.twoPoints}</th><th scope="col">{text.threePoints}</th></tr></thead>
      <tbody>{makerExamples.map(({kind}) => {
        const [, , first, second] = makerCategories[kind][en ? 'en' : 'zh'];
        return <tr key={kind}>
          <th scope="row">{kind === 'asset' ? (text.assets) : makerLabel(kind,en)}</th>
          <td>{first}</td><td>{second}</td>
        </tr>;
      })}</tbody>
    </table>
    <p className={s.scoringNote}>{text.note}</p>
  </section>;
}

function Categories({en}: {en:boolean}) {
  const text = makerLabels(en);
  const [selected, set] = useState<number | null>(null);
  const description = useId();
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const active = selected == null ? null : makerExamples[selected];
  return <section className={s.gallery}>
    <h2>{text.share}
      <small>{text.subcategories}</small>
    </h2>
    <div className={s.categories}>
      {makerExamples.map(({kind}, i) =>
        <button type="button" key={kind} aria-label={makerLabel(kind,en)} aria-pressed={selected === i}
          aria-controls={description} aria-expanded={selected === i} onClick={event => {
            trigger.current = event.currentTarget;
            set(selected === i ? null : i);
            if (selected !== i) requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'nearest' }));
          }}>
          <ResourcePicture kind={kind}/>
          <span className={s.kind}>{makerLabel(kind,en)}<Plus size={15} aria-hidden /></span>
          <span className={s.sample}>{makerCategories[kind][en ? 'en' : 'zh'][0]}</span>
        </button>)}
    </div>
    <div ref={panel} id={description} aria-live="polite" className={s.example}>
      {active && <><strong>{makerLabel(active.kind,en)}</strong>
        <div><p>{makerCategories[active.kind][en ? 'en' : 'zh'][1]}</p>
          <small>{text.example}{active[en ? 'en' : 'zh']}</small></div>
        <button type="button" aria-label={text.closeExample} onClick={() => {
          set(null);
          trigger.current?.focus();
        }}><X size={16}/></button>
      </>}
    </div>
  </section>;
}

type Props = {
  en: boolean; open: boolean; results: boolean; history: boolean;
  progress: string; schedule: string[][]; milestone: number; windowLabel: string;
  act: () => void; onHistory: () => void; onBadge: () => void;
};

export function Makers({ en, open, results, history, progress, schedule, milestone, windowLabel, act, onHistory, onBadge }: Props) {
  const t = festivalLabels(en);
  const text = makerLabels(en);
  const brief = briefFor('contribute',en);
  const item = getEvent('contribute',en);
  const pool = poolFor('contribute');
  const related = getEvent(brief.related,en);
  const awards = useRef<HTMLElement>(null);
  return <article className={s.makers}>
    <header className={s.hero}>
      <div className={s.layout}>
        <div className={s.art}><MakersArtwork src={item.image} /></div>
        <div className={s.copy}>
          <div className={s.edition}><BrandLogo size={15}/>{categoryLabel(item.category,en)}
            <span />{text.edition}</div>
          <h1>{item.title}</h1>
          <p>{brief.intro}</p>
          <button type="button" className={s.pool} onClick={() => {
            awards.current?.focus({preventScroll:true});
            awards.current?.scrollIntoView({block:'start'});
          }}>
            <span><b>${pool.usd.toLocaleString('en-US')}</b> {en ? 'in Apple Gift Cards' : t.appleUsd}</span>
            <i>+</i><span>{poolCredits(pool.points,en)}</span><ArrowDown size={14} aria-hidden />
          </button>
          <div className={s.actions}>
            {(open || results) && <button type="button" className={s.enter} onClick={act}>
              {results ? t.viewResults : brief.action}<ArrowUpRight size={16} aria-hidden />
            </button>}
            {history && <button type="button" className={results ? s.more : s.enter} onClick={onHistory}>
              {results ? t.myAwards : t.myActivity}<ChevronRight size={15} aria-hidden />
            </button>}
            <span role="status" data-open={open || undefined}>{progress}</span>
          </div>
        </div>
      </div>
    </header>
    <div className={s.layout}>
      <Categories en={en}/>
      <div className={s.details}>
        <div>
          <ScoreGuide en={en} />
          <section className={s.rules}>
            <h2>{brief.section}</h2>
            {brief.instructions.map(([name,description]) =>
              <details key={name}>
                <summary>{name}<ChevronDown size={16} aria-hidden /></summary>
                <p>{description}</p>
              </details>)}
            <details>
              <summary>{brief.answer[0]}<ChevronDown size={16} aria-hidden /></summary>
              <p>{brief.answer[1]}</p>
            </details>
          </section>
          <section className={s.prizes} ref={awards} tabIndex={-1} aria-label={t.prizes}>
            <h2>{t.prizes} <small>{pool.count} {t.rankedPrizes}</small></h2>
            <AwardTable id="contribute" />
          </section>
        </div>
        <aside>
          <button type="button" className={s.medal} onClick={onBadge} aria-haspopup="dialog">
            <img src={badge} width="76" height="76" draggable={false} alt="" />
            <span>{t.makerBadge}<small>{text.numbered}</small>
              <span className={s.view}><Box size={14} aria-hidden />{t.preview3d}</span>
            </span>
            <ChevronRight size={16} aria-hidden />
          </button>
          <section className={s.schedule}>
            <h2>{t.schedule}<small>{t.beijingTime}</small></h2>
            <dl>{schedule.map(([date,detail], i) => <div key={detail} aria-current={milestone === i ? 'step' : undefined}>
              <dt>{date}</dt><dd>{detail}</dd>
            </div>)}</dl>
            {windowLabel && <p>{t.localTime}<br/>{windowLabel}</p>}
          </section>
          <button type="button" className={s.related} onClick={() => showFestival(related.id)}>
            <img src={related.image} alt="" loading="lazy"/><span><small>{categoryLabel(related.category,en)}</small>{related.title}</span>
            <ChevronRight size={16} aria-hidden />
          </button>
        </aside>
      </div>
    </div>
  </article>;
}
