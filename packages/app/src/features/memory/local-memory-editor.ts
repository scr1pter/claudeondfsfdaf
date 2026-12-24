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

// The save under way, whichever panel began it. A panel opened meanwhile waits for it before it reads the file or opens
// what was left, so text that is being saved never comes back as unsaved.
let saving: Promise<void> | undefined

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
  const panel = { closed: false }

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
    await saving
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

  const close = () => {
    setDraft("")
    setConflict(false)
    setEditing(false)
  }

  /**
   * Lets the text go, and what went wrong with it, and reads the file again. Not while a save has the text: a refused one
   * asks for it.
   */
  const cancelEdit = () => {
    if (busy()) return
    close()
    setError("")
    void refresh()
  }

  /** For a key pressed without thinking, such as Escape: closes the text only while nothing in it was changed. */
  const dismiss = () => {
    if (draft() === opened()) cancelEdit()
  }

  /** The panel is closing: text the person changed and did not save waits for the next panel. */
  const leave = () => {
    left = editing() && draft() !== opened() ? { draft: draft(), opened: opened() } : undefined
    panel.closed = true
    close()
  }

  /** Opens the text the last panel closed with, if it had any unsaved. */
  const resume = async () => {
    await saving
    if (!left || panel.closed || editing()) return
    open(left)
    left = undefined
  }

  const save = async () => {
    const bridge = api()
    const content = draft().trim()
    if (!bridge || !content || busy() || !editing()) return
    saving = write(bridge, content)
    await saving
  }

  const write = async (bridge: LocalMemoryApi, content: string) => {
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
    // The panel closed while it saved: only what was typed after that is still unsaved.
    if (left) left = left.draft.trim() === content ? undefined : { draft: left.draft, opened: next.content }
    if (draft().trim() === content) return close()
    setOpened(next.content)
    setConflict(false)
  }

  const clear = async () => {
    const bridge = api()
    if (!bridge) return
    setBusy(true)
    setError("")
    const next = await bridge.clear().catch(async (cause: unknown) => {
      const reason = message("Vector could not erase local memory", cause)
      const now = await bridge.read().catch(() => undefined)
      if (now) setState(now)
      // The desktop takes the file first, so while that still says something, nothing else of it is gone either.
      setError(now?.content.trim() ? `Nothing was erased, so Vector still uses what this file says. ${reason}` : reason)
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
    dismiss,
    leave,
    resume,
    save,
    clear,
  }
}
