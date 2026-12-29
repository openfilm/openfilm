import { randomUUID } from 'node:crypto';
import { resolveApplication } from './computer-target.mjs';

// Expose only the configured way to name the target. The same restriction applies
// to direct calls that bypass tools/list.
/** @typedef {NonNullable<import('openfilm/connectors').Local['target']>} Target */

/** @param {any[]} tools @param {Target} [target] */
export function targetTools(tools, target) {
  if (!target) return tools;
  const { key, exclude } = target;
  return tools.flatMap((tool) => {
    const schema = tool.inputSchema;
    if (schema?.properties?.[key]?.type !== 'string') return [];
    const properties = { ...schema.properties };
    for (const name of exclude) delete properties[name];
    const required = [...new Set([...(schema.required ?? []), key])];
    const closed = target.scope === 'application' ? { additionalProperties: false } : {};
    return [{ ...tool, inputSchema: { ...schema, properties, required, ...closed } }];
  });
}

/** @param {unknown} input @param {Target} [target] @param {any} [tool] */
export function targetError(input, target, tool) {
  if (!target) return null;
  const { key, exclude } = target;
  const args = /** @type {Record<string, unknown>} */ (input);
  const value = args?.[key];
  if (typeof value !== 'string' || !value.trim() || value.length > 160 || /[\p{Cc}\p{Cf}]/u.test(value)) {
    return `Identify the target with a single explicit "${key}" name.`;
  }
  if (exclude.some((k) => Object.hasOwn(args, k))) return `Use only "${key}" to select the target. Omit ${exclude.join(', ')}.`;
  if (target.scope === 'application') {
    const schema = tool?.inputSchema;
    if (Object.keys(args).some(k => !Object.hasOwn(schema?.properties ?? {}, k))) return 'Use only the arguments listed for this tool.';
    if (schema?.required?.some(k => !Object.hasOwn(args, k))) return 'Supply all required tool arguments.';
  }
  return null;
}

/**
 * @typedef {{ name: string, pid: number, path: string, started: string, bundle?: string, executable?: string }} Application
 * @typedef {{ owner?: object, conversation?: string, key?: string, turnSignal?: () => AbortSignal | undefined }} TargetContext
 * @typedef {{ id: string, title: string, tool: string, target: string, identity: string, path: string, signal: AbortSignal } & TargetContext} TargetRequest
 * @typedef {{ confirmTarget?: (request: TargetRequest) => Promise<'once' | 'session' | 'no'>,
 *   onTargetsChanged?: () => void, resolveTarget?: (query: string, signal: AbortSignal) => Promise<Application | undefined> }} TargetOptions
 */

/** @param {Application | undefined} app */
function identify(app) {
  if (!app?.pid || !Number.isSafeInteger(app.pid) || app.pid < 1 || !app.started || !app.path || !app.name
    || /[\p{Cc}\p{Cf}]/u.test(app.name + app.path + (app.bundle ?? ''))) {
    throw new Error('Open the application first and use its exact name, bundle ID or PID.');
  }
  if (app.pid === process.pid || app.path === process.execPath || /^dev\.openfilm\.desktop(\.|$)/i.test(app.bundle ?? '')) {
    throw new Error('OpenFilm cannot control its own approval window.');
  }
  return {
    application: app,
    canonical: app.bundle || app.executable || String(app.pid),
    identity: app.bundle || `PID ${app.pid}`,
    fingerprint: JSON.stringify([app.pid, app.started, app.path, app.bundle, app.name]),
    target: app.name, path: app.path,
  };
}

/** One session's desktop. Serialize native input and the first approval, never the other connectors.
 * @param {TargetOptions} options @param {TargetContext} context @param {(id: string) => void} stop */
