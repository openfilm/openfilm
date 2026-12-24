import * as React from 'react';
import { AudioLines, Check, ChevronDown, LoaderCircle, Mic, Play, RotateCcw, Search, Square } from 'lucide-react';
import { languageOf, sampleUrl, voiceLook, type LibraryVoice } from 'openfilm/studio';
import { useLanguage, useT } from 'openfilm/studio/react';
import { Popover } from 'openfilm/studio/ui';
import './voice-picker.css';

interface Props {
  voices: LibraryVoice[];
  voice?: LibraryVoice;
  recommended?: LibraryVoice;
  manual: string;
  fallback: string;
  disabled: boolean;
  active?: boolean;
  choose: (id: string) => void;
}

/** One audio element for the field and the whole picker. Auditioning never changes the selection. */
function useAudition() {
  const t = useT();
  const player = React.useRef<HTMLAudioElement>(null);
  const [sample, setSample] = React.useState<{ id: string; loading: boolean }>();
  const [failed, setFailed] = React.useState(false);
  const stop = React.useCallback(() => {
    player.current?.pause();
    setSample(undefined);
    setFailed(false);
  }, []);
  React.useEffect(() => {
    const audio = player.current;
    return () => audio?.pause();
  }, []);
  const button = (v: LibraryVoice, disabled = false) => {
    const url = sampleUrl(v);
    if (!url) return null;
    const current = sample?.id === v.id;
    const label = t(current ? 'plugin.avatar.stop' : 'plugin.avatar.listen');
    return <button type="button" className="av-v-play" data-avatar-audition={v.id} disabled={disabled}
      aria-label={label + ' · ' + v.name} aria-pressed={current} title={label} onClick={() => {
        const audio = player.current;
        if (!audio) return;
        stop();
        if (current) return;
        setSample({ id: v.id, loading: true });
        audio.src = url;
        void audio.play().catch(e => {
          if (e.name === 'AbortError' || audio.getAttribute('src') !== url) return;
          setSample(undefined);
          setFailed(true);
        });
      }}>
      {current ? sample.loading ? <LoaderCircle className="av-v-spin" /> : <Square fill="currentColor" /> : <Play fill="currentColor" />}
    </button>;
  };
  const audio = <audio hidden ref={player} preload="none"
    onPlaying={() => setSample(s => s && { ...s, loading: false })}
    onPause={e => { if (e.currentTarget.paused) setSample(undefined); }}
    onError={() => { setSample(undefined); setFailed(true); }} />;
  const error = failed && <div role="status" className="av-v-error">{t('plugin.avatar.sampleError')}</div>;
  return { audio, button, stop, error };
}

const PAGE = 48;
type LanguageName = (v: LibraryVoice) => string;

function VoiceName({ voice, language }: { voice: LibraryVoice; language: LanguageName }) {
  return <>
    <i className="av-v-orb" style={voiceLook(voice)} />
    <span className="av-v-name">{voice.name}</span>
    {voice.language && <span className="av-v-lang" title={voice.language}>{language(voice)}</span>}
  </>;
}

