import { createEffect, createMemo, createSignal, Match, on, onCleanup, onMount, Show, Switch } from "solid-js"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { simulatorApi } from "@/features/simulator/api"
import type { Device, Frame } from "@/features/simulator/types"
import { deviceLayout } from "@/features/simulator/view"
import type { VxsKey } from "../../i18n"
import { createTyping, devicePoint, gesture } from "./input"
import type { PaneModel } from "./pane"

/** The device on its dark stage, or what stands in its place while there is none to draw. */
export function SimulatorStage(props: { model: PaneModel }) {
  const t = props.model.ctx.t
  const [size, setSize] = createSignal({ width: 655, height: 721 })
  let root: HTMLDivElement | undefined
  onMount(() => {
    if (!root) return
    const measure = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height + 24 })
    })
    measure.observe(root)
    onCleanup(() => measure.disconnect())
  })
  const problem = (): { title: VxsKey; sub?: VxsKey } => {
    const kind = props.model.sim.snapshot()?.problem
    if (kind === "setup") return { title: "vxs.simulator.problem.setup", sub: "vxs.simulator.problem.setup.sub" }
    if (kind === "failed") return { title: "vxs.simulator.problem.failed" }
    return { title: "vxs.simulator.problem.devices", sub: "vxs.simulator.manage.failed" }
  }
  return (
    <div ref={root} data-part="stage">
      <Switch>
        <Match when={props.model.view() === "loading"}>
          <div data-part="message">
            <div data-slot="sub" role="status">
              {t("vxs.simulator.loading")}
            </div>
          </div>
        </Match>
        <Match when={props.model.view() === "problem"}>
          <div data-part="message">
            <div data-slot="title" role="status">
              {t(problem().title)}
            </div>
            <Show when={problem().sub}>{(sub) => <div data-slot="sub">{t(sub())}</div>}</Show>
            <Show when={props.model.sim.snapshot()?.problem === "failed" && props.model.device()}>
              {(device) => (
                <VxsButton onClick={() => void props.model.sim.act({ do: "start" })}>
                  {t("vxs.simulator.start", { name: device().name })}
                </VxsButton>
              )}
            </Show>
          </div>
        </Match>
        <Match when={props.model.device()}>
          {(device) => <DeviceView model={props.model} device={device()} stage={size()} />}
        </Match>
      </Switch>
    </div>
  )
}

function DeviceView(props: { model: PaneModel; device: Device; stage: { width: number; height: number } }) {
  const t = props.model.ctx.t
  const view = props.model.view
  const snapshot = () => props.model.sim.snapshot()
  const layout = createMemo(() => deviceLayout(props.device, props.model.landscape(), props.stage))
  // With an app open its picture shows, whoever has the device; every other state has words in its place.
  const live = createMemo(
    () => !!snapshot()?.app && props.device.state === "on" && ["driving", "control", "running", "other"].includes(view()),
  )
  const input = () => live() && view() !== "other" && snapshot()?.touch !== "none"
  const typing = createTyping((step) => void props.model.sim.act({ do: "touch", step }))
  onCleanup(() => typing.flush())

  let pressed: { x: number; y: number; at: number } | undefined
  const point = (event: PointerEvent & { currentTarget: HTMLElement }) =>
    devicePoint({ x: event.clientX, y: event.clientY }, event.currentTarget.getBoundingClientRect(), layout().points)

  const touch = () => {
    const step = snapshot()?.lease?.step
    if (view() !== "driving" || step?.x === undefined || step.y === undefined) return
    return {
      left: `${Math.round((step.x * layout().screen.width) / layout().points.width)}px`,
      top: `${Math.round((step.y * layout().screen.height) / layout().points.height)}px`,
    }
  }

  const caption = () => {
    const error = props.model.sim.error()
    if (error) return t(error === "manage" ? "vxs.simulator.manage.failed" : "vxs.simulator.error")
    if (view() === "other") return t("vxs.simulator.other")
    if (live() && snapshot()?.touch === "preparing") return t("vxs.simulator.touch.preparing")
    if (live() && snapshot()?.touch === "failed") return t("vxs.simulator.touch.failed")
    if (live() && snapshot()?.touch === "none") return t("vxs.simulator.touch.none")
    return `${props.device.name} · ${props.device.os} · ${layout().percent}%`
  }

  return (
    <>
      <div
        data-part="device"
        data-off={view() === "off" ? "" : undefined}
        data-round={layout().round ? "" : undefined}
        style={{ width: `${layout().box.width}px`, height: `${layout().box.height}px` }}
      >
        <div
          data-slot="frame"
          style={{
            width: `${layout().outer.width}px`,
            height: `${layout().outer.height}px`,
            transform: `scale(${layout().scale})`,
          }}
        >
          <Show when={view() === "driving" || view() === "control"}>
            <div aria-hidden="true" data-slot="glow" />
          </Show>
          <div data-slot="bezel">
            <div
              data-slot="screen"
              data-live={live() ? "" : undefined}
              // The keys go to the device while its screen has the focus, so a screen reader must pass them on.
              role={input() ? "application" : "region"}
              tabIndex={input() ? 0 : undefined}
              aria-label={
                live()
                  ? t("vxs.simulator.screen.app", { app: snapshot()?.app?.name ?? "", name: props.device.name })
                  : t("vxs.simulator.screen", { name: props.device.name })
              }
              style={{ width: `${layout().screen.width}px`, height: `${layout().screen.height}px` }}
              on:keydown={(event) => {
                if (!input() || !typing.key(event)) return
                // Kept from the page: typing anywhere else in a session goes to the message box.
                event.preventDefault()
                event.stopPropagation()
              }}
              onPointerDown={(event) => {
                if (!input() || event.button !== 0) return
                event.currentTarget.setPointerCapture(event.pointerId)
                pressed = { ...point(event), at: event.timeStamp }
              }}
              onPointerUp={(event) => {
                if (!pressed) return
                typing.flush()
                void props.model.sim.act({
                  do: "touch",
                  step: gesture(pressed, point(event), event.timeStamp - pressed.at),
                })
                pressed = undefined
              }}
              onPointerCancel={() => (pressed = undefined)}
            >
              <Show when={live()} fallback={<Message model={props.model} />}>
                <Picture model={props.model} udid={props.device.udid} />
                <Show when={touch()}>
                  {(at) => (
                    <div aria-hidden="true" data-slot="touch" style={at()}>
                      <span data-slot="point" />
                      <span data-slot="ripple" />
                      <span data-slot="tag">{t("vxs.simulator.vector")}</span>
                    </div>
                  )}
                </Show>
              </Show>
              <Show when={layout().island}>
                <span aria-hidden="true" data-slot="island" data-landscape={props.model.landscape() ? "" : undefined} />
              </Show>
            </div>
          </div>
          <Show when={view() === "off"}>
            <div data-slot="off">
              <div data-slot="title">{t("vxs.simulator.off")}</div>
              <VxsButton onClick={() => void props.model.sim.act({ do: "start" })}>
                {t("vxs.simulator.start", { name: props.device.name })}
              </VxsButton>
            </div>
          </Show>
        </div>
      </div>
      <div data-part="caption" role="status">
        {caption()}
      </div>
    </>
  )
}

