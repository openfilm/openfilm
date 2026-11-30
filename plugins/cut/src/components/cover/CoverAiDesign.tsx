/**
 * Design with AI, in the cover design's right side (as CapCut's), written to as the app's own chat is: a composer of
 * the same look (its "+" adding pictures to go by, pictures pasted or dropped on it too, Enter sending, a stop while it
 * thinks) with the model it is asked of under it, as under the chat. The cover's own picture goes with each ask unless
 * taken off it. The person's own agent looks at the pictures and answers with a few designs, each one of the templates
 * with its words (and colors) written for this film (Studio's agent-write, the same the canvas writes with); each is
 * drawn here as it would look, and one click puts it on the cover (one step, undone as one). Each ask and its designs
 * stay one under another, as a conversation does; asked again, it designs again.
 */
import React from 'react';
import { ArrowUp, Check, CornerDownLeft, Plus, RotateCcw, Sparkles, Square, Wand2, X } from 'lucide-react';
import { useLanguage, useT } from 'openfilm/studio/react';
import { agentWriteStream, nameOf, writingModel, WRITING_ATTACHMENT_LIMIT } from 'openfilm/studio';
import { Tooltip } from 'openfilm/studio/ui';
import { coversApi, libraryLookPage, type CoverLook } from '@openfilm/film/page';
import { CoverLookPreview, type CoverPictureView } from './CoverAi';

/** A design the AI made: a template, its words by their slot's name, its colors by their custom property, and why. */
export type CoverDesign = { look: string; words: Record<string, string>; colors: Record<string, string>; why: string };
type WritingModel = ReturnType<typeof writingModel.selection>;
/** A picture the person added to go by: drawn here at once, its place in the project once it is there. */
type Added = { id: string; url: string; path: string | null; failed: boolean };
/** One ask and what came of it: its words, the pictures that went with it (their places, and drawn), its designs. */
type Round = {
  id: number; asked: string; paths: readonly string[]; pictures: readonly string[]; mine: number;
  state: 'thinking' | 'done' | 'error'; designs: CoverDesign[]; problem: string | null;
};

