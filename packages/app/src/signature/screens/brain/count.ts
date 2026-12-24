// Tells the navigation's number to read again after the Memory page changed something. Loaded at start: keep it small.
import { createSignal } from "solid-js"

const [changes, setChanges] = createSignal(0)

export { changes }
export const memoryChanged = () => setChanges((value) => value + 1)
