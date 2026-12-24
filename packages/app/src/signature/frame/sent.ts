// What the person sends from the message box of the open session, or puts in its queue. The sidebar takes their "Mark
// as unread" off it then. Not read from the chat: the engine writes messages of the user's there too.
import { createSignal } from "solid-js"

const [sent, setSent] = createSignal(0)
export { sent }
export const messageSent = () => setSent((count) => count + 1)
