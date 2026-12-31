import { festivalLabels } from './i18n/labels';
import { awardText, tierNames } from './i18n/awards';
import { contestIds, tiersFor, totalPool, poolFor, poolCredits } from './prizes';
import { entryName, getEvent } from './catalog';
import { useFestivalEnglish } from './locale';
import styles from './Awards.module.css';

const whole = (value: number) => value.toLocaleString('en-US');

function Columns({ en, first }: { en: boolean; first: string }) {
  const t = festivalLabels(en);
  return <thead><tr>
    <th scope="col">{first}</th>
    <th scope="col">{t.winners}</th>
    <th scope="col">{en ? <>Apple Gift Cards <span>(USD)</span></> : t.apple}</th>
    {!en && <th scope="col">{t.jd}</th>}
    <th scope="col">{t.permanentCredits}</th>
  </tr></thead>;
}

export function AwardTable({ id }: { id: string }) {
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  const copy = en ? awardText.en : awardText.zh;
  return <div className={styles.awards} lang={en ? 'en' : 'zh-CN'}>
    <table>
      <Columns en={en} first={t.award} />
      <tbody>{tiersFor(id).map((row, i) =>
        <tr key={row.label}>
          <th scope="row">{en ? tierNames.en[i] : row.label}</th>
          <td>{row.count}</td>
          <td>${whole(row.usd)}</td>
          {!en && <td>¥{whole(row.cny)}</td>}
          <td>{whole(row.points)}</td>
        </tr>)}
        <tr>
          <th scope="row">{en ? tierNames.en[4] : tierNames.zh[4]}</th>
          <td>{t.unlimited}</td>
          <td colSpan={en ? undefined : 2}>—</td>
          <td>{t.recognitionRange}</td>
        </tr>
      </tbody>
    </table>
    <p>{copy.recognition(copy.criteria(id))}</p>
  </div>;
}

export function PoolSummary() {
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  const copy = en ? awardText.en : awardText.zh;
  return <div className={styles.awards} lang={en ? 'en' : 'zh-CN'}>
    <h3>${whole(totalPool.usd)} {t.giftCards} <span>+</span> <strong>{poolCredits(totalPool.points, en)}</strong></h3>
    <p>{copy.total(totalPool.count)}</p>
    <table>
      <Columns en={en} first={t.contest} />
      <tbody>{contestIds.map(id => {
        const pool = poolFor(id);
        return <tr key={id}>
          <th scope="row">{entryName(getEvent(id, en))}</th>
          <td>{pool.count}</td>
          <td>${whole(pool.usd)}</td>
          {!en && <td>¥{whole(pool.cny)}</td>}
          <td>{en ? whole(pool.points) : pool.points / 10000 + t.tenThousand}</td>
        </tr>;
      })}</tbody>
    </table>
    <p>{copy.terms(whole(totalPool.cny))}</p>
  </div>;
}
