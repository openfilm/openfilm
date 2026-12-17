// @ts-check
/**
 * What a film loads from other sites, said so a person can tell what it needs the network for: a library by the name
 * people know it by and its version, where its address says them
 * (`https://cdn.jsdelivr.net/npm/three@0.184.0/build/three.module.js` is three.js 0.184.0 from cdn.jsdelivr.net), Google's
 * fonts as Google Fonts, else the site alone. Whoever makes the film their own is told it before they do (River, 2026-12-14: say
 * what it loads, as three.js, or they cannot know what the network is for).
 */

/** Names people know a library by, where its package's own name is not that name. */
const KNOWN = new Map([
  ['three', 'three.js'], ['p5', 'p5.js'], ['d3', 'D3'], ['gsap', 'GSAP'], ['tone', 'Tone.js'], ['pixi.js', 'PixiJS'],
  ['matter-js', 'Matter.js'], ['lottie-web', 'Lottie'], ['animejs', 'anime.js'], ['@tensorflow/tfjs', 'TensorFlow.js'],
  ['chart.js', 'Chart.js'], ['babylonjs', 'Babylon.js'], ['@babylonjs/core', 'Babylon.js'], ['aframe', 'A-Frame'],
  ['paper', 'Paper.js'], ['fabric', 'Fabric.js'], ['katex', 'KaTeX'], ['mathjax', 'MathJax'], ['react', 'React'],
  ['react-dom', 'React'], ['vue', 'Vue'], ['tailwindcss', 'Tailwind CSS'], ['@tailwindcss/browser', 'Tailwind CSS'],
  ['leaflet', 'Leaflet'], ['mapbox-gl', 'Mapbox GL JS'], ['cesium', 'CesiumJS'], ['ogl', 'OGL'], ['postprocessing', 'postprocessing'],
]);

/** Google's fonts, served from two sites: one library. */
const GOOGLE_FONTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);

/**
 * A package as an address on a CDN writes it after its site: `three@0.184.0/build/…`, `@scope/name@1.2.3/…` or
 * `three/build/…` (no version said).
 * @param {string[]} parts the address's path, split at its slashes
 */
function packageOf(parts) {
  const scoped = parts[0]?.startsWith('@');
  const raw = scoped ? `${parts[0]}/${parts[1] ?? ''}` : parts[0] ?? '';
  const at = raw.lastIndexOf('@');
  const [pkg, version] = at > 0 ? [raw.slice(0, at), raw.slice(at + 1)] : [raw, ''];
  if (!/^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(pkg)) return null;
  return { pkg, version: /^v?\d[\w.+-]*$/.test(version) ? version.replace(/^v/, '') : '' };
}

/**
 * A library or the site an address names, as a person reads it: `{ host, name?, version? }`; null for what is not
 * another site's (a data: or blob: address, not an address at all).
 * @param {string} address
 * @returns {{ host: string, name?: string, version?: string } | null}
 */
export function libraryOf(address) {
  let url;
  try { url = new URL(address); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  if (GOOGLE_FONTS.has(host)) return { host: 'fonts.googleapis.com', name: 'Google Fonts' };
  let parts;
  try { parts = url.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p)); } catch { return { host }; }
  /** @type {{ pkg: string, version: string } | null} */
  let found = null;
  if (host === 'cdn.jsdelivr.net' && parts[0] === 'npm') found = packageOf(parts.slice(1));
  else if (host === 'cdn.jsdelivr.net' && parts[0] === 'gh' && parts.length > 2) {
    const repo = packageOf(parts.slice(2));
    found = repo ? { pkg: repo.pkg, version: repo.version } : null;
  } else if (host === 'unpkg.com' || host === 'cdn.skypack.dev' || host === 'esm.run') found = packageOf(parts);
  else if (host === 'esm.sh') found = packageOf(/^(?:v\d+|stable)$/.test(parts[0] ?? '') ? parts.slice(1) : parts);
  else if (host === 'ga.jspm.io' && parts[0]?.startsWith('npm:')) found = packageOf([parts[0].slice(4), ...parts.slice(1)]);
  else if (host === 'cdnjs.cloudflare.com' && parts[0] === 'ajax' && parts[1] === 'libs' && parts[2]) {
    found = { pkg: parts[2], version: /^\d[\w.+-]*$/.test(parts[3] ?? '') ? /** @type {string} */ (parts[3]) : '' };
  } else if (host === 'cdn.tailwindcss.com') found = { pkg: 'tailwindcss', version: '' };
  if (!found?.pkg) return { host };
  return { host, name: KNOWN.get(found.pkg) ?? found.pkg, ...(found.version ? { version: found.version } : {}) };
}

/**
 * What a film loads from other sites, from the addresses it asked for: each library once (by its name and version, the
 * same library from two of its files is one), else each site once, in the order of their names.
 * @param {Iterable<string>} addresses
 * @returns {{ host: string, name?: string, version?: string }[]}
 */
export function networkOf(addresses) {
  /** @type {Map<string, { host: string, name?: string, version?: string }>} */
  const out = new Map();
  for (const address of addresses) {
    const lib = libraryOf(address);
    if (!lib) continue;
    const key = lib.name ? `${lib.host}\0${lib.name}\0${lib.version ?? ''}` : lib.host;
    if (!out.has(key)) out.set(key, lib);
  }
  /* a site named once a library of it is: its other addresses (a map file, its CSS) are that library's */
  const named = new Set([...out.values()].filter((l) => l.name).map((l) => l.host));
  return [...out.values()].filter((l) => l.name || !named.has(l.host))
    .sort((a, b) => (a.name ?? a.host).localeCompare(b.name ?? b.host) || (a.version ?? '').localeCompare(b.version ?? ''));
}
