import type { Language } from './index';

export const shareStatusUnknown: Record<Language, string> = {
  en: 'Upload status is unavailable. Check {works} before submitting again.',
  'zh-CN': '暂时无法确认上传结果。请先到「{works}」查看进度，避免重复提交。',
  ja: 'アップロード状況を確認できません。再送信する前に「{works}」で状況をご確認ください。',
  ko: '업로드 상태를 확인할 수 없습니다. 다시 제출하기 전에 {works}에서 진행 상황을 확인하세요.',
  es: 'No se pudo comprobar la subida. Revisa {works} antes de volver a enviar.',
};
