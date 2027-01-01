import * as React from 'react';
import { AudioLines, ChevronDown, Globe2, Layers, RotateCcw } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useColumnText } from '@/i18n/library-columns';
import { languageOf, type LibraryVoice, type VoiceService } from '@/lib/library-voices';
import type { PrivateVoice } from '@/lib/private-voices';
import { languageName } from '@/lib/voice-words';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { ProviderMark } from '../settings/ProviderMark';
import css from './voice-filters.module.css';

type Voice = LibraryVoice | PrivateVoice;
export interface VoiceModel { provider: string; id: string; name: string; key: string; service: string }

/** Public voices are shared by the models of their service. Clones declare their compatible models. */
function supports(voice: Voice, model: VoiceModel) {
  if (!('mine' in voice)) return voice.provider === model.provider;
  return voice.models.includes(model.key) || ((voice.engine ?? voice.provider) === model.provider && voice.models.includes(model.id));
}

export function modelsOf(services: readonly VoiceService[]) {
  return services.flatMap(service => service.models.map(model => ({
    ...model, provider: service.id, service: service.name, key: `${service.id}/${model.id}`,
  })));
}

export function matchesVoice(voice: Voice, model: VoiceModel | undefined, language: string) {
  return (!model || supports(voice, model)) && (!language || languageOf(voice) === language);
}

export function ModelName({ voice, models, selected }: {
  voice: Voice; models: readonly VoiceModel[]; selected: VoiceModel | undefined;
}) {
  const options = selected ? [selected] : models.filter(model => supports(voice, model));
  const first = options[0];
  if (!first) return null;
  return <span className={css.model} data-voice-model={first.key} title={`${first.service} · ${options.map(item => item.name).join(' / ')}`}>
    <ProviderMark id={first.provider} size={15} /><span>{first.name}</span>
    {options.length > 1 && <small>+{options.length - 1}</small>}
  </span>;
}

type Choice = { key: string; label: string; count: number; provider?: string; note?: string };
function Selector({ model, selected, options, onSelect }: {
  model?: boolean; selected: string; options: Choice[]; onSelect: (key: string) => void;
}) {
  const ref = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<DOMRect | null>(null);
  const now = options.find(option => option.key === selected) ?? options[0]!;
  const Icon = model ? Layers : Globe2;
  return <>
    <button ref={ref} type="button" aria-haspopup="menu" aria-expanded={!!at} title={now.label}
      className={css.filter} data-active={selected || undefined} data-library-model={model ? '' : undefined} data-library-language={model ? undefined : ''}
      onClick={event => setAt(at ? null : event.currentTarget.getBoundingClientRect())}>
      {now.provider ? <ProviderMark id={now.provider} size={15} /> : <Icon size={15} strokeWidth={1.7} />}
      <span>{now.label}</span><ChevronDown size={13} strokeWidth={1.8} />
    </button>
    {at && <ContextMenu x={at.left} y={at.bottom + 5} trigger={ref} onClose={() => setAt(null)}
      items={options.flatMap(({ key, label, count, provider, note }, i): ContextMenuEntry[] => [
        ...(i === 1 ? [{ id: 'divider', separator: true as const }] : []),
        { id: key || 'all', label, shortcut: count.toLocaleString(), checked: key === selected,
          ...(provider ? { icon: <ProviderMark id={provider} size={16} /> } : model ? { icon: <Icon size={16} /> } : {}),
          ...(note ? { note } : {}), onSelect: () => onSelect(key) },
      ])} />}
  </>;
}

export function VoiceFilters({ models, model, language, voices, onModel, onLanguage, onClear, onClone }: {
  models: readonly VoiceModel[]; model: VoiceModel | undefined; language: string; voices: readonly Voice[];
  onModel: (key: string) => void; onLanguage: (code: string) => void; onClear: () => void; onClone: () => void;
}) {
  const t = useT(), lang = useLanguage(), words = useColumnText();
  // Counts in each menu reflect the other filter. A shared voice counts only once under All.
  const options = React.useMemo(() => {
    const many = new Map<string, number>();
    let anyLanguage = 0, anyModel = 0;
    const counts = models.map(() => 0);
    for (const voice of voices) {
      const code = languageOf(voice);
      if (code && !many.has(code)) many.set(code, 0);
      if (!model || supports(voice, model)) {
        anyLanguage++;
        if (code) many.set(code, many.get(code)! + 1);
      }
      if (!language || code === language) {
        anyModel++;
        models.forEach((item, i) => { if (supports(voice, item)) counts[i]!++; });
      }
    }
    const local = lang.split('-')[0];
    const languages = [...many].filter(([code, count]) => count || code === language)
      .sort(([a, n], [b, m]) => Number(b === local) - Number(a === local) || m - n)
      .map(([key, count]) => ({ key, count, label: languageName(key, lang) }));
    const choices = models.map((item, i) => ({ key: item.key, label: item.name, provider: item.provider, note: item.service, count: counts[i]! }));
    return { choices, languages, anyModel, anyLanguage };
  }, [voices, models, model, language, lang]);
  return <div className={css.filters} data-voice-filters="">
    {models.length > 0 && <Selector model selected={model?.key ?? ''} onSelect={onModel}
      options={[{ key: '', label: words('all_models'), count: options.anyModel }, ...options.choices]} />}
    <Selector selected={language} onSelect={onLanguage}
      options={[{ key: '', label: t('homeTools.anyLanguage'), count: options.anyLanguage }, ...options.languages]} />
    {(model || language) && <button className={css.reset} type="button" title={words('clear_filters')} aria-label={words('clear_filters')} onClick={onClear}>
      <RotateCcw size={14} strokeWidth={1.8} /><span>{words('clear_filters')}</span>
    </button>}
    <button className={css.clone} type="button" data-library-clone="" title={t('libraryPage.recordVoice')} onClick={onClone}>
      <AudioLines size={16} strokeWidth={1.8} /><span>{t('homeTools.cloneVoice')}</span>
    </button>
  </div>;
}
