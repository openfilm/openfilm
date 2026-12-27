/** Load once per activity, independent of the carousel's moving copies of the same card.
 * Only show a picture the browser has actually read. On failure the title and fallback remain usable. */
export function loadActivityCover(src: string, show: (url: string) => void, image = new Image()): () => void {
  const delays = [800, 3000];
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    image.onload = image.onerror = null;
  };
  image.onload = () => {
    stop();
    show(image.src);
  };
  image.onerror = () => {
    const delay = delays[attempt];
    if (delay == null) { stop(); return; }
    timer = setTimeout(() => { image.src = `${src}?retry=${++attempt}`; }, delay);
  };
  image.src = src;
  return stop;
}
