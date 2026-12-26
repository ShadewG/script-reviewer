import { extractLatestVersion } from "./utils/extract-latest-version";
import { normalizeScriptForAnalysis } from "./utils/normalize-script";

/** R-3034: is a check made on the standalone page certainly about this Sorter script? Only two things count: it was
 *  imported from the same Google Doc, or its whole text is the same. A likeness is not enough. Pure, no database. */
export const MIN_SAME = 500; // shorter texts ("test", a single intro line) match too easily

export const docIdOf = (url: string | null | undefined) => url?.match(/\/d\/([A-Za-z0-9_-]{20,})/)?.[1] ?? null;
export const flat = (text: string) => text.replace(/\s+/g, " ").trim();
/** The script as the standalone page would have stored it, spacing aside. */
export const asStored = (text: string) => flat(normalizeScriptForAnalysis(extractLatestVersion(text)));

export function matchOf(review: { sourceUrl: string | null; scriptText: string }, docIds: string[], texts: string[]): "doc" | "text" | null {
  const id = docIdOf(review.sourceUrl);
  if (id && docIds.includes(id)) return "doc";
  const own = flat(review.scriptText);
  return own.length >= MIN_SAME && texts.includes(own) ? "text" : null;
}
