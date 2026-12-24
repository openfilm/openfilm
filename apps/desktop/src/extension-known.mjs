/**
 * What the app and its extension for Chrome and Edge (../extension) both know: where on this computer they meet, and
 * which extension is ours.
 */

/** The app listens at the first of these that is free: the released app and one run from source can both be open. */
export const EXTENSION_PORTS = [21736, 21737, 21738, 21739, 21740];

/**
 * The extension's ids. A browser tells the app which extension asks, and nothing else can say so in its place. The one
 * loaded from a folder has the id that follows from the `key` in its manifest; a store gives it one of its own, which
 * is added here before it is published there.
 */
export const EXTENSION_IDS = ['lbhalcclcmbkjhfaoccjfanadmgplcip'];
