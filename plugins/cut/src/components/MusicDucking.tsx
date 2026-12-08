import React from 'react';
import { createPortal } from 'react-dom';
import { DUCK_LEVELS, type DuckLevel, type planMusicDucking } from '../lib/music-ducking';
import { Card, CardButton } from 'openfilm/studio/ui';
import { useT } from 'openfilm/studio/react';

type Plan = NonNullable<ReturnType<typeof planMusicDucking>>;

export function MusicDucking({ build, apply }: {
  build(level: DuckLevel): Plan | null; apply(plan: Plan): Promise<string | null>;
}) {
  const t = useT();
  const [level, setLevel] = React.useState<DuckLevel>(10);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [opener, setOpener] = React.useState<HTMLButtonElement | null>(null);
  const [session, setSession] = React.useState<{ build: typeof build; apply: typeof apply } | null>(null);
  const [applied, setApplied] = React.useState(false);
  const active = React.useRef(false);
  const dialogue = React.useRef<HTMLDialogElement>(null);
  const plan = (session?.build ?? build)(level);
  const title = t('plugin.cut.musicDucking.title');
  const close = () => {
    dialogue.current?.close();
    setSession(null);
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  };
  React.useLayoutEffect(() => {
    if (!opener || !session) return;
    const dialog = dialogue.current;
    dialog?.showModal();
    dialog?.querySelector<HTMLSelectElement>('select')?.focus({ preventScroll: true });
    return () => dialog?.close();
  }, [opener, session]);
  const confirm = async () => {
    if (!plan || !session || active.current) return;
    active.current = true;
    setPending(true);
    try {
      const reason = await session.apply(plan);
      if (reason) { setError(reason); return; }
      setApplied(true);
      close();
    } catch {
      setError(t('plugin.cut.musicDucking.verifyFailed'));
    } finally { active.current = false; setPending(false); }
  };
  const time = (ms: number) => (ms / 1000).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return <>
    <button type="button" data-music-duck="" aria-disabled={!plan || Boolean(session)} onClick={event => {
      if (!plan || session) return;
      setError(null); setApplied(false);
      setOpener(event.currentTarget); setSession({ build, apply });
    }} className="mt-1.5 rounded-md bg-[var(--bg-field)] px-2 py-1 text-left text-xs text-[var(--text)] focus-visible:outline aria-disabled:opacity-50">
      {title}
    </button>
    <p className="mt-1 text-[11px] text-[var(--text-muted)]" role={applied ? 'status' : undefined}>{applied
      ? t('plugin.cut.musicDucking.applied')
      : plan ? t('plugin.cut.musicDucking.readyHint')
        : t('plugin.cut.musicDucking.needsClips')}</p>
    {session && opener ? createPortal(<dialog ref={dialogue} aria-label={title} data-music-duck-review="" data-film-selection-tool=""
      onCancel={event => { event.preventDefault(); if (!active.current) close(); }}
      className="m-auto max-h-[86vh] w-[min(540px,94vw)] overflow-auto border-0 bg-transparent p-0 text-[var(--text)] backdrop:bg-black/60">
      <Card title={title} onClose={pending ? undefined : close}>
        <p className="mt-2 text-xs text-[var(--text-muted)]">{t('plugin.cut.musicDucking.description')}</p>
        <label className="mt-3 flex items-center gap-2 text-sm">{t('plugin.cut.musicDucking.reduction')}
          <select data-music-duck-level="" value={level} disabled={pending}
            className="rounded bg-[var(--bg-field)] px-2 py-1"
            onChange={event => { const db = Number(event.target.value) as DuckLevel; if (DUCK_LEVELS.includes(db)) setLevel(db); }}>
            {DUCK_LEVELS.map(db => <option value={db} key={db}>−{db} dB</option>)}
          </select>
        </label>
        <div className="mt-2 text-xs text-[var(--text-muted)]" data-music-duck-summary="">
          {plan ? t('plugin.cut.musicDucking.summary')
            .replace('{voices}', String(plan.voiceCount))
            .replace('{windows}', String(plan.windows.length)) : null}
        </div>
        <ol className="mt-2 max-h-40 space-y-1 overflow-auto rounded bg-[var(--bg-field)] p-2 text-xs tabular-nums"
          aria-label={t('plugin.cut.musicDucking.reductionsList')}>
          {plan?.windows.map(w => <li key={w.start} data-music-duck-window={w.speechStart}>
            {time(w.speechStart)}–{time(w.speechEnd)} s · {t('plugin.cut.musicDucking.withFades')}
          </li>)}
        </ol>
        {error ? <p role="alert" className="mt-2 text-xs text-[var(--warn)]">{error}</p> : null}
        <div className="mt-3 flex justify-end gap-2">
          <CardButton disabled={pending} onClick={close}>{t('plugin.cut.musicDucking.cancel')}</CardButton>
          <CardButton disabled={!plan || pending} data-music-duck-apply="" onClick={() => void confirm()}>
            {pending ? t('plugin.cut.musicDucking.checking') : t('plugin.cut.musicDucking.apply')}
          </CardButton>
        </div>
      </Card>
    </dialog>, document.body) : null}
  </>;
}
