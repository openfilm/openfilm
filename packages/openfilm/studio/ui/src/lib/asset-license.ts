/** Item details and pack pages share these terms. Only a known licence can grant a permission. */
export function assetLicense(license: string | null | undefined, t: (path: string) => string) {
  const text = license?.trim() || t('assetDrawer.licenseUnknown');
  switch (license?.trim()) {
    case 'CC0-1.0': return { text, note: t('work.licenseNote_assets') };
    case 'CC-BY-4.0': return { text, note: t('communityAssets.lic_ccby') };
    case 'MIT': return { text, note: t('communityAssets.lic_mit') };
    case 'OFL-1.1': return { text, note: t('communityAssets.lic_ofl') };
    default: return { text, note: t('communityAssets.lic_check') };
  }
}
