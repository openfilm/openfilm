/** The whole Settings sheet becomes the store. Effect downloads share the editor's cache and need no switch. */
import React from 'react';
import {
  ArrowLeft, Check, ChevronRight, CircleAlert, CircleCheck, Cpu, Download, ExternalLink,
  HardDrive, MemoryStick, RefreshCw, Search, X,
} from 'lucide-react';
import { BrandIcon } from '@/components/library/BrandIcon';
import { useT } from '@/i18n';
import { LOCAL_KINDS, sizeText, type LocalDevice, type LocalKind, type LocalModel, type LocalModelsHook } from '@/lib/local-models';
import { markOfMaker } from '@/lib/model-boards';
import type { ServiceEntry } from './ProvidersSection';
import { ProviderMark } from './ProviderMark';
import { SettingsButton, SettingsSwitch, settingsError } from './ui';
import css from './local-models.module.css';

export type StorePage = { model: string | null };
type Filter = 'all' | LocalKind | 'installed';
type ModelProps = { model: LocalModel; hook: LocalModelsHook };

const SENSEVOICE = {
  id: 'sensevoice-small',
  credit: 'FunAudioLLM / FunASR, Alibaba Group',
  license: 'https://github.com/QwenAudio/SenseVoice/blob/main/MODEL_LICENSE.md',
  conversion: 'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/tree/2365baeacb507f821a0c8120fcee3d484dba7a07',
};

function purpose(t: ReturnType<typeof useT>, model: LocalModel) {
  return t(model.id === SENSEVOICE.id ? 'settings.local.dictation' : `settings.local.kinds.${model.kind}`);
}

export function localEntry(t: ReturnType<typeof useT>, hook: LocalModelsHook): ServiceEntry {
  const on = hook.models?.some((m) => m.on) ?? false;
  return { id: 'local', mark: <ProviderMark id="local" size={18} />, name: t('settings.local.name'), on, about: t('settings.local.tagline') };
}

// Research projects without a maker logo use a short project name across all variants.
const projectMarks: Record<string, string> = {
  'birefnet-lite': 'BiRef', 'birefnet-video': 'BiRef', modnet: 'MOD', vitmatte: 'ViT', 'selfie-multiclass': 'MP', lama: 'LaMa',
};

function ModelMark({ model, size = 42 }: { model: LocalModel; size?: number }) {
  const project = projectMarks[model.id];
  if (project) {
    return (
      <span className={css.mark} data-project={project} aria-hidden
        style={{ width: size, height: size, fontSize: Math.round(size * 0.3) }}>{project}</span>
    );
  }
  const maker = model.by === 'Google MediaPipe' ? 'Google' : model.by;
  return <BrandIcon id={markOfMaker(maker)} name={maker} size={size} />;
}

function freeSpace(t: ReturnType<typeof useT>, free: number | null) {
  return free === null ? t('settings.local.unknownDisk') : t('settings.local.free').replace('{size}', sizeText(free));
}

function Device({ device, vision }: { device: LocalDevice; vision?: boolean }) {
  const t = useT();
  const os = ({ darwin: 'macOS', win32: 'Windows', linux: 'Linux' } as Record<string, string>)[device.platform] ?? device.platform;
  const split = freeSpace(t, device.freeDiskBytes) !== freeSpace(t, device.visionFreeDiskBytes);
  const disk = vision ? device.visionFreeDiskBytes : device.freeDiskBytes;
  return (
    <div className={css.specs}>
      <span><Cpu />{os} · {device.cpu || device.arch}</span>
      {device.totalMemoryBytes > 0 && <span><MemoryStick />{t('settings.local.ram').replace('{size}', `${Number((device.totalMemoryBytes / 2 ** 30).toFixed(1))} GB`)}</span>}
      {vision !== undefined || !split
        ? <span><HardDrive />{freeSpace(t, disk)}</span>
        : <>
            <span><HardDrive />{t('settings.sections.models')} · {freeSpace(t, device.freeDiskBytes)}</span>
            <span><HardDrive />{t('settings.local.effects')} · {freeSpace(t, device.visionFreeDiskBytes)}</span>
          </>}
    </div>
  );
}

function Status({ model }: { model: LocalModel }) {
  const t = useT();
  if (model.installing) {
    const n = Math.min(100, Math.round(100 * model.installing.bytes / model.bytes));
    return (
      <div className={css.progress} role="status">
        {t('settings.local.installing').replace('{n}', String(n))}
        <progress value={n} max={100} />
      </div>
    );
  }
  if (model.installed) {
    const active = model.vision || model.on;
    return (
      <span className={css.status}>
        {active ? <CircleCheck className="text-[var(--ok)]" /> : null}
        {t(model.vision ? 'settings.local.ready' : model.on ? 'settings.local.on' : 'settings.local.off')}
      </span>
    );
  }
  const code = model.compatibility;
  if (model.failed && (code === 'ok' || code === 'tight')) return <span className={css.status} style={{ color: 'var(--err)' }}><CircleAlert />{t('settings.local.failed')}</span>;
  return code === 'ok'
    ? <span className={css.status}><Check className="text-[var(--ok)]" />{t(model.memoryMb ? 'settings.local.checks.ok' : 'settings.local.checks.space')}</span>
    : <span className={css.status} style={{ color: 'var(--warn)' }}><CircleAlert />{t(`settings.local.checks.${code}`)}</span>;
}

