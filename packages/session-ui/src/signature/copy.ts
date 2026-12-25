/**
 * English copy for the Signature transcript pieces that live below the app (session-ui has its own small
 * i18n and cannot read the app's `vxs.*` keys). Move these into i18n when the locale files are filled.
 */
export const vxsCopy = {
  outcome: {
    passed: "passed",
    failed: "failed",
    timedOut: "timed out",
    stopped: "stopped",
    // Its row never hears how it ended, so it says what stays true.
    background: "started in background",
  },
  failed: "Failed",
  stopped: "Stopped",
  refused: "Not allowed",
  editing: "Editing",
  writing: "Writing",
  stoppedByYou: "Stopped by you",
  compacted: "Conversation compacted",
  searched: "Searched",
  searchedIn: "in",
  results: (count: number) => `${count} ${count === 1 ? "result" : "results"}`,
  handsStopped: "Stopped",
  handsChooseModel: "Choose a model that can see",
  handsStep: (step: number, label: string) => `Step ${step} · ${label}`,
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

/**
 * How a finished tool call ended, from what the engine says of it. Nothing when it does not say: an older session's
 * command has no exit code, and a clean end is never assumed. Only a command that ended with exit code 0 passed.
 */
export function vxsOutcome(input: {
  status?: string
  metadata?: Record<string, unknown>
}): keyof typeof vxsCopy.outcome | undefined {
  const metadata = input.metadata ?? {}
  if (metadata.interrupted === true || metadata.stopped === true) return "stopped"
  if (metadata.timedOut === true) return "timedOut"
  if (input.status === "error" || metadata.failed === true) return "failed"
  if (input.status !== "completed") return undefined
  if (metadata.background === true) return "background"
  if (typeof metadata.exit !== "number") return undefined
  return metadata.exit === 0 ? "passed" : "failed"
}

/** The word on the row of a call that ended in an error. One the user or a rule refused never ran, so it did not fail. */
export function vxsErrorResult(input: { error: string; metadata?: Record<string, unknown> }) {
  if (vxsOutcome({ status: "error", metadata: input.metadata }) === "stopped") return vxsCopy.stopped
  if (
    /^(Error: )?(The user rejected permission|The user has specified a rule|A permission rule denies)\b/.test(
      input.error,
    )
  )
    return vxsCopy.refused
  return vxsCopy.failed
}

/** The result a shell row shows on the right: "passed · 41s", "failed · 3s", or only the time when no more is known. */
export function vxsShellResult(input: { status?: string; metadata?: Record<string, unknown>; ms?: number }) {
  const outcome = vxsOutcome(input)
  const time = typeof input.ms === "number" && input.ms >= 0 ? vxsDuration(input.ms) : undefined
  if (!outcome) return time
  // The time a background command took to start says nothing of the command.
  if (!time || outcome === "background") return vxsCopy.outcome[outcome]
  return `${vxsCopy.outcome[outcome]} · ${time}`
}
