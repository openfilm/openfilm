/*
 * Studio's bridge into the film's timeline page (plugins/film/lib/timeline.mjs), injected after the host flag and before the
 * page's own script. The editor, on another origin, drives the film through it:
 *
 *   editor → { source: 'openfilm-studio', type: 'seek', t, seq, behind, scrub }   draw the film at t, still (`behind`:
 *                                         this load is not shown yet, another one is: its first picture is waited for
 *                                         whole; `scrub`: a drag is passing over t, drawn at once with what is there)
 *            { type: 'play', t, at, rate, fps }   play: film second t at `at` (ms on this page's clock), `rate` film
 *                                         seconds a second; the frames are drawn here, on the film's frame grid
 *            { type: 'clock', ping }      what this page's clock says now (to put the editor's moments on it)
 *            { type: 'update', film, head, seq }  film.html changed: change the film in place if it can be
 *            { type: 'renders', list }    stretches rendered for the preview to play in their place: [{ a, b, src }]
 *            { type: 'captions', texts }  the caption tracks' files changed: read again, the moment drawn again (`texts`:
 *                                         some drawn from these instead, by their src, until told without)
 *            { type: 'alone', clip }      a page clip going on by itself, round and round, while the film stands (null: none)
 *            { type: 'preview', clip, overrides }   show a tweak on a page, not kept (null: stop showing)
 *            { type: 'overrides', list }  a page on its own: its clip's changes (SPEC §1), applied after each frame
 *            { type: 'pick', x, y, seq }          what is under this stage point
 *            { type: 'shown' }            this load is shown now, over the one it replaces: say when it is on screen
 *   film   → { source: 'openfilm-film', type: 'ready', duration, width, height, sounds, spans, origin }
 *            { type: 'seeked', t, seq, seekSeq, drawn, partial, terminal, drew }  the seek's result, or progress while it is
 *                                         still pending (`drew`: the seq of the last update the frame drew, 0 none)
 *                                         `partial`: a scrub missed a page, even if a poster could stand in for it
 *            { type: 'seek-ready', t, seq, seekSeq, drew }    the same frame finished drawing after that limit
 *            { type: 'clock', ping, now }         this page's clock (performance.now) when the ping came
 *            { type: 'played', frames, drawn, late, rendered, ms, spans }   while playing, about once a second over
 *                                         `ms`: the screen's refreshes, the film's frames drawn, the refreshes that got
 *                                         no new frame, whether a render played, and per half second of film [its start,
 *                                         refreshes, late]
 *            { type: 'updated', seq, inPlace, duration, sounds, spans }   (inPlace false: load the page again)
 *            { type: 'spans', span }              a page opened for the first time said its own length and size
 *            { type: 'spans', changes }           the pages opened while playing, together when playback stops
 *            { type: 'shown' }                    a page that came on is shown (its first frame drawn): it is in the
 *                                         picture only now, and an editor that lists what shows reads it again
 *            { type: 'picked', seq, target }      (null: nothing there)
 *            { type: 'painted' }                  shown, it has been put on screen (two refreshes on): the load it
 *                                         replaced, kept over it till then, may go
 *            { type: 'error', message }           the film or a page failed
 *            { type: 'undecoded', src }           a video this browser could not play (src as film.html writes it)
 *
 * Only the editor's origin is listened to and answered (the server puts it in for EDITOR).
 */
