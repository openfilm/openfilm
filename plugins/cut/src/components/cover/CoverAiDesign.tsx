/**
 * Design with AI, in the cover design's right side (as CapCut's): the person says what they want (or picks one of a
 * few to start from); the person's own agent looks at the cover's picture and answers with a few designs, each one of
 * the templates with its words (and colors) written for this film (Studio's agent-write, the same the canvas writes
 * with); each is drawn here as it would look, and one click puts it on the cover (one step, undone as one). Asked
 * again, it designs again.
 */
import React from 'react';
import { ArrowUp, Check, RotateCcw, Sparkles, Wand2 } from 'lucide-react';
import { useLanguage, useT } from 'openfilm/studio/react';
import { nameOf } from 'openfilm/studio';
import { libraryLookPage, type CoverLook } from '@openfilm/film/page';
import { CoverLookPreview, type CoverPictureView } from './CoverAi';

/** A design the AI made: a template, its words by their slot's name, its colors by their custom property, and why. */
export type CoverDesign = { look: string; words: Record<string, string>; colors: Record<string, string>; why: string };

const LANGUAGE_NAME: Record<string, string> = { 'zh-CN': 'Simplified Chinese', en: 'English', ja: 'Japanese', ko: 'Korean', es: 'Spanish' };
const TIPS = ['tip_title', 'tip_xhs', 'tip_clean', 'tip_bold'] as const;

/** The designs in an answer, the templates and slots it names checked against those there are. */
export function designsOf(text: string, looks: readonly CoverLook[]): CoverDesign[] {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(text.slice(a, b + 1)); } catch { return []; }
  const list = (parsed as { designs?: unknown })?.designs;
  if (!Array.isArray(list)) return [];
  const out: CoverDesign[] = [];
  for (const d of list) {
    const one = d as { look?: unknown; words?: unknown; colors?: unknown; why?: unknown };
    const look = looks.find((l) => l.id === one.look);
    if (!look) continue;
    const slots = look.props ?? [];
    const words: Record<string, string> = {};
    for (const [k, v] of Object.entries((one.words ?? {}) as Record<string, unknown>)) {
      if (typeof v === 'string' && slots.some((s) => s.type === 'text' && s.name === k)) words[k] = v.trim().slice(0, 80);
    }
    const colors: Record<string, string> = {};
    for (const [k, v] of Object.entries((one.colors ?? {}) as Record<string, unknown>)) {
      if (typeof v === 'string' && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))$/i.test(v.trim()) && slots.some((s) => s.type === 'var' && s.var === k)) colors[k] = v.trim();
    }
    out.push({ look: look.id, words, colors, why: typeof one.why === 'string' ? one.why.slice(0, 140) : '' });
    if (out.length >= 4) break;
  }
  return out;
}

