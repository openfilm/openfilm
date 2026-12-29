---
name: film
description: How an OpenFilm film is made, and how to see it. Read it whole before you make or change a film, its film.html or its pages, and before you look at one.
---

# Making a film

## The project

A folder:
- `film.html`: the film. The person edits it in Studio at any moment: read it right before you change it, and change only what you mean to. Take a file out of it before you delete the file, so the film never points at one that is gone.
- Pages (`*.html`): pictures written as code, with the files they load by relative path.
- `assets/`: media files (video, pictures, sound). The person sees every one in Studio: keep only what the film can use, and delete the pieces you made them from.
- Files and folders starting with a dot (`.openfilm`, `.git`) belong to the tools: leave them.

Studio can merge the person's timeline edits back into `film.html` when an outside tool overwrites it with an older copy. Before a large edit, keep a version: `openfilm film history save <name>`. `openfilm film history` lists them, and `openfilm film history restore <id>` puts one back, what was there kept first. They are the ones of **Version history** in Studio, where the person does the same with **Save version** and **Restore this version**.

## film.html

After each batch of edits, run `openfilm film look --check` in each changed timeline's folder. This checks the file format without rendering. If it fails, reread the current file and fix only your own mistakes on the reported clips. Preserve the person's edits and the intended picture and sound. Check once more. If anything remains unclear or the check still fails, stop and report the file, lines and remaining problems. Leave any restore to the person.

    <!doctype html>
    <html>
    <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=1920, height=1080">
    <style>
      .card { object-fit: cover; border-radius: 24px; }
    </style>
    </head>
    <body>
    <section>
      <iframe src="title.html"></iframe>
      <img src="assets/logo.png#t=0,3" at="6" style="left: 1640px; top: 60px; width: 200px">
    </section>
    <section>
      <video src="assets/a.mp4#t=2,8" at="2" class="card" style="left: 160px; top: 90px; width: 1600px; height: 700px"></video>
    </section>
    <section>
      <audio src="assets/bed.mp3" volume="0.6"></audio>
    </section>
    </body>
    </html>

