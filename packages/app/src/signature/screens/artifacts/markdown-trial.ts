import TrialWorkerUrl from "./markdown-trial.worker.ts?worker&url"

const LIMIT = 700
const START = 10_000

/**
 * Whether this Markdown can be read in a moment. The parser takes time that grows with the square or the cube of some
 * texts (3 KB of `[a](` take five seconds), and in the app's window nothing could stop it. A worker can be stopped.
 */
export function readsQuickly(text: string, signal: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    const worker = new Worker(TrialWorkerUrl, { type: "module" })
    const end = (quick: boolean) => {
      clearTimeout(timer.id)
      worker.terminate()
      resolve(quick)
    }
    const timer = { id: setTimeout(() => end(false), START) }
    signal.addEventListener("abort", () => end(false), { once: true })
    worker.onerror = () => end(false)
    worker.onmessage = (event: MessageEvent<string>) => {
      if (event.data === "done") return end(true)
      // Counted from here: starting the worker is not the text's doing.
      clearTimeout(timer.id)
      timer.id = setTimeout(() => end(false), LIMIT)
      worker.postMessage(text)
    }
  })
}
