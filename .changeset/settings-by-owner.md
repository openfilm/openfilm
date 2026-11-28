---
"openfilm": minor
---

A plugin's settings are its own: a settings button at the top bar's right, in the plugin's toolbar beside its other buttons, opens a window of only that plugin's settings, its keyboard shortcuts among them. Cut's holds how the wheel scrolls its timeline sideways, how a film plays in its viewer, its playback stats and all of its keys (timeline, player, the basic edits and the rest) with the scheme every key comes from (OpenFilm, Premiere Pro, Final Cut Pro X or a custom one). OpenFilm's own Settings hold only OpenFilm's: General, Services and Developer; there are no keys there. Advanced is gone: notifications, saving versions on their own and the proxies for heavy footage are in General. A plugin's settings show what it gives Settings (`settings`, or a library's it builds on) above its keys; a plugin opens them itself with `openPluginSettings`, and a workbench's `activate` is now called once its element is in the page.
