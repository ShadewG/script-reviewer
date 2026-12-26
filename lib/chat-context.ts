import { notCheckedText, unchecked } from "@/lib/unchecked";
import type { Review } from "@prisma/client";
import type { DocumentFacts } from "@/lib/documents/types";

/** What a follow-up question about a finished check is answered from: the results page's chat and FOIA Sorter's. */
function buildDocContext(docs: DocumentFacts[]): string {
  if (!docs.length) return "No supplemental documents uploaded.";
  return docs
    .map((doc, i) => {
      const rawText = doc.rawText || doc.rawTextPreview || "";
      const facts = (doc.verifiableFacts ?? [])
        .map((f) => `  - [${f.confidence}] ${f.claim} (Source: ${f.source})`)
        .join("\n");
      const quotes = (doc.quotes ?? [])
        .map((q) => `  - "${q.text}" — ${q.speaker} (p.${q.page ?? "?"})`)
        .join("\n");
      return `=== DOCUMENT ${i + 1}: ${doc.fileName} (${doc.docType}) ===
Summary: ${doc.summary}
${rawText ? `\nFULL TEXT:\n${rawText}\n` : ""}
${facts ? `Verifiable Facts:\n${facts}` : ""}
${quotes ? `Key Quotes:\n${quotes}` : ""}`;
    })
    .join("\n\n");
}

export function reviewChatPrompt(review: Review): string {
  const synthesis = review.synthesis as Record<string, unknown> | null;
  const docs = (review.supplementalDocs as unknown as DocumentFacts[]) ?? [];
  const legalFlags = (synthesis?.legalFlags ?? review.legalFlags ?? []) as Array<Record<string, unknown>>;
  const policyFlags = (synthesis?.policyFlags ?? review.youtubeFlags ?? []) as Array<Record<string, unknown>>;

  const systemPrompt = `You are a fact-checking assistant for a true crime documentary script review tool called Script Shield. You have access to:

1. THE SCRIPT being reviewed
2. ALL UPLOADED DOCUMENTS (police reports, court filings, autopsy reports, etc.) — including their full OCR text
3. THE ANALYSIS (legal flags, policy flags, synthesis)

Your job is to help the user verify facts, find information in the documents, and answer questions about the review.

When the user asks if something is in a document:
- SEARCH the full document text thoroughly
- Quote the exact text if you find it
- If it's NOT found, say so clearly and suggest what IS in the documents about that topic

Be precise. Cite document names and page numbers when possible.

=== SCRIPT ===
${review.scriptText}

=== UPLOADED DOCUMENTS ===
${buildDocContext(docs)}

=== ANALYSIS SUMMARY ===
${unchecked(review).length ? notCheckedText(unchecked(review)) : `Verdict: ${synthesis?.verdict ?? review.verdict}
Risk Score: ${synthesis?.riskScore ?? review.riskScore}
${(synthesis?.summary as string) ?? ""}`}

=== LEGAL FLAGS (${legalFlags.length}) ===
${legalFlags.slice(0, 20).map((f, i) => `${i + 1}. [${f.severity}] Line ${f.line ?? "?"}: ${f.reasoning}`).join("\n")}

=== POLICY FLAGS (${policyFlags.length}) ===
${policyFlags.slice(0, 20).map((f, i) => `${i + 1}. [${f.severity}] ${f.category}: ${f.reasoning}`).join("\n")}`;
  return systemPrompt;
}
