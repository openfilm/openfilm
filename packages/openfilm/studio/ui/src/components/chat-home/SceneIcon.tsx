/**
 * The icon of one of OpenFilm's own skills on Chat's home (lib/scene-cards): a mark cut out of white, solid and in two
 * layers, on a plain colour. It is fixed, the same in light and dark. One whose skill brings an icon of its own has that
 * instead (things.tsx ThingIcon). A skill of the Community that brings no picture for its icon names a mark
 * (openfilm.schema.json `icon`): it has that mark, drawn the same way (NamedIcon); so has what stands on the home with no
 * picture of its own, a folder, a voice, words one says often (KindIcon).
 *
 * A mark is drawn 48 by 48 with these: `a` what is white, `b` what stands behind it, half as bright, `o` what is cut out
 * (the colour under it shows), `s` a white line, `t` a line behind, `c` a line cut out.
 */
import * as React from 'react';
import type { KeptKind } from '@/lib/home-page';
import { AppIcon } from '../AppIcon';
import { SocialLogo } from '../SocialLogo';
import { siteAt } from './sites';
import styles from './Home.module.css';

const MARKS = {
  remake: '<rect class="b" x="9.5" y="11" width="22" height="18" rx="4.6"/><rect class="o" x="14.2" y="16.4" width="26.4" height="22.4" rx="6.6"/><rect class="a" x="16.4" y="18.6" width="22" height="18" rx="4.6"/><path class="o" d="M24.9 23.5v8.2l7-4.1z" stroke-width="1.2"/>',
  talk: '<path class="a" d="M11.4 16.6a5.4 5.4 0 0 1 5.4-5.4h14.4a5.4 5.4 0 0 1 5.4 5.4v9.8a5.4 5.4 0 0 1-5.4 5.4h-6.2l-6.8 5.8v-5.8h-1.4a5.4 5.4 0 0 1-5.4-5.4z"/><path class="c" d="M18.2 20v3M24 17.2v8.6M29.8 19.4v4.2"/>',
  captions: '<rect class="a" x="10" y="13" width="28" height="22" rx="5.4"/><path class="c" d="M15.8 29h7.4M27.6 29h4.6M15.8 23.2h2.8M23 23.2h9.2"/>',
  shorts: '<rect class="b" x="9.8" y="15.6" width="7.8" height="16.8" rx="2.6"/><rect class="a" x="19.3" y="11" width="9.4" height="26" rx="3.1"/><rect class="b" x="30.4" y="15.6" width="7.8" height="16.8" rx="2.6"/>',
  sell: '<path class="a" d="M14.4 18.4h19.2l1.8 14.6a4 4 0 0 1-4 4.5H16.6a4 4 0 0 1-4-4.5z"/><path class="s" d="M18.8 18.6v-2.4a5.2 5.2 0 0 1 10.4 0v2.4"/><path class="c" d="M18.8 23.8a5.2 5.2 0 0 0 10.4 0"/>',
  alive: '<rect class="a" x="10" y="12.8" width="22.4" height="22.4" rx="5.4"/><path class="o" d="M13.6 31l5.2-7 3.8 4.5 2.4-2.6 4 5.1z" stroke-width=".8"/><circle class="o" cx="25.8" cy="19.2" r="2.2"/><path class="t" d="M36 18.2c2 3.7 2 7.9 0 11.6"/>',
  translate: '<rect class="b" x="9.8" y="10" width="19.6" height="19.6" rx="5.2"/><rect class="o" x="16.4" y="16.4" width="24.2" height="24.2" rx="7.2"/><rect class="a" x="18.6" y="18.6" width="19.8" height="19.8" rx="5.2"/><path class="c" d="M14.2 20.8l2.7-6.6 1 2.6" stroke-width="2"/><path class="c" d="M28.5 22.4v2M23.6 25.4h9.8M31.4 25.8c-1.2 4-3.6 6.6-7 8.2M25.6 25.8c1.2 4 3.6 6.6 7 8.2" stroke-width="2"/>',
  memory: '<rect class="b" x="10.6" y="11.8" width="19.4" height="21" rx="4.4" transform="rotate(-11 20.3 22.3)"/><rect class="o" x="14.8" y="13.6" width="24.6" height="26" rx="6.6"/><rect class="a" x="17" y="15.8" width="20.2" height="21.6" rx="4.4"/><path class="o" d="M27.1 32c-4-2.8-6.2-5-6.2-7.6a3.3 3.3 0 0 1 6.2-1.7 3.3 3.3 0 0 1 6.2 1.7c0 2.6-2.2 4.8-6.2 7.6z"/>',
  film: '<path class="a" d="M11.4 22.4h25.2v10.2a4.4 4.4 0 0 1-4.4 4.4H15.8a4.4 4.4 0 0 1-4.4-4.4z"/><g transform="rotate(-11 11.4 20.6)"><rect class="a" x="11.4" y="13.6" width="25.2" height="6.4" rx="2"/><path class="c" d="M19.2 13l-3.2 7.6M26.8 13l-3.2 7.6M34.4 13l-3.2 7.6" stroke-width="2.1"/></g><path class="o" d="M21.4 25.6v7.6l6.5-3.8z" stroke-width="1"/>',
  titles: '<circle class="b" cx="24" cy="17" r="6.4"/><path class="b" d="M12.6 34.4c.6-6.6 5-9.6 11.4-9.6s10.8 3 11.4 9.6z"/><rect class="o" x="8.6" y="25.6" width="30.8" height="13" rx="5.4"/><rect class="a" x="10.8" y="27.8" width="26.4" height="8.6" rx="3.4"/><path class="c" d="M16 32.1h16" stroke-width="2.2"/>',
  shapes: '<circle class="b" cx="18" cy="18.4" r="7.8"/><path class="a" d="M28.9 21.4 37 35H20.8z" stroke-width="3"/><rect class="s" x="29.6" y="11" width="7.2" height="7.2" rx="2"/>',
  music: '<ellipse class="a" cx="16.6" cy="33.2" rx="5" ry="4.2"/><ellipse class="a" cx="31.6" cy="30.2" rx="5" ry="4.2"/><path class="s" d="M20.4 33.2V16M35.4 30.2V13"/><path class="a" d="M19 14.8 36.8 11v6.4L19 21.2z"/>',
  voice: '<rect class="a" x="18.6" y="10" width="10.8" height="18" rx="5.4"/><path class="s" d="M14 23.8a10 10 0 0 0 20 0M24 33.8v4"/>',
  heart: '<path class="a" d="M24 36.8c-8.2-5.6-12.6-10-12.6-15.4a6.7 6.7 0 0 1 12.6-3.3 6.7 6.7 0 0 1 12.6 3.3c0 5.4-4.4 9.8-12.6 15.4z"/>',
  burst: '<path class="s" d="M24 9.6v7M24 31.4v7M9.6 24h7M31.4 24h7" stroke-width="3.6"/><path class="t" d="M14 14l4.4 4.4M29.6 29.6 34 34M34 14l-4.4 4.4M18.4 29.6 14 34" stroke-width="3.6"/><circle class="a" cx="24" cy="24" r="3"/>',
  copy: '<rect class="b" x="10.6" y="10.2" width="18.4" height="21.4" rx="4.6"/><rect class="o" x="16.6" y="14.4" width="23.2" height="26.2" rx="6.8"/><rect class="a" x="18.8" y="16.6" width="18.8" height="21.8" rx="4.6"/><path class="c" d="M24 24.2h8.4M24 30h5.2"/>',
  scissors: '<path class="s" d="M20.2 29.2 33.4 11.4M27.8 29.2 14.6 11.4" stroke-width="3.4"/><circle class="s" cx="16.8" cy="33.2" r="4.5"/><circle class="s" cx="31.2" cy="33.2" r="4.5"/>',
  monitor: '<rect class="a" x="9.6" y="11" width="28.8" height="20.4" rx="5"/><path class="s" d="M18.2 37h11.6"/><path class="o" d="M21.4 16.7v9l7.7-4.5z" stroke-width="1.2"/>',
  pip: '<rect class="b" x="9.4" y="11.8" width="29.2" height="24.4" rx="5.8"/><rect class="o" x="20.4" y="21.4" width="20.4" height="17" rx="5.6"/><rect class="a" x="22.6" y="23.6" width="16" height="12.6" rx="3.8"/>',
  pen: '<g transform="rotate(45 24 24)"><path class="a" d="M19.6 12.2a2.8 2.8 0 0 1 2.8-2.8h3.2a2.8 2.8 0 0 1 2.8 2.8v18.6L24 38.4l-4.4-7.6z"/><path class="c" d="M19.6 16.2h8.8" stroke-width="2.2"/></g><path class="t" d="M27.4 37.2h9.4"/>',
  board: '<path class="s" d="M24 9.4v3M18 37.8l3-6.6M30 37.8l-3-6.6"/><rect class="a" x="9.8" y="12" width="28.4" height="19.4" rx="4.8"/><path class="c" d="M17.2 26v-3.4M24 26v-8M30.8 26v-5.6"/>',
  layers: '<path class="a" d="M24 10.4 37.2 17 24 23.6 10.8 17z" stroke-width="2.6"/><path class="s" d="M11.4 24 24 30.3 36.6 24"/><path class="t" d="M11.4 31 24 37.3 36.6 31"/>',
  steps: '<rect class="b" x="9.8" y="12" width="12.4" height="10.6" rx="3.2"/><rect class="b" x="25.8" y="12" width="12.4" height="10.6" rx="3.2"/><rect class="a" x="9.8" y="26" width="28.4" height="10.6" rx="3.6"/><path class="o" d="M21.8 28.6v5.4l4.6-2.7z" stroke-width=".8"/>',
  script: '<rect class="a" x="11.4" y="9.6" width="22.4" height="28.6" rx="4.8"/><path class="c" d="M17 17h11.2M17 23.2h8.6M17 29.4h4.6"/><g transform="rotate(42 32.6 30.4)"><path class="o" d="M30 19.6h5.2v14.6l-2.6 5-2.6-5z" stroke-width="5.6"/><path class="a" d="M30 19.6h5.2v14.6l-2.6 5-2.6-5z" stroke-width="1.6"/></g>',
  people: '<circle class="b" cx="32" cy="18.8" r="4.7"/><path class="b" d="M29.6 26.3c.8-.3 1.6-.4 2.5-.4 4 0 6.7 2.6 7.3 7.4.1 1-.6 1.7-1.6 1.7h-6z"/><circle class="a" cx="19.6" cy="17.6" r="6"/><path class="a" d="M8.8 34.4c.6-6.2 4.7-9.6 10.8-9.6s10.2 3.4 10.8 9.6c.1 1.1-.7 2-1.8 2h-18c-1.1 0-1.9-.9-1.8-2z"/>',
  upright: '<rect class="b" x="8.8" y="15" width="25" height="18" rx="4.6"/><rect class="o" x="21" y="7.6" width="19.2" height="32.8" rx="7.2"/><rect class="a" x="23.4" y="10" width="14.4" height="28" rx="4.8"/><path class="c" d="M28.8 33.8h3.6" stroke-width="2.2"/>',
  phone: '<rect class="a" x="14.4" y="9.2" width="19.2" height="29.6" rx="5.8"/><path class="o" d="M21.3 18.4v9.2l7.6-4.6z" stroke-width="1.2"/><path class="c" d="M22 34.2h4" stroke-width="2.2"/>',
  cutout: '<rect class="b" x="9.4" y="11" width="29.2" height="26" rx="6"/><circle class="o" cx="24" cy="20.6" r="8.2"/><path class="o" d="M11.8 38c.3-7.6 4.8-11.8 12.2-11.8S35.9 30.4 36.2 38z" stroke-width="1"/><circle class="a" cx="24" cy="20.6" r="5.7"/><path class="a" d="M14.3 35.4c.6-5 4.1-7.6 9.7-7.6s9.1 2.6 9.7 7.6c.1.9-.6 1.6-1.5 1.6H15.8c-.9 0-1.6-.7-1.5-1.6z"/>',
  face: '<circle class="a" cx="22.4" cy="25.6" r="12.2"/><circle class="o" cx="17.9" cy="23.6" r="1.6"/><circle class="o" cx="26.9" cy="23.6" r="1.6"/><path class="c" d="M17.4 29.4c2.7 3 7.3 3 10 0" stroke-width="2.4"/><path class="o" d="M34.4 6.8c.9 4.9 2.6 6.6 7.4 7.4-4.8.9-6.5 2.6-7.4 7.4-.8-4.8-2.5-6.5-7.4-7.4 4.9-.8 6.6-2.5 7.4-7.4z" stroke-width="4.4"/><path class="a" d="M34.4 8.6c.8 3.8 2 5 5.8 5.7-3.8.7-5 1.9-5.8 5.7-.7-3.8-1.9-5-5.7-5.7 3.8-.7 5-1.9 5.7-5.7z" stroke-width="1"/>',
  palette: '<path class="a" d="M24.2 10.2C16 10.2 10 16 10 23.8c0 7.9 5.9 14 13.6 14 2.2 0 3.4-1.3 3.4-3 0-1.8-1.5-2.5-1.5-4.3 0-1.7 1.3-2.9 3.3-2.9H32c3.8 0 6.1-2.4 6.1-5.9 0-6.6-6-11.5-13.9-11.5z"/><circle class="o" cx="16.4" cy="23" r="2.4"/><circle class="o" cx="21" cy="16.8" r="2.4"/><circle class="o" cx="28.8" cy="17" r="2.4"/>',
  steady: '<rect class="a" x="15.8" y="11.4" width="16.4" height="25.2" rx="4.8"/><path class="o" d="M21.4 19.6v8.8l7.2-4.4z" stroke-width="1.1"/><path class="t" d="M10.6 17.4 8.4 20.7l2.2 3.3-2.2 3.3 2.2 3.3M37.4 17.4l2.2 3.3-2.2 3.3 2.2 3.3-2.2 3.3" stroke-width="2.6"/>',
  window: '<rect class="a" x="9.4" y="11.2" width="29.2" height="25.6" rx="5.6"/><path class="c" d="M9.4 18.8h29.2" stroke-width="2"/><circle class="o" cx="14.4" cy="15.2" r="1.3"/><circle class="o" cx="18.8" cy="15.2" r="1.3"/><path class="o" d="M21.4 24.2 31 28l-4 1.6-1.6 4z" stroke-width="1.8"/>',
  restore: '<path class="a" d="M21 12h12a5 5 0 0 1 5 5v14.4a5 5 0 0 1-5 5H15a5 5 0 0 1-5-5V23h7.4a3.6 3.6 0 0 0 3.6-3.6z"/><path class="b" d="M18.6 12.6v6.2a1.8 1.8 0 0 1-1.8 1.8h-6.2z" stroke-width="1.6"/><path class="o" d="M14.6 32l5-6.4 3.8 4.4 2.6-2.8 4.6 4.8z" stroke-width=".8"/><circle class="o" cx="30.8" cy="19.8" r="2.5"/>',
  snow: '<path class="s" d="M24 10v28M11.9 17l24.2 14M36.1 17 11.9 31" stroke-width="2.8"/><path class="s" d="M19.9 12.4l4.1 3.7 4.1-3.7M19.9 35.6l4.1-3.7 4.1 3.7M11.8 22.3l5.3-1.7-1.2-5.4M36.2 25.7l-5.3 1.7 1.2 5.4M36.2 22.3l-5.3-1.7 1.2-5.4M11.8 25.7l5.3 1.7-1.2 5.4" stroke-width="2.4"/>',
  gift: '<path class="s" d="M24 16c-2-5.6-8.4-7-8.9-3.9-.4 2.5 3.7 3.9 8.9 3.9zM24 16c2-5.6 8.4-7 8.9-3.9.4 2.5-3.7 3.9-8.9 3.9z" stroke-width="2.6"/><rect class="a" x="9.8" y="16" width="28.4" height="7.4" rx="2.6"/><path class="a" d="M12.2 25.4h23.6v8.8a3.8 3.8 0 0 1-3.8 3.8H16a3.8 3.8 0 0 1-3.8-3.8z"/><path class="c" d="M24 17v22" stroke-width="3.2"/>',
  brush: '<g transform="rotate(45 24 24)"><rect class="b" x="21.2" y="6" width="5.6" height="15" rx="2.8"/><path class="a" d="M17.4 23.4a2.6 2.6 0 0 1 2.6-2.6h8a2.6 2.6 0 0 1 2.6 2.6v3H17.4zM17.4 28.6h13.2c0 5.6-2.2 9.4-6.6 11.8-4.4-2.4-6.6-6.2-6.6-11.8z"/></g>',
  globe: '<circle class="a" cx="24" cy="24" r="13.8"/><ellipse class="c" cx="24" cy="24" rx="5.8" ry="13.8" stroke-width="2.1"/><path class="c" d="M11 19.4h26M11 28.6h26" stroke-width="2.1"/>',
  store: '<path class="a" d="M12.6 24.6h22.8v9.2a3.8 3.8 0 0 1-3.8 3.8H16.4a3.8 3.8 0 0 1-3.8-3.8z"/><path class="o" d="M20.4 37.8v-5.4a3.6 3.6 0 0 1 7.2 0v5.4z"/><path class="o" d="M8.6 18.6h30.8v7.6H8.6z"/><path class="a" d="M15.4 10.4h17.2a2.6 2.6 0 0 1 2.4 1.6l3.2 7.6a1.4 1.4 0 0 1 .1.6 4.8 4.8 0 0 1-9.5.8 4.8 4.8 0 0 1-9.6 0 4.8 4.8 0 0 1-9.5-.8c0-.2 0-.4.1-.6L13 12a2.6 2.6 0 0 1 2.4-1.6z"/><path class="c" d="M19.2 20.4V14.6M28.8 20.4v-5.8" stroke-width="1.8"/>',
  house: '<path class="a" d="M21.8 11a3.5 3.5 0 0 1 4.4 0l10.6 8.7a3.6 3.6 0 0 1 1.3 2.8v11a3.9 3.9 0 0 1-3.9 3.9H13.8a3.9 3.9 0 0 1-3.9-3.9v-11c0-1.1.5-2.1 1.3-2.8z"/><path class="o" d="M20 37.6v-7.2a2.6 2.6 0 0 1 2.6-2.6h2.8a2.6 2.6 0 0 1 2.6 2.6v7.2z"/>',
  slides: '<path class="s" d="M24 9.4v3M18 37.8l3-6.6M30 37.8l-3-6.6"/><rect class="a" x="9.8" y="12" width="28.4" height="19.4" rx="4.8"/><path class="o" d="M21.4 17.4v8.8l7.6-4.4z" stroke-width="1.2"/>',
  bars: '<rect class="b" x="10.8" y="22.6" width="7.4" height="14.6" rx="2.8"/><rect class="a" x="20.3" y="10.8" width="7.4" height="26.4" rx="2.8"/><rect class="b" x="29.8" y="17.4" width="7.4" height="19.8" rx="2.8"/>',
  rise: '<rect class="b" x="10.8" y="29" width="6.6" height="8.4" rx="2.4"/><rect class="b" x="20.7" y="25.6" width="6.6" height="11.8" rx="2.4"/><rect class="b" x="30.6" y="21.6" width="6.6" height="15.8" rx="2.4"/><path class="s" d="M11.4 22.6l7.6-6.4 4.8 3.8 11-9M28.6 10.6h6.6v6.6"/>',
  party: '<path class="a" d="M17.4 20.8 10.8 35.6a1.3 1.3 0 0 0 1.7 1.7l14.8-6.6z" stroke-width="2.6"/><path class="c" d="M15.7 24.6l7.8 7.8M12.6 31.4l4.2 4.2" stroke-width="2.1"/><path class="s" d="M24.4 17.8c2.6-1.6 3.2-4.6 1.6-7.6M30.4 23.8c1.7-2.6 4.6-3.2 7.6-1.6" stroke-width="2.8"/><circle class="a" cx="33.4" cy="13.8" r="2.3"/><circle class="b" cx="18.2" cy="13.2" r="2"/><circle class="b" cx="35.4" cy="30.2" r="2"/>',
  bulb: '<path class="a" d="M24 9.4a10.7 10.7 0 0 0-6.3 19.3c1.5 1.1 2.2 2.1 2.2 3.5h8.2c0-1.4.7-2.4 2.2-3.5A10.7 10.7 0 0 0 24 9.4z"/><path class="s" d="M21.2 36.8h5.6" stroke-width="3.2"/><path class="c" d="M18.8 20.4a5.2 5.2 0 0 1 5.2-5.2" stroke-width="2.3"/>',
  news: '<path class="b" d="M9 21.4a2.4 2.4 0 0 1 2.4-2.4h4.2v15.2a3.3 3.3 0 0 1-6.6 0z"/><path class="a" d="M14.2 14.6a3.8 3.8 0 0 1 3.8-3.8h17a3.8 3.8 0 0 1 3.8 3.8v18.6a4 4 0 0 1-4 4H13c.8-.8 1.2-1.9 1.2-3z"/><rect class="o" x="19.2" y="15.8" width="14.6" height="6.8" rx="1.8"/><path class="c" d="M20 27.2h13M20 32h7.8" stroke-width="2.3"/>',
  book: '<path class="a" d="M22.8 15.4c-3-2-6.7-2.9-10.8-2.9a2.6 2.6 0 0 0-2.6 2.6v16.2a2.6 2.6 0 0 0 2.6 2.6c4.1 0 7.8.9 10.8 2.9z"/><path class="b" d="M25.2 15.4c3-2 6.7-2.9 10.8-2.9a2.6 2.6 0 0 1 2.6 2.6v16.2a2.6 2.6 0 0 1-2.6 2.6c-4.1 0-7.8.9-10.8 2.9z"/>',
  route: '<path class="a" d="M29.4 8.8a8.2 8.2 0 0 0-8.2 8.2c0 5.4 5.4 10.8 7.3 12.6a1.3 1.3 0 0 0 1.8 0c1.9-1.8 7.3-7.2 7.3-12.6a8.2 8.2 0 0 0-8.2-8.2z"/><circle class="o" cx="29.4" cy="17" r="3.2"/><path class="t" d="M29.4 35.6H15.6a4.2 4.2 0 0 1 0-8.4h2.2" stroke-width="2.8" stroke-dasharray="4 4.6"/><circle class="a" cx="29.4" cy="35.6" r="2.7"/>',
  cake: '<path class="b" d="M24 8.2c1.8 2 2.5 3.1 2.5 4.3a2.5 2.5 0 0 1-5 0c0-1.2.7-2.3 2.5-4.3z"/><path class="s" d="M24 17v3.4" stroke-width="2.8"/><path class="a" d="M10.8 29.6h26.4v4.8a3.6 3.6 0 0 1-3.6 3.6H14.4a3.6 3.6 0 0 1-3.6-3.6z"/><path class="a" d="M10.8 27.4V24a4 4 0 0 1 4-4h18.4a4 4 0 0 1 4 4v3.4c-2.2 0-2.2-1.9-4.4-1.9s-2.2 1.9-4.4 1.9-2.2-1.9-4.4-1.9-2.2 1.9-4.4 1.9-2.2-1.9-4.4-1.9-2.2 1.9-4.4 1.9z"/>',
  year: '<path class="s" d="M17.2 9.6v4.6M30.8 9.6v4.6"/><rect class="a" x="10.2" y="12.4" width="27.6" height="25.4" rx="5.6"/><path class="c" d="M10.2 19.6h27.6" stroke-width="2"/><path class="o" d="M24 34.4c-3.7-2.5-5.7-4.6-5.7-6.9a3 3 0 0 1 5.7-1.5 3 3 0 0 1 5.7 1.5c0 2.3-2 4.4-5.7 6.9z"/>',
  invite: '<path class="b" d="M14.6 25.6V13a3.4 3.4 0 0 1 3.4-3.4h12a3.4 3.4 0 0 1 3.4 3.4v12.6L24 32z"/><path class="a" d="M24 23.4c-3-2-4.6-3.7-4.6-5.6a2.4 2.4 0 0 1 4.6-1.2 2.4 2.4 0 0 1 4.6 1.2c0 1.9-1.6 3.6-4.6 5.6z"/><path class="o" d="M9.8 23.2 24 32.6l14.2-9.4V36H9.8z" stroke-width="3.4"/><path class="a" d="M9.8 23.6 22.3 31.9a3 3 0 0 0 3.4 0l12.5-8.3v10.6a4 4 0 0 1-4 4H13.8a4 4 0 0 1-4-4z"/>',
  tree: '<path class="a" d="M24 9.4l5.8 7.8H18.2zM24 15l7.8 9.4H16.2zM24 21.2l9.6 11H14.4z" stroke-width="2.6"/><rect class="b" x="21.7" y="34.6" width="4.6" height="4.6" rx="1.4"/><circle class="o" cx="21.2" cy="28.6" r="1.6"/><circle class="o" cx="27.4" cy="26.4" r="1.6"/><circle class="o" cx="23.6" cy="20.4" r="1.6"/>',
  mail: '<rect class="a" x="9.4" y="12.8" width="29.2" height="22.4" rx="5.4"/><path class="c" d="M11 17.8l10.8 7.6a3.8 3.8 0 0 0 4.4 0L37 17.8" stroke-width="2.4"/>',
  crown: '<path class="a" d="M10.6 17.8l6.8 4.8L24 13.2l6.6 9.4 6.8-4.8-2.5 13.4H13.1z" stroke-width="3"/><path class="s" d="M14.4 36.6h19.2" stroke-width="3"/>',
  lantern: '<path class="s" d="M24 8v2.6M24 36.8v3.4" stroke-width="2.6"/><rect class="a" x="18.8" y="10.4" width="10.4" height="3.2" rx="1.4"/><rect class="a" x="18.8" y="34" width="10.4" height="3.2" rx="1.4"/><rect class="a" x="9.2" y="14.6" width="29.6" height="18.4" rx="9.2"/><path class="c" d="M19.2 14.4c-2.6 5.6-2.6 13.2 0 18.8M28.8 14.4c2.6 5.6 2.6 13.2 0 18.8" stroke-width="1.7"/>',
  flower: '<g class="a"><circle cx="24" cy="15.2" r="5.6"/><circle cx="32.4" cy="21.3" r="5.6"/><circle cx="29.2" cy="31.1" r="5.6"/><circle cx="18.8" cy="31.1" r="5.6"/><circle cx="15.6" cy="21.3" r="5.6"/><circle cx="24" cy="24" r="6"/></g><circle class="o" cx="24" cy="24" r="4"/>',
  lyrics: '<path class="s" d="M16 29.4V13.6l4.6 2.2" stroke-width="3"/><circle class="a" cx="13" cy="29.8" r="4"/><path class="t" d="M27 15.8h10.4M24.6 34h9" stroke-width="4.2"/><path class="s" d="M24.6 24.9h12.8" stroke-width="4.6"/>',
  beat: '<path class="t" d="M11.6 21v6M36.4 21v6" stroke-width="4.2"/><path class="s" d="M17.8 15.6v16.8M24 11v26M30.2 17.6v12.8" stroke-width="4.2"/>',
  folder: '<path class="b" d="M10.4 24V16.2a4.2 4.2 0 0 1 4.2-4.2h4.9c1.2 0 2.3.5 3.1 1.3l2 2h8.8a4.2 4.2 0 0 1 4.2 4.2V24z"/><rect class="o" x="6.8" y="18" width="34.4" height="22" rx="6.4"/><rect class="a" x="9" y="20.2" width="30" height="16.6" rx="4.6"/>',
  quote: '<path class="a" d="M10.4 16.4a5.4 5.4 0 0 1 5.4-5.4h16.4a5.4 5.4 0 0 1 5.4 5.4v10.2a5.4 5.4 0 0 1-5.4 5.4h-7.4l-7 6v-6h-2a5.4 5.4 0 0 1-5.4-5.4z"/><path class="c" d="M17.2 18.4h13.6M17.2 24.8h8.2" stroke-width="2.6"/>',
} as const;
type Mark = keyof typeof MARKS;

