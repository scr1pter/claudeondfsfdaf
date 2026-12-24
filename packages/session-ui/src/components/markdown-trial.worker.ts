/// <reference lib="webworker" />

import { katexExtension } from "@vectordevai/ui/context/marked-math"
import { marked } from "marked"
import { inlineCodeKind } from "./markdown-inline-code-kind"
import { createTally } from "./markdown-limits"
import { neutralizeNetworkMarkup } from "./markdown-network"
import { project } from "./markdown-stream"
import type { TrialRequest, TrialResponse } from "./markdown-trial"

// Reads a text as the window would, away from the window, only to see how long it takes (markdown-trial.ts). Cleaning and
// drawing need the window: the tally and the count of parts keep those small. The walk over the tokens is also what the
// window's renderer does to colour code, and with many tokens it is the slowest part.
const state = { tally: createTally() }
marked.use(katexExtension, { async: true, walkTokens: (token) => state.tally.see(token) })

async function read(request: TrialRequest) {
  state.tally = createTally()
  const started = performance.now()
  // While it is written its open ends are closed first, a formula's too, and each block is read by itself.
  const sources = request.live
    ? project(undefined, request.text, true).blocks.flatMap((block) => (block.mode === "code" ? [] : [block.src]))
    : [request.text]
  const parts: string[] = []
  for (const source of sources) parts.push(await marked.parse(source))
  const html = parts.join("\n")
  neutralizeNetworkMarkup(html)
  for (const code of html.matchAll(/<code>([^<]*)<\/code>/g)) inlineCodeKind(code[1] ?? "")
  const fits = state.tally.fits()
  return { time: performance.now() - started, parts: html.match(/<[a-z]/g)?.length ?? 0, fits }
}

self.onmessage = (event: MessageEvent<TrialRequest>) => {
  const answer = (result: Omit<TrialResponse, "id">) =>
    self.postMessage({ id: event.data.id, ...result } satisfies TrialResponse)
  // Text can be nested so deep that the parser runs out of room. The window's would too.
  void read(event.data).then(answer, () => answer({ time: Infinity, parts: 0, fits: false }))
}
self.postMessage("ready")
