/**
 * The inspector of lines of words made with the library's text component (lib/text-look), one or several picked
 * together. Text: what it says (and having it read aloud), ready looks a click each, its letters (font, size, weight,
 * italic, underline, case, one color or several), how its lines go (alignment, across or down, spacing, an arc), and
 * what is around them (an edge, a box, a shadow, a glow), each with its settings under it while it is on. Word art: all
 * the looks, the person's own, OpenFilm's and the library's. Motion: how it comes in, goes out and moves while shown
 * (MotionSwitch), each with its time.
 *
 * Every field shows what it does on the picture while it is dragged or picked and writes once when let go; what several
 * lines have different is "Mixed", and a change goes to each of them. Some characters of one line can be picked in its
 * words: their font, size, weight, color, italic and underline are then theirs alone.
 */
import * as React from 'react';
import { AudioLines, Ban, ChevronRight, Italic, Plus, Underline } from 'lucide-react';
import { useLanguage, useLibraryAdded, useLibraryIndex, useT } from 'openfilm/studio/react';
import { joinFontFamily, splitFontFamily } from '../lib/font-styles';
import { inLibrary, nameOf, setAdded, useSavedLooks, type LibraryItem } from 'openfilm/studio';
import {
  hasLook, inLook, keptLook, lookOnly, MOTION_VARS, packToAdd, READY_LOOKS, readyLookOf, NO_LOOK, RUN_STYLE, runValue, TEXT_DEFAULTS, textRuns, textVars, textWords,
  withLetters, withLine, withMotion, withRuns, withVars, withWords, type MotionSlot, type RunKey, type TextRun,
} from '@openfilm/film/page';
import { TextStyleSample } from '@openfilm/film/page';
import { FIELD, FieldRow, IconGroup, MIXED, Note, NumField, Section, SectionAction, SelectField, SliderField, Tile, Tiles, fieldStyles, openSection, type FieldApply, type Mixed } from './inspector-fields';
import { FontFamilyPicker } from './FontFamilyPicker';
import { InspectorWorkspaceContext } from './InspectorWorkspace';
import { CAPTION_MOTION_PARTS, MOTION_PARTS, MotionSwitch, useMotionPart } from './MotionSwitch';
import { FontScopeContext } from '../lib/use-fonts';
import { wordArt } from '../lib/word-art';
import { CaseField, common, FillField, hasCase, LayoutFields, LooksGrid, PartsFields, type ReadyLookTile, type Vars, type WordsModel } from './WordsLook';
import type { PropsHost } from './PropertiesSection';

type Overrides = Record<string, unknown>[];
const num = (v: string | undefined) => { const n = Number.parseFloat(v ?? ''); return Number.isFinite(n) ? n : undefined; };
/** Characters a stretch of words has, as a text box counts its positions (UTF-16) turned into characters. */
const charsTo = (text: string, at: number) => [...text.slice(0, at)].length;

/** A line of words: its clip's page, and how tall its box is drawn on the picture, so its words' size reads in the film's pixels. */
export interface WordsClip { host: PropsHost; boxH?: number | undefined }

/**
 * `texts`: the lines picked; `commit` has each one's overrides, in their order, for one step. `motion` false: no
 * Motion category (a cover is one frame). `captions`: the words are captions', whose own inspector has their text and
 * letters (CaptionInspector): the looks made for those come first, their words' own way of coming is the first of their
 * motions, `scope` says which of them the others are for, and `plain` whether they have no look and takes theirs off.
 */
