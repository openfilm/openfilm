/**
 * "What's new" after an update (lib/whats-new.ts): once Studio runs a newer version than the one whose notes were last
 * shown, this version's notes, in the language shown, grouped as new, improved and fixed. Only this version's, however
 * many came between: earlier releases are in the changelog on GitHub, a click away. Closing it marks this version
 * seen. A new install shows nothing (it only remembers the version). Settings › About shows them again, and Developer
 * previews them before they ship (WHATS_NEW_EVENT).
 */
import React from 'react';
import { ArrowUpRight, Sparkles, Wrench, X, Zap } from 'lucide-react';
import { api } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { markOf } from '@/lib/marks';
import { RELEASE, WHATS_NEW_EVENT, compareVersions, releaseNotes, type NoteKind, type ReleaseNotes } from '@/lib/whats-new';
import { BrandLogo } from './BrandLogo';
import styles from './WhatsNew.module.css';

/* every version's notes: the changelog, as releases are no longer GitHub's */
const CHANGELOG = 'https://github.com/openfilm/openfilm/blob/main/packages/openfilm/CHANGELOG.md';
const KINDS: readonly NoteKind[] = ['new', 'improved', 'fixed'];
const KIND_ICON = { new: Sparkles, improved: Zap, fixed: Wrench };

export function WhatsNew() {
  const [shown, setShown] = React.useState<ReleaseNotes | null>(null);
  /** the version to mark seen when closed (after an update), null when opened on asking */
  const [marking, setMarking] = React.useState<string | null>(null);

  /* after an update: this version's notes; a new install only remembers its version */
  React.useEffect(() => {
    let live = true;
    void Promise.all([api.version(), api.prefs()]).then(([v, prefs]) => {
      if (!live) return;
      const current = v.version;
      if (!prefs.seenVersion) { void api.setPrefs({ seenVersion: current }).catch(() => {}); return; }
      if (compareVersions(prefs.seenVersion, current) >= 0) return;
      const notes = releaseNotes(current);
      if (notes) { setShown(notes); setMarking(current); } else void api.setPrefs({ seenVersion: current }).catch(() => {});
    }).catch(() => {});
    return () => { live = false; };
  }, []);

  /* asked for (Settings › About, Developer): this release's notes */
  React.useEffect(() => {
    const onAsk = () => setShown(RELEASE);
    window.addEventListener(WHATS_NEW_EVENT, onAsk);
    return () => window.removeEventListener(WHATS_NEW_EVENT, onAsk);
  }, []);

  const close = React.useCallback(() => {
    if (marking) void api.setPrefs({ seenVersion: marking }).catch(() => {});
    setMarking(null);
    setShown(null);
  }, [marking]);

  return shown ? <Release release={shown} close={close} /> : null;
}

function Release({ release, close }: { release: ReleaseNotes; close: () => void }) {
  const t = useT();
  const language = useLanguage();
  const notes = release.notes[language] ?? release.notes.en;
  const groups = KINDS.map(kind => ({ kind, items: notes.filter(n => n.kind === kind) })).filter(group => group.items.length);
  const [selected, setSelected] = React.useState<NoteKind>('new');
  const active = Math.max(0, groups.findIndex(group => group.kind === selected));
  const d = new Date(`${release.date}T12:00:00`);
  const date = Number.isNaN(d.getTime()) ? release.date : d.toLocaleDateString(language, { year: 'numeric', month: 'long', day: 'numeric' });
  const dialog = React.useRef<HTMLDialogElement>(null);
  const done = React.useRef<HTMLButtonElement>(null);

  // Keep focus above Settings and give it back to the control that opened the notes.
  React.useLayoutEffect(() => {
    const box = dialog.current!;
    box.showModal();
    done.current?.focus({ preventScroll: true });
    return () => box.close();
  }, []);

  const move = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const next = event.key === 'ArrowLeft' ? (active + groups.length - 1) % groups.length
      : event.key === 'ArrowRight' ? (active + 1) % groups.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? groups.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    setSelected(groups[next].kind);
    event.currentTarget.querySelectorAll('button')[next].focus();
  };

  return (
    <dialog ref={dialog} role="dialog" aria-modal="true" aria-labelledby="whats-new-title" className={`${styles.dialog} openfilm-pop`}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className={styles.sheet}>
        <header className={styles.header}>
          <span className={styles.mark} aria-hidden><BrandLogo size={34} /></span>
          <div>
            <h2 id="whats-new-title" aria-label={t('whatsNew.title').replace('{version}', release.version)}>OpenFilm {release.version}</h2>
            <p><span>{t('whatsNew.eyebrow')}</span><time dateTime={release.date}>{date}</time></p>
          </div>
          <button type="button" className={styles.close} onClick={close} aria-label={t('whatsNew.close')}>
            <X size={16} strokeWidth={1.8} aria-hidden />
          </button>
        </header>
        <div className={styles.tabs} role="tablist" aria-label={t('whatsNew.eyebrow')} onKeyDown={move}>
          {groups.map(({ kind, items }, index) => {
            const Icon = KIND_ICON[kind];
            return (
              <button type="button" key={kind} role="tab" aria-selected={index === active}
                id={`notes-tab-${kind}`} aria-controls={`notes-${kind}`} tabIndex={index === active ? 0 : -1}
                onClick={() => setSelected(kind)}>
                <Icon size={16} strokeWidth={1.75} aria-hidden />
                {t(`whatsNew.kind.${kind}`)}<small>{items.length}</small>
              </button>
            );
          })}
        </div>
        {groups.map(({ kind, items }, index) => (
          <section key={kind} className={styles.panel} role="tabpanel" id={`notes-${kind}`}
            aria-labelledby={`notes-tab-${kind}`} tabIndex={0} inert={index !== active}>
            <ul>
              {items.map((item, i) => {
                const Icon = markOf(item.icon) ?? KIND_ICON[kind];
                return (
                  <li key={i}>
                    <span className={styles.icon}><Icon size={19} strokeWidth={1.7} aria-hidden /></span>
                    <div>
                      {item.title && <h3>{item.title}</h3>}
                      <p>{item.text}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        <footer className={styles.footer}>
          <a href={CHANGELOG} target="_blank" rel="noreferrer">
            {t('whatsNew.changelog')}<ArrowUpRight size={14} aria-hidden />
          </a>
          <button type="button" ref={done} onClick={close}>{t('whatsNew.ok')}</button>
        </footer>
      </div>
    </dialog>
  );
}

/** Whether this release has notes to show again (Settings › About). */
export const hasNotes = (version: string | undefined) => Boolean(version && releaseNotes(version));
