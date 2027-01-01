/**
 * What the benchmark measures, and how it reads it.
 *
 *   · frames   — in a page (or a frame of one): every animation frame's interval while a scenario runs, and the long
 *                tasks (main thread busy past 50 ms). A frame later than 1.5 intervals of the display is a dropped one.
 *   · video    — each player's own counters and its submission rate to the compositor, independent of page refreshes.
 *   · memory   — the resident memory of the app's whole process tree: main, its pages, its helpers (GPU, network,
 *                Studio's server), Studio's background browser, and the agents' processes.
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

/** Each run owns its observers. Frames of one page may be probed without ever being measured. */
function installProbe() {
  if (window.__bench) return;
  const quality = (v) => {
    const q = v.getVideoPlaybackQuality?.();
    return { total: q?.totalVideoFrames ?? 0, dropped: q?.droppedVideoFrames ?? 0, paused: v.paused };
  };
  function start() {
    const gaps = [], long = [], tracks = new Map();
    let last, raf, observer;
    const tick = (now) => {
      if (last != null) gaps.push(now - last);
      last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    try {
      observer = new PerformanceObserver((list) => { for (const e of list.getEntries()) long.push(e.duration); });
      observer.observe({ type: 'longtask', buffered: false });
    } catch { /* optional */ }

    // Key by element, not DOM position. A cut can replace or reorder players.
    const cancel = (v, row) => {
      if (row.id != null) v.cancelVideoFrameCallback?.(row.id);
      row.id = row.note = null;
    };
    function watch(v) {
      let row = tracks.get(v);
      if (!row) {
        row = { before: quality(v), callbacks: 0, coalesced: 0, frames: 0, ms: 0 };
        tracks.set(v, row);
      }
      cancel(v, row);
      const playing = () => v.isConnected && !v.paused && !v.seeking && !document.hidden;
      if (!v.requestVideoFrameCallback || !playing()) return;
      // Sum first-to-last differences over continuous visible playback runs.
      // Callbacks can be coalesced even with zero dropped video frames.
      let previous;
      const note = (_, meta) => {
        if (row.note !== note) return;
        if (!playing()) { cancel(v, row); return; }
        if (v.checkVisibility?.({ visibilityProperty: true }) === false) previous = null;
        else {
          row.callbacks++;
          if (previous) {
            const frames = meta.presentedFrames - previous.presentedFrames;
            const ms = meta.expectedDisplayTime - previous.expectedDisplayTime;
            if (Number.isFinite(frames) && frames > 0 && Number.isFinite(ms) && ms > 0) {
              row.frames += frames;
              row.ms += ms;
              row.coalesced += frames - 1;
            }
          }
          previous = meta;
        }
        row.id = v.requestVideoFrameCallback(note);
      };
      row.note = note;
      row.id = v.requestVideoFrameCallback(note);
    }
    const changed = ({ type, target }) => {
      // Buffering emits playing again without a pause. Keep the stall in the measurement.
      if (target.tagName === 'VIDEO' && !(type === 'playing' && tracks.get(target)?.note)) watch(target);
    };
    const events = ['playing', 'pause', 'seeking', 'seeked', 'emptied'];
    const visible = () => { for (const v of document.querySelectorAll('video')) watch(v); };
    visible();
    // A native preview can start playing offscreen and join the page after its playing event.
    const arrivals = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.tagName === 'VIDEO') watch(node);
        else if (node.childElementCount) for (const v of node.querySelectorAll('video')) watch(v);
      }
    });
    if (tracks.size) arrivals.observe(document, { childList: true, subtree: true });
    document.addEventListener('visibilitychange', visible);
    for (const event of events) document.addEventListener(event, changed, true);
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      arrivals.disconnect();
      document.removeEventListener('visibilitychange', visible);
      for (const event of events) document.removeEventListener(event, changed, true);
      const videos = [], videos0 = [];
      for (const [v, row] of tracks) {
        cancel(v, row);
        const { callbacks, coalesced, frames, ms } = row;
        videos0.push(row.before);
        videos.push({ ...quality(v), callbacks, coalesced, frames, ms });
      }
      return { gaps, long, videos, videos0 };
    };
  }
  let finish;
  window.__bench = {
    start() { finish?.(); finish = start(); },
    stop() { const stop = finish; finish = null; return stop?.() ?? null; },
  };
}

/** Put the probe in every frame of a page that can take it. @param {import('playwright-core').Page} page */
export async function probe(page) {
  for (const frame of page.frames()) await frame.evaluate(installProbe).catch(() => {});
}

/** @param {import('playwright-core').Frame} frame */
export const startFrame = (frame) => frame.evaluate(() => window.__bench?.start()).catch(() => {});
/** @param {import('playwright-core').Frame} frame */
export const stopFrame = (frame) => frame.evaluate(() => window.__bench?.stop() ?? null).catch(() => null);

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0);
const round = (x, d = 1) => Math.round(x * 10 ** d) / 10 ** d;

