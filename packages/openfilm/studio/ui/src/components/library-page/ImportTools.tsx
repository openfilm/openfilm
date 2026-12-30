/** Import from the same sources, with the same review step, as the tools on Home. */
import * as React from 'react';
import { X } from 'lucide-react';
import { useT } from '@/i18n';
import { importWord } from '@/i18n/tool-import';
import { OWN_SKILLS } from '@/lib/library-kinds';
import { say } from '@/lib/library-undo';
import { toolKindOfSkill } from '@/lib/project-plugins';
import { sourcesApi } from '@/lib/project-sources';
import { BringForm, type ImportedTools } from '../chat-home/tools/Bring';
import { queryCell, useDesk } from './desk';
import { Window } from './Window';
import { fillIn } from './words';
import css from './import-tools.module.css';
import roles from './roles.module.css';

export type ImportFilter = 'own' | 'other' | '';

export default function ImportTools({ kind, title, onClose, onImported }: {
  kind: 'skill' | 'plugin' | 'connector';
  title: string;
  onClose: () => void;
  onImported?: ((filter: ImportFilter) => void) | undefined;
}) {
  const t = useT();
  const desk = useDesk();
  const [pending, setPending] = React.useState(false);
  const active = React.useRef(true);
  React.useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const added = async (tools: ImportedTools) => {
    if (!active.current) return;
    setPending(true);
    // Folders can contain more than one kind of tool. The installed manifest determines where each belongs.
    const entries = await sourcesApi.skills(desk.projectId);
    if (!active.current) return;
    const ids = new Set(tools.map(tool => tool.uid));
    const kinds = entries.filter(entry => ids.has(entry.uid)).map(toolKindOfSkill);
    const target = kinds.includes(kind) ? kind : kinds[0] ?? kind;
    queryCell.set('');
    if (target === kind && onImported) onImported(target === 'skill' ? 'own' : target === 'plugin' ? 'other' : '');
    else desk.go({ kind: target, at: target === 'skill' ? OWN_SKILLS : '' });
    onClose();
    say(tools.length === 1 ? fillIn(t('homeTools.broughtIn'), { name: tools[0]!.name })
      : fillIn(importWord(desk.lang, 'many'), { n: String(tools.length) }));
  };
  const close = () => { if (!pending) onClose(); };
  return (
    <Window label={title} width={700} onClose={close} data-library-import={kind}>
      <header className={roles.heading}>
        <h2>{title}</h2>
        <button type="button" className={roles.close} aria-label={t('chatHome.close')} disabled={pending} onClick={close}><X size={16} aria-hidden /></button>
      </header>
      <div className={css.form}>
        <BringForm kind={kind === 'skill' ? 'skills' : kind === 'plugin' ? 'plugins' : 'connectors'} pending={pending} onAdded={tools => void added(tools)} />
      </div>
    </Window>
  );
}
