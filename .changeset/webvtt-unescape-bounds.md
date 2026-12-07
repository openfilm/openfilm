---
"openfilm": patch
---

Subtitles with out-of-range numeric HTML entities (such as `&#x110000;`) no longer crash WebVTT parsing, and entities named after `Object.prototype` properties (such as `&constructor;`) stay literal instead of expanding to function source.
