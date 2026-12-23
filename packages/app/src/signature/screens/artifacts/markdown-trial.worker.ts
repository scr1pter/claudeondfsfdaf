import { marked } from "marked"

// Reads a document's Markdown once, away from the app's window, only to see that it ends (markdown-trial.ts). The walk
// over the tokens is what the app's renderer does to colour code, and with many tokens it is the slowest part.
marked.use({ async: true, walkTokens: () => undefined })

self.onmessage = async (event: MessageEvent<string>) => {
  await marked.parse(event.data)
  self.postMessage("done")
}
self.postMessage("ready")
