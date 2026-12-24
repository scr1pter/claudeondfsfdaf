// The open session's files, for the search palette. The palette is drawn by the frame, outside the session's own
// contexts, so the session page hands over what it needs.
import { createSignal } from "solid-js"

export type SessionFiles = {
  /** Paths of the open file tabs, the active one first. */
  recent(): readonly string[]
  /** Files at the top of the repository. */
  root(): Promise<readonly string[]>
  search(query: string): Promise<readonly string[]>
  open(path: string): void
}

const [registered, setRegistered] = createSignal<readonly SessionFiles[]>([])

/** Registers a session's files until the returned function runs. The newest session answers. */
export function registerSessionFiles(files: SessionFiles) {
  setRegistered((list) => [...list, files])
  return () => {
    setRegistered((list) => list.filter((item) => item !== files))
  }
}

export const sessionFiles = () => registered().at(-1)

const editor: { open?: (path: string) => void } = {}

/** The code editor opens files in itself while it is mounted, until the returned function runs. */
export function registerEditorFiles(open: (path: string) => void) {
  editor.open = open
  return () => {
    if (editor.open === open) editor.open = undefined
  }
}

export const editorFiles = () => editor.open
