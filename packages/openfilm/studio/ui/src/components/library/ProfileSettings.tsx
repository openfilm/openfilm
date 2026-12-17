/**
 * The account's page edited, in one window over it, laid out as the page is: its background at the top (one OpenFilm
 * draws, chosen from all of them in the window's second view), its picture under it (any picture, made square; or none,
 * the first letter of the name); then who it is, as GitHub's profile asks it: its shown name and @name, its words (one
 * bio, 160 characters), its pronouns (picked, or written), its organisation and where it is; then its accounts
 * elsewhere: each a row of its platform (微信, 哔哩哔哩… the person's language's first) and one's name, page or id there,
 * up to ten. The picture is saved as soon as it is picked; the rest saved together.
 *
 * The organisation is kept in the profile's `headline` (the Community's 60-character line, once a signature: one bio
 * says what a signature did).
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Camera, GripVertical, Loader2, Paintbrush, Plus, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { nameTyped, worksApi, type CommunityProfile, type CommunityProfileWords } from '@/lib/community-share';
import { WEBSITE, linkOf, platformIn, platformName, platformOf, platformsFor, typedOf, type SocialPlatform } from '@/lib/social-links';
import { MenuSelect } from '../MenuSelect';
import { backgroundOf, type Background } from '@/lib/profile-backgrounds';
import { PROFILE_LIMITS, profileProblems, refusedField, type ProfileField } from '@/lib/profile-check';
import { SourceError } from '@/lib/project-sources';
import { MakerMark, SocialMark } from './CommunityHome';
import { BackgroundPicker, BackgroundView } from './ProfileBackgrounds';

const FIELD = 'h-9 w-full min-w-0 rounded-[8px] border border-[var(--border)] bg-transparent px-3 text-[14px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--text-muted)]';
const LABEL = 'mb-1.5 block text-[12.5px] font-medium text-[var(--text-muted)]';
const HEADING = 'mb-3 mt-7 text-[13px] font-semibold text-[var(--text)]';
const MAX_LINKS = 10;
/** the pronouns to pick from, in the person's language (GitHub's: none, three, or written) */
const pronounChoices = (said: string) => said.split('|').map((x) => x.trim()).filter(Boolean);

/** an account elsewhere being written: its platform and what was typed (a name there, or its page's address) */
interface Account { key: number; platform: SocialPlatform; typed: string }
let accountKey = 0;

