/**
 * The stickers whose tags do not say where one looks for them, by name and by the part of the page they belong to
 * (library-parts): most of the emoji are tagged with what they are and with nothing wider (`badger`, `pretzel`).
 */
export const STICKER_NAMES = {
  face: 'exploding-head head-shaking-horizontally head-shaking-vertically biting-lip laughing',
  hand: `
    flexed-biceps index-pointing-at-the-viewer left-facing-fist right-facing-fist palms-up-together nail-polish
    thumbs-up-2`,
  mark: `
    anger-symbol collision hundred-points eye-in-speech-bubble left-speech-bubble right-anger-bubble speech-balloon
    thought-balloon sweat-droplets zzz warning comic-burst speed-ring question-2 surprise-marks discount
    shape-rectangle shape-ellipse shape-polygon shape-star shape-solid`,
  party: 'kiss-mark trophy crown firecracker wedding gem-stone ring heart-2 star-2',
  food: `
    blueberries bread broccoli bubble-tea burrito butter cheese-wedge chopsticks coconut cup-with-straw cut-of-meat
    dumpling ear-of-corn falafel flatbread fondue fork-and-knife fork-and-knife-with-plate fortune-cookie
    french-fries fried-shrimp garlic ginger-root hamburger jar leafy-green lobster meat-on-bone mushroom oden onion
    oyster pie pizza popcorn poultry-leg pretzel salt sandwich spaghetti spoon steaming-bowl sushi taco tamale
    tumbler-glass happy-coffee`,
  animal: `
    badger bat beaver bison boar camel chipmunk cow cricket crocodile deer dodo dolphin dragon elephant empty-nest
    flamingo fly giraffe gorilla hedgehog hippopotamus jellyfish kangaroo leopard lizard llama lobster mammoth
    microbe mosquito mouse nest-with-eggs octopus orangutan otter paw-prints pig rabbit raccoon rat rhinoceros
    sauropod seal skunk sloth snail spider-web spiral-shell t-rex tiger turtle two-hump-camel whale worm zebra
    phoenix-bird`,
  nature: `
    coral comet cyclone desert desert-island foggy high-voltage milky-way mushroom national-park rainbow
    ringed-planet rock seedling wood`,
  people: `
    artist astronaut bone boy brain bust-in-silhouette busts-in-silhouette child cook detective ear eye
    factory-worker farmer firefighter foot guard judge leg lungs mechanic mx-claus ninja nose office-worker
    people-hugging pilot police-officer prince scientist student teacher technologist tongue tooth man-merpeople
    man-with-bunny-ears man-wrestling person-elf person-fairy person-genie person-merpeople person-superhero
    person-supervillain person-with-bunny-ears person-wrestling woman-merpeople woman-with-bunny-ears
    woman-wrestling`,
  travel: `
    auto-rickshaw baggage-claim beach-with-umbrella bridge-at-night camping castle cityscape cityscape-at-dusk
    compass construction convenience-store customs department-store desert-island flying-saucer fountain fuel-pump
    hindu-temple houses kick-scooter left-luggage map-of-japan metro motor-scooter motorway national-park
    oncoming-taxi parachute passenger-ship passport-control post-office ring-buoy rocket satellite stadium
    statue-of-liberty tent tokyo-tower tram wheel world-map`,
  thing: `
    abacus adhesive-bandage admission-tickets artist-palette axe backpack bar-chart barber-pole basket bathtub
    battery bell bell-with-slash billed-cap bomb brick briefcase briefs broken-chain bubbles bucket calendar chains
    chair chart-decreasing chart-increasing cigarette clipboard coat coffin crayon crossed-swords crown crutch
    dagger diya-lamp dna door drop-of-blood electric-plug envelope fax-machine file-cabinet file-folder
    fire-extinguisher flat-shoe framed-picture funeral-urn gem-stone goggles hair-pick headphone headstone
    hiking-boot hole hook hourglass-done hourglass-not-done jar knot label ladder ledger link linked-paperclips
    lipstick locked long-drum lotion-bottle loudspeaker low-battery magnet megaphone memo microphone military-helmet
    mirror mouse-trap muted-speaker nazar-amulet newspaper notebook oil-drum one-piece-swimsuit open-file-folder
    page-facing-up page-with-curl pager paintbrush paperclip pencil petri-dish plunger postal-horn pushpin radio
    razor receipt ring roll-of-paper rolled-up-newspaper round-pushpin safety-pin safety-vest satellite-antenna
    scarf scroll seat sewing-needle shield shopping-cart shorts soap socks speaker-high-volume speaker-low-volume
    speaker-medium-volume spiral-calendar spiral-notepad sponge straight-ruler sunglasses syringe tear-off-calendar
    television test-tube thong-sandal thread ticket toilet toothbrush triangular-ruler videocassette wastebasket
    window music-notes`,
  play: `
    ballet-shoes boomerang boxing-glove carousel-horse chess-pawn circus-tent diving-mask ferris-wheel flag-in-hole
    flying-disc goal-net ice-skate kite martial-arts-uniform nesting-dolls performing-arts playground-slide
    puzzle-piece roller-coaster roller-skate skateboard sled stadium trophy yo-yo`,
  sign: `
    children-crossing circled-m copyright curly-loop double-curly-loop eight-spoked-asterisk fleur-de-lis infinity
    information name-badge no-entry no-littering no-one-under-eighteen no-pedestrians no-smoking prohibited
    registered restroom warning wavy-dash`,
} as const;
