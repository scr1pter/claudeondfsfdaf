// The line under the header: where a review's diff goes, and that nothing is posted before the person chooses to. With
// Vector Local on it says so instead, with today's own row for GitHub: why it is off, and how to allow it.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { createMemo, createSignal, For, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { DialogAllowSource } from "@/features/local/allow-dialog"
import { OFF_STATE, offInLocal } from "@/features/local/local-model"
import { useLocalStatus } from "@/features/local/use-local"
import { Shield } from "./icons"
import { SendsChip } from "./parts"
import type { VectorscopeState } from "./state"

export function VectorscopeStrip(props: { state: VectorscopeState; onChangeModel: () => void }) {
  const language = useLanguage()
  const choice = () => props.state.choice()
  const signedOut = () => {
    const status = props.state.model.status()
    return status !== undefined && !status.authenticated
  }
  return (
    <div data-vxs-part="vs-strip">
      <div data-vxs-part="vs-strip-row">
        <span data-vxs-part="vs-strip-glyph" aria-hidden="true">
          <Shield />
        </span>
        <Show
          when={!choice().off}
          fallback={
            <>
              <span data-vxs-part="vs-strip-strong">{language.t("vxs.vectorscope.strip.local")}</span>
              <span data-vxs-part="vs-strip-dot" aria-hidden="true">
                ·
              </span>
              <span>{language.t("vxs.vectorscope.strip.postsNothing")}</span>
            </>
          }
        >
          <Show when={choice().sends.length} fallback={<span>{language.t("vxs.vectorscope.strip.none")}</span>}>
            <span>{language.t("vxs.vectorscope.strip.sends")}</span>
            <For each={choice().sends}>{(sends) => <SendsChip sends={sends} />}</For>
          </Show>
          <span data-vxs-part="vs-strip-dot" aria-hidden="true">
            ·
          </span>
          <span data-vxs-part="vs-strip-posts">
            {language.t(signedOut() ? "vxs.vectorscope.strip.postsNothing" : "vxs.vectorscope.strip.posts")}
          </span>
        </Show>
        {/* The Overview has a card for this; the page of one review has not. */}
        <Show when={props.state.page() === "detail" && props.state.model.panel.view !== "local-reviews"}>
          <span data-vxs-part="vs-gap" />
          <Show when={choice().name}>
            {(model) => (
              <span data-vxs-part="vs-strip-model">
                {language.t("vxs.vectorscope.strip.model", { model: model() })}
              </span>
            )}
          </Show>
          <button
            type="button"
            data-vxs-part="vs-quiet"
            data-strip-change=""
            aria-label={language.t("vxs.vectorscope.model.change.aria")}
            title={language.t("vxs.vectorscope.model.change.tip")}
            onClick={props.onChangeModel}
          >
            {language.t("vxs.vectorscope.model.change")}
          </button>
        </Show>
      </div>
      <Show when={props.state.localOn()}>
        <GithubInLocal onChanged={() => void props.state.model.refresh(props.state.repository())} />
      </Show>
    </div>
  )
}

function GithubInLocal(props: { onChanged: () => void }) {
  const language = useLanguage()
  const dialog = useDialog()
  const local = useLocalStatus()
  const [why, setWhy] = createSignal(false)
  const item = createMemo(() => {
    const status = local.status()
    if (!status?.policy.enabled) return undefined
    return offInLocal(status).find((entry) => entry.source.id === "github")
  })
  const allow = () => {
    const status = local.status()
    const client = local.client()
    const source = item()?.source
    if (!status || !client || !source) return
    void dialog.push(() => (
      <DialogAllowSource
        source={source}
        status={status}
        client={client}
        onDone={() => {
          local.refresh()
          props.onChanged()
        }}
      />
    ))
  }
  return (
    <Show when={item()}>
      {(entry) => (
        <>
          <div data-vxs-part="vs-strip-row" data-local="">
            <span data-vxs-part="vs-strip-glyph" aria-hidden="true">
              <span data-vxs-part={entry().state === "allowed" ? "vs-dot" : "vs-ring"} data-on="" />
            </span>
            <span>{OFF_STATE[entry().state]}</span>
            <span data-vxs-part="vs-strip-dot" aria-hidden="true">
              ·
            </span>
            <span>GitHub</span>
            <button
              type="button"
              data-vxs-part="vs-quiet"
              aria-expanded={why()}
              onClick={() => setWhy((open) => !open)}
            >
              {language.t("vxs.vectorscope.local.why")}
            </button>
            <Show when={entry().allowable && entry().state !== "allowed" && local.client()}>
              <button
                type="button"
                data-vxs-part="vs-quiet"
                title={language.t("vxs.vectorscope.local.allow.tip")}
                onClick={allow}
              >
                {language.t("vxs.vectorscope.local.allow")}
              </button>
            </Show>
          </div>
          <Show when={why() || entry().allowed}>
            <div data-vxs-part="vs-strip-why">
              <Show when={entry().allowed}>
                {(allowed) => <p>{language.t("vxs.vectorscope.local.allowed", { reason: allowed().reason })}</p>}
              </Show>
              <Show when={why()}>
                <p>{entry().why}</p>
                <Show when={entry().source.note}>{(note) => <p data-quiet="">{note()}</p>}</Show>
              </Show>
            </div>
          </Show>
        </>
      )}
    </Show>
  )
}
