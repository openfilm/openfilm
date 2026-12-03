/**
 * The inspector of a line of words made with the library's text component (lib/text-look): three categories of its
 * own. Text: its words, font, size, weight, color, edge, box, alignment and spacing. Word art: the library's looks,
 * one click each (the one it has lit). Motion: how it comes in, moves while shown and goes out, each with its time.
 * Every field paints the picture while dragged or picked and writes when let go, as the inspector's fields do.
 */
import * as React from 'react';
import { Ban, Plus } from 'lucide-react';
import { useLanguage, useLibraryAdded, useLibraryIndex, useT } from 'openfilm/studio/react';
import { joinFontFamily, splitFontFamily } from '../lib/font-styles';
import { inLibrary, nameOf, posterUrl, setAdded, type LibraryItem } from 'openfilm/studio';
import { currentOf, LOOK_VARS, MOTION_VARS, packToAdd, runValue, styleRuns, TEXT_DEFAULTS, textRuns, textVars, textWords, withLook, withMotion, withoutRunKeys, withRuns, withVars, withWords, type MotionSlot, type RunKey, type TextRun } from '@openfilm/film/page';
import { SavedLookTiles, TextStyleSample, useSavedLooks } from '@openfilm/film/page';
import { ColorField, FIELD, MIXED, NumField, Row, Section, Segmented, SelectField } from './inspector-fields';
import { FontFamilyPicker } from './FontFamilyPicker';
import { Tooltip } from 'openfilm/studio/ui';
import { FontScopeContext } from '../lib/use-fonts';
import type { PropsHost } from './PropertiesSection';

type Overrides = Record<string, unknown>[];
const ROOT = { at: ':root' };
const num = (v: string | undefined) => { const n = Number.parseFloat(v ?? ''); return Number.isFinite(n) ? n : undefined; };
const MOTION_SLOTS: MotionSlot[] = ['in', 'loop', 'out'];
/** Characters a stretch of words has, as a text box counts its positions (UTF-16) turned into characters. */
const charsTo = (text: string, at: number) => [...text.slice(0, at)].length;
/** What a word-art look sets of what characters can have on their own: theirs gives way to the look's. */
const LOOK_RUN_KEYS: RunKey[] = ['fontFamily', 'fontWeight', 'color'];

/**
 * `boxH`: how tall its box is drawn on the picture, so its words' size reads in the film's pixels. `motion` false: no
 * Motion category (a cover is one frame).
 */
