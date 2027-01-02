/**
 * The review's right column (in the detail while `task.status === 'review'`): the output preview at 16:9 on
 * black — a real `<video>` when one of the task's outputs or links is a project video the page can play, else its
 * poster (MediaPreview), else the mock's still placeholder, the caption line burned at its lower third — then a strip
 * of the pictures the task made (a poster each, a caption line under), and the transcript of its caption file with the
 * line being said lit. Everything reads the store and the project's files; nothing here writes.
 */
import * as React from 'react';
import { CirclePlay, Scissors } from 'lucide-react';
import { open as openLink, type MediaSources, type ProjectFile } from 'openfilm/studio';
import { MediaPreview } from 'openfilm/studio/ui';
import { useProject, useVideoPlayback } from 'openfilm/studio/react';
import { usePlanStore, useTask } from '../lib/store';
import { useWords } from '../lib/words';
import { Btn, baseName, outIconOf } from './task-ui';

export function ReviewPanel() {
  const panel = usePlanStore((s) => s.panels.detail);
  const w = useWords();
  const task = useTask(panel && panel.id !== 'brief' ? panel.id : null);
  const projectId = usePlanStore((s) => s.projectId);
  const state = useProject(projectId ?? '');
  const [at, setAt] = React.useState(0);

  /* what the task made, as the project's own files where they are in the listing */
  const paths = task ? [...(task.outputs ?? []), ...(task.links ?? []).map((l) => l.path)] : [];
  const seen = new Set<string>();
  const files = paths
    .filter((p) => (seen.has(p) ? false : (seen.add(p), true)))
    .map((p) => state?.files.find((f) => f.path === p))
    .filter((f): f is ProjectFile => !!f);
  const video = files.find((f) => f.kind === 'video') ?? null;
  const still = files.find((f) => f.kind === 'image') ?? null;
  const strip = files.filter((f) => f.kind === 'image').slice(0, 5);
  const captions = files.find((f) => /\.(srt|vtt)$/i.test(f.path)) ?? null;
  const sources = state?.sources ?? null;

  const cues = useCues(captions, sources);
  if (!task) return null;
  const said = cues.find((cue) => at >= cue.start && at <= cue.end) ?? (video ? null : cues[0] ?? null);
  const firstPath = paths[0];

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="mb-2.5 flex items-center gap-2.5">
        <h3 className="flex items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold">
          <CirclePlay size={15} strokeWidth={1.75} className="text-[var(--accent)]" aria-hidden />
          {w('review.preview')}
        </h3>
        <span className="truncate text-[12px] text-[var(--text-faint)]">{w('review.previewSub')}</span>
        <span className="flex-1" />
        {firstPath ? (
          <Btn kind="quiet" sm onClick={() => openLink(firstPath)}>
            <Scissors size={13} strokeWidth={1.75} aria-hidden />
            {w('review.openInEdit')}
          </Btn>
        ) : null}
      </div>
      <Player video={video} still={still} sources={sources} said={said} onTime={setAt} />
      {strip.length && sources ? (
        <div className="mt-2 grid shrink-0 grid-cols-5 gap-1.5">
          {strip.map((file) => (
            <div key={file.path} className="flex min-w-0 flex-col gap-[3px] text-[9.5px] text-[var(--text-faint)]">
              <span className="relative block h-[44px] overflow-hidden rounded-[5px] bg-[var(--bg-field)]">
                <MediaPreview file={file} sources={sources} />
              </span>
              <span className="truncate">{baseName(file.path)}</span>
            </div>
          ))}
        </div>
      ) : null}
      <Transcript cues={cues} said={said} />
    </div>
  );
}

/* ── the player ── */

/** A stand-in for `useVideoPlayback`, which wants a file and sources even before we have them. */
const NO_FILE: ProjectFile = { path: '', name: '', dir: '', size: 0, kind: 'video', mtimeMs: 0 };
const NO_SOURCES = { file: () => '' } as unknown as MediaSources;

