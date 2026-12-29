# Design references and media credits

OpenFilm's [MIT licence](../LICENSE) covers the project's own code. For bundled dependencies, fonts, icons and
binaries, see [third-party notices](../THIRD_PARTY_NOTICES.md). For the media in a particular film, check the
individual files, the item's listing and the project's credits.

## Where the timeline design came from

We drew on [OpenCut](https://github.com/OpenCut-app/opencut-classic) when designing timeline interactions. Thanks
to the OpenCut contributors for publishing their work. The early OpenFilm source names OpenCut in five places
that you can check in [v0.1.3](https://github.com/openfilm/openfilm/releases/tag/v0.1.3).

| Interaction | Original reference in OpenFilm |
| --- | --- |
| Multi-track layout | [Timeline](https://github.com/openfilm/openfilm/blob/v0.1.3/packages/openfilm/studio/ui/src/components/Timeline.tsx#L1-L5) also mentions CapCut. |
| Separating a click from a drag | [Drag behaviour](https://github.com/openfilm/openfilm/blob/v0.1.3/packages/openfilm/studio/ui/src/lib/timeline-drag.ts#L1-L21) describes the five-pixel threshold and snapping in screen pixels. |
| Snapping to edges and the playhead | [Preferences](https://github.com/openfilm/openfilm/blob/v0.1.3/packages/openfilm/studio/ui/src/lib/timeline-prefs.ts#L1-L8) also cites CapCut and Premiere. |
| Seconds and frame labels | [Timecode](https://github.com/openfilm/openfilm/blob/v0.1.3/packages/openfilm/studio/ui/src/lib/timecode.ts#L136-L144) describes the short labels. |
| Ruler spacing | [Layout](https://github.com/openfilm/openfilm/blob/v0.1.3/packages/openfilm/studio/ui/src/lib/timeline-layout.ts#L235-L289) discusses separate spacing for labels and ticks. |

[A later edit](https://github.com/openfilm/openfilm/commit/a7faee013da49aa8415bad2da9f58be26e093fab) removed
the OpenCut name from those comments. The [current ruler](../plugins/film/src/lib/timeline-layout.ts) uses the
same 14 whole-second intervals in the same order as this
[OpenCut Classic ruler](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/timeline/ruler-utils.ts#L5-L32)
([OpenCut licence](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e919144200294fb9fed22a222592a0aeea/LICENSE)).
The two implementations use different pixel spacing and frame subdivision rules. This revision is a reproducible
comparison point. The historical comments do not specify which revision the designers consulted.

## Other work on browser video

Several projects explore related techniques. These links document technical context. They do not establish a
dependency or which specific implementation an author read.

- [HyperFrames](https://github.com/heygen-com/hyperframes/blob/bb9e507e8408d7098aefc1b8bad418b5e8e12c92/docs/reference/html-schema.mdx#L35-L105)
  describes timing in HTML. OpenFilm's
  [early format checker](https://github.com/openfilm/openfilm/blob/v0.1.3/packages/openfilm/src/film-doc.mjs#L474-L489)
  names HyperFrames among the formats that can lead to unexpected attributes.
- [Remotion](https://github.com/remotion-dev/remotion/blob/66b65612086964f2c534b8cad3f71b4d55ed80c8/packages/core/src/use-current-frame.ts#L27-L35)
  computes the current frame relative to a sequence. [Vawe](https://github.com/vawe-hq/vawe/blob/f8eff86b0f643513d69001f88cc2f4e49d13022b/core/engine/page-clock.js#L30-L67)
  shows how a page clock can make random values repeatable.
- In [OpenFilm v0.1.3](https://github.com/openfilm/openfilm/blob/v0.1.3/packages/openfilm/src/timeline.mjs#L551-L559)
  the host maps the timeline position to local time, sets the clock, awaits the page's frame, settles animations
  and media, and applies the clip's overrides. The [format specification](../plugins/film/SPEC.md) describes the
  interface for authors.

## Before sharing a film, template or demonstration

1. Identify the author, source and terms for each item you will share. Check whether your use includes publishing
   the original, editing it, showing it alongside your result or redistributing the editable files. If you cannot
   establish permission for that use, ask the creator or replace the item. Keep approvals and receipts privately.
2. Check for separate rights in music, footage, fonts, logos, likenesses and voices. A licence on a film may exclude
   particular elements. Likewise, a grant for a sample covers only that sample. See the
   [canvas samples](../plugins/canvas/samples/README.md) and [built-in library](../packages/openfilm/library/LICENSE.md)
   for examples of file-specific terms.
3. For [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), retain supplied credits, notices and source links,
   link the licence and disclose modifications, including any earlier changes indicated by the creator.
   [CC0](https://creativecommons.org/publicdomain/zero/1.0/) does not require attribution. Other rights can still apply.
4. Review `CREDITS.md` in the project folder. Some imports populate it automatically. Add missing credits and
   record your changes on a separate line. Check the exported film and its description. Viewers need to be able
   to find the required credits even when they receive only a video or a link. Include the relevant licence
   files and notices when sharing project files.

For a CC BY image you cropped, a credit might read “Harbour at dawn” by Alex, `<original image URL>`,
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), cropped for this film. Replace the example details with
the real ones and preserve any additional attribution supplied by the creator.

To flag an omission, [open an issue](https://github.com/openfilm/openfilm/issues) with the release, platform,
file or listing and the source record. Please keep personal details and private agreements out of public reports.