const LANGUAGE_NAME: Record<string, string> = { 'zh-CN': 'Simplified Chinese', en: 'English', ja: 'Japanese', ko: 'Korean', es: 'Spanish' };
const TIPS = ['tip_title', 'tip_xhs', 'tip_clean', 'tip_bold'] as const;
/** The composer's words grow with what is written, as the chat's do, up to this tall. */
const FIELD = { least: 22, most: 158 };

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
  const [rounds, setRounds] = React.useState<Round[]>([]);
  const [added, setAdded] = React.useState<Added[]>([]);
  const [withCover, setWithCover] = React.useState(true);
  const [model, setModel] = React.useState<WritingModel>(null);
  const [dropping, setDropping] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);
  const [applied, setApplied] = React.useState<string | null>(null);
  const [applying, setApplying] = React.useState<string | null>(null);
  const stop = React.useRef<AbortController | null>(null);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const files = React.useRef<HTMLInputElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const next = React.useRef(1);
  const urls = React.useRef(new Set<string>());
  React.useEffect(() => () => {
    stop.current?.abort();
    for (const u of urls.current) URL.revokeObjectURL(u);
  }, []);
  const Picker = writingModel.Picker;
  const thinking = rounds.some((r) => r.state === 'thinking');
  const coverOn = withCover && picturePath != null;
  const coverUrl = picture && !picture.page ? picture.url : null;
  const uploading = added.some((a) => !a.path && !a.failed);
  const room = WRITING_ATTACHMENT_LIMIT - (coverOn ? 1 : 0) - added.length;

  /* the words grow with what is written, as the chat's */
  React.useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(FIELD.most, Math.max(FIELD.least, el.scrollHeight))}px`;
  }, [words]);
  /* a new ask, and its designs once they come, scrolled to */
  const last = rounds[rounds.length - 1];
  React.useEffect(() => {
    const el = list.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [rounds.length, last?.state]);
  React.useEffect(() => {
    if (!note) return undefined;
    const timer = window.setTimeout(() => setNote(null), 4000);
    return () => window.clearTimeout(timer);
  }, [note]);

  /* pictures added to go by: drawn here at once, put in the project's assets meanwhile (what the agent is shown) */
  const addFiles = (all: readonly File[]) => {
    const pictures = all.filter((f) => f.type.startsWith('image/'));
    const take = pictures.slice(0, Math.max(0, room));
    if (pictures.length > take.length) setNote(t('plugin.cut.covers.aiTooMany').replace('{n}', String(WRITING_ATTACHMENT_LIMIT)));
    for (const file of take) {
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const url = URL.createObjectURL(file);
      urls.current.add(url);
      setAdded((was) => [...was, { id, url, path: null, failed: false }]);
      void coversApi.upload(projectId, file).then(
        (path) => setAdded((was) => was.map((a) => (a.id === id ? { ...a, path } : a))),
        () => setAdded((was) => was.map((a) => (a.id === id ? { ...a, failed: true } : a))),
      );
    }
    field.current?.focus();
  };
  const unadd = (id: string) => setAdded((was) => was.filter((a) => a.id !== id));

  const update = (id: number, patch: Partial<Round>) => setRounds((was) => was.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const ask = async (round: Omit<Round, 'id' | 'state' | 'designs' | 'problem'>) => {
    stop.current?.abort();
    const control = new AbortController();
    stop.current = control;
    const id = next.current++;
    setRounds((was) => [...was, { ...round, id, state: 'thinking', designs: [], problem: null }]);
    setApplied(null);
    const minutes = Math.floor(filmSeconds / 60), seconds = Math.round(filmSeconds % 60);
    const sent = round.paths.length;
    const theirs = round.mine;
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
      sent > theirs ? 'Image 1 is the cover\'s picture now (a frame of the film or the person\'s own picture): write for what is in it.'
        : picturePath ? 'The cover\'s picture is not attached.' : 'The cover\'s picture is a plain color.',
      ...(theirs ? [`The person attached ${theirs === 1 ? 'a picture' : `${theirs} pictures`} to go by (image${theirs === 1 ? ` ${sent}` : `s ${sent - theirs + 1} to ${sent}`}): follow how ${theirs === 1 ? 'it looks' : 'they look'} (the layout, the type, the colors, the mood), not what is in ${theirs === 1 ? 'it' : 'them'}.`] : []),
      ...(nowLook ? [`Its template now: ${nowLook}${Object.keys(nowWords).length ? `, with the words ${JSON.stringify(nowWords)}` : ''}.`] : []),
      `What the person asks: ${round.asked || (theirs ? 'Design three covers for this film that look like the attached pictures.' : 'Design three different covers for this film.')}`,
    ].join('\n');
    try {
      const { text } = await agentWriteStream(projectId, prompt, [], model ?? undefined, [...round.paths], () => {}, control.signal);
      if (control.signal.aborted) return;
      const made = designsOf(text, looks);
      if (!made.length) throw new Error(t('plugin.cut.covers.aiNoDesign'));
      update(id, { state: 'done', designs: made });
    } catch (e) {
      if (control.signal.aborted) { update(id, { state: 'error', problem: t('plugin.cut.covers.aiStopped') }); return; }
      const code = (e as { body?: { code?: unknown } }).body?.code;
      update(id, { state: 'error', problem: code === 'no-agent' || (e as { status?: number }).status === 409 ? t('plugin.cut.covers.aiNoAgent') : e instanceof Error ? e.message : String(e) });
    }
  };
  /* what is written, with the pictures going with it (they go with this ask, as the chat's do) */
  const send = (said = words.trim()) => {
    if (thinking || uploading) return;
    const mine = added.filter((a) => a.path);
    if (!said && !mine.length) return;
    void ask({
      asked: said, mine: mine.length,
      paths: [...(coverOn ? [picturePath!] : []), ...mine.map((a) => a.path!)],
      pictures: [...(coverOn && coverUrl ? [coverUrl] : []), ...mine.map((a) => a.url)],
    });
    setWords('');
    setAdded([]);
  };
  const again = (r: Round) => { if (!thinking) void ask({ asked: r.asked, paths: r.paths, pictures: r.pictures, mine: r.mine }); };
  const halt = () => stop.current?.abort();
  const use = async (key: string, d: CoverDesign) => {
    if (applying != null) return;
    setApplying(key);
    try { await onApply(d); setApplied(key); } finally { setApplying(null); }
  };
  const canSend = !thinking && !uploading && (words.trim() !== '' || added.some((a) => a.path));

  return (
    <div data-cover-ai-design="" className="flex min-h-0 flex-1 flex-col">
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-2 [scrollbar-gutter:stable]">
        {!rounds.length ? (
          <div className="flex flex-col pt-4">
            <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-[14px] bg-[linear-gradient(135deg,var(--accent),color-mix(in_srgb,var(--accent)_40%,#7a3cff))] text-black shadow-[0_8px_24px_color-mix(in_srgb,var(--accent)_30%,transparent)]">
              <Wand2 size={21} />
            </span>
            <h3 className="text-[19px] font-bold leading-tight tracking-[-.01em] text-[var(--text)]">{t('plugin.cut.covers.aiHello')}</h3>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-muted)]">{t('plugin.cut.covers.aiHelloSub')}</p>
            <div className="mt-5 flex flex-col gap-2">
              {TIPS.map((k) => (
                <button key={k} type="button" onClick={() => send(t(`plugin.cut.covers.${k}`))} disabled={uploading} data-cover-ai-tip={k}
                  className="group flex items-center gap-2.5 rounded-[10px] bg-[var(--bg-field)] px-3 py-2.5 text-left text-[12.5px] text-[var(--text)] ring-1 ring-[var(--border)] transition hover:bg-[var(--bg-hover)] hover:ring-[var(--border-strong)] disabled:opacity-50">
                  <Sparkles size={14} className="shrink-0 text-[var(--accent)]" />
                  <span className="min-w-0 flex-1">{t(`plugin.cut.covers.${k}`)}</span>
                  <ArrowUp size={13} className="shrink-0 rotate-45 text-[var(--text-faint)] opacity-0 transition group-hover:opacity-100" />
                </button>
              ))}
            </div>
          </div>
        ) : rounds.map((r) => (
          <div key={r.id} data-cover-ai-round={r.state} className="flex flex-col gap-3 pb-5 pt-2">
            {/* the ask, as the chat shows a message sent: its pictures, then its words */}
            <div className="flex flex-col items-end gap-1.5">
              {r.pictures.length ? (
                <div className="flex flex-wrap justify-end gap-1.5">
                  {r.pictures.map((u) => <img key={u} src={u} alt="" draggable={false} className="h-12 w-12 rounded-[8px] object-cover ring-1 ring-[var(--border)]" />)}
                </div>
              ) : null}
              {r.asked ? <div className="max-w-[88%] whitespace-pre-wrap rounded-[12px] bg-[var(--chat-message-bg,var(--bg-pressed))] px-3 py-2 text-[13px] leading-snug text-[var(--text)]" data-cover-ai-asked="">{r.asked}</div> : null}
            </div>
            {r.state === 'thinking' ? (
              <>
                <div className="flex items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" />{t('plugin.cut.covers.aiThinking')}
                </div>
                {[0, 1, 2].map((i) => (
                  <span key={i} className="block animate-pulse rounded-[12px] bg-[var(--bg-field)] ring-1 ring-[var(--border)]" style={{ aspectRatio: `${stage.w} / ${stage.h}`, maxHeight: 220, animationDelay: `${i * 160}ms` }} />
                ))}
              </>
            ) : null}
            {r.state === 'error' ? (
              <div className="rounded-[10px] bg-[color-mix(in_srgb,var(--err,#e5484d)_12%,transparent)] px-3 py-2.5 text-[12.5px] leading-relaxed text-[var(--text)] ring-1 ring-[color-mix(in_srgb,var(--err,#e5484d)_40%,transparent)]" role="alert">
                {r.problem}
                <button type="button" onClick={() => again(r)} disabled={thinking} className="mt-2 flex items-center gap-1 text-[12px] font-medium text-[var(--accent)] disabled:opacity-50"><RotateCcw size={12} />{t('plugin.cut.covers.aiAgain')}</button>
              </div>
            ) : null}
            {r.state === 'done' ? r.designs.map((d, i) => {
              const look = looks.find((l) => l.id === d.look)!;
              const key = `${r.id}-${i}`;
              return (
                <div key={key} data-cover-ai-result={d.look} className="overflow-hidden rounded-[12px] bg-[var(--bg-field)] ring-1 ring-[var(--border)]">
                  <button type="button" onClick={() => void use(key, d)} disabled={applying != null} className="group relative block w-full bg-black" style={{ aspectRatio: `${stage.w} / ${stage.h}`, maxHeight: 260 }}>
                    <CoverLookPreview stage={stage} picture={picture} look={libraryLookPage(look)} slots={look.props} words={d.words} colors={d.colors} />
                    <span className="absolute inset-0 z-[7] bg-black/0 transition group-hover:bg-black/15" />
                  </button>
                  <div className="flex items-center gap-2 px-3 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-[var(--text)]">{nameOf(look.name, language)}</span>
                      {d.why ? <span className="mt-0.5 block text-[11.5px] leading-snug text-[var(--text-muted)]">{d.why}</span> : null}
                    </span>
                    <button type="button" onClick={() => void use(key, d)} disabled={applying != null} data-cover-ai-use=""
                      className={`flex h-8 shrink-0 items-center gap-1 rounded-[8px] px-3 text-[12px] font-semibold transition disabled:opacity-50 ${applied === key ? 'bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--accent)]' : 'bg-[var(--accent)] text-black hover:brightness-110'}`}>
                      {applying === key ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-black/70 border-t-transparent" /> : applied === key ? <Check size={13} strokeWidth={3} /> : null}
                      {applied === key ? t('plugin.cut.covers.aiUsed') : t('plugin.cut.covers.aiUse')}
                    </button>
                  </div>
                </div>
              );
            }) : null}
            {r.state === 'done' && r === last ? (
              <button type="button" onClick={() => again(r)} disabled={thinking} className="flex h-9 items-center justify-center gap-1.5 rounded-[9px] text-[12.5px] text-[var(--text-muted)] ring-1 ring-[var(--border)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50" data-cover-ai-again="">
                <RotateCcw size={13} />{t('plugin.cut.covers.aiAgain')}
              </button>
            ) : null}
          </div>
        ))}
      </div>
      {/* the composer, as the chat's: what goes with the ask over the words, "+" at the start of the line, sending at its end */}
      <div className="shrink-0 px-3 pb-3 pt-1">
        <div data-cover-ai-composer=""
          onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true); } }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false); }}
          onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setDropping(false); addFiles([...e.dataTransfer.files]); }}
          className={`rounded-[14px] border bg-[var(--chat-composer-bg,var(--bg-raised))] transition-colors duration-150 ${dropping ? 'border-[var(--accent)]' : 'border-[var(--border)] focus-within:border-[var(--border-strong)]'}`}>
          {coverOn || added.length ? (
            <div className="flex flex-wrap gap-2 px-2.5 pt-2.5" data-cover-ai-pictures="">
              {coverOn ? <Chip url={coverUrl} label={t('plugin.cut.covers.aiCoverPicture')} removeLabel={t('plugin.cut.covers.aiRemovePicture')} onRemove={() => setWithCover(false)} /> : null}
              {added.map((a) => <Chip key={a.id} url={a.url} loading={!a.path && !a.failed} failed={a.failed} removeLabel={t('plugin.cut.covers.aiRemovePicture')} onRemove={() => unadd(a.id)} />)}
            </div>
          ) : null}
          <div className="flex items-end gap-1.5 px-2 py-2.5">
            <Tooltip label={room > 0 ? t('plugin.cut.covers.aiAddPicture') : t('plugin.cut.covers.aiTooMany').replace('{n}', String(WRITING_ATTACHMENT_LIMIT))}>
              <button type="button" aria-label={t('plugin.cut.covers.aiAddPicture')} disabled={room <= 0} onClick={() => files.current?.click()} data-cover-ai-add=""
                className="-my-0.5 flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40 disabled:hover:bg-transparent">
                <Plus size={16} strokeWidth={1.75} />
              </button>
            </Tooltip>
            <textarea ref={field} value={words} rows={1} data-cover-ai-words="" aria-label={t('plugin.cut.covers.aiDesign')}
              onChange={(e) => setWords(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
                else if (e.key === 'Escape' && thinking) { e.preventDefault(); e.stopPropagation(); halt(); }
              }}
              onPaste={(e) => {
                const got = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
                if (got.length) { e.preventDefault(); addFiles(got); }
              }}
              placeholder={t('plugin.cut.covers.aiDesignHint')}
              className="block min-w-0 flex-1 resize-none bg-transparent text-[13.5px] leading-[22px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
              style={{ height: FIELD.least }} />
            <Tooltip label={thinking ? t('plugin.cut.covers.aiStop') : t('plugin.cut.covers.aiSend')} shortcut={thinking ? 'Esc' : 'Enter'}>
              <button type="button" aria-label={thinking ? t('plugin.cut.covers.aiStop') : t('plugin.cut.covers.aiSend')} data-cover-ai-send=""
                disabled={!thinking && !canSend} onClick={thinking ? halt : () => send()}
                className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:text-[var(--text-faint)] disabled:hover:bg-transparent">
                {thinking ? <Square size={11} fill="currentColor" /> : <CornerDownLeft size={14} />}
              </button>
            </Tooltip>
          </div>
        </div>
        {/* under it, as under the chat: the model it is asked of; the cover's picture put back once taken off */}
        <div className="flex min-h-[30px] items-center gap-1 px-0.5 pt-1">
          {Picker ? <Picker isolated onSelection={setModel} /> : null}
          <span className="min-w-0 flex-1" />
          {note ? <span className="min-w-0 truncate text-[11.5px] text-[var(--text-faint)]" role="status">{note}</span>
            : picturePath && !withCover ? (
              <button type="button" onClick={() => setWithCover(true)} data-cover-ai-with-cover=""
                className="flex h-7 shrink-0 items-center gap-1 rounded-[7px] px-2 text-[11.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                <Plus size={12} />{t('plugin.cut.covers.aiCoverPicture')}
              </button>
            ) : null}
        </div>
        <input ref={files} type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
      </div>
    </div>
  );
}

/** A picture going with the ask, drawn small: what it is (the cover's own), coming (a spinner), or not taken; × leaves it out. */
function Chip({ url, label, loading = false, failed = false, removeLabel, onRemove }: {
  url: string | null; label?: string; loading?: boolean; failed?: boolean; removeLabel: string; onRemove: () => void;
}) {
  return (
    <span className="group relative h-12 w-12 shrink-0" title={label} data-cover-ai-picture={label ? 'cover' : 'added'}>
      {url
        ? <img src={url} alt={label ?? ''} draggable={false} className={`h-full w-full rounded-[8px] object-cover ring-1 ring-[var(--border)] ${loading ? 'opacity-50' : ''}`} />
        : <span className="block h-full w-full rounded-[8px] bg-[var(--bg-field)] ring-1 ring-[var(--border)]" />}
      {label ? <span className="absolute inset-x-0 bottom-0 truncate rounded-b-[8px] bg-black/60 px-1 text-center text-[9.5px] leading-[14px] text-white">{label}</span> : null}
      {loading ? <span className="absolute inset-0 flex items-center justify-center"><span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" /></span> : null}
      {failed ? <span className="absolute inset-0 flex items-center justify-center rounded-[8px] bg-[color-mix(in_srgb,var(--err,#e5484d)_55%,transparent)] text-[13px] font-bold text-white">!</span> : null}
      <button type="button" aria-label={removeLabel} onClick={onRemove}
        className="absolute -right-1.5 -top-1.5 hidden h-[18px] w-[18px] items-center justify-center rounded-full bg-[var(--bg-raised)] text-[var(--text-muted)] shadow ring-1 ring-[var(--border-strong)] transition hover:text-[var(--text)] group-hover:flex">
        <X size={10} strokeWidth={2.6} />
      </button>
    </span>
  );
}
