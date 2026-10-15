import type { DocumentFacts } from "../documents/types";
import { callGPTMiniDetailed } from "../ai/openai";

interface ClaimMatch {
  claim: string;
  line: number;
  passages: Array<{
    docName: string;
    pageNum: number | null;
    text: string;
    matchType: "keyword" | "semantic";
  }>;
}

/** Split document raw text into page-level chunks */
function splitIntoPages(rawText: string): Array<{ pageNum: number; text: string }> {
  // Split on form feeds (page breaks from pdftotext)
  const pages = rawText.split("\f").map((t) => t.trim()).filter(Boolean);
  if (pages.length === 0) return [{ pageNum: 1, text: rawText }];
  return pages.map((text, i) => ({ pageNum: i + 1, text }));
}

/** Extract keywords from a claim for text search */
function extractKeywords(claim: string): string[] {
  const stopWords = new Set([
    "the", "a", "an", "is", "was", "were", "are", "been", "be", "have", "has",
    "had", "do", "does", "did", "will", "would", "could", "should", "may",
    "might", "shall", "can", "need", "dare", "to", "of", "in", "for", "on",
    "with", "at", "by", "from", "as", "into", "through", "during", "before",
    "after", "above", "below", "between", "out", "off", "over", "under",
    "again", "further", "then", "once", "here", "there", "when", "where",
    "why", "how", "all", "both", "each", "few", "more", "most", "other",
    "some", "such", "no", "nor", "not", "only", "own", "same", "so", "than",
    "too", "very", "just", "because", "but", "and", "or", "if", "while",
    "that", "this", "these", "those", "it", "its", "he", "she", "they",
    "his", "her", "their", "him", "them", "who", "which", "what", "whom",
    "said", "says", "according", "also", "about", "been",
  ]);

  return claim
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w));
}

/** Score a page against a set of keywords */
function scorePageForKeywords(pageText: string, keywords: string[]): number {
  const lower = pageText.toLowerCase();
  let score = 0;
  for (const kw of keywords) {
    // Count occurrences
    let idx = 0;
    let count = 0;
    while ((idx = lower.indexOf(kw, idx)) !== -1) {
      count++;
      idx += kw.length;
    }
    if (count > 0) score += count;
  }
  return score;
}

/** Find the best matching pages for a claim using keyword search */
function keywordSearch(
  claim: string,
  docs: Array<{ docName: string; pages: Array<{ pageNum: number; text: string }> }>,
  maxResults: number = 3,
): ClaimMatch["passages"] {
  const keywords = extractKeywords(claim);
  if (keywords.length === 0) return [];

  const scored: Array<{
    docName: string;
    pageNum: number;
    text: string;
    score: number;
  }> = [];

  for (const doc of docs) {
    for (const page of doc.pages) {
      const score = scorePageForKeywords(page.text, keywords);
      if (score > 0) {
        scored.push({ docName: doc.docName, pageNum: page.pageNum, text: page.text, score });
      }
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, maxResults)
    .map(({ docName, pageNum, text }) => ({
      docName,
      pageNum,
      text: text.slice(0, 2000), // Limit per-passage length
      matchType: "keyword" as const,
    }));
}

/** Use a cheap model to find relevant passages when keyword search fails */
async function semanticSearch(
  claim: string,
  docs: Array<{ docName: string; pages: Array<{ pageNum: number; text: string }> }>,
): Promise<ClaimMatch["passages"]> {
  // Collect all pages into a compact index
  const pageIndex = docs.flatMap((doc) =>
    doc.pages.map((p) => ({
      docName: doc.docName,
      pageNum: p.pageNum,
      preview: p.text.slice(0, 300),
    }))
  );

  if (pageIndex.length === 0) return [];

  const prompt = `Given this claim from a documentary script:
"${claim}"

Here are page previews from uploaded documents. Return the page numbers most relevant to verifying this claim.

${pageIndex.map((p, i) => `[${i}] ${p.docName} p.${p.pageNum}: ${p.preview}`).join("\n")}

Return JSON: { "relevantPages": [0, 3, 7] } — array of indices of the most relevant pages (max 3). If none are relevant, return empty array.`;

  try {
    const result = await callGPTMiniDetailed(
      "You find relevant document pages for fact-checking claims. Return only JSON.",
      prompt,
    );
    const parsed = JSON.parse(result.text) as { relevantPages: number[] };
    return (parsed.relevantPages ?? [])
      .slice(0, 3)
      .filter((idx: number) => idx >= 0 && idx < pageIndex.length)
      .map((idx: number) => {
        const p = pageIndex[idx];
        const fullPage = docs
          .find((d) => d.docName === p.docName)
          ?.pages.find((pg) => pg.pageNum === p.pageNum);
        return {
          docName: p.docName,
          pageNum: p.pageNum,
          text: (fullPage?.text ?? p.preview).slice(0, 2000),
          matchType: "semantic" as const,
        };
      });
  } catch {
    return [];
  }
}

/**
 * For each claim, search all documents for relevant passages.
 * Uses keyword search first, falls back to semantic search for unmatched claims.
 */
export async function searchDocumentsForClaims(
  claims: Array<{ line: number; claim: string }>,
  documentFacts: DocumentFacts[],
): Promise<ClaimMatch[]> {
  // Build page index from all documents
  const docPages = documentFacts
    .filter((d) => d.rawText || d.rawTextPreview)
    .map((d) => ({
      docName: d.fileName,
      pages: splitIntoPages(d.rawText || d.rawTextPreview || ""),
    }));

  if (docPages.length === 0) return claims.map((c) => ({ ...c, passages: [] }));

  const results: ClaimMatch[] = [];
  const semanticQueue: Array<{ idx: number; claim: string; line: number }> = [];

  // Phase 1: keyword search for all claims
  for (let i = 0; i < claims.length; i++) {
    const { claim, line } = claims[i];
    const passages = keywordSearch(claim, docPages);
    if (passages.length > 0) {
      results.push({ claim, line, passages });
    } else {
      results.push({ claim, line, passages: [] });
      semanticQueue.push({ idx: i, claim, line });
    }
  }

  // Phase 2: semantic search for claims with no keyword matches (batch up to 10)
  const semanticBatch = semanticQueue.slice(0, 10);
  for (const item of semanticBatch) {
    const passages = await semanticSearch(item.claim, docPages);
    if (passages.length > 0) {
      results[item.idx] = { claim: item.claim, line: item.line, passages };
    }
  }

  return results;
}

/** Format search results for inclusion in the fact-check prompt */
export function formatSearchResults(matches: ClaimMatch[]): string {
  const withPassages = matches.filter((m) => m.passages.length > 0);
  if (withPassages.length === 0) return "No relevant document passages found for the claims.";

  return withPassages
    .map((m) => {
      const passageText = m.passages
        .map((p) => `  [${p.docName} p.${p.pageNum ?? "?"}] (${p.matchType})\n  ${p.text.slice(0, 1500)}`)
        .join("\n\n");
      return `Claim (line ${m.line}): "${m.claim}"\nRelevant passages:\n${passageText}`;
    })
    .join("\n\n---\n\n");
}
