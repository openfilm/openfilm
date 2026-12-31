# Timed words and subtitles

Read the requested workflow and any approved sample first. Find the visible caption track in `film.html` and open the WebVTT named by its `src`. Studio may already have added it. Reuse it and check for duplicate tracks. Never draw subtitles in a page.

## Speech and captions

- `openfilm film captions` reads the transcript beside a recording (`vo/1.wav` → `vo/1.vtt`) in recording time. `openfilm film captions --timeline` groups the audible words by pauses in film time. Neither shows the displayed cues or their style.
- Follow the workflow's phrasing, punctuation and length limits. Split at natural pauses and keep related words together. Removing punctuation alone leaves the old breaks. Preserve word timestamps when regrouping. Time each displayed cue to its words in the cut.
- To correct the recording's transcript, use `openfilm film captions --lines <file>` with one caption per line. It times the lines from the speech, updates the transcript and can refresh Studio's speech track. Check which file it wrote. For display-only edits, leave the transcript alone.
- For a translation, time a separate `captions/<name>.vtt` in film seconds. Put `<track kind="captions" src="captions/<name>.vtt" label="<name>">` in its own section above the footage.

## Style and verify the visible track

Put `::cue` in the displayed VTT's `STYLE` block before the first cue. A `::cue` rule in `film.html` has no effect here. Leave a blank line after the `WEBVTT` header, after the complete style block and between cues. Preserve notes, regions, cue IDs and placement unless the edit calls for changes.

```vtt
WEBVTT

STYLE
::cue { font-family: sans-serif; color: #fff; }

c1
00:00:01.000 --> 00:00:02.000
<00:00:01.000>We <00:00:01.250>waited.

c2
00:00:03.000 --> 00:00:04.000
<00:00:03.000>Then <00:00:03.240>it <00:00:03.500>rang.
```

After writing, run `openfilm film look --check` first. Compare the reported cue count for the referenced VTT with the expected lines. Fix missing or merged cues. Use the suggested times inside actual cues and add times inside any changed passages they miss. For this example run `openfilm film look 1.5 3.5 --frames`. Open the saved images and compare the wording, breaks, font, color, outline and position with the brief. Check for clipping and doubled text. Recheck fixes before reporting success.
