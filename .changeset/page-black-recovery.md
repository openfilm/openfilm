---
"@openfilm/desktop": patch
---

A window that shows nothing comes back by itself (#676). On Windows a page raised, or changing its conversation, is given a new surface to draw into each time, as it was not when its picture seemed fine and the window stayed black. A page that stops answering while it is shown has its renderer restarted after 10 more seconds (once in five minutes), and one that shows nothing and runs nothing it is asked is restarted rather than only loaded again in the process it hangs in. View › Reload (Ctrl+Shift+R, Cmd on a Mac) is in every build now and works on a page that hangs. The log's page lines say when.
