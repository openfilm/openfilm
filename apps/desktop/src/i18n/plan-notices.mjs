/**
 * What the system notifications for the plan's run say (turn-notices.mjs planNotice), in each of Studio's languages:
 * the project is the title, `{error}` the task's id, why it is stuck, or which limit stopped the run. The words live
 * here beside the turn notices' own so every `i18n/` file of the
 * app stays the words' only home.
 */
export const PLAN_NOTICE_WORDS = {
  en: {
    review: 'A task is waiting for your review.',
    stuck: 'A task is stuck: {error}',
    limit: 'The run stopped at one of its limits: {error}',
    proposal: 'The agent proposed a change to the plan.',
    alldone: 'The plan is done: every task is.',
  },
  'zh-CN': {
    review: '有任务等你审核。',
    stuck: '有任务卡住了：{error}',
    limit: '本轮到了上限，停在这里：{error}',
    proposal: '智能体对计划提了提案。',
    alldone: '计划全部完成。',
  },
  ja: {
    review: 'レビュー待ちのタスクがあります。',
    stuck: 'タスクが停止しました：{error}',
    limit: '実行は上限に達して止まりました：{error}',
    proposal: 'エージェントが計画への提案をしました。',
    alldone: '計画のタスクがすべて完了しました。',
  },
  ko: {
    review: '검토를 기다리는 작업이 있습니다.',
    stuck: '작업이 멈췄습니다: {error}',
    limit: '실행이 한도에 걸려 멈췄습니다: {error}',
    proposal: '에이전트가 계획에 대한 제안을 했습니다.',
    alldone: '계획의 모든 작업이 끝났습니다.',
  },
  es: {
    review: 'Hay una tarea esperando tu revisión.',
    stuck: 'Una tarea se quedó atascada: {error}',
    limit: 'La ejecución se detuvo en uno de sus límites: {error}',
    proposal: 'El agente propuso un cambio en el plan.',
    alldone: 'El plan está terminado: todas las tareas lo están.',
  },
};
