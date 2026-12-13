import { createMemo } from "solid-js"
import { pickerModelKey, type PickerModel } from "@/utils/provider-brand"

// A host may replace its draft or selected model object without changing the
// selection. Keep those object dependencies out of section/list reconstruction.
export function createPickerCurrent(current: () => Pick<PickerModel, "id" | "provider"> | undefined) {
  return createMemo(() => {
    const value = current()
    return value ? pickerModelKey(value) : undefined
  })
}

// A composer's model chip registers how to open its own popover, so "Choose model" opens the picker where the chip
// is instead of a dialog. The newest chip wins; with none on screen the command falls back to the dialog.
const openers: (() => void)[] = []

export function registerModelPickerOpener(open: () => void) {
  openers.push(open)
  return () => {
    const index = openers.lastIndexOf(open)
    if (index >= 0) openers.splice(index, 1)
  }
}

/** Opens the newest registered model chip's popover; false when there is none. */
export function openModelPickerChip() {
  const open = openers.at(-1)
  if (!open) return false
  open()
  return true
}
