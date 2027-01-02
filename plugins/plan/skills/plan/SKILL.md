---
name: plan
description: "The project's plan: its tasks as a flow board the person and agents share, so a film longer than one conversation keeps its place. In goal mode, or when you take over a project, run `openfilm plan ready` first and work from what it says; after each step write it back with `openfilm plan apply`. You may add tasks (the person puts them on the board) and change status; to delete a task or rewire one, propose it."
---

# The plan

The plan is the project's flow board: its tasks as cards, wired by their dependencies, coloured by type, lined up
by stage. The person and the agents read the same board. The tasks live in the project's `.openfilm/plan.json`
(in a plain folder outside OpenFilm: `plan.json` at its root). Nothing on the board is in the film until an agent
does the task and the film itself is changed.

## Reading the board

Run `openfilm plan ready`. It answers, in order:

- **The brief first** — the plan's ground rules (style, pace, tech, how the whole is planned). Read it before any
  task; it holds for every task on the board.
- **Progress** — how many tasks are done, in hand, in review, stuck.
- **Can start** — the tasks whose deps are done, best first.
- **Next** — the one to take. Get it as your task package with `openfilm plan prompt <id>`: the brief, the task's
  prompt, what counts as done (each line says whether a command or the person checks it), the paths the tasks
  before it made, and the timeline to edit if it names one. The package is in English by default; pass
  `--lang zh-CN` to have its labels in Chinese.
- **Can run together** — groups that touch no shared resource. Tasks that edit the same timeline, or the project's
  shared files (`assets/`, `.openfilm/settings.json`, markers, subtitles), are never in one group.
- **Blocked** — which tasks wait on a stuck one, and which.

`openfilm plan` (or `read`) prints the whole file, with `rev` — the plan's revision, which your steps are taken on.
`openfilm plan check` says what is wrong: a dependency loop, a wire to a task that is not there, a task that can
never start.

## Writing back

Every change goes through `openfilm plan apply <steps.json> --base <rev>`, all the steps taken or none. Write the
steps array to a file with your file tool first, as UTF-8 without BOM (PowerShell strips JSON quotes and turns
Chinese into `?`). `--by <name>` says who you are, for a claim.

Steps:

- `{"op":"claim","id":"t-…","by":"me"}` — take a todo task (todo → doing, yours until you release it). A second
  claim by another agent is refused.
- `{"op":"set","id":"t-…","field":"status","from":"todo","to":"doing"}` — change a field. Every step names `from`,
  what it read. A step whose `from` no longer holds fails the batch and says why; a step whose `to` already holds
  counts as done. Also `field`: `"by"`, `"evidence"`, `"tries"`.
- `{"op":"evidence","id":"t-…","evidence":{"at":"…","what":"…","state":"saved"}}` — what you did and what it made.
- `{"op":"heartbeat","id":"t-…"}` — you are still on it (the runner writes these too).
- `{"op":"release","id":"t-…"}` — put a task back, when you stop with it.
- `{"op":"addTask","task":{...}}` — add a task (a title, a `cat` from plan/shoot/edit/fx/grade/sound/sub/deliver, a
  `stage`, `deps`, a `prompt`, `acceptance`). What you add is proposed: the person puts it on the board before it
  counts.
- `{"op":"propose","proposal":{"kind":"edge"|"prompt","taskId":"t-…","addDeps":[…],"removeDeps":[…],"text":"…","reason":"…"}}`
  — ask to rewire or to change a prompt. The person decides; you never delete a task or rewire one yourself.

**Two batches.** Send status writes (claim, status, evidence, heartbeat) in one batch and structural steps
(addTask, proposals, brief, mode) in another. Status writes survive the plan having moved — each step's own `from`
guards it, and the answer says `rebased`. A structural step taken on another revision is refused (`stale`, exit 1,
nothing written): read again with `openfilm plan ready`, take only the steps still needed, and apply with the new
rev. When every step was already true, nothing is written and the answer says `noop` — move on.

The task fields on a card: id (`t-` + six characters, never reused), title, type, subcategory, stage, status
(todo, doing, done, stuck, review), deps, owner, due, prompt, acceptance, verify, review (a person must say yes;
while in review it holds its downstream), resources, inputs, outputs, `by` (who claimed it), evidence, timeline.

When you finish a step, write it back at once: claim, then work, then evidence and the status, in that order. The
person watches the board; an agent that works an hour without writing back looks lost or stuck.
