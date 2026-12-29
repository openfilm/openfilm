/** One-time consent to send video frames and audio. Keys follow the agent's reply language. */
export const VIDEO_READ_WORDS = {
  en: ['Analyze video', 'Send requested frames and audio to {host} for this analysis? Your API provider may charge for multiple requests.', 'Allow once', 'Use local tools'],
  zh: ['分析视频', '允许将这段视频中按需提取的画面和原声发送到 {host} 吗？本次分析可能产生多次 API 调用费用。', '仅允许这次', '改用本地工具'],
  ja: ['動画を分析', '必要な映像と音声を {host} に送信しますか？ この分析では API 料金が複数回発生する場合があります。', '今回のみ許可', 'ローカルで処理'],
  ko: ['동영상 분석', '요청된 화면과 원본 오디오를 {host}에 보낼까요? 이번 분석에 여러 건의 API 요금이 발생할 수 있습니다.', '이번만 허용', '로컬 도구 사용'],
  es: ['Analizar vídeo', '¿Enviar los fotogramas y el audio solicitados a {host}? Este análisis puede generar varios cargos de API.', 'Permitir una vez', 'Usar herramientas locales'],
};
