---
"openfilm": patch
"@openfilm/desktop": patch
---

Connector commands now return results as soon as a streaming service answers and include structured search results alongside short summaries. Choosing a connector in chat selects the right service even when two servers share a name.

Desktop keeps a working connection until its replacement has listed its tools. Cancelling or disconnecting stops pending connections, and a temporary outage during sign-in renewal no longer signs you out. When the usual callback ports are busy, OpenFilm can try dynamic registration with services that offer it.

Desktop retries a reset once during anonymous discovery and stops before registration if the MCP endpoint is unavailable. Registration, token exchange and tool calls are outside this retry. The Figma setup guide and command-line skills also clarify how to check whether the service is ready.
