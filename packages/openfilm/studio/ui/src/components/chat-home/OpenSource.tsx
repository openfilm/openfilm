/**
 * The GitHub card on the home page opens with a rotating row of contributors linked to their profiles.
 * GitHub doesn't tell us whether someone starred the project. Once they follow the link or say they
 * already starred it, the card thanks them and stops asking.
 */
import * as React from 'react';
import { ArrowUpRight, Star, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { facesAt, openSource } from '@/lib/open-source';
import { PRODUCT_LINKS } from '@/lib/product-links';
import { SocialLogo } from '../SocialLogo';
import { Tooltip } from '../Tooltip';
import { useCornerCard } from './use-corner-card';
import type { Dressed } from './use-look';
import looks from './Looks.module.css';
import styles from './OpenSource.module.css';

const FACES = 8;

/** A sentence with its figures standing out. */
const figured = (sentence: string, figures: Record<string, string>) => sentence.split(/\{(\w+)\}/).map((part, i) => (i % 2 ? <b key={i}>{figures[part]}</b> : part));

export function OpenSource({ dressed }: { dressed: Dressed }) {
  const t = useT(), language = useLanguage(), title = React.useId();
  const { standing, turn, starred } = React.useSyncExternalStore(openSource.subscribe, openSource.get);
  const { open, setOpen, here, card, button } = useCornerCard();
  const [missing, setMissing] = React.useState<ReadonlySet<string>>(new Set());
  const contributors = standing?.contributors ?? [];
  const faces = facesAt(contributors.filter(({ login, avatar_url }) => avatar_url && !missing.has(login)), turn - 1, FACES);
  const others = contributors.length - faces.length;
  const press = () => { if (!open) { openSource.ask(); openSource.turn(); } setOpen(!open); };

  return (
    <>
      <div className={`${looks.corner} ${styles.beside}`} data-tone={dressed.tone} data-walled={dressed.ground ? '' : undefined}>
        <Tooltip label={open ? undefined : t('homePage.openTitle')} side="bottom">
          <button ref={button} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label="GitHub" onPointerEnter={openSource.ask} onClick={press} data-home-github=""><SocialLogo platform="github" size={18} /></button>
        </Tooltip>
      </div>
      {open || here ? (
        <div ref={card} role="dialog" aria-labelledby={title} tabIndex={-1} className={`${looks.card} ${styles.beside} ${styles.card}`} inert={!open} data-leaving={!open || undefined} data-open-source="">
          <button type="button" className={styles.close} aria-label={t('chatHome.close')} onClick={() => setOpen(false)}><X size={15} strokeWidth={2.2} aria-hidden /></button>
          {faces.length ? (
            <div className={styles.faces} data-open-faces="">
              {faces.map(({ login, avatar_url, html_url }) => (
                <Tooltip key={login} label={login} side="bottom">
                  <a href={html_url} target="_blank" rel="noreferrer" aria-label={login}>
                    <img src={avatar_url} alt="" width={36} height={36} draggable={false} referrerPolicy="no-referrer" onError={() => setMissing((all) => new Set(all).add(login))} />
                  </a>
                </Tooltip>
              ))}
              {others > 0 ? (
                <Tooltip label={t('homePage.openPeople')} side="bottom">
                  <a href={`${PRODUCT_LINKS.github}/graphs/contributors`} target="_blank" rel="noreferrer" aria-label={t('homePage.openPeople')} data-open-others="">+{others.toLocaleString(language)}</a>
                </Tooltip>
              ) : null}
            </div>
          ) : null}
          <h2 id={title}>{t('homePage.openTitle')}</h2>
          {standing && <p>{figured(t('homePage.openSaid'), { people: contributors.length.toLocaleString(language), stars: standing.stars.toLocaleString(language) })}</p>}
          <p>{t(starred ? 'homePage.openWarm' : 'homePage.openAsk')}</p>
          <a className={styles.star} href={PRODUCT_LINKS.github} target="_blank" rel="noreferrer" onClick={openSource.star} data-open-star={starred ? 'given' : ''}>
            {starred ? null : <Star size={17} strokeWidth={2} aria-hidden />}
            {t(starred ? 'homePage.openVisit' : 'homePage.openStar')}
            {starred ? <ArrowUpRight size={16} strokeWidth={2} aria-hidden /> : null}
          </a>
          {starred ? null : <button type="button" className={styles.have} onClick={() => { openSource.star(); card.current?.focus({ preventScroll: true }); }} data-open-have="">{t('homePage.openHave')}</button>}
        </div>
      ) : null}
    </>
  );
}
