import React from 'react';
import { ConfirmDialog } from 'openfilm/studio-ui/components/ConfirmDialog.tsx';
import { useUiLocale } from '@/i18n';
import { deepSeekOffer } from '@/i18n/deepseek-offer';
import { deepSeekPause } from '../../../src/deepseek-offer.mjs';
import { desktopBridge } from '@/lib/desktop-bridge';
import { CardButton } from './ComposerCard';
import { Notice } from './NoticeCard';

type Pause = NonNullable<ReturnType<typeof deepSeekPause>>;

export function DeepSeekPause({ pause, onClose }: { pause: Pause; onClose: () => void }) {
  const locale = useUiLocale() === 'zh-CN' ? 'zh-CN' : 'en';
  const copy = deepSeekOffer[locale];
  const [, refresh] = React.useReducer(n => n + 1, 0);
  const now = Date.now();
  const { retryAt, end, closed } = pause;
  // Only update the notice. Never schedule a request, including when the offer expires.
  const next = !closed && retryAt && retryAt > now ? retryAt : end > now ? end : null;
  React.useEffect(() => {
    if (!next) return;
    const timer = window.setTimeout(refresh, next - Date.now() + 50);
    return () => window.clearTimeout(timer);
  }, [next]);
  const title = now >= end ? copy.expired : copy.titles[pause.reason];
  let hint: string;
  if (now >= end) {
    hint = copy.billing;
  } else if (pause.reason === 'signin') {
    hint = copy.signin;
  } else if (closed) {
    hint = copy.closed;
  } else if (retryAt && retryAt > now) {
    const time = new Date(retryAt).toLocaleString(locale, {
      month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit',
    });
    hint = copy.retryAt.replace('{time}', time);
  } else {
    hint = retryAt ? copy.ready : copy.later;
  }
  return (
    <Notice tone="info" title={title} onClose={onClose}
      actions={pause.reason === 'signin' && now < end && desktopBridge()?.openSettings
        ? <CardButton weight="primary" onClick={() => desktopBridge()?.openSettings?.('account')}>{copy.account}</CardButton> : undefined}>
      {copy.saved}{hint}{' '}
      <a href="https://github.com/openfilm/openfilm/issues/new/choose" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
        {copy.feedback}
      </a>
    </Notice>
  );
}

export function ResumeAfterOffer({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  const locale = useUiLocale() === 'zh-CN' ? 'zh-CN' : 'en';
  const copy = deepSeekOffer[locale];
  return (
    <ConfirmDialog open initialFocus="cancel"
      title={copy.confirm} description={copy.rates}
      confirmLabel={copy.resume} cancelLabel={copy.cancel}
      onConfirm={onConfirm} onCancel={onCancel} />
  );
}
