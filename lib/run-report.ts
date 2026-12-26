/** R-3034: the parts of a saved review the standalone page shows under Entities and Research, for FOIA Sorter's report.
 *  Both are stored model output, so nothing about their shape is taken for granted. Pure, no database. */
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const strs = (v: unknown) => list(v).map(str).filter(Boolean);

/** A court record or citation: usually a sentence, sometimes an object with a name and a link. */
function source(v: unknown): { text: string; url: string | null } | null {
  const o = obj(v), raw = str(v) || str(o.title) || str(o.caseName) || str(o.description) || str(o.text) || str(o.caseNumber);
  const link = [str(o.url), str(o.source), str(v)].map((s) => s.match(/https?:\/\/[^\s<>"')\]]+/)?.[0].replace(/[.,;:]+$/, "")).find(Boolean) ?? null;
  return raw || link ? { text: raw || link!, url: link } : null;
}

export function researchView(research: unknown) {
  const r = obj(research);
  return {
    caseStatus: str(r.caseStatus), jurisdiction: str(r.caseJurisdiction), caseNumbers: strs(r.caseNumbers),
    courtRecords: list(r.courtRecords).map(source).filter((x) => x !== null),
    sources: list(r.keyCitations).map(source).filter((x) => x !== null),
  };
}

export function peopleView<P>(parsed: unknown, research: unknown, place: (line: number | undefined, text: string) => P) {
  const p = obj(parsed);
  const profiles = new Map(list(obj(research).personProfiles).map((x) => [str(obj(x).name).toLowerCase(), obj(x)]));
  const person = (name: string, e: Obj) => {
    const known = profiles.get(name.toLowerCase());
    profiles.delete(name.toLowerCase());
    return {
      name, role: str(e.role) || "other", allegations: strs(e.allegations), labels: strs(e.labels),
      publicFigure: known ? known.isPublicFigure === true : null, publicWhy: str(known?.publicFigureReason),
      deceased: known?.isDeceased === true, status: str(known?.caseStatus), record: str(known?.criminalRecord), coverage: str(known?.newsCoverage),
    };
  };
  const named = list(p.entities).map(obj).filter((e) => str(e.name)).map((e) => person(str(e.name), e));
  /* someone the research looked up who is not in the parser's list */
  const rest = [...profiles.values()].filter((x) => str(x.name)).map((x) => person(str(x.name), {}));
  return {
    list: [...named, ...rest],
    claims: list(p.claims).map(obj).filter((c) => str(c.text)).map((c) => ({
      text: str(c.text), kind: str(c.type), source: str(c.source), ...place(typeof c.line === "number" ? c.line : undefined, str(c.text)) })),
    locations: strs(p.locations), dates: strs(p.dates),
  };
}
