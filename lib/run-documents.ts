import { createHash } from "node:crypto";
import { z } from "zod";
import type { DocumentFacts } from "./documents/types";

/** R-3034: supporting documents of a FOIA Sorter run. A case document comes as the text the Sorter has already read, an
 *  uploaded one as its bytes; both go through the same extraction as the standalone page's uploads. */
export const DocInput = z.object({
  id: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(200),
  text: z.string().max(3_000_000).optional(),
  data: z.string().max(45_000_000).optional(), // base64
}).refine((d) => !!d.text?.trim() !== !!d.data, "a document has text or data, not both");
export type RunDoc = z.infer<typeof DocInput>;

export interface DocRef { id: string; name: string; hash: string }
/** As kept on the review: the extracted facts, and which of the Sorter's documents they came from. */
export type StoredDoc = DocumentFacts & { sourceId?: string; sourceHash?: string };

export const MAX_DOC_CHARS = 60_000_000; // every document of one run together, text and base64

export const docHash = (d: RunDoc) => createHash("sha256").update(d.text ?? d.data ?? "").digest("hex");

/** Names are how the checks tell documents apart, so two never share one. */
export function docRefs(docs: RunDoc[]): DocRef[] {
  const seen = new Set<string>();
  return docs.map((d) => {
    let name = d.name.replace(/\s+/g, " ").trim();
    for (let n = 2; seen.has(name.toLowerCase()); n++) name = `${d.name.trim()} (${n})`;
    seen.add(name.toLowerCase());
    return { id: d.id, name, hash: docHash(d) };
  });
}

/** The same documents, whatever their order. */
export const sameDocs = (a: { hash: string }[] | undefined, b: { hash: string }[] | undefined) =>
  (a ?? []).map((d) => d.hash).sort().join() === (b ?? []).map((d) => d.hash).sort().join();

export interface Extractors {
  text: (text: string, name: string) => Promise<DocumentFacts>;
  files: (files: File[]) => Promise<{ documents: DocumentFacts[]; errors: string[] }>;
}

function plainError(name: string, message: string): string {
  if (/scanned PDF/i.test(message)) return `${name}: this PDF is a scan and could not be read. Add its pages as pictures.`;
  if (/Unsupported file type/i.test(message)) return `${name}: only PDF, PNG, JPG and WEBP can be read.`;
  return `${name}: could not be read.`;
}

/** Facts for every document, one at a time. One read before with the same content (`known`) is not read again; one that
 *  fails is left out and said. */
export async function extractDocs(docs: RunDoc[], refs: DocRef[], known: StoredDoc[], read: Extractors): Promise<{ documents: StoredDoc[]; warnings: string[] }> {
  const before = new Map(known.filter((d) => d.sourceHash).map((d) => [d.sourceHash!, d]));
  const documents: StoredDoc[] = [], warnings: string[] = [];
  for (let i = 0; i < docs.length; i++) {
    const d = docs[i], ref = refs[i];
    try {
      let facts: DocumentFacts | undefined = before.get(ref.hash);
      if (!facts && d.text) facts = await read.text(d.text, ref.name);
      if (!facts) {
        const got = await read.files([new File([new Uint8Array(Buffer.from(d.data!, "base64"))], ref.name)]);
        facts = got.documents[0];
        if (!facts) throw new Error(got.errors[0] ?? "no facts");
      }
      documents.push({ ...facts, fileName: ref.name, sourceId: ref.id, sourceHash: ref.hash });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[runs] document", ref.id, message.slice(0, 200));
      warnings.push(plainError(ref.name, message));
    }
  }
  return { documents, warnings };
}

/** Which documents a finding the check says rests on the documents came from: those it names, or whose facts it repeats. */
export function backing(evidence: string, documents: StoredDoc[]): string[] {
  const said = evidence.toLowerCase();
  const flat = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const hit = documents.filter((d) => said.includes(flat(d.fileName))
    || (d.verifiableFacts ?? []).some((f) => flat(f.claim).length >= 15 && said.includes(flat(f.claim).slice(0, 40)))
    || (d.quotes ?? []).some((q) => flat(q.text).length >= 15 && said.includes(flat(q.text).slice(0, 40))));
  const out = hit.length || documents.length !== 1 ? hit : documents;
  return out.map((d) => d.sourceId ?? d.fileName);
}
