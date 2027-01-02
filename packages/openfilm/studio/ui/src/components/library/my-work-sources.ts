/** Match a contribution with its original asset, using the same stable names as the library publishers. */
import React from 'react';
import { isMaterialKind, type Material } from '@/i18n/materials';
import { useBrands } from '@/lib/library-brands';
import { TOOL_PUBLISH } from '@/lib/library-kinds';
import { namesOf, useOwnProfileSeen } from '@/lib/community-profiles';
import { subjectType, useRoles } from '@/lib/library-roles';
import { useLibraryWall } from '@/lib/library-wall';
import type { Work } from '@/lib/community-share';
import { useOwnPacks } from '@/lib/own-packs';
import { closePlugins } from '@/lib/plugins-window';
import { sideHistory } from '@/lib/side-history';
import { packName } from '@/lib/subject-share';
import { useKeptLooks } from '../library-page/kept-look';
import { publishMaterial } from '../library-page/material-cells';
import { canGiveSubject, publishSubject, type Given } from '../library-page/new-role';
import { selectSubjectSection } from '../library-page/subject-sections';
import { keptLookName } from '../library-page/standing';
import { brandThing, fileThing, roleThing, type Thing } from '../library-page/things';
import { localAssetKey } from './my-works';

export interface WorkSource { title: string; category: string; subjectKind?: Work['subjectKind']; start: () => void }
export function openWorkLibrary(place: Material | 'role' | 'brand' | 'connector') {
  closePlugins();
  sideHistory.open({ page: 'library', place, at: place === 'connector' ? TOOL_PUBLISH : '' });
}

export function shareSubjectOfType(type: NonNullable<Work['subjectKind']> | '', thing?: Given) {
  openWorkLibrary(type === 'brand' ? 'brand' : 'role');
  if (type !== 'brand') selectSubjectSection(type);
  publishSubject(type, thing);
}

export function useWorkSources() {
  const profile = useOwnProfileSeen()?.profile;
  const roles = useRoles();
  const brands = useBrands();
  const packs = useOwnPacks();
  const { byPath } = useLibraryWall();
  const looks = useKeptLooks();
  return React.useMemo(() => {
    const owners = namesOf(profile);
    const sources = new Map<string, WorkSource>();
    const subject = (thing: Given) => {
      if (!canGiveSubject(thing)) return;
      const id = thing.kind === 'brand' ? thing.brand.id : thing.role.id;
      const subjectKind = thing.kind === 'brand' ? 'brand' : subjectType(thing.role);
      const source: WorkSource = { title: thing.name, category: 'subject', subjectKind, start: () => shareSubjectOfType(subjectKind, thing) };
      sources.set(`openfilm.subject-draft:${thing.key}`, source);
      sources.set(`packs/${packName(id)}`, source);
    };
    for (const role of roles ?? []) subject(roleThing(role));
    for (const brand of brands?.list ?? []) subject(brandThing(brand));

    const material = (kind: Material, thing: Thing, shared?: string) => {
      const source = { title: thing.name, category: kind, start: () => {
        openWorkLibrary(kind);
        publishMaterial(kind, thing);
      } };
      sources.set(`openfilm.material-draft:${thing.key}`, source);
      if (shared) sources.set(`${kind}/${shared}`, source);
    };
    for (const look of looks) material('text', look, keptLookName(look.item.id));
    for (const pack of packs) {
      if (!isMaterialKind(pack.kind)) continue;
      for (const [path, name] of Object.entries(pack.shared ?? {})) {
        const file = byPath.get(path);
        if (file && !file.bundle) material(pack.kind, fileThing(file), name);
      }
    }
    const sourceOf = (key: string, by?: string) => {
      const path = /^openfilm\.material-draft:f:(.+)$/.exec(key)?.[1];
      if (path && !sources.has(key)) {
        const file = byPath.get(path);
        const kind = packs.find(pack => path.startsWith(pack.path + '/'))?.kind;
        if (file && !file.bundle && kind && isMaterialKind(kind)) material(kind, fileThing(file));
      }
      // Only the cloud key includes the publisher's account prefix.
      return sources.get(localAssetKey(key, owners, by));
    };
    // A draft may start with an imported folder and continue with individual files.
    const mediaIn = (paths: string[], left: string[]) => {
      const chosen = new Set(paths);
      const excluded = new Set(left);
      const kinds = new Set<'image' | 'video' | 'audio'>();
      for (const [path, file] of byPath) {
        if (excluded.has(path) || file.bundle) continue;
        if (!chosen.has(path) && !path.startsWith(paths[0] + '/')) continue;
        if (file.kind === 'image' || file.kind === 'video' || file.kind === 'audio') kinds.add(file.kind);
      }
      return [...kinds];
    };
    return { sourceOf, mediaIn };
  }, [roles, brands, packs, byPath, looks, profile]);
}
