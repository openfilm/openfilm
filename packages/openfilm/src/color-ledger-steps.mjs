import { gradeZh } from './i18n/color-ledger.zh-CN.mjs';
import { chainOf, withChain, detachedLuts, isImportedLut, lutParts, mixCubeText, OFFICIAL_LOOKS } from './color/index.mjs';

// Always blend the original screen LUT (which can already encode a preset's
// own strength), never the result of the previous drag. Keep every source and
// previously referenced file immutable for other clips and for undo.
export function scaleLinkedLuts(sources, amount, read, files, digest) {
  return sources.map(path => {
    if (!path.endsWith('.cube') || amount === 1) return path;
    const source = read(path);
    if (source == null) throw new Error(gradeZh.lutRead + path);
    const text = mixCubeText(source, amount);
    // Keep the rendered bytes addressable independently of inspector mixes, but
    // let readers with just the URL recover the original and the effective mix.
    const { file, strength, skin } = lutParts(path);
    const percent = Number((strength * amount).toFixed(6));
    const target = file.replace(/\.cube$/i, `~of-${digest(text)}~${percent}-${skin}.cube`);
    const old = read(target);
    if (old != null && old !== text) throw new Error(gradeZh.lutChanged);
    if (old == null && !files.some(f => f.path === target)) files.push({ path: target, text });
    return target;
  });
}

const linksOf = (clip, entry) => clip.links?.[entry.filterId] ?? entry.linkedAfterUrls ?? [];

// A virtual chain retains the slots of bypassed layers. Active URLs always come
// from film.html, including unregistered layers, shot grades and screen LUTs.
function clipState(clip, entries) {
  const id = clip.id;
  const urls = chainOf(clip.style);
  const scope = Object.values(entries).filter(e => e.scopeClipIds?.includes(id) || urls.includes(e.layerPath));
  const disabled = scope.filter(e => e.disabledClipIds?.includes(id) && !urls.includes(e.layerPath));
  const detached = detachedLuts(clip.style);
  // Resolve each active link against the real chain before adding hidden slots.
  // A bypassed owner keeps exactly the version it wore when it was disabled.
  const links = {};
  for (const entry of scope) {
    const original = entry.linkedAfterUrls ?? [];
    if (!original.some(isImportedLut)) continue;
    // A peer can bring the original back alongside this clip's retuned copy.
    // Prefer the last recorded assignment while it is still in the chain.
    const previous = entry.lutLinks?.[id] ?? original;
    const actual = disabled.includes(entry) ? previous : previous.flatMap(path => {
      if (!isImportedLut(path)) return [path];
      if (detached.includes(entry.filterId)) return [];
      if (urls.includes(path)) return [path];
      const tuned = urls.findLast(url => isImportedLut(url) && lutParts(url).file === lutParts(path).file);
      return tuned ? [tuned] : [];
    });
    if (!same(actual, original)) links[entry.filterId] = actual;
  }
  // A visible LUT with only bypassed owners was imported independently. Do
  // not merge its live reference into a hidden slot with the very same URL.
  const active = new Set(scope.filter(e => urls.includes(e.layerPath)).flatMap(e => linksOf({ links }, e)));
  for (const entry of disabled) {
    const saved = linksOf({ links }, entry);
    const hidden = saved.filter(url => !isImportedLut(url) || !urls.includes(url) || active.has(url));
    if (hidden.length !== saved.length) links[entry.filterId] = hidden;
  }
  const slots = disabled.flatMap(e => [e.layerPath, ...linksOf({ links }, e)].map(url => ({ url, index: e.slots?.[id]?.[url] })));
  for (const { url, index } of slots.sort((a, b) => (a.index ?? Infinity) - (b.index ?? Infinity))) {
    if (urls.includes(url)) continue;
    const boundary = urls.findIndex(u => /^looks\/(shot-|out-)/.test(u));
    urls.splice(index ?? (boundary >= 0 && url.startsWith('looks/fx-') ? boundary : urls.length), 0, url);
  }
  const style = scope.find(e => e.styleClipIds?.includes(id));
  return { id, urls, styleFamily: style && family(style), off: disabled.map(e => e.filterId).sort(), locked: scope.filter(e => e.lockedClipIds?.includes(id)).map(e => e.filterId).sort(), detached, links };
}

