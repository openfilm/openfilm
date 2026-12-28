# Avatar

In the OpenFilm desktop app, open a project, select **+**, and open **Avatar**. Choose a presenter and replace the sample script. The presenter selects a voice for the script language and connected speech service. Use the play button to hear the service's sample. **Generate avatar video** makes the speech and animates the selected portrait. Review the result, then choose **Send to Cut** to insert the finished video with its audio.

## What is included

The gallery opens with Shu Yan, Aheng and Xiaolu. Select **All** to see all seven or filter by portrait or landscape. The filter only changes the gallery. Switching presenters updates the example and recommended voice while keeping any script you typed or voice you selected manually.

| Presenter | Format | Example |
| --- | --- | --- |
| Shu Yan · 舒言 | Portrait | Reading notes |
| Aheng · 阿衡 | Portrait | Dining room layout |
| Xiaolu · 小鹿 | Portrait | Iced latte recipe |
| Qiao An · 乔安 | Landscape | Photography lesson |
| Chen Yuan · 陈远 | Landscape | News bulletin |
| Xiaoman · 小满 | Portrait | Product introduction |
| Zhou Ye · 周野 | Portrait | Personal story |

The seven JPEGs in [portraits](portraits) are original AI-generated images of fictional adult presenters, created with OpenAI image generation for this plugin. They ship with the editor. No external avatar catalog or personal image is needed to browse them. Only the selected portrait is imported when rendering. Personal photos remain available through **Use a photo** and require confirmation before being sent to the video service.

## Generation

- Use the arrow keys in the gallery to try different presenters. Double-click a portrait in the preview to inspect the face. Drag to pan, use **+** and **−** to zoom, and click the percentage to fit the image to the window. Press Escape to return.
- Search for a voice by name or language. Use the play button on a row to audition it without changing the selected voice. Use the arrow keys and Enter to select a voice, or press Escape to dismiss the list.
- After clearing your script or trying the example, **Restore my script** recovers the text until you start typing again.
- Connect a speech service such as Doubao or ElevenLabs and a video service with a portrait-and-audio model such as OmniHuman v2 or Kling Avatar v2 Pro via fal. Studio manages credentials and billing. Use **Generation settings** to change the models.
- On Windows with an NVIDIA GPU, the optional [local Kokoro and Ditto service](../../scripts/avatar-local/README.md) supports Mandarin scripts and 1–60 seconds of speech. Shu Yan, Aheng and Xiaolu each select a different stock voice. Choose **Generate speech** to hear the script before rendering.
- The [voice mappings](src/lib/presenters.ts) reference the providers' voice IDs. Audio samples are requested on playback through Studio's library. The voice files and generated videos are not distributed with the plugin.
- **Generate speech** is optional. It synthesizes the actual script and may incur a charge. The same recording is reused when rendering, including after a video failure. Editing the text, changing the voice or changing the speech service requires new speech.
- The editor warns when the estimated script length falls outside the video model's limits. An estimate is advisory. The actual recording determines whether the video can be made.
- To skip speech synthesis, switch to **Recording** and choose a project audio file or import one. The recording sets the video duration. The editor checks the selected model's duration limits.
- Previews leave the timeline untouched. **Send to Cut** uses the saved project video. A new take leaves any previously inserted clip intact.

## Finished videos and titles

Choose **Video** to select an existing project video or import a finished take by dropping it on the preview or clicking **Import video**. The original audio stays with the video. This workflow needs no generation service.

With any input, enter an optional **Opening title** and choose Classic, Bold or Label. Editing a title after the first three seconds returns the preview to the start. Drafts for existing videos are kept separately for this editor session. Leave the title empty to send just the video.

**Send to Cut** adds the video and a separate, editable text clip together. The title lasts three seconds or the length of the video, whichever is shorter. Both are saved in the project and one undo removes the pair. Cut uses the project canvas, so check positioning there if the video has a different aspect ratio.

## Verification

Run `pnpm --dir apps/desktop run build:shell` to build the desktop app's interface. To check the plugin, run `pnpm --dir plugins/avatar test`, then `pnpm --dir packages/openfilm run build:ui` and `node --test e2e/studio/avatar.test.mjs e2e/studio/workspaces.test.mjs`. The tests require FFmpeg on PATH and Playwright Chromium. They exercise the desktop host interface, the bundled images, the voice directory, provider plugins and the Cut timeline with local substitutes for remote inference. A separate test verifies that the browser offers only Cut and Canvas.
