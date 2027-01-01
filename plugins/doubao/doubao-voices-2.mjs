// @ts-check
/**
 * The TTS 3.0 voice that speaks for a voice of Doubao TTS 2.0, which OpenFilm no longer runs (2026-12-29). Films, boards
 * and the desktop apps before it still name 2.0's 473 stock voices, and TTS 3.0 refuses their ids. Every target here was
 * asked of TTS 3.0 that day and spoke; an id it does not have answers 403.
 *
 * 2.0's `<language>_<gender>_<name>_uranus_bigtts` is the same person as 3.0's `multi_<gender>_<name>_v3_uranus_bigtts`,
 * for all but a few (Doubao's public list, voice-list-3-0-1, names 67 of them; the others answer all the same). Its
 * characters (`ICL_uranus_…_tob`) have no voice in 3.0: the nearest of the same gender and manner speaks for each.
 */

/** The same person, under another name in TTS 3.0. @type {Readonly<Record<string, string>>} */
const RENAMED = {
  ICL_uranus_zh_female_kefuwanjun_tob: 'female_jietingkefu_wanjun',
  ICL_uranus_zh_female_yingxiaokefu_v2_tob: 'female_yingxiaokefu_xiaonan',
  ICL_uranus_zh_female_kefunvshengwenhecuishou_tob: 'female_wenroucuishou_lingling',
  ICL_uranus_zh_female_kefuhuoliyingxiao_v1_tob: 'female_huoliyingxiao_nv',
  'tl_male_jonathan-palad_uranus_bigtts': 'male_jonathan_palad',
};

/** 2.0's characters by the TTS 3.0 voice nearest to them: `ICL_uranus_<language>_<gender>_<name>_tob`. */
const CHARACTERS = /** @type {const} */ ([
  ['male_taocheng', 'zh', 'cuishoutixing_dongbei zhuanyefuwu_xiaodai chenwenmingzai yangyang'],
  ['male_joker', 'en', 'alastor chucky clown_man'],
  ['male_godfather', 'en', 'big_boogie'],
  ['male_valentino', 'en', 'cartoon_chef'],
  ['female_zendaya_p1', 'en', 'charlie'],
  ['male_tim', 'en', 'ethan'],
  ['male_father-christmas', 'en', 'frosty_man'],
  ['male_evil-guy-oxley', 'en', 'jigsaw the_grinch'],
  ['male_simba_p1', 'en', 'kevin_mccallister'],
  ['male_jamie', 'en', 'noah'],
  ['male_kevin', 'en', 'xavier'],
  ['male_m208', 'en', 'zayne'],
  ['male_kailangxuezhang', 'zh', 'bujiqingnian xuebatongzhuo xuebanantongzhuo kailangqingkuai kailangqingnian satuoqingnian '
    + 'huoliqingnian huoposhuanglang huoponanyou xiaosasuixing shuanglangxiaoyang shuanglangshaonian'],
  ['male_kailangdidi', 'zh', 'zhongerqingnian naiqixiaosheng mengdongqingnian sajiaonanyou sajiaonansheng sajiaonianren '
    + 'jilingxiaohuo bingjiaodidi bingjiaobailian chunzhenxuedi lvchaxiaoge cujingnanyou cujingnansheng '
    + 'qingsexiaosheng qingseqingnian'],
  ['female_linjianvhai', 'zh', 'guaiqiaokeer qingxinshaonv bingruoshaonv chunchenvsheng chunzhenshaonv tiexinguimi'],
  ['male_yangguangqingnian', 'zh', 'qinqiexiaozhuo qinqieqingnian yuanqishaonian qingxinmumu qingxinbobo rexueshaonian shuaizhenxiaohuo '
    + 'zhishuaiqingnian zixinqingnian yangguangyangyang'],
  ['male_qingcang', 'zh', 'zhangjianxiake'],
  ['male_youyoujunzi', 'zh', 'zhangjianjunzi yourougongzi youroubangzhu junyigongzi ruyagongzi ruyajunzi ruyacaijun neiliancaijun '
    + 'chanruoshaoye xiaohouye qingyisugan wenrouneilian bingruogongzi pianpiangongzi lanyincaohunshi'],
  ['male_cixingjieshuonan', 'zh', 'dichenqianquan zhenbiandiyu cixingnansang chunhoudiyin'],
  ['male_gaolengchenwen', 'zh', 'diyinchenyu lengjunshangsi lengjungaozhi lengdanshuli lengmoxiongzhang lengmonanyou '
    + 'lenglianxiongzhang lenglianxueba lengkugege guzhibingjiao guaogongzi gugaogongzi guayanxiaoge '
    + 'jijiazhineng chenwenyouya qinglengjingui bingjiaogege bingjiaonanyou fuheigongzi menyoupingxiaoge '
    + 'anrenqinzhu'],
  ['female_zhishuaiyingzi', 'zh', 'jiaxiaozi'],
  ['male_aojiaobazong', 'zh', 'aojiaogongzi aojiaojingying aomanshaoye aomanqingnian aoqilingren ruyazongcai lengaozongcai '
    + 'lingyunqingnian xiaozhangxiaoge chengshuzongcai shenchenzongcai jingyingqingnian zifuqingnian '
    + 'badaoshaoye badaozongcai gaolengzongcai'],
  ['female_meilinvyou', 'zh', 'aojiaonvyou wumeikeren xingganmeihuo'],
  ['female_gaolengyujie', 'zh', 'aomanjiaosheng kefuyanlicuishou_v1 wumeiyujie xingganyujie chengshujiejie qinglenggaoya '
    + 'bingjiaojiejie xiemeinvwang xiemeiyujie'],
  ['female_tianmeitaozi', 'zh', 'yuanqitianmei jiaohannvwang qingtiantaotao qingtianmeimei tianmeijiaoqiao tianmeixiaoju '
    + 'tianmeixiaoyu tianmeihuopo'],
  ['female_roumeinvyou', 'zh', 'chuliannvyou wenroubaiyueguang tiexinnvyou'],
  ['female_sajiaoxuemei', 'zh', 'keainvsheng jiaoruoluoli bingjiaomengmei tiexinmeimei ruanmengtuanzi ruanmengtangtang'],
  ['male_baqiqingshu', 'zh', 'paoxiaoxiaoge huzishushu'],
  ['female_popo', 'zh', 'heainainai'],
  ['male_shaonianzixin', 'zh', 'tiancaitongzhuo shaonianjiangjun ganjingshaonian yiqishaonian qingshuangshaonian wennuanshaonian '
    + 'wenshunshaonian bingjiaoshaonian bingruoshaonian fengfashaonian'],
  ['female_zhixingnv', 'zh', 'guwenzhuanhua_4vo_v1 chengshuwenrou cuishouxieshang qingxixiaoxue lixingyuanzi zhixingwenwan'],
  ['male_yuanboxiaoshu', 'zh', 'youmoshushu youmodaye younidashu'],
  ['female_kefunvsheng', 'zh', 'kaixinxiaohong kailangtingting nuanxinqianqian lingdongxinxin reqingaina xiuliqianqian'],
  ['male_xionger', 'zh', 'hanhoudunshi'],
  ['male_ruyaqingnian', 'zh', 'siwenqingnian zhengzhiqingnian qinglangwenrun wenrunxuezhe'],
  ['male_wenrouxiaoge', 'zh', 'nuanxintitie wenrouxuezhang wenrounanyou wenrounantongzhuo tianxinanyou nianrennanyou tiexinnanyou'],
  ['female_tiexinnvsheng', 'zh', 'nuanxinxuejie zhixinjiejie'],
  ['female_wenrouxiaoya', 'zh', 'rouguhunshi wenwanshanshan wenrounvshen wenrouwenya jinglingxiangdao qingyingduoduo'],
  ['female_mengyatou', 'zh', 'huopodiaoman huoponvhai tiaopigongzhu'],
  ['male_xuanyijieshuo', 'zh', 'shenmifashi guiyishenmi'],
  ['female_wenroumama', 'zh', 'linjuayi'],
  ['male_michael', 'en', 'michael'],
]);

