import { useEffect, useRef, useState } from 'react';
import { FileVideo, ImagePlus, Repeat2 } from 'lucide-react';
import { currentOwner, request, explain } from './festival-client';
import { acceptsMedia, canContinue, forgetFiles, keepFile, keptFile, sendFile, type Sent } from './festival-upload';
import { watchKeepsakeScope } from '@/lib/keepsakes';
import s from './ContestMedia.module.css';
import { demoMode } from './campaign';

type Role = 'work' | 'proof';
type Props = { en:boolean; label:string; kind:Role; saved?:string|null; file?:File; sent?:number;
  disabled:boolean; select:(file?:File)=>void };

export function MediaPicker({en,label,kind,saved,file,sent = 0,disabled,select}:Props) {
  const input = useRef<HTMLInputElement>(null);
  const [url,show] = useState('');
  const [error,fail] = useState('');
  const proof = kind === 'proof';
  useEffect(() => {
    if (!file) { show(''); return; }
    const src = URL.createObjectURL(file);
    show(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  const existing = saved?.startsWith('private:');
  const size = proof ? 'JPG / PNG / WebP · ≤ 10 MB' : 'MP4 · H.264 · ≤ 4 GB';
  const fileSize = file && (file.size >= 1024 ** 3 ? (file.size / 1024 ** 3).toFixed(2) + ' GB'
    : (file.size / 1e6).toFixed(2) + ' MB');
  function choose(next?:File) {
    if (!next) return;
    if (!acceptsMedia(next, proof)) {
      fail(explain({code:proof ? 'invalid_proof' : 'invalid_media'},en));
      return;
    }
    fail('');
    select(next);
  }
  return <div className={s.media}>
    <input type="file" hidden aria-label={label} ref={input} disabled={disabled}
      accept={proof ? '.jpg,.jpeg,.png,.webp' : '.mp4'}
      onChange={e => { choose(e.target.files?.[0]); e.target.value = ''; }}/>
    <button type="button" disabled={disabled} className={s.pick} onClick={() => input.current?.click()}
      onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (!disabled) choose(e.dataTransfer.files[0]); }}>
      {proof ? <ImagePlus size={21}/> : <FileVideo size={21}/>}
      <span><strong>{file?.name || (existing ? (en ? 'Keep current file' : '沿用已提交的文件') : label)}</strong>
        <small>{file ? fileSize + (sent ? ' · ' + (en ? sent + '% sent' : '已上传 ' + sent + '%') : '') : size}</small></span>
      {file || existing ? <Repeat2 size={17} aria-label={en ? 'Replace' : '更换'}/> : <span>{en ? 'Choose file' : '选择文件'}</span>}
    </button>
    {file && url && (proof ? <img alt={label} src={url}/> : <video controls playsInline preload="metadata" src={url}/>)}
    {file && <button className={s.remove} type="button" disabled={disabled} onClick={() => { select(); fail(''); }}>
      {existing ? en ? 'Keep original' : '恢复原文件' : en ? 'Remove' : '移除文件'}</button>}
    {error && <small role="alert">{error}</small>}
  </div>;
}

// Files are remembered for this window and account only, so a form closed by accident goes on where it was.
watchKeepsakeScope(forgetFiles);

const roles: Role[] = ['work','proof'];
const shareOf = (sent:number,total:number) => Math.min(99,Math.floor(100*sent/total));

// No upload before explicit submission. It stops when the account changes or the form closes, and goes on from the
// parts the server holds when the entry is sent again.
export function useUploads(owner:string,id:string,en:boolean) {
  const read = () => Object.fromEntries(roles.map(kind => [kind,keptFile(owner,id,kind)?.file])) as Partial<Record<Role,File>>;
  const [files,set] = useState(read);
  const [progress,percent] = useState<number|null>(null);
  const [code,fail] = useState('');
  const [retrying,wait] = useState(false);
  const active = useRef(false);
  const pending = useRef(false);
  const wake = useRef<() => void>(undefined);
  useEffect(() => { active.current = true; return () => { active.current = false; wake.current?.(); }; }, [owner,id]);
  function picker(kind:Role, saved?:string|null) {
    const slot = keptFile(owner,id,kind);
    return { kind, file:files[kind], saved, en, disabled:progress !== null,
      sent:slot?.next && progress === null ? shareOf(slot.next,slot.file.size) : 0,
      select:(file?:File) => { keepFile(owner,id,kind,file); set(read()); fail(''); }};
  }
  function pause(ms:number) {
    if (active.current) wait(true);
    return new Promise<void>(done => {
      const end = () => { window.clearTimeout(timer); window.removeEventListener('online',end); wake.current = undefined; done(); };
      const timer = window.setTimeout(end,ms);
      window.addEventListener('online',end);
      wake.current = end;
    });
  }
  async function upload(kind:Role,update:() => void) {
    if (demoMode) return 'private:preview';
    return sendFile(keptFile(owner,id,kind)!,{ pause, progress:update,
      stopped:() => !active.current || currentOwner() !== owner,
      send:(part,limit) => request<Sent>('contests/'+id+'/media',{kind,...part},'POST',AbortSignal.timeout(limit)) });
  }
  async function submit(fields:Record<string,unknown>,privateFilm:boolean,send:(fields:Record<string,unknown>)=>Promise<boolean>) {
    if (pending.current) return false;
    pending.current = true;
    fail('');
    const sending = roles.filter(kind => files[kind] && (kind === 'proof' || privateFilm));
    const total = sending.reduce((sum,kind) => sum + files[kind]!.size,0);
    function update() {
      if (!active.current) return;
      wait(false);
      percent(shareOf(sending.reduce((sum,kind) => sum + (keptFile(owner,id,kind)?.next ?? 0),0),total));
    }
    try {
      if (total) update();
      for (const kind of sending) fields[kind] = await upload(kind,update);
      if (!active.current || !await send(fields)) return false;
      discard();
      return true;
    } catch (error) {
      if (active.current) fail((error as {code?:string})?.code ?? 'network');
      return false;
    } finally {
      pending.current = false;
      if (active.current) percent(null);
    }
  }
  /** Sent, or given up by the person. */
  function discard() { for (const kind of roles) keepFile(owner,id,kind); }
  return {files, picker, submit, discard, progress, retrying, error:code && explain({code},en), again:canContinue(code)};
}
