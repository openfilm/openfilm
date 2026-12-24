// @ts-check
/** The text inserted by the picker and the stable id of the selected board card.
 * A filename can change when the card switches versions. Both board readers
 * keep only bindings still present in the editable prompt.
 * @param {unknown} prompt @param {unknown} value
 * @returns {{ name: string, from: string }[] | undefined}
 */
export function pictureRefs(prompt, value) {
  if (typeof prompt !== 'string' || !Array.isArray(value) || !prompt.includes('@')) return;
  const refs = new Map();
  for (const ref of value) {
    if (typeof ref?.from !== 'string' || !ref.from || ref.from.length > 64 ||
        typeof ref.name !== 'string' || !ref.name || ref.name.length > 1200) continue;
    // Match the same way as askedNode: @Hill [night.png] alone cannot keep @Hill alive.
    const token = '@' + ref.name;
    let at = prompt.indexOf(token);
    while (at >= 0 && prompt.startsWith(' [', at + token.length)) at = prompt.indexOf(token, at + token.length);
    if (at >= 0) refs.set(ref.name, ref.from);
  }
  if (refs.size) return [...refs].map(([name, from]) => ({ name, from }));
}
