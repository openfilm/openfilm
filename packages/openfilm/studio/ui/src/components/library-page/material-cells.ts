/** Which window of one's own materials is open (MaterialWindows): one is made, or one is given to the Community. */
import type { Material } from '@/i18n/materials';
import { withAccount } from '@/lib/sign-in-gate';
import { cell } from './cell';
import type { Thing } from './things';

export type MaterialWindow = { what: 'make'; kind: Material } | { what: 'publish'; kind: Material; /** none: which one is asked first */ thing?: Thing | undefined };
export const materialCell = cell<MaterialWindow | null>(null);
export const makeMaterial = (kind: Material): void => materialCell.set({ what: 'make', kind });
export const publishMaterial = (kind: Material, thing?: Thing): void => withAccount('publish', () => materialCell.set({ what: 'publish', kind, thing }));
