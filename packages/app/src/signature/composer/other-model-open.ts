// Whether "Choose another model" on the card of a used-up month is open (screens/codium/other-model.tsx). It stands at
// the message box's model, which it changes: that chip shows as open too.
import { createSignal } from "solid-js"

const [open, setOpen] = createSignal(false)

export const otherModelOpen = open
export const setOtherModelOpen = setOpen
