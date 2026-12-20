/**
 * Studio in a browser's projects window, its side bar: the person's account at the top; then the projects (the
 * window's home); ways to start a project on a workbench (the edit, the canvas); and at its foot the way to the desktop
 * app, the Community's news and this version, with what is new in it and an update when there is one. (The desktop app
 * has its own sidebar, components/DesktopNavigation.)
 */
import React from 'react';
import { House, MonitorDown, Shapes, User, X } from 'lucide-react';
import { api, type StudioVersion } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { accountState } from '@/lib/account';
import { studioHost, useHostUpdate } from '@/lib/host';
import { openPlugins } from '@/lib/plugins-window';
import { usePlugins } from '@/lib/plugins';
import { markOf } from '@/lib/marks';
import { sourcesApi, type News } from '@/lib/project-sources';
import { useOpenFilmAccount } from '@/lib/providers';
import { showWhatsNew } from '@/lib/whats-new';
import { Avatar } from './settings/AccountGroup';
import { BRAND_FILL, DesktopDialog } from './DesktopDialog';
import styles from './ProjectsSidebar.module.css';

const ICON = { size: 16, strokeWidth: 1.6, 'aria-hidden': true } as const;

export function ProjectsSidebar({ onPlace, onStart, starting, showAccount = true }: {
  onPlace: () => void;
  /** a new project, opened on this workbench */
  onStart: (workbench: string) => void;
  starting: boolean;
  showAccount?: boolean;
}) {
  const t = useT();
  const language = useLanguage();
  /* the workbenches a project is shown in (the one it opens on, those kept beside it), each a way to start one */
  const starts = usePlugins().filter((p) => p.on && p.workbench && (p.start || p.kept));
  const row = (icon: React.ReactNode, label: string) => (
    <button type="button" className={styles.row} aria-current="page" data-projects-place="projects" onClick={onPlace}>
      {icon}<span>{label}</span>
    </button>
  );
  const start = (workbench: string, icon: React.ReactNode, label: string, note: string) => (
    <button type="button" className={styles.row} title={note} disabled={starting} data-projects-start={workbench} onClick={() => onStart(workbench)}>
      {icon}<span>{label}</span>
    </button>
  );
  return (
    <nav className={styles.side} aria-label={t('projects.sideProjects')}>
      {showAccount && <AccountCard />}
      <div className={styles.group}>
        {row(<House {...ICON} />, t('projects.sideProjects'))}
      </div>
      <div className={styles.heading}>{t('projects.sideStart')}</div>
      <div className={styles.group}>
        {starts.map((p) => {
          const Mark = markOf(p.icon) ?? Shapes;
          const title = p.title?.[language] ?? p.title?.en ?? p.id;
          return <React.Fragment key={p.id}>{start(p.workbench!, <Mark {...ICON} />, title, t('projects.sideStartOn').replace('{name}', title))}</React.Fragment>;
        })}
      </div>
      <div className={styles.foot}>
        {studioHost ? null : <DesktopCard />}
        <NewsCard />
        <VersionCard />
      </div>
    </nav>
  );
}

/** The OpenFilm account: signed in, its picture and name; else the local account and the way to sign in. */
function AccountCard() {
  const t = useT();
  const hook = useOpenFilmAccount();
  const { own, signingIn } = hook;
  if (!own) return (
    <div className={styles.account} data-projects-account={hook.accountLoadFailed ? 'error' : 'loading'}>
      <span className={styles.accountMark}><User size={18} strokeWidth={1.7} aria-hidden /></span>
      <span className={styles.accountText}>
        <small role="status">{t(hook.accountLoadFailed ? 'settings.account.loadFailed' : 'settings.account.loading')}</small>
        {hook.accountLoadFailed ? <button type="button" className={styles.signIn} onClick={hook.retryAccount}>{t('settings.account.retry')}</button> : null}
      </span>
    </div>
  );
  const state = accountState(own, signingIn);
  const signedIn = state === 'signed-in' || state === 'env';
  const name = own.profile?.name || own.account || 'OpenFilm';
  if (signedIn) {
    return (
      <a className={styles.account} href={own.keysUrl} target="_blank" rel="noreferrer" data-projects-account="signed-in">
        <Avatar src={own.profile?.avatar} name={name} size={36} />
        <span className={styles.accountText}><strong>{name}</strong>{own.account && own.account !== name ? <small>{own.account}</small> : null}</span>
      </a>
    );
  }
  return (
    <div className={styles.account} data-projects-account="local">
      <span className={styles.accountMark}><User size={18} strokeWidth={1.7} aria-hidden /></span>
      <span className={styles.accountText}>
        <strong>{t('projects.accountLocal')}</strong>
        {state === 'signing-in'
          ? <small>{t('projects.accountSigningIn')}</small>
          : <button type="button" className={styles.signIn} disabled={hook.busy === 'openfilm'} onClick={() => void hook.signIn('openfilm')}>{t('projects.accountSignIn')}</button>}
      </span>
    </div>
  );
}

