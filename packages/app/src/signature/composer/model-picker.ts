// Who opens the model picker. Under the flag the model chip mounts a popover picker (ModelSelectorPopoverV2 with a
// controlled open) and registers here; `model.choose` (⌘', /model, the may-train refusal) asks the newest mounted
// chip to open before it falls back to today's dialog. With the flag off nothing registers, so nothing changes.

type Opener = () => void

const openers: Opener[] = []

/** Registers a chip's opener; returns the cleanup. The newest registration wins. */
export function registerModelPicker(open: Opener) {
  openers.push(open)
  return () => {
    const index = openers.lastIndexOf(open)
    if (index >= 0) openers.splice(index, 1)
  }
}

/** Opens the newest mounted chip's picker. False when none is mounted (the caller shows the dialog). */
export function requestModelPicker() {
  const open = openers.at(-1)
  if (!open) return false
  open()
  return true
}
