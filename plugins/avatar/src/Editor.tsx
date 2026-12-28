import * as React from 'react';
import { AudioLines, Check, CircleAlert, Clapperboard, Clock3, FileText, Film, Plug, RefreshCw, Settings2, Square, Trash2, Undo2, Upload } from 'lucide-react';
import {
  connectService, openSettings, project, quoteMedia, quoteWords, resourceKindOf,
  type MediaQuote, type ModelPick, type OpeningTitle, type ProjectState,
} from 'openfilm/studio';
import { useLanguage, useLibraryVoices, useMediaQuote, useProviders, useT } from 'openfilm/studio/react';
import { MenuSelect, ModelTag } from 'openfilm/studio/ui';
import { choices, voiceChoices } from './lib/choices';
import { avatarName, fitsDuration, readingSeconds, speechRequest, videoRequest } from './lib/generation';
import { localVoices, pairedVoice, presenters, presetVoiceId, scriptLanguage, type Presenter } from './lib/presenters';
import { current, preparePortrait, produce, type Asset, type Take } from './lib/production';
import { Gallery } from './Picker';
import { VoicePicker } from './VoicePicker';
import { Stage, isPhoto } from './Stage';
import { VideoLibrary } from './VideoLibrary';
import { TitleEditor } from './Opening';
import './avatar.css';

type Job = 'import' | 'audio' | 'clip' | 'tts' | 'video';
const settings = () => openSettings('models');
const stamp = (file?: Asset) => file && [file.path, file.mtimeMs];
const blankTitle: OpeningTitle = { text: '', style: 'classic' };