function Player({ video, still, sources, said, onTime }: {
  video: ProjectFile | null;
  still: ProjectFile | null;
  sources: MediaSources | null;
  /** the caption line at the moment shown (burned into the placeholder at its lower third, as the mock has it) */
  said: Cue | null;
  onTime: (seconds: number) => void;
}) {
  const w = useWords();
  /* the hook is called the same way whatever we found: without a real video its src never renders */
  const play = useVideoPlayback(video ?? NO_FILE, sources ?? NO_SOURCES);
  return (
    <div className="relative aspect-video shrink-0 overflow-hidden rounded-[10px] bg-[#0f0f10]">
      {video && sources && play.src ? (
        <video
          src={play.src}
          controls
          autoPlay
          onTimeUpdate={(e) => onTime(e.currentTarget.currentTime)}
          onError={play.onError}
          className="size-full"
        />
      ) : still && sources ? (
        <span className="absolute inset-0 block">
          <MediaPreview file={still} sources={sources} />
        </span>
      ) : (
        <span
          className="absolute inset-0 grid place-items-center"
          style={{ background: 'linear-gradient(135deg, #2b2f36 0%, #3d4650 45%, #202328 100%)' }}
        >
          <span aria-hidden className="absolute inset-0" style={{ background: 'radial-gradient(ellipse at 50% 60%, rgba(255,255,255,.12), transparent 60%)' }} />
          {said ? (
            <span
              className="absolute bottom-4 left-1/2 -translate-x-1/2 whitespace-pre-line text-center text-[17px] font-semibold leading-[1.35] text-white"
              style={{ textShadow: '0 1px 2px rgba(0,0,0,.8), 0 0 6px rgba(0,0,0,.6)' }}
            >
              {said.text}
            </span>
          ) : (
            <span className="relative flex items-center gap-2 text-[13px] text-white/60">
              {video ? outIconOf(video.path, 16) : null}
              {video ? baseName(video.path) : w('review.nothing')}
            </span>
          )}
        </span>
      )}
    </div>
  );
}

/* ── the transcript ── */

interface Cue { start: number; end: number; text: string }

/** Seconds in `00:00:18,040` / `00:18.040`. */
function secondsOf(said: string): number {
  const full = /(?:(\d+):)?(\d+):(\d+)[,.](\d+)/.exec(said);
  if (!full) return 0;
  return Number(full[1] ?? 0) * 3600 + Number(full[2]) * 60 + Number(full[3]) + Number(`0.${full[4]}`);
}

/** An SRT or WebVTT text as cues (the tags stripped; blocks without a `-->` skipped). */
export function parseCaptions(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/).filter((line) => line.trim() && !/^WEBVTT$/i.test(line.trim()));
    const at = lines.findIndex((line) => line.includes('-->'));
    if (at < 0) continue;
    const [from, to] = lines[at]!.split('-->').map((side) => secondsOf(side));
    const saidText = lines.slice(at + 1).join('\n').replace(/<[^>]+>/g, '').trim();
    if (saidText) cues.push({ start: from, end: to, text: saidText });
  }
  return cues;
}

function useCues(captions: ProjectFile | null, sources: MediaSources | null): Cue[] {
  const [cues, setCues] = React.useState<Cue[]>([]);
  React.useEffect(() => {
    setCues([]);
    if (!captions || !sources) return;
    let alive = true;
    void fetch(sources.file(captions))
      .then((res) => res.text())
      .then((text) => { if (alive) setCues(parseCaptions(text)); })
      .catch(() => { /* a caption file that cannot be read just leaves the transcript empty */ });
    return () => { alive = false; };
  }, [captions, sources]);
  return cues;
}

function Transcript({ cues, said }: { cues: Cue[]; said: Cue | null }) {
  if (!cues.length) return null;
  return (
    <div className="quiet-scroll mt-2.5 min-h-0 flex-1 overflow-y-auto rounded-[10px] ring-1 ring-inset ring-[var(--border)]">
      {cues.map((cue, i) => (
        <div
          key={`${cue.start}-${i}`}
          className={`grid grid-cols-[60px_1fr] gap-2.5 border-b border-[var(--border)] px-2.5 py-1.5 text-[12px] last:border-b-0 ${cue === said ? 'bg-[var(--accent-soft)]' : ''}`}
        >
          <span className="pt-px font-mono text-[11px] tabular-nums text-[var(--text-faint)]">{clockOf(cue.start)}</span>
          <span className="text-[var(--text)]">{cue.text}</span>
        </div>
      ))}
    </div>
  );
}

/** `61.4` → `01:01`; the transcript's left column. */
function clockOf(seconds: number): string {
  const all = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(all / 3600))}:${two(Math.floor((all % 3600) / 60))}:${two(all % 60)}`;
}
