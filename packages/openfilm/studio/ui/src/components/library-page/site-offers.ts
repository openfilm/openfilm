/**
 * The websites offered in 社区, by what one goes to them for: ideas, graphics, film, drawing, photographs, the web, 3D,
 * art. China's own come where they belong for whoever reads Chinese, and only for them.
 */
import type { Website } from '@/lib/library-places';
import type { SpaceWord } from '@/i18n/library-files';

type Offer = Website & { zh?: true };
const at = (host: string, name: string): Offer => ({ url: `https://${host}/`, name });
const zh = (host: string, name: string): Offer => ({ ...at(host, name), zh: true });

const PINTEREST = at('www.pinterest.com', 'Pinterest');
const BEHANCE = at('www.behance.net', 'Behance');
const ARTSTATION = at('www.artstation.com', 'ArtStation');
const VIMEO = at('vimeo.com', 'Vimeo');
const YOUTUBE = at('www.youtube.com', 'YouTube');
const INSTAGRAM = at('www.instagram.com', 'Instagram');
export const UNSPLASH = at('unsplash.com', 'Unsplash');
const PEXELS = at('www.pexels.com', 'Pexels');
const HUABAN = zh('huaban.com', '花瓣');
const REDNOTE = zh('www.xiaohongshu.com', '小红书');
const ZCOOL = zh('www.zcool.com.cn', '站酷');
const XINPIANCHANG = zh('www.xinpianchang.com', '新片场');
const BILIBILI = zh('www.bilibili.com', '哔哩哔哩');

const GROUPS: readonly { name: SpaceWord; sites: readonly Offer[] }[] = [
  { name: 'siteIdeas', sites: [HUABAN, PINTEREST, REDNOTE, at('savee.com', 'Savee'), at('www.cosmos.so', 'Cosmos'), at('www.are.na', 'Are.na'), at('www.designspiration.com', 'Designspiration'), zh('www.duitang.com', '堆糖'), zh('www.lofter.com', 'LOFTER'), INSTAGRAM] },
  { name: 'siteGraphic', sites: [ZCOOL, BEHANCE, zh('www.gtn9.com', '古田路9号'), zh('www.uisdc.com', '优设'), at('dribbble.com', 'Dribbble'), zh('www.digitaling.com', '数英'), zh('www.topys.cn', 'TOPYS'), at('www.underconsideration.com/brandnew', 'Brand New'), at('fontsinuse.com', 'Fonts In Use'), at('thedieline.com', 'Dieline'), at('www.itsnicethat.com', 'It’s Nice That')] },
  { name: 'siteFilm', sites: [XINPIANCHANG, BILIBILI, VIMEO, YOUTUBE, at('shotdeck.com', 'ShotDeck'), at('film-grab.com', 'FILMGRAB'), at('frameset.app', 'Frameset'), at('eyecannndy.com', 'Eyecandy'), zh('movie.douban.com', '豆瓣电影'), at('screenmusings.org', 'Screenmusings'), at('www.moviestillsdb.com', 'MovieStillsDB'), at('www.artofthetitle.com', 'Art of the Title'), at('motionographer.com', 'Motionographer'), at('www.stashmedia.tv', 'STASH'), at('directorslibrary.com', 'Directors’ Library')] },
  { name: 'siteDrawing', sites: [ARTSTATION, at('www.pixiv.net', 'pixiv'), zh('huashijie.art', '画世界'), zh('www.mihuashi.com', '米画师'), at('www.deviantart.com', 'DeviantArt'), at('characterdesignreferences.com', 'Character Design'), at('www.therookies.co', 'The Rookies')] },
  { name: 'sitePhoto', sites: [at('500px.com', '500px'), zh('500px.com.cn', '500px 中国'), zh('tuchong.com', '图虫'), at('www.flickr.com', 'Flickr'), at('1x.com', '1x'), UNSPLASH, PEXELS] },
  { name: 'siteWeb', sites: [at('www.awwwards.com', 'Awwwards'), at('mobbin.com', 'Mobbin'), at('www.siteinspire.com', 'Siteinspire'), at('land-book.com', 'Land-book'), at('www.lapa.ninja', 'Lapa Ninja'), at('minimal.gallery', 'Minimal Gallery'), at('recent.design', 'Recent')] },
  { name: 'siteSolid', sites: [at('sketchfab.com', 'Sketchfab'), at('polyhaven.com', 'Poly Haven'), at('www.textures.com', 'Textures.com'), zh('www.cgmodel.com', 'CG模型网'), at('www.cgtrader.com', 'CGTrader'), at('kitbash3d.com', 'KitBash3D')] },
  { name: 'siteArt', sites: [at('artsandculture.google.com', 'Google Arts'), at('www.wikiart.org', 'WikiArt'), at('www.archdaily.com', 'ArchDaily'), zh('www.gooood.cn', '谷德设计网'), zh('www.archiposition.com', '有方')] },
];

/** Those one begins with, until one's own are chosen. */
const FIRST = { china: [HUABAN, PINTEREST, REDNOTE, ZCOOL, BEHANCE, XINPIANCHANG, BILIBILI, VIMEO], elsewhere: [PINTEREST, BEHANCE, ARTSTATION, VIMEO, YOUTUBE, INSTAGRAM, UNSPLASH, PEXELS] };
const plain = ({ url, name }: Offer): Website => ({ url, name });
const FOR = {
  china: { first: FIRST.china.map(plain), groups: GROUPS.map(({ name, sites }) => ({ name, sites: sites.map(plain) })) },
  elsewhere: { first: FIRST.elsewhere.map(plain), groups: GROUPS.map(({ name, sites }) => ({ name, sites: sites.filter((one) => !one.zh).map(plain) })) },
};
export const offeredFor = (lang: string) => FOR[lang === 'zh-CN' ? 'china' : 'elsewhere'];
