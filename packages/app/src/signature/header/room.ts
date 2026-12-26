import { createSignal } from "solid-js"

/** Beside the title of a session's header: the place the transcript on show puts its menu. */
export const [headerRoom, setHeaderRoom] = createSignal<HTMLElement>()
