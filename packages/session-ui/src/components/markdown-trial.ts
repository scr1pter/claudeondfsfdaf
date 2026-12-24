import TrialWorkerUrl from "./markdown-trial.worker.ts?worker&url"
import { looksHopeless, looksSlow } from "./markdown-guard"

export type TrialRequest = { id: number; text: string; live: boolean }
export type TrialResponse = { id: number; time: number; parts: number; fits: boolean }

const LONGEST = 256 * 1024
const LIMIT = 700
// Cleaning and drawing take time for each element.
const PARTS = 15_000
// A text that has waited a second goes before one that is 30,000 characters shorter.
const WAITED = 30
const STOP = 2_000
const START = 10_000
const IDLE = 30_000
const KEPT = 4_000_000

type Job = TrialRequest & { done: (quick: boolean) => void; turn: number; slow: boolean; again?: boolean }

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

/** A text that needs no trial to be refused. */
export function tooMuch(text: string) {
  return text.length > LONGEST || looksHopeless(text)
}

/** The longest beginning of this text that was found quick while it grew, for the moment its end is being tried. */
export function triedBeginning(text: string) {
  return [...known]
    .filter(([key, quick]) => quick && key.startsWith("live:") && text.startsWith(key.slice(5)))
    .map(([key]) => key.slice(5))
    .toSorted((a, b) => b.length - a.length)[0]
}

/**
 * Whether the window can draw this Markdown in a moment. The parser takes time that grows with the square or the cube of
 * some texts, and in the window nothing could stop it. A worker can be stopped. One worker takes the texts in turn.
 */
export function readsQuickly(text: string, options: { live?: boolean; signal?: AbortSignal } = {}) {
  const live = options.live ?? false
  const before = triedMarkdown(text, live)
  if (before !== undefined) return Promise.resolve(before)
  if (tooMuch(text)) return Promise.resolve(false)
  return new Promise<boolean>((resolve) => {
    const turn = text.length + performance.now() * WAITED
    const job: Job = { id: ++state.id, text, live, turn, slow: looksSlow(text), done: resolve }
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

const last = (job: Job) => Number(job.slow || job.again === true)

function next() {
  if (state.job) return
  clearTimeout(state.timer)
  // The shortest first, and what is or was too slow last, so that one long or bad text holds up few others. Waiting counts
  // too, or growing messages, which come back all the time, would keep a longer one waiting until they end.
  jobs.sort((a, b) => last(a) - last(b) || a.turn - b.turn)
  const job = jobs.shift()
  if (!job) {
    if (state.worker) state.timer = setTimeout(stop, IDLE)
    return
  }
  const before = triedMarkdown(job.text, job.live)
  if (before !== undefined) {
    job.done(before)
    return next()
  }
  state.job = job
  if (!state.worker) return start()
  if (state.ready) send()
}

function start() {
  state.timer = after(START, () => giveUp(false))
  const worker = create()
  if (!worker) return giveUp(false)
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
    const small = event.data.fits && event.data.parts <= PARTS
    finish(small && event.data.time <= LIMIT, true, small && event.data.time > LIMIT)
  }
}

function create() {
  try {
    return new Worker(TrialWorkerUrl, { type: "module" })
  } catch {
    return undefined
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

/** `sure`: the text itself was the reason, so the answer holds the next time. `close`: only its time was too long. */
function finish(quick: boolean, sure: boolean, close = false) {
  const job = state.job
  clearTimeout(state.timer)
  state.job = undefined
  // A busy computer makes a good text slow, so one that did come to its end gets a second try.
  if (job && close && !job.again) {
    jobs.push({ ...job, again: true })
    return next()
  }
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