export function ProfileSettings({ profile, onSave, onPicture, onClose, choosing = false }: {
  profile: CommunityProfile;
  /** the words saved: resolves once they are, throws saying why not */
  onSave: (words: CommunityProfileWords) => Promise<void>;
  /** the picture changed (saved already) */
  onPicture: (profile: CommunityProfile) => void;
  onClose: () => void;
  /** opened on the backgrounds (the page's own "Change background") */
  choosing?: boolean;
}) {
  const t = useT();
  const language = useLanguage();
  const [w, setW] = React.useState({
    displayName: profile.displayName, name: profile.name, pronouns: profile.pronouns ?? '', headline: profile.headline ?? '',
    location: profile.location ?? '', bio: profile.bio ?? '',
  });
  /* the pronouns: one of the language's, or written (`custom`) */
  const choices = pronounChoices(t('communityHome.pronounChoices'));
  const [pronounsWritten, setPronounsWritten] = React.useState(() => Boolean(profile.pronouns) && !choices.includes(profile.pronouns ?? ''));
  const [accounts, setAccounts] = React.useState<Account[]>(() => (profile.links ?? []).map((href) => { const platform = platformOf(href); return { key: accountKey++, platform, typed: typedOf(platform, href) }; }));
  const [avatar, setAvatar] = React.useState<string | null>(profile.avatar ?? null);
  const was = backgroundOf(profile.name, profile.banner);
  const [background, setBackground] = React.useState<Background>(was);
  /* the window's second view: every background, one picked goes back to the first */
  const [view, setView] = React.useState<'form' | 'backgrounds'>(choosing ? 'backgrounds' : 'form');
  const [busy, setBusy] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  /* a word the Community refused, by its name: said on that word */
  const [refused, setRefused] = React.useState<ProfileField | null>(null);
  const [adding, setAdding] = React.useState(false);
  const avatarInput = React.useRef<HTMLInputElement>(null);
  const first = React.useRef<HTMLInputElement>(null);
  const newest = React.useRef<number | null>(null);
  React.useEffect(() => { if (view === 'form') first.current?.focus(); }, [view]);
  /* Esc is this window's, taken before anything under it: the window is drawn on the body but belongs to the page in
     React, so Esc left to go on would reach the Community's frame and close the whole page. A menu open in it (the
     pronouns) takes Esc first. */
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[data-popover-panel]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (saving) return;
      if (adding) setAdding(false); else if (view === 'backgrounds' && !choosing) setView('form'); else onClose();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [saving, adding, view, choosing, onClose]);

  const set = (k: keyof typeof w) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => { setW({ ...w, [k]: k === 'name' ? nameTyped(e.target.value) : e.target.value }); if (refused === k) setRefused(null); };
  const failed = (e: unknown) => {
    const field = e instanceof SourceError ? refusedField(e.code) : null;
    if (field) { setRefused(field); setProblem(t(field === 'banner' ? 'communityHome.fix_banner' : 'communityHome.fixSome')); return; }
    setProblem(e instanceof Error ? e.message : String(e));
  };
  const picture = (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setProblem(null);
    void worksApi.setAvatar(file).then((next) => { setAvatar(next.avatar ?? null); onPicture(next); }, failed).finally(() => setBusy(false));
  };
  const unpicture = () => {
    setBusy(true); setProblem(null);
    void worksApi.removeAvatar().then((next) => { setAvatar(null); onPicture(next); }, failed).finally(() => setBusy(false));
  };

  /* the accounts in the order the page shows them: one dragged by its grip goes where it is over; ↑ ↓ on the grip
     move it a place */
  const [dragging, setDragging] = React.useState<number | null>(null);
  const moveTo = (key: number, at: number) => setAccounts((now) => {
    const from = now.findIndex((a) => a.key === key);
    if (from < 0 || at < 0 || at >= now.length || from === at) return now;
    const next = [...now];
    const [moved] = next.splice(from, 1);
    next.splice(at, 0, moved!);
    return next;
  });
  const add = (platform: SocialPlatform) => {
    const key = accountKey++;
    newest.current = key;
    setAccounts((now) => [...now, { key, platform, typed: '' }]);
    setAdding(false);
  };
  const links = accounts.map((a) => ({ ...a, link: linkOf(a.platform, a.typed) }));
  const bad = links.some((a) => a.typed.trim() && !a.link);
  const kept = [...new Set(links.map((a) => a.link).filter((l): l is string => Boolean(l)))];
  /* each word checked by its own rule (the @name by the @name's, the display name only by its length), as the Community will */
  const problems: Partial<Record<ProfileField, true>> = { ...profileProblems(w, kept), ...(w.displayName.trim() ? {} : { displayName: true as const }), ...(bad ? { links: true as const } : {}), ...(refused ? { [refused]: true } : {}) };
  const nameOk = !problems.name;
  const ready = Object.keys(problems).length === 0 || (Object.keys(problems).length === 1 && refused === 'banner');
  /* what to say under a word that is wrong */
  const fix = (field: ProfileField) => (problems[field] ? <p className="mt-1 text-[12.5px] text-[var(--warn)]" data-profile-fix={field}>{t(`communityHome.fix_${field}`)}</p> : null);
  const warn = (field: ProfileField) => (problems[field] ? 'border-[var(--warn)]' : '');
  const save = (only?: Background) => {
    if (saving || (!only && !ready)) return;
    setSaving(true); setProblem(null);
    /* from the page's "Change background": the background alone */
    const words: CommunityProfileWords = only ? { banner: only } : {
      ...(w.name !== profile.name ? { name: w.name } : {}),
      displayName: w.displayName.trim(), pronouns: w.pronouns.trim(), headline: w.headline.trim(), location: w.location.trim(), bio: w.bio.trim(),
      links: kept.slice(0, MAX_LINKS),
      ...(background !== was && refused !== 'banner' ? { banner: background } : {}),
    };
    void onSave(words).then(onClose, failed).finally(() => setSaving(false));
  };
  const placeholder = (p: SocialPlatform) => (p.contact ? t(`communityHome.socialId_${p.id}`) : p === WEBSITE || p.id === 'reel' ? 'example.com' : p.copied ? t('communityHome.socialPaste') : t('communityHome.socialName'));
  /* what is written before a field: the platform's address up to the name (a site's https://), none once a whole address is typed */
  const prefixOf = (p: SocialPlatform, typed: string) => (/^https?:\/\//i.test(typed.trim()) ? '' : p === WEBSITE || p.id === 'reel' ? 'https://' : p.input?.prefix ?? '');
  /* why what was typed is not taken, in the platform's own terms */
  const badOf = (p: SocialPlatform) => (p.contact ? t(`communityHome.socialBad_${p.id}`) : p === WEBSITE || p.id === 'reel' ? t('communityHome.socialBadSite')
    : t(p.copied ? 'communityHome.socialBadCopied' : 'communityHome.socialBad').replace('{name}', platformName(p, language)).replace('{host}', (p.input?.prefix ?? '').split('/')[0] ?? ''));
  const footer = (main: React.ReactNode) => (
    <footer className="flex items-center gap-3 border-t border-[var(--border)] px-5 py-3.5">
      <p role="alert" className="min-w-0 flex-1 text-[13px] leading-snug text-[var(--warn)]">{problem ?? ''}</p>
      <button type="button" onClick={onClose} disabled={saving} className="h-9 rounded-full px-4 text-[14px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('communityHome.cancel')}</button>
      {main}
    </footer>
  );
  const primary = (label: string, onClick: () => void, disabled = false) => (
    <button type="button" onClick={onClick} disabled={disabled || saving}
      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--text)] px-5 text-[14px] font-medium text-[var(--bg-raised)] disabled:opacity-40">
      {saving ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}{label}
    </button>
  );

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[var(--dialog-shade)] p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }} data-profile-settings="">
      <div role="dialog" aria-modal="true" aria-label={t(view === 'backgrounds' ? 'communityHome.backgroundTitle' : 'communityHome.settingsTitle')}
        className="flex max-h-[min(820px,92vh)] w-full max-w-[600px] flex-col overflow-hidden rounded-[16px] border border-[var(--dialog-line)] bg-[var(--dialog-bg)] shadow-[var(--dialog-shadow)]">
        <header className="flex items-center gap-2 border-b border-[var(--border)] px-5 py-3.5">
          {view === 'backgrounds' && !choosing ? (
            <button type="button" onClick={() => setView('form')} aria-label={t('works.back')} className="-ml-1.5 rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-field)] hover:text-[var(--text)]"><ArrowLeft size={18} aria-hidden /></button>
          ) : null}
          <h2 className="flex-1 text-[16px] font-semibold text-[var(--text)]">{t(view === 'backgrounds' ? 'communityHome.backgroundTitle' : 'communityHome.settingsTitle')}</h2>
          <button type="button" onClick={onClose} disabled={saving} aria-label={t('works.close')} className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-field)] hover:text-[var(--text)]"><X size={18} aria-hidden /></button>
        </header>
        {view === 'backgrounds' ? (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 pt-4">
              <BackgroundView background={background} className="mb-5 aspect-[4/1] w-full rounded-[12px]" aria-hidden />
              <BackgroundPicker value={background} onPick={(b) => { setBackground(b); if (refused === 'banner') { setRefused(null); setProblem(null); } if (!choosing) setView('form'); }} />
            </div>
            {choosing ? footer(primary(t('communityHome.saveProfile'), () => save(background), background === was)) : null}
          </>
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 pt-5">
              {/* the background and the picture under it, as the page shows them */}
              <BackgroundView background={background} className="group relative aspect-[4/1] w-full overflow-hidden rounded-[12px]" data-settings-background={background}>
                <button type="button" onClick={() => setView('backgrounds')} data-settings-change-background=""
                  className="absolute bottom-2.5 right-2.5 inline-flex h-8 items-center gap-1.5 rounded-full bg-black/55 px-3 text-[12.5px] font-semibold text-white backdrop-blur hover:bg-black/70">
                  <Paintbrush size={13} aria-hidden />{t('communityHome.backgroundChange')}
                </button>
              </BackgroundView>
              {fix('banner')}
              <div className="mt-4 flex items-center gap-4">
                <button type="button" disabled={busy} onClick={() => avatarInput.current?.click()} aria-label={t('communityHome.avatarChange')} title={t('communityHome.avatarChange')}
                  className="group/pic relative grid h-[72px] w-[72px] shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--bg-field)]">
                  {avatar ? <img src={avatar} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : <MakerMark name={profile.name} size={72} />}
                  <span className={`absolute inset-0 grid place-items-center bg-black/45 text-white transition-opacity ${busy ? 'opacity-100' : 'opacity-0 group-hover/pic:opacity-100'}`}>
                    {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Camera size={18} aria-hidden />}
                  </span>
                </button>
                <div className="min-w-0">
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={() => avatarInput.current?.click()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border)] px-3 text-[13px] text-[var(--text)] hover:bg-[var(--bg-field)] disabled:opacity-50"><Camera size={14} aria-hidden />{t('communityHome.avatarChange')}</button>
                    {avatar ? <button type="button" disabled={busy} onClick={unpicture} className="h-8 rounded-full px-3 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-50">{t('communityHome.avatarRemove')}</button> : null}
                  </div>
                  {busy ? <p className="mt-1.5 text-[12.5px] text-[var(--text-faint)]">{t('communityHome.avatarBusy')}</p> : null}
                </div>
                <input ref={avatarInput} type="file" accept="image/*" hidden onChange={(e) => { picture(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
              </div>

              <h3 className={HEADING}>{t('communityHome.sectionBasics')}</h3>
              <div className="grid grid-cols-2 gap-3">
                <label className="col-span-2 sm:col-span-1"><span className={LABEL}>{t('assetDrawer.shareDisplayName')}</span>
                  <input ref={first} value={w.displayName} onChange={set('displayName')} maxLength={PROFILE_LIMITS.displayName} className={`${FIELD} ${warn('displayName')}`} />{fix('displayName')}</label>
                <label className="col-span-2 sm:col-span-1"><span className={LABEL}>{t('communityHome.handle')}</span>
                  <span className={`${FIELD} flex items-center gap-0.5`}><span className="text-[var(--text-faint)]">@</span>
                    <input value={w.name} onChange={set('name')} maxLength={30} spellCheck={false} className="h-full min-w-0 flex-1 bg-transparent outline-none" /></span></label>
                {!nameOk ? <p className="col-span-2 -mt-1 text-[12.5px] text-[var(--warn)]" data-profile-fix="name">{t('assetDrawer.shareNameRule')}</p>
                  : w.name !== profile.name ? <p className="col-span-2 -mt-1 text-[12.5px] text-[var(--text-faint)]">{t('communityHome.renameNote')}</p> : null}
                <label className="col-span-2"><span className={LABEL}>{t('communityHome.bio')}</span>
                  <textarea value={w.bio} onChange={set('bio')} maxLength={PROFILE_LIMITS.bio} rows={3} placeholder={t('communityHome.bioPlaceholder')}
                    className={`${FIELD} ${warn('bio')} h-auto resize-none py-2 leading-relaxed`} />{fix('bio')}
                  <span className="mt-1 block text-right text-[12px] tabular-nums text-[var(--text-faint)]">{[...w.bio].length} / {PROFILE_LIMITS.bio}</span></label>
                <label className="col-span-2 sm:col-span-1"><span className={LABEL}>{t('communityHome.pronouns')}</span>
                  <MenuSelect label={t('communityHome.pronouns')} size="md" data-profile-pronouns=""
                    value={pronounsWritten ? 'custom' : choices.includes(w.pronouns) ? w.pronouns : ''}
                    groups={[{ choices: [{ value: '', label: t('communityHome.pronounNone') }, ...choices.map((c) => ({ value: c, label: c })), { value: 'custom', label: t('communityHome.pronounCustom') }] }]}
                    onPick={(v) => { setPronounsWritten(v === 'custom'); setW({ ...w, pronouns: v === 'custom' ? (choices.includes(w.pronouns) ? '' : w.pronouns) : v }); }} />
                  {pronounsWritten ? <input value={w.pronouns} onChange={set('pronouns')} maxLength={PROFILE_LIMITS.pronouns} autoFocus className={`${FIELD} ${warn('pronouns')} mt-2`} /> : null}{fix('pronouns')}</label>
                <span className="hidden sm:block" />
                <label className="col-span-2 sm:col-span-1"><span className={LABEL}>{t('communityHome.company')}</span>
                  <input value={w.headline} onChange={set('headline')} maxLength={PROFILE_LIMITS.headline} placeholder={t('communityHome.companyPlaceholder')} className={`${FIELD} ${warn('headline')}`} />{fix('headline')}</label>
                <label className="col-span-2 sm:col-span-1"><span className={LABEL}>{t('communityHome.location')}</span>
                  <input value={w.location} onChange={set('location')} maxLength={PROFILE_LIMITS.location} placeholder={t('communityHome.locationPlaceholder')} className={`${FIELD} ${warn('location')}`} />{fix('location')}</label>
              </div>

              <h3 className={`${HEADING} mt-5 flex items-baseline justify-between`}>{t('communityHome.sectionLinks')}<span className="text-[12px] font-normal tabular-nums text-[var(--text-faint)]">{accounts.length} / {MAX_LINKS}</span></h3>
              <div className="flex flex-col gap-2">
                {links.map((a, index) => {
                  const prefix = prefixOf(a.platform, a.typed);
                  const wrong = Boolean(a.typed.trim() && !a.link);
                  return (
                    <div key={a.key} data-settings-account={a.platform.id} className={dragging === a.key ? 'opacity-40' : undefined}
                      onDragOver={(e) => { if (dragging === null) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (dragging !== a.key) moveTo(dragging, index); }}
                      onDrop={(e) => { e.preventDefault(); setDragging(null); }}>
                      <div className="flex items-center gap-1">
                        {links.length > 1 ? (
                          <button type="button" draggable aria-label={t('communityHome.linkMove')} title={t('communityHome.linkMove')} data-settings-account-grip=""
                            className="-ml-1.5 grid h-9 w-6 shrink-0 cursor-grab place-items-center rounded-md text-[var(--text-faint)] hover:bg-[var(--bg-field)] hover:text-[var(--text)] active:cursor-grabbing"
                            onDragStart={(e) => { setDragging(a.key); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(a.key)); const row = e.currentTarget.closest('[data-settings-account]'); if (row) e.dataTransfer.setDragImage(row, 16, 18); }}
                            onDragEnd={() => setDragging(null)}
                            onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); moveTo(a.key, index + (e.key === 'ArrowUp' ? -1 : 1)); } }}>
                            <GripVertical size={15} aria-hidden />
                          </button>
                        ) : null}
                        <span className="flex h-9 w-[124px] shrink-0 items-center gap-2 text-[13px] font-medium text-[var(--text)]"><SocialMark platform={a.platform} size={22} /><span className="truncate">{platformName(a.platform, language)}</span></span>
                        <label className={`${FIELD} flex items-center ${wrong ? 'border-[var(--warn)]' : ''}`}>
                          {prefix ? <span className="shrink-0 select-none whitespace-nowrap text-[var(--text-faint)]">{prefix}</span> : null}
                          <input value={a.typed} ref={(el) => { if (el && newest.current === a.key) { newest.current = null; el.focus(); } }} aria-label={platformName(a.platform, language)}
                            onChange={(e) => { const typed = e.target.value; setAccounts((now) => now.map((x) => {
                              if (x.key !== a.key) return x;
                              /* an address of another platform pasted (whole, or in a share's words) moves the row to it */
                              const platform = platformIn(typed) ?? x.platform;
                              /* what an app's "copy link" gives (抖音's 长按复制此条消息… https://v.douyin.com/…): the link in it */
                              const shared = /\s/.test(typed.trim()) ? linkOf(platform, typed) : null;
                              return { ...x, platform, typed: shared ? typedOf(platform, shared) : typed };
                            })); }}
                            placeholder={placeholder(a.platform)} spellCheck={false} autoCapitalize="off" autoCorrect="off"
                            className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-[var(--text-faint)]" />
                        </label>
                        <button type="button" onClick={() => setAccounts((now) => now.filter((x) => x.key !== a.key))} aria-label={t('communityHome.removeLink')}
                          className="rounded-md p-1.5 text-[var(--text-faint)] hover:bg-[var(--bg-field)] hover:text-[var(--text)]"><X size={15} aria-hidden /></button>
                      </div>
                      {wrong ? <p className={`${links.length > 1 ? 'ml-[150px]' : 'ml-[128px]'} mr-9 mt-1 text-[12.5px] leading-snug text-[var(--warn)]`} data-profile-fix="links">{badOf(a.platform)}</p> : null}
                    </div>
                  );
                })}
                {!bad && problems.links ? fix('links') : null}
                {accounts.length < MAX_LINKS ? (adding ? (
                  /* the platforms, the person's language's first, then a site of one's own */
                  <div className="mt-1 rounded-[12px] border border-[var(--border)] p-3" data-settings-platforms>
                    <div className="mb-2.5 flex items-center justify-between">
                      <span className="text-[12.5px] font-medium text-[var(--text-muted)]">{t('communityHome.addLink')}</span>
                      <button type="button" onClick={() => setAdding(false)} aria-label={t('communityHome.cancel')} className="rounded p-0.5 text-[var(--text-faint)] hover:text-[var(--text)]"><X size={14} aria-hidden /></button>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                      {[...platformsFor(language), WEBSITE].map((p) => (
                        <button key={p.id} type="button" onClick={() => add(p)} data-platform={p.id}
                          className="flex h-10 min-w-0 items-center gap-2 rounded-[9px] px-2.5 text-left text-[13px] text-[var(--text)] hover:bg-[var(--bg-field)]">
                          <SocialMark platform={p} size={22} /><span className="truncate">{platformName(p, language)}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => setAdding(true)} className="inline-flex h-9 w-fit items-center gap-1.5 rounded-full border border-dashed border-[var(--border)] px-3.5 text-[13px] text-[var(--text-muted)] hover:border-[var(--text-muted)] hover:text-[var(--text)]" data-settings-add-account>
                    <Plus size={14} aria-hidden />{t('communityHome.addLink')}
                  </button>
                )) : null}
              </div>
            </div>
            {footer(primary(t('communityHome.saveProfile'), () => save(), !ready))}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
