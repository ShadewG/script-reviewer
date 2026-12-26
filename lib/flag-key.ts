/** The name of one finding, for dismissals: the same on the signed-in screens and for FOIA Sorter (R-3034). */
function simpleHash(text: string): string {
  let hash = 0;
  const str = text.slice(0, 120);
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash + char) | 0;
  }
  return Math.abs(hash).toString(36);
}

export function flagKey(type: string, line: number | undefined | null, text: string): string {
  return `${type}:${line ?? "na"}:${simpleHash(text)}`;
}