/** One frame's counts as figures. `hz`: the display's rate, read from the median interval. */
export function summarizeFrames(raw) {
  if (!raw || raw.gaps.length < 2) return null;
  const sorted = [...raw.gaps].sort((a, b) => a - b);
  const median = pct(sorted, 0.5);
  const budget = median * 1.5;
  const dropped = raw.gaps.reduce((n, g) => n + Math.max(0, Math.round(g / median) - 1), 0);
  const seconds = raw.gaps.reduce((a, g) => a + g, 0) / 1000;
  const late = raw.gaps.filter((g) => g > budget).length;
  const video = raw.videos?.map((v, i) => {
    const before = raw.videos0?.[i] ?? { total: 0, dropped: 0 };
    const reset = v.total < before.total || v.dropped < before.dropped;
    return {
      decoded: reset ? v.total : v.total - before.total, dropped: reset ? v.dropped : v.dropped - before.dropped,
      callbacks: v.callbacks ?? 0, coalesced: v.coalesced ?? 0,
      submittedFps: v.ms > 0 ? round(1000 * v.frames / v.ms) : null,
    };
  }).filter((v) => v.decoded > 0 || v.callbacks > 0) ?? [];
  return {
    fps: round(raw.gaps.length / seconds),
    displayHz: round(1000 / median, 0),
    frameMs: { p50: round(median), p95: round(pct(sorted, 0.95)), p99: round(pct(sorted, 0.99)), max: round(sorted[sorted.length - 1]) },
    droppedFrames: dropped,
    droppedPct: round((100 * dropped) / (raw.gaps.length + dropped)),
    lateFrames: late,
    longTasks: { count: raw.long.length, totalMs: round(raw.long.reduce((a, d) => a + d, 0), 0), maxMs: round(Math.max(0, ...raw.long), 0) },
    ...(video.length ? { video: { decoded: video.reduce((a, v) => a + v.decoded, 0), dropped: video.reduce((a, v) => a + v.dropped, 0), streams: video } } : {}),
  };
}

// As in project-studio.mjs, inspect command lines only inside PowerShell. The only
// extra detail needed for Electron's children is whether they are renderer processes.
const WINDOWS_TREE = String.raw`
$ErrorActionPreference = 'Stop'
$root = [uint32]$env:OPENFILM_BENCH_PID
$rows = Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize,CreationDate,Name
$byId = @{}
foreach ($p in $rows) { $byId[$p.ProcessId] = $p }
$renderers = @{}
foreach ($p in Get-CimInstance -ClassName Win32_Process -Filter "ParentProcessId=$root" -Property ProcessId,CommandLine) {
  if ($p.CommandLine -match '(?:^|\s)"?--type=renderer(?=\s|"|$)') { $renderers[$p.ProcessId] = $true }
}
foreach ($p in $rows) {
  if (!$p.ProcessId -or $p.ProcessId -eq $PID) { continue }
  $parent = $byId[$p.ParentProcessId]
  if ($p.ProcessId -ne $root -and (!$parent -or $parent.CreationDate -gt $p.CreationDate)) { continue }
  $kind = 'agents'
  if ($p.Name -match '^(chrome|chromium|chrome-headless-shell|headless_shell)\.exe$') { $kind = 'studioBrowser' }
  elseif ($p.Name -eq $byId[$root].Name) {
    $kind = if ($renderers[$p.ProcessId]) { 'pages' } else { 'helpers' }
  }
  '{0} {1} {2} {3}' -f $p.ProcessId,$p.ParentProcessId,$p.WorkingSetSize,$kind
}
`;

/** Sum of resident sets in MiB, by kind of process. Shared pages can count in several processes. */
export function treeMemory(rootPid) {
  if (!Number.isSafeInteger(rootPid) || rootPid < 1) throw new Error('Missing app PID');
  const windows = process.platform === 'win32';
  const text = windows
    ? execFileSync(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_TREE],
      { windowsHide: true, timeout: 15000, encoding: 'utf8', env: { ...process.env, OPENFILM_BENCH_PID: String(rootPid) } })
    : execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,rss=,comm='], { encoding: 'utf8' });
  return summarizeTree(rootPid, text, windows);
}

/** ps reports KiB. Windows reports the working set in bytes and an already classified role. */
export function summarizeTree(rootPid, text, windows) {
  const children = new Map(), rows = new Map();
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
    if (!m) continue;
    const pid = Number(m[1]), parent = Number(m[2]), name = m[4].split('/').pop();
    const kind = windows ? name : /\(Renderer\)/.test(name) ? 'pages' : /Helper/.test(name) ? 'helpers'
      : /headless|Chromium|chrome/i.test(name) ? 'studioBrowser' : 'agents';
    rows.set(pid, { kind: pid === rootPid ? 'main' : kind, bytes: Number(m[3]) * (windows ? 1 : 1024) });
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(pid);
  }
  if (!rows.has(rootPid)) throw new Error('App process missing from memory sample');
  const seen = new Set([rootPid]), byKind = {};
  let total = 0;
  for (const pid of seen) {
    const { kind, bytes } = rows.get(pid);
    total += bytes;
    byKind[kind] = (byKind[kind] ?? 0) + bytes;
    for (const child of children.get(pid) ?? []) seen.add(child);
  }
  const mb = bytes => round(bytes / 1024 ** 2, 0);
  for (const k of Object.keys(byKind)) byKind[k] = mb(byKind[k]);
  return { totalMB: mb(total), processes: seen.size, byKind };
}
