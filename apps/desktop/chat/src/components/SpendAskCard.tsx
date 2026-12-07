import React from 'react';
import { Coins } from 'lucide-react';
import { SpendFeedbackInput } from 'openfilm/studio-ui/components/SpendFeedbackInput.tsx';
import type { HostAsk } from 'openfilm/studio-ui/lib/host.ts';
import { app } from '../app-bridge';
import { CardActions, CardButton, ComposerCard } from './ComposerCard';

export function SpendAskCard({ ask }: { ask: HostAsk }) {
  const [feedback, setFeedback] = React.useState('');
  const changes = feedback.trim();
  return (
    <ComposerCard role="alertdialog" icon={<Coins size={14} />} title={ask.title}
      body={ask.body ? <span className="whitespace-pre-line break-words">{ask.body}</span> : undefined}>
      {ask.feedback ? <SpendFeedbackInput wording={ask.feedback} value={feedback} onChange={setFeedback} /> : null}
      <CardActions className="flex-wrap">
        <CardButton weight="quiet" onClick={() => app.asks.answer(ask.id, false)}>{ask.denyLabel}</CardButton>
        {ask.feedback ? (
          <CardButton disabled={!changes} onClick={() => app.asks.answer(ask.id, false, changes)}>{ask.feedback.submitLabel}</CardButton>
        ) : null}
        <CardButton weight="primary" disabled={Boolean(changes)} onClick={() => app.asks.answer(ask.id, true)}>{ask.allowLabel}</CardButton>
      </CardActions>
    </ComposerCard>
  );
}
