/**
 * The app shown round: a scene over the whole window with one thing in its middle, a step after another, each shown
 * rather than told. Whatever is chosen is so at once, the colours and the way of working too, and can be changed where
 * it always is; nothing here has to be answered.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Loader2, Monitor, Moon, Sun } from 'lucide-react';
import { useLanguage, useT, type Language } from '@/i18n';
import { setAppMode, useAppMode, type AppMode } from '@/lib/app-mode';
import { firstTime, stepBy, stepsFor, type Step } from '@/lib/first-time';
import { studioHost } from '@/lib/host';
import { BrandLogo } from '../BrandLogo';
import { useThemeMode, type ThemeMode } from '../settings/theme';
import { Agents, usePicking } from './Agents';
import { Demo } from './Demo';
import { Media } from './Media';
import { SmallChat, SmallStudio } from './Small';
import css from './first.module.css';

const PAGES: Readonly<Record<Language, string>> = { en: '', 'zh-CN': 'zh/', ja: 'ja/', ko: 'ko/', es: 'es/' };
function Agree() {
  const t = useT();
  const at = `https://openfilm.dev/${PAGES[useLanguage()]}`;
  const link = (what: 'terms' | 'privacy') => <a key={what} href={`${at}${what}/`} target="_blank" rel="noreferrer">{t(`firstTime.${what}`)}</a>;
  return <small className={css.agree}>{t('firstTime.agree').split(/(\{terms\}|\{privacy\})/).map((part) => (part === '{terms}' ? link('terms') : part === '{privacy}' ? link('privacy') : part))}</small>;
}

const WAYS = [{ mode: 'chat', name: 'Chat', say: 'firstTime.wayChat', Small: SmallChat }, { mode: 'studio', name: 'Studio', say: 'firstTime.wayStudio', Small: SmallStudio }] as const;
const LOOKS: ReadonlyArray<{ look: ThemeMode; Icon: typeof Sun }> = [{ look: 'system', Icon: Monitor }, { look: 'light', Icon: Sun }, { look: 'dark', Icon: Moon }];
function Way({ mode, onNext }: { mode: AppMode; onNext: () => void }) {
  const t = useT();
  const [look, setLook] = useThemeMode();
  /* the arrows go through the colours while the keyboard is there, else through the two ways */
  const turn = (event: React.KeyboardEvent) => {
    const by = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    event.stopPropagation();
    const next = (LOOKS.findIndex((one) => one.look === look) + by + LOOKS.length) % LOOKS.length;
    setLook(LOOKS[next]!.look);
    event.currentTarget.querySelectorAll<HTMLElement>('button')[next]?.focus();
  };
  return <>
    <h1>{t('firstTime.way')}</h1>
    <p>{t('firstTime.waySay')}</p>
    <div role="radiogroup" aria-label={t('firstTime.way')} className={css.ways}>
      {WAYS.map(({ mode: one, name, say, Small }) => (
        <button key={one} type="button" role="radio" aria-checked={mode === one} tabIndex={mode === one ? 0 : -1} data-first-way={one} onClick={() => setAppMode(one)} onDoubleClick={onNext}>
          <Small /><b>{name}</b><span>{t(say)}</span>
        </button>
      ))}
    </div>
    <div role="radiogroup" aria-label={t('firstTime.looks')} className={css.looks} onKeyDown={turn}>
      {LOOKS.map(({ look: one, Icon }) => (
        <button key={one} type="button" role="radio" aria-checked={look === one} tabIndex={look === one ? 0 : -1} data-first-look={one} onClick={() => setLook(one)}><Icon size={14} strokeWidth={1.8} aria-hidden />{t(`firstTime.look_${one}`)}</button>
      ))}
    </div>
  </>;
}

