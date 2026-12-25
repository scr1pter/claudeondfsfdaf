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
// is instead of a dialog. The newest chip on the page wins; with none there the command falls back to the dialog.
// Going to another chat can leave a newer chip behind that never reaches the page, so a chip says whether it is there.
const openers: { open: () => void; shown: () => boolean }[] = []

export function registerModelPickerOpener(open: () => void, shown = () => false) {
  const opener = { open, shown }
  openers.push(opener)
  return () => {
    const index = openers.lastIndexOf(opener)
    if (index >= 0) openers.splice(index, 1)
  }
}

/** Opens the popover of the newest model chip on the page; false when there is none. */
export function openModelPickerChip() {
  const opener = openers.findLast((item) => item.shown())
  if (!opener) return false
  opener.open()
  return true
}
