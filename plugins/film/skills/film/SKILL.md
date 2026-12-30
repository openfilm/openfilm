---
name: film
description: Make, edit and inspect OpenFilm films, timelines and pages. Read this guide before working on a film. Load only the references for the features you use.
---

# Making a film

Read missing topics together, e.g. `openfilm skill openfilm/film --reference pages motion`. Reuse guides already in context.

- [layout](references/layout.md) covers a full HTML example, layout, CSS, colors, project files and version history.
- [motion](references/motion.md) covers animation, linked dissolves, speed ramps, reverse and video correction.
- [mix](references/mix.md) covers clip overrides, fades, volume automation, sound processing, ducking, loudness and styled text runs.
- [pages](references/pages.md) covers writing a shot as a page, loading, sizing, GPU rendering and timing sound effects.
- [captions](references/captions.md) covers word timings, line breaks, corrections and translation.
- [timelines](references/timelines.md) covers alternate cuts, shared paths and nested films.
- [track](references/track.md) covers isolating a subject with local tracking and correcting a mask.
- [review](references/review.md) covers inspection modes, region links, delivery loudness and interrupted renders.

## The project

Work on the timeline Studio shows unless the person names others. Change only those requested. Run film commands in each timeline's folder. The first film is `film.html`, others are `timelines/<name>/film.html`. Create another only when requested. Never delete or reorder timelines or nest one inside itself, even indirectly.

Start with the **read tool** on the current `film.html` (shell output cannot authorize a whole-file write). Respect concurrent Studio edits. Before a large edit save `openfilm film history save <name>`. Leave restores to the person.

For footage, read the inventory and run one `openfilm film look assets/*.mp4 assets/*.m4a` with matching files (up to 48). Read its sheet once. Use the index for source times, picture samples and sound levels. Use timed speech when available (`openfilm media get asr`).

For a new sequence, **write the picture track through the ending now.** Put the chosen actions, rhythm and narrative turns in clip order and trims. Refine that cut in small changes. Group closer looks for undecided cuts and cues. Avoid another inventory or analysis scripts when the index covers the decision.

Keep usable media in `assets/`. Preserve originals. Remove your own temporary pieces only after removing any references to them. Leave dot folders such as `.openfilm` and `.git` to the tools. When the person speaks of their markers, `openfilm film markers` prints them, with the clips and the words at each.

## film.html

The viewport sets the frame in CSS pixels and defaults to 1920×1080. Each `<section>` is a track with no overlapping clips. The first track is on top. Put titles above footage and backgrounds last. Reuse tracks. Add one for layering and leave none empty. Adjacent shots share one exact cut on one track. Set the next `at` to the trimmed, speed-adjusted end of the previous clip. Preserve `data-openfilm-frame-cut` markers and their exact times.

    <section>
      <video id="a" src="assets/a.mp4#t=2,5"></video>
      <video id="b" src="assets/b.mp4#t=0,4" at="3"></video>
    </section>

- Use `<video>`, `<audio>`, `<img>` (no closing tag) or `<iframe>` for a page. A clip's `src` is relative to film.html. Give it a unique `id`. Its `at` is film seconds, default 0.
- Trim with `#t=in,out` in source seconds. To play to the end, use `#t=in` or omit the fragment for the whole file. Never derive the end from rounded durations or frame counts. Images and pages without a duration need `#t=0,length`. Use `<audio>` with `#t=12,15&track=2` to select another sound.
- Reuse the file for every trim. Crop with CSS in `style` or `class` (`object-fit: cover`). Keep edits reversible. Never re-encode originals for clip effects. For `speed` from 0.1 to 100, duration is `(out − in) / speed`. Use the motion reference for `speed-curve` or `reverse`. A `volume` of 1 plays at the original level.
- Never edit a `locked` track. Respect `hidden`, `muted`, `disabled` and the person's `data-label` colors. Preserve page `size`, styled character runs and every `overrides` entry you are not changing.
- Use one editable page per shot. The host calls `window.film.frame(t)` with page-local time. No autoplay or independent loop. Place sound on the timeline and move it with its shot.
- Keep word-timed WebVTT files beside the corresponding media. Studio, while the project is open in a window of it, adds a caption track of them to film.html by itself, unless the film has a caption track already. Never draw subtitles in a page.

**The one rule: the picture depends only on t.** The same t always draws the same picture, whatever was drawn before and in whatever order.

## Finish the cut

Build sound across cuts. Let ambience carry transitions. Use a recurring cue for a reason, vary its timing and texture, and leave room for quiet. A repeated accent at every cut can turn into a mechanical beat. Smooth exposed edges, e.g. `<audio id="air" src="assets/air.wav#t=1,9" at="2.5" volume="0.4" overrides='[{"fade":[0.5,1]}]'></audio>`. Place requested titles over shots where they read clearly. A static title page can use ordinary HTML/CSS and `<script>window.film={duration:4,frame(t){}}</script>` with fades on its clip.

Check each changed timeline once with `openfilm film look --check` (included below for export). Resolve reported issues on the named clips, preserving the person's work. Use the reported timing. Choose the inspection for the requested deliverable:

- **Video requested** — once the complete cut is ready, run `openfilm film look --check && openfilm film render --fps <rate> --out <path> --review` together. Use the actual export as the review copy. Omit `--fps` for 30 fps. `openfilm film render [start-end]` limits the export to a requested stretch. Measure loudness with the review. Set `--loudness` only for a requested target.
- **Project only** — keep it editable. Inspect one sheet with `openfilm film look`, or group specific moments, e.g. `openfilm film look 0.3 2.6 8.4-8.8 --frames`. Read the mix report. Open saved numbered frames for finer detail. Never render without a file request.

Read the sheet. Judge story, action continuity, title contrast, sound bridges and the ending. `--review` includes `openfilm film look --full`, format, frame count, encoded loudness, dynamics and quiet intervals. Judge flags against intent. Meters cannot tell you whether a sound belongs. Preserve expressive contrasts.

Group unresolved moments in one `openfilm film look <output> <times…>`. If inspection fails, keep the file and recover missing evidence. Combine fixes before re-export. Check the affected moments and final output, carrying forward judgments about unchanged parts. When the brief is met, deliver.

<!-- in the app -->
The person can export from Studio. Link the file you deliver. Point to clips and moments with `film.html#s3` or `film.html#t=12.5` on the relevant timeline.

<!-- in a terminal -->
For other delivery formats, use `openfilm film export --help`.