export function Scene({ step }: { step: Step }) {
  const t = useT();
  const { mode, both } = useAppMode();
  const steps = stepsFor({ both, agents: Boolean(studioHost?.agents) });
  const at = steps.indexOf(step);
  const on = () => { const next = stepBy(steps, step, 1); if (next) firstTime.go(next); else firstTime.end(); };
  const back = () => { picking.stop(); if (picking.form) { picking.closeForm(); return; } const before = stepBy(steps, step, -1); if (before) firstTime.go(before); };
  /* one this app has nothing to ask at */
  React.useEffect(() => { if (at < 0) on(); }); // eslint-disable-line react-hooks/exhaustive-deps
  const picking = usePicking(on);

  /* the app under it is out of reach, for the pointer and for the keys. What comes up there meanwhile and takes the
     keyboard (the place to write) gives it back; what stands over the scene, a menu or a question, keeps it. Return goes
     on from wherever one is */
  const scene = React.useRef<HTMLDivElement>(null);
  const takeKeys = React.useCallback(() => scene.current?.querySelector<HTMLElement>('[data-first-go]')?.focus({ preventScroll: true }), []);
  React.useEffect(() => {
    const under = [...document.body.children].filter((one): one is HTMLElement => one instanceof HTMLElement && one !== scene.current && !one.inert);
    for (const one of under) one.inert = true;
    const taken = (event: FocusEvent) => { if (!(event.target as Element).closest('[role="dialog"], [role="menu"], [role="listbox"]')) takeKeys(); };
    document.addEventListener('focusin', taken);
    return () => { document.removeEventListener('focusin', taken); for (const one of under) one.inert = false; };
  }, [takeKeys]);
  React.useEffect(() => { takeKeys(); }, [step, picking.form, takeKeys]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    /* a menu or a question of its own, which stands over it, has its own keys */
    if (!event.currentTarget.contains(event.target as Node)) return;
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      if (picking.waiting) picking.stop(); else if (picking.form) picking.leaveForm(); else firstTime.end();
      return;
    }
    const by = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!by || (event.target as Element).closest('input, textarea, select, [role="listbox"]')) return;
    if (step === 'way') { event.preventDefault(); setAppMode(by > 0 ? 'studio' : 'chat'); }
    if (step === 'agent' && !picking.form) { event.preventDefault(); picking.move(by); }
  };

  const go = step === 'agent' ? picking.go : on;
  return createPortal(
    <div ref={scene} role="dialog" aria-modal="true" aria-label={t('firstTime.welcome')} tabIndex={-1} className={css.scene} data-first={step} onKeyDown={onKeyDown}>
      <div className={css.drag} />
      <section key={step} className={css.step}>
        <div>
          {step === 'welcome' ? <>
            <span className={css.brand}><BrandLogo size={38} /></span>
            <h1>{t('firstTime.welcome')}</h1>
            <p>{t('firstTime.welcomeSay')}</p>
            <Demo />
            <button type="button" className={`${css.main} ${css.large}`} data-first-go="" onClick={on}>{t('firstTime.begin')}</button>
            <Agree />
          </> : step === 'way' ? <Way mode={mode} onNext={on} /> : step === 'agent' ? <Agents {...picking} /> : <Media />}
        </div>
      </section>
      <footer className={css.foot}>
        <span>{at > 0 ? <button type="button" className={css.quiet} data-first-back="" onClick={back}>{t('firstTime.back')}</button> : null}</span>
        <span role="img" aria-label={t('firstTime.stepOf').replace('{n}', String(at + 1)).replace('{all}', String(steps.length))} className={css.dots}>
          {steps.map((one) => <i key={one} data-on={one === step || undefined} />)}
        </span>
        <span>
          {step === 'agent' ? picking.waiting
            ? <button type="button" className={css.quiet} data-first-stop="" onClick={picking.stop}>{t('firstTime.cancel')}</button>
            : <button type="button" className={css.quiet} data-first-later="" onClick={() => { picking.closeForm(); on(); }}>{t('firstTime.later')}</button> : null}
          {step === 'welcome' || (step === 'agent' && picking.form) ? null : (
            <button type="button" className={css.main} data-first-go="" disabled={Boolean(picking.waiting)} onClick={go}>
              {step === 'agent' && picking.waiting ? <><Loader2 size={14} className={css.spin} aria-hidden />{t('firstTime.waiting')}</>
                : step === 'media' ? t('firstTime.end') : <>{t('firstTime.next')}<ChevronRight size={14} aria-hidden /></>}
            </button>
          )}
        </span>
      </footer>
    </div>,
    document.body,
  );
}
