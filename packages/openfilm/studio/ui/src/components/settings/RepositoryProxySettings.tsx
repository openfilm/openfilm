import React from 'react';
import { Loader2 } from 'lucide-react';
import { useT } from '@/i18n';
import type { RepositoryProxy, StudioHost } from '@/lib/host';
import { SettingsButton, SettingsField, SettingsGroup, SettingsInset, SettingsItem, SettingsSegmented, SettingsStatus, settingsError } from './ui';

type Feedback = 'testing' | 'ok' | 'invalid' | 'failed' | 'saveFailed' | 'saved' | 'loadFailed';

function same(a: RepositoryProxy, b: RepositoryProxy) {
  return a.mode === 'manual' ? b.mode === 'manual' && a.url === b.url : a.mode === b.mode;
}

export function RepositoryProxySettings({ proxy }: { proxy: NonNullable<StudioHost['repositoryProxy']> }) {
  const t = useT();
  const hintId = React.useId();
  const statusId = React.useId();
  const [saved, setSaved] = React.useState<RepositoryProxy>();
  const [draft, setDraft] = React.useState<RepositoryProxy>();
  const [feedback, setFeedback] = React.useState<Feedback>();
  const [saving, setSaving] = React.useState(false);
  const [retry, setRetry] = React.useState(0);
  const revision = React.useRef(0);

  React.useEffect(() => {
    const start = ++revision.current;
    const stop = proxy.onChange(next => {
      // A live update wins over a slow initial read. Leave an address being edited in place.
      revision.current++;
      setSaved(next);
      setDraft(edit => edit && !same(edit, next) ? edit : undefined);
      setFeedback(undefined);
    });
    void proxy.get().then(
      next => { if (revision.current === start) setSaved(next); },
      () => { if (revision.current === start) setFeedback('loadFailed'); },
    );
    return () => { revision.current++; stop(); };
  }, [proxy, retry]);

  const value = draft ?? saved;
  const manual = value?.mode === 'manual';
  const empty = manual && !value.url.trim();
  const edit = (next?: RepositoryProxy) => {
    revision.current++;
    setDraft(next && saved && !same(next, saved) ? next : undefined);
    setFeedback(undefined);
  };

  const test = async () => {
    if (!value || empty || saving) return;
    const start = ++revision.current;
    setFeedback('testing');
    const result = await proxy.test(value).catch(() => 'failed' as const);
    if (revision.current === start) setFeedback(result);
  };

  const save = async () => {
    if (!draft || empty || saving) return;
    const start = ++revision.current;
    setSaving(true);
    setFeedback(undefined);
    try {
      const next = await proxy.set(draft);
      if (!next) { setFeedback('invalid'); return; }
      if (revision.current === start) setSaved(next);
      setDraft(undefined);
      setFeedback('saved');
    } catch {
      setFeedback('saveFailed');
    } finally {
      setSaving(false);
    }
  };

  const success = feedback === 'saved' || feedback === 'ok';
  return (
    <SettingsGroup title={t('settings.repositoryProxy.group')}>
      <form onSubmit={e => { e.preventDefault(); void save(); }}>
        <fieldset disabled={saving} className="min-w-0">
          <SettingsItem title={t('settings.repositoryProxy.downloads')} description={t('settings.repositoryProxy.scope')}
            control={value ? (
              <SettingsSegmented<RepositoryProxy['mode']>
                label={t('settings.repositoryProxy.group')} value={value.mode}
                options={(['system', 'direct', 'manual'] as const).map(mode => ({ value: mode, label: t(`settings.repositoryProxy.${mode}`) }))}
                onChange={mode => edit(mode === 'manual' ? { mode, url: saved?.mode === 'manual' ? saved.url : '' } : { mode })}
              />
            ) : feedback === 'loadFailed' ? (
              <SettingsButton onClick={() => { setFeedback(undefined); setRetry(n => n + 1); }}>{t('settings.account.retry')}</SettingsButton>
            ) : <Loader2 aria-hidden size={16} className="animate-spin text-[var(--text-muted)]" />}>
            {manual && (
              <SettingsInset>
                <label className="flex flex-col gap-1.5 text-[13.5px] text-[var(--text-muted)]">
                  {t('settings.repositoryProxy.address')}
                  <SettingsField value={value.url} autoComplete="off" spellCheck={false} placeholder="http://127.0.0.1:7890"
                    className="font-mono" aria-invalid={feedback === 'invalid'} aria-describedby={`${hintId} ${statusId}`}
                    onChange={e => edit({ mode: 'manual', url: e.target.value })} />
                </label>
                <p id={hintId} className="text-[13.5px] leading-relaxed text-[var(--text-muted)]">{t('settings.repositoryProxy.hint')}</p>
              </SettingsInset>
            )}
            <div className={`flex flex-wrap items-center gap-2 ${manual ? 'mt-3' : ''}`}>
              <div id={statusId} role="status" className="mr-auto text-[13.5px] text-[var(--text-muted)]">
                {success ? <SettingsStatus>{t(`settings.repositoryProxy.${feedback}`)}</SettingsStatus>
                  : feedback && feedback !== 'testing' ? <span className={settingsError}>{t(`settings.repositoryProxy.${feedback}`)}</span> : null}
              </div>
              {manual && <SettingsButton onClick={() => void test()} disabled={empty || feedback === 'testing'}>
                {feedback === 'testing' && <Loader2 aria-hidden size={14} className="animate-spin" />}
                {t(feedback === 'testing' ? 'settings.repositoryProxy.testing' : 'settings.repositoryProxy.test')}
              </SettingsButton>}
              {draft && <>
                <SettingsButton variant="quiet" onClick={() => edit()}>{t('settings.providers.cancel')}</SettingsButton>
                <SettingsButton type="submit" variant="primary" disabled={empty}>{t('settings.providers.save')}</SettingsButton>
              </>}
            </div>
          </SettingsItem>
        </fieldset>
      </form>
    </SettingsGroup>
  );
}
