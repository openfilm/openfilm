/**
 * ComfyUI in Settings → Services: pictures and clips made by the person's own ComfyUI, on this computer or one on their
 * network, with their own models, free (studio/server/providers/comfyui.mjs). Its chip stands beside Local services';
 * its card says whether ComfyUI answers (its version and graphics card), where it is (found where it usually is, or
 * said), and lists the workflows brought from it, each a model on the canvas: what it makes and takes, renamed in
 * place, taken away. A workflow is added as ComfyUI exports it in its API format, picked or dropped on the card; how
 * to export one is said beside it, and so is how any other server on this computer is connected (the agent writes
 * its connection).
 */
import React from 'react';
import { AudioLines, Clapperboard, Image, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import { useT } from '@/i18n';
import { useComfyUI, type ComfyRefusal, type ComfyWorkflow } from '@/lib/comfyui';
import type { OwnProvider } from '@/lib/providers';
import { Card } from './ProvidersSection';
import { DialogIdentity } from './DialogIdentity';
import { ProviderMark } from './ProviderMark';
import { SettingsButton, SettingsField, settingsError } from './ui';

const chipClass = 'inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-[14px] transition hover:border-[var(--border-strong)] hover:text-[var(--text)]';

/** Its chip among the services': a dot while it is connected (it has a workflow that runs). */
export function ComfyUIChip({ provider, onOpen }: { provider: OwnProvider | undefined; onOpen: () => void }) {
  const t = useT();
  const on = Boolean(provider?.source);
  return (
    <button type="button" onClick={onOpen} data-service-chip="comfyui"
      className={`${chipClass} ${on ? 'border-[var(--border-strong)] text-[var(--text)]' : 'border-[var(--border)] text-[var(--text-muted)]'}`}>
      <ProviderMark id="comfyui" size={15} />
      ComfyUI
      {on ? <span className="h-1.5 w-1.5 rounded-full bg-[var(--ok)]" aria-label={t('settings.providers.connected')} /> : null}
    </button>
  );
}

/** Why a workflow cannot be run, in the person's language when it is one of the usual two refusals. */
const problemText = (message: string, code: ComfyRefusal | undefined, t: (key: string) => string) =>
  code === 'saved' ? t('settings.comfyui.saved') : code === 'not-workflow' ? t('settings.comfyui.notWorkflow') : message;

/** A size of video memory as people read it: 24 GB. */
const memoryText = (bytes: number) => (bytes ? `${Math.round(bytes / 2 ** 30)} GB` : '');

/** What a workflow makes and takes, in a few words: Clip · First frame · 1280×704 · 5 s. */
function about(w: Extract<ComfyWorkflow, { kind: string }>, t: (key: string) => string) {
  const takes = w.kind === 'video'
    ? w.pictures === 0 ? t('settings.comfyui.fromText') : w.pictures === 1 ? t('settings.comfyui.fromFirst') : t('settings.comfyui.fromFrames')
    : w.pictures === 0 ? t('settings.comfyui.fromText') : t('settings.comfyui.fromPictures').replace('{n}', String(w.pictures));
  return [
    t(`settings.comfyui.${w.kind}`),
    ...(w.prompt || w.pictures ? [takes] : []),
    ...(w.prompt ? [] : [t(w.kind === 'image' || w.kind === 'video' ? 'settings.comfyui.noPrompt' : 'settings.comfyui.audioPrompt')]),
    ...(w.size ? [`${w.size.width}×${w.size.height}`] : []),
    ...(w.seconds ? [t('settings.comfyui.seconds').replace('{n}', String(w.seconds))] : []),
  ].join(' · ');
}

/**
 * Its card: whether ComfyUI answers and where, its workflows, adding one, and how. Asked of Studio when it opens (and
 * on Check again), not before: finding ComfyUI asks where it usually is. `onChanged`: its workflows changed.
 */
export function ComfyUIDialog({ onChanged, onClose }: { onChanged: () => void; onClose: () => void }) {
  const t = useT();
  const hook = useComfyUI(onChanged);
  const state = hook.state;
  const [address, setAddress] = React.useState<string | null>(null);
  const [renaming, setRenamingNow] = React.useState<{ id: string; name: string } | null>(null);
  /* the name being typed, read when it is kept (Enter, or leaving the field) and dropped once kept or let go (Esc) */
  const typed = React.useRef(renaming);
  const setRenaming = (next: typeof renaming) => { typed.current = next; setRenamingNow(next); };
  const [over, setOver] = React.useState(false);
  const picker = React.useRef<HTMLInputElement>(null);
  const shownAddress = address ?? (state?.saved ? state.url : '');
  const addFiles = async (files: FileList | File[] | null) => {
    for (const file of Array.from(files ?? [])) if (!(await hook.add(file))) break;
  };
  const saveAddress = async () => { if (await hook.setAddress(shownAddress.trim())) setAddress(null); };
  const rename = async () => {
    const asked = typed.current;
    setRenaming(null);
    const name = asked?.name.trim() ?? '';
    if (!asked || !name || name === state?.workflows.find((w) => w.id === asked.id)?.name) return;
    await hook.rename(asked.id, name);
  };

  const status = !state ? null : state.running ? (
    <span className="min-w-0 truncate text-[var(--text-muted)]">
      <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[var(--ok)] align-middle" aria-hidden />
      {t('settings.comfyui.running').replace('{url}', state.url.replace(/^https?:\/\//, ''))}
      <span className="text-[var(--text-faint)]">{[state.running.version && ` · ${state.running.version}`, state.running.device && ` · ${state.running.device}`, state.running.memory ? ` ${memoryText(state.running.memory)}` : ''].filter(Boolean).join('')}</span>
    </span>
  ) : (
    <span className="min-w-0 truncate text-[var(--text-faint)]">
      <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full border-[1.5px] border-[var(--text-faint)] align-middle" aria-hidden />
      {t(state.saved ? 'settings.comfyui.notAnswering' : 'settings.comfyui.notFound').replace('{url}', state.url.replace(/^https?:\/\//, ''))}
    </span>
  );

  return (
    <Card label="ComfyUI" onClose={onClose}>
      <div
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false); }}
        onDrop={(e) => { e.preventDefault(); setOver(false); void addFiles(e.dataTransfer.files); }}
        className={over ? 'rounded-[12px] outline-dashed outline-2 outline-offset-8 outline-[var(--accent)]' : ''}>
        <DialogIdentity name="ComfyUI" mark={<ProviderMark id="comfyui" size={24} />} website={{ href: 'https://www.comfy.org', label: 'comfy.org' }}
          actions={<SettingsButton variant="quiet" disabled={hook.busy} onClick={() => void hook.check()} aria-label={t('settings.comfyui.check')}><RefreshCw size={14} />{t('settings.comfyui.check')}</SettingsButton>}
          status={status} />
        <p className="mt-5 text-[14.5px] leading-relaxed text-[var(--text-muted)]">{t('settings.comfyui.intro')}</p>

        <h3 className="mb-2 mt-7 text-[13px] font-medium text-[var(--text-faint)]">{t('settings.comfyui.address')}</h3>
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void saveAddress(); }}>
          <SettingsField value={shownAddress} onChange={(e) => setAddress(e.target.value)} spellCheck={false} autoComplete="off"
            placeholder={t('settings.comfyui.addressFound').replace('{url}', state?.url.replace(/^https?:\/\//, '') ?? '127.0.0.1:8188')}
            aria-label={t('settings.comfyui.address')} className="flex-1 font-mono placeholder:font-sans" />
          {address !== null && address.trim() !== (state?.saved ? state.url : '') ? (
            <SettingsButton type="submit" variant="primary" disabled={hook.busy}>{t('settings.providers.save')}</SettingsButton>
          ) : null}
        </form>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-faint)]">{t('settings.comfyui.addressNote')}</p>

        <h3 className="mb-1 mt-7 text-[13px] font-medium text-[var(--text-faint)]">{t('settings.comfyui.workflows')}</h3>
        <div className="flex flex-col divide-y divide-[var(--border)] border-y border-[var(--border)]" data-comfyui-workflows="">
          {state?.workflows.map((w) => {
            const Icon = w.kind === 'video' ? Clapperboard : w.kind === 'image' ? Image : AudioLines;
            return (
              <div key={w.id} data-comfyui-workflow={w.id} className="group flex items-center gap-3 py-3">
                <Icon size={16} strokeWidth={1.75} className={`shrink-0 ${w.problem ? 'text-[var(--text-faint)]' : 'text-[var(--text-muted)]'}`} />
                <div className="min-w-0 flex-1">
                  {renaming?.id === w.id ? (
                    <form onSubmit={(e) => { e.preventDefault(); void rename(); }}>
                      <SettingsField autoFocus value={renaming.name} maxLength={60} onChange={(e) => setRenaming({ id: w.id, name: e.target.value })}
                        onBlur={() => void rename()} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setRenaming(null); } }}
                        aria-label={t('settings.comfyui.rename')} className="h-8 text-[14px]" />
                    </form>
                  ) : (
                    <button type="button" title={t('settings.comfyui.rename')} onClick={() => setRenaming({ id: w.id, name: w.name })}
                      className="block max-w-full truncate text-left text-[14.5px] font-medium text-[var(--text)]">{w.name}</button>
                  )}
                  {w.kind === undefined ? (
                    <div className="mt-0.5 text-[12.5px] leading-snug text-[var(--err)]">{problemText(w.problem, w.code, t)}</div>
                  ) : <div className="mt-0.5 truncate text-[12.5px] text-[var(--text-faint)]">{about(w, t)}</div>}
                </div>
                <button type="button" disabled={hook.busy} onClick={() => void hook.remove(w.id)} aria-label={t('settings.comfyui.remove').replace('{name}', w.name)}
                  title={t('settings.comfyui.remove').replace('{name}', w.name)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-faint)] opacity-0 transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:opacity-100 group-hover:opacity-100">
                  <Trash2 size={15} />
                </button>
              </div>
            );
          })}
          {state && !state.workflows.length ? (
            <button type="button" onClick={() => picker.current?.click()}
              className="flex flex-col items-center gap-1.5 py-7 text-[13.5px] text-[var(--text-faint)] transition hover:text-[var(--text)]">
              <Upload size={18} strokeWidth={1.75} />
              {t('settings.comfyui.empty')}
            </button>
          ) : null}
        </div>
        <div className="mt-3 flex items-center gap-3">
          <SettingsButton disabled={hook.busy} onClick={() => picker.current?.click()}><Plus size={15} strokeWidth={2} />{t('settings.comfyui.add')}</SettingsButton>
          <input ref={picker} type="file" accept=".json,application/json" multiple hidden
            onChange={(e) => { const files = e.target.files ? Array.from(e.target.files) : []; e.target.value = ''; void addFiles(files); }} />
        </div>
        {hook.problem ? (
          <p className={`${settingsError} mt-3 break-words`} role="alert">
            {hook.problem.file ? <span className="font-medium">{hook.problem.file}: </span> : null}
            {problemText(hook.problem.message, hook.problem.code, t)}
          </p>
        ) : null}

        <h3 className="mb-2 mt-7 text-[13px] font-medium text-[var(--text-faint)]">{t('settings.comfyui.howTitle')}</h3>
        <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-[13.5px] leading-relaxed text-[var(--text-muted)] marker:text-[var(--text-faint)]">
          <li>{t('settings.comfyui.how1')}</li>
          <li>{t('settings.comfyui.how2')}</li>
          <li>{t('settings.comfyui.how3')}</li>
        </ol>
        <p className="mt-6 border-t border-[var(--border)] pt-4 text-[13px] leading-relaxed text-[var(--text-faint)]">{t('settings.comfyui.others')}</p>
      </div>
    </Card>
  );
}
