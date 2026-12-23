// The open session's side of the iOS Simulator (U46A.4): whether the pane is offered, the work line, and the pane
// opening by itself when the agent starts using the simulator. The composer region calls it once.
import { createEffect, createMemo, on, onCleanup, type Accessor } from "solid-js"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { useServerSDK } from "@/context/server-sdk"
import { useSync } from "@/context/sync"
import { simulatorApi } from "@/features/simulator/api"
import { createSimulator, onThisComputer, setSimulatorFacts } from "@/features/simulator/store"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useSignature } from "../../flag"
import { opensSimulator, simulatorCalls, simulatorUse } from "./opening"

const PANE = "simulator"
const COMMAND = `panels.open.${PANE}`

// The busy stretch each session's pane is done with, by session: named by the last message the person sent. It outlives
// the composer, so leaving the session and coming back does not open the pane again.
const handled = new Map<string, string>()

type Input = {
  sessionID: Accessor<string | undefined>
  working: Accessor<boolean>
  /** The permission the session waits on. */
  permission: Accessor<string | undefined>
}

export function useSimulatorSession(input: Input) {
  const signature = useSignature()
  const active = createMemo(() => signature() && !!simulatorApi())
  const session = createMemo(() => (active() ? createSimulatorSession(input) : undefined))
  return {
    /** "Using the iOS Simulator", for the work line. */
    line: () => session()?.line(),
    /** Whether this version can touch the screen; assumed until the desktop says otherwise. */
    touch: () => session()?.touch() ?? true,
  }
}

function createSimulatorSession(input: Input) {
  const command = useCommand()
  const language = useLanguage()
  const layout = useSessionLayout()
  const platform = usePlatform()
  const sdk = useSDK()
  const serverSDK = useServerSDK()
  const sync = useSync()

  const local = createMemo(
    () =>
      platform.os !== "windows" &&
      platform.os !== "linux" &&
      onThisComputer(serverSDK().server, platform.platform === "desktop"),
  )
  const simulator = createSimulator(() => {
    const id = input.sessionID()
    return id && local() ? { id, directory: sdk().directory } : undefined
  })
  const messages = () => sync().data.message[input.sessionID() ?? ""] ?? []
  const use = createMemo(() =>
    simulatorUse({
      sessionID: input.sessionID() ?? "",
      working: input.working(),
      permission: input.permission(),
      calls: simulatorCalls(messages(), sync().data.part),
      snapshot: simulator.snapshot(),
    }),
  )

  createEffect(() => {
    const snapshot = simulator.snapshot()
    setSimulatorFacts({ offered: !!snapshot && snapshot.problem !== "no_xcode", using: use().driving })
  })
  onCleanup(() => setSimulatorFacts({ offered: false, using: false }))

  const run = createMemo(() =>
    input.working() ? messages().findLast((message) => message.role === "user")?.id : undefined,
  )
  const shown = createMemo(() => layout.view().reviewPanel.opened() && layout.tabs().all().includes(PANE))
  createEffect(
    on([input.sessionID, run, shown], ([id, now, open], previous) => {
      if (!id || !now || previous?.[0] !== id) return
      // A message sent while the turn runs steers it: still the same stretch.
      if (previous[1] && handled.get(id) === previous[1]) handled.set(id, now)
      if (previous[2] && !open) handled.set(id, now)
    }),
  )

  const available = createMemo(() => command.options.some((option) => option.id === COMMAND && !option.disabled))
  createEffect(() => {
    const id = input.sessionID()
    const now = run()
    if (!id || !now) return
    if (
      !opensSimulator({
        started: use().started,
        available: available(),
        width: window.innerWidth,
        run: now,
        handled: handled.get(id),
      })
    )
      return
    handled.set(id, now)
    // What `ctx.openPanel` will do (U07B.2). A pane already on show stays as it is.
    if (shown() && layout.tabs().active() === PANE) return
    command.trigger(COMMAND)
  })

  return {
    line: () => (use().line ? language.t("vxs.simulator.chat.using") : undefined),
    touch: () => simulator.snapshot()?.touch !== "none",
  }
}
