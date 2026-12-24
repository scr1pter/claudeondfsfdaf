import { createSignal } from "solid-js"

/**
 * The file the Changes pane's reader shows, so the panel strip can draw its chip beside Changes (Changes board).
 * The review panel sets it while its reader is open under the Signature shell; there is one side panel at a time.
 */
export const [changesReader, setChangesReader] = createSignal<{ file: string; close: () => void }>()
