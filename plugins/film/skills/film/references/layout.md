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
  - `left`, `top`, `width`, `height` in its `style` (px) and `rotate` (degrees, clockwise): where it sits. Without them, a video or picture is the stage, and a page is its own size, centered. With only `width` or `height`, the other keeps its proportions.
  - Its look is CSS, in `class` or `style`: a video or picture fits whole in its box unless you say otherwise (`object-fit: cover` crops it to the box).

- `id`: a name, unique in the film; without it, the file's name.
- `disabled`: the person turned the clip off: it is neither seen nor heard, and keeps its place. Leave it so.
- `size` (page): the px a page without its own `width` and `height` is laid out at; without it, the stage's. Studio sets it when the frame changes shape. Keep it as it is; remove it only when you lay the page out again for the new frame.
- A clip's `data-label` is the color the person marked it with on Studio's timeline: `red`, `orange`, `yellow`, `green`, `teal`, `blue`, `purple` or `pink`. It changes nothing in the film. Keep it, and when they ask for clips by their color ("the red ones"), these are the clips. Mark clips with a color only when asked.
- Cut a long recording by trimming it: every clip of it is the same file with its own `#t=`. Never cut, crop or re-encode media into new files; CSS crops.
