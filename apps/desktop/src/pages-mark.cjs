/**
 * In each page of the export's unseen windows, apart from the page's own code: a small mark over the picture's corner,
 * which tells pages.cjs which of the window's pictures is the one asked for. It takes the mark away for that one. The
 * mark is back with the first change of the next moment (host.mjs says when that begins), not by a picture of its own.
 */
const { ipcRenderer } = require('electron');

/** @type {HTMLElement | undefined} */
let mark;
const show = (/** @type {boolean} */ on) => { mark?.style.setProperty('transform', on ? 'none' : 'translate3d(-1000px,-1000px,0)', 'important'); };
window.addEventListener('openfilm:frame', () => show(true));
ipcRenderer.on('mark', (/** @type {unknown} */ _event, /** @type {boolean} */ on, /** @type {number} */ size, /** @type {number} */ cells, /** @type {number} */ asked) => {
  const there = !!mark?.isConnected;
  if (!there) {
    mark = document.createElement('film-mark');
    const stops = Array.from({ length: cells }, (_, i) => `${i % 2 ? '#0f0' : '#f0f'} ${i * size}px ${(i + 1) * size}px`);
    const css = {
      all: 'initial', display: 'block', position: 'fixed', left: '0', top: '0', width: `${size * cells}px`, height: `${size}px`,
      'z-index': '2147483647', 'pointer-events': 'none', contain: 'strict', 'will-change': 'transform',
      background: `linear-gradient(to right,${stops.join(',')})`,
    };
    for (const [name, value] of Object.entries(css)) mark.style.setProperty(name, value, 'important');
    document.documentElement.append(mark);
  }
  /* asked once more, it is another picture even of a mark that is up: a little higher than the last */
  mark?.style.setProperty('height', `${size + asked % 2}px`, 'important');
  show(on);
  /* `there`, whether the page still had it: one that rewrote its document took it away itself, at some other moment */
  ipcRenderer.send('mark', on, there);
});
