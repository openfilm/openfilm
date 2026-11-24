/**
 * The account's page edited, in one window over it: its picture (any picture, made square; or none, the first letter
 * of the name instead), then who it is (its shown name, its @name, its pronouns, its line), about it (its words, where
 * it is) and its links, each its own row. Saved together; the picture is saved as soon as it is picked.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Camera, Link2, Loader2, Plus, X } from 'lucide-react';
import { useT } from '@/i18n';
import { nameTyped, worksApi, type CommunityProfile, type CommunityProfileWords } from '@/lib/community-share';
import { MakerMark } from './CommunityHome';

const FIELD = 'h-9 w-full min-w-0 rounded-[8px] border border-[var(--border)] bg-transparent px-3 text-[14px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--text-muted)]';
const LABEL = 'mb-1.5 block text-[12.5px] font-medium text-[var(--text-muted)]';
const MAX_LINKS = 5;

export function ProfileSettings({ profile, onSave, onPicture, onClose }: {
  profile: CommunityProfile;
  /** the words saved: resolves once they are, throws saying why not */
  onSave: (words: CommunityProfileWords) => Promise<void>;
  /** the picture changed (saved already) */
  onPicture: (profile: CommunityProfile) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [w, setW] = React.useState({
    displayName: profile.displayName, name: profile.name, pronouns: profile.pronouns ?? '', headline: profile.headline ?? '',
    location: profile.location ?? '', bio: profile.bio ?? '',
  });
  const [links, setLinks] = React.useState<string[]>(() => (profile.links?.length ? [...profile.links] : ['']));
  const [avatar, setAvatar] = React.useState<string | null>(profile.avatar ?? null);
  const [picturing, setPicturing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const input = React.useRef<HTMLInputElement>(null);
  const first = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { first.current?.focus(); }, []);
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving) onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [saving, onClose]);

  const set = (k: keyof typeof w) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setW({ ...w, [k]: k === 'name' ? nameTyped(e.target.value) : e.target.value });
  const picked = (file: File | undefined) => {
    if (!file) return;
    setPicturing(true); setProblem(null);
    void worksApi.setAvatar(file).then((next) => { setAvatar(next.avatar ?? null); onPicture(next); },
      (e) => setProblem(e instanceof Error ? e.message : String(e))).finally(() => setPicturing(false));
  };
  const unpicture = () => {
    setPicturing(true); setProblem(null);
    void worksApi.removeAvatar().then((next) => { setAvatar(null); onPicture(next); }, (e) => setProblem(e instanceof Error ? e.message : String(e))).finally(() => setPicturing(false));
  };
  const shownLinks = links.map((l) => l.trim()).filter(Boolean);
  const badLink = shownLinks.find((l) => !/^https?:\/\/\S+\.\S+/.test(l));
  const nameOk = /^(?=.{3,30}$)(?=[a-z0-9_]*[a-z])[a-z0-9]+(?:_[a-z0-9]+)*$/.test(w.name);
  const ready = nameOk && !badLink && w.displayName.trim().length <= 60 && w.bio.length <= 160;
  const save = () => {
    if (!ready || saving) return;
    setSaving(true); setProblem(null);
    void onSave({
      ...(w.name !== profile.name ? { name: w.name } : {}),
      displayName: w.displayName.trim() || profile.name, pronouns: w.pronouns.trim(), headline: w.headline.trim(), location: w.location.trim(), bio: w.bio.trim(),
      links: shownLinks.slice(0, MAX_LINKS),
    }).then(onClose, (e) => setProblem(e instanceof Error ? e.message : String(e))).finally(() => setSaving(false));
  };

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[rgba(0,0,0,0.45)] p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }} data-profile-settings="">
      <div role="dialog" aria-modal="true" aria-label={t('communityHome.settingsTitle')}
        className="flex max-h-[min(760px,92vh)] w-full max-w-[560px] flex-col overflow-hidden rounded-[14px] border border-[var(--border)] bg-[var(--bg-raised)] shadow-[0_24px_64px_rgba(0,0,0,0.45)]">
        <header className="flex items-center gap-3 border-b border-[var(--border)] px-5 py-3.5">
          <h2 className="flex-1 text-[16px] font-semibold text-[var(--text)]">{t('communityHome.settingsTitle')}</h2>
          <button type="button" onClick={onClose} disabled={saving} aria-label={t('works.close')} className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-field)] hover:text-[var(--text)]"><X size={18} aria-hidden /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {/* the picture: changed at once, as the profile's */}
          <section className="flex items-center gap-4">
            <span className="relative grid h-[84px] w-[84px] shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--bg-field)]">
              {avatar ? <img src={avatar} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : <MakerMark name={profile.name} size={84} />}
              {picturing ? <span className="absolute inset-0 grid place-items-center bg-black/45"><Loader2 size={20} className="animate-spin text-white" aria-hidden /></span> : null}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={picturing} onClick={() => input.current?.click()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border)] px-3 text-[13px] text-[var(--text)] hover:bg-[var(--bg-field)] disabled:opacity-50"><Camera size={14} aria-hidden />{t('communityHome.avatarChange')}</button>
                {avatar ? <button type="button" disabled={picturing} onClick={unpicture} className="h-8 rounded-full px-3 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-50">{t('communityHome.avatarRemove')}</button> : null}
              </div>
              <p className="mt-1.5 text-[12.5px] text-[var(--text-faint)]">{picturing ? t('communityHome.avatarBusy') : t('communityHome.avatarNote')}</p>
              <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { picked(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
            </div>
          </section>

          <h3 className="mb-3 mt-7 text-[13px] font-semibold text-[var(--text)]">{t('communityHome.sectionBasics')}</h3>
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

          <h3 className="mb-3 mt-7 text-[13px] font-semibold text-[var(--text)]">{t('communityHome.sectionAbout')}</h3>
          <label className="block"><span className={LABEL}>{t('communityHome.bio')}</span>
            <textarea value={w.bio} onChange={set('bio')} maxLength={160} rows={3} placeholder={t('communityHome.bioPlaceholder')}
              className={`${FIELD} h-auto resize-none py-2 leading-relaxed`} /></label>
          <p className="mt-1 text-right text-[12px] tabular-nums text-[var(--text-faint)]">{w.bio.length} / 160</p>

          <h3 className="mb-3 mt-5 text-[13px] font-semibold text-[var(--text)]">{t('communityHome.sectionLinks')}</h3>
          <div className="flex flex-col gap-2">
            {links.map((link, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className={`${FIELD} flex items-center gap-2`}><Link2 size={14} className="shrink-0 text-[var(--text-faint)]" aria-hidden />
                  <input value={link} onChange={(e) => setLinks((now) => now.map((l, j) => (j === i ? e.target.value : l)))} placeholder="https://" spellCheck={false} className="h-full min-w-0 flex-1 bg-transparent outline-none" /></span>
                <button type="button" onClick={() => setLinks((now) => (now.length > 1 ? now.filter((_, j) => j !== i) : ['']))} aria-label={t('communityHome.removeLink')}
                  className="rounded-md p-1.5 text-[var(--text-faint)] hover:bg-[var(--bg-field)] hover:text-[var(--text)]"><X size={15} aria-hidden /></button>
              </div>
            ))}
            {links.length < MAX_LINKS ? (
              <button type="button" onClick={() => setLinks((now) => [...now, ''])} className="inline-flex w-fit items-center gap-1.5 rounded-md px-1 py-1 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]"><Plus size={14} aria-hidden />{t('communityHome.addLink')}</button>
            ) : null}
            {badLink ? <p className="text-[12.5px] text-[var(--warn)]">{t('communityHome.linksNote')}</p> : null}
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
