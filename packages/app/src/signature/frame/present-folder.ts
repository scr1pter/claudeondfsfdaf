// A folder counts only while it is there. Vector drops missing repositories when it starts; one that is deleted, moved
// or renamed while Vector is open would stay the repository that Settings and Automations act on.
import { makeEventListener } from "@solid-primitives/event-listener"
import { createEffect, createMemo, createSignal, type Accessor } from "solid-js"

/**
 * `folder`, or nothing once it is gone. It is looked at when it changes and each time the window gets the focus: that is
 * where a person comes back from the Finder. `check` gives the desktop's own look, or nothing where the folder is not
 * on this computer: then every folder counts, as before the first answer and after a look that failed.
 */
export function createPresentFolder(
  folder: Accessor<string | undefined>,
  check: Accessor<((path: string) => Promise<boolean>) | undefined>,
) {
  // What works the folder out can change all the time (the list of agents is read again and again); the folder does not.
  const current = createMemo(folder)
  const [gone, setGone] = createSignal<string>()
  const looks = { last: 0 }
  const look = () => {
    const path = current()
    const exists = check()
    const turn = ++looks.last
    if (!path || !exists) return void setGone(undefined)
    void exists(path).then(
      (there) => turn === looks.last && setGone(there ? undefined : path),
      () => turn === looks.last && setGone(undefined),
    )
  }
  createEffect(look)
  makeEventListener(window, "focus", look)
  return () => {
    const path = current()
    return path === gone() ? undefined : path
  }
}