/* a colour, and what is cut out of a mark on it; on white the mark is dark */
const RED = '#ee4436', ORANGE = '#fb7b18', AMBER = '#f2a20c', GREEN = '#17a254', TEAL = '#0a9d8c', SKY = '#159ee4', BLUE = '#2d6af5', INDIGO = '#4a57dc', VIOLET = '#7f4bf0', PINK = '#e54a85', INK = '#20232b', SLATE = '#5d6778', GOLD = '#b48a45', WHITE = '#ffffff';

const ICONS: Readonly<Record<string, readonly [Mark, string]>> = {
  'follow-video': ['remake', RED],
  'add-captions': ['captions', WHITE], 'package-talk': ['titles', TEAL], 'clean-talk': ['talk', BLUE], 'make-shorter': ['shorts', VIOLET], 'cut-by-script': ['script', BLUE], 'meeting-recap': ['people', SLATE],
  'footage-to-film': ['film', INK], 'to-vertical': ['upright', TEAL], 'new-background': ['cutout', GREEN], 'look-better': ['face', PINK], 'better-color': ['palette', VIOLET], steady: ['steady', SLATE], 'screen-guide': ['window', INK],
  'translate-video': ['translate', INDIGO], 'add-voice': ['voice', GREEN], 'add-music': ['music', RED],
  'photo-alive': ['alive', SKY], 'old-photo': ['restore', GOLD], 'snow-on-photo': ['snow', SKY], 'santa-at-home': ['gift', RED], restyle: ['brush', VIOLET],
  'product-ad': ['sell', ORANGE], 'product-film': ['globe', SKY], 'app-demo': ['phone', INK], 'shop-tour': ['store', ORANGE], 'house-tour': ['house', TEAL], 'logo-motion': ['shapes', GREEN],
  'slides-to-video': ['slides', ORANGE], 'year-review': ['bars', BLUE], 'moving-numbers': ['rise', GREEN], 'party-opening': ['party', PINK],
  'explain-why': ['bulb', AMBER], 'article-to-video': ['news', SLATE], book: ['book', GOLD], 'route-map': ['route', GREEN],
  'birthday-wishes': ['cake', PINK], 'memory-film': ['memory', PINK], 'my-year': ['year', RED], 'our-story': ['heart', PINK], 'wedding-invite': ['invite', GOLD], 'christmas-card': ['tree', GREEN], 'santa-letter': ['mail', RED],
  'new-year-wishes': ['burst', RED], nengajo: ['mail', RED], 'reyes-magos': ['crown', AMBER], 'spring-festival': ['lantern', RED], seollal: ['flower', RED],
  'lyrics-video': ['lyrics', PINK], visualizer: ['beat', INK], 'song-for-someone': ['music', PINK],
};
const of = (id: string) => ICONS[id] ?? ['film', INK] as const;
/* the marks a skill may name */
const NAMED: Readonly<Record<string, readonly [Mark, string]>> = {
  copy: ['copy', SLATE], scissors: ['scissors', BLUE], monitor: ['monitor', INK], shapes: ['shapes', GREEN], pip: ['pip', TEAL], pen: ['pen', AMBER], film: ['film', INK], music: ['music', PINK], presentation: ['board', ORANGE], layers: ['layers', VIOLET],
};
export const isNamed = (name: string | undefined): name is string => name !== undefined && Object.hasOwn(NAMED, name);

