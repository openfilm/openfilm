/**
 * A text's sentences, split as its language does, the first begun as a sentence is: what follows a lead in Spanish
 * ("Cómo: conecta…") starts in lower case. A connector's own words on how it is used are shown so, a step each.
 */
export function sentencesOf(text: string, lang: string): string[] {
  const said = text ? text[0]!.toLocaleUpperCase(lang) + text.slice(1) : text;
  return [...new Intl.Segmenter(lang, { granularity: 'sentence' }).segment(said)].map((s) => s.segment.trim()).filter(Boolean);
}
