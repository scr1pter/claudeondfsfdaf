// What an agent runs on: Vector's own models or a coding agent installed on this computer, the comparison of all
// that are ready, and the list of installed agents (the launcher's second page).
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createSignal, createUniqueId, Show } from "solid-js"
import { EXTERNAL_RUNTIME_IDS, isExternalRuntime } from "@/features/agents/external-runtimes"
import type { ModelSelectorModelState } from "@/components/dialog-select-model"
import type { AgentRuntime } from "@/features/agents/agent-runtime-copy"
import { canStart, filterHostRows, HOST_FOOTNOTE, type HostRow } from "@/features/agents/host-locally-model"
import { OffInLocal } from "@/features/local/off-in-local"
import { OffInZdr } from "@/features/zdr/off-in-zdr"
import { useFrameContext } from "../../../frame/frame-context"
import { hostStatus } from "./model"
import { Keyed, LauncherModel, RadioMark, radioKeys, RunSwitch, useLauncherModel, useWorkspaceError } from "./parts"

const desktop = () => Boolean(globalThis.window?.api)

function useRuntime() {
  const ctx = useFrameContext()
  const form = () => ctx.bridge.launcher
  const error = useWorkspaceError(() => "launcher")
  return {
    ctx,
    error,
    form,
    /** The installed agent the launch will use, if one is chosen. */
    chosen: () =>
      form()
        .hosts()
        .find((row) => row.agent.id === form().runtime.get()),
    choose: (runtime: AgentRuntime) => {
      form().runtime.set(runtime)
      form().compare.set(false)
      error.clear()
    },
  }
}

/** Why installed agents are off here: Vector Local or zero data retention. */
function RuntimeLimits() {
  const ctx = useFrameContext()
  const off = () => ctx.bridge.launcher.hostsOff
  return (
    <>
      <Show when={off().status()?.policy.enabled}>
        <div data-part="limit" data-component="parallel-external-off-in-local">
          <OffInLocal source="external-agents" status={off().status()} client={off().client()} />
        </div>
      </Show>
      <Show when={off().zdr()}>
        {(text) => (
          <div data-part="limit" data-component="parallel-external-off-in-zdr">
            <OffInZdr why={text()} />
          </div>
        )}
      </Show>
    </>
  )
}

export function LauncherRuntime(props: { mount: HTMLElement | undefined; onInstalled: (looking: boolean) => void }) {
  const runtime = useRuntime()
  const t = runtime.ctx.t
  const id = createUniqueId()
  const vector = () => !runtime.form().compare.get() && runtime.form().runtime.get() === "vector"
  const host = () => !runtime.form().compare.get() && Boolean(runtime.chosen())
  const model = useLauncherModel()
  const name = () => model.current()?.name ?? t("vxs.launcher.model.none")
  const withheld = () => model.withheld?.().length
  const state = () => {
    if (runtime.form().off()) return "vxs.launcher.runtime.off"
    if (runtime.form().providerReady()) return "vxs.launcher.runtime.ready"
    return withheld() ? "vxs.launcher.runtime.noModel" : "vxs.launcher.runtime.noProvider"
  }
  const hostLine = () => {
    const row = runtime.chosen()
    const own = t("vxs.launcher.model", {
      name: runtime.form().hostModel.current()?.name ?? t("vxs.launcher.model.default"),
    })
    // The board names neither the chosen agent nor its model here. That it is ready goes without saying.
    if (row)
      return [
        row.agent.name,
        ...(canStart(row) ? [own] : []),
        ...(row.state === "ready" && canStart(row) ? [] : [t(hostStatus(row))]),
      ].join(" · ")
    return t("vxs.launcher.runtime.hostAbout")
  }
  const hostTip = () => {
    if (!desktop()) return t("vxs.launcher.runtime.desktop")
    return t("vxs.launcher.runtime.hostCount", {
      ready: runtime.form().hosts().filter(canStart).length,
      total: runtime.form().hosts().length,
    })
  }
  return (
    <>
      <div data-part="label" id={id}>
        {t("vxs.launcher.runtime")}
      </div>
      <div role="radiogroup" aria-labelledby={id} data-part="runtimes" onKeyDown={radioKeys(false)}>
        <div data-part="runtime">
          <button
            type="button"
            role="radio"
            data-component="vxs-run-row"
            data-focus-ring="inset"
            data-part="runtime-pick"
            aria-checked={vector()}
            tabIndex={host() ? -1 : 0}
            title={runtime.form().providerReady() || withheld() ? undefined : t("vxs.launcher.runtime.noProviderTip")}
            onClick={() => runtime.choose("vector")}
          >
            <RadioMark on={vector()} />
            <span data-part="name">Vector</span>
            <span data-part="ready" data-on={runtime.form().providerReady() && !runtime.form().off() ? "" : undefined}>
              {t(state())}
            </span>
          </button>
          <LauncherModel
            model={model}
            name={name()}
            label={t("vxs.launcher.model", { name: name() })}
            title={t("vxs.launcher.model.tip")}
            mount={props.mount}
          />
        </div>
        <div data-part="runtime">
          <button
            type="button"
            role="radio"
            data-component="vxs-run-row"
            data-focus-ring="inset"
            data-part="runtime-pick"
            data-vector-host-locally-tile
            aria-checked={host()}
            tabIndex={host() ? 0 : -1}
            title={hostTip()}
            onClick={() => props.onInstalled(false)}
          >
            <RadioMark on={host()} />
            <span data-part="lines">
              <span data-part="name">{t("vxs.launcher.runtime.host")}</span>
              <span data-part="about">{hostLine()}</span>
            </span>
          </button>
          <button
            type="button"
            data-part="change"
            aria-label={t("vxs.launcher.runtime.changeAria")}
            onClick={() => props.onInstalled(true)}
          >
            {t("vxs.launcher.runtime.change")}
          </button>
        </div>
      </div>
      <RuntimeLimits />
      <Show when={!runtime.form().compare.get() && isExternalRuntime(runtime.form().runtime.get())}>
        <Show when={!runtime.form().runtimeReady()}>
          <p data-part="warning">
            {t("vxs.launcher.runtime.blocked", {
              name: runtime.form().runtimeLabel(runtime.form().runtime.get()),
            })}
          </p>
        </Show>
      </Show>
    </>
  )
}

