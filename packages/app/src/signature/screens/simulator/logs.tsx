import { createEffect, createMemo, createSignal, createUniqueId, For, on, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsSegmented, VxsSegmentedItem } from "@vectordevai/ui/signature/recipes/segmented"
import { usePrompt } from "@/context/prompt"
import type { LogLine } from "@/features/simulator/types"
import { filterLogs } from "@/features/simulator/view"
import { Persist, persisted } from "@/utils/persist"
import { StateGlyph } from "./glyph"
import type { PaneModel } from "./pane"
import { logSubject, logTime, sendLogs } from "./send"

const HEIGHT = { min: 120, normal: 200, max: 360 }

/** The device's log in a drawer at the pane's bottom: one line shut, a list with a filter when open. */
export function SimulatorLogs(props: { model: PaneModel }) {
  const t = props.model.ctx.t
  const prompt = usePrompt()
  const id = createUniqueId()
  const [drawer, setDrawer] = persisted(
    Persist.workspace(props.model.ctx.session?.directory ?? "", "simulator.logs"),
    createStore({ open: false, height: HEIGHT.normal }),
  )
  const [only, setOnly] = createSignal<"all" | "errors">("all")
  const [text, setText] = createSignal("")
  const errors = createMemo(() => props.model.logs().filter((line) => line.level === "error").length)
  const count = () =>
    errors() === 1 ? t("vxs.simulator.logs.error.one") : t("vxs.simulator.logs.error.many", { count: errors() })
  const rows = createMemo(() => filterLogs(props.model.logs(), { errors: only() === "errors", text: text() }))
  const height = () => Math.min(HEIGHT.max, Math.max(HEIGHT.min, drawer.height))
  const resize = (next: number) => setDrawer("height", Math.min(HEIGHT.max, Math.max(HEIGHT.min, Math.round(next))))

  // New lines keep the end in view, unless the person has scrolled up to read.
  let list: HTMLDivElement | undefined
  let atEnd = true
  createEffect(
    on([rows, () => drawer.open], () => {
      if (list && atEnd) list.scrollTop = list.scrollHeight
    }),
  )

  let drag: { y: number; height: number } | undefined
  const send = (line: LogLine) =>
    sendLogs(
      prompt,
      `${line.source} · ${line.level === "warn" ? t("vxs.simulator.logs.warnAtom") : logSubject(line)}`,
      [line],
    )

  return (
    <div
      data-part="logs"
      data-open={drawer.open ? "" : undefined}
      style={{ height: drawer.open ? `${height()}px` : undefined }}
    >
      <Show when={drawer.open}>
        <div
          data-slot="resize"
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label={t("vxs.simulator.logs.resize")}
          aria-valuemin={HEIGHT.min}
          aria-valuemax={HEIGHT.max}
          aria-valuenow={height()}
          title={t("vxs.simulator.logs.resizeTip")}
          onPointerDown={(event) => {
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            drag = { y: event.clientY, height: height() }
          }}
          onPointerMove={(event) => {
            if (drag) resize(drag.height + drag.y - event.clientY)
          }}
          onPointerUp={() => (drag = undefined)}
          onPointerCancel={() => (drag = undefined)}
          onKeyDown={(event) => {
            const step = { ArrowUp: 10, ArrowDown: -10 }[event.key]
            if (!step) return
            event.preventDefault()
            resize(height() + step)
          }}
        />
      </Show>
      <button
        type="button"
        data-slot="toggle"
        aria-expanded={drawer.open}
        aria-controls={id}
        title={t(drawer.open ? "vxs.simulator.logs.hide" : "vxs.simulator.logs.show")}
        onClick={() => setDrawer("open", !drawer.open)}
      >
        <span aria-hidden="true" data-slot="arrow">
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M6 14.5l6-6 6 6" />
          </svg>
        </span>
        <span data-slot="name">{t("vxs.simulator.logs")}</span>
        <Show when={errors() > 0}>
          <span data-slot="count" role="img" aria-label={count()}>
            <StateGlyph kind="failed" size={10} />
            {errors()}
          </span>
        </Show>
        <span data-slot="space" />
        <span data-slot="latest">{props.model.logs().at(-1)?.text ?? t("vxs.simulator.logs.none")}</span>
      </button>
      <Show when={drawer.open}>
        <div data-slot="filters">
          <VxsSegmented
            aria-label={t("vxs.simulator.logs.which")}
            value={only()}
            onChange={(value) => setOnly(value === "errors" ? "errors" : "all")}
          >
            <VxsSegmentedItem value="all">{t("vxs.simulator.logs.all")}</VxsSegmentedItem>
            <VxsSegmentedItem value="errors">{t("vxs.simulator.logs.errors")}</VxsSegmentedItem>
          </VxsSegmented>
          <input
            data-slot="filter"
            aria-label={t("vxs.simulator.logs.filter")}
            placeholder={t("vxs.simulator.logs.filter")}
            value={text()}
            onInput={(event) => setText(event.currentTarget.value)}
          />
          <span data-slot="space" />
          <VxsButton
            kind="ghost"
            size={22}
            data-slot="send-errors"
            disabled={errors() === 0}
            onClick={() => props.model.sendErrors()}
          >
            {t("vxs.simulator.logs.sendErrors")}
          </VxsButton>
        </div>
        <div
          ref={list}
          id={id}
          data-slot="lines"
          role="log"
          tabIndex={0}
          aria-label={t("vxs.simulator.logs.label")}
          onScroll={(event) => {
            const box = event.currentTarget
            atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 8
          }}
        >
          <For
            each={rows()}
            fallback={
              <div data-slot="none">
                {t(props.model.logs().length === 0 ? "vxs.simulator.logs.none" : "vxs.simulator.logs.noMatch")}
              </div>
            }
          >
            {(line) => (
              <div data-slot="line">
                <span data-slot="time">{logTime(line.at)}</span>
                <span data-slot="level" data-level={line.level}>
                  <span data-slot="level-name">{t(`vxs.simulator.logs.${line.level}`)}</span>
                  <Show when={line.level !== "info"}>
                    <StateGlyph kind={line.level === "error" ? "failed" : "needs"} size={10} />
                  </Show>
                </span>
                <span data-slot="source">{line.source}</span>
                <span data-slot="text" title={line.text}>
                  {line.text}
                </span>
                <VxsButton kind="ghost" size={20} onClick={() => send(line)}>
                  {t("vxs.simulator.send")}
                </VxsButton>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}