export function applicationAccess(options, context, stop) {
  const { owner, conversation, key } = context;
  const resolve = options.resolveTarget ?? resolveApplication;
  const grants = new Map();
  // A new turn can request access again. Aliases in the current turn cannot re-prompt.
  const denied = new WeakMap();
  function refusals(turn) {
    if (!turn) return;
    if (!denied.has(turn)) denied.set(turn, new Set());
    return denied.get(turn);
  }
  const changed = () => { try { options.onTargetsChanged?.(); } catch { /* a listener's own trouble */ } };
  let tail = Promise.resolve();
  let revision = 0;

  function control(who, handle, action) {
    const grant = grants.get(handle);
    if (who !== owner || !grant || !['pause', 'resume', 'revoke'].includes(action)) return false;
    if (action === 'revoke') {
      refusals(context.turnSignal?.())?.add(grant.canonical);
      grants.delete(handle);
    }
    grant.paused = action === 'pause';
    if (action !== 'resume') {
      revision++;
      grant.current?.abort(new Error('Application access stopped by the user.'));
    }
    changed();
    return true;
  }

  return {
    targets(who) {
      if (who !== owner) return [];
      return [...grants.values()].map(({ id, handle, target, identity, path, session, current, paused }) =>
        ({ id, handle, target, identity, path, conversation, session, active: !!current && !current.signal.aborted, paused }));
    },
    control,
    forget(id) {
      for (const grant of grants.values()) {
        if (!id || grant.id === id) control(owner, grant.handle, 'revoke');
      }
    },
    run({ id, title, tool, query, signal }, call) {
      const turn = context.turnSignal?.();
      if (context.turnSignal) signal = AbortSignal.any([signal, turn ?? AbortSignal.abort()]);
      const queued = revision;
      const work = async () => {
        signal.throwIfAborted();
        if (revision !== queued) throw new Error('The pending application operation was cancelled.');
        const current = new AbortController();
        const scoped = AbortSignal.any([signal, current.signal]);
        let grant;
        // Called after MCP startup and live tool validation, immediately before dispatch.
        const authorize = async (check) => {
          const lookup = async () => {
            await check();
            scoped.throwIfAborted();
            return identify(await resolve(query, scoped));
          };
          const app = await lookup();
          scoped.throwIfAborted();
          if (revision !== queued) throw new Error('The pending application operation was cancelled.');
          if (refusals(turn)?.has(app.canonical)) throw new Error('Application access was denied for this turn.');
          for (const item of grants.values()) {
            if (item.id !== id || item.canonical !== app.canonical) continue;
            if (item.fingerprint === app.fingerprint) grant = item;
            else { grants.delete(item.handle); changed(); }
            break;
          }
          if (grant?.paused) throw new Error('Application access is paused. Wait for the user to resume it.');
          if (!grant) {
            const { target, identity, path } = app;
            const answer = await options.confirmTarget?.({ id, title, tool, target, identity, path, signal: scoped, owner, conversation, key });
            scoped.throwIfAborted();
            if (answer !== 'session' && answer !== 'once') {
              revision++;
              refusals(turn)?.add(app.canonical);
              throw new Error('Application access denied. Do not retry without a new request from the user.');
            }
            if ((await lookup()).fingerprint !== app.fingerprint) {
              throw new Error('The application changed while waiting for approval.');
            }
            scoped.throwIfAborted();
            grant = { id, handle: randomUUID(), ...app, session: answer === 'session', paused: false };
            grants.set(grant.handle, grant);
          }
          grant.current = current;
          changed();
          scoped.throwIfAborted();
          return app;
        };
        // MCP cancellation is advisory. Stop the per-session process on interruption as well.
        const stopped = Promise.withResolvers();
        const cancel = () => { stopped.reject(scoped.reason); stop(id); };
        scoped.addEventListener('abort', cancel, { once: true });
        try {
          const result = await Promise.race([call(scoped, authorize), stopped.promise]);
          scoped.throwIfAborted();
          return result;
        } finally {
          scoped.removeEventListener('abort', cancel);
          if (grant?.current === current) {
            grant.current = undefined;
            if (!grant.session) grants.delete(grant.handle);
            changed();
          }
        }
      };
      const task = tail.then(work);
      tail = task.then(() => {}, () => {});
      return task;
    },
  };
}