/** What the dark screen says while no app is on it. */
function Message(props: { model: PaneModel }) {
  const t = props.model.ctx.t
  const view = props.model.view
  const target = props.model.target
  return (
    <Show when={view() !== "off"}>
      <div data-part="message">
        <Switch
          fallback={
            <>
              <div data-slot="title">{t("vxs.simulator.idle")}</div>
              <Show when={view() !== "building" && target()}>
                {(app) => <div data-slot="sub">{t("vxs.simulator.idle.sub", { name: app().name })}</div>}
              </Show>
              <Show when={target() && ["idle", "failed", "permission"].includes(view())}>
                <VxsButton onClick={() => void props.model.sim.act({ do: "run" })}>{t("vxs.simulator.run")}</VxsButton>
              </Show>
            </>
          }
        >
          <Match when={view() === "starting"}>
            <div data-slot="title">{t("vxs.simulator.starting", { name: props.model.device()?.name ?? "" })}</div>
          </Match>
          <Match when={view() === "noapp"}>
            <div data-slot="title">{t("vxs.simulator.noapp")}</div>
            <div data-slot="sub">{t("vxs.simulator.noapp.sub")}</div>
          </Match>
        </Switch>
      </div>
    </Show>
  )
}

/** The desktop's stills, newest first. A hidden window asks for none, and only one is decoded at a time. */
function Picture(props: { model: PaneModel; udid: string }) {
  let canvas: HTMLCanvasElement | undefined
  const [hidden, setHidden] = createSignal(document.visibilityState === "hidden")
  const visible = () => setHidden(document.visibilityState === "hidden")
  document.addEventListener("visibilitychange", visible)
  onCleanup(() => document.removeEventListener("visibilitychange", visible))
  onCleanup(() => props.model.setPicture(undefined))

  let waiting: Frame | undefined
  let drawing = false
  const draw = async (): Promise<void> => {
    const frame = waiting
    if (!frame || !canvas) return
    waiting = undefined
    const image = await createImageBitmap(new Blob([new Uint8Array(frame.jpeg)], { type: "image/jpeg" })).catch(
      () => undefined,
    )
    // A broken picture is left out; the next one replaces it.
    if (image) {
      canvas.width = image.width
      canvas.height = image.height
      canvas.getContext("2d")?.drawImage(image, 0, 0)
      image.close()
      props.model.setPicture(frame)
    }
    return draw()
  }

  createEffect(
    on([() => props.udid, hidden], ([udid, away]) => {
      if (away) return
      const off = simulatorApi()?.watch(udid, (frame) => {
        waiting = frame
        if (drawing) return
        drawing = true
        void draw().finally(() => (drawing = false))
      })
      onCleanup(() => off?.())
    }),
  )
  return <canvas ref={canvas} data-slot="picture" aria-hidden="true" />
}
