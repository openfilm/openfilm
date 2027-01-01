/** Contribute from the selected community, keeping the library column in place throughout. */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { useColumnText } from '@/i18n/library-columns';
import { importWord } from '@/i18n/tool-import';
import { COMMUNITY, OWN_SKILLS, TOOL_PUBLISH } from '@/lib/library-kinds';
import { pluginOfSkill, toolKindOfSkill } from '@/lib/project-plugins';
import { seenSkills, sourcesApi, watchSkills, type SkillEntry } from '@/lib/project-sources';
import { useSkillWords } from '../PluginWords';
import type { Thing } from '../chat-home/things';
import { BringForm, type ImportedTools } from '../chat-home/tools/Bring';
import { PublishChoices, PublishDone, PublishForm } from '../chat-home/tools/Publish';
import { skillOf } from '../chat-home/tools/do';
import { useMade } from '../chat-home/tools/made';
import { KindGuide } from '../library/PublishGuide';
import { Frame } from './Frame';
import type { ToolPublicationProps } from './ToolCommunity';
import { fillIn } from './words';
import css from '../chat-home/ToolsPanel.module.css';
import page from './page.module.css';

export function ToolPublish({ kind, chips, onChip }: ToolPublicationProps) {
  const t = useT(), language = useLanguage(), words = useColumnText(), describe = useSkillWords();
  const made = useMade();
  const [all, setAll] = React.useState(() => seenSkills(null) ?? []);
  React.useEffect(() => watchSkills(null, setAll), []);
  const [picked, setPicked] = React.useState<Thing | null>(null);
  const [saved, setSaved] = React.useState(false);
  const [guide, setGuide] = React.useState(false);
  const [sent, setSent] = React.useState<{ name: string; again: boolean } | null>(null);
  const [pending, setPending] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const group = kind === 'skill' ? 'skills' : kind === 'connector' ? 'connectors' : 'plugins';
  // Plugins also have a local skill folder, but are not part of Chat's list of skills.
  const choices = (items: SkillEntry[]): Thing[] => items
    .filter(k => k.source === 'mine' && !k.core && !k.revoked && !k.waits && !k.elsewhere && toolKindOfSkill(k) === kind)
    .map((skill): Thing => {
      const { title: name, summary: gist } = describe(skill);
      return skill.connector
        ? { id: `connector:${skill.uid}`, kind: 'connector', skill, plugin: pluginOfSkill(skill), name, gist }
        : { id: `skill:${skill.uid}`, kind: 'skill', skill, name, gist };
    });
  const added = async (tools: ImportedTools) => {
    setPending(true);
    const fresh = await sourcesApi.skills(null);
    setPending(false);
    setAll(fresh);
    const one = tools.length === 1 && choices(fresh).find(thing => skillOf(thing)?.uid === tools[0]!.uid);
    if (one && !made.waits(one)) setPicked(one);
    else setNotice(fillIn(importWord(language, 'many'), { n: String(tools.length) }));
  };
  const back = () => {
    if (guide) setGuide(false);
    else if (picked && !sent) { setPicked(null); setSaved(false); }
    else onChip(COMMUNITY);
  };
  const skill = picked && skillOf(picked);
  const publish = t(kind === 'skill' ? 'homeTools.publishSkill' : kind === 'connector' ? 'homeTools.publishConnector' : 'codePublish.pickTitle_plugin');
  const parent = guide || (picked && !sent) ? publish : words('community');
  const title = guide ? t('homeTools.guide') : picked && !sent ? picked.name : publish;
  return (
    <Frame at={`${TOOL_PUBLISH}:${kind}:${guide ? 'guide' : sent ? 'done' : picked?.id ?? 'pick'}`} title={title}
      chips={chips} chip={COMMUNITY} onChip={onChip} order={[]} back={{ label: parent, words: parent, onBack: back }}
      more={guide || sent ? null : <>
        {saved ? <small className={page.howMany}>{t('homeTools.savedItself')}</small> : null}
        <button type="button" className={page.headAction} data-publish-guide-open="" onClick={() => setGuide(true)}>{t('homeTools.guide')}</button>
      </>}>
      <div className={css.library} data-library-publisher={kind} data-keep-picked="">
        {guide ? <KindGuide kind={kind === 'skill' ? 'skill' : 'plugin'} /> : null}
        <div hidden={guide}>
          {sent && picked
            ? <PublishDone thing={picked} {...sent} onMore={() => onChip(COMMUNITY)} onMine={() => onChip(kind === 'skill' ? OWN_SKILLS : kind === 'plugin' ? 'other' : '')} />
            : picked && skill
              ? <PublishForm key={picked.id} thing={picked} skill={skill} catalog={all} made={made} onSaved={setSaved} onSent={(name, again) => setSent({ name, again })} />
              : <PublishChoices kind={group} own={choices(all)} made={made} onPick={setPicked}>
                  {notice ? <p role="status">{notice}</p> : null}
                  <BringForm kind={group} onAdded={added} pending={pending} />
                </PublishChoices>}
        </div>
      </div>
    </Frame>
  );
}