/* what has no picture of its own, by what it is; a thing of the library or a character, by what sort of one */
const KINDS: Readonly<Record<string, readonly [Mark, string]>> = {
  film: ['film', INK], project: ['film', SLATE], music: ['music', PINK], sound: ['beat', ORANGE], sticker: ['face', AMBER], voice: ['voice', GREEN],
  person: ['people', INDIGO], object: ['shapes', INDIGO], place: ['house', INDIGO], folder: ['folder', SKY], link: ['globe', BLUE], words: ['quote', VIOLET],
};

/** The colour a skill of OpenFilm's own goes by, for what stands in its cover's place (ThingCover). */
export const tintOf = (id: string): string => { const [, colour] = of(id); return colour === WHITE || colour === INK ? '#7f8aa0' : colour; };

export const SceneIcon = ({ id, size }: { id: string; size: number }) => <Drawn icon={of(id)} id={id} size={size} />;
/** `name`: one a skill may name (isNamed). */
export const NamedIcon = ({ name, size }: { name: string; size: number }) => <Drawn icon={NAMED[name] ?? ['film', INK]} id={name} size={size} />;

/* the colour of one of many that bring none, a site, a voice: always the same one */
const COLOURS = [BLUE, TEAL, VIOLET, ORANGE, PINK, GREEN, INDIGO, SLATE] as const;
const numberOf = (id: string): number => [...id].reduce((sum, c) => (Math.imul(sum, 31) + c.charCodeAt(0)) >>> 0, 7);
const colourOf = (id: string): string => COLOURS[numberOf(id) % COLOURS.length]!;