function Actions({ model, hook, manage }: ModelProps & { manage?: () => void }) {
  const t = useT();
  const remove = () => void hook.remove(model.id);
  const blocked = !!hook.blockedReason(model);
  if (model.installing) return model.vision ? null : <SettingsButton disabled={hook.busy} onClick={remove}>{t('settings.local.cancel')}</SettingsButton>;
  if (!model.installed) return (
    <>
      {/* A tracking preview can leave just a subset of SAM's files. They can be cleared even on a full disk. */}
      {!manage && model.vision && model.requiredDiskBytes < model.bytes && (
        <SettingsButton disabled={hook.busy} onClick={remove}>{t('settings.local.clear')}</SettingsButton>
      )}
      <SettingsButton disabled={hook.busy || blocked} onClick={() => void hook.install(model.id)} variant={manage ? 'default' : 'primary'}>
        <Download size={14} aria-hidden />{t(model.failed ? 'settings.local.retry' : model.vision ? 'settings.local.download' : 'settings.local.install')}
      </SettingsButton>
    </>
  );
  if (manage) return <SettingsButton onClick={manage}>{t('settings.local.manage')}<ChevronRight size={13} aria-hidden /></SettingsButton>;
  return (
    <>
      {model.builtIn ? null : <SettingsButton disabled={hook.busy} onClick={remove}>{t(model.vision ? 'settings.local.clear' : 'settings.local.remove')}</SettingsButton>}
      {model.vision ? null : <SettingsSwitch disabled={hook.busy} checked={model.on} onChange={(on) => void hook.turn(model.id, on)} label={t('settings.local.enabled')} />}
    </>
  );
}

function ModelCard({ model, hook, open }: ModelProps & { open: () => void }) {
  const t = useT();
  return (
    <article className={css.card} data-local-model={model.id} aria-label={model.name}>
      <div className={css.identity}>
        <ModelMark model={model} />
        <div>
          <h3><button type="button" onClick={open} className={css.open}>{model.name}</button></h3>
          <div>{model.by} · {purpose(t, model)}</div>
        </div>
      </div>
      <p>{t(`settings.local.about.${model.id}`)}</p>
      <div className={css.specs}>
        <span><HardDrive />{sizeText(model.installed ? model.bytes : model.requiredDiskBytes)}</span>
        {model.memoryMb
          ? <span><MemoryStick />{t('settings.local.estimate').replace('{size}', sizeText(model.memoryMb * 1e6))}</span>
          : <span><Cpu />{t('settings.local.runtime')}</span>}
      </div>
      <div className={css.actions}>
        <Status model={model} />
        <Actions model={model} hook={hook} manage={open} />
      </div>
    </article>
  );
}

