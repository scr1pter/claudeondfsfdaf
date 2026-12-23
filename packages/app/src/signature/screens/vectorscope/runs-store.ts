// The recent runs of each repository, kept on this computer (runs.ts holds the rules). One store per repository, opened
// when it is first asked for and closed with the feed.
import { getOwner, runWithOwner } from "solid-js"
import { createStore, unwrap } from "solid-js/store"
import { Persist, persisted } from "@/utils/persist"
import type { ServerScope } from "@/utils/server-scope"
import { addRun, type VectorscopeRun } from "./runs"

/** A review longer than this keeps its line in the list, and is not opened again: 20 of them must fit in the store. */
const REVIEW_KEPT = 60_000

export function createRunsStore() {
  const owner = getOwner()
  const open = new Map<string, ReturnType<typeof openStore>>()

  const openStore = (scope: ServerScope, directory: string) =>
    runWithOwner(owner, () => {
      const [store, setStore, , ready] = persisted(
        Persist.serverWorkspace(scope, directory, "vectorscope.runs"),
        createStore<{ list: VectorscopeRun[] }>({ list: [] }),
      )
      return { store, setStore, ready }
    })!

  const of = (scope: ServerScope, directory: string) => {
    const key = `${scope}\n${directory}`
    const found = open.get(key) ?? openStore(scope, directory)
    open.set(key, found)
    return found
  }

  return {
    list: (scope: ServerScope, directory: string) => of(scope, directory).store.list,
    add: (scope: ServerScope, directory: string, run: VectorscopeRun) => {
      const kept = run.outcome && JSON.stringify(run.outcome).length > REVIEW_KEPT ? { ...run, outcome: undefined } : run
      const store = of(scope, directory)
      store.setStore("list", (list) => addRun(unwrap(list), kept))
    },
  }
}
