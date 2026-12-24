// Search by meaning: the local model that searches documents. Nothing is downloaded before the user asks.
import type { MemoryModelPayload } from "@vectordevai/sdk/v2/client"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createMemo, createSignal, For, Show } from "solid-js"
import {
  checkLabel,
  embeddedLabel,
  megabytes,
  MODEL_DONE,
  MODEL_DOWNLOADS_OFF,
  MODEL_FALLBACK_UNVERIFIED,
  modelBusy,
  modelHeadline,
  modelLicense,
  modelOffer,
  modelPolling,
  modelProblem,
  POLL,
  runsLabel,
  shortSha,
  sourceLabel,
} from "@/components/settings-v2/memory-documents-model"
import { modelID } from "@/components/settings-v2/memory-search-model"
import { useBrain } from "./brain"
import { typographic } from "./format"
import { Action, Gate, Meter, Panel, Tag } from "./parts"
import { createOnce, restoreFocus, usePolling } from "./read"

export function SearchModel() {
  const brain = useBrain()
  const t = brain.t
  const [tick, setTick] = createSignal(0)
  const status = brain.read((client) => client.memory.model.get({}, { throwOnError: false }), { tick })
  const once = createOnce(brain.settled)
  usePolling(
    createMemo(() => modelPolling(status.value)),
    status.pending,
    POLL,
    () => setTick((value) => value + 1),
  )
  const act = (memoryModelPayload: MemoryModelPayload, done: string) =>
    void once(() => brain.act((client) => client.memory.model.update({ memoryModelPayload }), typographic(done))).then(
      (changed) => {
        if (!changed) return
        // Pause becomes Resume, and a download has no button until it is done: what is there now takes the focus.
        restoreFocus(brain.settled(), () => {
          const panel = document.querySelector('[data-brain="model"]')?.parentElement
          return (
            panel?.querySelector<HTMLElement>('[data-brain="buttons"] button') ??
            panel?.querySelector<HTMLElement>('[data-brain="link"]')
          )
        })
      },
    )
  const ready = () => status.value?.state === "ready"
  const embedded = () => {
    const count = status.value?.embedded
    return ready() && count && count.total > 0 ? Math.round((count.done / count.total) * 100) : undefined
  }
  return (
    <Panel title="vxs.brain.section.search" text={status.value ? typographic(modelHeadline(status.value)) : undefined}>
      <Gate state={status.state()} has={!!status.value} retry={status.retry}>
        <Show when={modelBusy(status.value)}>
          <Meter
            live
            label={t("vxs.brain.search.downloading")}
            value={Math.round((status.value?.progress ?? 0) * 100)}
            width={240}
          />
        </Show>
        <Show when={embedded() !== undefined}>
          <Meter
            live
            label={t("vxs.brain.search.embedded")}
            value={embedded() ?? 0}
            width={240}
            tone={status.value?.paused ? "needs" : "accent"}
          />
        </Show>
        <For
          each={[
            embeddedLabel(status.value),
            checkLabel(status.value),
            sourceLabel(status.value),
            runsLabel(status.value),
            status.value?.downloads === false && !ready() ? MODEL_DOWNLOADS_OFF : undefined,
          ].filter((label) => label !== undefined)}
        >
          {(label) => <p data-part="fact">{typographic(label)}</p>}
        </For>
        <Show when={modelProblem(status.value)}>{(problem) => <p role="alert">{typographic(problem())}</p>}</Show>
        <For each={status.value?.options}>
          {(option) => {
            const used = () => status.value?.model === option.id && status.value?.state !== "absent"
            const offered = () =>
              (status.value?.state === "absent" || (ready() && !used())) && status.value?.downloads !== false
            const full = () =>
              used() && status.value?.state === "failed" && status.value.fallback ? option.fallback : undefined
            return (
              <div data-brain="model" data-model={option.id}>
                <div data-part="head">
                  <span data-part="name">
                    {option.label}
                    <Show when={option.preview}> · {t("vxs.brain.search.preview")}</Show>
                  </span>
                  <Tag accent={used()}>{used() ? t("vxs.brain.search.used") : megabytes(option.bytes)}</Tag>
                </div>
                <p data-part="about">{typographic(option.description)}</p>
                <Show when={option.preview}>{(preview) => <p data-part="about">{typographic(preview())}</p>}</Show>
                <p data-part="license">
                  {modelLicense(option)} ·{" "}
                  <button
                    type="button"
                    data-brain="link"
                    title={`sha256 ${shortSha(option.sha256)}`}
                    onClick={() => brain.platform.openLink(option.source)}
                  >
                    {t("vxs.brain.search.source", { revision: option.revision.slice(0, 8) })}
                  </button>
                </p>
                <Show when={offered()}>
                  <p data-part="offer">{modelOffer(option)}</p>
                  <Action
                    kind={option.preview ? "secondary" : "primary"}
                    data-download=""
                    onClick={() => act({ action: "download", model: modelID(option) }, MODEL_DONE.download)}
                  >
                    <VxsIcon name="download" size={12} stroke-width="1.75" />
                    {t("vxs.brain.search.download", { size: megabytes(option.bytes) })}
                  </Action>
                </Show>
                <Show when={full()}>
                  {(size) => (
                    <Action
                      data-download=""
                      onClick={() =>
                        act({ action: "download", model: modelID(option), variant: "fp32" }, MODEL_DONE.fallback)
                      }
                    >
                      <VxsIcon name="download" size={12} stroke-width="1.75" />
                      {t("vxs.brain.search.full", { size: megabytes(Number(size())) })}
                    </Action>
                  )}
                </Show>
                <Show when={full() || (used() && status.value?.variant === "fp32")}>
                  <p data-part="offer">{typographic(MODEL_FALLBACK_UNVERIFIED)}</p>
                </Show>
              </div>
            )
          }}
        </For>
        <Show when={ready() || status.value?.state === "failed"}>
          <div data-brain="buttons">
            <Show when={ready()}>
              <Show
                when={status.value?.paused}
                fallback={
                  <Action onClick={() => act({ action: "pause" }, MODEL_DONE.pause)}>
                    {t("vxs.brain.search.pause")}
                  </Action>
                }
              >
                <Action onClick={() => act({ action: "resume" }, MODEL_DONE.resume)}>
                  {t("vxs.brain.search.resume")}
                </Action>
              </Show>
            </Show>
            <Action kind="ghost" onClick={() => act({ action: "remove" }, MODEL_DONE.remove)}>
              {t("vxs.brain.search.remove")}
            </Action>
          </div>
        </Show>
      </Gate>
    </Panel>
  )
}
