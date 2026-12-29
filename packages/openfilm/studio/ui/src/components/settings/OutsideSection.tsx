/**
 * Settings → MCP and command line: OpenFilm worked in by an agent outside it. What this is, how one is connected (a
 * sentence to send an agent that runs commands, a config for an app that only takes MCP), and what it can do, read from
 * the plugins on, so it is never behind them.
 */
import React from 'react';
import { Check, Copy } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { api, type OutsideAgents } from '@/api';
import { inLanguage } from '../PluginWords';
import { SettingsButton, SettingsGroup, SettingsItem, SettingsPage, settingsError } from './ui';

/** What is copied, shown whole under its row, and the button that copies it. */
function CopyRow({ name, title, hint, text, code = false }: { name: string; title: string; hint: string; text: string; code?: boolean }) {
  const t = useT();
  const [state, setState] = React.useState<'idle' | 'copied' | 'failed'>('idle');
  const shown = React.useRef<HTMLPreElement>(null);
  React.useEffect(() => {
    if (state !== 'copied') return undefined;
    const back = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(back);
  }, [state]);
  const copy = () => void navigator.clipboard.writeText(text).then(() => setState('copied'), () => {
    /* a page that may not copy: selected, for the person's own keys */
    setState('failed');
    if (shown.current) window.getSelection()?.selectAllChildren(shown.current);
  });
  return (
    <SettingsItem title={title} description={state === 'failed' ? t('settings.outside.select') : hint}
      control={(
        <SettingsButton onClick={copy} data-outside-copy={name}>
          {state === 'copied' ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}{t(state === 'copied' ? 'settings.outside.copied' : 'settings.outside.copy')}
        </SettingsButton>
      )}>
      <pre ref={shown} data-outside-text={name}
        className={`select-text whitespace-pre-wrap rounded-[8px] bg-[var(--bg-field)] px-3.5 py-3 leading-relaxed text-[var(--text)] [overflow-wrap:anywhere] ${code ? 'font-mono text-[12px]' : 'font-[inherit] text-[13px]'}`}>{text}</pre>
    </SettingsItem>
  );
}

export function OutsideSection() {
  const t = useT();
  const language = useLanguage();
  const [it, setIt] = React.useState<OutsideAgents | 'failed' | null>(null);
  React.useEffect(() => { void api.outside().then(setIt, () => setIt('failed')); }, []);
  if (it === 'failed') return <SettingsPage note={t('settings.outside.note')}><p className={settingsError}>{t('settings.outside.failed')}</p></SettingsPage>;
  return (
    <SettingsPage note={t('settings.outside.note')}>
      {it ? (
        <>
          <SettingsGroup title={t('settings.outside.connect')} footnote={t(it.app ? 'settings.outside.noInstall' : 'settings.outside.needs')}>
            <CopyRow name="command" title={t('settings.outside.shell')} hint={t('settings.outside.shellHint')}
              text={t('settings.outside.prompt').replace('{command}', () => `\`${it.typed}\``)} />
            <CopyRow name="mcp" code title={t('settings.outside.mcp')} hint={t('settings.outside.mcpHint')}
              text={JSON.stringify({ mcpServers: { openfilm: it.mcp } }, null, 2)} />
          </SettingsGroup>
          <SettingsGroup title={t('settings.outside.can')} footnote={t('settings.outside.yours')}>
            <SettingsItem title={t('settings.outside.project')} description={t('settings.outside.projectCan')} />
            {it.can.map((plugin) => (
              <SettingsItem key={plugin.id} title={inLanguage(plugin.title, language) ?? plugin.id}
                description={plugin.actions.map((title) => inLanguage(title, language)).join(t('settings.outside.sep'))} />
            ))}
          </SettingsGroup>
        </>
      ) : null}
    </SettingsPage>
  );
}
