---
"openfilm": patch
"@openfilm/film": patch
"@openfilm/cut": patch
---

Export: a render whose graphics stop answering as it gets ready no longer waits for ever at "Planning the render"
(#705, seen with beauty on a clip). The browser drawing the film is given 30 s to say which graphics chip draws it;
past that it is closed and the film drawn again in new browsers, on Windows and Linux another way each time (its
videos decoded on the CPU, then the next backend, then the CPU). When none answers, the export stops and says what to
do in the app's language, in the export tray and on the publish page: update the graphics driver, then export again.
