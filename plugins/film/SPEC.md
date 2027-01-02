# OpenFilm Protocol 0.1 (draft)

A film is a web page, `film.html`, that cuts pages, footage, pictures and sound together. A page is a web page that
can draw any moment of itself.

That is the whole idea. A page exposes one object, `window.film`, so it can be previewed, scrubbed, checked,
rendered to video, cut into a timeline and edited by any host that speaks this protocol. It may be written with any
library or none: three.js, p5, Canvas 2D, WebGL, GSAP, SVG, plain DOM. The protocol says nothing about how a page
draws, only how a host asks it to.

The key words MUST, SHOULD and MAY are used as in RFC 2119.

## 1. The film: film.html

The edit, the part a person adjusts by hand in an editor, is `film.html`: HTML that says which clip plays when and
where, and CSS that says how each looks. A page draws a shot.

```html
<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1080, height=1920">
<style>
  .card { object-fit: cover; object-position: top; border-radius: 24px; }
</style>
</head>
<body>
<section>
  <iframe id="title" src="scenes/title.html" at="1" style="left: 80px; top: 120px; width: 920px"
          overrides='[{"at":"#title","text":"Aura Pods","style":{"color":"#7fd4ff"},"t":[0,-40]}]'></iframe>
</section>
<section>
  <video id="open" src="assets/a.mp4#t=12.2,15" speed="0.5" volume="0.8" class="card"
         style="left: 56px; top: 700px; width: 968px; height: 474px" overrides='[{"fade":[0.5,0]}]'></video>
</section>
<section>
  <audio id="bed" src="assets/bed.mp3#t=0,10" volume="0.5"></audio>
</section>
</body>
</html>
```

- The stage, the frame in CSS pixels, is the viewport: `<meta name="viewport" content="width=…, height=…">`;
  without one, 1920 × 1080. The head is the film's own (styles, fonts, the `@keyframes` its clips move by), with no
  script.
- An optional `<meta name="openfilm-color-layers" content="…">` in the head holds an HTML-escaped JSON array of
  grades in film time. Each has a unique nonblank `id`, integer `startMs` and `endMs` (0 ≤ start < end), and an
  ordered `steps` array. A grade covers the start but excludes the end, even across cuts. Overlapping grades apply
  in array order. They leave each clip's own grade in place. The empty array needs no tag.
  Each step has a nonblank `id` unique within the grade, a `key`, a finite `value` and an `origin` (`user`, `agent`
  or `unknown`). `exposure` takes −4 to 4 stops, `fade` 0 to 100, and `contrast`, `soft-contrast`, `temperature`,
  `tint`, `highlights`, `shadows`, `whites`, `blacks`, `brilliance` and `saturation` −100 to 100. Optional fields
  are `amount` (0 to 1, default 1), `enabled` (default true), `agentId` (string) and `editedByPerson` (boolean).
