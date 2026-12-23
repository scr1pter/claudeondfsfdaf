import { createMemo, For, Match, Show, Switch } from "solid-js"
import type { ToolPart } from "@vectordevai/sdk/v2"
import { useSignatureAppearance } from "@vectordevai/ui/signature/appearance"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { BasicTool } from "./basic-tool"
import { vxsCopy, vxsStepLabel, vxsSteps } from "../signature/copy"
import { simulatorRow, simulatorThumb, type SimulatorRowState } from "../signature/simulator-row"
import { Orbit } from "../signature/tool-glyph"

/** A long group keeps its newest pictures on about one line. */
const THUMBS = 8

/** One call of the `simulator` tool: a build, or a step that is running, failed or was stopped. */
export function SimulatorRow(props: { part: ToolPart }) {
  const vxs = useSignatureAppearance()
  const row = createMemo(() => simulatorRow(props.part))
  return (
    <Show
      when={vxs()}
      fallback={
        <BasicTool
          icon="mcp"
          status={props.part.state.status}
          trigger={{ title: vxsCopy.simulator, subtitle: row().text }}
          hideDetails
        />
      }
    >
      <Row state={row().state} text={row().text} result={row().result} />
    </Show>
  )
}

/** Finished steps in a row: the last one's words, how many there were, and their pictures. */
export function SimulatorSteps(props: { parts: ToolPart[] }) {
  const vxs = useSignatureAppearance()
  const thumbs = createMemo(() =>
    props.parts
      .flatMap((part, index) => {
        const src = simulatorThumb(part)
        return src ? [{ src, label: vxsStepLabel(index + 1, simulatorRow(part).text) }] : []
      })
      .slice(-THUMBS),
  )
  return (
    <div
      data-component="simulator-steps"
      data-timeline-part-ids={props.parts.map((part) => part.id).join(",")}
      classList={{ "flex flex-col gap-3": !vxs() }}
    >
      <Show when={vxs()} fallback={<For each={props.parts}>{(part) => <SimulatorRow part={part} />}</For>}>
        <Show when={props.parts.at(-1)}>
          {(last) => <Row state="done" text={simulatorRow(last()).text} result={vxsSteps(props.parts.length)} />}
        </Show>
        <Show when={thumbs().length > 0}>
          <div data-slot="vxs-simulator-thumbs">
            <For each={thumbs()}>
              {(thumb) => (
                <div data-slot="vxs-simulator-thumb" role="img" aria-label={thumb.label} title={thumb.label}>
                  <img src={thumb.src} alt="" width="40" height="86" draggable={false} />
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  )
}

function Row(props: { state: SimulatorRowState; text: string; result?: string }) {
  return (
    <div data-vxs-row="simulator" data-state={props.state}>
      <span data-slot="vxs-tool-glyph" data-pending={props.state === "running" ? "" : undefined} aria-hidden="true">
        <Switch fallback={<VxsIcon name="device-phone" size={16} />}>
          <Match when={props.state === "running"}>
            <Orbit />
          </Match>
          <Match when={props.state === "paused"}>
            <svg width="12" height="12" viewBox="0 0 12 12">
              <path d="M4.25 3v6M7.75 3v6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
            </svg>
          </Match>
          <Match when={props.state === "stopped"}>
            <svg width="12" height="12" viewBox="0 0 12 12">
              <rect x="3" y="3" width="6" height="6" rx="1.25" fill="currentColor" />
            </svg>
          </Match>
          <Match when={props.state === "failed"}>
            <svg width="12" height="12" viewBox="0 0 12 12">
              <circle cx="6" cy="6" r="5.5" fill="currentColor" fill-opacity="0.18" />
              <path
                d="M3.6 3.6l4.8 4.8M8.4 3.6L3.6 8.4"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
              />
            </svg>
          </Match>
        </Switch>
      </span>
      <span data-slot="vxs-simulator-name">{vxsCopy.simulator}</span>
      <span data-slot="vxs-simulator-text" title={props.text}>
        {props.text}
      </span>
      <Show when={props.result}>
        <span data-slot="vxs-tool-result">{props.result}</span>
      </Show>
    </div>
  )
}
