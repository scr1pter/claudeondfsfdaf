// What another window archives or unarchives while the connection is down is told by no event, and the app's list is not
// read again. So once the connection is back every repository's root sessions are read, whether the sidebar is open,
// a rail or hidden.
import { createEffect, on, onCleanup } from "solid-js"
import { useLayout } from "@/context/layout"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { foldersOf, readRootSessions } from "./read-sessions"

/** How long after a list could not be read it is asked for once more. */
export const RETRY_MS = 5_000

export function useCatchUp() {
  const layout = useLayout()
  const serverSDK = useServerSDK()
  const serverSync = useServerSync()
  createEffect(() => {
    const client = serverSDK().client
    const sync = serverSync()
    const read = (directories: string[]) =>
      Promise.all(
        directories.map((directory) =>
          sync.project
            .readRoots(directory, () => readRootSessions(client, directory, true))
            .then(() => [])
            .catch(() => [directory]),
        ),
      )
    createEffect(
      on(
        sync.reconnects,
        () => {
          let timer: ReturnType<typeof setTimeout> | undefined
          let over = false
          onCleanup(() => {
            over = true
            clearTimeout(timer)
          })
          void read(layout.projects.list().flatMap(foldersOf)).then((failed) => {
            const left = failed.flat()
            if (left.length && !over) timer = setTimeout(() => void read(left), RETRY_MS)
          })
        },
        { defer: true },
      ),
    )
  })
}
