import * as React from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, ArrowUpRight, Loader2 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { setAppMode, useAppMode, type AppMode } from '@/lib/app-mode';
import { firstTime, type Step } from '@/lib/first-time';
import { studioHost, type HostAgent } from '@/lib/host';
import { BrandLogo } from '../BrandLogo';
import { Tooltip } from '../Tooltip';
import { AgentMark, useHostAgents } from '../settings/AgentsSection';
import { KeyForm, usePicking } from './Agents';
import { useSeason } from './season';
import { SeasonPage } from './SeasonPage';
import { WorkspacePreview } from './Small';
import css from './first.module.css';

function Back({ onClick }: { onClick: () => void }) {
  const t = useT();
  return <button type="button" className={css.back} data-first-back="" onClick={onClick}>
    <ArrowLeft size={16} strokeWidth={1.6} aria-hidden />{t('firstTime.back')}
  </button>;
}

function Next({ children, disabled, external, loading, onClick }: {
  children: React.ReactNode; disabled?: boolean; external?: boolean; loading?: string; onClick: () => void;
}) {
  const Icon = external ? ArrowUpRight : ArrowRight;
  return <button type="button" className={css.main} data-first-go="" disabled={disabled} onClick={onClick} aria-label={loading}>
    {loading ? <Loader2 className={css.spin} size={16} aria-hidden /> : <>{children}<Icon size={16} strokeWidth={1.7} aria-hidden /></>}
  </button>;
}

const directions: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 };

function Assistant({ agents, next }: { agents: HostAgent[] | null; next: () => void }) {
  const t = useT();
  const picking = usePicking(agents, next);
  const { form, waiting, selected, rows, pick, picked, looking, stop, closeForm, error, action, go, disabled } = picking;
  const panel = React.useRef<HTMLDivElement>(null);
  const grid = React.useRef<HTMLDivElement>(null);
  const back = () => {
    if (waiting) stop();
    else if (form) closeForm();
    else firstTime.go('welcome');
  };

  React.useLayoutEffect(() => {
    const selector = form ? '[data-first-form] input' : waiting ? '[data-first-stop]' : '[data-first-go]:enabled';
    const focus = panel.current!.querySelector<HTMLElement>(selector) ?? panel.current!.querySelector<HTMLElement>('[data-first-agent][tabindex="0"]');
    focus?.focus({ preventScroll: true });
  }, [form, waiting]);

  React.useLayoutEffect(() => {
    const group = grid.current;
    if (!group) return;
    const button = group.querySelector<HTMLElement>('[aria-checked=true]');
    if (group.contains(document.activeElement)) button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'nearest' });
  }, [picked, form]);

  const keys = (event: React.KeyboardEvent) => {
    if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
    if (event.key === 'Escape') { event.preventDefault(); back(); return; }
    if (form || waiting) return;
    const target = event.target as Element;
    if (event.key === 'Enter' && target.closest('[data-first-agent]')) {
      event.preventDefault();
      if (!disabled && !event.repeat) go();
      return;
    }
    const by = directions[event.key];
    if (!by) return;
    event.preventDefault();
    const first = grid.current!.firstElementChild as HTMLElement;
    const columns = Array.from(grid.current!.children).filter(button => (button as HTMLElement).offsetTop === first.offsetTop).length;
    picking.move(by * (event.key === 'ArrowUp' || event.key === 'ArrowDown' ? columns : 1));
  };

  return <div className={css.content} ref={panel} onKeyDown={keys}>
    {form ? <section className={css.keyPage}>
      <h1>{t('firstTime.ownKey')}</h1>
      <p>{t('firstTime.agent_key')}</p>
      <KeyForm {...picking} />
    </section> : <section className={css.choose}>
      <h1>{t('firstTime.agent')}</h1>
      <div ref={grid} className={css.marks} role="radiogroup" aria-label={t('firstTime.agent')}>
        {rows.map(({ id, name, status }) => (
          <Tooltip key={id} label={name}>
            <button type="button" data-first-agent={id} role="radio" aria-label={name}
              data-status={status} aria-checked={!looking && id === picked} tabIndex={id === picked ? 0 : -1}
              disabled={!!waiting} onClick={() => pick(id)}>
              {id === 'openfilm' ? <BrandLogo size={27} /> : <AgentMark id={id} size={27} />}
            </button>
          </Tooltip>
        ))}
      </div>
      <div className={css.identity} aria-live="polite" aria-atomic="true">
        {!looking && <h2>{selected.name}</h2>}
        {looking ? <p>{t('firstTime.looking')}</p> : error ? <p role="alert">{error}</p>
          : <p>{waiting ? t(waiting === 'openfilm' ? 'firstTime.waitBrowser' : 'firstTime.waitWindow') : selected.say}</p>}
      </div>
    </section>}
    <footer className={css.foot}>
      {waiting ? <>
        <span role="status" className={css.wait}><Loader2 className={css.spin} size={15} aria-hidden />{t('firstTime.waiting')}</span>
        <button type="button" className={css.quiet} data-first-stop="" onClick={stop}>{t('firstTime.cancel')}</button>
      </> : <>
        <Back onClick={back} />
        {!form && <>
          <button type="button" className={css.quiet} data-first-later="" onClick={next}>{t('firstTime.later')}</button>
          <Next onClick={go} disabled={disabled} loading={looking ? t('firstTime.looking') : undefined} external={selected.next === 'install'}>{action}</Next>
        </>}
      </>}
    </footer>
  </div>;
}

