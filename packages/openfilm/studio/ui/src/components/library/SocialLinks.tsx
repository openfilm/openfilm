/**
 * A maker's accounts elsewhere, as a profile shows them: a row of the platforms' own marks under who they are (as
 * Dribbble's and Linktree's pages do), each saying where it goes when pointed at (the platform and the name there).
 *
 * Pressed, a page elsewhere is not opened at once, as Discord, 知乎 and 哔哩哔哩 do with a link out: a window says the
 * person is leaving OpenFilm for a site it does not answer for, shows the whole address (its site in bold), and goes
 * on to the browser only when asked; "open links to this site directly" keeps the site, and its links open at once
 * from then on (on this computer). WeChat's and 视频号's ids have no page: pressed, a small card shows the id with the
 * way to copy it.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Copy, ExternalLink, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { contactId, linkWords, platformName, type SocialPlatform } from '@/lib/social-links';
import { Tooltip } from '../Tooltip';
import { SocialLogo } from '../SocialLogo';
import styles from './SocialLinks.module.css';

const TRUSTED_KEY = 'openfilm.trustedSites';
const trustedSites = (): string[] => { try { return JSON.parse(localStorage.getItem(TRUSTED_KEY) ?? '[]') as string[]; } catch { return []; } };
const hostOf = (href: string) => { try { return new URL(href).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
const open = (href: string) => { window.open(href.replace(/#reel$/i, ''), '_blank', 'noopener,noreferrer'); };

/** A platform's mark: its colour, its sign in white, in a rounded square. */
export function SocialMark({ platform, size = 18 }: { platform: SocialPlatform; size?: number }) {
  const mark = platform.mark;
  const glyph = Math.round(size * 0.6);
  /* TikTok's and Douyin's note: cyan up and left, red down and right, white over them, as their icons draw it */
  const edge = Math.max(0.5, size * 0.03);
  const logo = 'logo' in mark ? (platform.glitch ? (
    <span className={styles.glitch} style={{ width: glyph, height: glyph }}>
      <span style={{ color: '#25f4ee', transform: `translate(${-edge}px, ${-edge}px)` }}><SocialLogo platform={mark.logo} size={glyph} /></span>
      <span style={{ color: '#fe2c55', transform: `translate(${edge}px, ${edge}px)` }}><SocialLogo platform={mark.logo} size={glyph} /></span>
      <span><SocialLogo platform={mark.logo} size={glyph} /></span>
    </span>
  ) : <SocialLogo platform={mark.logo} size={glyph} />) : React.createElement(mark, { size: Math.round(size * 0.62), strokeWidth: 2.1 });
  return (
    <span className={styles.mark} style={{ width: size, height: size, background: platform.color, color: platform.ink ?? '#fff' }} aria-hidden>{logo}</span>
  );
}

/** Going to a page elsewhere: at once to a site the person trusts, else through the window that says so. */
export function useLeave(): { visit: (href: string) => void; dialog: React.ReactNode } {
  const [leaving, setLeaving] = React.useState<string | null>(null);
  const visit = (href: string) => { if (trustedSites().includes(hostOf(href))) open(href); else setLeaving(href); };
  return { visit, dialog: leaving ? <LeaveDialog href={leaving} onClose={() => setLeaving(null)} /> : null };
}

/** "You are leaving OpenFilm": the address whole, its site in bold, and whether to trust the site from now on. */
function LeaveDialog({ href, onClose }: { href: string; onClose: () => void }) {
  const t = useT();
  const [trust, setTrust] = React.useState(false);
  const host = hostOf(href);
  const shown = href.replace(/#reel$/i, '');
  const at = shown.toLowerCase().indexOf(host);
  const go = React.useCallback(() => {
    if (trust && host) { try { localStorage.setItem(TRUSTED_KEY, JSON.stringify([...new Set([...trustedSites(), host])].slice(-100))); } catch { /* this time only */ } }
    open(href);
    onClose();
  }, [trust, host, href, onClose]);
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); go(); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose, go]);
  return createPortal(
    <div className={styles.back} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={t('communityHome.leaveTitle')} className={styles.leave} data-leave-dialog={host}>
        <header>
          <h2>{t('communityHome.leaveTitle')}</h2>
          <button type="button" onClick={onClose} aria-label={t('works.close')}><X size={18} aria-hidden /></button>
        </header>
        <p>{t('communityHome.leaveNote')}</p>
        <div className={styles.address} title={shown}>
          {at >= 0 ? <>{shown.slice(0, at)}<b>{shown.slice(at, at + host.length)}</b>{shown.slice(at + host.length)}</> : shown}
        </div>
        <label className={styles.trust}>
          <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
          <span>{t('communityHome.leaveTrust').replace('{site}', host)}</span>
        </label>
        <footer>
          <button type="button" className={styles.quiet} onClick={onClose}>{t('communityHome.cancel')}</button>
          <button type="button" className={styles.go} onClick={go} autoFocus data-leave-go=""><ExternalLink size={15} aria-hidden />{t('communityHome.leaveGo')}</button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** An id with no page (WeChat's, 视频号's): a small card under its mark, the id and the way to copy it. */
function ContactCard({ platform, id, at, onCopied, onClose }: { platform: SocialPlatform; id: string; at: DOMRect; onCopied: (said: string) => void; onClose: () => void }) {
  const t = useT();
  const language = useLanguage();
  const box = React.useRef<HTMLDivElement>(null);
  const name = platformName(platform, language);
  React.useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', key, true); };
  }, [onClose]);
  const left = Math.min(Math.max(12, at.left + at.width / 2 - 130), window.innerWidth - 272);
  return createPortal(
    <div ref={box} role="dialog" aria-label={name} className={styles.contact} style={{ left, top: at.bottom + 8 }} data-contact-card={platform.id}>
      <div className={styles.contactHead}><SocialMark platform={platform} size={22} /><span>{t(`communityHome.socialId_${platform.id}`)}</span></div>
      <div className={styles.contactId}>{id}</div>
      <button type="button" className={styles.go} onClick={() => { void navigator.clipboard.writeText(id).then(() => { onCopied(t('communityHome.contactCopied').replace('{name}', name).replace('{id}', id)); onClose(); }, () => {}); }}>
        <Copy size={14} aria-hidden />{t('communityHome.copyId')}
      </button>
    </div>,
    document.body,
  );
}

/** The row of marks on a profile (see above). `onSaid`: an id copied, for the page's toast. */
export function SocialIcons({ links, onSaid }: { links: ReadonlyArray<{ href: string; platform: SocialPlatform }>; onSaid: (said: string) => void }) {
  const language = useLanguage();
  const { visit, dialog } = useLeave();
  const [contact, setContact] = React.useState<{ platform: SocialPlatform; id: string; at: DOMRect } | null>(null);
  if (!links.length) return null;
  return (
    <>
      <ul className={styles.icons} data-creator-socials="">
        {links.map(({ href, platform }) => {
          const id = contactId(href);
          const tip = `${platformName(platform, language)} · ${id ?? linkWords(href)}`;
          return (
            <li key={href}>
              <Tooltip label={tip} side="bottom">
                <button type="button" className={styles.icon} aria-label={tip} data-social={platform.id}
                  onClick={(e) => { if (id) setContact({ platform, id, at: e.currentTarget.getBoundingClientRect() }); else visit(href); }}>
                  <SocialMark platform={platform} size={30} />
                </button>
              </Tooltip>
            </li>
          );
        })}
      </ul>
      {dialog}
      {contact ? <ContactCard {...contact} onCopied={onSaid} onClose={() => setContact(null)} /> : null}
    </>
  );
}
