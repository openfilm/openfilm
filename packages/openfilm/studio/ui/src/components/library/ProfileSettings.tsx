/**
 * The account's page edited, in one window over it, laid out as the page is: its cover at the top (a picture of one's
 * own, cut three wide by one high, or one of OpenFilm's bands), its picture over the cover's edge (any picture, made
 * square; or none, the first letter of the name); then who it is (its shown name, its @name, its signature, its
 * pronouns, where it is), about it (its words) and its accounts elsewhere: each a row of its platform (小红书, YouTube…
 * the person's language's first) and one's name or page there, up to ten. Pictures are saved as soon as they are
 * picked; the rest saved together.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Camera, Check, ImageOff, Loader2, Plus, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { nameTyped, worksApi, type CommunityProfile, type CommunityProfileWords } from '@/lib/community-share';
import { WEBSITE, linkOf, platformName, platformOf, platformsFor, type SocialPlatform } from '@/lib/social-links';
import { BANNERS, BANNER_NAMES, MakerMark, SocialMark, bannerOf, type Banner } from './CommunityHome';

const FIELD = 'h-9 w-full min-w-0 rounded-[8px] border border-[var(--border)] bg-transparent px-3 text-[14px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--text-muted)]';
const LABEL = 'mb-1.5 block text-[12.5px] font-medium text-[var(--text-muted)]';
const HEADING = 'mb-3 mt-7 text-[13px] font-semibold text-[var(--text)]';
const MAX_LINKS = 10;

/** an account elsewhere being written: its platform and what was typed (a name there, or its page's address) */
interface Account { key: number; platform: SocialPlatform; typed: string }
let accountKey = 0;

