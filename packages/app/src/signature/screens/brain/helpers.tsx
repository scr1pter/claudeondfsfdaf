// Brain helpers: whether Codium may help, and the two that ask a model. Both show what a model would receive first,
// and only the user's own button sends it. The consent's words are the app's, unchanged.
import type { MemoryBootstrap, MemoryDocument } from "@vectordevai/sdk/v2/client"
import { Billing } from "@vectordevai/schema/billing"
import { createEffect, createMemo, createResource, createSignal, For, on, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import {
  BRAIN_HELPERS,
  boundedBootstrap,
  brainAccessible,
  brainControls,
  brainOffered,
  runBrainBootstrap,
  runnableEstimate,
  saveBrainConsent,
} from "@/components/settings-v2/memory-brain-model"
import { distillEstimateLabel, statusTone } from "@/components/settings-v2/memory-documents-model"
import { useProviders } from "@/hooks/use-providers"
import { onCodiumChange } from "@/vector-account"
import { SettingsRow, SettingsSwitch } from "../../settings/parts"
import { useBrain } from "./brain"
import { typographic } from "./format"
import { Action, Choice, escape, Head, useReturn } from "./parts"

type Kind = "documents" | "bootstrap"
/** What one preview may hold, the same as the engine's own (runBrainBootstrap refuses anything larger). */
const LIMIT = { tokens: 7_500, documents: 4 }

export function Helpers(props: { documents: readonly MemoryDocument[]; onReview: (id: string) => void }) {
  const brain = useBrain()
  const t = brain.t
  const providers = useProviders(brain.directory)
  const [revision, setRevision] = createSignal(0)
  const [state, setState] = createStore<{
    open?: Kind
    model: string
    preparing: boolean
    running: boolean
    saving: boolean
    preview?: MemoryBootstrap
    note: string
    error: string
    results: { id: string; title: string; records: number; failed: boolean }[]
  }>({ model: "", preparing: false, running: false, saving: false, note: "", error: "", results: [] })
  const life = { alive: true, generation: 0 }
  onCleanup(() => {
    life.alive = false
    life.generation++
  })
  const again = () => setRevision((value) => value + 1)
  onCleanup(onCodiumChange(again))
  if (brain.platform.vectorAccount) onCleanup(brain.platform.vectorAccount.onChange(again))
  const [plan, { mutate }] = createResource(
    () => ({ revision: revision() }),
    () => brain.plan(),
    // With a first value the page stays in place, and keeps its focus, while the plan is read.
    { initialValue: undefined },
  )
  const offered = createMemo(() => brainOffered(plan.latest))
  const accessible = createMemo(() => brainAccessible(plan.latest))
  const fresh = async () => {
    const asked = revision()
    const status = await brain.plan()
    if (!life.alive || asked !== revision()) return false
    mutate(status)
    return brainAccessible(status)
  }
  const settings = () => brain.settings()
  const models = createMemo(() =>
    providers
      .connected()
      .filter((provider) => !Billing.isCodium(provider.id))
      .flatMap((provider) =>
        Object.values(provider.models).map((model) => ({
          value: `${provider.id}/${model.id}`,
          label: `${model.name} · ${provider.name}`,
        })),
      )
      .toSorted((left, right) => left.label.localeCompare(right.label)),
  )
  // Another engine, repository, model or permission ends what was previewed. Nothing runs again by itself.
  createEffect(
    on(
      [
        brain.client,
        brain.directory,
        () => settings()?.codiumHelpers,
        () => settings()?.distillation,
        () => state.model,
        offered,
        revision,
      ],
      () => {
        life.generation++
        setState({ preview: undefined, results: [], note: "", error: "" })
      },
      { defer: true },
    ),
  )

  const consent = async (on: boolean) => {
    const client = brain.client()
    if (!client || state.saving) return
    const asked = revision()
    setState("saving", true)
    const saved = await saveBrainConsent(on ? "on" : "off", {
      current: () => life.alive && brain.client() === client && revision() === asked,
      available: fresh,
      read: () => client.memory.settings.get({}, { throwOnError: false }),
      write: (value) => client.memory.settings.update(value, { throwOnError: false }),
    })
    if (!life.alive) return
    setState("saving", false)
    if (saved.state !== "saved") return brain.fail(t("vxs.brain.helpers.unsaved"))
    brain.say(t("vxs.brain.helpers.saved"))
    brain.refresh()
  }

  const readable = () =>
    props.documents
      .filter((document) => statusTone(document) === "good" || document.status === "partial")
      .slice(0, LIMIT.documents)
  // The user's documents ask the default model when none is chosen; the first look at a repository needs a named one.
  const ready = (kind: Kind) => kind === "documents" || !!state.model || offered()
  const prepare = async (kind: Kind) => {
    const client = brain.client()
    if (!client || state.preparing || state.running || !ready(kind)) return
    const generation = ++life.generation
    const model = state.model ? { model: state.model } : {}
    setState({ preparing: true, preview: undefined, results: [], note: "", error: "" })
    const preview = await (kind === "bootstrap"
      ? client.memory.bootstrap.prepare(model, { throwOnError: false }).then((result) => result.data)
      : Promise.all(
          readable().map((document) =>
            client.memory.distill
              .estimate(
                { documentID: document.id, ...model, maxTokens: String(LIMIT.tokens) },
                { throwOnError: false },
              )
              .then((result) =>
                result.data ? { id: document.id, title: document.title, estimate: result.data } : undefined,
              ),
          ),
        ).then((all) => {
          const found = all.filter((item) => item !== undefined)
          if (found.length < all.length) return undefined
          return { type: "ready" as const, queued: 0, pending: 0, maxTokens: LIMIT.tokens, documents: found }
        })
    ).catch(() => undefined)
    if (!life.alive) return
    setState("preparing", false)
    if (generation !== life.generation || brain.client() !== client) return
    if (!preview || !boundedBootstrap(preview)) return setState("error", t("vxs.brain.helpers.unprepared"))
    setState("preview", preview)
  }
  const send = async () => {
    const client = brain.client()
    const preview = state.preview
    if (!client || !preview || state.running || state.preparing) return
    const generation = life.generation
    const current = () =>
      life.alive &&
      generation === life.generation &&
      brain.client() === client &&
      settings()?.distillation === true
    setState({ running: true, error: "", note: "", results: [] })
    const result = await runBrainBootstrap(preview, {
      current: async (estimate) => {
        if (!current()) return false
        const codium = estimate.costKind === "codium" || Billing.isCodium(estimate.model?.split("/")[0])
        // Codium helps only with the owner's own yes, read again right before each document is sent.
        if (codium && (settings()?.codiumHelpers !== "on" || !offered() || !(await fresh()))) return false
        return current()
      },
      send: (request) => client.memory.distill.run(request, { throwOnError: false }),
      result: (title, answer) => {
        if (!life.alive) return
        setState("results", (all) => [
          ...all,
          {
            id: preview.documents.find((document) => document.title === title)?.id ?? "",
            title,
            records: answer.records.length,
            failed: answer.error !== undefined,
          },
        ])
      },
    })
    if (!life.alive) return
    setState({ running: false, preview: undefined })
    if (result.state === "failed") setState("error", t("vxs.brain.helpers.stopped"))
    if (result.state === "invalid") setState("error", t("vxs.brain.helpers.invalid"))
    if (result.state === "changed") setState("note", t("vxs.brain.helpers.changed"))
    if (result.state === "done") setState("note", t("vxs.brain.helpers.finished"))
    brain.refresh()
  }
  const toggle = (kind: Kind) => {
    if (state.running) return
    if (state.open === kind) return close()
    life.generation++
    setState({ open: kind, preparing: false, preview: undefined, results: [], note: "", error: "" })
    void prepare(kind)
  }
  const close = () => {
    if (state.running) return
    life.generation++
    setState({ open: undefined, preparing: false, preview: undefined })
  }

  const row = (kind: Kind) => (
    <div data-brain="helper" data-helper={kind}>
      <SettingsRow
        title={t(kind === "documents" ? "vxs.brain.helpers.documents" : "vxs.brain.helpers.bootstrap")}
        description={t(
          kind === "documents" ? "vxs.brain.helpers.documents.text" : "vxs.brain.helpers.bootstrap.text",
        )}
      >
        <Action
          aria-expanded={state.open === kind}
          disabled={state.running || !brain.directory() || settings()?.distillation === false}
          onClick={() => toggle(kind)}
        >
          {t("vxs.brain.helpers.prepare")}
        </Action>
      </SettingsRow>
      <Show when={state.open === kind}>
        <Preview />
      </Show>
    </div>
  )

  function Preview() {
    let root: HTMLDivElement | undefined
    useReturn(() => root)
    const kind = () => state.open ?? "documents"
    return (
      <div
        ref={(element) => {
          root = element
          queueMicrotask(() => element.focus())
        }}
        data-brain="preview"
        role="group"
        tabIndex={-1}
        aria-label={t("vxs.brain.helpers.preview")}
        onKeyDown={(event) => escape(event, close)}
      >
        <p>{t("vxs.brain.helpers.preview.text")}</p>
        <Choice<string>
          look="field"
          width={260}
          menuWidth={320}
          label={t("vxs.brain.helpers.model")}
          value={state.model}
          disabled={state.preparing || state.running}
          options={[
            {
              value: "",
              label: t(
                ready(kind())
                  ? settings()?.codiumHelpers === "on"
                    ? "vxs.brain.helpers.model.codium"
                    : "vxs.brain.helpers.model.default"
                  : "vxs.brain.helpers.model.own",
              ),
            },
            ...models(),
          ]}
          onChange={(model) => setState("model", model)}
        />
        <Show when={state.preparing}>
          <p role="status">{t("vxs.brain.helpers.preparing")}</p>
        </Show>
        <Show when={state.preview}>
          {(preview) => (
            <>
              <Show when={preview().pending > 0}>
                <p>{t("vxs.brain.helpers.pending", { count: preview().pending })}</p>
              </Show>
              <Show when={preview().documents.length === 0}>
                <p>{t("vxs.brain.helpers.empty")}</p>
              </Show>
              <ul data-brain="sends">
                <For each={preview().documents}>
                  {(document) => (
                    <li>
                      <span data-part="title">{document.title}</span>
                      <span data-part="meta">{distillEstimateLabel(document.estimate)}</span>
                      <Show
                        when={document.estimate.costKind === "codium" && settings()?.codiumHelpers !== "on"}
                      >
                        <span data-part="meta">{t("vxs.brain.helpers.codiumOff")}</span>
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </>
          )}
        </Show>
        <Show when={state.results.length > 0}>
          <ul data-brain="sends">
            <For each={state.results}>
              {(result) => (
                <li>
                  <span data-part="title">{result.title}</span>
                  <span data-part="meta">
                    {t("vxs.brain.helpers.result", { count: result.records })}
                    <Show when={result.failed}> {t("vxs.brain.helpers.result.failed")}</Show>
                  </span>
                  <Show when={result.records > 0 && result.id}>
                    <Action kind="ghost" onClick={() => props.onReview(result.id)}>
                      {t("vxs.brain.helpers.review")}
                    </Action>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <div role="status">
          <Show when={state.note}>
            <p>{state.note}</p>
          </Show>
        </div>
        <Show when={state.error}>
          <p role="alert">{state.error}</p>
        </Show>
        <div data-brain="buttons">
          <Show
            when={state.preview}
            fallback={
              <Action disabled={state.preparing || state.running || !ready(kind())} onClick={() => void prepare(kind())}>
                {t("vxs.brain.helpers.again")}
              </Action>
            }
          >
            {(preview) => (
              <Action
                kind="primary"
                disabled={
                  state.running || !preview().documents.some((document) => runnableEstimate(document.estimate))
                }
                onClick={() => void send()}
              >
                {t(state.running ? "vxs.brain.helpers.sending" : "vxs.brain.helpers.send")}
              </Action>
            )}
          </Show>
          <Action kind="ghost" disabled={state.running} onClick={close}>
            {t(state.results.length > 0 ? "vxs.brain.close" : "vxs.brain.cancel")}
          </Action>
          <span data-part="space" />
          <Action
            kind="ghost"
            disabled={state.running}
            onClick={() => {
              close()
              void brain.configure({ distillation: false }, t("vxs.brain.helpers.off.done"))
            }}
          >
            {t("vxs.brain.helpers.off")}
          </Action>
        </div>
      </div>
    )
  }

  return (
    <Show when={brainControls(settings())}>
      <div data-brain="part">
        <Head title="vxs.brain.section.helpers" text={t("vxs.brain.helpers.text")} />
        <div data-brain="rows">
          <Show when={offered()}>
            <SettingsRow
              title={BRAIN_HELPERS.title}
              description={
                <>
                  {typographic(`${BRAIN_HELPERS.consent} ${BRAIN_HELPERS.control}`)}
                  <Show when={settings()?.codiumHelpers === "ask"}>
                    <span data-brain="ask-note">{t("vxs.brain.helpers.ask")}</span>
                  </Show>
                  <Show when={!accessible() && settings()?.codiumHelpers !== "on"}>
                    <span data-brain="ask-note">{t("vxs.brain.helpers.plan")}</span>
                  </Show>
                </>
              }
            >
              {(row) => (
                <SettingsSwitch
                  {...row}
                  checked={settings()?.codiumHelpers === "on"}
                  disabled={state.saving || (settings()?.codiumHelpers !== "on" && !accessible())}
                  onChange={(on) => void consent(on)}
                />
              )}
            </SettingsRow>
          </Show>
          <Show when={settings()?.distillation === false}>
            <SettingsRow title={t("vxs.brain.helpers.isOff")} description={t("vxs.brain.helpers.isOff.text")}>
              <Action
                onClick={() => void brain.configure({ distillation: true }, t("vxs.brain.helpers.saved"))}
              >
                {t("vxs.brain.helpers.on")}
              </Action>
            </SettingsRow>
          </Show>
          {row("documents")}
          {row("bootstrap")}
        </div>
      </div>
    </Show>
  )
}