function Workspace({ mode, back }: { mode: AppMode; back: () => void }) {
  const t = useT();
  const [preview, setPreview] = React.useState(mode);
  const finish = () => { setAppMode(preview); firstTime.end(); };
  const keys = (event: React.KeyboardEvent) => {
    if (event.defaultPrevented) return;
    const target = event.target as Element;
    if (event.key === 'Enter' && target.closest('[data-first-way]')) {
      event.preventDefault();
      if (!event.repeat) finish();
    } else if (directions[event.key]) {
      event.preventDefault();
      const other = preview === 'chat' ? 'studio' : 'chat';
      setPreview(other);
      if (target.closest('[data-first-way]')) event.currentTarget.querySelector<HTMLElement>('[data-first-way=' + other + ']')?.focus();
    }
  };
  return <div className={css.content} onKeyDown={keys}>
    <section className={css.workspace}>
      <h1>{t('firstTime.way')}</h1>
      <div className={css.preview}>
        <WorkspacePreview mode={preview} />
      </div>
      <div className={css.modes} role="radiogroup" aria-label={t('firstTime.way')}>
        {(['chat', 'studio'] as const).map(one =>
          <button key={one} type="button" role="radio" data-first-way={one} aria-checked={preview === one}
            tabIndex={preview === one ? 0 : -1} onClick={() => setPreview(one)}>{one === 'chat' ? 'Chat' : 'Studio'}</button>)}
      </div>
      <p aria-live="polite">{t(preview === 'chat' ? 'firstTime.wayChat' : 'firstTime.wayStudio')}</p>
    </section>
    <footer className={css.foot}><Back onClick={back} /><Next onClick={finish}>{t('firstTime.enter')}</Next></footer>
  </div>;
}

export function Scene({ step, scene, leaving }: {
  step: Step; scene: React.RefObject<HTMLDivElement | null>; leaving: boolean;
}) {
  const t = useT();
  const { mode, both } = useAppMode();
  const language = useLanguage();
  const season = useSeason();
  const [visiting, setVisiting] = React.useState(false);
  const visit = visiting && step === 'welcome' ? season : null;
  const hasAgents = Boolean(studioHost?.agents);
  // Subscribe on the cover and keep the same live results through forward and back navigation.
  const agents = useHostAgents();
  const workspace = () => both ? firstTime.go('way') : firstTime.end();
  const begin = () => hasAgents ? firstTime.go('agent') : workspace();
  const previous = () => firstTime.go(hasAgents ? 'agent' : 'welcome');
  React.useEffect(() => {
    if (step === 'agent' && !hasAgents) workspace();
    if (step === 'way' && !both) firstTime.end();
  }, [step, hasAgents, both]);
  const inSeason = Boolean(visit);
  React.useEffect(() => { if (!inSeason) setVisiting(false); }, [inSeason]);

  React.useLayoutEffect(() => {
    const host = scene.current!;
    const under = [...document.body.children].filter((one): one is HTMLElement => one instanceof HTMLElement && one !== host && !one.inert);
    for (const one of under) one.inert = true;
    const taken = (event: FocusEvent) => {
      if ((event.target as Element).closest('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      host.querySelector<HTMLElement>('[data-season-day][aria-pressed="true"], [data-first-go]:enabled, [data-first-stop], [data-first-form] input, [data-first-later]')?.focus({ preventScroll: true });
    };
    document.addEventListener('focusin', taken);
    return () => {
      document.removeEventListener('focusin', taken);
      for (const one of under) one.inert = false;
      document.querySelector<HTMLElement>('[data-home-composer] [data-prompt-editor]')?.focus({ preventScroll: true });
    };
  }, []);
  const wasVisiting = React.useRef(false);
  React.useLayoutEffect(() => {
    const host = scene.current!;
    const opener = wasVisiting.current ? host.querySelector<HTMLElement>('[data-first-season]') : null;
    wasVisiting.current = inSeason;
    if (!inSeason) (opener ?? host.querySelector<HTMLElement>('[data-first-go]:enabled'))?.focus({ preventScroll: true });
  }, [step, inSeason]);

  const keys = (event: React.KeyboardEvent) => {
    if (!event.currentTarget.contains(event.target as Node)) return;
    event.stopPropagation();
    if (event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (visit) setVisiting(false);
      else if (step === 'way') previous();
      else if (step === 'welcome') firstTime.end();
    } else if (!visit && step === 'welcome' && event.key === 'ArrowRight') {
      event.preventDefault();
      begin();
    }
  };

  const title = visit?.label ?? t(step === 'welcome' ? 'firstTime.welcome' : step === 'agent' ? 'firstTime.agent' : 'firstTime.way');
  /* The strip for dragging sits outside the no-drag dialog and any scrolling content. */
  return createPortal(
    <div ref={scene} className={css.scene}>
      <div className={css.sheet} inert={leaving}>
        <div role="dialog" aria-modal="true" aria-label={title} className={css.dialog} data-first={step} onKeyDown={keys}>
          {visit ? <SeasonPage season={visit} onBack={() => setVisiting(false)} />
            : step === 'welcome' ? <section className={css.cover} lang={language}>
              <div className={css.intro} data-first-hello="">
                <h1 aria-label={t('firstTime.welcome')}>
                  <span aria-hidden><BrandLogo size={43} /></span>OpenFilm
                </h1>
                <p>{t('firstTime.welcomeSay')}</p>
              </div>
              <footer className={css.foot}>
                {season && <button type="button" className={css.season} data-first-season="" onClick={() => setVisiting(true)}>
                  <season.Flower />{season.label}
                </button>}
                <Next onClick={begin}>{t('firstTime.begin')}</Next>
              </footer>
            </section>
            : step === 'agent' ? <Assistant agents={agents} next={workspace} />
            : <Workspace mode={mode} back={previous} />}
        </div>
      </div>
      <div data-titlebar="" data-first-drag="" className={css.drag} aria-hidden />
    </div>,
    document.body,
  );
}
