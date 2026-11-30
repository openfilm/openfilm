/**
 * A local model's page in the Community (its Models: the models that run on this computer, free and offline): who
 * made it and what it does, its size, memory and license, Install (its download's progress, Cancel) or, installed,
 * Uninstall and turning it off or on. Installed and on, it is one of the person's services (Settings › Services' Local
 * services, the model menus).
 *
 *   open(`${MODEL_PAGE}whisper-small`)   from the Community's Models
 */
import { Captions, Cpu, Download, ExternalLink, HardDrive, MemoryStick, Scale, Scissors, type LucideIcon } from 'lucide-react';
import { useT } from '@/i18n';
import { sizeText, useLocalModels, type LocalKind, type LocalModel } from '@/lib/local-models';
import type { ContextMenuEntry } from '../ContextMenu';
import { useInSidePage } from '../SidePage';
import { BrandIcon, makerMarkOf } from './BrandIcon';
import { MediaStage, PluginPoster, SideBlock, SideRows, WorkButton, WorkMore, WorkPage } from './WorkPage';

export const MODEL_PAGE = 'model:';

const KIND_ICON: Record<LocalKind, LucideIcon> = { asr: Captions, cutout: Scissors };

/** A local model's mark: what it does, on a tile. */
export function LocalModelMark({ model, size = 44 }: { model: Pick<LocalModel, 'kind'>; size?: number }) {
  const Icon = KIND_ICON[model.kind] ?? Cpu;
  return (
    <span className="grid place-items-center rounded-[22%] bg-[var(--bg-field)] text-[var(--text)]" style={{ width: size, height: size }}>
      <Icon size={Math.round(size / 2)} strokeWidth={1.6} />
    </span>
  );
}

export function LocalModelPage({ id, onBack }: { id: string; onBack: () => void }) {
  const t = useT();
  const hook = useLocalModels();
  const inPage = useInSidePage();
  const model = hook.models?.find((m) => m.id === id);
  if (!model) return null;
  const kind = t(`settings.local.kinds.${model.kind}`);
  const main = model.installed
    ? (model.on ? null : <WorkButton data-model-turn-on="" onClick={() => void hook.turn(model.id, true)}>{t('assetDrawer.manageOn')}</WorkButton>)
    : model.installing
      ? <WorkButton kind="secondary" onClick={() => void hook.remove(model.id)}>{t('settings.local.cancel')}</WorkButton>
      : <WorkButton data-model-install="" onClick={() => void hook.install(model.id)}>{t(model.failed ? 'settings.local.retry' : 'settings.local.installSize').replace('{size}', sizeText(model.bytes))}</WorkButton>;
  /* installed: on or off (off, it makes nothing until it is on again) */
  const more: ContextMenuEntry[] = model.installed ? [
    ...(model.on ? [{ id: 'turn', label: t('assetDrawer.modelTurnOff'), onSelect: () => void hook.turn(model.id, false) }] : []),
    ...(model.builtIn ? [] : [{ id: 'rule-remove', separator: true as const }, { id: 'remove', label: t('settings.local.remove'), danger: true, onSelect: () => void hook.remove(model.id) }]),
  ] : [];
  const status = model.installing
    ? t('settings.local.downloaded').replace('{done}', sizeText(model.installing.bytes)).replace('{size}', sizeText(model.bytes))
    : model.installed ? t(model.on ? 'settings.local.on' : 'settings.local.off') : undefined;
  const progress = model.installing ? Math.min(1, model.installing.bytes / model.bytes) : 0;
  return (
    <WorkPage data={{ 'data-model-page': model.id }} scrollKey={model.id} {...(inPage ? {} : { onBack })}
      head={{
        name: `${model.by}/${model.name}`,
        mark: <BrandIcon id={makerMarkOf(model.by)} name={model.by} size={64} />,
        title: `${model.by}/${model.name}`,
        facts: [{ key: 'kind', icon: Cpu, text: t('assetDrawer.modelKind') }, { key: 'does', text: kind }, { key: 'free', text: t('work.free') }],
        actions: <>{main}{more.length ? <WorkMore items={more} /> : null}</>,
        status,
        notice: (model.failed && model.error) || hook.problem
          ? <p role="alert" className="break-words text-[13.5px] text-[var(--warn)]">{model.error ?? hook.problem}</p> : undefined,
      }}
      media={<MediaStage><PluginPoster mark={<BrandIcon id={makerMarkOf(model.by)} name={model.by} size={128} />} glow={<BrandIcon id={makerMarkOf(model.by)} name={model.by} size={128} />}
        points={[kind, sizeText(model.bytes), t('settings.local.facts.memoryValue').replace('{n}', String(model.memoryMb))]} /></MediaStage>}
      bar={main ?? undefined}
      side={(
        <SideBlock title={t('work.details')} data="details">
          <SideRows rows={[
            { key: 'kind', icon: Cpu, text: t('assetDrawer.modelKind'), note: t('assetDrawer.modelKindNote') },
            { key: 'by', icon: ExternalLink, text: <a href={`https://${model.site}`} target="_blank" rel="noreferrer" className="text-[var(--text)] underline-offset-2 hover:underline">{t('settings.local.by').replace('{who}', model.by)}</a> },
            { key: 'size', icon: HardDrive, text: sizeText(model.bytes), note: t('settings.local.facts.size') },
            { key: 'memory', icon: MemoryStick, text: t('settings.local.facts.memoryValue').replace('{n}', String(model.memoryMb)), note: t('settings.local.facts.memory') },
            { key: 'license', icon: Scale, text: model.license, note: t('settings.local.facts.license') },
            model.installed ? { key: 'installed', icon: Download, text: t('assetDrawer.stateInstalled'), note: model.builtIn ? t('settings.local.builtIn') : undefined } : null,
          ]} />
        </SideBlock>
      )}>
      <div className="flex max-w-[760px] flex-col" data-model-about="">
        {model.installing ? (
          <div className="mb-8">
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-pressed)]"><div className="h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} /></div>
          </div>
        ) : null}
        <p className="mb-6 text-[16px] leading-[1.7] text-[var(--text)]">{t(`settings.local.about.${model.id}`)}</p>
        <p className="text-[14.5px] leading-relaxed text-[var(--text-muted)]">{t(`settings.local.where.${model.kind}`)}</p>
      </div>
    </WorkPage>
  );
}
