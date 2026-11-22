export * as WorkerSettled from "./worker-settled"

// Bun 1.3.14 frees a Worker's VM in terminate() without waiting for the entry module's transpile jobs on its thread
// pool, so terminating a worker that is still loading crashes the whole process. patches/@opentui%2Fcore@0.3.4.patch
// works around the same crash in the tree-sitter client. Each function here answers a `terminate` that waits until the
// worker has settled: online or open, failed, or exited. Call it as often as you like; the worker is terminated once.
//
// There is deliberately no timeout: terminating a worker that is still loading is exactly the crash this avoids. A
// worker that never settles is never terminated, so a caller keeps it from holding the process open (an unref'd
// worker, or a process that exits anyway).

/** A node:worker_threads Worker, as far as this needs it. */
export type ThreadWorker = {
  once(event: "online" | "error" | "exit", listener: () => void): unknown
  terminate(): unknown
}

/** A web Worker (Bun's global Worker), as far as this needs it. */
export type WebWorker = {
  addEventListener(type: "open" | "error" | "close", listener: () => void, options: { readonly once: true }): unknown
  terminate(): unknown
}

/** For a node:worker_threads Worker: it settles once it is online, has failed or has exited. */
export function thread(worker: ThreadWorker) {
  const settled = new Promise<void>((settle) => {
    for (const event of ["online", "error", "exit"] as const) worker.once(event, () => settle())
  })
  return terminateWhenSettled(worker, settled)
}

/** For a web Worker: it settles once it is open, has failed or has closed. */
export function web(worker: WebWorker) {
  const settled = new Promise<void>((settle) => {
    for (const type of ["open", "error", "close"] as const)
      worker.addEventListener(type, () => settle(), { once: true })
  })
  return terminateWhenSettled(worker, settled)
}

// The worker's terminateWhenSettled(): it terminates the worker once it has settled, and only once, and resolves when
// terminate has been called.
function terminateWhenSettled(worker: { terminate(): unknown }, settled: Promise<void>) {
  let asked: Promise<void> | undefined
  return () =>
    (asked ??= settled.then(() => {
      void worker.terminate()
    }))
}