- The body is the tracks, each a `<section>`, in the order a timeline shows them: the first on top (a host stacks
  them; a page's own paint order does not). A track has no kind: any clip goes on any track. A track's clips do not
  overlap; overlapping pictures (a picture-in-picture, a title over footage) sit on different tracks. A track may be
  `hidden` (no picture and no sound), `muted` (no sound) or `locked`: the person's, so an agent changes nothing on it
  and an editor keeps it from being changed. Like any element of the film it may carry `id`, `class`, `title`,
  `lang`, `dir`, `aria-*` and `data-*`, which say nothing to the film.
- A clip is an element: `<iframe>` a page, `<video>`, `<img>` a still picture, `<audio>` a sound, holding nothing.
  Write `<img>` without an end tag. Readers tolerate one redundant `</img>` immediately after the image, with only whitespace between.
  - `src`: its file, relative to film.html. Which seconds of it play is a media fragment: `#t=in,out` in the file's
    own seconds, `#t=in` to its end; without one, all of it. A still, or a page without a `duration`, has no end:
    its `#t=0,length` is required, and is how long it stays. A file with several sounds (a recording with the
    microphone and the computer's sound apart): an `<audio>` of it plays its first, or the one its fragment names by
    number, as Media Fragments name a track: `#track=2`, with a part `#t=12,15&track=2`. A `<video>`'s own sound is
    its first.
    For video and audio, an explicit out point may exceed the measured duration by up to 50 ms of source time
    to account for rounding and container timing. The in point must be inside the file. The cut stays at the
    written time and the picture holds its last available frame until the cut.
  - `id`: unique across the film; without it, the file's name.
  - `at`: where it starts on the film, in seconds from 0 (default 0).
  - `speed` on videos, sounds and pages: the playback rate, 0.1 to 100, sound keeping its pitch. The clip lasts
    `(out − in) / speed` on the film. A page is asked for its seconds that much faster (below); a film in the film
    plays its picture and its sounds so. The clip's own animation (its `animation`, its fades) is on the film's time,
    as it is at any speed.
  - `speed-curve` on videos and sounds: a speed that changes over the clip, as points of a second of the file (as
    `#t=` counts them) and the speed there, 0.1 to 100: `speed-curve="2 1, 3.4 5, 6 1"`, two points or more. Between two
    points the speed eases from the one to the other over the film's time, so a stretch from speed a to speed b lasts
    its seconds of the file divided by (a + b) / 2; before the first point and after the last the speed stays. The
    clip's length is still `(out − in) / speed`: its `speed` is the average, and what the curve says is brought to it.
    A clip cut in two, or trimmed, keeps the same points in each part, with the average of that part.
  - `reverse` on `<video>`: plays its picture and embedded sound from the end of the source interval to its start.
    An `<audio>` sourced from a video can reverse its detached sound. Standalone audio files cannot use `reverse`.
    The source interval is still written as `#t=in,out` in ascending order, and the clip keeps its duration.
  - `volume` on videos and sounds: linear gain, 1 the file's own level; `muted` is 0.
  - `disabled` on any clip: neither drawn nor heard. Its timing, source trim and volume stay in place, and its
    length still counts toward the film's end. Removing the attribute enables that clip again. Studio toggles the
    selected clips with Shift+E or their context menu; it does not change the track's flags.
  - `size` on pages: `size="1920x1080"`, the CSS pixels a page without its own `width` and `height` (§2) is laid
    out at; without it, the stage's. An editor writes it when the stage changes shape, so such a page is scaled into
    its box like a video rather than laid out again in the new shape.
  - Where a picture sits is its own style's `left`, `top`, `width` and `height` in stage pixels, and `rotate` in
    degrees, clockwise about its center. Nothing else places a clip: the host does, on the element, so no other CSS
    moves it (`position`, `transform`, `margin` and the like in a clip's style are an error). `width` and `height`
    default to the picture's own size (a page's `width × height` (§2), a video's or still's pixels); with one of them,
    the other follows the picture's proportions. A video or still is its box, the picture in it as its CSS says
    (`object-fit: contain` unless the film says otherwise: `cover` crops it to the box); without a box it is the
    stage. With `--of-fill`, a video or still fills the stage behind it, under it and with its opacity, blend mode and
    filter, even when the clip's box is smaller than the stage: with `blur`, itself scaled to cover the stage and
    blurred (as far as 5% of the stage's long side; `blur 80` says how strongly, 0–100, 50 when not said); with a
    color (`--of-fill: #ffffff`), that color.
    `--of-flip` turns a video or still over about its box's middle, before its `rotate`: `x` across, `y` down, `x y`
    both. What its CSS says of its box (`clip-path`, `mask`, `object-position`, corners) goes over with it.
    A page is fitted whole inside its box, centered; without one it is its own size, centered, so a page without a
    size covers the stage.
  - How a picture looks is CSS: its `class` and the rest of its `style` (`border-radius`, `clip-path`, `mask`,
    `filter`, `opacity`, `mix-blend-mode`…), and the film's `<style>`.
  - How a picture moves is CSS animation: its `animation` (in its `style` or by its `class`), by `@keyframes` in the
    film's `<style>`. An animation runs on the clip's own time, 0 at its `at`, and a host holds it at each frame as it
    holds a page's (§4). Keyframes move a picture with `translate` (stage px, `vw` and `vh` of the stage), `rotate` and
    `scale`, on top of its box: about its box's center, its box unchanged. They may change any other property of its
    look (`opacity`, `filter`, `clip-path`…), never what places it. On every picture a host sets `--clip-length`, how
    long the clip is on the film (`4.2s`), so a way out can be timed from its end:
    `animation: out .6s ease-in calc(var(--clip-length) - .6s) both`. A `transition`, whose progress is history, is an
    error. A host registers the effects' custom properties, so a `filter` that reads them eases each by keyframes of
    its own: `--fx-blur` and `--fx-glow` (lengths), `--fx-brightness`, `--fx-contrast`, `--fx-saturate`,
    `--fx-grayscale` and `--fx-invert` (percentages), `--fx-hue` (an angle), as in `filter: blur(var(--fx-blur, 0px))`; and
    `--fx-trim` (a number, 0–100: how much of a stroke is drawn, for its `stroke-dashoffset`). A picture that sets or
    animates `--fx-z` (a length toward the viewer), `--fx-rx` or `--fx-ry` (its turn about its X and Y axes) is in 3D:
    the host places it so about its center, under the film's camera (a perspective of 1.389 times the stage's width,
    looking at its middle), which the film has once any picture of it is in 3D. `--fx-ax` and `--fx-ay` (lengths) are
    its anchor point, stage px from its box's middle: its animation's `rotate` and `scale`, and its turns in 3D, are
    about there.
    A mask moves by seven numbers of its own, which a host registers too: `--mask-x`, `--mask-y` (its middle), `--mask-w`
    and `--mask-h` (its size), all four in % of the clip's box across or down (a band's `--mask-h`, of its shorter
    side), `--mask-rotate` (degrees), `--mask-feather` and `--mask-radius` (% of the box's shorter side). The clip's
    `mask-image` is the mask's shape (a line, a band, an ellipse, a rectangle, a star, a heart or one drawn by hand, as
    the editor writes it); a number that keyframes set stands in the place of the shape's own, the host drawing the mask anew for each
    picture: `@keyframes intro--mask-x { from { --mask-x: 20 } to { --mask-x: 80 } }`.
  - A video clip is graded by `--of-lut`: one or more color transform files of the project, applied in order to its
    decoded picture at the file's own bit depth, before any other CSS:
    `style="--of-lut: url(looks/in-sony-slog3.ctf) url(looks/beach.ctf) url(looks/out-rec709.ctf)"`. Each is an
    OpenColorIO Common Transform Format file (`.ctf`), an Academy/ASC Common LUT Format file (`.clf`), or a `.cube` LUT.
    The first takes the file's R′G′B′ code values (full range, 0–1); the last gives what the screen shows (BT.709
    primaries). A video shot in HDR (HLG, PQ: an iPhone's) is SDR first, as a browser shows it, and its first file
    takes that picture as it would an ordinary video's; unless the first is an input for HDR itself (`in-hlg.ctf`,
    `in-pq.ctf`), which takes the file's own code values. A film shows HDR footage and pictures in SDR everywhere,
    on an HDR screen too. Clips that name the same file are graded by it together. A page or a still clip is graded by
    `--of-lut` too, its picture being what the screen shows (sRGB): an input (`in-*.ctf`) or an output (`out-*.ctf`)
    is not applied, the files between work on it in ACEScct (reached by the sRGB curve and ACEScct's, the primaries
    as they are) and back, and a file after the output on the picture as shown. What changes each channel by itself,
    a saturation and a mix of the channels are applied to a page; any other operation (hue curves, a 3D LUT) is left
    out. A still has every operation, including HSL bands and imported 3D LUTs, drawn together once.
  - A grade moves by numbers that keyframes set, each in the place of what the clip's files say of it; what no keyframe
    says stays as they have it. A clip may have more layers of its own, `looks/shot-<id>~2.ctf`, `~3`… up to `~9`: each
    works on what those named before it in `--of-lut` make of the picture, so their order there is the order they are
    applied in, whatever their numbers. Every number below that is of a layer is the first's as written, and of another
    has its number after it: `--color-exposure-2`, `--color-lift-3`. A layer whose operations are inside an
    `<Info name="off">` is put out: kept, and doing nothing. In the clip's own layer
    (`looks/shot-<id>.ctf` in its `--of-lut`, empty where it has none): the numbers of its `adjust-…` operations, `--color-exposure` (−4–4, stops), `--color-contrast`,
    `--color-highlights`, `--color-shadows`, `--color-whites`, `--color-blacks`, `--color-brilliance`,
    `--color-temperature`, `--color-tint`, `--color-saturation`, `--color-vibrance` (−100–100) and `--color-fade`
    (0–100); a color at a time, `--color-red-hue`, `--color-red-saturation`, `--color-red-lightness` (−100–100), and
    so of `orange`, `yellow`, `green`, `cyan`, `blue`, `purple` and `magenta`; the saturation of the dark, the middle
    and the bright parts apart, `--color-saturation-shadows`, `--color-saturation-midtones`,
    `--color-saturation-highlights` (−100–100); the wheels, `--color-lift`,
    `--color-gamma`, `--color-gain` (red, green, blue and all three, `1 1 1 1` as it is), `--color-wheel-shadows`,
    `--color-wheel-midtones`, `--color-wheel-highlights` (red, green, blue); the curves, `--color-curve`,
    `--color-curve-red`, `--color-curve-green`, `--color-curve-blue` (a curve's points, `x y x y…` from 0 to 1, as many
    of them at each stop). And how strong a file after the output is, 0–100: a filter of the library's
    (`looks/filter-*.ctf`), `--color-filter`, an imported LUT (`looks/luts/*.cube`), `--color-lut`.
    `@keyframes intro--color-exposure { from { --color-exposure: 0 } to { --color-exposure: 1 } }`, and the clip's
    `animation: intro--color-exposure 2s linear both`. It is graded so on every frame, in an export too; a page by what
    a page takes of a grade (above).
  - A layer may work on a part of the picture alone, on a video or a still. Where, the clip's style says:
    `--of-place` for its first layer, `--of-place-2`, `--of-place-3`… for the others. A shape and its numbers by name,
    `--of-place-2: ellipse x 50 y 40 w 30 h 45 rotate 10 feather 20`: `linear` (past a line), `mirror` (a band),
    `ellipse`, `rect`, `star`, `heart` or `pen` (drawn by hand, with a `path "…"`), `x`, `y`, `w` and `h` in % of the
    clip's own picture (not of its box: however it is cropped, turned over or framed, the shape stays on what it was put
    on), `rotate` in degrees, `feather` and `radius` in % of its shorter side; or `person` (and a `feather`), the people
    in it, found by the model of a cutout's portrait detail. `invert` at the end is everywhere else. Its numbers move by
    keyframes, `--color-place-x`, `-y`, `-w`, `-h`, `-rotate`, `-feather` and `-radius` (`--color-place-x-2` of the
    second layer). A page has no picture to be taken apart: a layer of it with a place is left out.
    Which colors, the layer's own file says, in an `<Info>` a program that knows nothing of it passes over:
    `<Info name="key" color="0.42 0.35 0.31" hue="15" saturation="40" brightness="60" soft="30" />`: those near `color`
    (in ACEScct, as the picture comes to the layer), each of the three 0–100 how far from it still counts (100: all) and
    `soft` how gradually it ends; `invert="true"`, every other color. Both may be said of one layer.
  - A picture's finish is four numbers of its style, drawn after its grade and before its own `filter`, each 0 when not
    said and eased by keyframes: `--of-sharpen` (0–1: its finest detail), `--of-clarity` (−1–1: its larger shapes
    crisper, or softer below 0), `--of-grain` (0–1: film grain, another each 24th of a second, the same at the same
    moment) and `--of-vignette` (−1–1: its corners darker, or lighter below 0, as its crop leaves it).
    `style="--of-sharpen: 0.4; --of-vignette: 0.3"`. Their sizes go by the stage's long side. A further layer of its
    color has a finish of its own, by the layer's number (`--of-grain-2`), which goes where the layer works and is out
    when it is.
  - A video clip's picture can be mended before its LUTs and any other CSS, each when said, in this order.
    `--of-denoise` (1–100) takes its noise out: 25 a little, 50 as a rule, 85 strongly. `--of-stabilize` steadies it
    (below). `--of-deflicker: on` evens a light that flickers (a lamp's, a screen's, a time lapse's), by bands down the
    picture; a light that changes and stays is left. `--of-slow-motion` gives a clip that plays slower than it was shot
    the frames in between (as many a second as its file has, 60 at most): `flow` worked out by how the picture moves,
    `blend` one frame fading into the next, for motion too tangled to follow; it does nothing to a part played at 0.98×
    or faster. `--of-motion-blur` (1–100) smears what moves as an open shutter would: 50 is a shutter open for a frame
    of 1/30 s of the film, so a clip sped up is smeared over more of its file.
    `style="--of-denoise: 50; --of-slow-motion: flow"`. As with steadying, a host works them out once, in the copy it
    grades; a browser alone shows the picture as it is.
  - A video clip is steadied by `--of-stabilize`, a strength from 1 to 100: how its camera moves (across, down and
    turning) is measured, that path smoothed over about 0.1 s at 1 to 1.7 s at 100, and each frame moved and turned back
    onto it, before its LUTs and any other CSS. The picture is enlarged just enough that no edge moved in shows, by
    1.25 at most (a frame that would need more is steadied less); with `--of-stabilize-crop: none` it keeps its size
    and an edge moved in shows black. `style="--of-stabilize: 50"`. A host steadies the part of the file the clip plays
    once, in the copy it grades; a browser alone shows it as it is.
  - Footage and still pictures use local person effects through ordinary CSS custom properties. A still is processed
    once, an animated one picture by picture. `--of-cutout: 1` enables background removal. `--of-cutout-mode` chooses
    fast portrait (0), portrait detail (1, default), optional detailed subject extraction (2), chroma key (3), person
    edge refinement (4), or tracked subject (5). `--of-cutout-edge` is spatial, image-guided edge softness
    (0–1, default .25); `--of-cutout-shrink` contracts positive / expands negative (-1–1, default 0);
    `--of-cutout-despill` reduces foreground edge color contamination (0–1, default .35). Chroma key uses
    `--of-cutout-color` (a hex color, default #00ff00), `--of-cutout-key-tolerance` and `--of-cutout-key-softness`.
    `--of-cutout-outline` (0–1, default 0) draws a line around what a cutout keeps, whichever mode made it, behind the
    subject: 1 is 5% of the picture's shorter side wide. `--of-cutout-outline-style` is `solid` (default), `dashed` or
    `glow`; `--of-cutout-outline-color` a hex color (default #ffffff); `--of-cutout-outline-offset` how far it stands off
    (0–1, in the same measure, default 0). It follows the softened edge, holes included, and does not run along the edge
    of the picture where that cuts the subject off.
    Up to four faces of a picture are retouched: those higher than about an eighth of its longer side, or, where there is
    none, from about 8% of it on.
    Face retouching uses the `--of-beauty-` properties `smooth`, `light`, `warm`, `rosy`, `detail`, `even`,
    `dark-circles`, `smile-lines`, `eye-bright`, `teeth`, `lip`, `blush`, `shadow`, `blemish`, and `highlights`; the
    face's shape `slim`, `small-face`, `jaw`, `cheekbones`, `chin`, `forehead`, `eyes`, `eye-distance`, `eye-height`,
    `brow-height`, `nose`, `nose-wing`, `nose-length`, `smile`, `mouth-size` and `mouth-height`.
    Strengths default to 0 and range 0–1. `warm` and every shape but `slim`, `small-face` and `smile` also go down to -1:
    above 0 is slimmer (`jaw`, `cheekbones`, `nose`, `nose-wing`), larger or longer (`eyes`, `mouth-size`, `chin`,
    `forehead`, `nose-length`), higher (`eye-height`, `brow-height`, `mouth-height`) or farther apart (`eye-distance`).
    Pigment colors are `--of-beauty-lip-color`, `--of-beauty-blush-color`, and `--of-beauty-shadow-color` (hex colors).
    `--of-beauty-quality` chooses landmark regions (0, default) or optional semantic face regions (1).
    `--of-beauty-texture` retains fine residual texture (0–1, default .6); `--of-beauty-protect-glasses`
    attenuates eye/nose reshaping around semantically detected spectacles (0–1, default 1). Neither option alone
    activates beauty processing. Face shaping is aligned to the eye axis with aspect correction.
    A body is shaped over a part of the picture set by hand, without a model: `--of-body-legs` makes what lies between two
    heights longer (0–1; 1 is 1.3 times), what is below staying and what is above going up; `--of-body-slim` (-1–1) draws a
    box in toward its middle, below 0 out; `--of-body-zoom` (-1–1) enlarges a circle, below 0 shrinks it. Their areas are
    in parts of the source picture's width and height, from its top left: `--of-body-legs-area: <top> <bottom>` (default
    .55 .95), `--of-body-slim-area: <middle x> <middle y> <width> <height>` (default .5 .5, as wide as somebody standing
    in a picture of that shape, .6) and `--of-body-zoom-area: <middle x> <middle y> <radius, of the height>` (default
    .5 .3 .2). Nothing outside an area moves, but for what lies above longer legs.
    `--of-vision-bypass: 1` shows the original. These affect only the picture, keeping timing, placement and sound.
    The host processes decoded source frames before applying clip CSS. Preview may use a smaller analysis/output
    resolution; paused frames, reverse seeks and exports analyze their corresponding frames. Only explicit fast
    mode can reuse a mask, for at most 1/30 second during continuous forward playback. Analysis caches are bounded
    and distinguish source, timestamp, model, beauty, dimensions and preview quality. Quality modes never reuse an
    older mask for a different source time. Full-quality subject extraction may be substantially slower than playback.
    The reference host ships the ONNX and MediaPipe runtimes. Each model downloads on first use and is cached
    on disk after its size and SHA-256 are verified. Chroma key works without a model. No frames are sent to a service.
    Model sources, licenses and sizes are in `src/vision-models.mjs`; bundled licenses are in `models/vision/licenses`.
    Mode 5 uses `--of-cutout-track: t<64 lowercase hex digits>`. Cut and `openfilm film track` write the same
    project asset at `cutouts/<id>.ofmask`. Keep it when moving the project. Tracking processes source frames in
    order with bounded memory, restarting at each correction. A later first selection also tracks back to the in point.
    Reverse seeks and parallel export workers read indexed 512×512 masks by source time, independently of playback order.
    A missing mask fails export. Track again after replacing the source or extending the range.
  - `overrides` are the person's changes made in Studio, as JSON, a list of entries. An entry with `at` (a CSS
    selector), on a page clip only, tweaks an element of the page, applied by the host after each frame: optional `n`
    (which match, from 1), `t` (translate px), `s` (scale), `r` (rotate degrees) as the independent CSS transform
    properties so they compose with the page's own animation, `style` (CSS properties, camelCase or custom
    `--name`, applied with priority; an `animation` there plays the film's own `@keyframes`, which the host puts in
    the page, on the page's time like the page's own animations), `text`
    (replaces the element's own text: all of it when it has no child elements or only `<br>`s, a line break in `text`
    being a `<br>`; with other inline children, its first run of text, the children kept), `runs` (with `text`: some of
    its characters in a look of their own, `[{ "from": 0, "to": 2, "style": { "fontFamily": "ZCOOL KuaiLe",
    "fontSize": "1.5em", "color": "#ffd400" } }]`, each stretch the characters `from` up to `to`, counted from 0 as the
    text's characters with a line break one of them, in order and apart, drawn in a `<span>` of its own with `style` as
    an entry's style is; `em` is of the element's own size), `lock` (`true`: an editor keeps the element from being selected or moved; it changes
    nothing in the picture), `split` (its words animated part by part: `{ "by": "char" | "word" | "line",
    "animation": "rise .5s ease-out both", "stagger": 0.04, "start": 0, "order": "forward" | "reverse" | "center" |
    "random" }`, each character, word or line wrapped by the host and given `animation`, the film's own `@keyframes`,
    starting `start` plus its turn in `order` times `stagger` seconds into the page). An entry without `at`, at most
    one, on any clip, is the clip's own: `fade: [in, out]`,
    seconds (0 or more, to the millisecond, together no longer than the clip): its picture's opacity and its sound's
    gain ramp linearly from 0 to 1 over its first `in` seconds and from 1 to 0 over its last `out` seconds, times its
    own opacity and volume (as its animation has its opacity at that moment). On a video or a sound it may also hold
    `volume`, the clip's volume over its time: `{ "volume": [[12, 1], [13.5, 0.25], [16, 1]] }`, points of a second of
    its file (as `#t=` counts them, so a point stays on the sound it is on when the clip is trimmed, slowed, reversed or
    cut) and a level (linear gain as the `volume` attribute, 0 silent), in order of time, at most 1000. The clip is at
    its first point's level before it and its last one's after it; between two its level goes from one to the next
    with its cube root changing at a steady rate (close to a steady change in decibels, and reaching silence), times
    its `volume` and its fades. A point may name the curve of its stretch to the next as a third element,
    `[13.5, 0.25, "ease-in"]`: `ease-in` (starts slow), `ease-out` (ends slow) or `ease-in-out` (both), the CSS
    easings of those names (`cubic-bezier(0.42, 0, 1, 1)`, `cubic-bezier(0, 0, 0.58, 1)`,
    `cubic-bezier(0.42, 0, 0.58, 1)`); the cube root then goes from one level to the next as that easing goes, over the
    file's seconds as they play forward (a reversed clip hears each curve backwards). Without one the stretch is linear;
    a last point's curve says nothing. It may also hold `audio`, how the clip's sound is changed (Sound, below).
    A video or sound clip's own override may also set `voiceClean` from 0 (off, the default) to 1. It blends
    in a high-pass filter and a soft gate before volume and fades. The preview and renderer use the same processor.
    An `audioRepair` override such as `{"src":"assets/repairs/a.wav","source":"assets/v.mp4","stream":1}`
    replaces just this clip's sound with a full-length, single-stream WAV, aligned to source time zero.
    `source` must match the clip's original file and `stream` its audio track number, starting at 1.
    A missing WAV or a mismatch plays the original sound. Optional `settings` records `denoise`, `wind`,
    `room` and `declip` amounts from 0 to 100. The WAV already includes that processing.
    Trim, speed, reversal, volume, fades and stem assignment still follow the clip. A detached sound from
    reversed video may carry `reverse` on its `<audio>` clip to stay in sync.
    The optional `data-sound-role` assigns the clip to a stem. `voice` and `music` use their own stems,
    `ambience` and `sfx` use effects, and `mixed` uses footage.
  - `alt`, `title`, `lang`, `dir`, `data-*` and `aria-*` are kept. The editor frame-cut marker below controls time
    precision, and `data-openfilm-loop` makes a page go round.
