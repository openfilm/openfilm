// Synthetic documents only. All photographs are solid-color inline SVGs.
const avatar = (alt, color = 'orange') => `<img width="48" height="48" alt="${alt}" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect width='80' height='80' fill='${color}'/%3E%3C/svg%3E">`;
const decoy = `<article><a href="/other/">${avatar('Other', 'green')}<span class="nickname">Other author</span></a></article>`;
const origins = { instagram: 'https://www.instagram.com', threads: 'https://www.threads.com', facebook: 'https://business.facebook.com' };
function fixture(platform, path, name, body) {
  const page = `<!doctype html><meta charset="utf-8"><style>a{display:inline-flex;align-items:center}</style>
    <body data-fixture="${path}"><script>history.replaceState(null, "", "${path}")</script>${decoy}${body}`;
  return { platform, origin: origins[platform], path, name, pages: { '/': page } };
}
const ig = `<a href="/coast.film/">${avatar("coast.film's profile picture")}</a>`;
const threads = `<nav><a href="/@orchard"><svg width="32" height="32" aria-label="Profile"></svg></a></nav>
  <main><a href="/@orchard">${avatar('orchard')}</a></main>`;
const business = `<nav><a href="https://www.facebook.com/777777">${avatar('Admin', 'green')}Administrator</a></nav>
  <main><h1><a href="https://www.facebook.com/profile.php?id=112233">${avatar('Lake Films')}Lake Films</a></h1></main>`;

export const metaCases = [
  fixture('instagram', '/', '@coast.film', `<nav>${ig}</nav>`),
  fixture('threads', '/', '@orchard', threads),
  fixture('facebook', '/latest/home?asset_id=112233', 'Lake Films', business),
];

export const metaRejections = [
  fixture('instagram', '/', undefined, `<nav>${ig}<a aria-label="Profile" href="/another/">${avatar('Another')}</a></nav>`),
  fixture('threads', '/@another', undefined, threads),
  fixture('facebook', '/latest/home?asset_id=777777', undefined, business),
];
