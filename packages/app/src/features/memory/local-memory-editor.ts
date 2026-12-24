import { createSignal } from "solid-js"

export type LocalMemoryState = {
  path: string
  exists: boolean
  bytes: number
  entries: number
  updatedAt?: string
  content: string
  /** The save was not made, because the file is no longer what the editor opened. The rest says what it is now. */
  conflict?: true
}

export type LocalMemoryApi = {
  read: () => Promise<LocalMemoryState>
  /** Saves unless the file is no longer `expected`, the text the editor opened. */
  write: (content: string, expected: string) => Promise<LocalMemoryState>
  clear: () => Promise<LocalMemoryState>
}

/** Text the person typed and did not save, with the file it was typed over. */
type Unsaved = { draft: string; opened: string }

const CONFLICT =
  "Your memory file changed on disk since you opened it, so nothing was saved. What it says now is shown below. Save again to replace it with your text, or cancel to keep it."

// Left by a panel that closed with unsaved text (another tab of Memory, Settings closed), for the next one to open. It
// lives as long as the window and is never written anywhere.
let left: Unsaved | undefined

export function createLocalMemoryEditor(api: () => LocalMemoryApi | undefined) {
  const [state, setState] = createSignal<LocalMemoryState>()
  const [editing, setEditing] = createSignal(false)
  const [draft, setDraft] = createSignal("")
  const [opened, setOpened] = createSignal("")
  const [conflict, setConflict] = createSignal(false)
  const [confirming, setConfirming] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [unavailable, setUnavailable] = createSignal(false)
  const [error, setError] = createSignal("")

  // Electron puts its own words before what the desktop said.
  const message = (action: string, cause: unknown) =>
    `${action}: ${(cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, "")}`

  const refresh = async () => {
    const bridge = api()
    if (!bridge) {
      setUnavailable(true)
      return
    }
    setUnavailable(false)
    const next = await bridge.read().catch((cause: unknown) => {
      setError(message("Vector could not load local memory", cause))
      return undefined
    })
    if (!next) return
    setError("")
    setState(next)
  }

  const open = (text: Unsaved) => {
    setConfirming(false)
    setError("")
    setConflict(false)
    setOpened(text.opened)
    setDraft(text.draft)
    setEditing(true)
  }

  const edit = () => open({ draft: state()?.content ?? "", opened: state()?.content ?? "" })

  const cancelEdit = () => {
    setDraft("")
    setConflict(false)
    setEditing(false)
  }

  /** The panel is closing: text the person changed and did not save waits for the next panel. */
  const leave = () => {
    left = editing() && draft() !== opened() ? { draft: draft(), opened: opened() } : undefined
    cancelEdit()
  }

  /** Opens the text the last panel closed with, if it had any unsaved. */
  const resume = () => {
    if (!left) return
    open(left)
    left = undefined
  }

  const save = async () => {
    const bridge = api()
    const content = draft().trim()
    if (!bridge || !content || busy() || !editing()) return
    setBusy(true)
    setError("")
    const next = await bridge.write(content, opened()).catch((cause: unknown) => {
      setError(message("Vector could not save local memory", cause))
      return undefined
    })
    setBusy(false)
    if (!next) return
    setState(next)
    if (next.conflict) {
      setOpened(next.content)
      setConflict(true)
      setError(CONFLICT)
      return
    }
    cancelEdit()
  }

  const clear = async () => {
    const bridge = api()
    if (!bridge) return
    setBusy(true)
    setError("")
    const next = await bridge.clear().catch((cause: unknown) => {
      setError(message("Vector could not erase local memory", cause))
      return undefined
    })
    if (next) setState(next)
    setBusy(false)
    if (next) setConfirming(false)
  }

  return {
    state,
    editing,
    conflict,
    draft,
    setDraft,
    confirming,
    setConfirming,
    busy,
    unavailable,
    error,
    refresh,
    edit,
    cancelEdit,
    leave,
    resume,
    save,
    clear,
  }
}
