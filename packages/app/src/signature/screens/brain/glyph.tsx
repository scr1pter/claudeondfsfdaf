// The Brain board's small stroked marks, as it draws them inside its buttons. A file of their own: the message box and
// the chat draw them too, and must not load the Memory page for it.

export function Glyph(props: { name: "plus" | "check" | "undo" }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox={props.name === "undo" ? "0 0 16 16" : "0 0 24 24"}
      fill="none"
      stroke="currentColor"
      stroke-width={props.name === "undo" ? "1.4" : "2"}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={GLYPHS[props.name]} />
    </svg>
  )
}

const GLYPHS = {
  plus: "M12 5.5v13M5.5 12h13",
  check: "M5.5 12.5l4 4 9-9",
  undo: "M5.5 3.5 2.5 6.5l3 3M2.5 6.5h7a4 4 0 0 1 0 8H8",
}
