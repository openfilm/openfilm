---
"openfilm": patch
---

`openfilm film look --loudness=-14 --apply` sets the volumes it names in film.html in one step: each sound's volume changes by the same factor, its volume over time and fades stay as they are, and a video with no sound track is left alone. `--loudness` now measures the whole film whatever part you look at, and a look at part of the film says its mix's loudness is of that part only: an agent took the last second of a fade out for the whole film's loudness. `openfilm media get --out` takes a name given with a folder or an extension (`vo/1`, `intro.mp3`) as that name, where it refused it and the agent had to ask again; one whose path leaves the project (`../intro`, `/tmp/intro`) is still refused before any service is asked.
