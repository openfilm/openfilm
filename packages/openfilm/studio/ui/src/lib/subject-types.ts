/** Shared with desktop chat without loading the Studio API. */
export type RoleKind = 'person' | 'object' | 'place';
export type RoleSubtype = 'product' | 'style' | 'other' | 'avatar';
export type SubjectType = RoleKind | RoleSubtype;
