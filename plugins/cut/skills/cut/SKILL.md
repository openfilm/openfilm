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