- The editor marks both halves of a cut made on a project frame with `data-openfilm-frame-cut` set to the project rate in frames per second. Preserve the digits of the clip placement and source fragment. A computed clip end within floating-point arithmetic error of this grid lies on that frame.
- On video or audio, a source fragment may give a frame timestamp exactly or rounded to the nearest nanosecond. Its frame time is preserved for 24, 25, 30, 48, 50, 60, 100 and 120 fps, and the 1000/1001 rates of 24, 30, 48, 60 and 120 fps. A value already given in whole milliseconds keeps that exact time, even just before a source frame begins.
- Other unmarked times, including timeline placement (`at`), use millisecond precision. A host rounds each time separately as it reads it. Rounding a source trim across a physical frame boundary can change the visible picture. On one track, clips that overlap by at most one millisecond count as touching.
- A page clip: the host calls the page's `frame` with the clip's local time `in + (t − at) × speed`, holding the
  page's last frame when the clip runs past the page's `duration`. With `data-openfilm-loop` on it (any value, none
  needed) the page begins again at its end instead, for as long as the clip shows: an effect made to go round covers a
  shot longer than it is. A page without a `duration` has no end to go round at.
- Anything else is an error: a host reads film.html strictly, so a misspelled attribute or a stray element is
  reported, at its line, not ignored. The reference reading is `plugins/film/lib/film-doc.mjs`.
