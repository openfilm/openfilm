---
"openfilm": minor
"@openfilm/desktop": minor
---

A project need not have a film. A folder is a project once Studio gave it an id (`.film/id`), or when it holds a film.html (one cloned or copied, not shown in Studio yet): `openfilm open`, a new project in Studio, and the commands that look for the project around the current folder (`look`, `render`, `get`, `skills`, a plugin's commands) all go by that, and nothing of the work is written as a project is made. The edit writes film.html when the film is first written: a project with no film yet opens on an empty one, says so on the picture, and offers to start it (Start a film); what is put on the timeline starts it too, while a film.html that goes missing once it was there is still waited for. Such a project is listed, opened, duplicated, deleted (to the recycle bin), versioned and exported as a folder like any other; its version history keeps what it has (its boards, its notes), and refuses to save only a film it lost. Opening a folder that is not a project asks first ("Open as a project"), and the folder browser marks projects, not films.
