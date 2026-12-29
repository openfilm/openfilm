/**
 * A caption track's inspector (SPEC §1 Captions). Captions: every line of the track numbered, to find, correct, add after or delete, the one playing lit; lines
 * ticked cut out of the film with their picture and sound; keywords picked in them (CaptionKeywords); the track translated. Text: the words of the caption picked
 * (read aloud, where one is), a few preset looks, font, size, bold / underline / italic, case, one color or several,
 * alignment, spacing, where it sits, an edge, a box, a shadow and a glow. Word art: every preset, the person's own
 * saved too, and the text inspector's looks (TextInspector). Motion: its motions, the words' own way of coming as they
 * are said first.
 *
 * A look is written in the file's STYLE (the caption renderer styles a cue's words by the library text's variables,
 * plugins/film/lib/captions.mjs; underline and line height are WebVTT's own `::cue` CSS): with "Apply to all captions" on (as
 * captions are one look) on the track's `::cue`, every cue's own say of it taken away; off, on the picked cues'
 * own `::cue(#c3)`. A track's look from before (plain CSS: `font`, `color`…) is read as the variables and given up
 * for them once changed. The size is a share of the frame's short side, shown as a % of it.
 */
import React from 'react';
import { ChevronRight, Highlighter, Italic, Languages, Loader2, Plus, Scissors, Search, Trash2, Underline, X } from 'lucide-react';
import { CAPTION_CSS, CAPTION_DEFAULTS, captionHasLook, captionLookVars, captionPresetOf, captionPresetSet, cuePlain, cueRule, cueSettings, FILM_SUBTITLE_LANGUAGES, FILM_SUBTITLE_LOOKS, joinCue, LOOK_CSS, LOOK_VARS, lookDecls, MOTION_VARS, ownCueRules, PLAIN, removeCues, setCueRule, setCueSettings, setCueText, splitCueAtWords, TEXT_DEFAULTS, textPaint, textVars, varsOf, withLookOnAll, withSettings, withVars, WORDS_AT, writeVtt, type Vtt } from '@openfilm/film/page';
import { appHost as studioHost, speakWords, useSavedLooks } from 'openfilm/studio';
import { useLanguage, useT } from 'openfilm/studio/react';
import { setCaptionApplyAll, setCaptionSelection, useCaptionApplyAll, useCaptionSelection, useCaptionTrack } from '@openfilm/film/page';
import type { MotionShown } from '../lib/motion-shown';
import { joinFontFamily, splitFontFamily } from '../lib/font-styles';
import { InspectorPanel } from './InspectorPanel';
import type { PropsHost } from './PropertiesSection';
import { FIELD, FieldRow, IconGroup, MIXED, Note, Section, Segmented, SelectField, SliderField, ToggleRow, fieldStyles } from './inspector-fields';
import { InspectorWorkspaceContext } from './InspectorWorkspace';
import { FontFamilyPicker } from './FontFamilyPicker';
import { Popover, Tooltip } from 'openfilm/studio/ui';
import { ReadAloud, TextInspector } from './TextInspector';
import { CaseField, common, FillField, hasCase, LayoutFields, LooksGrid, PartsFields, type Change, type ReadyLookTile, type WordsModel } from './WordsLook';
import { Transcript, WordEffects } from './CaptionWords';
import { Keywords } from './CaptionKeywords';
import { wordEffectOf } from '../lib/word-effects';

type Tab = 'lines' | 'text' | 'wordart' | 'motion';
/** The tab shown last: the next caption picked opens on it. */
let lastTab: Tab = 'text';

/** Where a caption sits: a line of the picture, % from its top. */
const PLACES = [{ id: 'top', at: 12 }, { id: 'middle', at: 55 }, { id: 'bottom', at: 90 }] as const;
const num = (v: string | undefined, or = 0) => { const n = Number.parseFloat(v ?? ''); return Number.isFinite(n) ? n : or; };
/** What of a look a caption draws: how its letters are, what is around them, its motions. */
const DRAWN: readonly string[] = [...LOOK_VARS, ...CAPTION_CSS, ...Object.values(MOTION_VARS).flat()];

