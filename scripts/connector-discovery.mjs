// Shared limit for the opt-in live probes. An issuer can have its own origin.
// Permit one anonymous initialize (one retry after a reset) and its public metadata.
function publicURL(value) {
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password ||
      !/\.[a-z]{2,}$/i.test(url.hostname) || /\.(?:internal|local|localhost)$/i.test(url.hostname)) return null;
  return url;
}

export async function discoveryRequest(def, state, req, send) {
  const block = () => {
    state.blocked = true;
    throw Object.assign(new Error('Outside public discovery'), { name: 'DiscoveryBlocked' });
  };
  const url = publicURL(req.url);
  const base = publicURL(def.url);
  if (!url || !base || [...req.headers.keys()].some(k => !['accept', 'content-type', 'mcp-protocol-version'].includes(k))) block();
  if (req.method === 'POST') {
    const body = await req.clone().json();
    if (url.href !== base.href || body.jsonrpc !== '2.0' || body.method !== 'initialize' ||
        body.params?.clientInfo?.name !== 'OpenFilm' || state.attempted) block();
    state.attempted = true;
  } else {
    const issuer = url.origin === base.origin || state.issuers?.has(url.origin);
    if (req.method !== 'GET' || !(url.href === state.resource || (issuer && url.pathname.includes('/.well-known/')))) block();
  }
  let res;
  try { res = await send(req, { redirect: 'manual', credentials: 'omit' }); }
  catch (error) {
    const code = error?.cause?.code ?? error?.code;
    if (['ECONNRESET', 'UND_ERR_SOCKET'].includes(code)) {
      state.resets = (state.resets ?? 0) + 1;
      if (req.method === 'POST' && !state.retry) {
        state.retry = true;
        state.attempted = false;
      }
    }
    throw error;
  }
  if (req.method === 'POST') {
    state.http = res.status;
    const auth = res.headers.get('www-authenticate') ?? '';
    state.resource = publicURL(/\bresource_metadata="([^"]+)"/i.exec(auth)?.[1])?.href;
  } else if (res.ok) {
    const metadata = await res.clone().json().catch(() => null);
    if (Array.isArray(metadata?.authorization_servers)) {
      state.issuers = new Set(metadata.authorization_servers.map(s => publicURL(s)?.origin).filter(Boolean));
    }
    const auth = publicURL(metadata?.authorization_endpoint);
    if (auth) {
      state.authorization = auth.origin + auth.pathname;
      state.registration = publicURL(metadata.registration_endpoint)?.href;
    }
  }
  return res;
}
