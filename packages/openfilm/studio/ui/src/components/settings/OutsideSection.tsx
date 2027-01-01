/** Settings → MCP. An external agent can run the local command directly, or its host can start the MCP server. */
import React from 'react';
import { Check, ChevronRight, Copy, MessageSquare, ShieldCheck } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { api, type OutsideAgents } from '@/api';
import { McpMark } from '../McpMark';
import { inLanguage } from '../PluginWords';
import { SettingsButton, SettingsGroup, SettingsItem, settingsError } from './ui';
import styles from './settings.module.css';

type Method = 'command' | 'mcp';

function MethodPicker({ method, onChange, app }: { method: Method; onChange: (method: Method) => void; app: boolean }) {
  const t = useT();
  return (
    <fieldset>
      <legend className="text-[13.5px] leading-relaxed text-[var(--text-muted)]">
        {t('settings.outside.note')} {t(app ? 'settings.outside.noInstall' : 'settings.outside.needs')}
      </legend>
      <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] gap-3">
        {(['command', 'mcp'] as const).map((id) => (
          <label className={styles.outsideMethod} key={id}>
            {id === 'command' ? <MessageSquare size={21} strokeWidth={1.65} aria-hidden /> : <McpMark size={21} strokeWidth={1.65} />}
            <span className="min-w-0 flex-1">
              {t(id === 'command' ? 'settings.outside.shell' : 'settings.outside.mcp')}
              <small className="mt-0.5 block text-[12.5px] font-normal text-[var(--text-muted)]">
                {t(id === 'command' ? 'settings.outside.shellHint' : 'settings.outside.mcpHint')}
              </small>
            </span>
            <input type="radio" name="outside-method" value={id} checked={method === id} onChange={() => onChange(id)} />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

type Copy = { name: Method | 'example'; label: string; text: string };

/** Show exactly what will be sent to the other app. When automatic copying fails, leave it selected. */
function Step({ title, hint, copy }: { title: string; hint: string; copy?: Copy }) {
  const t = useT();
  const [state, setState] = React.useState<'idle' | 'copied' | 'failed'>('idle');
  const shown = React.useRef<HTMLPreElement>(null);
  React.useEffect(() => {
    if (state !== 'copied') return;
    const back = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(back);
  }, [state]);
  const copyText = async () => {
    if (!copy) return;
    try {
      await navigator.clipboard.writeText(copy.text);
      setState('copied');
    } catch {
      setState('failed');
      if (shown.current) window.getSelection()?.selectAllChildren(shown.current);
    }
  };
  return (
    <li className={styles.outsideStep}>
      <div className="flex min-h-6 flex-wrap items-center justify-between gap-2">
        <h3 className="text-[14px] font-medium leading-6">{title}</h3>
        {copy && (
          <SettingsButton variant={copy.name === 'example' ? 'default' : 'primary'} onClick={copyText} data-outside-copy={copy.name}>
            {state === 'copied' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
            <span aria-live="polite">{state === 'copied' ? t('settings.outside.copied') : copy.label}</span>
          </SettingsButton>
        )}
      </div>
      <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-muted)]">{hint}</p>
      {copy && (
        <pre ref={shown} data-outside-text={copy.name}
          className={`mt-2.5 select-text whitespace-pre-wrap rounded-[8px] bg-[var(--bg-field)] px-3.5 py-3 leading-relaxed [overflow-wrap:anywhere] ${copy.name === 'mcp' ? 'font-mono text-[12px]' : 'font-[inherit] text-[13px]'}`}>{copy.text}</pre>
      )}
      {state === 'failed' && <p role="alert" className={`mt-1 ${settingsError}`}>{t('settings.outside.select')}</p>}
    </li>
  );
}

export function OutsideSection() {
  const t = useT();
  const language = useLanguage();
  const [method, setMethod] = React.useState<Method>('command');
  const [it, setIt] = React.useState<OutsideAgents | 'failed' | null>(null);
  React.useEffect(() => {
    if (it === null) void api.outside().then(setIt, () => setIt('failed'));
  }, [it]);
  if (it === 'failed') return (
    <div className="flex items-center gap-3">
      <p role="alert" className={settingsError}>{t('settings.outside.failed')}</p>
      <SettingsButton onClick={() => setIt(null)}>{t('settings.outside.retry')}</SettingsButton>
    </div>
  );
  if (!it) return <p role="status" className="text-[13px] text-[var(--text-muted)]">{t('settings.outside.loading')}</p>;
  return (
    <div className="text-[var(--text)]">
      <MethodPicker method={method} onChange={setMethod} app={it.app} />
      <ol className={styles.outsideSteps} key={method}>
        {method === 'command' ? (
          <Step title={t('settings.outside.connect')} hint={t('settings.outside.send')}
            copy={{ name: method, label: t('settings.outside.copy'), text: t('settings.outside.prompt').replace('{command}', () => `\`${it.typed}\``) }} />
        ) : (
          <Step title={t('settings.outside.configure')} hint={t('settings.outside.configureHint')}
            copy={{ name: method, label: t('settings.outside.copyConfig'), text: JSON.stringify({ mcpServers: { openfilm: it.mcp } }, null, 2) }} />
        )}
        <Step title={t('settings.outside.tryIt')} hint={t(method === 'command' ? 'settings.outside.chat' : 'settings.outside.manual')}
          copy={{ name: 'example', label: t('settings.outside.copyExample'), text: t('settings.outside.example') }} />
        <Step title={t('settings.outside.preview')} hint={t('settings.outside.previewHint')} />
      </ol>
      <details data-outside-capabilities="" className="group border-t border-[var(--settings-line)]">
        <summary className="flex cursor-pointer list-none items-center gap-2 py-4 text-[13.5px] font-medium">
          <ChevronRight size={16} className="text-[var(--text-muted)] group-open:rotate-90" aria-hidden />
          {t('settings.outside.can')}
        </summary>
        <SettingsGroup footnote={t('settings.outside.yours')}>
          <SettingsItem title={t('settings.outside.project')} description={t('settings.outside.projectCan')} />
          {it.can.map((plugin) => (
            <SettingsItem key={plugin.id} title={inLanguage(plugin.title, language) ?? plugin.id}
              description={plugin.actions.map((title) => inLanguage(title, language)).join(t('settings.outside.sep'))} />
          ))}
        </SettingsGroup>
      </details>
      <p className="flex items-start gap-2 text-[12.5px] leading-5 text-[var(--text-muted)]">
        <ShieldCheck size={15} className="mt-0.5 shrink-0" aria-hidden />{t('settings.outside.trust')}
      </p>
    </div>
  );
}
