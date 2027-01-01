/**
 * How an export's pictures were put together, in the person's language. The server writes it in English, for receipts
 * and the command line (plugins/film/server/composition-summary.mjs); product names stay as they are, and why the
 * browser drew is left to the receipt.
 */
const routes = new Map([
  ['Native compositor', 'native'], ['FFmpeg layers', 'layers'], ['Layer compositor', 'layers'],
  ['Direct footage', 'direct'], ['Checkpoint', 'saved'],
]);

export function compositionText(said: string, t: (key: string) => string): string {
  const word = (key: string) => t('plugin.cut.exportTray.compositionRoutes.' + key);
  return [...new Set(said.split(' + ').map((route) => {
    const key = routes.get(route) ?? (/^Browser\b/.test(route) ? 'browser' : null);
    const graded = key ? null : /^(.+) grade$/.exec(route);
    return key ? word(key) : graded ? word('grade').replace('{name}', graded[1]!) : route;
  }))].join(' + ');
}
