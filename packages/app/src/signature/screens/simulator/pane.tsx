// The iOS Simulator pane (Simulator board; build/features/simulator.md 3): toolbar, the bar that says who has the
// device, the device itself, and the logs. The desktop holds the state; the pane draws its snapshot and passes on what
// the person does. Nothing here draws an app's screen: the picture is the desktop's.
import { createEffect, createMemo, createSignal, onCleanup, Show, type Accessor } from "solid-js"
import { usePlatform } from "@/context/platform"
import { usePrompt } from "@/context/prompt"
import { useSDK } from "@/context/sdk"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useSync } from "@/context/sync"
import { useFollowups } from "@/features/followup/followup-queue"
import { simulatorApi } from "@/features/simulator/api"
import { createSimulator, onThisComputer, type Simulator } from "@/features/simulator/store"
import type { Device, Frame, LogLine, Target } from "@/features/simulator/types"
import { appendLog, selectedDevice, selectedTarget, simulatorView, type View } from "@/features/simulator/view"
import type { VxsKey } from "../../i18n"
import type { PanelContext } from "../../registry/context"
import { SimulatorBars } from "./bars"
import { SimulatorLogs } from "./logs"
import { sendLogs, sendScreenshot } from "./send"
import { SimulatorStage } from "./stage"
import { SimulatorToolbar } from "./toolbar"

export type PaneModel = {
  ctx: PanelContext
  sim: Simulator
  view: Accessor<View>
  device: Accessor<Device | undefined>
  target: Accessor<Target | undefined>
  landscape: Accessor<boolean>
  /** The device's log, oldest first. */
  logs: Accessor<readonly LogLine[]>
  /** The picture last drawn, for the screenshot. */
  picture: Accessor<Frame | undefined>
  setPicture(frame: Frame | undefined): void
  /** Ends the turn and lets go of the device. */
  stop(): void
  screenshot(): void
  sendErrors(): void
}

export function SimulatorPane(props: { ctx: PanelContext }) {
  const platform = usePlatform()
  const prompt = usePrompt()
  const sdk = useSDK()
  const serverSDK = useServerSDK()
  const sync = useSync()
  const followups = useFollowups()
  const session = createMemo(() => props.ctx.session)
  const sim = createSimulator(session)
  const device = createMemo(() => {
    const snapshot = sim.snapshot()
    return snapshot && selectedDevice(snapshot)
  })
  const view = createMemo(() => {
    const id = session()?.id ?? ""
    return simulatorView(sim.snapshot(), {
      sessionID: id,
      busy: sync().data.session_working(id),
      asking: !!sync().data.permission[id]?.some((item) => item.permission === "simulator"),
    })
  })

  const [logs, setLogs] = createSignal<readonly LogLine[]>([])
  createEffect(() => {
    const udid = device()?.udid
    setLogs([])
    if (!udid) return
    const off = simulatorApi()?.onLog((from, line) => {
      if (from === udid) setLogs((lines) => appendLog(lines, line))
    })
    onCleanup(() => off?.())
  })
  const [picture, setPicture] = createSignal<Frame>()

  const model: PaneModel = {
    ctx: props.ctx,
    sim,
    view,
    device,
    target: () => {
      const snapshot = sim.snapshot()
      return snapshot && selectedTarget(snapshot)
    },
    landscape: () => sim.snapshot()?.orientation === "landscape",
    logs,
    picture,
    setPicture,
    stop: () => {
      const id = session()?.id
      if (!id) return
      // As the composer's Stop does: the queue waits until Resume.
      void followups.pause(ServerConnection.key(serverSDK().server), id, "aborted")
      void sdk()
        .client.session.abort({ sessionID: id })
        .catch(() => {})
      void sim.act({ do: "release" })
    },
    screenshot: () => {
      const frame = picture()
      const current = device()
      if (!frame || !current) return
      const turned = sim.snapshot()?.orientation === "landscape"
      sendScreenshot(prompt, frame, {
        name: current.name,
        width: turned ? current.height : current.width,
        height: turned ? current.width : current.height,
      })
    },
    sendErrors: () => {
      const errors = logs().filter((line) => line.level === "error")
      const first = errors[0]
      if (!first) return
      const count =
        errors.length === 1
          ? props.ctx.t("vxs.simulator.logs.error.one")
          : props.ctx.t("vxs.simulator.logs.error.many", { count: errors.length })
      sendLogs(prompt, `${first.source} · ${count}`, errors)
    },
  }

  const away = (): VxsKey | undefined => {
    if (!simulatorApi()) return "vxs.simulator.problem.xcode"
    if (!onThisComputer(serverSDK().server, platform.platform === "desktop")) return "vxs.simulator.problem.remote"
    if (sim.snapshot()?.problem === "no_xcode") return "vxs.simulator.problem.xcode"
  }

  // Rotate and Home answer to their keys only while the pane has the focus, and never inside a text field.
  const keys = (event: KeyboardEvent) => {
    if (!event.metaKey || event.ctrlKey || event.altKey || event.target instanceof HTMLInputElement) return
    if (view() === "other" || device()?.state !== "on" || sim.snapshot()?.touch === "none") return
    const home = event.shiftKey && event.key.toLowerCase() === "h"
    const rotate = !event.shiftKey && event.key === "ArrowRight"
    if (!home && !rotate) return
    event.preventDefault()
    event.stopPropagation()
    void sim.act({
      do: "touch",
      step: home ? { kind: "home" } : { kind: "rotate", to: model.landscape() ? "portrait" : "landscape" },
    })
  }

  return (
    <div data-vxs-screen="simulator" data-view={view()} on:keydown={keys}>
      <Show
        when={away()}
        fallback={
          <>
            <Show when={device() && view() !== "problem"}>
              <SimulatorToolbar model={model} />
              <SimulatorBars model={model} />
            </Show>
            <SimulatorStage model={model} />
            <Show when={device() && view() !== "problem"}>
              <SimulatorLogs model={model} />
            </Show>
          </>
        }
      >
        {(reason) => (
          <div data-part="stage">
            <div data-part="message">
              <div data-slot="title">{props.ctx.t(reason())}</div>
            </div>
          </div>
        )}
      </Show>
    </div>
  )
}
