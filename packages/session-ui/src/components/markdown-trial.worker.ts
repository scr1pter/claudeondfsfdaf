/// <reference lib="webworker" />

import { katexExtension } from "@vectordevai/ui/context/marked-math"
import { marked } from "marked"
import { inlineCodeKind } from "./markdown-inline-code-kind"
import { neutralizeNetworkMarkup } from "./markdown-network"
import { project, split } from "./markdown-stream"
import type { TrialRequest, TrialResponse } from "./markdown-trial"

// Does with a text what the window would do with it, away from the window, only to see how long it takes
// (markdown-trial.ts). The walk over the tokens is what the window's renderer does to colour code, and with many tokens
// it is the slowest part.
marked.use(katexExtension, { async: true, walkTokens: () => undefined })

async function read(request: TrialRequest) {
  const started = performance.now()
  if (request.live) project(undefined, request.text, true)
  const total = { parts: 0, code: 0 }
  for (const block of split(request.text)) {
    if (block.mode === "code") continue
    const html = await marked.parse(block.src)
    neutralizeNetworkMarkup(html)
    for (const code of html.matchAll(/<code>([^<]*)<\/code>/g)) inlineCodeKind(code[1] ?? "")
    for (const code of html.matchAll(/<pre><code[^>]*>([^<]*)/g)) total.code += code[1]?.length ?? 0
    total.parts += html.match(/<[a-z]/g)?.length ?? 0
  }
  return { time: performance.now() - started, ...total }
}

self.onmessage = (event: MessageEvent<TrialRequest>) => {
  const answer = (result: Omit<TrialResponse, "id">) =>
    self.postMessage({ id: event.data.id, ...result } satisfies TrialResponse)
  // Text can be nested so deep that the parser runs out of room. The window's would too.
  void read(event.data).then(answer, () => answer({ time: Infinity, parts: 0, code: 0 }))
}
self.postMessage("ready")
