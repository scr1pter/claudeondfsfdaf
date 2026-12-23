import TrialWorkerUrl from "./markdown-trial.worker.ts?worker&url"

const LIMIT = 700
const STOP = 2_000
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
    // When the window itself was busy, the worker's answer is already waiting behind this timer: it goes first.
    const stop = (after: number) => setTimeout(() => (timer.id = setTimeout(() => end(false), 50)), after)
    const timer = { id: stop(START) }
    signal.addEventListener("abort", () => end(false), { once: true })
    worker.onerror = () => end(false)
    worker.onmessage = (event: MessageEvent<"ready" | number>) => {
      // The worker's own time: how busy the window is says nothing about the text.
      if (event.data !== "ready") return end(event.data <= LIMIT)
      clearTimeout(timer.id)
      timer.id = stop(STOP)
      worker.postMessage(text)
    }
  })
}