function visibleUrls(clip, entries) {
  const hidden = new Set(clip.off.flatMap(id => [entries[id].layerPath, ...linksOf(clip, entries[id])]));
  for (const e of Object.values(entries)) {
    if (clip.urls.includes(e.layerPath) && !clip.off.includes(e.filterId)) for (const u of linksOf(clip, e)) hidden.delete(u);
  }
  return clip.urls.filter(u => !hidden.has(u));
}

function updateList(list, value, on) {
  const next = list.filter(v => v !== value);
  if (on) next.push(value);
  return next.sort();
}

function valueOf(entry) {
  const { filterId, label, layerPath, origin, presetId, baseParams, amount, reason, styleBatch, agentId, paramsDigest, restoredDigest, editedByPerson, groupScope, linkedAfterUrls, lutSources } = entry;
  return { filterId, label, layerPath, origin, presetId, baseParams, amount, reason, styleBatch, agentId, paramsDigest, restoredDigest, editedByPerson, groupScope, linkedAfterUrls, lutSources };
}

const conflict = error => ({ ok: false, statusCode: 409, error });
const invalid = error => ({ ok: false, statusCode: 400, error });
const family = e => e.familyId || e.filterId;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Stage the row as a single film edit. Keep each toggle's own inverse because
// the existing undo queue can resume at any item after a transport failure.
function planRow(film, entries, body, opts, api) {
  const { eventId, action } = body;
  if (body.actor?.type === 'agent' || typeof eventId !== 'string' || !/^[a-zA-Z0-9-]{1,96}$/.test(eventId) ||
      !Array.isArray(action.items) || !action.items.length) return invalid(gradeZh.bulkRequest);
  const items = action.items.map(item => [item?.filterId, item?.clipId, item?.enabled]);
  const inverseActions = items.map((_, i) => ({ kind: 'undo-step', eventId: i === items.length - 1 ? eventId : `${eventId}:${i}` }));
  const prior = opts.history?.(eventId);
  if (prior) {
    if (prior.actor !== 'user' || !same(prior.rowItems, items)) return conflict(gradeZh.duplicateOperation);
    return { ok: true, noop: true, kind: action.kind, inverseActions };
  }
  if (action.receiptOnly) return conflict(gradeZh.missingReceipt);
  const draft = structuredClone(film);
  const clips = new Map(api.visualColorClipPairs(draft).map(({ clip }) => [clip.id, clip]));
  const state = { ...entries };
  const events = [], styles = new Map();
  for (const [i, [filterId, clipId, enabled]] of items.entries()) {
    const clip = clips.get(clipId);
    const entry = Object.hasOwn(state, filterId) && state[filterId];
    if (!clip || !entry || !entry.scopeClipIds.includes(clipId) || chainOf(clip.style).includes(entry.layerPath) === enabled) return conflict(gradeZh.rowChanged);
    const id = inverseActions[i].eventId;
    if (opts.history?.(id)) return conflict(gradeZh.duplicateOperation);
    const plan = planSerialEdit(draft, state, { eventId: id, action: { kind: 'toggle', filterId, clipId, enabled } }, opts, api);
    if (!plan.ok) return plan;
    const after = plan.ledgerEvent.serial.after[0];
    const slots = Object.fromEntries(after.urls.map((url, index) => [url, index]));
    state[filterId] = { ...entry, disabledClipIds: updateList(entry.disabledClipIds ?? [], clipId, !enabled),
      slots: { ...entry.slots, [clipId]: slots }, lutLinks: { ...entry.lutLinks, [clipId]: after.links[filterId] } };
    for (const change of plan.styles) {
      clip.style = change.style;
      styles.set(clipId, change);
    }
    events.push(plan.ledgerEvent);
  }
  const ledgerEvent = events.pop();
  ledgerEvent.rowItems = items;
  return { ok: true, kind: action.kind, ledgerEvent, events, inverseActions,
    styles: [...styles.values()], affectedClipIds: [...styles.keys()], summaryLabel: gradeZh.toggleRow };
}

/** A step is reversible without accepting caller-provided styles, paths or CTF text.
 * The only undo input is the ID of the persisted event. Recheck its post-state
 * before reversing so a later external edit or lock cannot be overwritten. */
