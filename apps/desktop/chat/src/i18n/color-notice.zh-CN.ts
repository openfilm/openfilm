export const gradeZh = {
  heading: '🎨 Studio 调色通知',
  notified: '已自动告知当前 AI',
  instruction: '请知悉用户删除了这些效果（详细账本见附带的 <color_events>）。不要自动加回这些效果，也不要擅自改其它滤镜（除非用户之后再次点名要它），用一两句简短确认，不要调用写入工具。',
  namedLead: (DISPLAY_HEAD: unknown) => `${DISPLAY_HEAD}：已删除 AI 滤镜「`,
  defaultLead: (DISPLAY_HEAD: unknown) => `${DISPLAY_HEAD}：已删除 AI 滤镜`,
  deletedTitles: (titles: unknown) => `已删除的 AI 滤镜：${titles}。`,
  deleted: '用户删除了 AI 调色滤镜。',
  notice: (detail: unknown, INSTRUCTION_TAIL: unknown) => `[Studio 调色通知]\n${detail}\n${INSTRUCTION_TAIL}`,
} as const;