export function LauncherCompare() {
  const runtime = useRuntime()
  const t = runtime.ctx.t
  const ready = () => runtime.form().compareRuntimes()
  const names = (runtimes: readonly AgentRuntime[]) => {
    const list = runtimes.map((item) => runtime.form().runtimeLabel(item))
    if (list.length < 2) return list[0] ?? ""
    return t("vxs.launcher.names.last", { first: list.slice(0, -1).join(", "), last: list.at(-1)! })
  }
  const about = () => {
    if (!runtime.form().compare.get())
      return ready().length < 2
        ? t("vxs.launcher.compare.few", { count: ready().length })
        : t("vxs.launcher.compare.off", { count: ready().length })
    const unchecked = ready().filter((item) =>
      runtime
        .form()
        .hosts()
        .some((row) => row.agent.id === item && row.state === "unknown"),
    )
    const excluded = EXTERNAL_RUNTIME_IDS.filter((item) => !ready().includes(item))
    return [
      t("vxs.launcher.compare.on", { names: names(ready()) }),
      ...(unchecked.length ? [t("vxs.launcher.compare.unchecked", { names: names(unchecked) })] : []),
      ...(excluded.length ? [t("vxs.launcher.compare.excluded", { names: names(excluded) })] : []),
    ].join(" ")
  }
  return (
    <div data-part="compare">
      <div>
        <div data-part="compare-title">{t("vxs.launcher.compare")}</div>
        <div data-part="compare-about">{about()}</div>
      </div>
      <RunSwitch
        label={t("vxs.launcher.compare")}
        checked={runtime.form().compare.get()}
        disabled={!runtime.form().compare.get() && ready().length < 2}
        onChange={() => {
          runtime.form().compare.set(!runtime.form().compare.get())
          runtime.error.clear()
        }}
      />
    </div>
  )
}

