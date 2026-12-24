// Page text varies independently of the app language. Send only this
// fixed vocabulary to the isolated world, never text from another site.
export const composerTitles = {
  instagram: 'create (?:a )?new (?:post|reel)|创建新(?:帖子|贴文)|新建帖子',
  facebook: 'create (?:a )?(?:reel|post)|创建(?:短片|帖子|reel)',
  threads: 'new thread|new post|发布串文|新串文|新帖|新动态',
};

export const metricNames = {
  views: '(?:播放|观看|浏览)(?:次数|量|数)?|(?:video )?(?:views?|plays?)',
  likes: '(?:点赞|喜欢|赞)(?:次数|量|数)?|likes?',
  comments: '(?:评论|回复)(?:次数|量|数)?|comments?|repl(?:y|ies)',
  shares: '(?:分享|转发)(?:次数|量|数)?|shares?',
  saves: '(?:收藏|保存|书签)(?:次数|量|数)?|saves?|bookmarks?',
};
