---
name: cut
description: Cut, the timeline beside the chat. Read for appending files with cut add or editing draggable keyframes. For arranging and trimming clips directly, use the film guide.
---

# Cut

Cut is the editor the person sees beside the chat: the film's timeline, whose clips are film.html's. The film skill, read before this one, says how a film is written; write film.html as it says and the person sees each change land on the timeline.

`openfilm cut add <file…>` puts files of the project into the film as they are: each a clip at the end of the track its kind goes on, one after the other (a video or a picture on the last picture track, a sound on the last sound track; a picture stays 4 s). It says each new clip as a link, `film.html#<id>`, with where it went.

- Use it to append material: shots from the canvas, a file you fetched or made. Only a part of one is named by its seconds, `openfilm cut add clip.mp4#t=3,6.5`; after a picture they say how long it stays. `--end` puts a video or a picture after everything the main track shows, pages too, where the film goes on.
- To place, layer or time a clip, or trim one that is there, write film.html yourself.
- A web page is never added so: how long it plays is its own to say, so write its clip into film.html.

`openfilm cut add --help` says what it takes.

## Keyframes the person can drag

Cut shows a clip's keyframes on it, beside its Position & size and its Opacity, and the person drags them, sets more and eases them, when each moving property is an animation of its own named `<clip id>--<property>`: `translate` (`x y`, stage px), `scale`, `rotate` (deg) or `opacity` (0–1). It runs `linear both` as long as its last keyframe's second; each keyframe is a stop at its second of the clip as a percentage of that length, and a stop's `animation-timing-function` is how it goes on to the next. A first keyframe after the clip's start gets a `0%` stop marked `/* held */` with its value:

    @keyframes logo--scale { /* held */ 0% { scale: 0.6 } 25% { scale: 0.6; animation-timing-function: cubic-bezier(0, 0, 0.58, 1) } 100% { scale: 1 } }
    style="…; animation: logo--scale 2s linear both"

