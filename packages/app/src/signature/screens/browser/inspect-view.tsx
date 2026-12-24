// Inspect (U22A, board Browser C): the page as a phone, a tablet or a desktop, picking on it for the chat, and its
// console, its requests and the dev server's output in a drawer. browser-pane.tsx places these parts; what they do is
// in inspect/use-inspect.ts.
export { InspectDrawer } from "./inspect/drawer"
export { FrozenPage, PageCaption, PickMarks, PickPalette } from "./inspect/frame"
export { StatusBar } from "./inspect/status-bar"
export { InspectTools } from "./inspect/tools"
export { createInspect, type Inspect } from "./inspect/use-inspect"
export { PageErrors } from "./inspect/page-errors"
