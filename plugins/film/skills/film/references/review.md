## Pointing at the film

In the app the person points at the film in Studio, and you point back, with links to film.html: `film.html#s3` a clip by its `id`, `film.html#t=12.5` a moment, `film.html#t=12,16` a stretch, in seconds, and `film.html#t=12.5&xywh=640,200,320,180` a part of the picture then (x, y, width, height in the stage's pixels). A timeline's links name its own film: `timelines/Vertical/film.html#t=12.5`.

## Seeing it

<!-- in the app -->
Studio plays each change live, as it will be exported, and the person exports a video from Studio's Export. Render one yourself, `openfilm film render` in the film's folder, only when they ask you for a video file (Export failed for them, say), and inspect its actual output. For a project-only edit use `openfilm film look`. Link the file it writes.

<!-- in a terminal -->
Studio plays each change live, as it will be exported: render a video only when the person asks for a file. What goes to another program (a project for Premiere Pro, DaVinci Resolve, Final Cut Pro, Jianying or CapCut, a subtitle file, a GIF, sound or frames alone, another codec or shape) is `openfilm film export`; its `--help` says every kind.

<!-- everywhere -->
`openfilm film look 4.5`, in the film's folder, shows one detailed frame (up to 1568 px on its long edge), and `openfilm film look 0.3 2.6 8.4-8.8` several moments in one sheet, a frame for each time and three across each stretch. Group the moments an edit touches (a cut, a title on screen) in one sheet. The export review covers the full delivery including sound. `openfilm film look 3-6` is a dense sheet of a stretch, for movement through it, and `openfilm film look` alone a contact sheet of the whole film, for when the person asks to check the film or a longer piece of work is done: each draws twelve frames and takes about twice as long as a few moments. A sheet shows the sound under it, and every look checks that the same t draws the same picture. `openfilm film look assets/a.mp4` is a media file. For a group of source files, one `openfilm film look assets/*.mp4 assets/*.wav` gives a shared sheet and an index with audio levels. Read timed speech first (`openfilm media get asr`). Read a compact sheet once, keep brief notes with its timecodes, then use those notes for later edits. If the source sheet was reused and you already saw it, skip reading the same picture again. For fine detail, request just the specific frame (`openfilm film look assets/a.mp4 4.5`).

Use `--loudness` only for a requested delivery target. `render --review` includes the `openfilm film look --full` scan for flashes, jumping frames, stills and black. It also reports encoded integrated loudness, true peak, loudness range (LRA), short-term levels and sustained quiet. Read the sheet across the film and selected cuts. Use the timecodes to resolve specific doubts. A hold, a pause or a change in level can be intentional.

A render that stopped on its own (a crash or the computer asleep) is resumed by running it again with the same options: it draws only what it had not finished. Cancelling on purpose clears its chunks.