export function CaptionInspector({ projectId, width, onClose, timeMs, onSeek, onTranslated, onCut, onAdd, onPreview, onShowMotion }: {
  projectId: string;
  width: number;
  onClose: () => void;
  /** The playhead (ms): the line playing is lit in the list. */
  timeMs: number;
  onSeek: (ms: number) => void;
  /** A translation of the track written (`src`, in `language`): put it in the film, just above the track. */
  onTranslated: (from: string, src: string, language: string) => Promise<string | null>;
  /** Stretches of the film (ms) cut out, picture and sound with them, everything after closed up: null, or why not. */
  onCut: (ranges: readonly { startMs: number; endMs: number }[]) => Promise<string | null>;
  /** A caption put on the track at a time (it picked, its words to type): null, or why not. */
  onAdd: (src: string, atMs: number) => Promise<string | null>;
  /** The track shown on the picture as `text` has it, nothing written; null: as its file has it again. */
  onPreview: (src: string, text: string | null) => void;
  /** A motion just written, played on the picture where a caption has it (asked a moment later, when it is there). */
  onShowMotion: (way: MotionShown, on: () => { startMs: number; endMs: number; ms: number } | null) => void;
}) {
  const t = useT();
  const sel = useCaptionSelection();
  const { vtt, write } = useCaptionTrack(projectId, sel?.src ?? '');
  const all = useCaptionApplyAll();
  const scope = all ? 'all' : 'selected';
  const [tab, setTabState] = React.useState<Tab>(lastTab);
  const setTab = (next: string) => { lastTab = next as Tab; setTabState(next as Tab); };
  const [saved, saveLook, dropLook] = useSavedLooks();
  const ids = React.useMemo(() => [...(sel?.ids ?? [])], [sel]);
  const tabs = [
    { id: 'lines', label: t('plugin.cut.captionTrack.tabLines') },
    { id: 'text', label: t('plugin.cut.inspector.workspace.tabs.text') },
    { id: 'wordart', label: t('plugin.cut.inspector.workspace.tabs.wordart') },
    { id: 'motion', label: t('plugin.cut.inspector.workspace.tabs.motion') },
  ];
  const vttRef = React.useRef(vtt);
  vttRef.current = vtt;
  /* the Text tab's words box, to be typed in again once Enter cut its caption in two (the second half picked, at its
     start) or Backspace / Delete joined it to the next one (the one made picked, where they met) */
  const [wordsAgain, setWordsAgain] = React.useState<TypeAgain | null>(null);
  /* the look now: the track's; with only the picked ones' to change, each one's own over it */
  const trackRule = vtt ? cueRule(vtt, '::cue') : {};
  const looks: Record<string, string>[] = (scope === 'all' || !ids.length || !vtt ? [{}] : ids.map((id) => varsOf(cueRule(vtt, `::cue(#${id})`))))
    .map((own) => ({ ...CAPTION_DEFAULTS, ...varsOf(trackRule), ...own }));
  /* a motion picked is seen on the caption picked (none: the one playing, or the next) */
  const showMotion = (way: MotionShown) => onShowMotion(way, () => {
    const now = vttRef.current;
    const cue = now?.cues.find((c) => ids.includes(c.id)) ?? now?.cues.find((c) => c.end * 1000 > timeMs) ?? now?.cues[0];
    if (!now || !cue) return null;
    const look: Record<string, string> = { ...CAPTION_DEFAULTS, ...varsOf(cueRule(now, '::cue')), ...varsOf(cueRule(now, `::cue(#${cue.id})`)) };
    return { startMs: cue.start * 1000, endMs: cue.end * 1000, ms: (way === 'whole' ? 0 : Number.parseFloat(look[`--${way}-time`] ?? '') || 0.5) * 1000 };
  });
  const showRef = React.useRef(showMotion);
  showRef.current = showMotion;
  /* the text inspector's parts (word art, motion) read the same looks */
  const hosts = React.useMemo(() => {
    const first = vtt?.cues.find((c) => c.id === ids[0]);
    return looks.map((look) => {
      const overrides = [...withVars(undefined, look), ...(ids.length === 1 && first ? [{ at: WORDS_AT, text: cuePlain(first.text) }] : [])];
      return { overrides: () => overrides, preview: () => {}, playMotion: (slot: 'in' | 'loop' | 'out') => showRef.current(slot) } as unknown as PropsHost;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vtt, sel, scope, ids]);
  /* Enter in a caption's words: cut in two there (lib/caption-edits splitCueAtWords), the second half picked. Where
     to type next (the second half, at its start), or null (the place at an end of the words, or the caption too short) */
  const splitAt = (id: string, words: string, at: number): TypeAgain & { id: string } | null => {
    const now = vttRef.current;
    const cut = now && sel ? splitCueAtWords(now, id, words, at) : null;
    if (!cut?.id || !sel) return null;
    void write(cut.vtt, 'plugin.cut.captionTrack.stepSplit');
    setCaptionSelection({ src: sel.src, ids: new Set([cut.id]) });
    return { id: cut.id, at: 0, words: cuePlain(cut.vtt.cues.find((c) => c.id === cut.id)!.text) };
  };
  /* Backspace at the start of a caption's words, or Delete at their end: it and the caption before (after) it as one
     (lib/caption-edits joinCue), the words typed in it kept, in one step; the one made picked. Where to type next in
     it, or null (no caption there) */
  const joinTo = (id: string, words: string, side: 'previous' | 'next'): TypeAgain & { id: string } | null => {
    const now = vttRef.current;
    if (!now || !sel) return null;
    const typed = words.trim() !== cuePlain(now.cues.find((c) => c.id === id)?.text ?? '') ? setCueText(now, id, words.trim()) : now;
    const joined = joinCue(typed, id, side);
    if (!joined.id) return null;
    void write(joined.vtt, 'plugin.cut.captionTrack.stepJoin');
    setCaptionSelection({ src: sel.src, ids: new Set([joined.id]) });
    return { id: joined.id, at: joined.at, words: cuePlain(joined.vtt.cues.find((c) => c.id === joined.id)!.text) };
  };
  if (!sel || !vtt) return <InspectorPanel title={t('plugin.cut.captionTrack.title')} width={width} onClose={onClose}><div className="pt-4"><Note>{t('plugin.cut.captionTrack.pickHint')}</Note></div></InspectorPanel>;

  /* on the picture as it would be, nothing written; the file written, one step (as it was again where it is not) */
  const show = (next: Vtt) => onPreview(sel.src, writeVtt(next));
  const hide = () => onPreview(sel.src, null);
  // The same click may finish typing a caption. Apply the look to the track after that save.
  const put = (next: (current: Vtt) => Vtt, step: string): Promise<void> => {
    if (writeVtt(next(vtt)) === writeVtt(vtt)) { hide(); return Promise.resolve(); }
    return write(next, step).then((why) => { if (why) hide(); });
  };
  /**
   * The track with a look changed for the scope: `change` says what the text's variables and WebVTT's own CSS become (a
   * look from before given up for them). For all captions, every cue takes the track's (lib caption-look withLookOnAll).
   * Of picked ones all of it is said, also what is as captions are with nothing said: the track may say otherwise.
   */
  const styled = (change: Change) => (current: Vtt): Vtt => (scope === 'all' ? withLookOnAll(current, change(looks[0]!, 0)) : ids.reduce((out, id, i) => {
    const set = change(looks[i]!, i), rule = `::cue(#${id})`;
    return Object.keys(set).length ? setCueRule(out, rule, lookDecls(cueRule(out, rule), set)) : out;
  }, current));
  const model: WordsModel = {
    id: `${sel.src} ${scope} ${ids.join(' ')}`,
    all: looks,
    preview: (change) => show(styled(change)(vtt)),
    revert: hide,
    commit: (change) => { void put(styled(change), 'plugin.cut.captionTrack.stepLook'); },
  };
  const apply = (set: Record<string, string>) => model.commit(() => set);

  /* Word art and Motion (the text inspector's): what of the looks they changed */
  const commit = (next: readonly Record<string, unknown>[][]) => {
    const sets = next.map((overrides, i) => {
      const was = textVars(hosts[i]!.overrides()), now = textVars(overrides);
      return Object.fromEntries(DRAWN.flatMap((key) => (now[key] !== was[key] ? [[key, now[key]!]] : [])));
    });
    return put(styled((_, i) => sets[i] ?? {}), 'plugin.cut.captionTrack.stepLook');
  };

  /* a preset: its look on every caption (they take it, their own look given up) or on the picked ones; none: no look */
  const preset = (look: ReadyLookTile | null) => {
    if (look) { apply(captionPresetSet(look.vars)); return; }
    const off = Object.fromEntries([...LOOK_VARS, ...LOOK_CSS, ...PLAIN].map((k) => [k, null]));
    void put((current) => {
      const rules = scope === 'all' ? ['::cue', ...ownCueRules(current)] : ids.map((id) => `::cue(#${id})`);
      return rules.reduce((out, rule) => setCueRule(out, rule, off), current);
    }, 'plugin.cut.captionTrack.stepLook');
  };
  const savedTiles: ReadyLookTile[] = saved.map((s) => ({ id: s.id, name: t('plugin.cut.captionTrack.savedLook'), vars: s.vars, drop: () => dropLook(s.id) }));
  const presets: ReadyLookTile[] = PRESETS().map((p) => ({ ...p, name: t(`plugin.film.assetDrawer.captionLook_${p.id}`) }));
  const plainNow = [trackRule, ...ids.map((id) => cueRule(vtt, `::cue(#${id})`))].every((rule) => { const own = varsOf(rule); return ![...LOOK_VARS, ...LOOK_CSS].some((k) => k in own); });
  const presetOn = plainNow ? '' : [...savedTiles, ...presets].find((p) => looks.every((look) => captionHasLook(look, p.vars)))?.id ?? null;
  const keepLook = (
    <button type="button" data-caption-save-look="" onClick={() => saveLook(captionPresetOf(looks[0]!))} className={fieldStyles.link}><Plus size={13} />{t('plugin.cut.captionTrack.saveLook')}</button>
  );

  const first = vtt.cues.find((c) => ids.includes(c.id));
  const line = first ? Number.parseFloat(cueSettings(first.settings).line ?? '') : Number.NaN;
  const align = first ? cueSettings(first.settings).align : undefined;
  const alignNow = align === 'start' || align === 'left' ? 'left' : align === 'end' || align === 'right' ? 'right' : 'center';
  const targets = (current: Vtt) => new Set(scope === 'all' ? current.cues.map((c) => c.id) : ids);
  /* a place of its own: out of its region, its line where it was put, its text kept in the middle */
  const placed = (pct: number) => (current: Vtt) => setCueSettings(current, targets(current), (s) => withSettings(s, { region: null, line: `${Math.round(pct)}%`, position: null }));
  const placeAt = (pct: number) => put(placed(pct), 'plugin.cut.captionTrack.stepPlace');
  const alignTo = (a: string) => put((current) => setCueSettings(current, targets(current), (s) => withSettings(s, { align: a === 'left' ? 'start' : a === 'right' ? 'end' : 'center' })), 'plugin.cut.captionTrack.stepPlace');
  const ownCount = ids.filter((id) => Object.keys(cueRule(vtt, `::cue(#${id})`)).length).length;
  const fontNow = common(looks, (v) => v['--font']!), weight = common(looks, (v) => String(v['--weight'] === 'bold' ? 700 : num(v['--weight'], 400)));
  const withFont = (f: string) => joinFontFamily(f, splitFontFamily(TEXT_DEFAULTS['--font']!)[1]);
  const italic = looks.every((v) => v['--italic'] === 'italic'), underline = looks.every((v) => v['text-decoration'] === 'underline');
  const caseNow = common(looks, (v) => v['text-transform']!);
  const cased = caseNow !== 'none' || vtt.cues.some((c) => hasCase(cuePlain(c.text)));
  /* a value of the look: shown while it is picked, written once it is */
  const field = (set: (value: string) => Record<string, string>) => ({ onPreview: (value: string) => model.preview(() => set(value)), onRevert: hide, onCommit: (value: string) => apply(set(value)) });
  const color = field(textPaint.colorVars);
  const sizeSet = (n: number) => ({ '--size': `${Math.round(n * 100) / 100}cqmin` });

  /* what captions have that a text has not: one look for all of them, or the picked ones' own */
  const scopeBar = (
    <>
      <div className="contents" data-caption-apply-all={all ? 'on' : 'off'}>
        <ToggleRow label={t('plugin.cut.captionTrack.scopeAll')} on={all} onChange={setCaptionApplyAll} />
      </div>
      {ownCount ? (
        <div data-caption-own="" className={fieldStyles.said}>
          <span>{t(ownCount === 1 && ids.length === 1 ? 'plugin.cut.captionTrack.ownOne' : 'plugin.cut.captionTrack.ownSome').replace('{n}', String(ownCount))}</span>
          <button type="button"
            onClick={() => void put((current) => ids.reduce((out, id) => setCueRule(out, `::cue(#${id})`, null), current), 'plugin.cut.captionTrack.stepLook')}>
            {t('plugin.cut.captionTrack.useTrack')}
          </button>
        </div>
      ) : null}
    </>
  );
  const basic = (
    <div data-caption-basic="" className={fieldStyles.group}>
      <Section id="text" title={t('plugin.cut.textInspector.text')} bare>
        <div>
          <Words key={`${sel.src}:${ids.join(',')}`} text={ids.length === 1 && first ? cuePlain(first.text) : ''} many={ids.length > 1 ? ids.length : 0}
            onEdit={(words) => { if (ids.length === 1) void write(setCueText(vtt, ids[0]!, words), 'plugin.cut.captionTrack.stepText'); }}
            onSplit={(words, at) => { const cut = ids.length === 1 ? splitAt(ids[0]!, words, at) : null; if (cut) setWordsAgain(cut); return Boolean(cut); }}
            onJoin={(words, side) => { const joined = ids.length === 1 ? joinTo(ids[0]!, words, side) : null; if (joined) setWordsAgain(joined); return Boolean(joined); }}
            typeAgain={wordsAgain} onTyping={() => setWordsAgain(null)} />
          {ids.length === 1 && first ? <ReadAloud words={cuePlain(first.text)} onSpeak={(words) => speakWords({ text: words, atMs: Math.round(first.start * 1000) })} /> : null}
        </div>
      </Section>
      <Section id="caption-scope" title={t('plugin.cut.captionTrack.scopeAll')} bare>{scopeBar}</Section>
      {/* a few looks a click away, the rest on their own tab */}
      <Section id="caption-presets" title={t('plugin.cut.captionTrack.presets')}
        aside={<button type="button" data-caption-more-looks="" onClick={() => setTab('wordart')} className={fieldStyles.link}>{t('plugin.cut.wordsLook.more')}<ChevronRight size={13} /></button>}>
        <LooksGrid label={t('plugin.cut.captionTrack.presets')} looks={[...savedTiles, ...presets]} on={presetOn} few onPick={preset} data-caption-looks="" />
      </Section>
      <Section id="typography" title={t('plugin.cut.inspector.typography')}>
        <FieldRow label={t('plugin.cut.textInspector.font')}>
          <FontFamilyPicker label={t('plugin.cut.textInspector.font')} value={fontNow === MIXED ? '' : splitFontFamily(fontNow)[0] ?? ''} placeholder={fontNow === MIXED ? t('plugin.cut.inspector.mixed') : undefined}
            sample={first ? cuePlain(first.text) : 'Aa'} {...field((f) => ({ '--font': withFont(f) }))} className={FIELD} />
        </FieldRow>
        <SliderField label={t('plugin.cut.textInspector.size')} value={common(looks, (v) => num(v['--size'], 5))} min={1} max={20} step={0.1} fieldMax={60} reset={5} unit="%"
          onPreview={(_, by) => model.preview((v) => sizeSet(by(num(v['--size'], 5))))} onRevert={hide} onCommit={(_, by) => model.commit((v) => sizeSet(by(num(v['--size'], 5))))} />
        <FieldRow label={t('plugin.cut.captionTrack.style')}>
          <SelectField label={t('plugin.cut.textInspector.weight')} value={weight}
            options={['200', '300', '400', '500', '600', '700', '800', '900'].map((w) => ({ value: w, label: t(`plugin.cut.inspector.weights.w${w}`) }))}
            {...field((w) => ({ '--weight': w }))} />
          <IconGroup label={t('plugin.cut.captionTrack.style')} items={[
            { id: 'italic', label: t('plugin.cut.captionTrack.italic'), icon: <Italic size={14} />, on: italic, onClick: () => apply({ '--italic': italic ? 'normal' : 'italic' }) },
            { id: 'underline', label: t('plugin.cut.captionTrack.underline'), icon: <Underline size={14} />, on: underline, onClick: () => apply({ 'text-decoration': underline ? 'none' : 'underline' }) },
          ]} />
        </FieldRow>
        {cased ? <FieldRow label={t('plugin.cut.wordsLook.case')}><CaseField value={caseNow} onChange={(next) => apply({ 'text-transform': next })} /></FieldRow> : null}
        <FillField model={model} color={{ value: common(looks, (v) => v['--color'] ?? '#ffffff'), preview: color.onPreview, commit: color.onCommit }} />
        <LayoutFields model={model} align={{ value: alignNow, onChange: alignTo }} clip={false} line={num(CAPTION_DEFAULTS['line-height'], 1.25)} />
      </Section>
      <Section id="caption-place" title={t('plugin.cut.captionTrack.place')}>
        <Segmented label={t('plugin.cut.captionTrack.place')} value={PLACES.find((p) => Math.abs(p.at - line) < 1)?.id ?? ''} onChange={(v) => placeAt(PLACES.find((p) => p.id === v)!.at)}
          options={PLACES.map((p) => ({ value: p.id, label: t(`plugin.cut.captionTrack.place_${p.id}`) }))} />
        <SliderField label={t('plugin.cut.captionTrack.height')} value={Number.isFinite(line) ? line : 90} min={0} max={100} unit="%" onPreview={(n) => show(placed(n)(vtt))} onRevert={hide} onCommit={placeAt} />
      </Section>
      <Section id="text-edge" title={t('plugin.cut.wordsLook.around')} bare><PartsFields model={model} /></Section>
    </div>
  );

  return (
    <InspectorPanel title={t('plugin.cut.captionTrack.title')} width={width} onClose={onClose} tabs={tabs} tab={tab} onTab={setTab} flush>
      {tab === 'lines' ? (
        <Lines key={sel.src} projectId={projectId} vtt={vtt} src={sel.src} ids={ids} timeMs={timeMs} onSeek={onSeek}
          onEdit={(id, words) => void write(setCueText(vtt, id, words), 'plugin.cut.captionTrack.stepText')}
          onSplit={splitAt}
          onJoin={joinTo}
          onRemove={(gone) => { setCaptionSelection(null); void write(removeCues(vtt, gone), 'plugin.cut.captionTrack.stepRemove'); }}
          onAdd={onAdd} onCut={onCut} onTranslated={onTranslated}
          onShow={(next) => (next ? show(next) : hide())} onWrite={(next) => void put(next, 'plugin.cut.captionTrack.stepKeywords')} />
      ) : (
        <>
          {tab === 'text' ? basic : (
            <>
              {tab === 'wordart' ? <Section id="caption-scope" title={t('plugin.cut.captionTrack.scopeAll')} bare>{scopeBar}</Section> : null}
              {/* a text's inspector, its one part shown */}
              <InspectorWorkspaceContext.Provider value={tab === 'motion' ? MOTION_PART : WORDART_PART}>
                <TextInspector key={model.id} texts={hosts.map((host) => ({ host }))} commit={commit} captions={{
                  words: <WordEffects vtt={vtt} onWrite={(next) => {
                    void put(next, 'plugin.cut.captionTrack.stepLook').then(() => { if (wordEffectOf(next(vtt)).id !== 'none') showMotion('whole'); });
                  }} />,
                  hasWords: wordEffectOf(vtt).id !== 'none',
                  scope: scopeBar,
                  plain: { on: plainNow, put: () => preset(null) },
                  looks: (
                    <>
                      {savedTiles.length ? (
                        <Section id="wordart-mine" title={t('plugin.cut.captionTrack.savedLook')} aside={keepLook}>
                          <LooksGrid label={t('plugin.cut.captionTrack.savedLook')} looks={savedTiles} on={presetOn} none={false} onPick={preset} />
                        </Section>
                      ) : null}
                      <Section id="wordart-basic" title={t('plugin.cut.wordsLook.basic')} aside={savedTiles.length ? null : keepLook}>
                        <LooksGrid label={t('plugin.cut.wordsLook.basic')} looks={presets} on={presetOn} onPick={preset} data-caption-presets="" />
                      </Section>
                    </>
                  ),
                }} />
              </InspectorWorkspaceContext.Provider>
            </>
          )}
        </>
      )}
    </InspectorPanel>
  );
}

/** OpenFilm's caption looks (lib/film-subtitle), each its variables, read once. */
let presetsRead: { id: string; vars: Record<string, string> }[] | null = null;
const PRESETS = () => presetsRead ??= Object.keys(FILM_SUBTITLE_LOOKS).map((id) => ({ id, vars: captionLookVars(id) }));

/** The parts of a text's inspector shown here, each alone. */
const alone = (active: string) => ({ active, register: () => {}, remove: () => {} });
const MOTION_PART = alone('motion');
const WORDART_PART = alone('wordart');

/**
 * A caption's words edited as an editor's lines are: Enter cuts it in two at the caret (`split`: whether it could;
 * where it could not, at an end of them, the words are done with and kept); Backspace at their start joins it to the
 * caption before it, Delete at their end the one after it (`join`: whether it could; where it could not, the key does
 * nothing). Shift+Enter is a new line in it. An input method's keys (picking the characters being composed) are its own.
 */
function lineKeys(e: React.KeyboardEvent<HTMLTextAreaElement>, split: (words: string, at: number) => boolean, join: (words: string, side: 'previous' | 'next') => boolean) {
  if (e.altKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
  const box = e.currentTarget;
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    if (!split(box.value, box.selectionStart)) box.blur();
    return;
  }
  if (e.shiftKey || box.selectionStart !== box.selectionEnd) return;
  const side = e.key === 'Backspace' && box.selectionStart === 0 ? 'previous' : e.key === 'Delete' && box.selectionEnd === box.value.length ? 'next' : null;
  if (side && join(box.value, side)) e.preventDefault();
}

/** Where a caption's words box is typed in again: `at` a place in its words, once they are `words` (when given). */
type TypeAgain = { at: number; words?: string };

/**
 * A caption's words box typed in again (the second half of a caption Enter cut in two, at its start; the caption a
 * join made, where its two met): once its words are the ones written, the caret put there.
 */
function useTypeAgain(box: React.RefObject<HTMLTextAreaElement | null>, again: TypeAgain | null, draft: string, onTyping?: () => void) {
  React.useEffect(() => {
    if (!again || !box.current || (again.words != null && draft !== again.words)) return;
    box.current.focus();
    box.current.setSelectionRange(again.at, again.at);
    onTyping?.();
  }, [again, draft]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * The words of the caption picked, kept on leaving the field (several picked: none to type); Enter cuts it in two,
 * Backspace at their start (Delete at their end) joins it to the caption before (after) it.
 */
function Words({ text, many, onEdit, onSplit, onJoin, typeAgain, onTyping }: {
  text: string; many: number; onEdit: (words: string) => void; onSplit: (words: string, at: number) => boolean;
  onJoin: (words: string, side: 'previous' | 'next') => boolean;
  typeAgain: TypeAgain | null; onTyping: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = React.useState(text);
  React.useEffect(() => setDraft(text), [text]);
  const box = React.useRef<HTMLTextAreaElement | null>(null);
  /* cut in two or joined: what was typed went with it, not to be written back on leaving before the words come */
  const cut = React.useRef(false);
  useTypeAgain(box, typeAgain, draft, () => { cut.current = false; onTyping(); });
  return (
    <textarea ref={box} data-caption-words="" value={draft} disabled={many > 0} rows={3} onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => lineKeys(e, (words, at) => { cut.current = onSplit(words, at); return cut.current; }, (words, side) => { cut.current = onJoin(words, side); return cut.current; })}
      onBlur={() => { if (cut.current) { cut.current = false; return; } if (draft.trim() && draft !== text) onEdit(draft.trim()); else setDraft(text); }}
      placeholder={many ? t('plugin.cut.captionTrack.manyPicked').replace('{n}', String(many)) : t('plugin.cut.textInspector.wordsHint')}
      className={fieldStyles.words} />
  );
}

/**
 * The Captions tab: the track at a glance; its lines numbered, found by a search, each corrected in place, a caption
 * added after it or deleted; with Cut by captions on, lines ticked are cut out of the film; with Keywords on, words of
 * them are picked to stand out; the track translated.
 */
function Lines({ projectId, vtt, src, ids, timeMs, onSeek, onEdit, onSplit, onJoin, onRemove, onAdd, onCut, onTranslated, onShow, onWrite }: {
  projectId: string; vtt: Vtt; src: string; ids: readonly string[]; timeMs: number;
  onSeek: (ms: number) => void; onEdit: (id: string, words: string) => void; onRemove: (ids: ReadonlySet<string>) => void;
  /** Enter in a line's words: it cut in two there, the new one's id and where to type in it (null: it could not be) */
  onSplit: (id: string, words: string, at: number) => TypeAgain & { id: string } | null;
  /** Backspace at the start of a line's words (Delete at their end): it and the line before (after) it as one, its id
      and where to type in it (null: no line there) */
  onJoin: (id: string, words: string, side: 'previous' | 'next') => TypeAgain & { id: string } | null;
  onAdd: (src: string, atMs: number) => Promise<string | null>;
  onCut: (ranges: readonly { startMs: number; endMs: number }[]) => Promise<string | null>;
  onTranslated: (from: string, src: string, language: string) => Promise<string | null>;
  /** The track as it would be on the picture (null: as it is); the track written with other keywords. */
  onShow: (next: Vtt | null) => void; onWrite: (change: (current: Vtt) => Vtt) => void;
}) {
  const t = useT();
  const [q, setQ] = React.useState('');
  const [mode, setMode] = React.useState<'edit' | 'cut' | 'keywords'>('edit');
  const doing = mode === 'cut' ? t('plugin.cut.captionTrack.cutMode') : mode === 'keywords' ? t('plugin.cut.captionTrack.keywords') : null;
  const [problem, setProblem] = React.useState<string | null>(null);
  /* the line Enter just cut off (typed in next, at its start), or the one a join made (where its two met) */
  const [next, setNext] = React.useState<TypeAgain & { id: string } | null>(null);
  const query = q.trim().toLowerCase();
  const rows = vtt.cues.map((c, i) => ({ c, n: i + 1, text: cuePlain(c.text) })).filter((r) => !query || r.text.toLowerCase().includes(query));
  const iconBtn = 'grid h-7 w-7 shrink-0 place-items-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]';
  return (
    <div className="flex min-h-0 flex-col gap-2 px-4 pb-5 pt-3">
      <div className="flex items-center gap-1.5">
        {doing ? <span className="min-w-0 flex-1 truncate px-0.5 text-[12px] font-semibold text-[var(--text)]">{doing}</span> : null}
        <label className={`${doing ? 'hidden' : 'flex'} h-7 min-w-0 flex-1 items-center gap-1.5 rounded-[6px] bg-[var(--bg-field)] px-2 text-[var(--text-faint)] focus-within:ring-1 focus-within:ring-[var(--accent)]`}>
          <Search size={13} className="shrink-0" />
          <input data-caption-search="" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('plugin.cut.captionTrack.search')}
            className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]" />
          {q ? <button type="button" aria-label={t('plugin.cut.project.close')} onClick={() => setQ('')} className="shrink-0 hover:text-[var(--text)]"><X size={12} /></button> : null}
        </label>
        <Tooltip label={t('plugin.cut.captionTrack.cutMode')}>
          <button type="button" data-caption-cut-mode="" aria-pressed={mode === 'cut'} aria-label={t('plugin.cut.captionTrack.cutMode')}
            onClick={() => setMode(mode === 'cut' ? 'edit' : 'cut')}
            className={`${iconBtn} ${mode === 'cut' ? 'bg-[var(--bg-picked)] !text-[var(--accent)]' : ''}`}><Scissors size={14} /></button>
        </Tooltip>
        <Tooltip label={t('plugin.cut.captionTrack.keywords')}>
          <button type="button" data-caption-keywords-mode="" aria-pressed={mode === 'keywords'} aria-label={t('plugin.cut.captionTrack.keywords')}
            onClick={() => setMode(mode === 'keywords' ? 'edit' : 'keywords')}
            className={`${iconBtn} ${mode === 'keywords' ? 'bg-[var(--bg-picked)] !text-[var(--accent)]' : ''}`}><Highlighter size={14} /></button>
        </Tooltip>
        <Translate projectId={projectId} src={src} onTranslated={onTranslated} className={iconBtn} />
      </div>
      {mode === 'cut' ? <Transcript vtt={vtt} timeMs={timeMs} onSeek={onSeek} onCut={onCut} onDone={() => setMode('edit')} />
        : mode === 'keywords' ? <Keywords projectId={projectId} vtt={vtt} timeMs={timeMs} onSeek={onSeek} onShow={onShow} onWrite={onWrite} onDone={() => setMode('edit')} /> : (
      <div className="-mx-1 flex flex-col">
        {rows.map(({ c, n, text }) => (
          <CueLine key={c.id} n={n} text={text} on={c.start * 1000 <= timeMs && timeMs < c.end * 1000} picked={ids.includes(c.id)}
            onGo={() => { onSeek(Math.round(c.start * 1000)); setCaptionSelection({ src, ids: new Set([c.id]) }); }}
            onEdit={(words) => onEdit(c.id, words)}
            onSplit={(words, at) => { const cut = onSplit(c.id, words, at); if (cut) setNext(cut); return Boolean(cut); }}
            onJoin={(words, side) => { const joined = onJoin(c.id, words, side); if (joined) setNext(joined); return Boolean(joined); }}
            typeAgain={next?.id === c.id ? next : null} onTyping={() => setNext(null)}
            onAdd={() => { setProblem(null); void onAdd(src, Math.round(c.end * 1000)).then((why) => setProblem(why)); }}
            onRemove={() => onRemove(new Set([c.id]))} />
        ))}
        {!rows.length ? <p className="px-1 py-3 text-[11.5px] text-[var(--text-faint)]">{t('plugin.cut.captionTrack.searchNone')}</p> : null}
      </div>
      )}
      {problem ? <p role="alert" className="text-[11px] text-[var(--err)]">{problem}</p> : null}
    </div>
  );
}

/**
 * One line of the track: its number, its words to correct (kept on leaving the field), lit while it plays. Enter cuts
 * it in two, Backspace at the start of its words (Delete at their end) joins it to the line before (after) it.
 */
function CueLine({ n, text, on, picked, onGo, onEdit, onSplit, onJoin, typeAgain, onTyping, onAdd, onRemove }: {
  n: number; text: string; on: boolean; picked: boolean; onGo: () => void;
  onEdit: (words: string) => void; onSplit: (words: string, at: number) => boolean;
  onJoin: (words: string, side: 'previous' | 'next') => boolean; typeAgain: TypeAgain | null; onTyping: () => void;
  onAdd: () => void; onRemove: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = React.useState(text);
  React.useEffect(() => setDraft(text), [text]);
  const box = React.useRef<HTMLTextAreaElement | null>(null);
  /* cut in two or joined: its words are what the edit made of them, not what was typed before (leaving it, until those
     words come, must not write them back) */
  const cut = React.useRef(false);
  useTypeAgain(box, typeAgain, draft, () => { cut.current = false; onTyping(); });
  const line = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => { if (on) line.current?.scrollIntoView({ block: 'nearest' }); }, [on]);
  const lit = on || picked;
  return (
    <div ref={line} data-caption-line="" className="group flex items-start gap-1.5 border-b border-[var(--border)] px-1 py-1.5">
      <button type="button" onClick={onGo} className={`mt-[4px] w-6 shrink-0 text-right text-[11px] tabular-nums ${lit ? 'text-[var(--accent)]' : 'text-[var(--text-faint)]'}`}>{n}</button>
      <textarea ref={box} value={draft} rows={1} onChange={(e) => setDraft(e.target.value)} onFocus={onGo}
        onKeyDown={(e) => lineKeys(e, (words, at) => { cut.current = onSplit(words, at); return cut.current; }, (words, side) => { cut.current = onJoin(words, side); return cut.current; })}
        onBlur={() => { if (cut.current) { cut.current = false; return; } if (draft.trim() && draft !== text) onEdit(draft.trim()); else setDraft(text); }}
        className={`min-w-0 flex-1 resize-none rounded-[5px] bg-transparent px-1.5 py-0.5 text-[12px] leading-snug outline-none [field-sizing:content] focus:bg-[var(--bg-field)] focus:ring-1 focus:ring-[var(--accent)] ${lit ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`} />
      <span className="mt-px flex shrink-0 gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
        <button type="button" data-caption-add-after="" aria-label={t('plugin.cut.captionTrack.addAfter')} title={t('plugin.cut.captionTrack.addAfter')} onClick={onAdd}
          className="grid h-6 w-6 place-items-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><Plus size={13} /></button>
        <button type="button" data-caption-remove="" aria-label={t('plugin.cut.subtitleRow.delete')} title={t('plugin.cut.subtitleRow.delete')} onClick={onRemove}
          className="grid h-6 w-6 place-items-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--err)]"><Trash2 size={13} /></button>
      </span>
    </div>
  );
}

/** Translate the track: another caption track in that language, made by the agent or a service that translates. */
function Translate({ projectId, src, onTranslated, className }: {
  projectId: string; src: string; className: string;
  onTranslated: (from: string, src: string, language: string) => Promise<string | null>;
}) {
  const t = useT();
  const ui = useLanguage();
  const [open, setOpen] = React.useState(false);
  const [state, setState] = React.useState<{ busy: string | null; error: string | null; connect: boolean }>({ busy: null, error: null, connect: false });
  const named = React.useMemo(() => { try { return new Intl.DisplayNames([ui], { type: 'language' }); } catch { return null; } }, [ui]);
  const nameOf = (code: string) => named?.of(code) ?? FILM_SUBTITLE_LANGUAGES.find((item) => item.code === code)?.native ?? code;
  const run = async (language: string) => {
    setState({ busy: language, error: null, connect: false });
    const res = await fetch(`/api/plugins/film/projects/${encodeURIComponent(projectId)}/caption-tracks/translate`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ src, language }),
    }).catch(() => null);
    const body = await res?.json().catch(() => ({})) as { src?: string; error?: string; code?: string } | undefined;
    if (!res?.ok || !body?.src) { setState({ busy: null, error: body?.error ?? 'network', connect: body?.code === 'no-translator' }); return; }
    const why = await onTranslated(src, body.src, language);
    setState({ busy: null, error: why, connect: false });
    if (!why) setOpen(false);
  };
  const failure = state.connect ? (studioHost?.agents ? 'plugin.cut.timeline.subtitleTranslateAgent' : 'plugin.cut.timeline.subtitleTranslateConnect') : 'plugin.cut.timeline.subtitleTranslateFailed';
  return (
    <Popover open={open} onOpenChange={setOpen} align="end" trigger={(
      <Tooltip label={t('plugin.cut.captionTrack.translate')}>
        <button type="button" data-caption-translate="" aria-label={t('plugin.cut.captionTrack.translate')} aria-expanded={open} onClick={() => setOpen(!open)}
          className={`${className} ${open ? 'bg-[var(--bg-picked)] !text-[var(--accent)]' : ''}`}>
          {state.busy ? <Loader2 size={14} className="animate-spin" /> : <Languages size={14} />}
        </button>
      </Tooltip>
    )}>
      {/* the popup menu (globals.css .of-menu): what it is for over the languages; the one being made keeps its ink
          while the others wait */}
      <div className="of-menu flex w-[220px] flex-col">
        <p className="of-menu-header pb-1">{t('plugin.cut.captionTrack.translateWhy')}</p>
        <div className="flex max-h-[240px] flex-col overflow-y-auto">
          {FILM_SUBTITLE_LANGUAGES.map((l) => (
            <button key={l.code} type="button" disabled={!!state.busy} onClick={() => void run(l.code)}
              className={`of-menu-item ${state.busy === l.code ? 'opacity-100' : ''}`}>
              <span className="min-w-0 flex-1 truncate">{nameOf(l.code)}</span>
              {state.busy === l.code ? <Loader2 size={12} className="shrink-0 animate-spin text-[var(--menu-muted)]" /> : null}
            </button>
          ))}
        </div>
        {state.error ? <p role="alert" title={state.error} className="of-menu-header text-[var(--err)]">{t(failure)}</p> : null}
      </div>
    </Popover>
  );
}
