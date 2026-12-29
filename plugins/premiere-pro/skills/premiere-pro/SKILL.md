---
name: premiere-pro
description: Cut and reorder local videos into editable Premiere Pro XML, inspect exported sequences, check media references and compare edit points offline.
---

# Premiere Pro

Use an exported **Final Cut Pro XML** file with an `xmeml` root. In Premiere, choose **File → Export → Final Cut Pro XML**. In OpenFilm, use the Premiere Pro or DaVinci Resolve XML from **Export → Editing project**. Native `.prproj` and modern `.fcpxml` files are unsupported. Exports are snapshots and can omit effects or other edits. Confirm the relevant version with the person before drawing conclusions about the current cut.

The tools work without Premiere installed. `openfilm premiere-pro editor_status` checks the Windows executable path, version and digital signature. The connector never launches Premiere or checks its license. Use `PREMIERE_PRO_EDITOR` for a custom executable location.

## Export a new editable timeline

Use `export_timeline` to cut trusted local MP4 or MOV footage, including a video exported from OpenFilm. Put the clips in playback order. Use absolute local paths and a fresh XML filename in an existing folder. Connecting Premiere Pro authorizes XML export for the selected footage. The export requires the OpenFilm film library and `ffprobe` on PATH. It references the original media, so keep the sources in place. It does not overwrite files.

```powershell
$source = 'D:\Film\Sync.mp4'
$output = 'D:\Film\CAB.xml'
$cut = @{
  file = $output
  title = 'Three shots'
  clips = @(
    @{ source = $source; in = 51; out = 69 }
    @{ source = $source; in = 3; out = 21 }
    @{ source = $source; in = 27; out = 45 }
  )
}
openfilm premiere-pro export_timeline --json ($cut | ConvertTo-Json -Depth 4 -Compress)
openfilm premiere-pro inspect_project --file $output
openfilm premiere-pro check_media --file $output
```

Frame numbers start at zero relative to each source. The `in` frame is included and `out` is excluded. The example trims three frames from each end of three 24-frame shots, then places C, A and B at sequence frames 0, 18 and 36. Check the 54-frame result, the linked audio tracks and the source timecode. To continue editing in Premiere, choose **File → Import** and select the generated XML. An XML readback only verifies the exchange file.

Use 1–256 clips with the same dimensions and constant frame rate. Sources should be upright, progressive and square-pixel, with one video stream starting at zero and optionally one mono or stereo stream aligned with it. The XML links the selected ranges of picture and sound. For an existing multi-track OpenFilm project, use **Export → Editing project** to preserve its separate tracks.

## Review a sequence

```powershell
openfilm premiere-pro inspect_project --file 'D:\Film\Rough cut.xml'
```

Use `sequences` to choose the right timeline. Each sequence has video tracks V1, V2 and audio tracks A1, A2 in file order. An exported stereo source can span two audio tracks. Link clips to `media` by `fileId` or to a nested sequence by `sequenceId`. Check track and clip `enabled` flags before describing playback.

- `start` and `end` are sequence frame offsets. The end is exclusive. Transitions may overlap the neighboring clips.
- `in` and `out` are source frames. Check `sourceRate` and the media's own `timecode` before comparing them to the timeline.
- Use `rate.numerator / rate.denominator` for timing. For example, a nominal NTSC 30 export runs at 30000/1001 fps. Keep the exported drop-frame or non-drop-frame labels when citing timecodes.

## Find missing files

```powershell
openfilm premiere-pro check_media --file 'D:\Film\Rough cut.xml'
```

Use only trusted exports. The tool checks the referenced local paths and file sizes. Report missing, empty and skipped references separately. Links, network URLs and paths for a different operating system may be skipped. Availability does not guarantee decodability. Relinking in the editor requires a separate action.

## Compare versions

```powershell
openfilm premiere-pro compare_edits --before 'D:\Film\Cut A.xml' --after 'D:\Film\Cut B.xml'
```

For multiple sequences, use unique sequence names. Each track is matched by media type and track number. Removed boundaries use the earlier export's frames, added boundaries the later export's frames. The comparison uses elapsed time from sequence zero, so a frame-rate change can preserve the same cut times. It includes clip starts, ends and gaps. It cannot establish that media, source trims, effects or audio mixes stayed the same.