- The viewport is the film's frame, in CSS pixels; without it, 1920×1080.
- Each `<section>` is a track of clips that do not overlap; any clip goes on any track. The sections are the tracks as Studio's timeline shows them, top first: the first one's pictures are on top, so titles go before the footage they cover, and the background last. What a page does not paint is transparent; a moment with no clip is black.
- Put a new clip on a track that is free at its time and holds clips like it: titles with titles, footage with footage, sound with sound. Add a track only for a clip that must be over or under one already there at that time, and leave no track empty.
- A track the person `locked` is theirs: change nothing on it. A `hidden` track shows and plays nothing; a `muted` one plays no sound.
- A clip is an element: `<iframe>` a page, `<video>`, `<img>` a picture, `<audio>` a sound. Write `<img>` without a closing tag.
  - `src` is the file relative to film.html. Use `#t=in,out` for an excerpt. To play through the end of a video or sound, write `#t=in` or omit the fragment for the full file. Avoid computing an out point from a rounded duration or frame count. A picture, or a page without a `duration`, needs `#t=0,length` to say how long it stays. For files with several sounds, an `<audio>` plays the first sound or the one `#track=` names by number (`#t=12,15&track=2`). A `<video>` plays the first sound.
  - `at`: where it starts in the film, in seconds; without it, 0.
  - For consecutive shots, use one shared cut time on one track. Derive the next `at` from the preceding shot's actual end including trim and speed. Never round the two edges separately or put a shot on another track to hide a fractional-frame overlap. For example, a shot at 0 ending at 4.410 s is followed at 4.410 s, even on a 30 fps timeline. To cut at 4.400 s, trim the outgoing shot to that same boundary. Preserve existing `data-openfilm-frame-cut` markers and their exact times.
  - `left`, `top`, `width`, `height` in its `style` (px) and `rotate` (degrees, clockwise): where it sits. Without them, a video or picture is the stage, and a page is its own size, centered. With only `width` or `height`, the other keeps its proportions.
  - Its look is CSS, in `class` or `style`: a video or picture fits whole in its box unless you say otherwise (`object-fit: cover` crops it to the box).
  - It moves by CSS animation: `animation` in its `style`, its `@keyframes` in film.html's `<style>`. Its time starts at the clip's `at`. Use `translate` (px, or `vw`/`vh` of the stage) and `scale` only inside `@keyframes`. These and `rotate` animate around the center of the clip's box. Keep `transform`, `left` and `top` out of keyframes. `--clip-length` is how long the clip is (`4.2s`): time a way out from its end with it. For example a slow push in and a push out to the left:
    `<style>@keyframes push { from { scale: 1 } to { scale: 1.1 } } @keyframes out { to { translate: -100vw 0 } }</style>` … `style="animation: push var(--clip-length) linear both, out .5s ease-in calc(var(--clip-length) - .5s) both"`. Shots that follow one another go end to end on one track. A transition at a cut is each shot's way in and out on that same track. Only clips that must show at once overlap on two tracks.
  - A cross dissolve is written as Studio writes one, so the person can resize or remove it there and the shots stay on their track: the incoming shot is cut where the dissolve begins, its first part (as long as the dissolve) on the track above over the outgoing shot's end, fading in, its rest on its own track from the cut. Both parts carry the same `data-link`, so Studio takes them as one shot (moved, trimmed and deleted together). The outgoing shot stays whole. A 0.5 s dissolve from a.mp4 into b.mp4 at 6 s, both parts of b linked as `b`:
    `<section><video id="b" data-link="b" src="assets/b.mp4#t=0,0.5" at="5.5" overrides='[{"fade":[0.5,0]}]'></video></section>`
    `<section><video id="a" src="assets/a.mp4#t=0,6"></video><video id="b-2" data-link="b" src="assets/b.mp4#t=0.5,6" at="6"></video></section>`
  - `speed` (video, sound and page): 0.1 to 100. The clip lasts `(out − in) / speed` seconds. To make it faster or slower, change `speed` only: never make the file again at another speed, nor move its `.vtt`'s times, nor change a page's own timing. Its words (the `.vtt` beside it) follow `speed` on their own. A page at a speed is asked for its seconds that much faster (an MG at `speed="2"` plays its 4 s in 2); a film in the film plays its picture and sound so. The clip's own `animation` stays on the film's time.
  - `speed-curve` (video and sound): a speed that changes over the clip (a ramp, bullet time): points of a second of the file and the speed there, `speed-curve="2 1, 3.4 5, 6 1"`, easing between them. Write `speed` with it, their average, for it says how long the clip lasts: `(out − in)` divided by the sum of the stretches' lengths, each its seconds of the file ÷ the mean of the speeds at its two ends (above: 1.4 ÷ 3 + 2.6 ÷ 3 = 1.333 s for `#t=2,6`, so `speed="3"`). Both parts of a clip cut in two keep the points, each with its own average.
  - A video's picture is mended by properties of its `style`, each worked out once by the computer it plays on: `--of-denoise: 50` (its noise out, 1–100), `--of-stabilize: 50` (its shake smoothed, 1–100), `--of-deflicker: on` (a flickering light evened), `--of-motion-blur: 50` (what moves smeared, 1–100) and, for a clip slower than 1×, `--of-slow-motion: flow` (the frames in between worked out, so it is smooth; `blend` fades one into the next, for tangled motion). Never make the file again for these.
  - `reverse` (video): add the bare attribute to play the trimmed picture and its embedded sound backwards. Keep `#t=in,out` in ascending order and `speed` positive. The same works on an `<audio>` sourced from a video. To play a standalone sound backwards, make a separate reversed audio file and use it without `reverse`. Keep the original file.
  - `volume` (video and sound): 1 is the file's own level; `muted` silences it.
  - `id`: a name, unique in the film; without it, the file's name.
  - `disabled`: the person turned the clip off: it is neither seen nor heard, and keeps its place. Leave it so.
  - `overrides`: changes made to the clip in Studio without touching its file, as a list of entries: the person's, and the keyframes the Keyframes plugin writes (its skill says how, when the person has it on). Keep every entry you do not mean to change. The clip's own entry, the one without `at` (at most one), holds its fades, its volume over time and how its sound is changed; add to it, or add it:
    - Fades, `{"fade": [in, out]}`: seconds its picture and sound fade in from nothing at its start and out to nothing at its end (`[0, 2]` fades out over its last 2 s; a sound bed that ends with the film, `[1, 3]`). Any clip.
    - Volume over time, `{"volume": [[12, 1], [13.5, 0.25], [16, 1]]}` (video and sound): its level over time, each point a second of its file, as `#t=` counts them, and a level as `volume` (0 silent). Between points it glides; before the first and after the last it stays. A point may name its glide to the next as a third element, `[13.5, 0.25, "ease-out"]`: `"ease-in"`, `"ease-out"` or `"ease-in-out"` (none: linear). Music lower under a voice is not this but `"audio": {"duck": 10}`, below.
    - Its sound changed, `{"audio": {"denoise": 0.5}}` (video and sound), only what differs from the file: `"denoise"` 0 to 1 (steady noise taken down), `"dereverb"` 0 to 1 (a room's echo taken down), `"enhance"` 0 to 1 (speech clearer and more even), `"eq"` `[low, mid, high]` dB (-12 to 12), `"voice"` (`"deep"`, `"man"`, `"woman"`, `"child"`, `"elder"`, `"chipmunk"`, `"giant"`, `"monster"`, `"robot"`, `"mecha"`, `"alien"`, `"ghost"`, `"whisper"`, `"tremble"`, `"crowd"`) with `"pitch"` and `"formant"` in semitones where the voice's own are not wanted, `"place"` (`"room"`, `"bathroom"`, `"corridor"`, `"hall"`, `"church"`, `"cave"`, `"valley"`, `"stadium"`, `"phone"`, `"intercom"`, `"radio"`, `"megaphone"`, `"announcement"`, `"underwater"`, `"wall"`) with `"wet"` 0 to 1 (0.5 when not written), `"channels"` (`"left"`, `"right"`, `"mono"`, `"swap"`), `"balance"` -1 to 1, `"duck"` 1 to 30 on music (how many dB it goes down while someone speaks in the film's other sounds, and comes back after: found by itself, wherever the voices are moved), and `"preservesPitch": false` (its pitch goes with its speed).
    - All in one entry: `overrides='[{"fade":[0.5,2],"volume":[[0,1],[4,0.3]],"audio":{"enhance":0.5}}]'`. Never make a faded or a processed copy of a file for what these do. A line of words' entry `{"at":".t","text":"…"}` may carry `runs`: some of its characters in a look of their own, `[{"from":0,"to":2,"style":{"fontFamily":"ZCOOL KuaiLe","fontSize":"1.5em","color":"#ffd400"}}]` (characters counted from 0, a line break one; `em` of the line's size). Keep them when you change the words, moved with the characters they style.
  - `size` (page): the px a page without its own `width` and `height` is laid out at; without it, the stage's. Studio sets it when the frame changes shape. Keep it as it is; remove it only when you lay the page out again for the new frame.
- A clip's `data-label` is the color the person marked it with on Studio's timeline: `red`, `orange`, `yellow`, `green`, `teal`, `blue`, `purple` or `pink`. It changes nothing in the film. Keep it, and when they ask for clips by their color ("the red ones"), these are the clips. Mark clips with a color only when asked.
- Cut a long recording by trimming it: every clip of it is the same file with its own `#t=`. Never cut, crop or re-encode media into new files; CSS crops.

## Track a selected subject

Run this in the project to isolate a specific person or object. It downloads SAM 2.1 Tiny on first use (about 83 MB), processes the frames locally and prints a mask file path and CSS. Add the three printed properties to the video clip's style, preserving the rest. Leave the file in `cutouts/` with the project. Check several frames with `openfilm film look`.

```sh
openfilm film track assets/game.mp4 --from 2 --to 5 --fps 24 --keys '[{"frame":0,"points":[[0.3,0.4,1],[0.7,0.4,0]]},{"frame":36,"box":[0.4,0.1,0.7,0.9]}]'
```

Use the clip's source in/out seconds, with the out point excluded. Frame 0 starts at the in point. Coordinates are fractions of the uncropped picture, measured from its top left. A point is `[x,y,1]` to keep or `[x,y,0]` to exclude. A box is `[left,top,right,bottom]`. The first selection tracks both ways. To correct drift, run again with all prior selections and a new positive point or box on the correction frame. Use the new CSS. Playback and export read the saved masks without loading the model.

## A page

    <script type="module">
    window.film = {
      frame(t) { /* draw the whole picture at t seconds */ },
      duration: 6,                  // optional: the page's own length, in seconds
      ready: loadEverything(),      // optional: a Promise; drawing starts once it settles
      width: 480, height: 320,      // optional: a page that is only a part of the picture
    };
    </script>

**The one rule: the picture depends only on t.** The same t always draws the same picture, whatever was drawn before and in whatever order.

- One shot per page: a film of five shots is five pages cut together in film.html, so the person can trim, reorder and replace each one. What the pages share (fonts, colors, a logo) goes in a file they load.
- Studio edits elements, not pixels: make what the person may change a DOM element.
- Without `width` and `height`, a page is the size of the stage: lay it out for it. With them (a chart in a corner), it is that size, and its clip's style puts it in place.
- A page's t is its own time, starting at 0. Where it sits in the film, and for how long, is film.html's.
- The host calls `frame(t)`; a page never animates by itself (no animation loop, no autoplay).
- The picture is captured once `frame` returns, or once the Promise it returns resolves. Create a WebGL context with `preserveDrawingBuffer: true`. Wait for the graphics chip before it resolves (WebGL: `gl.readPixels` of one pixel; WebGPU: `await device.queue.onSubmittedWorkDone()`).
- A heavy picture (a path tracer) takes its samples inside `frame(t, { sample, samples, preview })`, each seeded by its number: few when `preview` is true (Studio, `openfilm film look`), all of them otherwise; a long frame calls `window.filmHost?.progress?.()` as it goes (SPEC.md §3).
- A page has no sound: every sound is a clip in film.html. A shot's sound effect goes at the film second it plays: the page clip's `at`, plus the page's t, less the clip's in point (a hit at t = 2 in a clip at 5 goes at 7). When you move the page clip, move its sounds with it.

The words of a sound or a video are a WebVTT beside it with the same name (`vo/1.wav` → `vo/1.vtt`): a cue per subtitle line, a timestamp tag at each word. When the first words timed this way come in, Studio, while the project is open in a window of it, adds a caption track of them to film.html by itself, unless the film has a caption track already; never draw subtitles in a page. To put its words right, or end its lines elsewhere, change no time: `openfilm film captions` prints what was heard as text, and `openfilm film captions --lines <file>`, one caption a line, times your lines by it and makes the track or writes it again; lines of one part of a long recording leave the rest as it was heard. Captions in another language than the one spoken are a WebVTT of your own, timed on the film: `captions/<name>.vtt`, shown by `<track kind="captions" src="captions/<name>.vtt" label="<name>">` in a section of its own; the words heard stay as they were said.

## Timelines

A project can hold several films side by side, as tabs over Studio's timeline: a 9:16 one beside the 16:9, a 15-second teaser, a second cut to compare. `film.html` is the first tab's, the project's cover; each other one is `timelines/<name>/film.html`, a film like it with its own frame (its viewport) and the same project's files, named from its folder: `../../assets/a.mp4`, `../../title.html`. Its tab shows its folder's name until the person renames it (`.openfilm/timelines.json` is Studio's: leave it). None of them is "the main one": what is exported or published is the one the person picks, the one shown unless they pick another. An editing project (Export › Editing project, to keep cutting in another editing program) takes every timeline at once, or those the person ticks: one project, a sequence each, their media shared.
- What the person asks is about the timeline Studio shows (your message says so when it is not `film.html`), unless the message names others: a timeline named in it is its film's path (`timelines/Vertical/film.html`, `film.html`), and it may name several, or all of them. Then change those it names (the one shown only if it is among them). Read each right before you change it, as you would film.html.
- Make a new timeline only when the person wants another film beside the ones they have (another shape, a shorter cut, a second try to compare): a folder under `timelines/` named for it, the film copied in with every `src` and `href` named from there, and the others left as they are. A change they might not like needs no copy: Studio keeps each of your turns, and the person can undo one. Never change which film is first, nor delete a timeline: the person does, in Studio.
- A timeline can be a clip of another, as a compound clip is: `<iframe src="timelines/Intro/film.html#t=0,8">` in `film.html` (from a timeline, `../Intro/film.html`; `film.html` from there, `../../film.html`). It plays that film, so what changes there changes here. Never put one in a film it holds, at any depth.
- `openfilm film` commands run in a timeline's folder are about that timeline.

