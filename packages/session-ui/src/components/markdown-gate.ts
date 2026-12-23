import { createEffect, createMemo, createSignal, onCleanup, type Accessor } from "solid-js"
import { looksSimple } from "./markdown-guard"
import { project, split, type Projection } from "./markdown-stream"
import { readsQuickly, triedMarkdown } from "./markdown-trial"

type Shown = Projection & { how: "simple" | "tried" | "plain" }

/**
 * The blocks to draw for a text that may take the window long to read. Ordinary text goes through at once, as if this
 * was not here. Any other is tried out in a worker first: until then it stands as text, or, while it is still being
 * written, as far as it was already tried. One that takes too long stays text.
 */
export function createGate(text: Accessor<string>, live: Accessor<boolean>): Accessor<Projection> {
  const [answer, setAnswer] = createSignal<{ text: string; quick: boolean; live: boolean }>()
  const state = { busy: false, gone: false }
  onCleanup(() => (state.gone = true))

  const shown = createMemo<Shown>((previous) => {
    const value = text()
    if (!value || looksSimple(value)) return { ...project(previous, value, live()), how: "simple" }
    const last = answered(answer(), live())
    const tried = last?.text === value ? last.quick : triedMarkdown(value, live())
    if (tried)
      return { text: value, blocks: live() ? project(previous, value, true).blocks : split(value), how: "tried" }
    // What follows a text that takes too long takes too long as well.
    if (tried === false || (live() && last && !last.quick && value.startsWith(last.text))) return plain(value)
    if (!live()) return plain(value)
    if (last?.quick && value.startsWith(last.text) && last.text.length > (previous?.text.length ?? 0))
      return { text: last.text, blocks: project(previous, last.text, true).blocks, how: "tried" }
    return previous && previous.how !== "plain" && value.startsWith(previous.text) ? previous : plain(value)
  })

  createEffect(() => {
    const value = text()
    const growing = live()
    const last = answered(answer(), growing)
    if (!value || state.busy || last?.text === value || looksSimple(value)) return
    if (triedMarkdown(value, growing) !== undefined) return
    if (growing && last && !last.quick && value.startsWith(last.text)) return
    state.busy = true
    void readsQuickly(value, { live: growing }).then((quick) => {
      state.busy = false
      if (!state.gone) setAnswer({ text: value, quick, live: growing })
    })
  })

  return shown
}

/** What was too slow while it grew may have been held up by its open end, so the finished text is tried again. */
function answered(last: { text: string; quick: boolean; live: boolean } | undefined, live: boolean) {
  return last?.live && !live && !last.quick ? undefined : last
}

function plain(text: string): Shown {
  return { text, blocks: [{ raw: text, src: text, mode: "plain" }], how: "plain" }
}
