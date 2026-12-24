/**
 * The emoji people reach for, the most used first: what a page of fifteen hundred begins with, in place of the alphabet
 * (which begins with an alien). By their names in the library (`emoji-red-heart`); the rest follow as they come.
 */
const LOVED = `face-with-tears-of-joy red-heart rolling-on-the-floor-laughing thumbs-up loudly-crying-face folded-hands
face-blowing-a-kiss smiling-face-with-hearts smiling-face-with-heart-eyes smiling-face-with-smiling-eyes party-popper
beaming-face-with-smiling-eyes two-hearts pleading-face grinning-face-with-sweat fire smiling-face clapping-hands
face-with-rolling-eyes grinning-squinting-face hugging-face winking-face birthday-cake
thinking-face ok-hand flushed-face partying-face smiling-face-with-sunglasses purple-heart pensive-face flexed-biceps
sparkles sparkling-heart eyes face-savoring-food smirking-face crying-face growing-heart weary-face hundred-points rose
revolving-hearts balloon blue-heart grinning-face-with-big-eyes pouting-face bouquet winking-face-with-tongue
see-no-evil-monkey crossed-fingers grinning-face-with-smiling-eyes drooling-face raising-hands zany-face heart-exclamation
grinning-face kiss-mark skull broken-heart relieved-face beating-heart star-struck upside-down-face grimacing-face
face-screaming-in-fear sleeping-face face-with-hand-over-mouth neutral-face sun-with-face unamused-face
smiling-face-with-tear exploding-head cherry-blossom smiling-face-with-horns musical-notes victory-hand confetti-ball
hot-face disappointed-face green-heart sun black-heart money-bag kissing-face-with-closed-eyes crown wrapped-gift collision
waving-hand index-pointing-up heart-hands handshake sign-of-the-horns call-me-hand love-you-gesture vulcan-salute oncoming-fist
backhand-index-pointing-down backhand-index-pointing-right backhand-index-pointing-left backhand-index-pointing-up
star glowing-star high-voltage rainbow snowflake sunflower tulip four-leaf-clover umbrella-with-rain-drops full-moon crescent-moon cloud
cat-face dog-face panda rabbit-face bear fox hatching-chick penguin butterfly pig-face tiger-face lion unicorn frog koala
hot-beverage beer-mug clinking-beer-mugs cooking pizza hamburger ice-cream shortcake strawberry watermelon red-apple peach avocado french-fries bubble-tea doughnut
airplane automobile rocket camera movie-camera clapper-board mobile-phone laptop light-bulb shopping-bags books headphone microphone trophy soccer-ball basketball
check-mark-button cross-mark warning red-question-mark red-exclamation-mark right-arrow down-arrow`.split(/\s+/);
const PLACE = new Map(LOVED.map((name, i) => [`sticker/emoji-${name}`, i]));

/** Where a sticker stands: what was drawn for films first, then the emoji people use, then the others. */
export function stickerPlace({ cid = '', group }: { cid?: string | undefined; group: string }): number {
  if (!group.includes('emoji')) return cid.startsWith('sticker/shape-') ? 0.5 : 0;
  const place = PLACE.get(cid);
  /* the same figure facing the other way, last: it is found by its name */
  return place === undefined ? (/-facing-right$/.test(cid) ? 3 : 2) : 1 + place / LOVED.length;
}
