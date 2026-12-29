import React from 'react';
import {
  formatClipDuration, formatFileSize, proxyText, type FileMade as MediaMade, type MediaSources,
  type ProjectFile as WorkspaceResource, type ProjectFileKind as WorkspaceResourceKind,
} from 'openfilm/studio';
import { Check, Copy, Download, File as FileIcon, RefreshCw, Unlink } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { InspectorPanel } from './InspectorPanel';
import { FieldRow, Note, Section, SectionAction, fieldStyles } from './inspector-fields';
import { KIND_ICON, MediaPreview } from 'openfilm/studio/ui';

/**
 * How a file was made, for the inspector to say (MadeSection): what is on record of it, the project's files by path
 * and where their pictures come from (what it was made from, its other versions), a file shown in its place, and the
 * same thing asked for once more (resolves when it is made, or says why not).
 */
export interface MadeProps {
  made: MediaMade;
  fileAt?: (path: string) => WorkspaceResource | undefined;
  sources?: MediaSources;
  onShow?: (path: string) => void;
  onAgain?: (request: NonNullable<MediaMade['again']>) => Promise<void>;
}

/**
 * A media file's properties, in the inspector's place. `url` is the file itself on the projects' origin (Download). A file
 * of the media library (lib/media-library) says where it is and how many projects use it (`from`), in place of its path.
 */
export function ResourceInspector({ file, url, width, onClose, from, made }: {
  file: WorkspaceResource; url: string; width: number; onClose: () => void; from?: { name: string; uses: number } | undefined;
  /** How it was made, when a service made or found it (studio/server/media-made.mjs). */
  made?: MadeProps | undefined;
}) {
  const t = useT();
  const Icon = KIND_ICON[file.kind] ?? FileIcon;
  return (
    <InspectorPanel title={t('plugin.cut.assets.props')} width={width} onClose={onClose} flush>
      <Section id="file" title={file.name} bare>
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-field)] text-[var(--text-muted)]"><Icon size={18} /></span>
          <div className="min-w-0"><p className="whitespace-pre-wrap break-words text-[12px] font-medium">{file.name}</p><Note className="break-all">{from ? from.name : file.path}</Note></div>
        </div>
        <a href={url} download={file.name} className={fieldStyles.button}><Download size={14} />{t('plugin.cut.assets.download')}</a>
      </Section>
      {made ? <MadeSection key={file.path} file={file} {...made} /> : null}
      <AssetFields file={file} from={from} />
    </InspectorPanel>
  );
}

function fileExtension(name: string): string {
  const cut = name.lastIndexOf('.');
  return cut <= 0 ? '' : name.slice(cut + 1).toLowerCase();
}

function assetTypeText(file: WorkspaceResource, t: (path: string) => string): string {
  const label = assetKindLabel(file.kind, t);
  if (file.kind === 'mg') return label;
  const ext = fileExtension(file.name);
  return ext ? `${label} · ${ext.toUpperCase()}` : label;
}

function assetKindLabel(kind: WorkspaceResourceKind, t: (path: string) => string): string {
  if (kind === 'mg') return t('plugin.cut.assets.kindPage');
  if (kind === 'video') return t('plugin.cut.assets.catVideo');
  if (kind === 'image') return t('plugin.cut.assets.catImage');
  if (kind === 'audio') return t('plugin.cut.assets.kindAudio');
  return t('plugin.cut.assets.catOther');
}

