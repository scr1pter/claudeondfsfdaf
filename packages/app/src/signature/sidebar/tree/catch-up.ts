// What another window archives or unarchives while the connection is down is told by no event, and the app's list is not
// read again. So once the connection is back every repository's root sessions are read, whether the sidebar is open,
// a rail or hidden.
import { isFolderGoneError } from "@/utils/server-errors"
import { createEffect, onCleanup, untrack } from "solid-js"
import { useLayout } from "@/context/layout"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { projectFolders } from "../../data/live-items"
import { readRootSessions } from "./read-sessions"

/** How long after a list could not be read it is asked for once more. */
export const RETRY_MS = 5_000

/** The last reconnect of each server that was caught up. One it had while another was selected is still to do. */
const caughtUp = new WeakMap<ReturnType<ReturnType<typeof useServerSync>>, number>()

export function useCatchUp() {
  const layout = useLayout()
  const serverSDK = useServerSDK()
  const serverSync = useServerSync()
  createEffect(() => {
    const client = serverSDK().client
    const sync = serverSync()
    const count = sync.reconnects()
    if (count === (caughtUp.get(sync) ?? 0)) return
    const state = { over: false, timer: undefined as ReturnType<typeof setTimeout> | undefined }
    onCleanup(() => {
      state.over = true
      clearTimeout(state.timer)
    })
    const read = async (directories: string[], again: boolean) => {
      const failed = await Promise.all(
        directories.map((directory) =>
          sync.project
            .readRoots(directory, () => readRootSessions(client, directory, true))
            .then(() => [])
            .catch((error: unknown) => {
              // An agent's folder is gone for good. A worktree may be back in a moment, so it is tried again.
              if (isFolderGoneError(error) && sync.project.lose(directory) && sync.project.gone(directory)) return []
              return [directory]
            }),
        ),
      )
      const left = failed.flat()
      if (state.over) return
      if (left.length && again) return void (state.timer = setTimeout(() => void read(left, false), RETRY_MS))
      // Also with a folder that failed twice: a worktree may be long gone.
      caughtUp.set(sync, count)
    }
    untrack(() => void read(layout.projects.list().flatMap(projectFolders), true))
  })
}
