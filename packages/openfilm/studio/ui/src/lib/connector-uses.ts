/**
 * What a service one connects is for, as someone making a film looks for it: somewhere to find pictures and sound,
 * somewhere the script and the talk about it are, another program to make things in, somewhere the film goes to. With
 * each, in a word or three, what one has of it (`connectorUses` in the dictionaries). The order is the one they are
 * shown in; those people in China use are first there, and last elsewhere.
 *
 * Pure, so `node --test` runs it. connector-uses.test.ts says which connector is missing here.
 */
export const PURPOSES = ['find', 'read', 'make', 'send'] as const;
export type Purpose = typeof PURPOSES[number];

const TABLE: Readonly<Record<Purpose, string>> = {
  find: `
    dropbox file · box file · unsplash photo · shutterstock video picture music · storyblocks video music sound
    epidemic-sound music sound · coverr video · vecteezy picture video · depositphotos photo video music · icons8 icon
    brandfetch logo · mapbox map · frontify brand · cloudinary picture video · egnyte file
    baidu-netdisk file* · aigei sound music* · huaban moodboard* · qiantu picture*`,
  read: `
    notion doc · airtable sheet · granola meeting · evernote note · craft doc note · readwise quote · otter meeting
    fireflies meeting · fathom meeting · read-ai meeting · tldv meeting · plaud recording · tactiq meeting · krisp meeting
    circleback meeting · fellow meeting · grain meeting · wispr-flow note · deepl translate · vidiq topic number
    one-of-ten topic · lark doc chat · trello task · asana task · clickup task doc · monday task · linear task
    basecamp task chat · atlassian doc task · todoist task · wrike task · smartsheet sheet · fibery sheet
    fastmail mail · typeform form · jotform form · tally form · github code · hugging-face model
    zapier many · make many · composio many · computer desktop
    feishu doc chat* · tencent-docs doc sheet* · tencent-meeting meeting* · wecom file chat* · flomo note* · flowus doc*`,
  make: `
    figma design · canva cover · adobe retouch cover · blender three · unreal-engine three motion · unity three motion
    houdini three motion · godot three motion · davinci-resolve grade · after-effects motion · premiere-pro cut · capcut cut · descript cut
    lottiefiles motion · spline three · miro whiteboard board · boords board · heygen presenter · opusclip short
    submagic caption short · kapwing cut caption · veed presenter · kling video-ai · dreamina video-ai picture-ai
    magnific picture-ai · loudly music-ai · sync-so lips · cleanvoice voice · happyscribe transcript
    scriptivox transcript · riverside cut · eddie-ai cut · cardboard cut · invideo cut · picsart cut · tella screen
    videodb short · gamma slides · beautiful-ai slides · brightdeck slides · flourish chart · excalidraw diagram
    whimsical diagram · lucid diagram · mermaid diagram · tldraw whiteboard · eraser diagram · moda design motion
    orshot cover · stewdio motion · subframe interface · sketchup three
    jianying cut* · canva-cn cover* · jimeng video-ai picture-ai* · libtv video-ai picture-ai board* · keling video-ai*
    gaoding cover* · mastergo design* · pixso design*`,
  send: `
    frameio review · vimeo host · wetransfer send · buffer post · metricool post number · filestage review
    typefully post · upload-post post · zernio post number · bundle-social post · windsor-ai post number · restream live
    livestorm live · wistia host number · mux host number · brightcove host number · files-com send · bitly link
    mailchimp letter · beehiiv letter · kit letter · brevo letter · klaviyo letter · mailerlite letter
    wordpress site · webflow site · framer site · wix site · shopify shop · kajabi course
    weibo post* · iqiyihao post number*`,
};

interface Known { use: Purpose; gives: readonly string[]; at: number; china: boolean }
const KNOWN: ReadonlyMap<string, Known> = new Map(PURPOSES.flatMap((use) => TABLE[use].split(/·|\n/).map((one) => one.trim()).filter(Boolean).map((one, at): [string, Known] => {
  const [id = '', ...gives] = one.replace(/\*$/, '').split(' ');
  return [id, { use, gives, at, china: one.endsWith('*') }];
})));

/** Every one there is a word for. */
export const usedConnectors = (): ReadonlySet<string> => new Set(KNOWN.keys());
/** What one has of it, by the words' names; none for a service nobody described. */
export const givesOf = (id: string): readonly string[] => KNOWN.get(id)?.gives ?? [];

/* one that is not in the list (somebody else's, or one's own by its address) by what it says it helps make */
const BY_CATEGORY: Readonly<Record<string, Purpose>> = { material: 'find', sound: 'find', picture: 'make', edit: 'make' };
export const purposeOf = (id: string, category?: string): Purpose => KNOWN.get(id)?.use ?? BY_CATEGORY[category ?? ''] ?? 'read';

/** In the order someone who reads `lang` would look for them. */
export function inOrderOfUse<T extends { id: string }>(connectors: readonly T[], lang: string): T[] {
  const home = lang.startsWith('zh');
  const rank = ({ id }: T): number => {
    const known = KNOWN.get(id);
    return known ? known.at + (known.china === home ? 0 : 1000) : 5000;
  };
  return connectors.map((one, i) => ({ one, i, at: rank(one) })).sort((a, b) => a.at - b.at || a.i - b.i).map(({ one }) => one);
}
