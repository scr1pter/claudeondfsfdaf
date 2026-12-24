/**
 * English copy for the Signature transcript pieces that live below the app (session-ui has its own small
 * i18n and cannot read the app's `vxs.*` keys). Move these into i18n when the locale files are filled.
 */
export const vxsCopy = {
  shellPassed: "passed",
  shellFailed: "failed",
  editing: "Editing",
  writing: "Writing",
  stoppedByYou: "Stopped by you",
  searched: "Searched",
  searchedIn: "in",
  results: (count: number) => `${count} ${count === 1 ? "result" : "results"}`,
  handsStopped: "Stopped",
  handsChooseModel: "Choose a model that can see",
  handsStep: (step: number, label: string) => `Step ${step} · ${label}`,
  denied: "{{count}} denied",
  notExplored: "Not explored",
}

/** What did not happen when a tool step was refused, by tool. */
export const vxsNotDone: Record<string, string> = {
  read: "Not read",
  list: "Not listed",
  glob: "Not searched",
  grep: "Not searched",
  websearch: "Not searched",
  webfetch: "Not fetched",
  edit: "Not changed",
  apply_patch: "Not changed",
  write: "Not written",
}

export const vxsRefusedBy = {
  person: "you denied it",
  unanswered: "it was declined",
  rule: "a permission rule denies it",
}

/** "41s", "1m 12s": the elapsed or total time of a call. */
export function vxsDuration(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000))
  if (total < 60) return `${total}s`
  return `${Math.floor(total / 60)}m ${total % 60}s`
}

/** The result a shell row shows on the right: "passed · 41s" or "failed · 3s". */
export function vxsShellResult(input: { exit?: unknown; status?: string; ms?: number }) {
  const failed = input.status === "error" || (typeof input.exit === "number" && input.exit !== 0)
  const word = failed ? vxsCopy.shellFailed : vxsCopy.shellPassed
  return typeof input.ms === "number" && input.ms >= 0 ? `${word} · ${vxsDuration(input.ms)}` : word
}
