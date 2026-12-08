/**
 * The words of OpenFilm in the Windows notification area (tray.mjs): its menu, what × asks until the person says for
 * good (`close*`), and what the app says the first time its window is put there by ×. {name}: the app's name.
 */
export const TRAY_WORDS = {
  en: {
    open: 'Open {name}', quit: 'Quit {name}',
    closeAsk: 'Closing the window: keep {name} running, or quit it?',
    closeDetail: 'Kept running, it waits at the right end of the taskbar and your agents and exports carry on: click it to open the window again, right-click it to quit. Ctrl+Q quits at any time.',
    closeKeep: 'Keep Running', closeCancel: 'Cancel', closeRemember: 'Don\'t ask again (Settings › General can change it)',
    keptTitle: '{name} is still running',
    keptBody: 'Your agents and exports carry on. Click {name} at the right end of the taskbar to open it again; right-click it to quit.',
  },
  'zh-CN': {
    open: '打开 {name}', quit: '退出 {name}',
    closeAsk: '关闭窗口：让 {name} 继续在后台运行，还是退出？',
    closeDetail: '继续运行时它在任务栏右下角，智能体和导出会继续进行：点它的图标可以重新打开窗口，右键它可以退出。随时按 Ctrl+Q 也能退出。',
    closeKeep: '在后台运行', closeCancel: '取消', closeRemember: '不再询问（可在 设置 › 通用 中更改）',
    keptTitle: '{name} 还在运行',
    keptBody: '智能体和导出会继续进行。点任务栏右下角的 {name} 图标可以重新打开，右键它可以退出。',
  },
  es: {
    open: 'Abrir {name}', quit: 'Salir de {name}',
    closeAsk: 'Al cerrar la ventana: ¿{name} sigue abierto o sale?',
    closeDetail: 'Si sigue abierto, espera en el extremo derecho de la barra de tareas y tus agentes y exportaciones continúan: haz clic para volver a abrir la ventana y clic derecho para salir. Ctrl+Q sale en cualquier momento.',
    closeKeep: 'Seguir abierto', closeCancel: 'Cancelar', closeRemember: 'No volver a preguntar (puedes cambiarlo en Ajustes › General)',
    keptTitle: '{name} sigue abierto',
    keptBody: 'Tus agentes y exportaciones continúan. Haz clic en {name} en el extremo derecho de la barra de tareas para volver a abrirlo; haz clic derecho para salir.',
  },
  ja: {
    open: '{name} を開く', quit: '{name} を終了',
    closeAsk: 'ウィンドウを閉じます。{name} をバックグラウンドで実行し続けますか、終了しますか？',
    closeDetail: '実行し続けると、タスクバー右端に残り、エージェントと書き出しはそのまま続きます。クリックでウィンドウを再び開き、右クリックで終了できます。Ctrl+Q でいつでも終了できます。',
    closeKeep: '実行し続ける', closeCancel: 'キャンセル', closeRemember: '次回から確認しない（設定 › 一般 で変更できます）',
    keptTitle: '{name} は実行中です',
    keptBody: 'エージェントと書き出しはそのまま続きます。タスクバー右端の {name} をクリックすると再び開き、右クリックで終了できます。',
  },
  ko: {
    open: '{name} 열기', quit: '{name} 종료',
    closeAsk: '창을 닫아요. {name}을 백그라운드에서 계속 실행할까요, 종료할까요?',
    closeDetail: '계속 실행하면 작업 표시줄 오른쪽 끝에 남고, 에이전트와 내보내기는 계속 진행돼요. 클릭하면 창이 다시 열리고, 오른쪽 클릭하면 종료할 수 있어요. Ctrl+Q로 언제든 종료할 수 있어요.',
    closeKeep: '계속 실행', closeCancel: '취소', closeRemember: '다시 묻지 않기 (설정 › 일반에서 바꿀 수 있어요)',
    keptTitle: '{name}이 계속 실행 중이에요',
    keptBody: '에이전트와 내보내기는 계속 진행돼요. 작업 표시줄 오른쪽 끝의 {name}을 클릭하면 다시 열리고, 오른쪽 클릭하면 종료할 수 있어요.',
  },
};