export function CoverAiDesign({ projectId, looks, stage, cover, filmTitle, filmSeconds, picture, picturePath, nowLook, nowWords, onApply }: {
  /** the film's project, where its agent is asked */
  projectId: string;
  looks: readonly CoverLook[];
  stage: { w: number; h: number };
  /** the cover's shape and where it is shown, said to the agent */
  cover: { ratio: string; name: string; where: string };
  filmTitle: string;
  filmSeconds: number;
  picture: CoverPictureView;
  /** the cover's picture as the project names it (what the agent looks at); null: a color */
  picturePath: string | null;
  nowLook: string | null;
  nowWords: Readonly<Record<string, string>>;
  onApply: (design: CoverDesign) => Promise<unknown> | void;
}) {
  const t = useT();
  const language = useLanguage();
  const [words, setWords] = React.useState('');
  const [asked, setAsked] = React.useState('');
  const [state, setState] = React.useState<'idle' | 'thinking' | 'done' | 'error'>('idle');
  const [designs, setDesigns] = React.useState<CoverDesign[]>([]);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [applied, setApplied] = React.useState<number | null>(null);
  const [applying, setApplying] = React.useState<number | null>(null);
  const stop = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => stop.current?.abort(), []);

  const ask = async (request: string) => {
    const said = request.trim();
    stop.current?.abort();
    const control = new AbortController();
    stop.current = control;
    setAsked(said);
    setState('thinking');
    setProblem(null);
    setApplied(null);
    const minutes = Math.floor(filmSeconds / 60), seconds = Math.round(filmSeconds % 60);
    const prompt = [
      'You design covers for a video. Reply with JSON only, exactly in this shape and nothing before or after it:',
      '{"designs":[{"look":"<template id>","words":{"<word slot name>":"<text>"},"colors":{"<color slot>":"#rrggbb"},"why":"<one short line>"}]}',
      'Give 3 designs, each with a different template that suits the film, unless the request asks for fewer.',
      'Templates (id: what it looks like. Word slots. Color slots):',
      ...looks.map((l) => `- ${l.id}: ${l.about} Word slots: ${(l.props ?? []).filter((p) => p.type === 'text').map((p) => p.name).join(', ') || 'none'}. Color slots: ${(l.props ?? []).filter((p) => p.type === 'var' && p.var && !/font|serif/i.test(p.var)).map((p) => p.var).join(', ') || 'none'}.`),
      `Write every word in ${LANGUAGE_NAME[language] ?? 'the language of the request'}: short and punchy, readable at a small size (a title at most 8 Chinese characters or 5 English words a line), no emoji, no hashtags. Fill every word slot of the template; leave out a slot by giving it "".`,
      'Colors are optional: only where they make the cover stand out, as hex. "why" says in a few words, in the same language, what the design does.',
      `The cover: ${cover.ratio} ${cover.name} (${stage.w}×${stage.h}), shown on ${cover.where}.`,
      `The film: "${filmTitle}", ${minutes}:${String(seconds).padStart(2, '0')} long.`,
      picturePath ? 'The attached picture is the cover\'s picture now (a frame of the film or the person\'s own picture): write for what is in it.' : 'The cover\'s picture is a plain color.',
      ...(nowLook ? [`Its template now: ${nowLook}${Object.keys(nowWords).length ? `, with the words ${JSON.stringify(nowWords)}` : ''}.`] : []),
      `What the person asks: ${said || 'Design three different covers for this film.'}`,
    ].join('\n');
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/agent-write`, {
        method: 'POST', signal: control.signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt, attachments: picturePath ? [picturePath] : [], stream: true }),
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({})) as { error?: string; code?: string };
        throw Object.assign(new Error(body.error ?? `${res.status}`), { code: body.code });
      }
      const reader = res.body.getReader();
      const decode = new TextDecoder();
      let buffer = '', text = '';
      for (;;) {
        // eslint-disable-next-line no-await-in-loop
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decode.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const got = JSON.parse(line) as { delta?: string; text?: string; error?: string; code?: string };
          if (got.error) throw Object.assign(new Error(got.error), { code: got.code });
          if (got.delta) text += got.delta;
          if (got.text != null) text = got.text;
        }
      }
      if (control.signal.aborted) return;
      const made = designsOf(text, looks);
      if (!made.length) throw new Error(t('plugin.cut.covers.aiNoDesign'));
      setDesigns(made);
      setState('done');
    } catch (e) {
      if (control.signal.aborted) return;
      const code = (e as { code?: string })?.code;
      setProblem(code === 'no-agent' ? t('plugin.cut.covers.aiNoAgent') : e instanceof Error ? e.message : String(e));
      setState('error');
    }
  };
  const send = () => { if (state === 'thinking') return; void ask(words); setWords(''); };
  const use = async (i: number) => {
    const d = designs[i];
    if (!d || applying != null) return;
    setApplying(i);
    try { await onApply(d); setApplied(i); } finally { setApplying(null); }
  };

  return (
    <div data-cover-ai-design="" className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-2 [scrollbar-gutter:stable]">
        {state === 'idle' ? (
          <div className="flex flex-col pt-4">
            <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-[14px] bg-[linear-gradient(135deg,var(--accent),color-mix(in_srgb,var(--accent)_40%,#7a3cff))] text-black shadow-[0_8px_24px_color-mix(in_srgb,var(--accent)_30%,transparent)]">
              <Wand2 size={21} />
            </span>
            <h3 className="text-[19px] font-bold leading-tight tracking-[-.01em] text-[var(--text)]">{t('plugin.cut.covers.aiHello')}</h3>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-muted)]">{t('plugin.cut.covers.aiHelloSub')}</p>
            <div className="mt-5 flex flex-col gap-2">
              {TIPS.map((k) => (
                <button key={k} type="button" onClick={() => void ask(t(`plugin.cut.covers.${k}`))} data-cover-ai-tip={k}
                  className="group flex items-center gap-2.5 rounded-[10px] bg-[var(--bg-field)] px-3 py-2.5 text-left text-[12.5px] text-[var(--text)] ring-1 ring-[var(--border)] transition hover:bg-[var(--bg-hover)] hover:ring-[var(--border-strong)]">
                  <Sparkles size={14} className="shrink-0 text-[var(--accent)]" />
                  <span className="min-w-0 flex-1">{t(`plugin.cut.covers.${k}`)}</span>
                  <ArrowUp size={13} className="shrink-0 rotate-45 text-[var(--text-faint)] opacity-0 transition group-hover:opacity-100" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 pt-2">
            {asked ? (
              <div className="self-end rounded-[12px] rounded-br-[4px] bg-[var(--bg-pressed)] px-3 py-2 text-[12.5px] leading-snug text-[var(--text)]" data-cover-ai-asked="">{asked}</div>
            ) : null}
            {state === 'thinking' ? (
              <>
                <div className="flex items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" />{t('plugin.cut.covers.aiThinking')}
                </div>
                {[0, 1, 2].map((i) => (
                  <span key={i} className="block animate-pulse rounded-[12px] bg-[var(--bg-field)] ring-1 ring-[var(--border)]" style={{ aspectRatio: `${stage.w} / ${stage.h}`, maxHeight: 220, animationDelay: `${i * 160}ms` }} />
                ))}
              </>
            ) : null}
            {state === 'error' ? (
              <div className="rounded-[10px] bg-[color-mix(in_srgb,var(--err,#e5484d)_12%,transparent)] px-3 py-2.5 text-[12.5px] leading-relaxed text-[var(--text)] ring-1 ring-[color-mix(in_srgb,var(--err,#e5484d)_40%,transparent)]" role="alert">
                {problem}
                <button type="button" onClick={() => void ask(asked)} className="mt-2 flex items-center gap-1 text-[12px] font-medium text-[var(--accent)]"><RotateCcw size={12} />{t('plugin.cut.covers.aiAgain')}</button>
              </div>
            ) : null}
            {state === 'done' ? designs.map((d, i) => {
              const look = looks.find((l) => l.id === d.look)!;
              return (
                <div key={`${d.look}-${i}`} data-cover-ai-result={d.look} className="overflow-hidden rounded-[12px] bg-[var(--bg-field)] ring-1 ring-[var(--border)]">
                  <button type="button" onClick={() => void use(i)} disabled={applying != null} className="group relative block w-full bg-black" style={{ aspectRatio: `${stage.w} / ${stage.h}`, maxHeight: 260 }}>
                    <CoverLookPreview stage={stage} picture={picture} look={libraryLookPage(look)} slots={look.props} words={d.words} colors={d.colors} />
                    <span className="absolute inset-0 z-[7] bg-black/0 transition group-hover:bg-black/15" />
                  </button>
                  <div className="flex items-center gap-2 px-3 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-[var(--text)]">{nameOf(look.name, language)}</span>
                      {d.why ? <span className="mt-0.5 block text-[11.5px] leading-snug text-[var(--text-muted)]">{d.why}</span> : null}
                    </span>
                    <button type="button" onClick={() => void use(i)} disabled={applying != null} data-cover-ai-use=""
                      className={`flex h-8 shrink-0 items-center gap-1 rounded-[8px] px-3 text-[12px] font-semibold transition disabled:opacity-50 ${applied === i ? 'bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--accent)]' : 'bg-[var(--accent)] text-black hover:brightness-110'}`}>
                      {applying === i ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-black/70 border-t-transparent" /> : applied === i ? <Check size={13} strokeWidth={3} /> : null}
                      {applied === i ? t('plugin.cut.covers.aiUsed') : t('plugin.cut.covers.aiUse')}
                    </button>
                  </div>
                </div>
              );
            }) : null}
            {state === 'done' ? (
              <button type="button" onClick={() => void ask(asked)} className="flex h-9 items-center justify-center gap-1.5 rounded-[9px] text-[12.5px] text-[var(--text-muted)] ring-1 ring-[var(--border)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]" data-cover-ai-again="">
                <RotateCcw size={13} />{t('plugin.cut.covers.aiAgain')}
              </button>
            ) : null}
          </div>
        )}
      </div>
      <div className="shrink-0 border-t border-[var(--border)] p-3">
        <div className="rounded-[12px] bg-[var(--bg-field)] ring-1 ring-[var(--border)] transition focus-within:ring-[var(--accent)]">
          <textarea value={words} onChange={(e) => setWords(e.target.value)} rows={2} data-cover-ai-words=""
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
            placeholder={t('plugin.cut.covers.aiDesignHint')}
            className="block w-full resize-none bg-transparent px-3 pt-2.5 text-[12.5px] leading-snug text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]" />
          <div className="flex items-center justify-between px-2 pb-2">
            <span className="pl-1 text-[11px] text-[var(--text-faint)]">{picturePath ? t('plugin.cut.covers.aiSeesPicture') : ''}</span>
            <button type="button" aria-label={t('plugin.cut.covers.aiSend')} disabled={state === 'thinking'} onClick={send} data-cover-ai-send=""
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent)] text-black transition hover:brightness-110 disabled:bg-[var(--bg-pressed)] disabled:text-[var(--text-faint)]">
              {state === 'thinking' ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <ArrowUp size={15} strokeWidth={2.4} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
