---
"openfilm": patch
---

`openfilm media get web-search` takes an optional `--objective`, a sentence or two the agent writes on what the search is for, for a search service that says it takes one (a service's `takes` in its plugin.json). Keenable is the first, and sends it with each query when it is not blank. The agent is shown `--objective` only while such a service serves the search; for every other service the options and the request stay as they were.
