---
"openfilm": minor
---

Media services never hold your keys. Each service's code now says where its key goes (`{key}` in a header or in the address) and sends its requests through a door that puts the key there as the request leaves, sends it only to that service's own hosts (or the address you set in its `OPENFILM_<NAME>_URL`), and blanks it out of anything the service echoes back. What you paste beside a key (Azure's region, an Alibaba Cloud workspace host, a MiMo Token Plan key) is read by the shape each service declares, and checked where you paste it. The door can also sign requests for services that sign with their key (AWS Signature Version 4, Volcengine's OpenAPI signature, Tencent Cloud TC3, HTTP Basic), so a service added as a plugin never needs the secret either. What services share is the package's public module `openfilm/service`. Requests and billing are unchanged: your own keys are billed by each service, and OpenFilm's credits by OpenFilm's service.