- The film's sound is its sound clips and the sound of its video clips, each unless its volume is 0 or its track is
  muted or hidden.

A host plays film.html as a film: served, it is itself a protocol page (the reference host puts its timeline,
`plugins/film/lib/timeline.mjs`, in it), so a film can be previewed, checked and rendered like any page. Editors change
film.html, writing over only what they changed; the pages stay as their authors wrote them.

What film.html says is kept to what an agent and a person must agree on, so it hardly ever changes. An attribute is
added only when it changes the film (or is an agreement between the person and the agent) and cannot be CSS, a page
or a file: a look is CSS, a title is a page, a transition is a page or clips that overlap and fade, a recording treated
beyond what a clip says of its sound (`audio`, below) is a file. An editor's own state (its history, caches, what it
shows) lives in its own folder (`.openfilm/`), not in film.html.

### Sound

A page has no sound. Every sound in a film is a clip: an `<audio>`, or a `<video>`'s own sound, each one placed,
trimmed, muted and set in volume on the timeline like any clip. An `<audio>` may name a video file: its sound alone.
A video file with no picture, such as a song kept as an `.mp4`, is written so, `<audio src="song.mp4">`, never as a
`<video>`. A sound that belongs to a shot is placed at the film second the shot plays it; moving the page clip does
not move it. The host mixes and encodes the sound; it never records it from the page.