(() => {
  /* a page inside the timeline page (a clip of the film) has the film's own page for parent, not the editor: it says
     nothing (a message to the editor's origin would only be refused) */
  try { if (parent !== window && parent.location.origin === location.origin) return; } catch { /* the parent is the editor */ }
  const EDITOR = __EDITOR__;
  const post = (message) => parent.postMessage({ source: 'openfilm-film', ...message }, EDITOR);
  const fail = (error) => post({ type: 'error', message: String(error?.message ?? error ?? 'the film failed') });
  /* the page's own errors (one of its scripts', a promise nobody waited on) fail the film only when it never comes
     up: its script stopped before it set window.film, or it was not up long after. One that comes up drew in spite of
     them, and an error of a frame it cannot draw is said where that frame is drawn (fail, below). Said for each of
     them, the editor showed the last version for this one, as if the change had been taken back (River, 2026-12-04) */
  let early = null;
  let settling = null;
  const failEarly = () => { if (!up && early) fail(early); };
  /* looked at a moment after the page loaded (a module that awaits something sets window.film later): no film, it
     failed; a film that has not come up long after, the error is why */
  const settle = () => {
    settling ??= setTimeout(() => (window.film ? whileDrawn(BEHIND_WAIT_MS, failEarly) : failEarly()), PAGE_ERROR_GRACE_MS);
  };
  const pageError = (error) => {
    if (up) { console.warn('film page:', error); return; }
    early ??= error ?? 'the film failed';
    if (document.readyState === 'complete') settle();
  };
  window.addEventListener('error', (e) => pageError(e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => pageError(e.reason));
  window.addEventListener('load', () => { if (early) settle(); });
  /* the page's real clock: the host holds performance.now() at a frame's t while it draws one (plugins/film/lib/host.mjs) */
  const clock = () => window.filmHost?.now?.() ?? performance.now();

  /* window.film is set by the page's module script, which runs after this one: wait for it */
  const film = new Promise((resolve) => {
    const look = () => (window.film && typeof window.film.frame === 'function' ? resolve(window.film) : setTimeout(look, 10));
    look();
  });
  const facts = (f) => ({ duration: f.duration, width: f.width, height: f.height, sounds: window.__filmSounds?.() ?? [], spans: window.__filmSpans?.() ?? [] });
  const editor = () => window.__filmEditor;
  /* Pages opened on demand already have their placement from film.html. Their own dimensions and
     duration are useful for edits, but laying out the entire editor timeline for each cut stalls
     playback. Deliver them in one pass on pause or seek. Warnings still arrive immediately. */
  const learned = new Map();
  const pageOpened = (span) => {
    if (!span) {
      learned.clear();
      post({ type: 'spans', spans: window.__filmSpans?.() ?? [] });
    } else if (line && !span.missingScript && !span.trimOutside && !span.durationUnknown) {
      learned.set(span.id, span);
    } else {
      learned.delete(span.id);
      post({ type: 'spans', span });
    }
  };
  /* a page on its own played as a clip had it (a clip of Saved): its changes, after each frame, as the film's
     timeline applies them (src/overrides.mjs); what they changed is remembered, so the page's own look comes back */
  let tweaks = null;
  let tweaker = null;
  const tweakState = { win: window, touched: new Map(), found: [] };
  /* a person watching sees a preview (SPEC §2): a page that draws many samples of its own draws few here */
  const drawn = async (f, t) => {
    await f.frame(t, { sample: 0, samples: 1, preview: true });
    if (!tweaks) return;
    tweaker ??= import(new URL('__film/overrides.mjs', location.href).href).then((m) => m.override);
    (await tweaker)(tweakState, tweaks);
  };

  /* the videos it could not play, as soon as the timeline is there (before the film is up: it may be why it is not) */
  void film.then(() => {
    const said = (src) => post({ type: 'undecoded', src });
    if (!editor()) return;
    editor().undecoded = said;
    for (const src of editor().unplayed?.() ?? []) said(src);
  });

  /* the film once loaded, or null: one that fails to load (a clip with no length, a missing file) says why once, here,
     and draws and answers nothing after — a page error for each later message would only repeat it */
  let up = null;
  const loaded = film.then(async (f) => {
    try {
      await f.ready;
      up = f;
      editor()?.stage?.visionPreview?.({ editor: true });
      post({ type: 'ready', ...facts(f), origin: performance.timeOrigin });
      if (editor()) {
        editor().learned = pageOpened;
        editor().appeared = () => post({ type: 'shown' });
        /* music gives way to speech once it is found where someone speaks (timeline.mjs giveWay): the sounds again */
        editor().heard = () => post({ type: 'sounds', sounds: window.__filmSounds?.() ?? [] });
        /* the preview may have taken the files from its players for it, which Play then has to wait for */
        editor().redrawn = (t) => {
          const seek = currentSeek;
          if (seek?.liveDrawn && seek.t === t && !line) seekReady(seek);
        };
        editor().redraw = () => {
          if (line || refreshStill) return;
          refreshStill = true;
          requestAnimationFrame(draw);
        };
      }
      return f;
    } catch (e) { fail(e); return null; }
  });

  /* one frame at a time: a seek that comes while one is drawing waits, and only the latest waiting one is drawn */
  const FRAME_WAIT_MS = 1000;
  const SCRUB_DRAW_MS = 120;
  const SCRUB_SETTLE_MS = 120;
  const pendingFrame = Symbol('pending frame');
  const supersededFrame = Symbol('superseded frame');
  /* a drag's frame drawn with a page left out (the timeline's watch says 'partial') */
  const partialFrame = Symbol('partial frame');
  /* a load of the film behind the one shown: the editor swaps it in at its first picture, so that picture is waited
     for whole (its videos' files loaded, sought there), up to this long; let go sooner, it swapped in black. Longer
     than the film's own waits (lib/timeline.mjs: a page's pictures and fonts PAGE_LOAD_MS, a video's file LOAD_MS, 30 s
     each), so one of them that never comes is the film's to settle: a page drawn without it, a video named in its
     error. At 20 s a page whose font or picture never loaded (a web font blocked where the person is) failed the
     film's update first, "The new film did not draw its first frame in time.", and Export was refused for it (people,
     2026-12-02) */
  const BEHIND_WAIT_MS = 35_000;
  const PAGE_ERROR_GRACE_MS = 1000;
  /*
   * `done` once the page has been drawn for `ms`: time passes for it only while the screen refreshes the page. A page
   * out of sight draws nothing (the desktop app's tab behind the one in front: apps/desktop main.mjs; a window hidden),
   * nor the film's first frame where it waits for the page to draw it (a video coming on, lib/timeline.mjs), and is
   * drawn once the page is in sight again. Counted on the clock, a load behind the picture of a tab behind failed after
   * 35 s, an agent's change or the film loaded again for a larger viewer, and the tab came back to the version before
   * under "this change could not be drawn", until it was opened again (a person on 0.5.3: after each change by the AI the preview
   * showed the film before it until reopened; River, 2026-12-06, on Dev: it said so though nothing was done). Returns a stop.
   */
  const DRAWN_TICK_MS = 250;
  const whileDrawn = (ms, done) => {
    let left = ms;
    let drew = false;
    let raf = 0;
    let timer = 0;
    const seen = () => { drew = true; raf = 0; };
    const tick = () => {
      if (drew) left -= DRAWN_TICK_MS;
      if (left <= 0) { raf = 0; done(); return; }
      drew = false;
      raf ||= requestAnimationFrame(seen);
      timer = setTimeout(tick, DRAWN_TICK_MS);
    };
    raf = requestAnimationFrame(seen);
    timer = setTimeout(tick, DRAWN_TICK_MS);
    return () => { clearTimeout(timer); if (raf) cancelAnimationFrame(raf); };
  };
  let drawing = false;
  let next = null;
  let currentSeek = null;
  let yieldLiveDraw = null;
  let yieldScrubDraw = null;
  let preparing = null;
  let prepareTimer;
  let refreshStill = false;
  /* the moment last asked for (drawn, being drawn or waiting): what an edit changed in place is drawn at */
  let asked = 0;
  /* the seq of the last update changed in place: a frame begun after it draws the film as that update left it (a seek
     is drawn at once, an update once its change is made, so a seek sent after one can be drawn before it) */
  let applied = 0;
  const isCurrent = (seek) => currentSeek === seek && !line;
  const playerCue = () => editor()?.needsPlayerCue?.() ? { playerCue: true } : {};
  const seekResult = (seek, ready, extra = {}) => post({ type: 'seeked', ...playerCue(), t: seek.t, seq: seek.seq, seekSeq: seek.seekSeq, drawn: ready, drew: seek.drew ?? 0, ...extra });
  const seekReady = (seek, partial = false) => post({ type: 'seek-ready', ...playerCue(), t: seek.t, seq: seek.seq, seekSeq: seek.seekSeq, drew: seek.drew ?? 0, ...(partial && { partial }) });
  const tryCachedSeek = (seek) => {
    if (!isCurrent(seek) || seek.behind || seek.liveDrawn) return null;
    if (seek.cache === undefined) {
      const lookup = editor()?.showCachedSeek?.(seek.t, () => isCurrent(seek) && !seek.liveDrawn);
      seek.cache = lookup?.then((ready) => {
        if (ready && isCurrent(seek) && !seek.liveDrawn) {
          seek.cached = true;
          seekResult(seek, true);
        }
        return ready;
      }, () => false) ?? null;
    }
    return seek.cache;
  };
  const failSeek = (seek) => {
    if (!isCurrent(seek) || seek.cached) return;
    const report = () => { if (isCurrent(seek) && !seek.cached) seekResult(seek, false, { terminal: true }); };
    const cache = tryCachedSeek(seek);
    if (cache) void cache.then(report);
    else report();
  };
  const draw = async () => {
    if (drawing || preparing || (!next && !refreshStill)) return;
    drawing = true;
    const seek = next;
    const t = seek?.t ?? asked;
    const behind = seek?.behind;
    next = null;
    refreshStill = false;
    try {
      const f = await loaded;
      if (!f) { drawing = false; return; }
      // A release that arrived before watch started could not signal
      // yieldScrubDraw yet. Skip this obsolete preview without taking
      // over a behind load or acknowledging an incomplete frame.
      if (seek?.scrub && !behind && !seek.publish && editor()?.watch &&
          next && next === currentSeek && !next.scrub) {
        drawing = false;
        draw();
        return;
      }
      if (seek) seek.drew = applied;
      /* a person is watching: the timeline draws for them (a scrub does not wait for its videos to be composited); a
         page on its own draws its frame. A load behind the picture draws its first frame whole, as an exact frame is
         (its videos on screen, its pages drawn): drawn for a watcher, it was swapped in white, then without its pages,
         for as long as they took. A frame that does not come within a moment is let go: one stuck page or video must
         not stop the picture. */
      const watch = editor()?.watch;
      /* a drag still moving: its frame is what is there now, the pages it passes over left out (see seekTo) */
      const passing = (seek ?? currentSeek)?.scrub && !(seek ?? currentSeek).rested;
      const drawingFrame = Promise.resolve(!watch || behind ? drawn(f, t) : passing ? watch(t, null, { scrub: true, moving: true }) : watch(t));
      let timer;
      let scrubTimer;
      let reconsiderScrub;
      let stopWait;
      let cacheTimer;
      let completed;
      try {
        // A multi-camera decode can exceed the cold-page scrub timeout.
        // Let one batch present and keep just the latest pending pointer.
        const native = !behind && seek?.scrub && watch && editor()?.seekingNative?.();
        const waiting = [
          drawingFrame.then((ready) => (ready === 'partial' ? partialFrame : ready !== false)),
          /* behind the picture, the page may be out of sight: its wait is of the page drawn (whileDrawn) */
          new Promise((done) => {
            const expire = () => done(pendingFrame);
            if (behind) { stopWait = whileDrawn(BEHIND_WAIT_MS, expire); return; }
            timer = setTimeout(expire, FRAME_WAIT_MS);
            if (seek?.scrub && watch && !native) scrubTimer = setTimeout(() => {
              // Coalesce moves while a slow video is actually seeking. As soon
              // as its decode finishes the latest pointer can take over, even
              // if the rest of the old drawing is still waiting on effects.
              // A pointer event may arrive just after this deadline. Keep
              // the decoder even while the queue is empty, but yield at a cut.
              const holds = editor()?.pendingScrub?.(t, () => reconsiderScrub());
              reconsiderScrub = () => {
                if (applied !== seek.drew || !holds?.(next?.t ?? t)) expire();
              };
              reconsiderScrub();
            }, SCRUB_DRAW_MS);
          }),
        ];
        if (watch && !behind) {
          // A background redraw has no seek of its own. Let the next input preempt it too.
          if (seek) cacheTimer = setTimeout(() => { tryCachedSeek(seek); }, SCRUB_DRAW_MS);
          /* Keep one drag frame in flight as the pointer moves. A release normally preempts it. Starting another
             watch at the very same time invalidates the pending native pictures, then waits for their decoders
             before decoding them again. Let that batch finish under the existing deadline. The release stays
             in next and still runs a full watch, including any pages the drag left out. */
          if (!seek?.scrub) waiting.push(new Promise((done) => { yieldLiveDraw = () => done(supersededFrame); }));
          else waiting.push(new Promise((done) => {
            yieldScrubDraw = (commit) => {
              if (commit?.scrub) {
                if (native && editor()?.redirectScrub?.(commit.t)) done(supersededFrame);
                else reconsiderScrub?.();
                return;
              }
              if (native && commit?.t === t && !commit.behind && !commit.publish &&
                  applied === seek.drew && editor()?.seekingNative?.()) return;
              done(supersededFrame);
            };
          }));
        }
        completed = await Promise.race(waiting);
        if (completed !== true && completed !== partialFrame && seek?.publish) throw new Error('The new film did not draw its first frame in time.');
      } finally { clearTimeout(timer); clearTimeout(scrubTimer); stopWait?.(); clearTimeout(cacheTimer); yieldLiveDraw = null; yieldScrubDraw = null; }
      if (seek) {
        if (completed === true || completed === partialFrame) {
          /* a drag's frame with a page left out is drawn, and is not the whole picture: a render of the moment may
             still take its place (tryCachedSeek), which a whole frame never lets it */
          if (completed === true) seek.liveDrawn = true;
          if (!seek.cached && (!seek.scrub || isCurrent(seek))) seekResult(seek, true, completed === partialFrame ? { partial: true } : {});
        } else if (completed === pendingFrame) {
          if (!seek.cached && (!seek.scrub || isCurrent(seek))) seekResult(seek, false);
          if (!behind) {
            tryCachedSeek(seek);
            void drawingFrame.then((ready) => {
              if (!isCurrent(seek)) return;
              if (ready === false) { failSeek(seek); return; }
              if (ready !== 'partial') seek.liveDrawn = true;
              if (!seek.cached) seekReady(seek, ready === 'partial');
            }, () => failSeek(seek));
          }
        } else if (completed === false) failSeek(seek);
      }
    } catch (e) {
      if (!seek || behind || isCurrent(seek)) fail(e);
      if (seek && !behind) failSeek(seek);
    }
    drawing = false;
    if (line) requestFrame(); else draw();
  };

  const clearPreparation = () => {
    clearTimeout(prepareTimer);
    preparing = null;
  };
  const prepareSeek = (seek) => {
    const pages = up && !seek.behind && editor()?.prepareSeekPages?.(seek.t);
    if (!pages) { draw(); return; }
    preparing = seek;
    tryCachedSeek(seek);
    prepareTimer = setTimeout(() => { if (!seek.cached) seekResult(seek, false); }, FRAME_WAIT_MS);
    void pages.then(() => {
      if (preparing !== seek) return;
      clearPreparation();
      draw();
    });
  };
  /**
   * Keep the most recent seek. A drag's moment (`scrub`) is drawn at once with what is there: its videos, its stills,
   * the pages already open. The pages it passes over that are not open (cold chapters) are left out of that frame,
   * and opened only once the pointer rests there (or the seek is committed, a seek without `scrub`): opening one for
   * every moment passed would hold the picture, and close the pages the film had open.
   */
  const seekTo = (message) => {
    stop();
    clearPreparation();
    const seek = currentSeek = next = { ...message, seekSeq: message.seq };
    asked = seek.t;
    yieldLiveDraw?.();
    yieldScrubDraw?.(seek);
    if (!seek.scrub || !up) { prepareSeek(seek); return; }
    // Only overlap an in-flight scrub. A pending playback frame cannot be disturbed.
    if (yieldScrubDraw) editor()?.prepareScrub?.(seek.t);
    if (editor()?.canScrub?.(seek.t) === false) {
      /* a render of this stretch has the whole picture: shown while the pages are not open */
      tryCachedSeek(seek);
      prepareTimer = setTimeout(() => {
        if (currentSeek !== seek || line) return;
        seek.rested = true;
        next ??= seek;
        prepareSeek(seek);
      }, SCRUB_SETTLE_MS);
    }
    draw();
  };

  /*
   * Playing: the frames are drawn here, one each time the screen refreshes, from the line the editor gave (where the
   * film is, from its sound), not one message a frame from the editor: a busy editor does not hold the picture. Each
   * frame is the film where it will be when that frame reaches the screen (a refresh from now), on the film's frame
   * grid, so a 60 fps film on a 120 Hz screen draws each of its frames once and shows it twice. A frame still being
   * drawn when the next refresh comes is let finish; the one after it is the film where it is then (frames are dropped,
   * never queued).
   */
  let line = null;
  let raf = 0;
  /* the last frame drawn while playing, and how long the screen takes between frames (ms, measured as it plays) */
  let lastT = null;
  let missedFrame = false;
  let refresh = 1000 / 60;
  let lastTick = 0;
  let previousGap = 0, forecast = 0;
  let catchUpUntil = 0;
  /* what the editor is told about how playing goes: frames drawn and late, and late frames per half second of film */
  const emptyTally = () => ({ frames: 0, drawn: 0, late: 0, since: 0, spans: new Map(), detail: new Set() });
  let tally = emptyTally();
  const requestFrame = () => { if (!raf) raf = requestAnimationFrame(tick); };
  const lineAt = (ms) => line.t + (Math.max(0, ms - line.at) / 1000) * line.rate;
  async function tick() {
    raf = 0;
    if (!line || !up) return;
    requestFrame();
    const now = clock();
    // The still frame is already cued. Even a draw at the same t starts the
    // video decoder, which would then advance alone during the audio lead.
    // A new clock line during continuous playback must not stall a running video.
    if (!lastTick && now < line.at) return;
    const gap = lastTick ? now - lastTick : 0;
    lastTick = now;
    // A native video track can switch Chromium from 60 Hz to one refresh
    // per source frame. Lock to two measured intervals, never to fps alone.
    // A delayed callback or rate change returns to the live clock immediately.
    const interval = line.fps > 0 && line.rate > 0 ? 1000 / (line.fps * line.rate) : 0;
    const tolerance = Math.min(2, interval * .06);
    const locked = interval >= 8 && interval <= 50 &&
      Math.abs(gap - interval) < tolerance && Math.abs(previousGap - interval) < tolerance;
    previousGap = gap;
    if (locked) refresh = interval;
    else if (gap > 2 && gap < 60) refresh += (Math.min(gap, refresh * 2) - refresh) * 0.1;
    // Keep sub-millisecond jitter around a frame boundary from alternately
    // repeating a picture and skipping its neighbour. Never accumulate drift.
    const predicted = now + refresh;
    forecast = locked && Math.abs(forecast + interval - predicted) < tolerance
      ? forecast + interval : predicted;
    /* refreshes the screen got no new frame for (this one came more than half a frame after it was due) */
    const late = gap > refresh * 1.5 ? Math.round(gap / refresh) - 1 : 0;
    const end = Math.max(0, (up.duration ?? Infinity) - 1e-3);
    let t = Math.min(lineAt(forecast), end);
    if (line.fps > 0) t = Math.min(Math.floor(t * line.fps + 1e-6) / line.fps, end);
    // A short scheduling gap can move the forecast across two film frames
    // even though both still fit on a high-refresh display. Use this refresh
    // for the missing frame and leave the audio anchor and forecast untouched.
    // Never defer a cut, replay a backlog, or fall behind at display rate.
    if (!drawing && lastT != null && line.rate === 1 && interval > refresh * 1.5 &&
        Math.round((t - lastT) * line.fps) === 2 &&
        (!catchUpUntil || now < catchUpUntil) && editor()?.canRecoverFrame?.(lastT, t)) {
      catchUpUntil ||= now + interval;
      t = (Math.round(lastT * line.fps) + 1) / line.fps;
    } else if (!drawing && t !== lastT) catchUpUntil = 0;
    const half = Math.floor(t * 2) / 2;
    const span = count(half, late, t === lastT ? missedFrame : drawing, now);
    if (drawing || t === lastT) return;
    lastT = t;
    missedFrame = false;
    drawing = true;
    const playing = line;
    let timer;
    try {
      const watch = editor()?.watch;
      const play = { rate: playing.rate, now: Math.min(lineAt(now), end) };
      const waiting = [watch ? watch(t, play) : drawn(up, t), new Promise((done) => { timer = setTimeout(() => done(false), FRAME_WAIT_MS); })];
      if (watch) waiting.push(new Promise((done) => { yieldLiveDraw = () => done(false); }));
      const complete = await Promise.race(waiting);
      if (line === playing) {
        if (complete !== false) tally.drawn += 1;
        else {
          /* A cold page or video may return immediately yet leave the previous picture on screen.
             Count the missed draw and any refreshes that repeat it toward preview caching. */
          missedFrame = true;
          if (tally.spans.get(half) === span) { span[1] += 1; tally.late += 1; }
        }
        /* Inspect the effects of this frame after it draws. A high-refresh display can show the
           same picture many times, and the timeline scans its videos for each inspection. */
        if (!tally.detail.has(half) && editor()?.needsDetailedPreview?.(playing.fps > 0 ? 1000 / playing.fps : 1000 / 30)) tally.detail.add(half);
      }
    } catch (e) { fail(e); }
    finally { clearTimeout(timer); yieldLiveDraw = null; }
    drawing = false;
    /* a seek that came while this frame drew (the film stopped): drawn now */
    if (next) draw();
  }
  function record(half, frames, late) {
    const span = tally.spans.get(half) ?? [0, 0];
    span[0] += frames;
    span[1] += late;
    tally.spans.set(half, span);
    tally.late += late;
    return span;
  }
  /** A long gap belongs to the report that waited for it. The current draw starts in the next one. */
  function count(half, skipped, blocked, now) {
    if (skipped) record(half, skipped, skipped);
    if (tally.since && now - tally.since >= 1000) say();
    if (!tally.since) tally.since = now;
    tally.frames += 1;
    return record(half, 1, Number(blocked));
  }
  function say() {
    if (tally.frames) post({ type: 'played', frames: tally.frames, drawn: tally.drawn, late: tally.late, rendered: Boolean(editor()?.rendering?.()), ms: Math.round(clock() - tally.since), spans: [...tally.spans].map(([t, [frames, late]]) => [t, frames, late]), detailSpans: [...tally.detail].map((t) => [t, t + .5]) });
    tally = emptyTally();
  }
  function stop() {
    if (!line) return;
    line = null;
    lastT = null;
    lastTick = previousGap = forecast = 0;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    say();
    if (learned.size) {
      post({ type: 'spans', changes: [...learned.values()] });
      learned.clear();
    }
  }

  /*
   * A page clip going on by itself while the film stands (a thing of the Library tried on it, so that what moves in it is
   * seen): drawn each refresh between the film's own frames, and not while the film plays, which moves it anyway.
   */
  let alone = null;
  let aloneRaf = 0;
  async function drawAlone() {
    aloneRaf = 0;
    if (!alone) return;
    aloneRaf = requestAnimationFrame(drawAlone);
    if (line || drawing || preparing || next || !up) return;
    const { clip, at } = alone;
    drawing = true;
    try { await editor()?.clipAt?.(clip, Math.max(0, clock() - at) / 1000); } catch { /* the film's next frame says so */ }
    drawing = false;
    if (line) requestFrame(); else draw();
  }
  function goAlone(clip) {
    alone = clip ? { clip, at: clock() } : null;
    if (alone && !aloneRaf) aloneRaf = requestAnimationFrame(drawAlone);
    /* it stands where the film does again */
    if (!alone && up && !line) { refreshStill = true; draw(); }
  }

  window.addEventListener('message', async (e) => {
    if (e.origin !== EDITOR || e.data?.source !== 'openfilm-studio') return;
    const m = e.data;
    if (m.type === 'clock') { post({ type: 'clock', ping: m.ping, now: clock() }); return; }
    /* a refresh draws this page as shown, the next one is on screen */
    if (m.type === 'shown') { requestAnimationFrame(() => requestAnimationFrame(() => post({ type: 'painted' }))); return; }
    /* before the next frame is drawn: the one asked for after them shows them */
    if (m.type === 'overrides') { if (!editor()) tweaks = Array.isArray(m.list) && m.list.length ? m.list : null; return; }
    if (m.type === 'seek') { seekTo(m); return; }
    if (m.type === 'play-intent') {
      if (currentSeek && currentSeek.seq === m.seq && !currentSeek.scrub && !currentSeek.behind)
        editor()?.prioritizePlayback?.();
      return;
    }
    if (m.type === 'play') {
      clearPreparation();
      currentSeek = null;
      const fps = Number(m.fps);
      const anchor = { t: Number(m.t), at: Number(m.at), rate: Number(m.rate) || 1, fps: fps > 0 ? fps : 0 };
      /* A clock correction adjusts the same play. Keep the frame already drawn (or in flight)
         until the adjusted clock crosses a frame boundary. */
      if (line && line.t === anchor.t && line.rate === anchor.rate && line.fps === anchor.fps) {
        /* The locked cadence (tick) keeps the picture it is on, as it does through callback jitter: a
           correction of microseconds at a frame boundary repeated one picture and skipped the next.
           Corrections that add up past its tolerance return it to the live clock. */
        if (forecast) forecast += anchor.at - line.at;
        line.at = anchor.at;
        return;
      }
      /* A cached still may have answered the cue while the live seek was still drawing. Let
         playback take the next refresh instead of waiting a second for the obsolete still. */
      if (!line) { yieldLiveDraw?.(); yieldScrubDraw?.(); }
      line = anchor;
      previousGap = forecast = catchUpUntil = 0;
      next = null;
      refreshStill = false;
      lastT = null;
      requestFrame();
      return;
    }
    const f = await loaded;
    if (!f) return;
    if (m.type === 'update') {
      let inPlace = false;
      try { inPlace = Boolean(await editor()?.update(m.film, m.head)); } catch { inPlace = false; }
      if (inPlace) {
        applied = Math.max(applied, Number(m.seq) || 0);
        learned.clear(); // The full snapshot below includes these pages, with their edited placement.
      }
      post({ type: 'updated', seq: m.seq, inPlace, ...(inPlace ? facts(f) : {}) });
      /* the moment asked for, drawn again as the film is now; not the last one drawn, which is older while a draw
         is still going (the first one, as the film comes up): the picture went back there, the playhead stayed.
         Playing, the next frame draws it */
      if (inPlace && line) lastT = null;
      else if (inPlace && !next) { next = { t: asked, seq: m.seq }; draw(); }
      /* a draw already waiting draws it too: it says so under this update's seq, which the editor waits for (a load
         behind the picture is shown once it has drawn the film as it is now) */
      else if (inPlace) next.seq = Math.max(Number(next.seq) || 0, Number(m.seq) || 0);
    }
    if (m.type === 'vision-preview') editor()?.stage?.visionPreview?.(m.options);
    if (m.type === 'renders') editor()?.renders?.(m.list);
    if (m.type === 'proxy-windows') editor()?.proxyWindows?.(m.list);
    if (m.type === 'captions') void editor()?.captions?.(m.texts);
    if (m.type === 'alone') goAlone(m.clip);
    if (m.type === 'preview') editor()?.preview(m.clip, m.overrides);
    if (m.type === 'pick') post({ type: 'picked', seq: m.seq, target: editor()?.pick(m.x, m.y) ?? null });
  });
})();