/** The coding agents of this computer. A chat agent that can start is chosen here; the others open their own setup. */
export function LauncherInstalled(props: { mount: HTMLElement | undefined; onBack: () => void; onPick: () => void }) {
  const runtime = useRuntime()
  const t = runtime.ctx.t
  const [query, setQuery] = createSignal("")
  const [checking, setChecking] = createSignal(false)
  const rows = () => filterHostRows(runtime.form().hosts(), query(), (row) => t(hostStatus(row)))
  const picked = (row: HostRow) => !runtime.form().compare.get() && runtime.form().runtime.get() === row.agent.id
  const model = () => runtime.form().hostModel.current()?.name ?? t("vxs.launcher.model.default")
  const hostModel: ModelSelectorModelState = {
    ...runtime.form().hostModel,
    set: (key, options) => {
      props.onPick()
      runtime.form().hostModel.set(key, options)
    },
  }
  // Today's setup can choose an agent too, without telling this list, so opening it counts as choosing.
  const setup = () => {
    props.onPick()
    void runtime.form().openHosts()
  }
  const pick = (row: HostRow) => {
    props.onPick()
    const id = row.agent.id
    if (row.agent.tier === "chat" && canStart(row) && isExternalRuntime(id)) return runtime.choose(id)
    setup()
  }
  const check = async () => {
    if (checking()) return
    setChecking(true)
    await runtime.form().checkHosts()
    setChecking(false)
  }
  return (
    <>
      <div data-part="hosts-head">
        <button
          type="button"
          data-part="back"
          aria-label={t("vxs.launcher.hosts.back")}
          title={t("vxs.launcher.hosts.backTip")}
          onClick={() => props.onBack()}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M14.5 6l-6 6 6 6" />
          </svg>
        </button>
        <span data-part="hosts-title">{t("vxs.launcher.hosts")}</span>
        <button
          type="button"
          data-part="check"
          aria-busy={checking()}
          aria-disabled={checking()}
          disabled={!desktop()}
          onClick={() => void check()}
        >
          <VxsIcon name="refresh" size={12} />
          {t(checking() ? "vxs.launcher.hosts.checking" : "vxs.launcher.hosts.check")}
        </button>
      </div>
      <input
        type="search"
        data-part="field"
        data-search
        autocomplete="off"
        aria-label={t("vxs.launcher.hosts.search")}
        placeholder={t("vxs.launcher.hosts.search")}
        value={query()}
        onInput={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
      />
      <div data-part="hosts">
        <div role="radiogroup" aria-label={t("vxs.launcher.hosts")} onKeyDown={radioKeys(false)}>
          <Keyed
            each={rows().map((row) => ({ id: row.agent.id, row }))}
            fallback={<div data-part="hosts-none">{t("vxs.launcher.hosts.none")}</div>}
          >
            {(item, index) => (
              <div data-part="host" data-on={picked(item().row) ? "" : undefined} data-vxs-host={item().row.agent.id}>
                <button
                  type="button"
                  role="radio"
                  data-component="vxs-run-row"
                  data-focus-ring="inset"
                  data-part="host-pick"
                  aria-checked={picked(item().row)}
                  aria-label={`${item().row.agent.name}, ${t(hostStatus(item().row))}`}
                  tabIndex={(rows().some(picked) ? picked(item().row) : index() === 0) ? 0 : -1}
                  onClick={() => pick(item().row)}
                >
                  <RadioMark on={picked(item().row)} />
                  <span data-part="host-glyph" aria-hidden="true">
                    <VxsIcon name="terminal" size={14} />
                  </span>
                  <span data-part="host-lines">
                    <span data-part="host-name">{item().row.agent.name}</span>
                    <span data-part="about">{t(hostStatus(item().row))}</span>
                  </span>
                </button>
                <button
                  type="button"
                  data-component="vxs-run-row"
                  data-focus-ring="inset"
                  data-part="options"
                  aria-haspopup="dialog"
                  aria-label={t("vxs.launcher.hosts.optionsAria", { name: item().row.agent.name })}
                  onClick={setup}
                >
                  {t("vxs.launcher.hosts.options")}
                </button>
                <Show when={picked(item().row) && canStart(item().row)}>
                  <LauncherModel
                    model={hostModel}
                    name={model()}
                    label={t("vxs.launcher.model.hostAria", { agent: item().row.agent.name, name: model() })}
                    title={t("vxs.launcher.model.hostTip")}
                    mount={props.mount}
                    host={t("vxs.launcher.model.label")}
                  />
                </Show>
              </div>
            )}
          </Keyed>
        </div>
      </div>
      <Show when={!desktop()}>
        <p data-part="note">{t("vxs.launcher.runtime.desktop")}</p>
      </Show>
      <p data-part="note">{t("vxs.launcher.hosts.about")}</p>
      {/* Not on the board: today's legal line, which has to stand under this list. */}
      <p data-part="note" data-slot="host-footnote">
        {HOST_FOOTNOTE}
      </p>
      <RuntimeLimits />
    </>
  )
}

export function LauncherConnect() {
  const ctx = useFrameContext()
  const withheld = () => ctx.bridge.launcher.model.withheld?.().length
  return (
    <div data-part="connect">
      <span>{ctx.t(withheld() ? "vxs.launcher.connect.other" : "vxs.launcher.connect")}</span>
      <VxsButton size={24} onClick={() => ctx.bridge.open.settings("providers")}>
        {ctx.t("vxs.launcher.connect.open")}
      </VxsButton>
    </div>
  )
}
