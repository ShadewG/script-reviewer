"use client";

import { useEffect, useState } from "react";
import type { Suggestion } from "@/lib/suggest";

/** Ask once the typing has stopped; an edited script drops the old answer at once. */
export function useSuggestion(script: string) {
  const [result, setResult] = useState<{ script: string; data: Suggestion | null }>({ script: "", data: null });
  const long = script.length >= 30;
  // an edit drops the old answer for good, so undoing it asks again
  if (result.script && result.script !== script) setResult({ script: "", data: null });
  useEffect(() => {
    if (!long) return;
    const abort = new AbortController();
    let timer = 0;
    const read = async () => {
      try {
        const res = await fetch("/api/suggest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ script }),
          signal: abort.signal,
        });
        const data = res.ok ? ((await res.json()) as Suggestion) : null;
        if (data?.status === "busy") {   // older reads still running: ask again shortly
          if (!abort.signal.aborted) timer = window.setTimeout(read, 8000);
          return;
        }
        setResult({ script, data: data?.status === "ready" ? data : null });
      } catch {
        if (!abort.signal.aborted) setResult({ script, data: null });
      }
    };
    timer = window.setTimeout(read, 4000);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [script, long]);
  const current = long && result.script === script;
  const note = !long ? "" : !current ? "Reading the script..." : result.data ? "" : "No suggestion. Pick both yourself.";
  return { data: current ? result.data ?? undefined : undefined, note, reading: long && !current };
}

/** A pick made by hand, valid only for the script it was made on. */
export function useHandPick(script: string) {
  const [pick, setPick] = useState<{ script: string; value: string } | null>(null);
  const [dropped, setDropped] = useState(false);
  if (pick && pick.script !== script) {   // gone for good: undoing the edit does not bring it back
    setPick(null);
    setDropped(true);
  }
  const set = (value: string | null) => {
    setDropped(false);
    setPick(value === null ? null : { script, value });
  };
  return [pick && pick.script === script ? pick.value : null, set, dropped] as const;
}

export function SuggestionHint({ value, suggested, why, follow, disabled }: {
  value: string; suggested?: string; why?: string; follow: () => void; disabled?: boolean;
}) {
  if (why === undefined) return null;
  return (
    <p className="mt-1 break-words text-xs text-[var(--text-dim)]">
      {suggested && value !== suggested ? (
        <>Suggested: {suggested[0].toUpperCase() + suggested.slice(1)}{" "}
          <button type="button" className="underline disabled:opacity-30" disabled={disabled} onClick={follow}>Use</button>
          <br />{why}
        </>
      ) : value && !suggested ? <>Your own pick. {why}</> : why}
    </p>
  );
}
