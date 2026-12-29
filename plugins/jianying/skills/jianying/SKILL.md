---
name: jianying
description: Jianying, CapCut's edition for China, on this computer through its own MCP program (`openfilm jianying …`). Its agent cuts footage in a Jianying project, with Jianying's effects, captions and music, on the person's Jianying credits. Read it before you give Jianying a task, export a video from it or look through its projects. Not for the film itself as a Jianying draft, which OpenFilm's Export makes.
---

# Jianying

People call it `剪映`. You hand it a task in the person's own words. Jianying's agent does the editing, in Jianying, and you follow it and report. Jianying opens by itself when a tool needs it.

`openfilm jianying` lists the tools, with Jianying's own rules for them (in Chinese). Run it first and keep to those rules; what follows is what is different here. `openfilm jianying <tool> --help` says what a tool takes.

## When

- The person asks for Jianying: its editing, effects, captions or music, or a project of theirs in it.
- For an editable copy of a film, choose **Export › Editing project** in OpenFilm and pick Jianying (`剪映`). This local handoff uses no credits. Use a new name, choose copied or linked media, then check the source ranges, cuts and sound in the destination. On Windows, close CapCut Desktop before launching Jianying if the launcher exits without a window. Save open work first.
- What you can do in film.html, do there. Offer Jianying only when they ask for it.

## Before the first task

1. Give the person the two notices in Jianying's rules, word for word, once in a conversation: what a task gives to Jianying and that it uses credits; and that this chat shows none of Jianying's cards or previews.
2. They sign in and buy credits in Jianying itself. Never do either for them.
3. Make one random UUID and reuse it as `hostConversationId` on calls that accept it. Check the installed tool schema first. In 0.8.120, `list_projects` and `export_video` reject that field.

## A task

    openfilm jianying create_and_submit_task --json '{
      "kind": "editor",
      "requestId": "<a new UUID>",
      "hostConversationId": "<this conversation's UUID>",
      "user_request": "<what the person asked for, in their words>",
      "attachments": [{ "path": "<the footage, an absolute path>" }]
    }'

- `kind` is always `editor`, Jianying's timeline. `hub` is a canvas shown in a browser inside the chat, which OpenFilm does not have: when only that will do, say so, and that they can make it in Jianying.
- `user_request` is their words as they said them, several messages joined. A fact Jianying needs to understand them goes in `context`. Add no steps, settings or wishes of your own.
- Files are on this computer, by absolute path, ten in one task at most. Save one from the web into the project first.
- To work on a project they have: `list_projects --query "<its name>"`, then `open_and_submit_task` with its `projectId`. Only one they named, and ask when two fit.
- To try the same task again, keep its `requestId`. When you are not sure it was taken, look with `get_task`; never send it twice.
- Jianying puts its window beside the others the first time. When the person wants their windows left alone, add `"preserveWindowLayout": true`.

## Following it

- Call `get_task` with the same `kind` and `taskId`, after the wait its `heartbeat` says and with the arguments it gives back. A task takes minutes. Say in a line how it goes, and use no other tool to look at it meanwhile.
- When it asks something, offers choices, or ends by naming what is missing, ask the person, then send their answer with `respond_interaction`. Spending credits, and anything it asks permission for, needs their clear yes at that moment.
- A `cardPresentation` (sign-in, credits, an update) is a card this chat cannot show. Say what it is about, ask them to deal with it in Jianying's window, and go on from the same answer when they have.
- Stop a task only when they ask: `cancel_task` with `"confirmed": true`. Tell them first that what is done stays and the credits spent do not come back.

## Its video into the film

Look up the exact local project with `list_projects` using `query` and `kind=editor`. Check `totalMatched`, the full name and the project ID. If a switch is required, use `open_project` for the named draft and follow the returned instructions. Check `get_jianying_state` for `ready`, project ID and preview duration. A successful connection alone does not establish that the intended project is active.

    openfilm jianying export_video --json '{
      "projectId": "<the project>", "requestId": "<a new UUID>", "confirmed": true,
      "directory": "<the project folder>/assets", "title": "<a clear name>", "format": "MP4", "resolution": "1080P"
    }'

Export only when the person wants the video, and only with this tool. Follow its `heartbeat` until it names the file, and check that with `ffprobe`. `openfilm cut add assets/<name>.mp4` then adds it after the last clip; for another place, give it a clip there in film.html.

Keep the original `requestId` while polling. Require `status=completed`, a ready video artifact and a readable file. Prefer the timeline frame rate for the intermediate render. Check the frames on either side of every edit against the originals, including cuts within a shot. On Windows Jianying 12.1, a 24 fps cut rendered directly at 30 fps lost a source frame in repeated tests. A same-rate export also repeated one frame in one run. Verify before delivery. For a 30 fps final, we verified a 24 fps intermediate followed by a 30 fps export from OpenFilm. Never silently change a requested delivery rate.

## Care

- Never write Jianying's draft files yourself, search the disk for them, or click in its window.
- Leave its invitations and rewards (`claim_invite_reward`) alone.
- When it fails, say what Jianying's answer says. Do not start the task over, or make it another way without asking.
