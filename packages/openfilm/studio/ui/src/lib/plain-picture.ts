/** The picture with none of the person's own: a quiet light on a gradient (a look's or a transition's sample). */
export const PLAIN = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320"><defs>'
  + '<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#34404f"/><stop offset="0.55" stop-color="#6a5d55"/><stop offset="1" stop-color="#c79f77"/></linearGradient>'
  + '<radialGradient id="s" cx="0.68" cy="0.32" r="0.36"><stop offset="0" stop-color="#ffe8c4" stop-opacity="0.85"/><stop offset="1" stop-color="#ffe8c4" stop-opacity="0"/></radialGradient>'
  + '</defs><rect width="320" height="320" fill="url(#g)"/><rect width="320" height="320" fill="url(#s)"/></svg>',
)}`;