export function ProfileSettings({ profile, onSave, onPicture, onClose }: {
  profile: CommunityProfile;
  /** the words saved: resolves once they are, throws saying why not */
  onSave: (words: CommunityProfileWords) => Promise<void>;
  /** a picture or the cover changed (saved already) */
  onPicture: (profile: CommunityProfile) => void;
  onClose: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [w, setW] = React.useState({
    displayName: profile.displayName, name: profile.name, pronouns: profile.pronouns ?? '', headline: profile.headline ?? '',
    location: profile.location ?? '', bio: profile.bio ?? '',
  });
  const [accounts, setAccounts] = React.useState<Account[]>(() => (profile.links ?? []).map((href) => ({ key: accountKey++, platform: platformOf(href), typed: href })));
  const [avatar, setAvatar] = React.useState<string | null>(profile.avatar ?? null);
  const [cover, setCover] = React.useState<string | null>(profile.cover ?? null);
  /* the band chosen here (saved with the words); none chosen: as it was */
  const [band, setBand] = React.useState<Banner | null>(null);
  const [busy, setBusy] = React.useState<'avatar' | 'cover' | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState(false);
  const avatarInput = React.useRef<HTMLInputElement>(null);
  const coverInput = React.useRef<HTMLInputElement>(null);
  const first = React.useRef<HTMLInputElement>(null);
  const newest = React.useRef<number | null>(null);
  React.useEffect(() => { first.current?.focus(); }, []);
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving) { if (adding) setAdding(false); else onClose(); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [saving, adding, onClose]);

  const set = (k: keyof typeof w) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setW({ ...w, [k]: k === 'name' ? nameTyped(e.target.value) : e.target.value });
  const failed = (e: unknown) => setProblem(e instanceof Error ? e.message : String(e));
  const picture = (which: 'avatar' | 'cover', file: File | undefined) => {
    if (!file) return;
    setBusy(which); setProblem(null);
    void (which === 'avatar' ? worksApi.setAvatar(file) : worksApi.setCover(file)).then((next) => {
      if (which === 'avatar') setAvatar(next.avatar ?? null); else { setCover(next.cover ?? null); setBand(null); }
      onPicture(next);
    }, failed).finally(() => setBusy(null));
  };
  const unpicture = (which: 'avatar' | 'cover') => {
    setBusy(which); setProblem(null);
    void (which === 'avatar' ? worksApi.removeAvatar() : worksApi.removeCover()).then((next) => {
      if (which === 'avatar') setAvatar(null); else setCover(null);
      onPicture(next);
    }, failed).finally(() => setBusy(null));
  };
  /* a band picked: shown at once, in place of a picture of one's own too, and saved with the rest */
  const shownBand: Banner = band ?? bannerOf(profile.name, profile.banner);
  const coverShown = band ? null : cover;

  const add = (platform: SocialPlatform) => {
    const key = accountKey++;
    newest.current = key;
    setAccounts((now) => [...now, { key, platform, typed: '' }]);
    setAdding(false);
  };
  const links = accounts.map((a) => ({ ...a, link: linkOf(a.platform, a.typed) }));
  const bad = links.some((a) => a.typed.trim() && !a.link);
  const nameOk = /^(?=.{3,30}$)(?=[a-z0-9_]*[a-z])[a-z0-9]+(?:_[a-z0-9]+)*$/.test(w.name);
  const ready = nameOk && !bad && w.displayName.trim().length <= 60 && w.bio.length <= 160;
  const save = () => {
    if (!ready || saving) return;
    setSaving(true); setProblem(null);
    void onSave({
      ...(w.name !== profile.name ? { name: w.name } : {}),
      displayName: w.displayName.trim() || profile.name, pronouns: w.pronouns.trim(), headline: w.headline.trim(), location: w.location.trim(), bio: w.bio.trim(),
      links: [...new Set(links.map((a) => a.link).filter((l): l is string => Boolean(l)))].slice(0, MAX_LINKS),
      ...(band ? { banner: band } : {}),
    }).then(onClose, failed).finally(() => setSaving(false));
  };
  const placeholder = (p: SocialPlatform) => (p === WEBSITE ? 'https://' : p.copied ? t('communityHome.socialPaste') : t('communityHome.socialName'));

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[rgba(0,0,0,0.5)] p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }} data-profile-settings="">
      <div role="dialog" aria-modal="true" aria-label={t('communityHome.settingsTitle')}
        className="flex max-h-[min(820px,92vh)] w-full max-w-[600px] flex-col overflow-hidden rounded-[16px] border border-[var(--border)] bg-[var(--bg-raised)] shadow-[0_24px_64px_rgba(0,0,0,0.45)]">
        <header className="flex items-center gap-3 border-b border-[var(--border)] px-5 py-3.5">
          <h2 className="flex-1 text-[16px] font-semibold text-[var(--text)]">{t('communityHome.settingsTitle')}</h2>
          <button type="button" onClick={onClose} disabled={saving} aria-label={t('works.close')} className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-field)] hover:text-[var(--text)]"><X size={18} aria-hidden /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 pt-5">
          {/* the cover and the picture over its edge, as the page shows them */}
          <section>
            <div className="group relative aspect-[3/1] w-full overflow-hidden rounded-[12px] bg-[var(--bg-field)]" style={coverShown ? undefined : { background: BANNERS[shownBand] }} data-settings-cover>
              {coverShown ? <img src={coverShown} alt="" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-cover" /> : null}
              <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/0 transition-colors group-hover:bg-black/30">
                <button type="button" disabled={busy !== null} onClick={() => coverInput.current?.click()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-black/55 px-3.5 text-[13px] font-semibold text-white backdrop-blur hover:bg-black/70 disabled:opacity-60">
                  {busy === 'cover' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Camera size={14} aria-hidden />}{busy === 'cover' ? t('communityHome.coverBusy') : t('communityHome.coverUpload')}
                </button>
                {coverShown ? (
                  <button type="button" disabled={busy !== null} onClick={() => unpicture('cover')} aria-label={t('communityHome.coverRemove')} title={t('communityHome.coverRemove')}
                    className="grid h-9 w-9 place-items-center rounded-full bg-black/55 text-white backdrop-blur hover:bg-black/70 disabled:opacity-60"><ImageOff size={15} aria-hidden /></button>
                ) : null}
              </div>
              <input ref={coverInput} type="file" accept="image/*" hidden onChange={(e) => { picture('cover', e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
            </div>
            <div className="flex items-start justify-between gap-4 px-4">
              <button type="button" disabled={busy !== null} onClick={() => avatarInput.current?.click()} aria-label={t('communityHome.avatarChange')} title={t('communityHome.avatarChange')}
                className="group/pic relative -mt-11 grid h-[92px] w-[92px] shrink-0 place-items-center overflow-hidden rounded-full border-[5px] border-[var(--bg-raised)] bg-[var(--bg-field)]">
                {avatar ? <img src={avatar} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : <MakerMark name={profile.name} size={82} />}
                <span className={`absolute inset-0 grid place-items-center bg-black/45 text-white transition-opacity ${busy === 'avatar' ? 'opacity-100' : 'opacity-0 group-hover/pic:opacity-100'}`}>
                  {busy === 'avatar' ? <Loader2 size={20} className="animate-spin" aria-hidden /> : <Camera size={20} aria-hidden />}
                </span>
              </button>
              <input ref={avatarInput} type="file" accept="image/*" hidden onChange={(e) => { picture('avatar', e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
              {/* OpenFilm's bands, for a page with no cover picture of its own */}
              <div className="mt-3 flex flex-col items-end gap-1.5">
                <span className="text-[12px] text-[var(--text-faint)]">{t('communityHome.coverPresets')}</span>
                <div className="flex gap-1.5" role="radiogroup" aria-label={t('communityHome.coverPresets')}>
                  {BANNER_NAMES.map((b) => {
                    const on = !coverShown && shownBand === b;
                    return (
                      <button key={b} type="button" role="radio" aria-checked={on} aria-label={b} onClick={() => setBand(b)}
                        className={`grid h-6 w-9 place-items-center rounded-[6px] ring-offset-2 ring-offset-[var(--bg-raised)] ${on ? 'ring-2 ring-[var(--text)]' : 'hover:ring-1 hover:ring-[var(--text-muted)]'}`} style={{ background: BANNERS[b] }}>
                        {on ? <Check size={12} strokeWidth={3} className="text-white" aria-hidden /> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <p className="mt-2 px-1 text-[12px] text-[var(--text-faint)]">
              {avatar ? <><button type="button" disabled={busy !== null} onClick={() => unpicture('avatar')} className="text-[var(--text-muted)] hover:text-[var(--text)]">{t('communityHome.avatarRemove')}</button><span aria-hidden> · </span></> : null}
              {t('communityHome.coverNote')}
            </p>
          </section>

          <h3 className={HEADING}>{t('communityHome.sectionBasics')}</h3>
          <div className="grid grid-cols-2 gap-3">
            <label className="col-span-2 sm:col-span-1"><span className={LABEL}>{t('assetDrawer.shareDisplayName')}</span>
              <input ref={first} value={w.displayName} onChange={set('displayName')} maxLength={60} className={FIELD} /></label>
            <label className="col-span-2 sm:col-span-1"><span className={LABEL}>{t('communityHome.handle')}</span>
              <span className={`${FIELD} flex items-center gap-0.5`}><span className="text-[var(--text-faint)]">@</span>
                <input value={w.name} onChange={set('name')} maxLength={30} spellCheck={false} className="h-full min-w-0 flex-1 bg-transparent outline-none" /></span></label>
            {!nameOk ? <p className="col-span-2 -mt-1 text-[12.5px] text-[var(--warn)]">{t('assetDrawer.shareNameRule')}</p>
              : w.name !== profile.name ? <p className="col-span-2 -mt-1 text-[12.5px] text-[var(--text-faint)]">{t('communityHome.renameNote')}</p> : null}
            <label className="col-span-2"><span className={LABEL}>{t('communityHome.headline')}</span>
              <input value={w.headline} onChange={set('headline')} maxLength={60} placeholder={t('communityHome.headlinePlaceholder')} className={FIELD} /></label>
            <label><span className={LABEL}>{t('communityHome.pronouns')}</span>
              <input value={w.pronouns} onChange={set('pronouns')} maxLength={24} placeholder={t('communityHome.pronounsPlaceholder')} className={FIELD} /></label>
            <label><span className={LABEL}>{t('communityHome.location')}</span>
              <input value={w.location} onChange={set('location')} maxLength={40} className={FIELD} /></label>
          </div>

          <h3 className={HEADING}>{t('communityHome.sectionAbout')}</h3>
          <label className="block"><span className={LABEL}>{t('communityHome.bio')}</span>
            <textarea value={w.bio} onChange={set('bio')} maxLength={160} rows={3} placeholder={t('communityHome.bioPlaceholder')}
              className={`${FIELD} h-auto resize-none py-2 leading-relaxed`} /></label>
          <p className="mt-1 text-right text-[12px] tabular-nums text-[var(--text-faint)]">{w.bio.length} / 160</p>

          <h3 className={`${HEADING} mt-5 flex items-baseline justify-between`}>{t('communityHome.sectionLinks')}<span className="text-[12px] font-normal tabular-nums text-[var(--text-faint)]">{accounts.length} / {MAX_LINKS}</span></h3>
          <div className="flex flex-col gap-2">
            {links.map((a) => (
              <div key={a.key} className="flex items-center gap-2" data-settings-account={a.platform.id}>
                <span className="flex h-9 w-[124px] shrink-0 items-center gap-2 text-[13px] font-medium text-[var(--text)]"><SocialMark platform={a.platform} size={22} /><span className="truncate">{platformName(a.platform, language)}</span></span>
                <input value={a.typed} ref={(el) => { if (el && newest.current === a.key) { newest.current = null; el.focus(); } }}
                  onChange={(e) => setAccounts((now) => now.map((x) => (x.key === a.key ? { ...x, typed: e.target.value, platform: /^https?:\/\//i.test(e.target.value) && platformOf(e.target.value) !== WEBSITE ? platformOf(e.target.value) : x.platform } : x)))}
                  placeholder={placeholder(a.platform)} spellCheck={false}
                  className={`${FIELD} ${a.typed.trim() && !a.link ? 'border-[var(--warn)]' : ''}`} />
                <button type="button" onClick={() => setAccounts((now) => now.filter((x) => x.key !== a.key))} aria-label={t('communityHome.removeLink')}
                  className="rounded-md p-1.5 text-[var(--text-faint)] hover:bg-[var(--bg-field)] hover:text-[var(--text)]"><X size={15} aria-hidden /></button>
              </div>
            ))}
            {bad ? <p className="text-[12.5px] text-[var(--warn)]">{t('communityHome.linksNote')}</p> : null}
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
        <footer className="flex items-center gap-3 border-t border-[var(--border)] px-5 py-3.5">
          <p role="alert" className="min-w-0 flex-1 truncate text-[13px] text-[var(--warn)]">{problem ?? ''}</p>
          <button type="button" onClick={onClose} disabled={saving} className="h-9 rounded-full px-4 text-[14px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('communityHome.cancel')}</button>
          <button type="button" onClick={save} disabled={!ready || saving}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--text)] px-5 text-[14px] font-medium text-[var(--bg-raised)] disabled:opacity-40">
            {saving ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}{t('communityHome.saveProfile')}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

