---
name: libtv
description: Use the LibTV connector to inspect a canvas, work on storyboards, generate images, video or audio, or export an edit from LibTV.
---

# LibTV

Run `openfilm libtv` to discover the connected tools and `openfilm libtv <tool> --help` for the current inputs. Follow the server's current instructions. If disconnected, have the user sign in from LibTV in OpenFilm. Keep tokens and signed media URLs private.

1. Start with `openfilm libtv doctor` to check access. A connection check ends here. Never create a project, upload files or spend credits to test access.
2. For canvas work, resolve the requested project with `list_projects` or the available equivalent. Use `target_project` with the exact match. Clarify ambiguous matches before editing. Inspect existing nodes or the storyboard before making changes. Create a project only when requested.
3. For generation, look up the model with `search_models` and check its current input contract with `get_model`. Preserve the requested reference nodes. Use only authorized uploads and generation costs. If a reference must be run on the web canvas, explain the remaining step.
4. Prefer asynchronous `generation_submit` when supported. Keep one stable `idempotency_key` per intended generation. Save the task ID. After a timeout or interruption, check `task_status` using the original ID or key before considering a retry. Never submit a second paid job to recover an unknown result.
5. Verify the result with `read_node` or `inspect_media`. For exports check `export_readiness`, then track `export_video` with `export_status`. For local delivery, download the requested media into the project's assets and verify the files before reporting them as imported.