/** The others TTS 3.0 has no voice of, by the nearest; the podcast model's own voices, asked to speak alone, too. @type {Readonly<Record<string, string>>} */
const OTHERS = {
  zh_male_liufei_uranus_bigtts: 'male_taocheng',
  zh_male_liufei_v2_saturn_bigtts: 'male_taocheng',
  zh_male_xiaolei_v2_saturn_bigtts: 'male_taocheng',
  it_male_enzo2_uranus_bigtts: 'male_enzo',
  vi_female_f01507b_uranus_bigtts: 'female_linh',
  zh_female_mizaitongxue_v2_saturn_bigtts: 'female_mizai',
  zh_male_dayixiansheng_v2_saturn_bigtts: 'male_dayi',
};

const NEAREST = new Map([
  ...Object.entries(OTHERS),
  ...CHARACTERS.flatMap(([to, language, names]) => names.split(' ').map((name) =>
    /** @type {[string, string]} */ ([`ICL_uranus_${language}_${to.split('_')[0]}_${name}_tob`, to]))),
]);

/** Whether a voice is one of TTS 3.0's: `multi_<gender>_<name>_v3_<series>_bigtts` (its voice list, voice-list-3-0-1). */
export const isTts3Voice = (/** @type {string} */ voice) => /^multi_[\w-]+_v3_[a-z]+_bigtts$/.test(voice);

/**
 * The TTS 3.0 voice that speaks for `voice`: itself when it is one, or no stock voice known here (a cloned one, `S_…`:
 * Doubao says whether TTS 3.0 has it). `same`: the same person; false: the nearest one.
 * @param {string} voice @returns {{ id: string, same: boolean }}
 */
export function tts3VoiceFor(voice) {
  const id = (/** @type {string} */ name) => `multi_${name}_v3_uranus_bigtts`;
  const nearest = NEAREST.get(voice);
  if (nearest) return { id: id(nearest), same: false };
  if (Object.hasOwn(RENAMED, voice)) return { id: id(RENAMED[voice]), same: true };
  const stock = /^[a-z]{2}_((?:female|male)_[\w-]+)_uranus_bigtts$/.exec(voice);
  return { id: stock ? id(stock[1]) : voice, same: true };
}