- Write a move the person will adjust by hand so (a watermark drifting, a title sliding in); an animation of another name plays as written and is not shown as keyframes.
- A mask set in the inspector moves the same way, one animation for each of its numbers (`mask-x`, `mask-y`, `mask-w`, `mask-h`, `mask-rotate`, `mask-feather`, `mask-radius`; a stop sets `--mask-x: 20`; what each is of: the film's SPEC.md, `--mask-x`). Its shape stays in the clip's `mask-image`.
- A color set in the inspector moves the same way, one animation for each part of it: `color-exposure`, `color-saturation` and its other sliders, `color-red-hue`…, `color-gain` and its other wheels, `color-curve`…, `color-filter`, `color-lut`, and the finish, `of-vignette`, `of-grain`, `of-sharpen`, `of-clarity` (a stop sets `--color-exposure: 1`, `--of-vignette: 0.4`; what each is: the film's SPEC.md, `--color-exposure`). What does not move stays in the clip's color files.
- The easings Cut names: none written (linear), `cubic-bezier(0.42, 0, 0.58, 1)` (smooth), `cubic-bezier(0.42, 0, 1, 1)`, `cubic-bezier(0, 0, 0.58, 1)`, `steps(1, end)` (hold).

## Color grading (structured actions)

Every color change you make must leave a filter capsule on the timeline. Cut has one action that does that: **`color-filter-apply`** (CLI `openfilm cut color-filter-apply`, MCP `cut_color-filter-apply`). `color-set` is retired for agents — every call is refused without writing anything; never call it, and never hand-write `.ctf` XML, `--of-lut` chain URLs, `looks/*.ctf` files or raw FFmpeg filter strings for color grading. Hand-written layers or edits on the manual `looks/shot-*.ctf` layer do not create a capsule.

Read with `color-get` (clip's manual-layer values, chain, `availableLuts`, `availableFilters`, `match`, provenance history, `stateRev`, and compact `ledger`) and measure with `color-measure` (luma p0.5/p99.5, clipping/crushing %, shadow/mid/highlight RGB balance, 123° skin-line offset — rely on numbers, not screenshots).

`color-filter-apply` accepts:
- `kind`: `add` | `remove` | `toggle` | `amount` | `restore` | `rename` | `move` | `replace-style`
- targets: `clipId` / `clipIds` (or `allVisual: true` for `add`)
- required `baseRev` (from `color-get`'s `stateRev`; a stale baseRev is refused — re-read and retry)
- for `add`: the 13 inspector sliders (`temperature`, `tint`, `exposure`, `contrast`, `soft-contrast`, `highlights`, `shadows`, `whites`, `blacks`, `brilliance`, `saturation`, `vibrance`, `fade`), structured `hsl` (`red`/`orange`/`yellow`/`green`/`cyan`/`blue`/`purple`/`magenta`, each `hue`/`saturation`/`lightness` in `-100`..`100`), `curves` (`master`/`red`/`green`/`blue` control points `[x, y]`), `hueCurves` (`hueHue`/`hueSat`/`hueLum`/`lumSat`/`satSat`), `wheels` (`shadows`/`midtones`/`highlights`, each `r`/`g`/`b`/`m`), `presetId` (from `color-preset-list`), internal LUT id `lut` (from `color-get`'s `availableLuts[].id`) with `lutStrength` (`0`..`1`), `amount` (`(0, 1]`), `label` (short readable capsule name), `reason`, and optional `baseParams` (`{adjust?, curves?, hsl?, hueCurves?, wheels?}`). `curves`/`hsl`/`wheels`/`hueCurves` work alone without a preset. Unknown keys, non-finite or out-of-range numbers, malformed curves, unknown preset/LUT ids and conflicting params are refused without clamping.
- managing an existing capsule: `amount` (`amount` in `(0, 1]`, recomputed from immutable `baseParams`), `toggle` (`enabled` boolean), `rename` (`label`), `remove` (`filterId` + `clipId`/`clipIds` or `allClips: true`), `restore` (`filterId` + `clipIds`).
- For `move` and `replace-style`, specify `filterId` and the affected `clipId` or `clipIds`. Respect locked steps.
  - `move` takes `direction` of `-1` or `1` to move the capsule by one step.
  - `replace-style` takes an official `presetId` and applies only to the enabled final style.
- Library filters (`filter`/`filterAmount`/`removeFilter`), reference shot matching (`matchReference`/`matchStrength`/`protectSkin`/`removeMatch`) and `removeLut` are Studio-inspector actions for the person, not available to agents; if asked, point the person to the inspector.
- Stills: sliders, curves, wheels and `hsl` render on stills (via the still's canvas LUT) and produce real capsules; non-HSL `hueCurves` and cross-channel 3D LUTs are refused with `code: 'still-unsupported'` instead of making a fake capsule that does not change the picture. On stills prefer sliders + `hsl` + curves.

Workflow:
1. Run `color-get` on the same target `clipIds` to inspect current grade, `availableLuts`, `availableFilters`, `match`, `stateRev`, and `ledger`.
2. Run `color-measure` to read luma p0.5/p99.5, clipping/crushing %, shadow/mid/highlight RGB balance, and 123° skin-line offset — rely on numbers, not screenshots.
3. Call `color-filter-apply` with `baseRev`, `label`, `reason`, and the look parameters, then run `color-measure` again to verify. On `version conflict`, re-run `color-get` and retry. Each change is recorded in the color ledger and `.openfilm/color-provenance.json`.

### Timeline color filter entries & changing styles (color ledger)

Each filter is a `looks/fx-<filterId>.ctf` layer before the clip's manual `shot-*.ctf` layer. A marker at the bottom of the clip opens its shot corrections in the inspector. The film's chain URLs determine the shot grade. The Rust helper keeps edit history in `.openfilm/color-filters.json` and `color-events.jsonl`. Independent timed grades in `openfilm-color-layers` can span cuts. Leave them intact when changing a shot.

Standard five-step flow for an overall style / style change:
1. One `color-get` with the same target `clipIds` → take `stateRev` as `baseRev` and read `ledger`: `ledger.filters` (per-clip entries with `filterId, label, origin, amount, enabled, editedByPerson, scopeClipIds` **and `baseParams`** — current base parameters, reflecting any manual parameter edits the person made on the card), `ledger.avoid` and `ledger.recentRemoved` (AI styles the user explicitly deleted), `ledger.untrackedLayers` (unknown manual/shared layers). Do not dump the whole `.openfilm` JSON files.
2. Sort current grading into four buckets with different protection:
   - Manual `shot-*.ctf` layer (inspector sliders/curves/HSL): the person's own; never touched by `fx` writes.
   - `origin === 'user'` or `editedByPerson === true` (`AI·已手调` badge) `fx` entries: **keep by default**.
   - `ledger.untrackedLayers` / old CSS / extra `filter-*` or `.cube` not in entry: leave alone, mention briefly in reply.
   - Pure unedited AI style layers (`origin === 'agent' && editedByPerson === false`): the ones a style change replaces.
3. Check `ledger.avoid` / `recentRemoved` (user deletions of AI filters). Do **not** re-apply a just-deleted preset/style unless the user explicitly names it again; if a new style is close to one, lower `amount` (e.g. `0.5`) and say how it differs.
4. Call `color-filter-apply` with `kind: 'add'`, target `clipId`/`clipIds` (or `allVisual: true`), `baseRev`, `label` (short readable Chinese name shown on the capsule), `reason` (one-sentence intent shown in capsule card), `presetId` and/or `baseParams`/sliders/`hsl`/`curves`/`wheels`/`hueCurves`, `amount` (0–1], `replacePureAi: true`, and `styleBatch` (one batch id per multi-clip pass) to supersede old unedited AI layers on those clips in one transaction. It returns `superseded` and `preservedHandTuned`. (`kind: 'remove'` with `actor='agent'` detaches without adding to user `avoid`; `amount` always recomputes from immutable `baseParams` without drift; `restore` re-attaches for undo.) To fine-tune an AI capsule, use `kind: 'amount'` or add a replacement with `replacePureAi: true` and the merged `baseParams` you want; never switch to the manual `shot-*.ctf` layer.
5. Verify with `color-measure` and report plainly: which previous AI style you replaced, which hand-tuned filters you kept, and where the capsule is.

### Manual parameter edits by the person on the filter card (preserve them)

On the filter card, the person can edit only the numeric chips shown for that filter. The 13 supported `adjust` controls are 色温 (`temperature`), 色调 (`tint`), 曝光 (`exposure`), 对比度 (`contrast`), 柔和对比度 (`soft-contrast`), 高光 (`highlights`), 阴影 (`shadows`), 白色 (`whites`), 黑色 (`blacks`), 通透 (`brilliance`), 饱和度 (`saturation`), 鲜艳度 (`vibrance`), and 褪色 (`fade`). A value manually set to zero keeps its chip. Unused default zeros stay hidden. Existing curves open the shared curve editor. HSL band and preset chips are read-only. While dragging, the person sees a live preview. Intermediate values do not write the file or ledger and do not notify you. Releasing at the starting value is a no-op. Each confirmed change:

- Writes the new `.ctf` recomputed from the updated `baseParams` at the current `amount` (so picture preview changes immediately and chain URLs / `film.html` layer order stay untouched) and sets `baseParams` in the ledger to those new base parameters.
- Appends one `filter.params` event (`actor=user`) to the color ledger (`color-events.jsonl` + snapshot): `filterId`, `label`, `clipIds` (all clips carrying that fx layer), `sourceClipId` (the clip card the person clicked), `paramGroup`/`paramKey`/`paramLabel`, `from`/`to` for `adjust` (or `fromPoints`/`toPoints` for `curves`), `amount`, `baseParams`, `paramsDigest`, and ISO `at` timestamp. One drag with a changed final value records one event and one undo step, even with pauses. Undo and redo each apply the restored value and append their own event. Read the latest `baseParams` with `color-get` before continuing.
- Marks `editedByPerson: true` (`AI·已手调`) and updates `paramsDigest`, so later `kind: 'amount'` calls scale the person's updated `baseParams` and `replacePureAi` / `replaceFilterIds` keep the entry (`preservedHandTuned`). `filter.params` never adds to `ledger.avoid` and never means "user dislikes this style".
- Reaches you in `<studio_note>` as `<color_events>` on your next tool result or next chat message (same persistent cursor, at-least-once, acked only after `noteSaid` delivery as user removals), summarizing each hand-edited parameter's from → to and telling you to preserve them. It is also surfaced in `color-get`'s `ledger.unreadEvents`.

Rules when adjusting a filter afterwards:
1. Always `color-get` first (read `ledger.filters[].baseParams`, `ledger.unreadEvents`, and `<color_events>`) and check `editedByPerson` before touching any `fx` filter. On `editedByPerson === true` entries, treat `baseParams` as the person's own values, not the AI's original numbers.
2. **Preserve manual values — never overwrite them back**: to change strength use `kind: 'amount'` and to enable/disable use `kind: 'toggle'`; both keep current `baseParams` intact. Do not build a replacement from stale pre-hand-tune `baseParams` or preset defaults that reset or overwrite what the person changed. If a new look genuinely needs to change the same parameter the person set by hand (e.g. user explicitly asks you to raise contrast after they set it), use the current `baseParams` as the base and state in `reason` that you changed that hand-tuned parameter.
3. Style changes (`kind: 'add'` with `replacePureAi: true`) still keep hand-tuned filters on the chain; never pass any override to force-replace them. Never edit `.openfilm/color-filters.json` or `.openfilm/color-events.jsonl` yourself.

Events about the person's filter actions arrive in `<studio_note>` as `<color_events>` (appended to your next tool result or next chat message; cursor acked only after delivery). Respect their wording: `filter.params` with `actor=user` is a manual parameter adjustment on the card (keep those parameters, never add to avoid); `actor=user` removal means the user rejected that effect (avoid re-applying unasked); `filter.detached` (clip deleted) or `actor=external` removal (external edit / undo) only update state — do not treat them as dislike of the style. Never edit `.openfilm/color-filters.json` or `.openfilm/color-events.jsonl` yourself.
