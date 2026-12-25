---
"@openfilm/cut": patch
---

A template color written with a percentage alpha, such as `rgba(255, 0, 0, 50%)` or `rgb(255 0 0 / 50%)`, stays half transparent when you pick a color scheme instead of turning solid. A channel above 255, such as `rgb(300, 0, 0)`, counts as 255 there, as it does in CSS.