/** Studio in a browser: the lite edition, and the way to the desktop app (what it adds, in its dialog). */
function DesktopCard() {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" data-projects-desktop="" onClick={() => setOpen(true)}
        className="openfilm-brand-button flex w-full flex-col items-start gap-1.5 rounded-[12px] p-3 text-left"
        style={{ ...BRAND_FILL, background: 'linear-gradient(135deg, var(--brand-wind-from), var(--brand-wind-to))' }}>
        <span className="flex items-center gap-1.5 text-[13px] font-semibold"><MonitorDown size={15} strokeWidth={2.1} aria-hidden />{t('nav.desktopGet')}</span>
        <span className="text-[11.5px] leading-[16px]" style={{ opacity: 0.8 }}>{t('desktop.webLimited')}</span>
      </button>
      <DesktopDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

const HIDDEN_NEWS = 'openfilm.projects.newsHidden';
const hiddenNews = (): string[] => { try { return JSON.parse(localStorage.getItem(HIDDEN_NEWS) ?? '[]') as string[]; } catch { return []; } };

/** The Community's newest news that is now, until the person hides it; nothing offline or when there is none. */
function NewsCard() {
  const t = useT();
  const lang = useLanguage();
  const [news, setNews] = React.useState<News | null>(null);
  React.useEffect(() => {
    let live = true;
    void sourcesApi.news().then((list) => { if (live) setNews(list.find((n) => !hiddenNews().includes(n.id)) ?? null); });
    return () => { live = false; };
  }, []);
  if (!news) return null;
  const said = (words: Record<string, string>) => words[lang] ?? words[lang.split('-')[0]!] ?? words.en ?? '';
  const open = () => {
    const link = news.link;
    if (!link) return;
    const line = /^openfilm:\/\/community\/([a-z]+)$/.exec(link)?.[1];
    if (line) openPlugins({ line });
    else window.open(link, '_blank', 'noopener');
  };
  const hide = () => {
    try { localStorage.setItem(HIDDEN_NEWS, JSON.stringify([...hiddenNews(), news.id].slice(-50))); } catch { /* for now */ }
    setNews(null);
  };
  return (
    <div className={styles.news} data-projects-news={news.id}>
      <button type="button" className={styles.newsBody} disabled={!news.link} onClick={open}>
        {news.image ? <img src={news.image} alt="" /> : null}
        <strong>{said(news.title)}</strong>
        {said(news.text) ? <small>{said(news.text)}</small> : null}
      </button>
      <button type="button" className={styles.newsHide} aria-label={t('projects.newsClose')} title={t('projects.newsClose')} onClick={hide}><X size={13} /></button>
    </div>
  );
}

/** This version and its notes; an update downloaded (the app) or out (npm) when there is one. */
function VersionCard() {
  const t = useT();
  const [info, setInfo] = React.useState<StudioVersion | null>(null);
  React.useEffect(() => { void api.version().then(setInfo).catch(() => {}); }, []);
  const ready = useHostUpdate();
  if (!info) return null;
  /* nothing to restart for: the whole card is one button, to what is new in this version */
  if (!ready && !(info.newer && info.latest)) {
    return (
      <button type="button" className={`${styles.version} ${styles.versionButton}`} data-projects-version={info.version} onClick={showWhatsNew}>
        <strong>{t('projects.versionLine').replace('{version}', info.version)}</strong>
        <small>{t('projects.versionNotes')}</small>
      </button>
    );
  }
  return (
    <div className={styles.version} data-projects-version={info.version}>
      <strong>{t('projects.versionLine').replace('{version}', info.version)}</strong>
      {ready ? (
        <>
          <small>{t(ready.update.manual ? 'update.cardTitle' : 'projects.versionReady').replace('{version}', ready.update.version)}</small>
          <button type="button" className={styles.versionAction} disabled={ready.update.status === 'installing'} onClick={() => void ready.restart()}>{t(ready.update.manual ? 'update.download' : 'projects.versionRestart')}</button>
        </>
      ) : info.newer && info.latest ? (
        <small>{t('projects.versionNewer').replace('{version}', info.latest)}</small>
      ) : null}
    </div>
  );
}