/** Frame rate as people say it: 29.97 keeps two decimals, 30 is 30. */
function formatFps(fps: number): string {
  return Number.isInteger(fps) ? String(fps) : fps.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * A file's facts, read-only: one per row and not drawn as inputs — anything that looks like an input gets clicked,
 * and none of these can be changed. Everything comes from props, so the panel opens without a request.
 */
function AssetFields({ file, from }: { file: WorkspaceResource; from?: { name: string; uses: number } | undefined }) {
  const t = useT();
  const rows: { label: string; value: string }[] = [
    ...(from ? [
      { label: t('plugin.cut.assets.propFrom'), value: from.name },
      /* one project: the one it is from */
      ...(from.uses > 1 ? [{ label: t('plugin.cut.assets.propUses'), value: t('plugin.cut.assets.propUsesValue').replace('{n}', String(from.uses)) }] : []),
    ] : []),
    { label: t('plugin.cut.assets.propType'), value: assetTypeText(file, t) },
    { label: t('plugin.cut.assets.propSize'), value: formatFileSize(file.size) },
  ];
  if (file.durationMs) {
    rows.push({ label: t('plugin.cut.assets.propDuration'), value: formatClipDuration(file.durationMs) });
  }
  if (file.w && file.h) {
    rows.push({ label: t('plugin.cut.assets.propDimensions'), value: `${file.w} × ${file.h}` });
  }
  /* only footage has a frame rate; 25 and 30 mixed in one film repeat a frame every few on export, and this is
     where it shows before then */
  if (file.kind === 'video' && file.fps) {
    rows.push({ label: t('plugin.cut.assets.propFps'), value: `${formatFps(file.fps)} fps` });
  }
  if (file.mtimeMs) {
    rows.push({ label: t('plugin.cut.assets.propModified'), value: new Date(file.mtimeMs).toLocaleString() });
  }
  /* heavy footage's proxy for the preview, or the copy this browser plays it from: being made, ready, or not to be */
  if (file.proxy) rows.push({ label: t('plugin.cut.assets.propProxy'), value: proxyText(file.proxy, t) });
  /* a link to media kept elsewhere (a NAS): where it is, or that it cannot be reached now */
  if (file.link) {
    rows.push({ label: t('plugin.cut.assets.propLinked'), value: file.link.missing ? `${file.link.to} (${t('plugin.cut.media.linkMissing')})` : file.link.to });
  }

  return (
    <Section id="file-facts" title={t('plugin.cut.assets.props')}>
      {rows.map((row) => <FieldRow key={row.label} label={row.label} top><span className="break-all py-[5px] leading-[18px]">{row.value}</span></FieldRow>)}
    </Section>
  );
}

/** What was asked beside the words, by the option's name: the ones with a word of their own here. */
const ARG_WORDS = ['ratio', 'duration', 'sec', 'resolution', 'quality', 'size', 'voice', 'format', 'orientation', 'n'];
/** Seconds are said with their unit. */
const ARG_SECONDS = ['duration', 'sec'];

/**
 * How the file was made: the words it was asked with (copied with a click), who made it with which model and the
 * rest of what was asked, the files it was made from and its other versions (each shown with a click), and the same
 * thing asked for once more. Something found on the web says whose it is and where it was found.
 */
function MadeSection({ file, made, fileAt, sources, onShow, onAgain }: { file: WorkspaceResource } & MadeProps) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);
  const [making, setMaking] = React.useState<'again' | 'finish' | null>(null);
  const { finishDraft, again } = made;
  const expired = finishDraft && finishDraft.expiresAt <= Date.now();
  React.useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 1400);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const asked = Object.entries(made.args).filter(([name]) => name !== 'n' || made.found)
    .map(([name, value]) => `${ARG_WORDS.includes(name) ? t(`plugin.cut.made.arg_${name}`) : name} ${value === 'true' ? '' : ARG_SECONDS.includes(name) ? `${value} s` : value}`.trim());
  const thumbs = (paths: readonly { path: string | null; name: string }[], current?: string) => (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {paths.map((p, i) => {
        const at = p.path ? fileAt?.(p.path) : undefined;
        return at && sources ? (
          <button key={`${p.path}:${i}`} type="button" title={at.name} onClick={() => onShow?.(at.path)}
            className={`relative aspect-video w-16 overflow-hidden rounded-[5px] bg-[var(--bg-hover)] ring-2 transition ${at.path === current ? 'ring-[var(--accent)]' : 'ring-transparent hover:ring-[var(--border-strong)]'}`}>
            <MediaPreview file={at} sources={sources} />
          </button>
        ) : (
          <span key={`${p.name}:${i}`} title={`${p.name} · ${t('plugin.cut.made.refGone')}`}
            className="flex aspect-video w-16 items-center justify-center rounded-[5px] bg-[var(--bg-hover)] text-[var(--text-faint)]"><Unlink size={13} /></span>
        );
      })}
    </div>
  );
  return (
    <div data-media-made="" className={fieldStyles.group}>
    <Section id="made" title={t(made.found ? 'plugin.cut.made.titleFound' : 'plugin.cut.made.title')} aside={made.words ? (
      <SectionAction label={t('plugin.cut.made.copy')} onClick={() => { void navigator.clipboard?.writeText(made.words).then(() => setCopied(true), () => {}); }}>
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </SectionAction>
    ) : null}>
      {made.words ? (
        <p className={`${fieldStyles.line} max-h-40 select-text overflow-y-auto whitespace-pre-wrap break-words`}>{made.words}</p>
      ) : null}
      <Note className="break-words">
        {[made.by, made.model, ...asked, new Date(made.at).toLocaleDateString()].filter(Boolean).join(' · ')}
      </Note>
      {made.credit || made.page ? (
        <Note className="break-all">
          {made.credit ? t('plugin.cut.made.credit').replace('{who}', made.credit) : null}{made.credit && made.page ? ' · ' : null}
          {made.page ? <a href={made.page} target="_blank" rel="noreferrer" className="underline decoration-[var(--border-strong)] hover:text-[var(--text)]">{t('plugin.cut.made.page')}</a> : null}
        </Note>
      ) : null}
      {made.refs?.length ? (<div><Note>{t('plugin.cut.made.refs')}</Note>{thumbs(made.refs)}</div>) : null}
      {made.versions && made.versions.length > 1 ? (
        <div><Note>{t('plugin.cut.made.versions').replace('{n}', String(made.versions.length))}</Note>
          {thumbs(made.versions.map((path) => ({ path, name: path.slice(path.lastIndexOf('/') + 1) })), file.path)}</div>
      ) : null}
      {finishDraft && onAgain ? (
        <button type="button" disabled={!!making || expired} className={fieldStyles.button}
          onClick={() => {
            setMaking('finish');
            void onAgain({ verb: 'video', via: finishDraft.via, model: made.model, args: { out: finishDraft.out, draft: file.path } }).finally(() => setMaking(null));
          }}>
          {t(expired ? 'plugin.cut.made.draftExpired' : making === 'finish' ? 'plugin.cut.made.making' : 'plugin.cut.made.finishDraft')}
        </button>
      ) : null}
      {again && onAgain ? (
        <button type="button" disabled={!!making}
          onClick={() => { setMaking('again'); void onAgain(again).finally(() => setMaking(null)); }}
          className={fieldStyles.button}>
          <RefreshCw size={14} className={making === 'again' ? 'animate-spin' : ''} />{t(making === 'again' ? 'plugin.cut.made.making' : 'plugin.cut.made.again')}
        </button>
      ) : null}
    </Section>
    </div>
  );
}
