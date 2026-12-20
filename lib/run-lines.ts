import { createHash } from "node:crypto";
import { normalizeScriptForAnalysis } from "./utils/normalize-script";

/** R-8202: how a script or a cut from FOIA Sorter maps to the numbered lines the checks read, and back. Pure, no database. */
export interface RunSegment { id: string; text: string; start_s?: number | null; end_s?: number | null }
export interface StoredSegment { id: string; start_s?: number | null; end_s?: number | null; lines: [number, number] }

/** The hash of what was checked. The caller can work it out itself: sha256 of each segment's text, whitespace runs made
 *  one space and trimmed, empty ones left out, joined with "\n". Ids and times do not count. */
export function textHash(segments: { text: string }[]): string {
  return createHash("sha256").update(segments.map((s) => s.text.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n")).digest("hex");
}

/** One segment can take several lines (long ones are split), but a line never holds two segments. */
export function toScript(segments: RunSegment[]): { script: string; segments: StoredSegment[] } {
  const lines: string[] = [], stored: StoredSegment[] = [];
  for (const s of segments) {
    const own = normalizeScriptForAnalysis(s.text.replace(/\s+/g, " ")).split("\n").filter(Boolean);
    if (!own.length) continue;
    stored.push({ id: s.id, start_s: s.start_s ?? null, end_s: s.end_s ?? null, lines: [lines.length + 1, lines.length + own.length] });
    lines.push(...own);
  }
  return { script: lines.join("\n"), segments: stored };
}

/** Same length in and out, so a place found in the plain text is the same place in the original. */
const plain = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\s/g, " ").toLowerCase();
const trimQuote = (s: string) => s.replace(/\s+/g, " ").trim().replace(/^["'\u201c\u2018]+|["'\u201d\u2019]+$/g, "").replace(/^(\.\.\.|\u2026)\s*|\s*(\.\.\.|\u2026)$/g, "").trim();

/** Where a flag belongs. `quote` is only set when those exact words are in the segment: then the caller can mark them.
 *  With no exact match the flag still points at the segment of its line, and `quote` is null. Neither = about the whole text.
 *  `segmentText` is the segment as it was checked, for claims the check put in its own words. */
export function placeFlag(script: string, segments: StoredSegment[], flag: { line?: number; text?: string }): { segmentId: string | null; quote: string | null; segmentText: string | null; start_s: number | null; end_s: number | null } {
  const lines = script.split("\n");
  const textOf = (s: StoredSegment) => lines.slice(s.lines[0] - 1, s.lines[1]).join(" ");
  const answer = (s: StoredSegment | undefined, quote: string | null) => ({ segmentId: s?.id ?? null, quote, segmentText: s ? textOf(s) : null, start_s: s?.start_s ?? null, end_s: s?.end_s ?? null });
  const at = typeof flag.line === "number" ? segments.find((s) => flag.line! >= s.lines[0] && flag.line! <= s.lines[1]) : undefined;
  const want = plain(trimQuote(flag.text ?? ""));
  if (want.length >= 3) {
    /* the line's own segment first, then the nearest one: the models sometimes miss the number by a few lines */
    const near = [...segments].sort((a, b) => Math.abs(a.lines[0] - (flag.line ?? 0)) - Math.abs(b.lines[0] - (flag.line ?? 0)));
    for (const s of at ? [at, ...near.filter((x) => x !== at)] : near) {
      const text = textOf(s), i = plain(text).indexOf(want);
      if (i >= 0) return answer(s, text.slice(i, i + want.length));
    }
  }
  return answer(at, null);
}
