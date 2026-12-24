import { createSignal } from "solid-js"

export type LocalMemoryState = {
  path: string
  exists: boolean
  bytes: number
  entries: number
  updatedAt?: string
  content: string
}

export type LocalMemoryApi = {
  read: () => Promise<LocalMemoryState>
  write: (content: string) => Promise<LocalMemoryState>
  clear: () => Promise<LocalMemoryState>
}

export function createLocalMemoryEditor(api: () => LocalMemoryApi | undefined) {
  const [state, setState] = createSignal<LocalMemoryState>()
  const [editing, setEditing] = createSignal(false)
  const [draft, setDraft] = createSignal("")
  const [confirming, setConfirming] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [unavailable, setUnavailable] = createSignal(false)
  const [error, setError] = createSignal("")

  const message = (action: string, cause: unknown) =>
    `${action}: ${cause instanceof Error ? cause.message : String(cause)}`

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

  // What the file held when the editor opened, or when the person was told that it changed.
  let opened = ""
  const edit = async () => {
    // A file that could not be read is no empty file: saving would replace what is in it.
    if (!state()) await refresh()
    const current = state()
    if (!current) return
    opened = current.content
    setConfirming(false)
    setError("")
    setDraft(opened)
    setEditing(true)
  }

  const cancelEdit = () => {
    setDraft("")
    setEditing(false)
  }

  const save = async () => {
    const bridge = api()
    const content = draft().trim()
    if (!bridge || !content || busy() || !editing()) return
    setBusy(true)
    setError("")
    // The agent and other windows write to the same file.
    const current = await bridge.read().catch((cause: unknown) => {
      setError(message("Vector could not load local memory", cause))
      return undefined
    })
    if (!current) {
      setBusy(false)
      return
    }
    if (current.content !== opened) {
      opened = current.content
      setState(current)
      setError(
        "The file changed while you were editing. Save again to replace it with your text, or cancel to keep what it holds now.",
      )
      setBusy(false)
      return
    }
    const next = await bridge.write(content).catch((cause: unknown) => {
      setError(message("Vector could not save local memory", cause))
      return undefined
    })
    if (next) {
      setState(next)
      setDraft("")
      setEditing(false)
    }
    setBusy(false)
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
    save,
    clear,
  }
}
