/**
 * The words of OpenFilm in the Windows notification area (tray.mjs): its menu, and what the app says the first time its
 * window is put there by ×. {name}: the app's name.
 */
export const TRAY_WORDS = {
  en: {
    open: 'Open {name}', quit: 'Quit {name}',
    keptTitle: '{name} is still running',
    keptBody: 'Your agents and exports carry on. Click {name} at the right end of the taskbar to open it again; right-click it to quit.',
  },
  'zh-CN': {
    open: '打开 {name}', quit: '退出 {name}',
    keptTitle: '{name} 还在运行',
    keptBody: '智能体和导出会继续进行。点任务栏右下角的 {name} 图标可以重新打开，右键它可以退出。',
  },
  es: {
    open: 'Abrir {name}', quit: 'Salir de {name}',
    keptTitle: '{name} sigue abierto',
    keptBody: 'Tus agentes y exportaciones continúan. Haz clic en {name} en el extremo derecho de la barra de tareas para volver a abrirlo; haz clic derecho para salir.',
  },
  ja: {
    open: '{name} を開く', quit: '{name} を終了',
    keptTitle: '{name} は実行中です',
    keptBody: 'エージェントと書き出しはそのまま続きます。タスクバー右端の {name} をクリックすると再び開き、右クリックで終了できます。',
  },
  ko: {
    open: '{name} 열기', quit: '{name} 종료',
    keptTitle: '{name}이 계속 실행 중이에요',
    keptBody: '에이전트와 내보내기는 계속 진행돼요. 작업 표시줄 오른쪽 끝의 {name}을 클릭하면 다시 열리고, 오른쪽 클릭하면 종료할 수 있어요.',
  },
};