export function TextInspector({ texts, commit, motion = true, captions }: {
  texts: readonly WordsClip[];
  commit: (next: readonly Overrides[]) => void | Promise<unknown>;
  motion?: boolean;
  captions?: { words: React.ReactNode; hasWords: boolean; scope: React.ReactNode; looks: React.ReactNode; plain: { on: boolean; put: () => void } };
}) {
  const t = useT();
  const lang = useLanguage();
  const index = useLibraryIndex();
  /* what the clips have now: read again after each write and whenever they change from elsewhere (a side of its box
     pulled on the picture, an undo); the hosts' overrides are the film's */
  const [, setRev] = React.useState(0);
  const now = JSON.stringify(texts.map(({ host }) => host.overrides() ?? []));
  const each = React.useMemo(() => JSON.parse(now) as Overrides[], [now]);
  const all = React.useMemo(() => each.map((overrides) => textVars(overrides)), [each]);
  const one = texts.length === 1 ? texts[0]!.host : null;
  const words = one ? textWords(each[0]) ?? '' : '';
  /* some characters styled apart (a host that shows a whole line's overrides: a clip of the film), picked in the words'
     box: the font, size, weight, color, italic and underline then change those characters alone; none picked, the whole
     line */
  const apart = texts.every(({ host }) => host.previewOverrides);
  const runsOf = each.map((overrides) => (apart ? textRuns(overrides) : []));
  const countOf = each.map((overrides) => [...(textWords(overrides) ?? '')].length);
  const [picked, setPicked] = React.useState<{ from: number; to: number } | null>(null);
  React.useEffect(() => { setPicked(null); }, [one]);
  const range = one && apart && picked && picked.from < picked.to && picked.to <= countOf[0]! ? picked : null;

  type Make = (overrides: Overrides, i: number) => Overrides;
  const show = (make: Make) => { each.forEach((overrides, i) => texts[i]!.host.previewOverrides?.(make(overrides, i))); };
  const hide = () => { for (const { host } of texts) host.previewOverrides?.(null); };
  /* the box of a line refits with each preview, and the write shows the new look itself (taken back first, the old look
     would show for a moment) */
  const write = (make: Make) => {
    const next = each.map(make);
    if (JSON.stringify(next) === now) { hide(); return Promise.resolve(); }
    for (const { host } of texts) host.settle?.();
    /* not written: as it was again (its reason is said by who writes) */
    const done = Promise.resolve(commit(next)).then((failed) => { if (typeof failed === 'string') hide(); });
    setRev((r) => r + 1);
    return done;
  };
  const ids = texts.map(({ host }, i) => host.id ?? String(i)).join(' ');
  const model: WordsModel = {
    id: ids,
    all,
    preview: (change) => show((overrides, i) => withLine(overrides, change(all[i]!, i))),
    revert: hide,
    commit: (change) => { void write((overrides, i) => withLine(overrides, change(all[i]!, i))); },
  };
  /* a motion changed, or its time: played on the picture, so it is seen (of several lines, the first) */
  const writeMotion = (make: Make, slot: MotionSlot) => { void write(make).then(() => texts[0]!.host.playMotion?.(slot)); };

  /* the letters: of the characters picked, else of the whole line, each of its characters with it */
  const own = (key: RunKey, i: number) => (key === 'fontSize' ? '1em' : key === 'color' && all[i]!['--fill'] !== 'none' ? 'transparent' : all[i]![RUN_STYLE[key]]!);
  /** What they have for `key`; MIXED: not all the same. */
  const letters = (key: RunKey): string | Mixed => {
    const values = each.map((_, i) => runValue(runsOf[i]!, countOf[i]!, range?.from ?? 0, range?.to ?? 0, key, own(key, i)));
    return values.some((v) => v == null || v !== values[0]) ? MIXED : values[0]!;
  };
  const lettered = (key: RunKey, value: string): Make => (overrides) => withLetters(overrides, key, value, range);
  const letterField = (key: RunKey, css = (value: string) => value) => ({
    onPreview: (value: string) => show(lettered(key, css(value))),
    onRevert: hide,
    onCommit: (value: string) => { void write(lettered(key, css(value))); },
  });

  /* the word art and the text animations of the packs in the library (花字, 文字动画 and any other's); 无 always (OpenFilm's) */
  const added = useLibraryAdded();
  const allLooks = wordArt(index?.items ?? [], Boolean(captions));
  const looks = allLooks.filter((i) => inLibrary(i, added));
  const lookPack = looks.length ? null : packToAdd(allLooks, (i) => inLibrary(i, added));
  const allMotions = (index?.items ?? []).filter((i) => i.kind === 'textmotion');
  const motions = (slot: MotionSlot) => allMotions.filter((i) => (i.slot ?? i.group) === slot && inLibrary(i, added));
  /* none in the library (its pack taken out): the way to put one back */
  const hasMotions = allMotions.some((i) => inLibrary(i, added) && !Object.values(i.vars ?? {}).includes('none'));
  const motionPack = hasMotions ? null : packToAdd(allMotions, (i) => inLibrary(i, added));
  const wears = (look: Vars) => all.every((vars) => hasLook(vars, look));
  const lookOn = looks.find((item) => wears(lookOnly(item.vars ?? {})))?.id ?? (wears({}) ? '' : null);
  const putOn = (vars: Vars) => { void write((overrides) => inLook(overrides, vars)); };
  /* the person's own looks, saved here or with the captions (the same ones): its look, never its size */
  const [saved, saveLook, dropLook] = useSavedLooks();
  const savedTiles: ReadyLookTile[] = saved.map((s) => ({ id: s.id, name: t('plugin.cut.captionTrack.savedLook'), vars: lookOnly(s.vars), drop: () => dropLook(s.id) }));
  const savedOn = savedTiles.find((s) => wears(s.vars))?.id ?? null;
  /* OpenFilm's own: how the letters are painted, over any font */
  const readyTiles: ReadyLookTile[] = READY_LOOKS.map((look) => ({ id: look.id, name: t(`plugin.cut.looks.${look.id}`), vars: look.vars }));
  const readyNow = common(all, readyLookOf);
  const readyOn = readyNow === MIXED ? null : readyNow;
  const paintOn = (vars: Vars) => { void write((overrides) => withLine(overrides, { ...vars })); };
  const pickTile = (look: ReadyLookTile | null) => (!look ? paintOn(NO_LOOK) : look.drop ? putOn(look.vars) : paintOn(look.vars));
  const paged = React.useContext(InspectorWorkspaceContext) != null;

  const fontNow = letters('fontFamily');
  const family = fontNow === MIXED ? '' : splitFontFamily(fontNow)[0];
  /* a font picked keeps the page's fallbacks after it */
  const withFont = (f: string) => joinFontFamily(f, splitFontFamily(TEXT_DEFAULTS['--font']!)[1]);
  /* a font file of the person's own: put in the project for its lines of words (POST fonts), then on these */
  const scope = React.useContext(FontScopeContext);
  const fontFile = React.useRef<HTMLInputElement>(null);
  const [fontProblem, setFontProblem] = React.useState<string | null>(null);
  const addFont = async (file: File) => {
    if (!scope) return;
    setFontProblem(null);
    const answer = await fetch(`/api/projects/${encodeURIComponent(scope.projectId)}/fonts?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })
      .catch((e: unknown) => e as Error);
    const body = answer instanceof Response ? await answer.json().catch(() => ({})) as { family?: string; error?: string } : {};
    if (!(answer instanceof Response) || !answer.ok || !body.family) {
      setFontProblem(t('plugin.cut.textInspector.addFontFailed').replace('{why}', body.error ?? (answer instanceof Error ? answer.message : String(answer.status))));
      return;
    }
    await write(lettered('fontFamily', withFont(body.family)));
  };
  /* the words' size: the line's `--size` (the page keeps it as a share of its box's height, in vh, and the box follows
     the words), in the film's pixels where the box is known; a stretch's in em of the line's (so it grows with its box) */
  const pixels = texts.every(({ boxH }) => boxH);
  const sizeOf = (i: number) => (num(all[i]!['--size']) ?? 62) * (pixels ? texts[i]!.boxH! / 100 : 1);
  const sizes = each.map((_, i) => { const em = runValue(runsOf[i]!, countOf[i]!, range?.from ?? 0, range?.to ?? 0, 'fontSize', '1em'); return em == null ? null : Math.round((num(em) ?? 1) * sizeOf(i)); });
  const sizeNow = sizes.some((n) => n == null || n !== sizes[0]) ? MIXED : sizes[0]!;
  const sized = (apply: FieldApply): Make => (overrides, i) => {
    const px = sizeOf(i);
    if (range) return withLetters(overrides, 'fontSize', `${Math.round((apply(sizes[i] ?? Math.round(px)) / px) * 1000) / 1000}em`, range);
    return withLine(overrides, { '--size': `${Math.round((apply(Math.round(px)) / (pixels ? texts[i]!.boxH! / 100 : 1)) * 100) / 100}vh` });
  };
  const colorNow = letters('color');
  const italic = letters('fontStyle'), underline = letters('textDecoration');
  const caseNow = common(all, (v) => v['text-transform']!);
  const cased = caseNow !== 'none' || each.some((overrides) => hasCase(textWords(overrides) ?? ''));
  const [part, setPart] = useMotionPart(Boolean(captions));
  /* what the box's picked characters say (a few of them, the rest cut) */
  const pickedWords = range ? [...words].slice(range.from, range.to).join('').replace(/\s+/g, ' ') : '';
  const apartCount = runsOf[0]!.reduce((n, r) => n + r.to - r.from, 0);
  /* a copy of the words' page from before it drew arcs is brought up to the library's as its words are opened
     (lib/text-page); one its maker changed stays as it is, and draws none */
  const [arc, setArc] = React.useState(true);
  React.useEffect(() => {
    let gone = false;
    setArc(true);
    void Promise.all(texts.map(({ host }) => host.arcs?.() ?? true)).then((can) => { if (!gone) setArc(can.every(Boolean)); });
    return () => { gone = true; };
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps

  const keepLook = one ? (
    <button type="button" data-text-save-look="" onClick={() => saveLook(keptLook(all[0]!))} className={fieldStyles.link}><Plus size={13} />{t('plugin.cut.captionTrack.saveLook')}</button>
  ) : null;
  /* one of its ways to move: how long it takes (a loop: one round of it), and the library's motions for it */
  const motionFields = (slot: MotionSlot) => {
    const [nameKey, timeKey] = MOTION_VARS[slot];
    const items = motions(slot).filter((item) => item.vars?.[nameKey] !== 'none');
    const on = common(all, (v) => v[nameKey]!);
    const time = common(all, (v) => num(v[timeKey]) ?? 0.5);
    const timed = (n: number): Make => (overrides) => withVars(overrides, { [timeKey]: `${n}s` });
    return (
      <>
        {captions?.scope}
        <SliderField label={t('plugin.cut.textInspector.time')} value={on === 'none' ? undefined : time} unit="s" step={0.1} min={0.1} max={5} neutral={0.1} disabled={on === 'none'}
          onCommit={(n) => writeMotion(timed(n), slot)} />
        <div className={fieldStyles.gallery}>
          <LookTiles
            label={t(`plugin.cut.clipMotion.${slot}`)}
            items={items}
            on={on === 'none' ? '' : items.find((item) => item.vars?.[nameKey] === on)?.id ?? null}
            none={t('plugin.cut.textInspector.none')}
            lang={lang}
            onPick={(item) => (item ? writeMotion((overrides) => withMotion(overrides, slot, item.vars ?? {}), slot) : void write((overrides) => withMotion(overrides, slot, { [nameKey]: 'none' })))}
          />
        </div>
        {motionPack ? (
          <button type="button" data-add-motions="text" onClick={() => setAdded(motionPack, true)} className={fieldStyles.button}>
            <Plus size={14} aria-hidden />{t('plugin.cut.textInspector.addMotions')}
          </button>
        ) : null}
      </>
    );
  };

  return (
    <>
      {captions ? null : (
        <>
          {/* each its own category, which names it: no title of its own (Section bare) */}
          {one ? (
            <Section id="text" title={t('plugin.cut.textInspector.text')} bare>
              <div>
                <WordsBox
                  words={words}
                  runs={runsOf[0]!}
                  picked={range}
                  placeholder={t('plugin.cut.textInspector.wordsHint')}
                  onPick={apart ? setPicked : undefined}
                  onCommit={(next) => { void write((overrides) => withWords(overrides, next)); }}
                />
                {one.speak ? <ReadAloud words={words} onSpeak={one.speak} /> : null}
              </div>
              {range ? (
                <div data-text-picked="" data-on="" className={fieldStyles.said}>
                  <span>
                    {t('plugin.cut.textInspector.picked').replace('{n}', String(range.to - range.from)).replace('{text}', pickedWords.length > 14 ? `${[...pickedWords].slice(0, 12).join('')}…` : pickedWords)}
                  </span>
                  <button type="button" data-text-whole="" onClick={() => setPicked(null)}>{t('plugin.cut.textInspector.wholeLine')}</button>
                </div>
              ) : runsOf[0]!.length ? (
                <div data-text-apart="" className={fieldStyles.said}>
                  <span className="truncate">{t('plugin.cut.textInspector.apart').replace('{n}', String(apartCount))}</span>
                  <button type="button" data-text-clear-apart="" onClick={() => { void write((overrides) => withRuns(overrides, [])); }}>{t('plugin.cut.textInspector.clearApart')}</button>
                </div>
              ) : null}
            </Section>
          ) : null}
          {/* a few looks a click away, the rest on the looks' own page; where there are no pages, all of them */}
          <Section id="text-looks" title={t('plugin.cut.captionTrack.presets')}
            aside={paged ? <button type="button" data-text-more-looks="" onClick={() => openSection('wordart-basic')} className={fieldStyles.link}>{t('plugin.cut.wordsLook.more')}<ChevronRight size={13} /></button> : null}>
            <LooksGrid label={t('plugin.cut.captionTrack.presets')} looks={paged ? [...savedTiles, ...readyTiles] : readyTiles} on={savedOn ?? readyOn} few={paged} onPick={pickTile} data-text-looks="" />
          </Section>
          <Section id="typography" title={t('plugin.cut.inspector.typography')}>
            <FieldRow label={t('plugin.cut.textInspector.font')} {...(scope ? {
              aux: <SectionAction label={t('plugin.cut.textInspector.addFont')} onClick={() => fontFile.current?.click()}><Plus size={13} /></SectionAction>,
            } : {})}>
              <FontFamilyPicker
                label={t('plugin.cut.textInspector.font')}
                value={family}
                placeholder={fontNow === MIXED ? t('plugin.cut.inspector.mixed') : undefined}
                sample={(range ? pickedWords : words) || 'Aa'}
                {...letterField('fontFamily', withFont)}
                className={FIELD}
              />
              <input ref={fontFile} type="file" accept=".ttf,.otf,.woff,.woff2" hidden
                onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void addFont(file); }} />
            </FieldRow>
            {fontProblem ? <Note bad role="alert">{fontProblem}</Note> : null}
            <FieldRow label={t('plugin.cut.textInspector.size')}>
              <NumField label={t('plugin.cut.textInspector.size')} value={sizeNow} unit={pixels ? 'px' : '%'} step={1} min={pixels ? 4 : 5} max={pixels ? 2000 : 100}
                onPreview={(_, apply) => show(sized(apply))} onRevert={hide} onCommit={(_, apply) => { void write(sized(apply)); }} />
              <SelectField label={t('plugin.cut.textInspector.weight')} value={letters('fontWeight')}
                options={['200', '300', '400', '500', '600', '700', '800', '900'].map((w) => ({ value: w, label: t(`plugin.cut.inspector.weights.w${w}`) }))}
                {...letterField('fontWeight')} />
            </FieldRow>
            <FieldRow label={t('plugin.cut.captionTrack.style')}>
              <IconGroup label={t('plugin.cut.captionTrack.style')} items={[
                { id: 'italic', label: t('plugin.cut.captionTrack.italic'), icon: <Italic size={14} />, on: italic === 'italic', onClick: () => { void write(lettered('fontStyle', italic === 'italic' ? 'normal' : 'italic')); } },
                { id: 'underline', label: t('plugin.cut.captionTrack.underline'), icon: <Underline size={14} />, on: underline === 'underline', onClick: () => { void write(lettered('textDecoration', underline === 'underline' ? 'none' : 'underline')); } },
              ]} />
              {cased && !range ? <CaseField value={caseNow} onChange={(next) => model.commit(() => ({ 'text-transform': next }))} /> : null}
            </FieldRow>
            <FillField model={model} plain={range != null} color={{ value: colorNow, preview: letterField('color').onPreview, commit: letterField('color').onCommit }} />
            {range ? null : <LayoutFields model={model} clip arc={arc} line={num(TEXT_DEFAULTS['line-height'])!} />}
          </Section>
          <Section id="text-edge" title={t('plugin.cut.wordsLook.around')} bare>
            {/* what never changes for some characters alone: said, when some are picked */}
            {range ? <Note>{t('plugin.cut.textInspector.wholeOnly')}</Note> : null}
            <PartsFields model={model} />
          </Section>
        </>
      )}

      {/* the person's own first (and saving its look as one), then OpenFilm's, then the library's */}
      {saved.length && !captions ? (
        <Section id="wordart-mine" title={t('plugin.cut.captionTrack.savedLook')} aside={keepLook}>
          <LooksGrid label={t('plugin.cut.captionTrack.savedLook')} looks={savedTiles} on={savedOn} none={false} onPick={(look) => look && putOn(look.vars)} data-text-presets="" />
        </Section>
      ) : null}
      {captions?.looks ?? (paged ? (
        <Section id="wordart-basic" title={t('plugin.cut.wordsLook.basic')} aside={saved.length ? null : keepLook}>
          <LooksGrid label={t('plugin.cut.wordsLook.basic')} looks={readyTiles} on={readyOn} onPick={pickTile} data-text-basic="" />
        </Section>
      ) : null)}
      <Section id="wordart" title={t('plugin.cut.textInspector.wordart')} aside={paged || saved.length ? null : keepLook}>
        {lookPack ? (
          <button type="button" data-add-wordart="" onClick={() => setAdded(lookPack, true)} className={fieldStyles.button}>
            <Plus size={14} aria-hidden />{t('plugin.cut.textInspector.addWordart')}
          </button>
        ) : null}
        <LookTiles
          drawn
          label={t('plugin.cut.textInspector.wordart')}
          items={looks}
          on={captions?.plain.on ? '' : lookOn}
          none={t('plugin.cut.textInspector.none')}
          lang={lang}
          onPick={(item) => (captions && !item ? captions.plain.put() : putOn(item?.vars ?? {}))}
        />
      </Section>

      {motion ? (
        <Section id="motion" title={t('plugin.cut.clipMotion.title')} bare>
          <MotionSwitch parts={captions ? CAPTION_MOTION_PARTS : MOTION_PARTS} part={part} onChange={setPart}
            has={(way) => (way === 'words' ? Boolean(captions?.hasWords) : all.some((vars) => vars[MOTION_VARS[way][0]] !== 'none'))} />
          {part === 'words' ? captions?.words : motionFields(part)}
        </Section>
      ) : null}
    </>
  );
}

/** Its words read aloud by a voice of the library, the sound put where they are on the film (openfilm/studio speakWords). */
export function ReadAloud({ words, onSpeak }: { words: string; onSpeak: (words: string) => void }) {
  const t = useT();
  return (
    <div className={fieldStyles.foot}>
      <button type="button" data-words-read-aloud="" disabled={!words.trim()} title={t('plugin.cut.wordsLook.readAloudHint')} onClick={() => onSpeak(words.trim())} className={fieldStyles.link}>
        <AudioLines size={13} />{t('plugin.cut.wordsLook.readAloud')}
      </button>
    </div>
  );
}

/**
 * The line's words, typed in (written when the box is left). Characters dragged over are picked (`onPick`): the
 * font, size, weight and color then change them alone, and they stay marked here while those fields are used. Those
 * styled apart are underlined with dots. Their marks are drawn on a copy of the words under the box, laid out as it is.
 */
function WordsBox({ words, runs, picked, placeholder, onPick, onCommit }: {
  words: string; runs: readonly TextRun[]; picked: { from: number; to: number } | null; placeholder: string;
  onPick: ((range: { from: number; to: number } | null) => void) | undefined; onCommit: (words: string) => void;
}) {
  const [value, setValue] = React.useState(words);
  const [focused, setFocused] = React.useState(false);
  const box = React.useRef<HTMLTextAreaElement>(null);
  const under = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { setValue(words); }, [words]);
  const pick = () => {
    const el = box.current;
    if (!el || !onPick) return;
    const from = charsTo(el.value, Math.min(el.selectionStart, el.selectionEnd));
    const to = charsTo(el.value, Math.max(el.selectionStart, el.selectionEnd));
    onPick(from < to ? { from, to } : null);
  };
  /* the marks: the picked characters (when the box is left: it shows its own selection while in it), and those styled
     apart, of the words as typed so far (they keep to their characters as words change: withWords) */
  const chars = [...value];
  const styled = new Set<number>();
  if (value === words) for (const r of runs) for (let i = r.from; i < r.to; i++) styled.add(i);
  const marked = (i: number) => !focused && picked != null && value === words && i >= picked.from && i < picked.to;
  const parts: { text: string; pick: boolean; apart: boolean }[] = [];
  chars.forEach((ch, i) => {
    const pick = marked(i), apart = styled.has(i);
    const last = parts[parts.length - 1];
    if (last && last.pick === pick && last.apart === apart) last.text += ch;
    else parts.push({ text: ch, pick, apart });
  });
  const shared = 'px-[11px] py-[9px] text-[13px] leading-[20px] whitespace-pre-wrap break-words';
  const marks = parts.some((p) => p.pick || p.apart);
  return (
    <div className="relative rounded-[8px] bg-[var(--bg-field)]">
      {marks ? (
        <div ref={under} aria-hidden className={`pointer-events-none absolute inset-0 overflow-hidden text-transparent ${shared}`}>
          {parts.map((p, i) => (p.pick || p.apart ? (
            <span key={i} style={{
              ...(p.pick ? { background: 'color-mix(in srgb, var(--accent) 38%, transparent)', borderRadius: 2 } : {}),
              ...(p.apart ? { textDecorationLine: 'underline', textDecorationStyle: 'dotted', textDecorationColor: 'var(--accent)', textDecorationThickness: '1.5px', textUnderlineOffset: '3px' } : {}),
            }}>{p.text}</span>
          ) : <React.Fragment key={i}>{p.text}</React.Fragment>))}
          {value.endsWith('\n') ? ' ' : null}
        </div>
      ) : null}
      <textarea
        ref={box}
        value={value}
        placeholder={placeholder}
        rows={2}
        data-text-words=""
        onChange={(e) => setValue(e.target.value)}
        onSelect={pick}
        onFocus={() => setFocused(true)}
        onBlur={(e) => { setFocused(false); if (e.target.value !== words) onCommit(e.target.value); }}
        onScroll={(e) => { if (under.current) under.current.scrollTop = e.currentTarget.scrollTop; }}
        style={{ fieldSizing: 'content', scrollbarWidth: 'none' } as React.CSSProperties}
        className={`relative block max-h-[180px] min-h-[58px] w-full resize-none overflow-y-auto rounded-[8px] bg-transparent text-[var(--text)] outline-none ring-[1.5px] ring-inset ring-transparent focus:ring-[var(--accent)] ${shared}`}
      />
    </div>
  );
}

/**
 * The library's looks or motions, each drawn as it is, its words filling its card (lib TextStyleSample): the one on lit,
 * "none" first. A look is `drawn`; a motion stands on its way, and is played under the pointer.
 */
function LookTiles({ label, items, on, none, lang, drawn, onPick }: {
  label: string; items: LibraryItem[]; on: string | null; none: string; lang: ReturnType<typeof useLanguage>; drawn?: boolean;
  onPick: (item: LibraryItem | null) => void;
}) {
  const [hover, setHover] = React.useState<string | null>(null);
  return (
    <Tiles label={label} cols={3} ratio={1.5}>
      <Tile label={none} on={on === ''} onPick={() => onPick(null)}><Ban size={18} strokeWidth={1.4} /></Tile>
      {items.map((item) => (
        <Tile key={item.id} label={nameOf(item.name, lang)} on={on === item.id} onPick={() => onPick(item)} {...(drawn ? {} : { onHover: (over: boolean) => setHover(over ? item.id : null) })}>
          {drawn ? <TextStyleSample vars={item.vars} lang={lang} /> : <TextStyleSample lang={lang} moving={item.vars} playing={hover === item.id} posed />}
        </Tile>
      ))}
    </Tiles>
  );
}