/** What is heard, as it would be seen: five bars, as high as its id has it, so that no two beside each other are the same. */
function waveOf(id: string): string {
  const n = numberOf(id), high = [0, 1, 2, 3, 4].map((i) => 7 + ((n >>> (i * 5)) % 8) * 2.4 + (i === 2 ? 5 : 0));
  return high.map((h, i) => `<path class="${i % 4 ? 's' : 't'}" d="M${11.6 + i * 6.2} ${24 - h / 2}v${h}" stroke-width="3.9"/>`).join('');
}
const HEARD: ReadonlySet<string> = new Set(['voice', 'sound']);

/** `of`: which one it is, for a kind of which there are many. */
export function KindIcon({ kind, sort, of: id = '', size }: { kind: KeptKind; sort?: string | undefined; of?: string; size: number }) {
  const what = sort && KINDS[sort] ? sort : kind;
  return <Drawn icon={KINDS[what] ?? ['film', INK]} id={what} size={size} {...(HEARD.has(what) && id ? { drawn: waveOf(id), colour: colourOf(id) } : {})} />;
}

/**
 * One people look for ideas on has its mark here (sites.ts). Another has its own icon, as it gives it to a phone's home
 * screen, else the small one of its tab on a plain tile, else the letter its name begins with. It is asked of the site
 * itself and of nobody else.
 */
