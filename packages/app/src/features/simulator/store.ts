// The desktop's simulator as one session sees it: its snapshot, kept fresh, and what the person does with it.
import { createEffect, createMemo, createSignal, on, onCleanup, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import { ServerConnection } from "@/context/server"
import { isLocalBrowserUrl } from "@/features/browser-agent/types"
import { simulatorApi } from "./api"
import type { PersonInput, Snapshot } from "./types"

type Session = { id: string; directory: string }
type Do = PersonInput extends infer Input
  ? Input extends { sessionID: string; directory: string }
    ? Omit<Input, "sessionID" | "directory">
    : never
  : never

export type Simulator = ReturnType<typeof createSimulator>

export function createSimulator(session: Accessor<Session | undefined>) {
  const [snapshot, setSnapshot] = createSignal<Snapshot>()
  const [error, setError] = createSignal<Do["do"]>()
  const key = createMemo(() => {
    const current = session()
    return current && `${current.directory}\u0000${current.id}`
  })

  createEffect(
    on(key, () => {
      setSnapshot(undefined)
      setError(undefined)
      const api = simulatorApi()
      const current = session()
      if (!api || !current) return
      // Answers can overtake each other: only the last question's counts.
      let asked = 0
      let gone = false
      const read = () => {
        const turn = ++asked
        void api.snapshot(current.directory, current.id, localPage(current.id)).then(
          (next) => {
            if (!gone && turn === asked) setSnapshot(next)
          },
          () => {
            if (gone || turn !== asked) return
            setSnapshot((last) => ({ ...(last ?? NOTHING), problem: "failed" }))
          },
        )
      }
      const off = api.onChange(read)
      read()
      onCleanup(() => {
        gone = true
        off()
      })
    }),
  )

  return {
    snapshot,
    /** What the person last asked for that the desktop could not do; cleared by the next thing that works. */
    error,
    act: (input: Do): Promise<boolean> => {
      const api = simulatorApi()
      const current = session()
      if (!api || !current) return Promise.resolve(false)
      return api.person({ ...input, sessionID: current.id, directory: current.directory } as PersonInput).then(
        () => {
          setError(undefined)
          return true
        },
        () => {
          setError(input.do)
          return false
        },
      )
    },
  }
}

/** The localhost page Browser has open for the session (preview-panel.tsx keeps it), which can run on a phone too. */
function localPage(sessionID: string) {
  const url = globalThis.localStorage?.getItem(`vector.preview.url.v1:${sessionID}`)
  return url && isLocalBrowserUrl(url) ? url : undefined
}

const NOTHING: Snapshot = {
  hub: false,
  devices: [],
  targets: [],
  touch: "none",
  orientation: "portrait",
  appearance: "dark",
}

/** The simulator runs on this computer, so only projects whose engine runs here can use it. */
export function onThisComputer(server: ServerConnection.Any | undefined, desktop: boolean) {
  if (!server) return false
  return desktop ? ServerConnection.builtin(server) : ServerConnection.local(server)
}

// Whether the pane is offered and whether Vector is using the simulator, for the pane file, which cannot read the
// session (as `panelFacts` in session/panel-slots.tsx). The open session's composer sets both
// (screens/simulator/session.tsx).
const [facts, setFacts] = createStore({ offered: false, using: false })

export const simulatorFacts = facts
export const setSimulatorFacts = setFacts