How a clip's sound is changed, its file untouched, is the `audio` of its own entry (`overrides`, the one without `at`),
on a video or a sound: `{ "audio": { "denoise": 0.5, "eq": [2, 0, 3] } }`. It says only what differs from the sound as
it is. The sound is taken at the clip's speed and goes through what is said here in this order; its volume over its
time, its `volume` and its fades come after.

| Field | What it says |
|---|---|
| `channels` | which of its two sides are heard: `"left"` or `"right"` (that one, on both sides), `"mono"` (both together, on both sides), `"swap"` (each on the other's side) |
| `denoise` | 0 to 1: how far steady noise under it is taken down (1: about 30 dB) |
| `dereverb` | 0 to 1: how far the echo of the room it was recorded in is taken down |
| `enhance` | 0 to 1: how much its speech is made clear and even |
| `voice` | another voice than the one speaking: `"deep"`, `"man"`, `"woman"`, `"child"`, `"elder"`, `"chipmunk"`, `"giant"`, `"monster"`, `"robot"`, `"mecha"`, `"alien"`, `"ghost"`, `"whisper"`, `"tremble"` or `"crowd"` |
| `pitch`, `formant` | semitones, -24 to 24: how much higher the voice is, and how much smaller the mouth it seems to come from; each moves without the other. Not written: as its `voice` has them, or 0 |
| `eq` | `[low, mid, high]` in dB, -12 to 12 |
| `place`, `wet` | a place it is heard in or a device it comes out of, `"room"`, `"bathroom"`, `"corridor"`, `"hall"`, `"church"`, `"cave"`, `"valley"`, `"stadium"`, `"phone"`, `"intercom"`, `"radio"`, `"megaphone"`, `"announcement"` (over a station's loudspeakers), `"underwater"` or `"wall"` (behind one), and how much of it there is, 0 to 1 (0.5 when not written) |
| `balance` | -1 (left alone) to 1 (right alone) |
| `preservesPitch` | `false`: its pitch goes with its speed, as a tape's does. Not written, the pitch is kept, as a media element keeps it |
| `duck` | 0 to 30: how many dB it goes down while someone speaks in the film's other sounds, down 0.18 s before the first word and back within 0.65 s of the last. The film says only this: a host finds where someone speaks in the sounds themselves (all but music and effects), and multiplies the way down with the clip's own `volume` over time. One that cannot tell plays it as if `duck` were not written |

A film can be a clip of another: `<iframe src="parts/intro/film.html">`, a film.html in a folder of its own, its
`src` relative to it. Its picture is a page's; its sound is heard in the film that holds it, each of its sounds where
the clip plays that part of it, at its volume times the clip's, the clip's fades on the ones at its edges, at its
speed times the clip's.

Timing that follows sound (beats, onsets, word timings) is data, not API: precompute it into files the page reads
during `ready`. Hosts MAY provide tools that write such files.

### Words

What a sound or a video says is a WebVTT file beside it with the same name (`assets/vo/1.wav` → `assets/vo/1.vtt`),
in the file's own seconds: a cue is a line, timestamp tags inside it time its words, and a voice tag names who speaks.
Its translations are beside it as `1.<language>.vtt`, the same lines at the same times. A file that begins with
`NOTE Each cue is one subtitle, as cut by hand in OpenFilm Studio.` has its cues as the person cut them: each is shown
as one subtitle as it is, where an editor would otherwise cut long lines into subtitles. An editor's subtitles are the
lines of the clips that can be heard, placed by each clip's `at`, its `#t=` fragment, `speed` and `speed-curve`; a host draws none
of them into the picture. Words on the picture are a caption track.

### Captions

A track may hold, instead of clips, one `<track kind="captions">` (or `kind="subtitles"`): a caption track. Its `src`
is a WebVTT file relative to film.html; `srclang` and `label` say its language and name. Its cues are on the film's
time, 0 at the film's start, and a host draws each over the tracks below it while it is on, laid out by its settings
(`line`, `position`, `size`, `align`, `region`) and the file's REGION blocks as WebVTT lays out cues over a video.
How they look is the CSS of the file's STYLE blocks, by `::cue` and `::cue(…)`: a cue by its id (`::cue(#c3)`), its
spans by tag, class and voice (`<c.em>`, `<v Ana>`), a cue's words after its timestamps by `:past` and `:future`. The
words in `<c.em>` are the track's keywords: Studio's caption panel shows them and picks them, their look `::cue(.em)`.
Every CSS property applies there, `@keyframes` included; an animation runs on the cue's own time, 0 at its start, or
on an element after a timestamp from that timestamp. A caption track has no sound, can be `hidden` or `locked` like
any track, and is not part of the film's length.

## 2. The page

```js
window.film = {
  frame(t) { /* the picture at t seconds */ },   // may return a Promise
  duration: 12,                 // optional: its own length in seconds, finite, > 0
  ready: loadEverything(),      // optional: a Promise, or a function returning one
  width: 480, height: 320,      // optional: a page that is part of the picture; without them, the stage
};
```

| Field | Type | Meaning |
| --- | --- | --- |
| `frame(t, how)` | function | Draw the complete picture for time `t ≥ 0` (below `duration` when there is one). If it returns a Promise, the picture is complete when it resolves. `how` says which picture of the frame it is (below); a page may ignore it. |
| `frameReadsOverrides` | boolean | Optional. When true, the host also applies the clip's overrides before `frame`, so drawing code can read values such as CSS custom properties. |
| `duration` | number | Optional. The page's own length in seconds. Without it a page has no end, like a still: its clip's media fragment (`title.html#t=0,4`) says how long it plays, and a range is given to check or render it alone. |
| `ready` | Promise \| () => Promise | Optional. Resolves when fonts, images, models and data are loaded. The host calls `frame` only after it settles. For web fonts, load each face used (`document.fonts.load('700 64px Fraunces')`), not only `document.fonts.ready`. |
| `width`, `height` | number | Optional. The page's size in CSS pixels, for a page that is part of the picture (a chart in a corner). Without them the page is its clip's `size` (§1), else the size of the stage, or 1920 × 1080 opened on its own. The host sizes the viewport to it; higher resolutions use device pixel ratio. |

The frame rate is not the page's: a film is timed in seconds, and the rate is chosen when it is rendered.

`how` is `{ sample, samples, preview }`. A host that averages several pictures into one frame (motion blur:
`openfilm film render --blur`) asks for each of them, `sample` 0 to `samples − 1`, each at its own moment of the frame's
shutter; otherwise it asks for sample 0 of 1. `preview` is true when the picture is for a quick look (an editor's
preview, a thumbnail, a check) rather than the film's own: a page may then draw it more cheaply (fewer samples, a
coarser step), the same picture only rougher. A page called with `t` alone (by a host that does not say, or by its own
loop) draws sample 0 of 1, not a preview.

A page SHOULD set `window.film` before its `load` event. Hosts wait for it to appear (for at least 10 seconds
after `load`) before reporting the page as not a film.

## 3. The one rule: a frame is a function of t

For the same `t` (and the same `how`), `frame` MUST produce the same picture, whatever was drawn before it and in
whatever order frames are requested. Hosts rely on this to scrub, to render frames in parallel, to render fractions of
a frame for motion blur, and to re-render one shot without the rest.

In practice:

- Read time from `t`. A host holds the page's clocks at `t` while it draws (§4), so `performance.now()`,
  `requestAnimationFrame` timestamps, `Date`, CSS animations and `Math.random` agree with it; timers and history
  do not.
- Repaint everything each call. Do not accumulate (`x += v`) across calls; if something has history (a trail, a
  physics run), compute it from `t`, or precompute it during `ready` and look it up.
- A picture that is the average of many random samples (a path tracer, soft shadows, depth of field) takes them
  within one call, each seeded by its own number, not by what was drawn before: a few in a preview, otherwise all it
  needs, calling `filmHost.progress()` between them and finishing the GPU's work (below). The film it is in is then
  rendered as it is, without `--blur`: that shot takes its samples itself and every other clip is drawn once a frame,
  so one path-traced shot does not make the whole film many times slower. Its samples are averaged as light, before
  the picture is tone-mapped, as they should be: pictures the host averages are finished ones, in which bright noise
  comes out dimmer. Where the host averages `samples` pictures into the frame anyway (motion blur), each call takes
  its share, numbered on from the others':

  ```js
  async frame(t, { sample = 0, samples = 1, preview = false } = {}) {
    const n = preview ? 1 : Math.ceil(64 / samples);  // 64 samples a frame, shared among the host's pictures
    for (let i = 0; i < n; i++) {
      addSample(t, sample * n + i);                   // its noise seeded by its number; the picture is the average
      await gpuDone();                                // see below
      window.filmHost?.progress?.();
    }
  }
  ```
- Tweens that record their start values the first time they run (GSAP `to`, `from`) remember whatever was on screen
  then, which depends on the order frames were drawn. Give every tween explicit start and end values (`fromTo`).
- Any library that runs its own clock is driven by `t` instead: `timeline.seek(t)`, `animation.currentTime = t * 1000`,
  `p5.redraw()`, `renderer.render(scene, camera)`, `video.currentTime = …` (awaiting `seeked`).
- Text that follows a camera keeps one font size and is scaled by a transform (`ctx.scale`, CSS `transform`). A
  size that changes a little every frame (`font-size: ${10 * zoom}px`) is set at a hundredth of a pixel, and
  Chromium keeps one font for some neighbouring hundredths (9.72 and 9.73 px): whichever was used first decides how
  wide both are set, so a line of small text comes out a fraction of a pixel wider or narrower depending on the
  frames drawn before it. Where the size itself has to move, step it by 1/32 px or more. The reference host does
  that for a px size given to a 2D canvas's `font` (§4); nothing does it for DOM text.

Notes for authors:

- `window.film` may be assigned from a module script (`<script type="module">`): modules run before `load`.
- A WebGL canvas is captured after `frame` returns. Draw inside `frame` and create the context with
  `preserveDrawingBuffer: true`, or the host may capture a cleared buffer.
- Finish the picture before `frame` resolves: the host captures it right after, and waits for it only briefly (the
  reference host: 30 s). Work given to the graphics chip may still be queued then, so wait for it: in WebGL, read back
  one pixel (`gl.readPixels(0, 0, 1, 1, …)`), or fence the work (`gl.fenceSync`) and poll `gl.clientWaitSync(fence, 0,
  0)` between awaits until it is signaled; in WebGPU, `await device.queue.onSubmittedWorkDone()`. In Chromium
  `gl.finish()` does not wait.
- A frame that takes long does its work in parts, awaiting between them, and calls `filmHost.progress()` after each
  (`window.filmHost?.progress?.()`, so the page still plays without a host). A host gives up on a frame, or on
  `ready`, only after a while without progress (the reference host: 60 s). A page whose code never yields is not heard
  meanwhile, and fails then.
- Lay the page out for its viewport (`innerWidth` × `innerHeight`, in CSS pixels): the same page can then be cut
  into films of other shapes. Hosts raise resolution with device pixel ratio, so a canvas should allocate
  `innerWidth × devicePixelRatio` pixels.
- Repeating a frame is not always bit-identical in a browser (layers are re-rasterized as they change). Hosts compare
  repeated frames with a tolerance, not byte for byte.
- A 2D canvas is drawn by the graphics chip, and its pixels are not only its draw calls: the browser keeps the chip's
  caches for all canvases together and empties them by the clock, so the edges of large text and of curves can come
  out a few levels apart from one run to the next, in a few pixels to a few hundred. Nobody sees it, and a host's
  tolerance covers it. A canvas that has to repeat pixel for pixel (a picture compared with a reference, a layer a
  shader magnifies) is made with `getContext('2d', { willReadFrequently: true })`: the browser then draws it on the
  CPU, the same every time, its edges slightly other than the chip's. That is slower where a large canvas is redrawn
  every frame, and about ten times slower through `ctx.filter` (a blur), so ask for it where it matters. A canvas
  the page reads back with `getImageData` wants the option said either way (`true`, or `false` to stay on the chip):
  left unsaid, Chromium moves the canvas to the CPU at its second read, and what it draws changes there.

## 4. Hosts

Before any page script runs, a host sets `window.filmHost = { version: '0.1', name }`, with `progress()`: a page calls
it as a long `ready` or frame gets further (§3), and a page clip's call counts for the film that holds it. When
`filmHost` is present the page MUST NOT advance on its own (no self-running loop, no autoplay of media or sound).
When it is absent the page is being opened as an ordinary web page and SHOULD play itself, so every film is also a
page you can just open:

```js
if (!window.filmHost) {
  const t0 = performance.now();
  const loop = () => { const t = (performance.now() - t0) / 1000; film.frame(film.duration ? t % film.duration : t); requestAnimationFrame(loop); };
  Promise.resolve(typeof film.ready === 'function' ? film.ready() : film.ready).then(loop);
}
```

A host:

- serves the page over HTTP (not `file://`), with its project (the folder of the film.html around it, else the
  page's own folder) as the root, so a page can load the project's assets;
- sizes the viewport to the page's `width × height`, or the stage's (times a device pixel ratio for higher
  resolutions);
- awaits `ready`, then calls `frame(t, how)` and awaits its result before capturing the viewport, asking for a
  preview where a person waits for the picture (an editor, a thumbnail, a check) and for the film's own picture in a
  render;
- MAY call `frame` concurrently in separate page instances, at fractional frame times, and for several samples of a
  frame (§2);
- waits for a long `ready` or frame as long as the page says it gets further (`filmHost.progress()`);
- reports uncaught errors and failed requests from the page.

From the first frame it draws, a host holds the page's clocks at the frame's `t`: `performance.now()` and
`requestAnimationFrame` timestamps read `t` in milliseconds, `Date` reads `t` after the epoch 2026-01-01T00:00:00Z,
CSS and Web Animations the page left running stand at `t` (a CSS transition, whose progress is history, is
finished), and `Math.random` restarts from a seed of `t` and the sample (of `t` alone for sample 0; while loading it
runs from a fixed seed). Before the first frame (`ready`, loading), elapsed time and timers advance normally. The first
calendar read (`Date.now()`, `new Date()` or `Date()`) starts at the film epoch, then advances by elapsed time. The reference host's
prelude is `FILM_CLOCK` in `plugins/film/lib/host.mjs`: `filmHost.time(t, sample)` before `frame(t, how)`, `filmHost.settle(t)`
after it.

The reference host also sets canvas text at font sizes no two of which share a font (§3): a px size of 1 px or more
given to a 2D context's `font` is rounded to 1/32 px, and `ctx.font` reads back the rounded size (`FONT_GRID` in
`plugins/film/lib/host.mjs`).

A page may play footage with native `<video>` elements, silent, and set `currentTime` from `t`. The host makes
that exact: a media seek lands inside the frame it names, and the host waits until each video's new frame is on
screen before it captures.

## 5. Versioning

This is version 0.1. Attributes may be added (§1 says when); their absence must keep meaning what it means today.
