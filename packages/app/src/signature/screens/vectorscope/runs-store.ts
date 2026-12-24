// The recent runs of each repository, kept on this computer (runs.ts holds the rules). One store per repository, opened
// when it is first asked for and closed with the feed.
import { Option, Schema } from "effect"
import { getOwner, runWithOwner } from "solid-js"
import { createStore, unwrap } from "solid-js/store"
import { usePlatform } from "@/context/platform"
import { Persist, persisted, storageOf } from "@/utils/persist"
import type { ServerScope } from "@/utils/server-scope"
import { addRun, readRuns, type VectorscopeRun } from "./runs"

/** A review longer than this keeps its line in the list, and is not opened again: 20 of them must fit in the store. */
const REVIEW_KEPT = 60_000
/** The same for the code around its findings. */
const CODE_KEPT = 20_000

const decode = Schema.decodeUnknownOption(Schema.UnknownFromJsonString)

export function createRunsStore() {
  const owner = getOwner()
  const platform = usePlatform()
  const open = new Map<string, ReturnType<typeof openStore>>()

  const openStore = (scope: ServerScope, directory: string) =>
    runWithOwner(owner, () => {
      const target = { ...Persist.serverWorkspace(scope, directory, "vectorscope.runs"), migrate: readRuns }
      const [store, setStore, init] = persisted(target, createStore<{ list: VectorscopeRun[] }>({ list: [] }))
      const kept = { read: !(init instanceof Promise) }
      const reading = Promise.resolve(init)
        .catch(() => undefined)
        .then(() => void (kept.read = true))
      type Runs = readonly VectorscopeRun[]
      // The desktop's windows tell each other what they write; a browser's do not, so there the list is read again.
      const latest = (list: Runs) => {
        const saved = platform.platform === "desktop" ? undefined : storageOf(target, platform)?.getItem(target.key)
        const value = typeof saved === "string" ? Option.getOrUndefined(decode(saved)) : undefined
        return value ? readRuns(value).list : unwrap(list)
      }
      /** Changes the list, and answers whether that is done now: nothing is written before the kept runs were read. */
      const update = (change: (list: Runs) => VectorscopeRun[]) => {
        const write = () => setStore("list", (list) => change(latest(list)))
        if (!kept.read) {
          void reading.then(write)
          return false
        }
        write()
        return true
      }
      return { store, update }
    })!

  const of = (scope: ServerScope, directory: string) => {
    const key = `${scope}\n${directory}`
    const found = open.get(key) ?? openStore(scope, directory)
    open.set(key, found)
    return found
  }

  return {
    list: (scope: ServerScope, directory: string) => of(scope, directory).store.list,
    /** False when the review was too long to keep with its line, or its line is not on the list yet. */
    add: (scope: ServerScope, directory: string, run: VectorscopeRun) => {
      const fits = !run.outcome || JSON.stringify(run.outcome).length <= REVIEW_KEPT
      return of(scope, directory).update((list) => addRun(list, fits ? run : { ...run, outcome: undefined })) && fits
    },
    change: (scope: ServerScope, directory: string, id: string, patch: Pick<VectorscopeRun, "code" | "done">) => {
      if (patch.code && JSON.stringify(patch.code).length > CODE_KEPT) return
      of(scope, directory).update((list) => list.map((run) => (run.id === id ? { ...run, ...patch } : run)))
    },
  }
}
