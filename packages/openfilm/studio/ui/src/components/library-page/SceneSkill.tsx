import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { useColumnText } from '@/i18n/library-columns';
import { choicesOf, languageSaid } from '@/lib/scene-picks';
import { pickedFirst } from '@/lib/scenes';
import { KindMark } from './kind-mark';
import { openSkill } from './skill-dialog';
import type { ThingOf } from './things';
import { listed } from './words';
import page from './page.module.css';
import css from './scene-skill.module.css';

/** A built-in skill opens in the list's place. Only Start hands it to Chat, one that is off switched on by it (`turnOn`). */
export function SceneSkill({ thing, enabled, toggle, turnOn }: { thing: ThingOf<'skill'>; enabled: boolean; toggle: React.ReactNode; turnOn: () => void }) {
  const t = useT();
  const lang = useLanguage();
  const words = useColumnText();
  const { scene, gist } = thing.skill;
  const [look, choose] = React.useState(() => thing.skill.look ?? (scene.look && pickedFirst(scene, lang)[scene.look]));
  return <section className={css.detail} data-skill-details={thing.key}>
    <header className={css.head}>
      <span className={css.mark}><KindMark kind="skill" size={24} /></span>
      <div className={css.about}><h2>{thing.name}</h2><p>{gist}</p></div>
      <span className={css.state}>{words(enabled ? 'enabled' : 'disabled')}{toggle}</span>
      <button type="button" className={`${page.button} ${page.full}`} data-library-make=""
        onClick={() => { if (!enabled) turnOn(); void openSkill(look ? { ...thing.skill, look } : thing.skill, []); }}>{t('libraryPage.useSkill')}</button>
    </header>
    <dl>
      {scene.needs && <><dt>{t('homeTools.needs')}</dt><dd>{t(`homeTools.need_${scene.needs}`)}</dd></>}
      {scene.look && !scene.spread && <>
        <dt>{t(`chatPick.${scene.look}`)}</dt>
        <dd className={css.looks}>{choicesOf(scene.look, lang).map(choice =>
          <button type="button" key={choice} aria-pressed={choice === look} data-skill-look={choice} onClick={() => choose(choice)}>
            {t(`chatPick.${scene.look}_${choice}`)}
          </button>)}</dd>
      </>}
      {scene.picks?.map(id => <React.Fragment key={id}>
        <dt>{t(`chatPick.${id}`)}</dt>
        <dd>{listed(choicesOf(id, lang).map(choice => id === 'language' ? languageSaid(choice, lang) : t(`chatPick.${id}_${choice}`)), lang)}</dd>
      </React.Fragment>)}
    </dl>
  </section>;
}
