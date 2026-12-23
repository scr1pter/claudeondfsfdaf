import TrialWorkerUrl from "./markdown-trial.worker.ts?worker&url"
import { withinLimits } from "./markdown-limits"

export type TrialRequest = { id: number; text: string; live: boolean }
export type TrialResponse = { id: number; time: number; parts: number; code: number }

const LIMIT = 400
// Cleaning and drawing take time for each element, and the code inside a list or HTML is coloured in the window.
const PARTS = 40_000
const CODE = 60_000
const STOP = 2_000
const START = 10_000
const IDLE = 30_000
const KEPT = 4_000_000

type Job = TrialRequest & { done: (quick: boolean) => void }

const known = new Map<string, boolean>()
const jobs: Job[] = []
const state: {
  worker?: Worker
  ready: boolean
  job?: Job
  timer?: ReturnType<typeof setTimeout>
  id: number
  kept: number
} = {
  ready: false,
  id: 0,
  kept: 0,
}

/** What an earlier trial of this text said. */
export function triedMarkdown(text: string, live = false) {
  const growing = known.get(`live:${text}`)
  if (live) return growing
  // A text that was quick while it grew is quick now. One that was not may have been held up by its open end.
  return known.get(`done:${text}`) ?? (growing || undefined)
}

/**
 * Whether the window can draw this Markdown in a moment. The parser takes time that grows with the square or the cube of
 * some texts, and in the window nothing could stop it. A worker can be stopped. One worker takes the texts in turn.
 */
export function readsQuickly(text: string, options: { live?: boolean; signal?: AbortSignal } = {}) {
  const live = options.live ?? false
  const before = triedMarkdown(text, live)
  if (before !== undefined) return Promise.resolve(before)
  if (!withinLimits(text)) return Promise.resolve(remember({ text, live }, false))
  return new Promise<boolean>((resolve) => {
    const job: Job = { id: ++state.id, text, live, done: resolve }
    jobs.push(job)
    options.signal?.addEventListener(
      "abort",
      () => {
        const at = jobs.indexOf(job)
        if (at >= 0) jobs.splice(at, 1)
        resolve(false)
      },
      { once: true },
    )
    next()
  })
}

function next() {
  if (state.job) return
  clearTimeout(state.timer)
  const job = jobs.shift()
  if (!job) {
    if (state.worker) state.timer = setTimeout(stop, IDLE)
    return
  }
  state.job = job
  if (!state.worker) start()
  if (state.ready) send()
}

function start() {
  state.timer = after(START, () => giveUp(false))
  const worker = new Worker(TrialWorkerUrl, { type: "module" })
  state.worker = worker
  worker.onerror = () => {
    if (state.worker === worker) giveUp(false)
  }
  worker.onmessage = (event: MessageEvent<"ready" | TrialResponse>) => {
    if (state.worker !== worker) return
    if (event.data === "ready") {
      state.ready = true
      return send()
    }
    // The worker's own time: how busy the window is says nothing about the text.
    if (event.data.id !== state.job?.id) return
    finish(event.data.time <= LIMIT && event.data.parts <= PARTS && event.data.code <= CODE, true)
  }
}

function send() {
  if (!state.job) return
  clearTimeout(state.timer)
  state.timer = after(STOP, () => giveUp(true))
  state.worker?.postMessage({ id: state.job.id, text: state.job.text, live: state.job.live } satisfies TrialRequest)
}

function giveUp(sure: boolean) {
  stop()
  finish(false, sure)
}

/** `sure`: the text itself was the reason, so the answer holds the next time. */
function finish(quick: boolean, sure: boolean) {
  const job = state.job
  clearTimeout(state.timer)
  state.job = undefined
  if (job && sure) remember(job, quick)
  job?.done(quick)
  next()
}

function stop() {
  state.worker?.terminate()
  state.worker = undefined
  state.ready = false
}

// When the window itself was busy, the worker's answer is already waiting behind this timer: it goes first.
function after(time: number, run: () => void) {
  return setTimeout(() => (state.timer = setTimeout(run, 50)), time)
}

function remember(job: { text: string; live: boolean }, quick: boolean) {
  const key = `${job.live ? "live" : "done"}:${job.text}`
  if (!known.has(key)) state.kept += key.length
  known.set(key, quick)
  for (const first of known.keys()) {
    if (state.kept <= KEPT) break
    known.delete(first)
    state.kept -= first.length
  }
  return quick
}
