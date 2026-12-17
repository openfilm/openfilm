---
"openfilm": patch
---

When Studio can't do what it was asked, its answer gives only the error's message. A value thrown that isn't an error now gets "something went wrong" instead of being sent as it is, so no answer can carry a stack trace or Studio's file paths.
