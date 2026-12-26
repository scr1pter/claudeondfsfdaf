import { createEffect, createMemo, createSignal, onCleanup, type Accessor } from "solid-js"
import { looksSimple } from "./markdown-guard"
import { project, type Projection } from "./markdown-stream"
import { readsQuickly, tooMuch, triedBeginning, triedMarkdown } from "./markdown-trial"

type Shown = Projection & { how: "simple" | "tried" | "plain" }
type Answer = { text: string; quick: boolean; live: boolean }

/**
 * The blocks to draw for a text that may take the window long to read. Ordinary text goes through at once. Any other is
 * tried out in a worker first: until then it stands as text, or as far as it was already tried while it was being
 * written. One that takes too long stays text.
 */
export function createGate(text: Accessor<string>, live: Accessor<boolean>): Accessor<Projection> {
  const [answer, setAnswer] = createSignal<Answer>()
  const state = { busy: false }
  const gone = new AbortController()
  onCleanup(() => gone.abort())

  const shown = createMemo<Shown>((previous) => {
    const value = text()
    const draw = (part: string): Shown => ({
      text: part,
      blocks: project(previous, part, live()).blocks,
      how: "tried",
    })
    if (!value || looksSimple(value)) return { ...project(previous, value, live()), how: "simple" }
    const last = answered(answer(), live())
    const tried = last?.text === value ? last.quick : triedMarkdown(value, live())
    if (tried) return draw(value)
    // What follows a text that takes too long takes too long as well.
    if (tried === false || tooMuch(value) || (live() && last && !last.quick && value.startsWith(last.text)))
      return plain(value)
    // Its end is being tried: what was drawn stays, also when the finished text takes the place of the growing one.
    const kept = previous && previous.how !== "plain" && value.startsWith(previous.text) ? previous : undefined
    if (last?.quick && value.startsWith(last.text) && last.text.length > (kept?.text.length ?? 0))
      return draw(last.text)
    if (kept) return kept
    const beginning = triedBeginning(value)
    return beginning && beginning.length > value.length * 0.8 ? draw(beginning) : plain(value)
  })

  createEffect(() => {
    const value = text()
    const growing = live()
    const last = answered(answer(), growing)
    if (!value || state.busy || last?.text === value || looksSimple(value)) return
    if (triedMarkdown(value, growing) !== undefined || tooMuch(value)) return
    if (growing && last && !last.quick && value.startsWith(last.text)) return
    state.busy = true
    void readsQuickly(value, { live: growing, signal: gone.signal }).then((quick) => {
      state.busy = false
      if (!gone.signal.aborted) setAnswer({ text: value, quick, live: growing })
    })
  })

  return shown
}

/** What was too slow while it grew may have been held up by its open end, so the finished text is tried again. */
function answered(last: Answer | undefined, live: boolean) {
  return last?.live && !live && !last.quick ? undefined : last
}

function plain(text: string): Shown {
  return { text, blocks: [{ raw: text, src: text, mode: "plain" }], how: "plain" }
}
