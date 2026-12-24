/**
 * What stands first in each part of 音乐 and 音效. There are over a thousand songs and close to six thousand sounds, and
 * most who come look at the first row and choose from it; so that row is chosen by hand and not left to the order the
 * catalogue was filled in, which began every part of the sounds with one more whoosh. In it is one of each thing people
 * come to the part for (a door, steps, a page, coffee), each name says what is heard, a song is long enough for a whole
 * clip, and no two songs on the page have the same cover (many in the catalogue share one).
 *
 * All are OpenFilm's own, which everyone has. By their ids in the catalogue; one it no longer has is passed over, and what
 * comes after them is ordered by itself (lib/library-parts `shelved`).
 */
type Firsts = Readonly<Record<string, readonly string[]>>;

const ids = (cat: string, names: string): string[] => names.trim().split(/\s+/).map((name) => `${cat}/${name}`);

const SONGS: Firsts = {
  warm: ids('music', 'garden-serenade-piano-strings-5533fa americana-road-trip-357eee morning-cafe-guitar-1fef7d music-box-morning-lake-57c52f forest-morning-guitar-fec680 sunrise-folk-guitar-f016e7'),
  light: ids('music', 'bubblegum-funk-pop-e4106e sunny-indie-groove-a6927a bouncy-toy-funk-8b86ab clockwork-pizzicato-pulse-765cbb interlocking-marimba-rush-e1e9c9 energetic-hip-hop-beat-ec19d9'),
  calm: ids('music', 'airy-seaside-ambience-7ba5bb deep-ocean-drone-94f898 celestial-river-strings-863fd8 desert-mirage-ambient-9ebf63 floating-ambient-textures-84fba9 hushed-solo-cello-67696f'),
  emotional: ids('music', 'morning-light-piano-ac09ad snowy-nocturne-piano-75ad3a solo-cello-melody-eb4766 lighthouse-piano-motif-a05521 tender-solo-piano-60b18d nostalgic-home-movie-duet-0605bd'),
  lofi: ids('music', 'late-night-jazz-radio-996439 lo-fi-jazz-cafe-962961 rainy-night-lo-fi-66e8e7 morning-jazz-trio-38347e tired-city-night-lo-fi-de0961 classroom-lo-fi-piano-1bc34f'),
  film: ids('music', 'radiant-orchestral-lotus-bloom-302fda volcanic-eruption-score-f37da9 epic-stadium-night-aaa8f1 silk-road-night-suite-f1b34f layered-world-percussion-4b04d9 distant-battle-omen-dbdb86'),
  tense: ids('music', 'gaslit-street-unease-651f8f detective-chamber-curiosity-7c754d jazz-noir-tension-634baf racing-telemetry-tension-32bc10 ticking-countdown-tension-2df140 urban-pressure-build-050ff2'),
  business: ids('music', 'continuous-study-room-bed-c64671 machine-learning-pulse-ca8acf 1950s-office-typewriter-8f5cf8 science-debate-synth-bed-a867a0 archival-clock-pulse-underscore-6ab491 vintage-archival-documentary-piano-2f1696'),
  electronic: ids('music', 'gym-training-beat-4ac8bf electric-car-techno-trailer-fca5ff pixel-arcade-adventure-c774e9 light-electronic-pulse-257a3d urban-transit-pulse-99cd01 midnight-four-on-floor-beat-04e659'),
  chinese: ids('music', 'erhu-and-guitar-morning-e36767 craftsman-patience-pipa-0b2705 guqin-and-xiao-flute-415ebf guzheng-and-xiao-rising-ae2b7c taiko-and-guqin-pulse-5a4e54'),
  opening: ids('music', 'triumphant-pop-finale-cd6ddf slow-burn-product-opener-3b34c2 solo-cello-unfinished-ending-1c0ea1 tender-strings-finale-aec7a1 tender-daylight-finale-cc7f82 premium-hopeful-resolve-60b9a7'),
};

const SOUNDS: Firsts = {
  transition: ids('sound', 'whoosh whoosh-low riser swish soft-rewind-whoosh-32db66 thin-page-flip-whoosh-15faaa reverse-cymbal-swell-9fc40a triple-whoosh-swipes-d47c76 warm-light-riser-5d8743'),
  hit: ids('sound', 'boom taiko-drum-hit-847e82 hit heartbeat-2 kick 808-bass-drop-hit-c2769f chinese-gong-strike-809ac1 drop-2 distant-explosion-rumble-0d81c0'),
  cue: ids('sound', 'notify shutter typing success-chime-3f33a5 click-2 ding tick retro-error-ding-721a44 buzz pop'),
  life: ids('sound', 'knocks-on-doors-2edbd4 footsteps-on-cobbles-d4f8f9 soft-page-turn-154085 warm-coffee-pour-7a7d86 coins-into-glass-jar-27919b glass-set-on-table-c043c7 muffled-door-close-bbaf54 pot-simmering-boil-312f2d'),
  nature: ids('sound', 'rain deep-rolling-thunder-3b9703 calm-open-sea-waves-8bcef9 dawn-bird-chorus-7145fb wind crackling-wood-fire-69acaa gentle-stream-ripple-e31416 dry-leaves-gust-3b3e40'),
  place: ids('sound', 'busy-city-traffic-b2fffc theater-applause-and-cheers-b17229 quiet-night-cafe-room-7f86a6 morning-market-murmur-6900c0 subway-train-arriving-43f16d airplane-cabin-hum-3c2957 classroom-murmur-bed-7704ff summer-night-crickets-5ceb8a'),
  fun: ids('sound', 'cartoon-spring-boing-47fbe2 record-scratch-pop-556604 cartoon-footsteps-accelerating-ce6d12 rising-slide-whistle-a96cc3 8-bit-coin-blip-310f34 cheeky-drum-rimshot-c6ac85 cartoon-noodle-slurp-1de450 8-bit-life-lost-aed080'),
};

export const FIRST: Readonly<Partial<Record<string, Firsts>>> = { music: SONGS, sound: SOUNDS };