## Pointing at the film

In the app the person points at the film in Studio, and you point back, with links to film.html: `film.html#s3` a clip by its `id`, `film.html#t=12.5` a moment, `film.html#t=12,16` a stretch, in seconds, and `film.html#t=12.5&xywh=640,200,320,180` a part of the picture then (x, y, width, height in the stage's pixels). A timeline's links name its own film: `timelines/Vertical/film.html#t=12.5`.

## Seeing it

<!-- in the app -->
Studio plays each change live, as it will be exported, and the person exports a video from Studio's Export. Render one yourself, `openfilm film render` in the film's folder, only when they ask you for a video file (Export failed for them, say), never on your own nor to check your work: `openfilm film look` does that. Link the file it writes.

<!-- in a terminal -->
Studio plays each change live, as it will be exported: render a video only when the person asks for a file. What goes to another program (a project for Premiere Pro, DaVinci Resolve, Final Cut Pro, Jianying or CapCut, a subtitle file, a GIF, sound or frames alone, another codec or shape) is `openfilm film export`; its `--help` says every kind.

<!-- everywhere -->
`openfilm film look 4.5`, in the film's folder, shows one detailed frame (up to 1568 px on its long edge), and `openfilm film look 0.3 2.6 8.4-8.8` several moments in one sheet, a frame for each time and three across each stretch. After a change, name the moments it touches (where a clip now starts, a cut, a title on screen) and look at them in one sheet. `openfilm film look 3-6` is a dense sheet of a stretch, for movement through it, and `openfilm film look` alone a contact sheet of the whole film, for when the person asks to check the film or a longer piece of work is done: each draws twelve frames and takes about twice as long as a few moments. A sheet shows the sound under it, and every look checks that the same t draws the same picture. `openfilm film look assets/a.mp4` is a media file. Read timed speech first (`openfilm media get asr`). Read a compact sheet once, keep brief notes with its timecodes, then use those notes for later edits. If the source sheet was reused and you already saw it, skip reading the same picture again. For fine detail, request just the specific frame (`openfilm film look assets/a.mp4 4.5`).

Studio plays and exports a film as it is mixed, each sound as loud as its file at its clip's volume, unless the person picks a loudness at export. Make the mix right in the film: `openfilm film look --loudness=-14 --apply` says how far it is from online video's loudness, sets every sound's volume for the one change that brings it there (or as close as its peaks let volume bring it; a clip's fades and volume over time go with its volume), and says where the mix lands: the mix is done. Without `--apply` it only says the new volumes.

Render with `openfilm film render --loudness` only when the person asks for a delivery loudness (`-14` online video, `-16` a podcast, `-23` broadcast). After a render, `openfilm film look --full` watches every frame of the rendered film for white flashes, jumping frames, still pictures and black.

A render that stopped on its own (a crash or the computer asleep) is resumed by running it again with the same options: it draws only what it had not finished. Cancelling on purpose clears its chunks.