export function LocalModelStore({ hook, page, onOpen, onBack }: {
  hook: LocalModelsHook; page: StorePage; onOpen: (page: StorePage) => void; onBack: () => void;
}) {
  const t = useT();
  const [filter, setFilter] = React.useState<Filter>('all');
  const [query, setQuery] = React.useState('');
  const back = React.useRef<HTMLButtonElement>(null);
  const grid = React.useRef<HTMLDivElement>(null);
  const previous = React.useRef<string | null>(null);
  const models = hook.models ?? [];
  const detail = models.find((m) => m.id === page.model);
  const installed = models.filter((m) => m.installed).length;
  const needle = query.toLowerCase().trim();
  const matches = models.filter((m) => {
    if (filter === 'installed' ? !m.installed : filter !== 'all' && m.kind !== filter) return false;
    return !needle || [m.name, m.id, m.by, m.id === SENSEVOICE.id ? SENSEVOICE.credit : '', purpose(t, m),
      t(`settings.local.kinds.${m.kind}`), t(`settings.local.about.${m.id}`)]
      .some((s) => s.toLowerCase().includes(needle));
  });
  const filters: Filter[] = ['all', ...LOCAL_KINDS.filter((kind) => models.some((m) => m.kind === kind)), 'installed'];

  /* Preserve the list, search and scroll position under a detail page. Return focus to the model that opened it. */
  React.useLayoutEffect(() => {
    const card = !page.model && previous.current && grid.current?.querySelector<HTMLButtonElement>(`[data-local-model="${CSS.escape(previous.current)}"] h3 button`);
    (card || back.current)?.focus({ preventScroll: true });
    previous.current = page.model;
  }, [page.model]);
  React.useLayoutEffect(() => { if (grid.current) grid.current.scrollTop = 0; }, [filter, query]);

  return (
    <div className={css.store} data-local-store="">
      <div className={css.header}>
        <button ref={back} type="button" className={css.back} data-settings-back="" onClick={onBack}>
          <ArrowLeft size={17} aria-hidden />{t(detail ? 'settings.local.store' : 'settings.sections.models')}
        </button>
        <h2 id="settings-title">{detail?.name ?? t('settings.local.store')}</h2>
        {!detail && (
          <label className={css.search}>
            <Search size={16} aria-hidden />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('settings.local.search')} aria-label={t('settings.local.search')}
              onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); setQuery(''); } }} />
            {query && <button type="button" aria-label={t('settings.local.clearSearch')} onClick={() => setQuery('')}><X size={14} aria-hidden /></button>}
          </label>
        )}
      </div>
      <div className={css.device} data-local-device="">
        <strong>{t('settings.local.system')}</strong>
        {hook.device ? <Device device={hook.device} vision={detail && !!detail.vision} /> : !hook.problem && <span role="status">{t('settings.local.loading')}</span>}
        <button type="button" onClick={() => void hook.refresh()} disabled={hook.busy}>
          <RefreshCw size={14} className={hook.refreshing ? 'animate-spin' : ''} aria-hidden />{t('settings.local.refresh')}
        </button>
      </div>
      {hook.problem && <p role="alert" className={settingsError}>{hook.problem}</p>}
      <div hidden={!!detail} className={css.catalog}>
        <div className={css.tabs} role="group" aria-label={t('settings.local.facts.kind')}>
          {filters.map((id) => (
            <button key={id} type="button" aria-pressed={id === filter} onClick={() => setFilter(id)} data-local-filter={id}>
              {t(id === 'all' || id === 'installed' ? `settings.local.${id}` : `settings.local.kinds.${id}`)}
              {(id === 'installed' || id === 'all') && <span>{id === 'installed' ? installed : models.length}</span>}
            </button>
          ))}
        </div>
        <div ref={grid} className={`${css.scroll} quiet-scroll`}>
          <div className={css.grid}>
            {matches.map((model) => <ModelCard key={model.id} model={model} hook={hook} open={() => onOpen({ model: model.id })} />)}
          </div>
          {hook.models && !matches.length && <p className={css.empty}>{t(filter === 'installed' && !installed ? 'settings.local.emptyInstalled' : 'settings.local.empty')}</p>}
        </div>
      </div>
      {detail && <ModelPage model={detail} hook={hook} />}
    </div>
  );
}

function SourceLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}<ExternalLink size={12} aria-hidden />
    </a>
  );
}

function ModelPage({ model, hook }: ModelProps) {
  const t = useT();
  const senseVoice = model.id === SENSEVOICE.id;
  const lama = model.id === 'lama';
  const facts: Record<string, React.ReactNode> = {
    kind: purpose(t, model),
    size: sizeText(model.bytes),
    ...(!model.installed && model.requiredDiskBytes !== model.bytes && { disk: sizeText(model.requiredDiskBytes) }),
    memory: model.memoryMb ? t('settings.local.facts.memoryValue').replace('{size}', sizeText(model.memoryMb * 1e6)) : t('settings.local.facts.variable'),
    processor: t(model.vision && !lama ? 'settings.local.facts.vision' : 'settings.local.facts.cpu'),
    where: t(`settings.local.where.${senseVoice ? 'dictation' : model.vision && !lama ? 'vision' : model.kind}`),
    license: senseVoice ? <SourceLink href={SENSEVOICE.license}>{model.license}</SourceLink> : model.license,
    ...(senseVoice && { conversion: <SourceLink href={SENSEVOICE.conversion}>csukuangfj / sherpa-onnx · INT8 ONNX</SourceLink> }),
    ...(lama && { conversion: <SourceLink href="https://huggingface.co/Carve/LaMa-ONNX">Carve / LaMa · FP32 ONNX</SourceLink> }),
  };
  const blocked = hook.blockedReason(model);
  return (
    <div className={`${css.scroll} quiet-scroll`}>
      <div className={css.detail} data-model-detail={model.id}>
        <div className={css.identity}>
          <ModelMark model={model} size={56} />
          <div>
            <h3>{model.name}</h3>
            <SourceLink href={`https://${model.site}`}>
              {t('settings.local.by').replace('{who}', senseVoice ? SENSEVOICE.credit : model.by)}
            </SourceLink>
          </div>
          <div className={css.actions}>
            <Status model={model} />
            <Actions model={model} hook={hook} />
          </div>
        </div>
        <p>{t(`settings.local.about.${model.id}`)}</p>
        {model.failed && model.error && <p role="alert" className={settingsError}>{model.error}</p>}
        {blocked && <p role="alert" className="text-[var(--warn)]">{blocked}</p>}
        <dl>
          {Object.entries(facts).map(([key, value]) => (
            <div key={key}>
              <dt>{t(`settings.local.facts.${key}`)}</dt>
              <dd>{value}
                {key === 'where' && ['vitmatte', 'selfie-multiclass', 'lama'].includes(model.id) && <div>{t(`settings.local.dependencies.${model.id}`)}</div>}
              </dd>
            </div>
          ))}
        </dl>
        {model.builtIn && <p>{t('settings.local.builtIn')}</p>}
      </div>
    </div>
  );
}
