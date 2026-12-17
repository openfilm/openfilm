---
"openfilm": patch
---

Cut: `-500` typed into a number field that goes below zero (X, Y, an angle) is -500, as it reads (#683). It used to mean 500 less. Taking 500 away is written `-=500`, in any field, and so are `+=`, `*=` and `/=`. `+20`, `*2` and `/2` still change the value there, and in a field that does not go below zero (a size, a time), `-20` is still 20 less.
