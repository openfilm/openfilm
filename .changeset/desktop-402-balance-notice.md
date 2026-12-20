---
"@openfilm/desktop": patch
---

Desktop: recognize HTTP 402 `request_over_budget` responses from the built-in agent (including `402: {...}` and Responses `API error (402): {...}`) as balance exhaustion instead of showing raw JSON, and avoid retrying them when credit counts in the payload resemble retryable status codes.