function VoiceMenu({ voices, voice, recommended, choose, language, audition, close }: {
  voices: LibraryVoice[]; voice: LibraryVoice; recommended?: LibraryVoice;
  choose: Props['choose']; language: LanguageName; audition: ReturnType<typeof useAudition>; close: () => void;
}) {
  const t = useT();
  const [query, setQuery] = React.useState('');
  const [limit, setLimit] = React.useState(PAGE);
  const list = React.useRef<HTMLDivElement>(null);
  const filter = query.toLowerCase().trim();
  const female = t('assetDrawer.female');
  const male = t('assetDrawer.male');
  const gender = React.useCallback((v: LibraryVoice) => v.gender === 'f' ? female : v.gender === 'm' ? male : '', [female, male]);
  // The library already ranks the script language first. Pin the recommendation and any manual pick above it.
  const results = React.useMemo(() => {
    const first = recommended && recommended.id !== voice.id ? [recommended, voice] : [voice];
    const ordered = first.concat(voices.filter(v => v.id !== voice.id && v.id !== recommended?.id));
    if (!filter) return ordered;
    if (/^[a-z]{2}$/.test(filter) && ordered.some(v => languageOf(v) === filter)) {
      return ordered.filter(v => languageOf(v) === filter || v.name.toLowerCase() === filter);
    }
    const terms = filter.split(/\s+/);
    return ordered.filter(v => v.id.toLowerCase() === filter || terms.every(word => {
      if (gender(v).toLowerCase().startsWith(word)) return true;
      return [v.name, v.language, language(v), v.accent, ...v.tags].some(value => value?.toLowerCase().includes(word));
    }));
  }, [voices, voice, recommended, filter, language, gender]);
  const pick = (v: LibraryVoice) => {
    choose(v.id === recommended?.id ? '' : v.id);
    close();
  };
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      if (results[0]) pick(filter ? results[0] : voice);
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-avatar-voice-search], [data-avatar-voice-option]'));
    const row = (e.target as HTMLElement).closest('.av-v-row')?.querySelector('[data-avatar-voice-option]') ?? e.target;
    const next = rows.indexOf(row as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1);
    rows[next]?.focus();
  };
  return <div className="av-v-menu" role="dialog" aria-label={t('plugin.avatar.voice')} onKeyDown={onKey}
    onBlur={e => { if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) close(); }}>
    <label className="av-v-search">
      <Search size={15} />
      <input autoFocus type="search" data-avatar-voice-search="" value={query} aria-label={t('plugin.avatar.voiceSearch')}
        placeholder={t('plugin.avatar.voiceSearch')} onChange={e => {
          setQuery(e.target.value); setLimit(PAGE); audition.stop();
          if (list.current) list.current.scrollTop = 0;
        }} />
      <span>{results.length}</span>
    </label>
    {audition.error}
    <div className="av-v-list" ref={list} onScroll={e => {
      const box = e.currentTarget;
      if (limit < results.length && box.scrollHeight - box.scrollTop - box.clientHeight < 180) setLimit(limit + PAGE);
    }}>
      {!results.length && <div role="status" className="av-v-empty">{t('plugin.avatar.noVoices')}</div>}
      {results.slice(0, limit).map(v => (
        <div key={v.id} className="av-v-row">
          <button type="button" className="av-v-pick" data-avatar-voice-option={v.id}
            aria-pressed={voice.id === v.id} title={[v.name, gender(v), v.language, v.accent].filter(Boolean).join(' · ')} onClick={() => pick(v)}>
            <VoiceName voice={v} language={language} />
            {v.id === recommended?.id && <span className="av-v-badge">{t('plugin.avatar.recommended')}</span>}
            {voice.id === v.id && <Check size={15} />}
          </button>
          {audition.button(v)}
        </div>
      ))}
    </div>
  </div>;
}

export function VoicePicker({ voices, voice, recommended, manual, fallback, disabled, active = true, choose }: Props) {
  const t = useT();
  const locale = useLanguage();
  const language = React.useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: 'language', style: 'short' });
    const labels = new Map<string, string>();
    return (v: LibraryVoice) => {
      const code = languageOf(v);
      if (!code) return '';
      if (!labels.has(code)) {
        try { labels.set(code, names.of(code) ?? code); } catch { labels.set(code, code); }
      }
      return labels.get(code)!;
    };
  }, [locale]);
  const [open, setOpen] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const field = React.useRef<HTMLDivElement>(null);
  const audition = useAudition();
  const stop = audition.stop;
  React.useEffect(() => { stop(); setOpen(false); }, [voice?.provider, voice?.id, disabled, active, stop]);
  const close = () => { stop(); setOpen(false); trigger.current?.focus({ preventScroll: true }); };
  return <div className="av-v-field">
    {audition.audio}
    <div className="av-v-heading">
      <AudioLines size={16} />{t('plugin.avatar.voice')}
      {manual ? <button type="button" data-avatar-voice-reset="" disabled={disabled} onClick={() => choose('')}>
        <RotateCcw size={13} />{t('plugin.avatar.resetVoice')}
      </button> : (voice || fallback) && <span className="av-v-badge">{t('plugin.avatar.recommended')}</span>}
    </div>
    <div className="av-v-controls" ref={field}>
      {voice ? <>
        <Popover block anchorRef={field} open={open && active && !disabled} placement="auto" align="end" clampToViewport
          onOpenChange={next => { stop(); setOpen(next && !disabled); }} onEscapeKeyDown={close}
          trigger={<button type="button" ref={trigger} className="av-v-trigger" data-avatar-voice="" value={voice.id}
            disabled={disabled} aria-label={t('plugin.avatar.voice') + ' · ' + voice.name} aria-haspopup="dialog"
            aria-expanded={open} title={voice.name} onKeyDown={e => {
              if (e.key === 'ArrowDown') { e.preventDefault(); stop(); setOpen(true); }
            }}>
            <VoiceName voice={voice} language={language} /><ChevronDown size={15} />
          </button>}>
          <VoiceMenu {...{ voices, voice, recommended, choose, language, audition, close }} />
        </Popover>
        {audition.button(voice, disabled)}
      </> : <label className="av-v-id"><Mic size={16} />
        <input value={manual} disabled={disabled} aria-label={t('plugin.avatar.voiceId')}
          placeholder={fallback || t('plugin.avatar.voiceId')} onChange={e => choose(e.target.value)} />
      </label>}
    </div>
    {!open && audition.error}
  </div>;
}