export function LinkIcon({ address, name, size }: { address: string; name: string; size: number }) {
  const [small, setSmall] = React.useState<'coming' | 'here' | 'none'>('coming');
  const { origin, hostname } = React.useMemo(() => { try { return new URL(address); } catch { return { origin: '', hostname: address }; } }, [address]);
  const letter = <span className={styles.ours} aria-hidden style={{ width: size, height: size, '--ground': colourOf(hostname) } as React.CSSProperties}><b style={{ fontSize: size * 0.46 }}>{[...name][0]?.toLocaleUpperCase()}</b></span>;
  const known = siteAt(hostname);
  if (known) return <span className={styles.ours} aria-hidden data-site={known.logo} style={{ width: size, height: size, '--ground': known.colour } as React.CSSProperties}><u><SocialLogo platform={known.logo} size={Math.round(size * 0.52)} /></u></span>;
  if (!origin) return letter;
  return (
    <AppIcon src={`${origin}/apple-touch-icon.png`} kind="skill" size={size} instead={small === 'none' ? letter : (
      <span className={styles.ours} aria-hidden data-white="" style={{ width: size, height: size, '--ground': WHITE } as React.CSSProperties}>
        <img src={`${origin}/favicon.ico`} alt="" draggable={false} style={{ width: '56%', height: '56%', objectFit: 'contain', visibility: small === 'here' ? undefined : 'hidden' }} onLoad={({ currentTarget }) => setSmall(currentTarget.naturalWidth > 1 ? 'here' : 'none')} onError={() => setSmall('none')} />
      </span>
    )} />
  );
}

function Drawn({ icon: [mark, usual], id, size, drawn, colour = usual }: { icon: readonly [Mark, string]; id: string; size: number; drawn?: string; colour?: string }) {
  return (
    <span className={styles.ours} aria-hidden data-scene-icon={id} data-white={colour === WHITE || undefined} style={{ width: size, height: size, '--ground': colour } as React.CSSProperties}>
      <svg viewBox="0 0 48 48" dangerouslySetInnerHTML={{ __html: drawn ?? MARKS[mark] }} />
    </span>
  );
}
