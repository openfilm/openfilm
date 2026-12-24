// MiMo requires a different provider ID for each script language.
// These values are passed verbatim even when Studio uses another locale.
export const mimoVoices = {
  zh: { shuyan: '茉莉', aheng: '白桦', xiaolu: '冰糖', qiaoan: '茉莉', chenyuan: '白桦', xiaoman: '冰糖', zhouye: '苏打' },
  en: { shuyan: 'Mia', aheng: 'Dean', xiaolu: 'Chloe', qiaoan: 'Mia', chenyuan: 'Dean', xiaoman: 'Chloe', zhouye: 'Milo' },
} as const;