export function Editor({ state, active }: { state: ProjectState; active: boolean }) {
  const t = useT();
  const w = (key: string) => t('plugin.avatar.' + key);
  const language = useLanguage();
  const { state: providers, problem } = useProviders();
  const library = useLibraryVoices();
  const [person, setPerson] = React.useState<Presenter | undefined>(presenters[0]);
  const [portrait, setPortrait] = React.useState('');
  const [draft, setDraft] = React.useState<string>();
  const [restore, setRestore] = React.useState<string>();
  const [focused, setFocused] = React.useState(false);
  const [dragAudio, setDragAudio] = React.useState(false);
  const [speaker, setSpeaker] = React.useState('');
  const [mode, setMode] = React.useState<'script' | 'audio' | 'clip'>('script');
  const useAudio = mode === 'audio';
  const useVideo = mode === 'clip';
  const [clip, setClip] = React.useState('');
  const [opening, setOpening] = React.useState(blankTitle);
  const [clipTitles, setClipTitles] = React.useState<Record<string, OpeningTitle>>({});
  const title = useVideo ? clipTitles[clip] ?? blankTitle : opening;
  const selected = useVideo ? state.files.find(f => f.kind === 'video' && f.path === clip) : undefined;
  const [source, setSource] = React.useState('');
  const [speechPick, setSpeechPick] = React.useState<ModelPick | null>(null);
  const [videoPick, setVideoPick] = React.useState<ModelPick | null>(null);
  const [recording, setRecording] = React.useState<Take>();
  const [take, setTake] = React.useState<Take>();
  const [approved, setApproved] = React.useState<string>();
  const [job, setJob] = React.useState<Job | null>(null);
  const [error, setError] = React.useState('');
  const controller = React.useRef<AbortController | null>(null);
  const region = React.useRef<HTMLDivElement>(null);
  const scriptInput = React.useRef<HTMLTextAreaElement>(null);
  const audioInput = React.useRef<HTMLInputElement>(null);
  const videoInput = React.useRef<HTMLInputElement>(null);
  const previewPending = React.useRef<string | null>(null);
  const copies = React.useRef(new Map<string, Asset>());
  const pendingVideo = React.useRef<{ key: string; out: string } | undefined>(undefined);
  const busy = Boolean(job);
  const photo = state.files.find(f => f.path === portrait && isPhoto(f));
  const recordings = React.useMemo(() => state.files.filter(f => f.kind === 'audio'), [state.files]);
  const speech = choices(providers, 'tts', speechPick);
  const movie = choices(providers, 'video', videoPick);
  const maker = speech.way?.maker ?? '';
  const example = w((person ?? presenters[0]).id + 'Example');
  const script = draft ?? example;
  const text = script.trim();
  const lang = scriptLanguage(text, language);
  const fallback = person ? presetVoiceId(maker, person, lang, speech.way?.model) : '';
  const voices = React.useMemo(() => localVoices(maker, speech.way?.model, lang, key => t('plugin.avatar.' + key))
    ?? voiceChoices(library?.voices ?? [], maker, lang), [library, maker, lang, speech.way?.model, t]);
  const recommended = React.useMemo(() => voices.find(v => v.id === fallback)
    ?? (person ? pairedVoice(voices, person, lang) : voices[0]), [voices, person, lang, fallback]);
  const voice = voices.find(v => v.id === speaker) ?? recommended;
  const preset = Boolean(speech.way?.spec?.workflowAudio);
  const voiceId = preset ? '' : voice?.id ?? (speaker.trim() || fallback);

  // A changed script, voice or service needs new speech. Reusing the exact recording costs nothing.
  const speechKey = JSON.stringify([text, speech.pick, voiceId]);
  const audio = recording?.key === speechKey ? recording : undefined;
  const track = useAudio ? recordings.find(f => f.path === source) : current(state.files, audio);
  const duration = track?.durationMs ?? (!useAudio && track ? audio?.durationMs : undefined);
  const range = movie.way?.spec?.seconds;
  const fits = fitsDuration(movie.way?.spec, duration);
  const identity = person?.id ?? stamp(photo);
  const keyFor = (file?: Asset) => JSON.stringify([identity, stamp(file), movie.pick]);
  const consentKey = JSON.stringify([identity, useAudio ? stamp(track) : speechKey, movie.pick]);
  const consent = Boolean(person || (photo && approved === consentKey));
  const result = useVideo ? selected : take?.key === keyFor(track) ? current(state.files, take) : undefined;
  const say = React.useMemo(() => speechRequest({ text, voice: voiceId, workflowAudio: preset }),
    [text, voiceId, preset, speech.way?.via, speech.way?.model, recording?.path]);
  const needSpeech = mode === 'script' && !track;
  const ready = Boolean(movie.way?.ready && consent && fits && (track || (needSpeech && speech.way?.ready && say)));
  const seconds = duration ? duration / 1000 : needSpeech ? readingSeconds(text) : 0;
  const speechQuote = useMediaQuote('tts', say?.args ?? {}, speech.pick ?? {}, Boolean(mode === 'script' && speech.way?.ready && say));
  const videoQuote = useMediaQuote('video', { seconds }, movie.pick ?? {}, Boolean(!useVideo && movie.way?.ready && seconds && fits));
  const service = (choice: typeof movie) => providers?.providers.find(p => p.id === choice.way?.via)?.name;
  function cost(quote: MediaQuote | null, choice: typeof movie) {
    const by = quote?.pays === 'key' ? quote.by : choice.way?.pays === 'key' ? service(choice) : null;
    return by ? t('models.quote.key').replace('{name}', by) : quoteWords(t, quote) || t('models.pays.' + choice.way?.pays);
  }

  const pause = () => region.current?.querySelectorAll('video,audio').forEach(el => (el as HTMLMediaElement).pause());
  React.useEffect(() => { if (!active) pause(); }, [active]);
  React.useEffect(() => () => controller.current?.abort(), []);
  React.useEffect(() => {
    if (active && result && result.path === previewPending.current) {
      previewPending.current = null;
      region.current?.scrollTo({ top: 0 });
    }
  }, [active, result]);

  React.useEffect(() => {
    if (!active) { setFocused(false); return; }
    if (!focused) return;
    function exit(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented) setFocused(false);
    }
    document.addEventListener('keydown', exit);
    return () => document.removeEventListener('keydown', exit);
  }, [active, focused]);

  // A temporary example or an accidental clear must be reversible until the next edit.
  function replaceScript(next: string | undefined) {
    setRestore(next ? undefined : draft || restore);
    setDraft(next);
    setError('');
    scriptInput.current?.focus();
  }

  function selectPhoto(path: string) {
    setPerson(undefined);
    setPortrait(path);
    setApproved(undefined);
    setError('');
  }

  async function run(kind: Job, task: (signal: AbortSignal) => Promise<void>) {
    if (controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setError('');
    setJob(kind);
    pause();
    try {
      await task(abort.signal);
    } catch (e) {
      if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      controller.current = null;
      setJob(null);
    }
  }

  function selectClip(path: string) {
    // An import can end long after it began: the title written before any video was chosen is read as it is now.
    setClipTitles(prev => {
      const { '': early, ...rest } = prev;
      return early ? { ...rest, [path]: rest[path] ?? early } : prev;
    });
    setClip(path);
    setError('');
    previewPending.current = path;
  }

  function importFile(file: File, kind: 'import' | 'audio' | 'clip') {
    void run(kind, async signal => {
      if (kind === 'audio' && (!file.size || resourceKindOf(file.name) !== 'audio')) throw new Error(w('invalidAudio'));
      if (kind === 'clip' && (!file.size || resourceKindOf(file.name) !== 'video')) throw new Error(w('invalidVideo'));
      const [path] = await project(state.id).importFiles([file], { into: 'assets' });
      signal.throwIfAborted();
      if (!path) throw new Error(w(kind === 'clip' ? 'invalidVideo' : kind === 'audio' ? 'invalidAudio' : 'invalid'));
      if (kind === 'clip') selectClip(path);
      else if (kind === 'audio') setSource(path);
      else selectPhoto(path);
    });
  }

  function generate(speechOnly: boolean) {
    if (useVideo) return;
    if (!speechOnly && !ready) return;
    const speak = speechOnly || needSpeech;
    void run(speak ? 'tts' : 'video', async signal => {
      let line: Asset | undefined = track;
      if (speak) {
        if (!say || !speech.way?.ready || !speech.pick) return;
        line = await produce(state, say, speech.pick, signal, w('missing'));
        setRecording({ ...line, key: speechKey });
        if (speechOnly) return;
      }
      if (!line || !movie.pick || !fitsDuration(movie.way?.spec, line.durationMs)) return;
      setJob('video');
      // Don't exceed a credit quote if the actual recording turned out longer than estimated.
      if (speak && line.durationMs && videoQuote?.pays === 'credits' && videoQuote.credits != null) {
        const actual = await quoteMedia('video', { seconds: line.durationMs / 1000 }, movie.pick, signal);
        if (actual.pays !== 'credits' || actual.credits == null || actual.credits > videoQuote.credits) {
          throw new Error(w('costChanged'));
        }
      }
      const picture = person ? await preparePortrait(state.id, person, copies.current, signal, w('presetError')) : photo;
      const files = project(state.id).get()?.files ?? [];
      if (!picture || !current(files, picture) || !current(files, line)) throw new Error(w('missing'));
      const key = keyFor(line);
      if (pendingVideo.current?.key !== key) pendingVideo.current = { key, out: avatarName() };
      const request = videoRequest({ picture: picture.path, audio: line.path, out: pendingVideo.current.out });
      if (!request) throw new Error(w('missing'));
      const made = await produce(state, request, movie.pick, signal, w('missing'));
      pendingVideo.current = undefined;
      previewPending.current = made.path;
      setTake({ ...made, key });
    });
  }

  const model = (verb: 'tts' | 'video', choice: typeof movie) => (
    <div className="av-row">
      <span>{w(verb === 'tts' ? 'speechModel' : 'videoModel')}</span>
      <ModelTag compact disabled={busy} label={w(verb === 'tts' ? 'speechModel' : 'videoModel')}
        shortName={verb === 'video' ? name => name.split(' (')[0] : undefined}
        verb={verb} state={providers} pick={choice.pick} filter={choice.filter}
        onPick={(next) => {
          if (verb === 'tts') { setSpeechPick(next); setSpeaker(''); }
          else setVideoPick(next);
          setError('');
        }} onConnect={connectService} onManage={settings} />
    </div>
  );
  const needsSetup = (!speech.way?.ready && needSpeech) || !movie.way?.ready;
  const setup = needSpeech && !speech.way?.ready ? speech : movie;
  const message = job ? w({ import: 'importing', audio: 'importingAudio', clip: 'importingVideo', tts: 'speaking', video: 'making' }[job]) : '';
  const switchMode = (next: typeof mode) => {
    pause();
    setMode(next);
    setError('');
    setDragAudio(false);
  };
  const browseVideo = () => videoInput.current?.click();

  return (
    <div ref={region} data-studio-avatar="" className="av-editor" onPlayCapture={e => {
      region.current?.querySelectorAll('audio,video').forEach(el => { if (el !== e.target) (el as HTMLMediaElement).pause(); });
    }}>
      <div className="av-layout" data-focused={focused}>
        <input type="file" hidden ref={videoInput} data-avatar-import-video="" disabled={busy} accept="video/*"
          onChange={e => {
            const file = e.target.files?.[0];
            if (file) importFile(file, 'clip');
            e.target.value = '';
          }} />
        {useVideo ? <VideoLibrary state={state} selected={selected} disabled={busy}
          choose={file => selectClip(file.path)} browse={browseVideo} /> :
        <Gallery selected={person} disabled={busy} choose={next => {
          setPerson(next); setPortrait(''); setApproved(undefined); setError('');
        }} />}
        <Stage state={state} presenter={person} photo={photo} video={result} disabled={busy} message={message}
          title={title} existing={useVideo} onBrowseVideo={browseVideo} onVideo={selectClip}
          focused={focused} onFocusMode={() => setFocused(!focused)}
          onPhoto={selectPhoto} onImport={file => importFile(file, useVideo ? 'clip' : 'import')}
          onInvalid={() => setError(w(useVideo ? 'invalidVideo' : 'invalid'))} />
        <aside className="av-controls" aria-label={w('speech')}>
          <div className="av-scroll">
            <section className="av-writing">
              <div className="av-source">
                <button disabled={busy} aria-pressed={mode === 'script'} onClick={() => switchMode('script')}>
                  <FileText />{w('scriptTab')}
                </button>
                <button disabled={busy} data-avatar-use-audio="" aria-pressed={useAudio}
                  onClick={() => switchMode('audio')}><AudioLines />{w('audio')}</button>
                <button disabled={busy} data-avatar-use-video="" aria-pressed={useVideo}
                  onClick={() => switchMode('clip')}><Film />{w('existing')}</button>
              </div>
              {useVideo ? <small>{w('existingHint')}</small> : useAudio ? <>
                <input hidden ref={audioInput} data-avatar-import-audio="" type="file" accept="audio/*" disabled={busy} onChange={e => {
                  const file = e.target.files?.[0];
                  if (file) importFile(file, 'audio');
                  e.target.value = '';
                }} />
                <button className="av-audio-drop" disabled={busy} data-drag={dragAudio} onClick={() => audioInput.current?.click()}
                  onDragOver={e => { e.preventDefault(); setDragAudio(true); }}
                  onDragLeave={() => setDragAudio(false)}
                  onDrop={e => {
                    e.preventDefault();
                    e.stopPropagation();
                    setDragAudio(false);
                    const file = e.dataTransfer.files[0];
                    if (file && !busy) importFile(file, 'audio');
                  }}><Upload size={21} />{w('dropAudio')}</button>
                <MenuSelect className="av-track" data-avatar-track="" value={track?.path ?? ''} disabled={busy}
                  size="md" label={w('selectAudio')} onPick={path => { setSource(path); setError(''); }}
                  groups={[{ choices: [{ value: '', label: w('selectAudio') },
                    ...recordings.map(f => ({ value: f.path, label: f.name, sub: f.path }))] }]} />
              </> : <>
                <div className="av-script">
                  <textarea ref={scriptInput} data-avatar-script="" value={script} disabled={busy} aria-label={w('script')} placeholder={w('placeholder')}
                    onFocus={e => { if (draft === undefined) e.currentTarget.select(); }}
                    onChange={e => { setDraft(e.target.value); setRestore(undefined); setError(''); }} />
                  <div className="av-script-meta">
                    {seconds > 0 && <span><Clock3 size={13} />{w('estimate').replace('{s}', String(Math.ceil(seconds)))}</span>}
                    <span>{w('chars').replace('{n}', String(Array.from(text).length))}</span>
                    <div className="av-tools">
                      {restore !== undefined ?
                        <button className="av-link" data-avatar-undo="" disabled={busy} onClick={() => replaceScript(restore)}><Undo2 />{w('undo')}</button>
                        : draft === undefined ? <span>{w('sampleScript')}</span>
                        : <button className="av-link" data-avatar-example="" disabled={busy} onClick={() => replaceScript(undefined)}>{w('example')}</button>}
                      {script && <button className="av-icon" data-avatar-clear="" disabled={busy} title={w('clear')}
                        aria-label={w('clear')} onClick={() => replaceScript('')}><Trash2 /></button>}
                    </div>
                  </div>
                </div>
                {!preset && <VoicePicker voices={voices} voice={voice} recommended={recommended} manual={speaker}
                  fallback={fallback} active={active && !focused} disabled={busy} choose={id => { setSpeaker(id); setError(''); }} />}
                {!voiceId && !preset && library && speech.way?.ready && <small>{w('needsVoice')}</small>}
                {speech.way?.ready && <div className="av-row">
                  <button data-avatar-speech="" className="av-button" disabled={busy || !say} onClick={() => generate(true)}>
                    <AudioLines />{w(track ? 'respeak' : 'speak')}
                  </button>
                  <small>{cost(speechQuote, speech)}</small>
                </div>}
              </>}
              {!useVideo && track && <audio data-avatar-audio="" controls preload="metadata" src={state.sources.file(track)} />}
            </section>
            <TitleEditor value={title} onChange={next => {
              if (useVideo) setClipTitles(prev => ({ ...prev, [clip]: next }));
              else setOpening(next);
            }} />
            {!useVideo && <section className="av-models">
              <details data-avatar-advanced="">
                <summary><Settings2 />{w('advanced')}</summary>
                {!useAudio && model('tts', speech)}
                {model('video', movie)}
                {range && fits && <small>{w('range').replace('{min}', String(range[0])).replace('{max}', String(range[1]))}</small>}
              </details>
            </section>}
          </div>
          {useVideo ? error && <footer className="av-actions"><div role="alert" className="av-notice av-error">
            <CircleAlert size={16} />{error}</div></footer> :
          <footer className="av-actions">
            {needSpeech && range && seconds > 0 && !fitsDuration(movie.way?.spec, seconds * 1000) &&
              <small role="status" className="av-estimate-warning">{w('durationHint').replace('{min}', String(range[0])).replace('{max}', String(range[1]))}</small>}
            {photo && <label className="av-consent"><input type="checkbox" data-avatar-consent="" checked={consent}
              disabled={busy} onChange={e => setApproved(e.target.checked ? consentKey : undefined)} />{w('consent')}</label>}
            {range && !fits && <small className="av-error">{w('duration')
              .replace('{min}', String(range[0])).replace('{max}', String(range[1])).replace('{s}', ((duration ?? 0) / 1000).toFixed(1))}</small>}
            {(error || problem) && <div role="alert" className="av-notice av-error"><CircleAlert size={16} />{error || problem}</div>}
            {result && <small className="av-saved"><Check />{w('saved')}</small>}
            {needsSetup && providers ? <small>{w('connectHint')}</small> :
              movie.way?.ready && <small className="av-cost">
                {needSpeech && speech.way?.ready ? <span>{w('costSpeech')} · {cost(speechQuote, speech)}</span>
                  : track && !useAudio && <span>{w('reuse')}</span>}
                <span>{w('costVideo')} · {cost(videoQuote, movie)}</span>
              </small>}
            {job === 'video' || job === 'tts' ?
              <button className="av-button av-go" onClick={() => { controller.current?.abort(); setError(w('stopped')); }}>
                <Square />{w('cancel')}</button> :
              needsSetup && providers ?
                <button className="av-button av-primary av-go" data-avatar-connect="" disabled={busy}
                  onClick={() => setup.way ? connectService(setup.way.via) : settings()}>
                  <Plug />{w(setup === speech ? 'connectSpeech' : 'connectVideo')}
                  {service(setup) && <span>{service(setup)}</span>}
                </button> :
                <button data-avatar-generate="" className={result ? 'av-button av-go' : 'av-button av-primary av-go'} disabled={busy || !ready}
                  onClick={() => generate(false)}>{result ? <RefreshCw /> : <Clapperboard />}{w(result ? 'remake' : 'make')}</button>}
          </footer>}
        </aside>
      </div>
    </div>
  );
}
