/**
 * The person's ComfyUI, as Settings → Services → ComfyUI shows it (studio/server/providers/comfyui.mjs): where it is,
 * whether it answers there, and the workflows they brought, each a model for what it makes.
 */
import React from 'react';

/** A workflow kept: what it makes and takes, or why it cannot be run. */
export type ComfyWorkflow = {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'tts' | 'music' | 'sfx';
  /** it takes a prompt */
  prompt: boolean;
  /** how many pictures it is made from; `last`: the last is an end frame */
  pictures: number;
  last: boolean;
  size: { width: number; height: number } | null;
  seconds: number | null;
  problem?: undefined;
} | { id: string; name: string; problem: string; code?: ComfyRefusal; kind?: undefined };

/** Why a file is not a workflow that runs, when it is one of the usual two (said in the person's language):
 * `saved` — saved from ComfyUI, not exported for its API; `not-workflow` — not a workflow at all. */
export type ComfyRefusal = 'saved' | 'not-workflow';

/** What went wrong: the server's sentence, which refusal it is when it is one, and the file it was about. */
export interface ComfyProblem { message: string; code?: ComfyRefusal; file?: string }

export interface ComfyState {
  /** where it is: the address said, or where it was found (else where it usually is) */
  url: string;
  /** the address was said, not found */
  saved: boolean;
  /** what answers there: its version and graphics card; null while nothing does */
  running: { version: string; device: string; memory: number } | null;
  /** the folder the workflows are kept in */
  folder: string;
  workflows: ComfyWorkflow[];
}

async function call(path: string, method = 'GET', body?: unknown): Promise<ComfyState> {
  const res = await fetch(`/api/providers/comfyui${path}`, {
    method, cache: 'no-store',
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({})) as Partial<ComfyState> & { error?: string; code?: ComfyRefusal };
  if (!res.ok || !data.workflows) throw Object.assign(new Error(data.error ?? `HTTP ${res.status}`), { code: data.code });
  return data as ComfyState;
}

/**
 * The card's state and what can be done in it. `changed`: called after the workflows changed, so what each kind of
 * media is made with is read again (the providers' state).
 */
export function useComfyUI(changed: () => void) {
  const [state, setState] = React.useState<ComfyState | null>(null);
  const [problem, setProblem] = React.useState<ComfyProblem | null>(null);
  const [busy, setBusy] = React.useState(false);
  const after = React.useRef(changed);
  after.current = changed;
  const run = React.useCallback(async (job: Promise<ComfyState>, workflowsChanged = false, file?: string) => {
    setBusy(true);
    try {
      setState(await job);
      setProblem(null);
      if (workflowsChanged) after.current();
      return true;
    } catch (e) {
      setProblem({ message: e instanceof Error ? e.message : String(e), code: (e as { code?: ComfyRefusal }).code, file });
      return false;
    } finally { setBusy(false); }
  }, []);
  React.useEffect(() => { void run(call('')); }, [run]);
  return {
    state, problem, busy,
    /** asked again: whether ComfyUI answers now */
    check: () => run(call('')),
    /** where it is ('': where it usually is) */
    setAddress: (url: string) => run(call('', 'PUT', { url })),
    /** a workflow file added, named after the file */
    add: async (file: File) => run(call('/workflows', 'POST', { name: file.name, workflow: await file.text() }), true, file.name),
    rename: (id: string, name: string) => run(call(`/workflows/${encodeURIComponent(id)}`, 'PUT', { name }), true),
    remove: (id: string) => run(call(`/workflows/${encodeURIComponent(id)}`, 'DELETE'), true),
  };
}

export type ComfyUIHook = ReturnType<typeof useComfyUI>;
