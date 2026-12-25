// How the Signature shell draws a terminal (SessionTools board, view=terminal): 12 px type on 18 px rows.
export const terminalLook = {
  fontSize: 12,
  rowHeight: 18,
  colors: {
    background: "#121214",
    foreground: "#ecebef",
    cursor: "#a9a7b0",
    selectionBackground: "rgba(124, 92, 230, 0.4)",
  },
  /** The quiet text colour (#95929c), as a terminal is told it. */
  note: "38;2;149;146;156",
  /** The panel opens this much lower than today's 280 px. */
  heightOffset: 40,
}
