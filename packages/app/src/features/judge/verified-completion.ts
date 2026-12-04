// The instruction block that turned "LLM-as-a-judge" on before Vector ran the judge itself.
//
// A current engine runs the judge after a large task that changed files (the composer sends the setting as `judge` on
// the prompt), so its model is never asked to launch one, and it drops this block before the model sees it. An engine
// from before that change still needs it: it runs the judge only when its model is told to. Parallel workspaces do not
// get it: they run on the V2 session engine, which has no judge and no subagents to launch one.
export const VERIFIED_COMPLETION_POLICY = [
  "<vector_verified_completion>",
  "LLM-as-a-judge is enabled. Completion is a verified state here, not a confident summary — you may not end your turn claiming the work is done until a judge has passed it.",
  "Before you start, write down the observable success criteria implied by the user's request: what must exist, what must run, and what output would prove it works.",
  "After implementing, exercise the work rather than inspecting it: run the relevant tests, typechecks, builds, and browser or CLI checks, and capture what they actually printed.",
  "Then delegate to the judge subagent. Give it the user's original request verbatim, the success criteria, the changed files, and the evidence you collected. Its job is to compare the result against the request and decide whether they genuinely match.",
  "The judge returns PASS, FAIL, or INCONCLUSIVE. On FAIL it must name each blocking finding with file or command evidence AND the specific repair — not just that something is wrong, but what to change. Apply those repairs, re-run verification, and judge again.",
  "Stop after three judge rounds and report the remaining blocker plainly rather than looping. Do not report success on a FAIL or INCONCLUSIVE verdict; if credentials, approvals, or an unavailable environment blocked verification, say INCONCLUSIVE and name the missing evidence.",
  "Tell the user the final verdict in your closing message, including which checks you ran.",
  "</vector_verified_completion>",
].join("\n")

// Each user message stays in the history and is sent again on every request, so a prompt in a session that already
// carries the policy gets this pointer instead of another copy.
export const VERIFIED_COMPLETION_REMINDER =
  "<vector_verified_completion>LLM-as-a-judge is still enabled: follow the verified-completion policy given earlier in this session.</vector_verified_completion>"

// The full policy, unless a prompt since the last compaction already carries it. A compaction replaces the history
// it covers, so the policy is given again after one.
export function completionPolicy(
  messages: readonly { id: string; role: string; summary?: unknown }[],
  parts: (messageID: string) => readonly { type: string; text?: string }[] | undefined,
) {
  const start = messages.findLastIndex((message) => message.role === "assistant" && message.summary === true) + 1
  const given = messages
    .slice(start)
    .some(
      (message) =>
        message.role === "user" &&
        (parts(message.id) ?? []).some((part) => part.type === "text" && part.text === VERIFIED_COMPLETION_POLICY),
    )
  return given ? VERIFIED_COMPLETION_REMINDER : VERIFIED_COMPLETION_POLICY
}
