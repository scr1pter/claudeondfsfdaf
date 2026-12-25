// A button whose place, or whose own words, the next question takes: Forget, then Forget for good. One press must not
// answer a question that the person has not read. So too the button of a row that goes, Remove or Stop: the row
// beside it moves under the pointer, or takes the keyboard, and one press must not take that one too.

/** For its `onClick`: the second click of a double click does nothing. */
export const oneClick = (run: (event: MouseEvent) => void) => (event: MouseEvent) => {
  if (event.detail < 2) run(event)
}

/** For its `onKeyDown`: a key held down presses once. */
export const oneKey = (event: KeyboardEvent) => {
  if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault()
}