export function planSerialEdit(film, entries, body, opts, api) {
  const { action } = body;
  const actor = body.actor?.type === 'agent' ? 'agent' : 'user';
  const agentId = body.agentId || body.actor?.agentId;
  const pairs = api.visualColorClipPairs(film);
  const byClip = new Map(pairs.map(p => [p.clip.id, p]));
  const byLayer = new Map(Object.values(entries).map(e => [e.layerPath, e]));
  const eventId = api.makeColorEventId(body.eventId, opts.randomFilterId || Math.random().toString(16).slice(2));
  if (action.kind === 'toggle-row') return planRow(film, entries, body, opts, api);
  const undo = action.kind === 'undo-step';
  const files = [];
  let step;
  if (undo) {
    if (actor !== 'user') return conflict(gradeZh.userUndo);
    // A retry can arrive after the write succeeded but the response was lost.
    const committed = body.eventId && opts.history?.(eventId);
    if (committed) {
      if (committed.actor !== actor || !committed.undoOf || committed.undoOf !== action.eventId) return conflict(gradeZh.duplicateOperation);
      return { ok: true, noop: true, kind: committed.serial.kind, filterId: committed.filterId,
        affectedClipIds: committed.clipIds, inverseAction: { kind: 'undo-step', eventId } };
    }
    const prior = opts.history?.(action.eventId);
    if (!prior && action.ifCommitted === true) return { ok: true, noop: true, kind: 'undo-step' };
    if (!prior?.serial || prior.actor !== 'user') return conflict(gradeZh.missingUndo);
    const s = prior.serial;
    for (const clip of s.after) {
      const found = byClip.get(clip.id);
      if (!found || found.track.locked || !same(clipState(found.clip, entries), { id: clip.id, urls: clip.urls, styleFamily: clip.styleFamily, off: clip.off, locked: clip.locked, detached: clip.detached ?? [], links: clip.links ?? {} })) return conflict(gradeZh.staleChain);
    }
    for (const change of s.changes) {
      const { to, from } = change;
      for (const e of [to, from]) {
        const current = entries[e.filterId];
        if (!current || (e === from && to.filterId === from.filterId)) continue;
        if (current.paramsDigest !== e.paramsDigest || current.label !== e.label) return conflict(gradeZh.staleParams);
      }
      if (['adjust-param', 'amount', 'rename'].includes(s.kind) && to.filterId === from.filterId && entries[to.filterId].scopeClipIds.some(id => !change.ids.includes(id))) return conflict(gradeZh.staleSharing);
    }
    step = { ...s, before: s.after, after: s.before, reverse: !s.reverse,
      changes: s.changes.map(c => ({ ...c, from: c.to, to: c.from, event: c.inverse, inverse: c.event })) };
  } else {
    const entry = Object.hasOwn(entries, action.filterId) && entries[action.filterId];
    if (!entry) return { ok: false, statusCode: 404, error: gradeZh.missingFilter };
    const scope = pairs.filter(({ clip }) => entry.scopeClipIds?.includes(clip.id) || chainOf(clip.style).includes(entry.layerPath)).map(p => p.clip.id);
    const source = action.clipId || action.sourceClipId;
    const ids = action.allClips === true ? scope : Array.isArray(action.clipIds) ? [...new Set(action.clipIds)] : source ? [source] : scope.length === 1 ? scope : [];
    if (!ids.length || (source && !ids.includes(source))) return invalid(gradeZh.scopeRequired);
    if (action.kind === 'lock' && (actor !== 'user' || typeof action.locked !== 'boolean')) return conflict(gradeZh.userLock);
    if (action.kind === 'move' && ![-1, 1].includes(action.direction)) return invalid(gradeZh.invalidDirection);
    if (action.kind === 'toggle' && typeof action.enabled !== 'boolean') return invalid(gradeZh.enableRequired);
    const groups = new Map();
    const before = [];
    const after = [];
    const preset = OFFICIAL_LOOKS.find(p => p.id === action.presetId);
    if (action.kind === 'replace-style' && !preset) return invalid(gradeZh.missingLook);
    for (const id of ids) {
      const found = byClip.get(id);
      if (!found) return invalid(gradeZh.clipMissing + id);
      if (found.track.locked) return conflict(gradeZh.lockedTrack);
      const old = clipState(found.clip, entries);
      const next = structuredClone(old);
      const nodes = next.urls.map(url => byLayer.get(url)).filter(Boolean);
      const current = nodes.find(e => e.filterId === entry.filterId) || nodes.find(e => family(e) === family(entry))
        || (['amount', 'adjust-param', 'rename'].includes(action.kind) && scope.includes(id) ? entry : null);
      if (!current) return conflict(gradeZh.missingStep);
      const fid = current.filterId;
      const index = nodes.indexOf(current);
      const isLocked = old.locked.includes(fid);
      if (isLocked && !['lock', 'lock-manual'].includes(action.kind)) return conflict(gradeZh.lockedStep);
      if (action.kind === 'amount' && api.hasFixedCtfStrength(current)) return invalid(gradeZh.fixedStrength);
      if (action.kind === 'move') {
        next.styleFamily ??= family(nodes.at(-1));
        const adjacent = nodes[index + action.direction];
        if (!adjacent || old.locked.includes(adjacent.filterId)) return conflict(gradeZh.blockedMove);
        const a = next.urls.indexOf(current.layerPath), b = next.urls.indexOf(adjacent.layerPath);
        [next.urls[a], next.urls[b]] = [next.urls[b], next.urls[a]];
        const linked = new Set(nodes.flatMap(n => linksOf(old, n)));
        const ordered = [...new Set(next.urls.flatMap(u => byLayer.has(u) ? linksOf(old, byLayer.get(u)) : []))];
        next.urls = next.urls.map(u => linked.has(u) ? ordered.shift() : u);
      } else if (action.kind === 'remove') {
        const discard = new Set(linksOf(old, current));
        for (const node of nodes) if (node !== current) for (const url of linksOf(old, node)) discard.delete(url);
        next.urls = next.urls.filter(url => url !== current.layerPath && !discard.has(url));
        next.off = updateList(next.off, fid, false);
        next.detached = next.detached.filter(id => id !== fid);
        delete next.links[fid];
        if (next.styleFamily === family(current)) delete next.styleFamily;
      } else if (action.kind === 'lock') {
        next.locked = updateList(next.locked, fid, action.locked);
      } else if (action.kind === 'lock-manual') {
        for (const n of nodes) if (n.origin === 'user' || n.editedByPerson) next.locked = updateList(next.locked, n.filterId, true);
      } else if (action.kind === 'toggle') {
        next.off = updateList(next.off, fid, !action.enabled);
      } else if (action.kind === 'replace-style') {
        if (actor === 'agent' && (current.origin !== 'agent' || current.editedByPerson)) return conflict(gradeZh.protectedStep);
        if (index !== nodes.length - 1 || next.off.includes(fid) || (next.styleFamily && next.styleFamily !== family(current))) return conflict(gradeZh.lastStepOnly);
      }
      if (!groups.has(current)) groups.set(current, []);
      groups.get(current).push(id);
      before.push(old);
      after.push(next);
    }
    step = { kind: action.kind, sourceClipId: source, before, after, changes: [] };
    for (const [current, targets] of groups) {
      const from = valueOf(current);
      const to = { ...from };
      const style = action.kind === 'replace-style';
      const editValue = style || ['amount', 'adjust-param', 'rename'].includes(action.kind);
      const fork = editValue && (style || pairs.some(({ clip }) => !targets.includes(clip.id) && (current.scopeClipIds?.includes(clip.id) || chainOf(clip.style).includes(current.layerPath))));
      if (fork) {
        const base = opts.randomFilterId || Math.random().toString(16).slice(2, 12);
        to.filterId = step.changes.length ? `${base}-${step.changes.length}` : base;
        to.layerPath = `looks/fx-${to.filterId}.ctf`;
        if (entries[to.filterId] || opts.readText?.(to.layerPath) != null) return conflict(gradeZh.existingFile);
      }
      let event, inverse;
      if (editValue) {
        if (style) {
          to.label = preset.names?.['zh-CN'] || preset.name;
          to.presetId = preset.id;
          to.baseParams = Object.fromEntries(['adjust', 'curves', 'hsl', 'hueCurves', 'wheels'].filter(k => preset[k] && preset.includes?.[k] !== false).map(k => [k, preset[k]]));
          to.linkedAfterUrls = [];
          delete to.lutSources;
          to.reason = null;
          to.origin = actor;
          to.agentId = agentId;
          to.editedByPerson = false;
          event = { type: 'filter.style', presetId: to.presetId };
          inverse = { type: 'filter.style', presetId: from.presetId };
        } else {
          const temp = { ...current, scopeClipIds: targets };
          const result = api.planBase(film, { entries: { [from.filterId]: temp } }, { ...body, action: { ...action, filterId: from.filterId } }, opts);
          if (!result.ok) return result;
          if (result.noop) continue;
          event = result.ledgerEvent;
          inverse = { ...event, ...result.inverseEvent, from: event.to, to: event.from, fromPoints: event.toPoints, toPoints: event.fromPoints, previousAmount: to.amount };
          to.amount = result.amount;
          to.label = result.label;
          to.baseParams = event.baseParams || from.baseParams;
          if (actor === 'user' && action.kind !== 'rename') to.editedByPerson = true;
        }
        if (action.kind === 'amount' && from.linkedAfterUrls?.some(url => url.endsWith('.cube'))) {
          to.lutSources = from.lutSources || from.linkedAfterUrls;
          try { to.linkedAfterUrls = scaleLinkedLuts(to.lutSources, to.amount, opts.readText, files, api.contentDigest); }
          catch (error) { return invalid(error.message); }
          for (const clip of after.filter(c => targets.includes(c.id))) {
            clip.urls = [...new Set(clip.urls.flatMap(url => {
              const i = from.linkedAfterUrls.indexOf(url);
              if (i < 0 || !linksOf(clip, from).includes(url)) return [url];
              const shared = clip.urls.some(u => u !== from.layerPath && byLayer.has(u) && linksOf(clip, byLayer.get(u)).includes(url));
              return shared ? [url, to.linkedAfterUrls[i]] : [to.linkedAfterUrls[i]];
            }))];
          }
        }
        if (fork) {
          to.groupScope = 'clip';
          for (const clip of after.filter(c => targets.includes(c.id))) {
            clip.urls = clip.urls.map(url => url === from.layerPath ? to.layerPath : url);
            if (style) clip.urls = clip.urls.filter(url => !linksOf(clip, from).includes(url) || clip.urls.some(u => byLayer.has(u) && linksOf(clip, byLayer.get(u)).includes(url)));
            clip.off = clip.off.map(fid => fid === from.filterId ? to.filterId : fid).sort();
            // A clip-only edit changes the step ID, not who owns its LUT.
            clip.detached = clip.detached.flatMap(fid => fid !== from.filterId ? [fid] : style ? [] : [to.filterId]);
            if (!style && clip.links[from.filterId]) clip.links[to.filterId] = clip.links[from.filterId];
            delete clip.links[from.filterId];
          }
        }
        const oldText = action.kind === 'rename' ? opts.readText?.(from.layerPath) : null;
        const text = oldText != null ? api.relabelFx(oldText, to) : api.buildFxCtfText(to.baseParams, to.amount, to.filterId, to);
        to.paramsDigest = api.contentDigest(text);
        for (const id of targets) if (api.isStillColorClip(byClip.get(id).clip) && api.stillUnsupportedReasons(to.layerPath, text).length) return invalid(gradeZh.unsupportedStill);
      } else if (action.kind === 'remove') {
        event = { type: 'filter.removed', originOfFilter: from.origin, presetId: from.presetId, avoidAll: action.allClips === true };
        inverse = { type: 'filter.restored' };
      } else {
        const type = { toggle: 'filter.toggled', lock: 'filter.lock', 'lock-manual': 'filter.lock', move: 'filter.moved' }[action.kind];
        if (!type) return invalid(gradeZh.unknownOperation);
        event = inverse = { type };
      }
      step.changes.push({ ids: targets, familyId: family(current), from, to, event, inverse });
    }
    if (!step.changes.length) return { ok: true, kind: action.kind, noop: true, ledgerEvent: null, inverseEvent: null, filterId: entry.filterId, styles: [], files: [], affectedClipIds: ids };
  }
  const events = [], afterEvents = [], styles = [];
  const updated = { ...entries };
  for (const { ids, from, to, event } of step.changes) {
    const fork = from.filterId !== to.filterId;
    if (!fork && !same(from.linkedAfterUrls, to.linkedAfterUrls)) {
      updated[to.filterId] = to;
      events.push({ ...to, type: 'filter.added', clipIds: [], internal: true });
    }
    if (fork) {
      updated[to.filterId] = to;
      events.push({ type: 'filter.superseded', filterId: from.filterId, clipIds: ids, supersededBy: to.filterId, internal: true });
    }
    if (fork || ['amount', 'adjust-param', 'rename'].includes(step.kind)) {
      if (!fork || !entries[to.filterId]) {
        const oldText = step.kind === 'rename' ? opts.readText?.(from.layerPath) : null;
        files.push({ path: to.layerPath, text: oldText != null ? api.relabelFx(oldText, to) : api.buildFxCtfText(to.baseParams, to.amount, to.filterId, to) });
      }
      if (fork) {
        // Reattach an existing file without rewriting its metadata or changing
        // the other clips' hand-tuned flag and deletion preferences.
        if (entries[to.filterId]) events.push({ type: 'filter.toggled', filterId: to.filterId, clipIds: ids, enabled: true, internal: true });
        else events.push({ ...to, type: 'filter.added', clipIds: ids, internal: true });
        const off = step.after.filter(c => ids.includes(c.id) && c.off.includes(to.filterId)).map(c => c.id);
        if (fork && off.length) events.push({ type: 'filter.toggled', filterId: to.filterId, clipIds: off, enabled: false, internal: true });
      }
    }
    if (event.type === 'filter.restored') {
      const off = step.after.filter(c => ids.includes(c.id) && c.off.includes(to.filterId)).map(c => c.id);
      if (off.length) afterEvents.push({ type: 'filter.toggled', filterId: to.filterId, clipIds: off, enabled: false, internal: true });
    }
    const groups = step.kind === 'toggle' ? [true, false] : [undefined];
    for (const enabled of groups) {
      const clipIds = enabled === undefined ? ids : ids.filter(id => step.after.find(c => c.id === id).off.includes(to.filterId) === !enabled);
      if (clipIds.length) {
        const detail = fork && step.reverse ? { type: 'filter.rejoined', previousFilterId: from.filterId } : event;
        events.push({ ...detail, actor, agentId, filterId: to.filterId, label: to.label, clipIds, enabled, amount: to.amount, paramsDigest: to.paramsDigest, sourceClipId: step.sourceClipId });
      }
      // A user params/amount event normally marks the step hand-tuned. Undo
      // must restore the prior flag so the agent can still identify pure AI.
      if (!fork && step.reverse && !to.editedByPerson && ['adjust-param', 'amount'].includes(step.kind)) {
        afterEvents.push({ ...to, type: 'filter.added', clipIds: [], internal: true, restoredDigest: to.paramsDigest });
      }
    }
  }
  for (const clip of step.after) {
    const current = byClip.get(clip.id).clip;
    const chain = clip.shown ?? visibleUrls(clip, updated);
    if (!same(chainOf(current.style), chain) || (clip.detached && !same(detachedLuts(current.style), clip.detached))) {
      styles.push({ id: clip.id, style: withChain(current.style, chain, clip.detached) });
    }
  }
  const ledgerEvent = events.pop();
  Object.assign(ledgerEvent, { eventId, serial: step, at: opts.nowIso });
  if (undo) ledgerEvent.undoOf = action.eventId;
  const first = step.changes[0].to;
  const label = { remove: gradeZh.remove, toggle: ledgerEvent.enabled ? gradeZh.enable : gradeZh.disable, lock: gradeZh.lock, 'lock-manual': gradeZh.lockManual, move: gradeZh.move, 'replace-style': gradeZh.lastStyle, amount: gradeZh.strength, 'adjust-param': gradeZh.parameters, rename: gradeZh.rename }[step.kind];
  const remainingClipIds = (entries[first.filterId]?.scopeClipIds || []).filter(id => !step.after.some(c => c.id === id));
  return { ok: true, kind: step.kind === 'remove' && step.reverse ? 'restore' : step.kind, filterId: first.filterId, label: first.label, amount: first.amount, layerPath: first.layerPath, origin: first.origin,
    affectedClipIds: step.after.map(c => c.id), remainingClipIds, files, styles, ledgerEvent, events, afterEvents,
    inverseAction: { kind: 'undo-step', eventId }, summaryLabel: gradeZh.stepSummary(step.reverse ? '撤销' : '', label, first.label),
    paramGroup: ledgerEvent.paramGroup, paramKey: ledgerEvent.paramKey, paramLabel: ledgerEvent.paramLabel,
    paramFrom: ledgerEvent.from, paramTo: ledgerEvent.to };
}
