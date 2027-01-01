import { useEffect, useRef, useState } from 'react';
import { Monitor, Smartphone, X } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { linkLabels } from './i18n/screening-link';
import { attachPlayer } from './screening-player.mjs';
import { theater } from './screening-theater';
import { viewWords } from './i18n/screening';
import { festivalModal } from './dialog';
import { currentOwner } from './festival-client';
import { screeningFormat } from './screening-export';
import art from './PrivateScreening.module.css';

const stage = theater();

/** Use the public page's markup without its receiver script. Only Play requests a private preview.
 * The account-bound request carries no dedication, password, or eventual screening token. */
export function ScreeningPreview({ owner, video, to, note, en, locked, close }: {
  owner: string; video: string; to: string; note: string; en: boolean; locked: boolean; close: () => void;
}) {
  const [mobile, setMobile] = useState(false);
  const format = linkLabels[useLanguage()];
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const escapePreview = useRef<(() => boolean) | null>(null);
  const label = en ? 'Recipient preview' : '收件页预览';
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => { pending.current?.abort(); node.close(); };
  }, []);
  function show(doc: Document) {
    const locale = en ? 'en' : 'zh-CN', text = viewWords[locale];
    const element = (id: string) => doc.getElementById(id)!;
    if (!doc.getElementById('gift')) return;
    doc.documentElement.lang = locale;
    doc.title = text.title;
    element('kind').textContent = text.kind;
    element('recipient').textContent = to ? text.to + to : text.anyone;
    element('message').textContent = note;
    element('play').textContent = text.play;
    element('closing').textContent = element('premiere').textContent = text.premiere;
    element('hint').textContent = locked ? text.passwordHint : text.hint;
    element('makeLabel').textContent = element('makeAnotherLabel').textContent = text.make;
    element('finale').textContent = text.finale;
    element('replayLabel').textContent = text.replay;
    element('backLabel').textContent = text.back;
    element('wait').hidden = true;
    element('gift').hidden = false;
    element('recipient').classList.toggle('long', Array.from(to).length > 10);
    const message = element('message'), more = element('readNote');
    const expand = (open: boolean) => {
      message.classList.toggle('full', open);
      more.setAttribute('aria-expanded', String(open));
      more.textContent = open ? text.less : text.more;
      more.hidden = !open && message.scrollHeight <= message.clientHeight + 1;
    };
    expand(false);
    more.onclick = () => expand(!message.classList.contains('full'));
    doc.defaultView?.addEventListener('resize', () => { if (!message.classList.contains('full')) expand(false); });
    const film = element('film') as HTMLVideoElement;
    const play = element('play') as HTMLButtonElement;
    const back = element('backCover'), source = element('source'), room = element('room'), end = element('end');
    const controls = attachPlayer(doc);
    const stop = () => {
      controls.leave();
      pending.current?.abort();
      pending.current = null;
      film.hidden = end.hidden = true;
      film.pause();
      film.removeAttribute('src');
      film.load();
      room.classList.remove('showing', 'portrait', 'square');
      element('screen').inert = false;
      play.disabled = false;
    };
    const cover = () => {
      if (back.hidden) return false;
      stop();
      source.hidden = back.hidden = true;
      play.textContent = text.play;
      play.focus();
      return true;
    };
    back.onclick = cover;
    const fullscreen = () => !!(doc.fullscreenElement || document.fullscreenElement ||
      ('webkitFullscreenElement' in doc && doc.webkitFullscreenElement) ||
      ('webkitDisplayingFullscreen' in film && film.webkitDisplayingFullscreen));
    // The iframe and the preview's size buttons receive Escape in different documents.
    escapePreview.current = () => fullscreen() || cover();
    doc.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || fullscreen()) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !cover()) close();
    });
    const fail = (reason: string) => {
      stop();
      play.textContent = text.retry;
      source.hidden = false;
      source.textContent = reason;
    };
    play.onclick = async () => {
      if (play.disabled) return;
      const controller = pending.current = new AbortController();
      const active = () => pending.current === controller && !controller.signal.aborted;
      back.hidden = false;
      play.disabled = true;
      source.hidden = true;
      play.textContent = text.loading;
      try {
        if (currentOwner() !== owner) throw new Error('Account changed');
        const { type, size } = screeningFormat(video);
        const response = await fetch('/api/festival/screenings/preview', {
          method: 'POST', cache: 'no-store', redirect: 'error', signal: controller.signal,
          headers: { 'x-openfilm-account': owner, 'content-type': 'application/json' },
          body: JSON.stringify({ video }),
        });
        // The player requests ranges from Studio. Never download an entire film into the renderer.
        if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/json') {
          await response.body?.cancel();
          throw new Error('Invalid preview');
        }
        const clip = await response.json();
        if (currentOwner() !== owner || clip?.size !== size || clip.type !== type ||
            typeof clip.url !== 'string' || !/^\/api\/festival\/screenings\/preview\/[A-Za-z0-9_-]{43}$/.test(clip.url))
          throw new Error('Preview unavailable');
        if (!active()) return;
        const reveal = () => {
          if (!active() || film.hidden) return;
          element('screen').inert = true;
          room.classList.add('showing');
          controls.enter();
          film.focus({preventScroll:true});
        };
        film.onloadedmetadata = () => {
          if (!active()) return;
          const ratio = film.videoWidth / film.videoHeight;
          room.classList.toggle('portrait', ratio < .85);
          room.classList.toggle('square', ratio >= .85 && ratio < 1.35);
        };
        film.onplaying = reveal;
        film.oncanplay = () => { if (film.paused) reveal(); };
        film.onended = () => {
          if (!active()) return;
          controls.leave();
          end.hidden = false;
          element('replay').focus({ preventScroll:true });
        };
        film.onerror = () => { if (active()) fail(text.failed); };
        element('replay').onclick = () => {
          if (!active() || end.hidden) return;
          end.hidden = true;
          film.currentTime = 0;
          void film.play().catch(reveal);
        };
        film.src = clip.url;
        film.hidden = false;
        void film.play().catch(reveal);
      } catch {
        if (active()) fail(text.network);
      }
    };
  }
  return <dialog {...festivalModal} ref={dialog} aria-label={label} className={art.preview} data-mobile={mobile}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!escapePreview.current?.()) close(); }}>
    <div><span>{label} · {locked ? (en ? 'After unlock' : '解锁后') : (en ? 'Private' : '仅自己可见')}</span>
      <div className={art.sizes}>
        <button type="button" title={format.desktop} aria-label={format.desktop} aria-pressed={!mobile}
          onClick={() => setMobile(false)}><Monitor size={16}/></button>
        <button type="button" title={format.mobile} aria-label={format.mobile} aria-pressed={mobile}
          onClick={() => setMobile(true)}><Smartphone size={16}/></button>
      </div>
      <button type="button" aria-label={en ? 'Close preview' : '关闭预览'} onClick={close}><X size={18}/></button></div>
    <iframe title={label} sandbox="allow-same-origin" allowFullScreen referrerPolicy="no-referrer" srcDoc={stage}
      onLoad={event => { const doc = event.currentTarget.contentDocument; if (doc) show(doc); }}/>
  </dialog>;
}