export function TextInspector({ host, boxH, commit, motion = true }: { host: PropsHost; boxH?: number | undefined; commit: (next: Overrides) => void | Promise<unknown>; motion?: boolean }) {
  const t = useT();
  const lang = useLanguage();
  const index = useLibraryIndex();
  /* what the clip has now: read again after each write and whenever they change from elsewhere (a side of its box
     pulled on the picture, an undo); the host's overrides are the film's */
  const [, setRev] = React.useState(0);
  const now = JSON.stringify(host.overrides() ?? []);
  const overrides = React.useMemo(() => JSON.parse(now) as Overrides, [now]);
  const vars = textVars(overrides);
  const words = textWords(overrides) ?? '';
  /* some characters styled apart (a host that shows a whole line's overrides: a clip of the film), picked in the words'
     box: the font, size, weight and color then change those characters alone; none picked, the whole line */
  const apart = Boolean(host.previewOverrides);
  const runs = apart ? textRuns(overrides) : [];
  const count = [...words].length;
  const [picked, setPicked] = React.useState<{ from: number; to: number } | null>(null);
  React.useEffect(() => { setPicked(null); }, [host]);
  const range = apart && picked && picked.from < picked.to && picked.to <= count ? picked : null;
  /* a line of words refits its box with each preview: the write shows the new look itself (taken back first, the old
     look would show for a moment) */
  const write = (next: Overrides) => {
    if (host.fits) host.settle?.(); else host.preview(ROOT, null);
    const done = commit(next);
    setRev((r) => r + 1);
    return Promise.resolve(done);
  };
  /* a motion changed, or its time: played on the picture, so it is seen */
  const writeMotion = (next: Overrides, slot: MotionSlot) => { void write(next).then(() => host.playMotion?.(slot)); };
  const setVar = (key: string, value: string) => write(withVars(overrides, { [key]: value }));
  const paint = (key: string, value: string) => host.preview(ROOT, { style: { [key]: value } });
  const revert = () => host.preview(ROOT, null);
  /* the font, size, weight and color: of the characters picked (each a value of their stretch, none where it is the
     line's own), else of the whole line (`line`: its variables), which every character then has */
  const runNext = (key: RunKey, value: string, own: string, line: () => Overrides): Overrides => (range
    ? withRuns(overrides, styleRuns(runs, count, range.from, range.to, { [key]: value === own ? null : value }))
    : withoutRunKeys(line(), [key]));
  const runPaint = (key: RunKey, value: string, own: string, line: () => Overrides) => host.previewOverrides?.(runNext(key, value, own, line));
  const runRevert = () => host.previewOverrides?.(null);
  /** What the picked characters (or all of them) have for `key`, the line's `own` where they have none; MIXED: they differ. */
  const runShown = (key: RunKey, own: string): string | typeof MIXED => {
    if (!apart || (!range && !runs.length)) return own;
    return runValue(runs, count, range?.from ?? 0, range?.to ?? 0, key, own) ?? MIXED;
  };
  /* a look put on the whole line: what it sets, every character has */
  const looked = (next: Overrides) => (apart ? withoutRunKeys(next, LOOK_RUN_KEYS) : next);

  const looks = (index?.items ?? []).filter((i) => i.kind === 'textstyle' && i.group === 'wordart');
  /* the text animations of the packs in the library (文字动画 and any other's), by their moment; 无 always (OpenFilm's) */
  const added = useLibraryAdded();
  const allMotions = (index?.items ?? []).filter((i) => i.kind === 'textmotion');
  const motions = (slot: MotionSlot) => allMotions.filter((i) => (i.slot ?? i.group) === slot && inLibrary(i, added));
  /* none in the library (its pack taken out): the way to put one back */
  const hasMotions = allMotions.some((i) => inLibrary(i, added) && !Object.values(i.vars ?? {}).includes('none'));
  const motionPack = hasMotions ? null : packToAdd(allMotions, (i) => inLibrary(i, added));
  const look = currentOf(vars, looks, LOOK_VARS);
  /* the person's own looks, saved here or with the captions (the same ones): its look, never its size */
  const [saved, saveLook, dropLook] = useSavedLooks();
  const ownLook = Object.fromEntries(LOOK_VARS.flatMap((k) => (vars[k] != null ? [[k, vars[k]!]] : [])));
  const savedOn = currentOf(vars, saved.map((s) => ({ ...s, vars: Object.fromEntries(LOOK_VARS.flatMap((k) => (s.vars[k] != null ? [[k, s.vars[k]!]] : []))) })), LOOK_VARS)?.id ?? null;
  const fontNow = runShown('fontFamily', vars['--font'] ?? '');
  const family = fontNow === MIXED ? '' : splitFontFamily(fontNow)[0];
  /* a font picked keeps the page's fallbacks after it */
  const withFont = (f: string) => joinFontFamily(f, splitFontFamily(TEXT_DEFAULTS['--font']!)[1]);
  /* a font file of the person's own: put in the project for its lines of words (POST fonts), then on this line */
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
    const font = withFont(body.family);
    await write(runNext('fontFamily', font, vars['--font'] ?? '', () => withVars(overrides, { '--font': font })));
  };
  /* the words' size: the line's `--size`, each stretch's in em of it (so it grows with its box) */
  const sizeOf = boxH ? ((num(vars['--size']) ?? 62) * boxH) / 100 : (num(vars['--size']) ?? 62);
  const sizeNow = runShown('fontSize', '1em');
  const sizeShown = (n: number) => (sizeNow === MIXED ? MIXED : Math.round((num(sizeNow) ?? 1) * n));
  const emOf = (n: number) => `${Math.round((n / sizeOf) * 1000) / 1000}em`;
  const lineSize = (vh: string) => () => withVars(overrides, { '--size': vh });
  const weightNow = runShown('fontWeight', vars['--weight'] ?? '800');
  const lineColor = vars['--fill'] && vars['--fill'] !== 'none' ? 'transparent' : vars['--color']!;
  const colorNow = runShown('color', lineColor);
  const lineFont = (f: string) => () => withVars(overrides, { '--font': f });
  /* what the box's picked characters say (a few of them, the rest cut) */
  const pickedWords = range ? [...words].slice(range.from, range.to).join('').replace(/\s+/g, ' ') : '';
  const apartCount = runs.reduce((n, r) => n + r.to - r.from, 0);

  return (
    <>
      {/* each its own category, which names it: no title of its own (Section bare) */}
      <Section id="text" title={t('plugin.cut.textInspector.text')} bare>
        <WordsBox
          words={words}
          runs={runs}
          picked={range}
          placeholder={t('plugin.cut.textInspector.wordsHint')}
          onPick={apart ? setPicked : undefined}
          onCommit={(next) => { void write(withWords(overrides, next)); }}
        />
        {range ? (
          <div data-text-picked="" className="flex items-center gap-2 rounded-[5px] px-2 py-1.5 text-[11px] leading-[1.45] text-[var(--text)]"
            style={{ background: 'color-mix(in srgb, var(--accent) 14%, transparent)' }}>
            <span className="min-w-0 flex-1">
              {t('plugin.cut.textInspector.picked').replace('{n}', String(range.to - range.from)).replace('{text}', pickedWords.length > 14 ? `${[...pickedWords].slice(0, 12).join('')}…` : pickedWords)}
            </span>
            <button type="button" data-text-whole="" onClick={() => setPicked(null)}
              className="h-5 shrink-0 rounded-[4px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] hover:bg-[var(--bg-hover)]">{t('plugin.cut.textInspector.wholeLine')}</button>
          </div>
        ) : runs.length ? (
          <div data-text-apart="" className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
            <span className="min-w-0 flex-1 truncate">{t('plugin.cut.textInspector.apart').replace('{n}', String(apartCount))}</span>
            <button type="button" data-text-clear-apart="" onClick={() => { void write(withRuns(overrides, [])); }}
              className="h-5 shrink-0 rounded-[4px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] hover:bg-[var(--bg-hover)]">{t('plugin.cut.textInspector.clearApart')}</button>
          </div>
        ) : null}
        <Line label={t('plugin.cut.textInspector.font')}>
          <div className="flex gap-1">
            <div className="min-w-0 flex-1">
              <FontFamilyPicker
                label={t('plugin.cut.textInspector.font')}
                value={family}
                placeholder={fontNow === MIXED ? t('plugin.cut.inspector.mixed') : undefined}
                sample={(range ? pickedWords : words) || 'Aa'}
                onPreview={(f) => (apart ? runPaint('fontFamily', withFont(f), vars['--font'] ?? '', lineFont(withFont(f))) : paint('--font', withFont(f)))}
                onRevert={apart ? runRevert : revert}
                onCommit={(f) => { void write(runNext('fontFamily', withFont(f), vars['--font'] ?? '', lineFont(withFont(f)))); }}
                className={FIELD}
              />
            </div>
            {scope ? (
              <Tooltip label={t('plugin.cut.textInspector.addFont')}>
                <button type="button" aria-label={t('plugin.cut.textInspector.addFont')} data-text-add-font="" onClick={() => fontFile.current?.click()}
                  className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-[5px] bg-[var(--bg-field)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                  <Plus size={13} />
                </button>
              </Tooltip>
            ) : null}
            <input ref={fontFile} type="file" accept=".ttf,.otf,.woff,.woff2" hidden
              onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void addFont(file); }} />
          </div>
        </Line>
        {fontProblem ? <div role="alert" className="text-[11px] leading-[1.4] text-[var(--danger,#e5484d)]">{fontProblem}</div> : null}
        <Line label={t('plugin.cut.textInspector.size')}>
          <Row>
            {/* the words' size in the film's pixels (the page keeps it as a share of its box's height, `--size` in vh,
                and the box follows the words); a share where the box is not known */}
            {boxH ? (
              <NumField label={t('plugin.cut.textInspector.size')} value={sizeShown(Math.round(sizeOf))} unit="px" step={1} min={4} max={2000}
                onPreview={(n) => (range ? runPaint('fontSize', emOf(n), '1em', lineSize('')) : apart && runs.length ? runPaint('fontSize', '1em', '1em', lineSize(`${(n * 100) / boxH}vh`)) : paint('--size', `${(n * 100) / boxH}vh`))}
                onRevert={apart ? runRevert : revert}
                onCommit={(n) => { void write(runNext('fontSize', emOf(n), '1em', lineSize(`${Math.round(((n * 100) / boxH) * 100) / 100}vh`))); }} />
            ) : (
              <NumField label={t('plugin.cut.textInspector.size')} value={sizeShown(sizeOf)} unit="%" step={1} min={5} max={100}
                onPreview={(n) => (range ? runPaint('fontSize', emOf(n), '1em', lineSize('')) : apart && runs.length ? runPaint('fontSize', '1em', '1em', lineSize(`${n}vh`)) : paint('--size', `${n}vh`))}
                onRevert={apart ? runRevert : revert}
                onCommit={(n) => { void write(runNext('fontSize', emOf(n), '1em', lineSize(`${n}vh`))); }} />
            )}
            <SelectField label={t('plugin.cut.textInspector.weight')} value={weightNow}
              options={['200', '300', '400', '500', '600', '700', '800', '900'].map((w) => ({ value: w, label: w }))}
              onPreview={(w) => (apart ? runPaint('fontWeight', w, vars['--weight'] ?? '800', () => withVars(overrides, { '--weight': w })) : paint('--weight', w))}
              onRevert={apart ? runRevert : revert}
              onCommit={(w) => { void write(runNext('fontWeight', w, vars['--weight'] ?? '800', () => withVars(overrides, { '--weight': w }))); }} />
          </Row>
        </Line>
        <Line label={t('plugin.cut.textInspector.color')}>
          <ColorField label={t('plugin.cut.textInspector.color')} value={colorNow}
            onPreview={(c) => (apart ? runPaint('color', c, lineColor, () => withVars(overrides, { '--color': c }, ['--fill'])) : paint('--color', c))}
            onCommit={(c) => { void write(runNext('color', c, lineColor, () => withVars(overrides, { '--color': c }, ['--fill']))); }} />
        </Line>
        {/* what never changes for some characters alone: said, when some are picked */}
        {range ? (
          <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-[var(--text-faint)]">
            <span className="shrink-0">{t('plugin.cut.textInspector.wholeOnly')}</span>
            <span className="h-px flex-1 bg-[var(--border)]" />
          </div>
        ) : null}
        <Line label={t('plugin.cut.textInspector.edge')}>
          <Row>
            <NumField label={t('plugin.cut.textInspector.edge')} value={num(vars['--stroke'])} unit="em" step={0.01} min={0} max={0.4}
              onPreview={(n) => paint('--stroke', `${n}em`)} onRevert={revert} onCommit={(n) => setVar('--stroke', `${n}em`)} />
            <ColorField label={t('plugin.cut.textInspector.edgeColor')} value={vars['--stroke-color']!}
              onPreview={(c) => paint('--stroke-color', c)} onCommit={(c) => setVar('--stroke-color', c)} />
          </Row>
        </Line>
        <Line label={t('plugin.cut.textInspector.box')}>
          <ColorField label={t('plugin.cut.textInspector.box')} value={vars['--box']!}
            onPreview={(c) => paint('--box', c)}
            onCommit={(c) => write(withVars(overrides, { '--box': c, ...(num(vars['--box-pad']) ? {} : { '--box-pad': '0.25em 0.55em', '--box-radius': '0.18em' }) }))} />
        </Line>
        <Line label={t('plugin.cut.textInspector.align')}>
          <Segmented label={t('plugin.cut.textInspector.align')} value={vars['--align']!} small
            options={[{ value: 'left', label: t('plugin.cut.textInspector.left') }, { value: 'center', label: t('plugin.cut.textInspector.center') }, { value: 'right', label: t('plugin.cut.textInspector.right') }]}
            onChange={(a) => setVar('--align', a)} />
        </Line>
        <Line label={t('plugin.cut.textInspector.spacing')}>
          <NumField label={t('plugin.cut.textInspector.spacing')} value={num(vars['--spacing'])} unit="em" step={0.01} min={-0.1} max={1}
            onPreview={(n) => paint('--spacing', `${n}em`)} onRevert={revert} onCommit={(n) => setVar('--spacing', `${n}em`)} />
        </Line>
      </Section>

      <Section id="wordart" title={t('plugin.cut.textInspector.wordart')} bare>
        {/* the person's own first (and saving its look as one), then the library's */}
        <div className="flex h-6 items-center justify-between gap-2">
          <span className="truncate text-[11px] text-[var(--text-muted)]">{t('plugin.cut.captionTrack.savedLook')}</span>
          <button type="button" data-text-save-look="" onClick={() => saveLook(ownLook)}
            className="h-6 shrink-0 rounded-[5px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] hover:bg-[var(--bg-hover)]">{t('plugin.cut.captionTrack.saveLook')}</button>
        </div>
        {saved.length ? (
          <div data-text-presets="" className="mb-2 grid grid-cols-[repeat(auto-fill,minmax(38px,1fr))] gap-1.5">
            <SavedLookTiles saved={saved} on={savedOn} onDrop={dropLook}
              onPick={(_, v) => write(looked(withLook(overrides, Object.fromEntries(LOOK_VARS.flatMap((k) => (v[k] != null ? [[k, v[k]!]] : []))))))} />
          </div>
        ) : null}
        <Tiles
          drawn
          items={looks}
          on={look?.id ?? (LOOK_VARS.every((k) => vars[k] === TEXT_DEFAULTS[k]) ? '' : null)}
          none={t('plugin.cut.textInspector.none')}
          lang={lang}
          onPick={(item) => write(looked(withLook(overrides, item?.vars ?? {})))}
        />
      </Section>

      {motion ? <Section id="motion" title={t('plugin.cut.textInspector.motion')} bare>
        {motionPack ? (
          <button type="button" data-add-motions="text" onClick={() => setAdded(motionPack, true)}
            className="flex h-8 items-center justify-center gap-1.5 rounded-md border border-dashed border-[var(--border-strong)] text-[12px] text-[var(--text-muted)] transition hover:border-[var(--text-faint)] hover:text-[var(--text)]">
            <Plus size={13} aria-hidden />{t('plugin.cut.textInspector.addMotions')}
          </button>
        ) : null}
        {MOTION_SLOTS.map((slot) => {
          const [nameKey, timeKey] = MOTION_VARS[slot];
          const items = motions(slot).filter((i) => i.vars?.[nameKey] !== 'none');
          const now = vars[nameKey];
          return (
            <div key={slot} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[var(--text-muted)]">{t(`plugin.cut.textInspector.${slot}`)}</span>
                {now !== 'none' ? (
                  <div className="w-[96px]">
                    {/* how long it takes (a loop: one round of it) */}
                    <NumField label={t('plugin.cut.textInspector.time')} value={num(vars[timeKey])} unit="s" step={0.1} min={0.1} max={5}
                      onCommit={(n) => writeMotion(withVars(overrides, { [timeKey]: `${n}s` }), slot)} />
                  </div>
                ) : null}
              </div>
              <Tiles
                moving
                items={items}
                on={now === 'none' ? '' : items.find((i) => i.vars?.[nameKey] === now)?.id ?? null}
                none={t('plugin.cut.textInspector.none')}
                lang={lang}
                onPick={(item) => (item ? writeMotion(withMotion(overrides, slot, item.vars ?? {}), slot) : void write(withMotion(overrides, slot, { [nameKey]: 'none' })))}
              />
            </div>
          );
        })}
      </Section> : null}
    </>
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
  const shared = 'px-2 py-1.5 text-[12px] leading-[1.5] whitespace-pre-wrap break-words';
  const marks = parts.some((p) => p.pick || p.apart);
  return (
    <div className="relative rounded-[5px] bg-[var(--bg-field)]">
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
        className={`relative block max-h-[160px] min-h-[44px] w-full resize-none overflow-y-auto rounded-[5px] bg-transparent text-[var(--text)] outline-none ring-1 ring-inset ring-transparent focus:ring-[var(--accent)] ${shared}`}
      />
    </div>
  );
}

