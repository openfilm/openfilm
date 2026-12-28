/** Hide capture-only overlays with the same DOM path used by desktop references and screenshots. */
export async function withCaptureHidden<T>(root: HTMLElement, take: () => Promise<T>): Promise<T> {
  const doc = root.ownerDocument;
  let style = doc.querySelector('style[data-openfilm-capture-hide]');
  if (!style) {
    style = doc.createElement('style');
    style.setAttribute('data-openfilm-capture-hide', '');
    style.textContent = '[data-capturing] [data-capture-hide] { visibility: hidden !important; }';
    doc.head.append(style);
  }
  root.toggleAttribute('data-capturing', true);
  try {
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    return await take();
  } finally {
    root.toggleAttribute('data-capturing', false);
  }
}
