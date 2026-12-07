---
"openfilm": patch
---

A change to a film (a canvas's words, a layer moved) now shows in the preview even when the film's page reports an error of its own, such as a font or picture that did not load, or a promise nobody waited on. Before, any such error counted as the new version failing, so the preview kept the version before and said it was showing the last available version, as if the change had been taken back. Only a film that never comes up counts as failed now, and the notice then says the change could not be drawn and the picture is from before it.
