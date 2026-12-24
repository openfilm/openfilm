import React from 'react';
import { useT } from '@/i18n';
import { makerOf, ownerOf, type SkillEntry } from '@/lib/project-sources';
import { ConfirmDialog } from './ConfirmDialog';
import { Toast, useToast } from './Toast';

/**
 * Before one made by someone other than OpenFilm, that brings scripts, is installed: said plainly that its scripts run
 * on this computer with the agent's access, by whom it is made, and asked. `ask(skill, go)` runs `go` at once when there
 * is nothing to ask; `dialog` is put in the page.
 */
export function useScriptsConsent() {
  const t = useT();
  const [asking, setAsking] = React.useState<{ skill: SkillEntry; go: () => void } | null>(null);
  const toast = useToast();
  /* anything another community index lists (not reviewed by OpenFilm) asks always; else someone else's that runs code
     (scripts, a program), reaches the network or spends */
  const ask = (skill: SkillEntry, go: () => void) => {
    /* (asked before it is installed: one of Discover's says it has a page, `page`, its address `surface` once installed) */
    const reaches = Boolean((skill.surface || skill.page) && skill.network?.domains?.length);
    if (skill.from || (ownerOf(skill) !== 'openfilm' && (skill.scripts > 0 || skill.program || reaches || skill.spend))) setAsking({ skill, go }); else go();
  };
  const unofficial = asking?.skill.from;
  const hosts = asking?.skill.surface || asking?.skill.page ? asking.skill.network?.domains ?? [] : [];
  const scriptsNote = [
    asking && asking.skill.scripts > 0 ? t('gallery.scriptsConsentNote').replace('{n}', String(asking.skill.scripts)) : '',
    asking?.skill.program ? t('gallery.addsProgram') : '',
    hosts.length ? t('gallery.addsNetwork').replace('{hosts}', hosts.join(', ')) : '',
    asking?.skill.spend ? t('work.spends') : '',
  ].filter(Boolean).join(' ');
  const dialog = (
    <ConfirmDialog open={asking != null}
      title={t(unofficial ? 'gallery.unofficialTitle' : 'gallery.scriptsConsentTitle').replace('{maker}', asking ? makerOf(asking.skill) : '')}
      description={unofficial ? `${t('gallery.unofficialNote').replace('{host}', hostOf(unofficial))}${scriptsNote ? ` ${scriptsNote}` : ''}` : scriptsNote}
      confirmLabel={t('gallery.scriptsConsentGo')}
      onCancel={() => setAsking(null)} onConfirm={() => { const go = asking?.go; setAsking(null); go?.(); }} />
  );
  /* `told`: a notice at the window's foot (installed: where it now is, with the way to it) */
  return { ask, dialog: <>{dialog}<Toast toast={toast.current} /></>, told: toast.show };
}

/** Where an index is, as a person reads it: its host, or the file's name. */
export const hostOf = (address: string) => { try { return new URL(address).host; } catch { return address.split('/').pop() ?? address; } };
