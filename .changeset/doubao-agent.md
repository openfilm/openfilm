---
"@openfilm/desktop": patch
"openfilm": patch
---

Desktop: ByteDance's Doubao CLI (`@bytedance/doubao-cli`, 2.38 or later) can work in the chat over the Agent Client Protocol (ACP), on the person's own Doubao account. It is found where npm puts it (only ByteDance's package counts, not another tool called `doubao`), installed with npm from npm's own registry (it needs Node.js 18 or later), signed in with `doubao login` in Terminal (a code scanned in the Doubao app, good for a minute) and out with `doubao logout`, and updated with its own `doubao update`; Settings → Agents lists it under More, with Doubao's mark, on an Apple silicon Mac, 64-bit Windows and Linux on x64, the only computers it is built for. It runs with every permission granted, a conversation from before included. Its conversations are kept in the person's Doubao history too, on their other devices.
