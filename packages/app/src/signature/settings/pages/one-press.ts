import { dropRepeats } from "../../screens/codium/modal"

/**
 * For the Remove of a row in a list. The row below moves up under the pointer, or takes the keyboard, once this one is
 * gone: the second half of a double click and a held Enter are for this row, and must not remove that one too.
 */
export const onePress = (remove: () => void) => (event: MouseEvent) => {
  if (event.detail > 1) return
  dropRepeats()
  remove()
}
