# Long-form film trials

[Chinese](film-trials.zh-CN.md)

Run these commands from `apps/desktop`. Sign in to the isolated benchmark app with `node bench/agent-loop.mjs sign-in`. Each trial sends a single brief to the desktop chat and incurs real model charges. Each project gets a fresh copy of the source media. Keep earlier edits and review results out of subsequent trials.

Place a `brief.json` beside an `assets/` directory containing only regular files you have permission to use, including any notes. Ask for an editable `film.html` and a final `master.mp4` in the project root.

```json
{
  "prompt": "Edit a 120-second documentary using only footage and ambient sound from assets. Bring a sound detail from the opening back at the end. Keep the timeline editable. Check the result and export master.mp4 with sound at 1280×720, 24 fps in the project root.",
  "width": 1280, "height": 720, "fps": 24, "duration": 120
}
```

```sh
node bench/film-trials.mjs /path/to/brief.json --rounds 2 --minutes 30 --effort high > before.jsonl
node bench/film-evidence.mjs /project/film.html /project/master.mp4 --width 1280 --height 720 --fps 24 --duration 120
```

Keep media, prompt, model (`--model`), reasoning effort and time budget constant across versions. Verify the actual model and effort. Run serially on the same machine and record other load, retries and cache use. Count timed-out trials in the denominator and flag calls with missing usage. Record any manual render of an unfinished project separately from autonomous delivery.

For a duration range use `--min-duration` and `--max-duration`. For a trusted project with dynamically timed pages, `--load-pages` runs project code in the offline player to measure their duration. Live trials already load those pages during review.

## Review

Inspect `usage.repeatedInputs` (identical tool names and arguments), `imagesToModel` (tool images in all requests, including history) and `maxContext` (peak input including cached tokens). Identify equivalent searches with different arguments and distinguish checks after edits from duplicates.

`usage.ok` records normal completion. `usage.lengthHits` counts output limits. A trial ending in `max_tokens` even after continuation counts as interrupted. `technicalPass` covers completion, model, effort and media specifications. Check the actual version delivered when `evidence.review.timelineNewerThanMovie` is set. Copies can change timestamps.

1. Check timing, media, gaps and delivery loudness. Investigate detected black frames, silence, freezes and mismatched cuts in context, including dissolves, dark scenes and deliberate pauses.
2. Hide the group and costs. Score narrative, pacing, cuts, composition, title legibility, sound layers and transitions against the brief. Record timecodes and reasons.
3. Compare delivery rate and creative quality first, then elapsed time, requests, cache reads and writes, uncached input and output. Separate technical results from human review. Keep each result visible for small samples or mixed outcomes.