/** A field with its name before it, as the inspector's other rows are. */
function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[52px_minmax(0,1fr)] items-center gap-2">
      <span className="truncate text-[11px] text-[var(--text-muted)]">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * A grid of the library's looks or motions, each drawn as it is, its words filling its card (lib TextStyleSample): the
 * one on lit, "none" first. A look's cards as large as two a row leave (`drawn`); a motion's three a row, played under
 * the pointer (`moving`).
 */
function Tiles({ items, on, none, lang, drawn, moving, onPick }: {
  items: LibraryItem[]; on: string | null; none: string; lang: ReturnType<typeof useLanguage>; drawn?: boolean; moving?: boolean;
  onPick: (item: LibraryItem | null) => void;
}) {
  const [hover, setHover] = React.useState<string | null>(null);
  const ring = (lit: boolean) => (lit ? 'ring-2 ring-[var(--accent)]' : 'ring-1 ring-[var(--border)] hover:ring-[var(--text-faint)]');
  const label = (lit: boolean) => `mt-1 truncate text-center text-[10.5px] ${lit ? 'font-medium text-[var(--accent)]' : 'text-[var(--text-muted)]'}`;
  return (
    <div className={`grid ${drawn ? 'grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-x-2 gap-y-2.5' : 'grid-cols-3 gap-1.5'}`}>
      <button type="button" onClick={() => onPick(null)} className="min-w-0 text-left">
        <span className={`grid aspect-video place-items-center rounded-[5px] bg-[var(--bg-field)] text-[var(--text-faint)] ${ring(on === '')}`}><Ban size={14} /></span>
        <span className={`block ${label(on === '')}`}>{none}</span>
      </button>
      {items.map((item) => (
        <button key={item.id} type="button" onClick={() => onPick(item)} title={nameOf(item.name, lang)} className="min-w-0 text-left"
          onMouseEnter={() => setHover(item.id)} onMouseLeave={() => setHover(null)}>
          <span className={`relative block aspect-video overflow-hidden rounded-[5px] ${ring(on === item.id)}`}>
            {drawn ? <TextStyleSample vars={item.vars} lang={lang} />
              : moving ? <TextStyleSample lang={lang} moving={item.vars} playing={hover === item.id} />
              : <img src={posterUrl(item)} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />}
          </span>
          <span className={`block ${label(on === item.id)}`}>{nameOf(item.name, lang)}</span>
        </button>
      ))}
    </div>
  );
}
