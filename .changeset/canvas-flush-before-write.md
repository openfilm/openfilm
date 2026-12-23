---
"openfilm": patch
---

Before an agent's canvas steps write, open pages showing the board save their pending edits first. Pages register the board they show; the plugin host asks them to flush and waits for their acks (bounded timeout), then checks `base` against the revision after that save, so an edit inside the page's 600 ms save debounce is never silently overwritten.
