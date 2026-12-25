// The agent launcher (Workflows board, surface "launcher"): one isolated agent, alone or in a group, or a coordinated
// run. NewLayout keeps the form and does the launch; this draws it. Opened through its door (bridge.open.launcher, or
// "New coordinated run" in the runs drawer).
import { NAMED } from "@/features/agents/agent-settings"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { createEffect, createMemo, createSignal, Match, on, onCleanup, onMount, Show, Switch } from "solid-js"
import type { AgentRuntime } from "@/features/agents/agent-runtime-copy"
import { isExternalRuntime } from "@/features/agents/external-runtimes"
import { canStart } from "@/features/agents/host-locally-model"
import { ModelsProvider } from "@/context/models"
import { ServerSDKProvider } from "@/context/server-sdk"
import { ServerSyncProvider } from "@/context/server-sync"
import { showToast } from "@/utils/toast"
import { useFrameContext } from "../frame/frame-context"
import { defineOverlay, type OverlayProps } from "../registry/overlays"
import { LauncherGroup } from "../screens/workflows/runs/launcher-group"
import { LauncherRun } from "../screens/workflows/runs/launcher-run"
import {
  LauncherCompare,
  LauncherConnect,
  LauncherInstalled,
  LauncherRuntime,
} from "../screens/workflows/runs/launcher-runtime"
import { Choices, focusMore, radioKeys, RadioMark, useWorkspaceError } from "../screens/workflows/runs/parts"

const LAUNCHER = "launcher"

/** Its models are listed, read again and connected where its agents work, whichever server is open. */
function LauncherOverlay(props: OverlayProps) {
  const server = useFrameContext().bridge.launcher.server
  return (
    <ServerSDKProvider server={server}>
      <ServerSyncProvider server={server}>
        <ModelsProvider>
          <Launcher {...props} />
        </ModelsProvider>
      </ServerSyncProvider>
    </ServerSDKProvider>
  )
}

function Launcher(props: OverlayProps) {
  const ctx = useFrameContext()
  const form = () => ctx.bridge.launcher
  const [page, setPage] = createSignal<"form" | "installed">("form")
  const [panel, setPanel] = createSignal<HTMLElement>()
  const error = useWorkspaceError(() => LAUNCHER)
  let root: HTMLFormElement | undefined
  let launching = false
  const focus = (selector: string) =>
    requestAnimationFrame(() => root?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }))

  const run = () => form().mode.get() === "swarm"
  const installed = () => !run() && page() === "installed"
  const together = () => form().sharing.get() !== "isolated"
  const comparing = () => !run() && form().compare.get()
  const running = () => ctx.bridge.workspaceItems().filter((item) => item.running).length

  onMount(() => {
    error.clear()
    setPanel(root?.closest<HTMLElement>('[data-vxs="dialog"]') ?? undefined)
  })
  onCleanup(focusMore)
  // A launch that worked closes this at once, so what it could not save has nowhere else to be said.
  onCleanup(() => {
    const late = launching ? ctx.bridge.workspaces.error() : ""
    if (!late) return
    showToast({ title: ctx.t("vxs.launcher.late"), description: late })
    ctx.bridge.workspaces.clearError()
  })

  // What was chosen before Change opened the list and chose its first ready agent. A person who only looked gets it back.
  let before: AgentRuntime | undefined
  const picked = () => (before = undefined)
  const undo = () => {
    if (before) form().runtime.set(before)
    before = undefined
  }
  onCleanup(undo)
  const openInstalled = (looking: boolean) => {
    setPage("installed")
    focus("[data-search]")
    if (form().compare.get() || isExternalRuntime(form().runtime.get())) return
    const ready = form()
      .hosts()
      .flatMap((row) => (row.agent.tier === "chat" && canStart(row) ? [row.agent.id] : []))
      .find(isExternalRuntime)
    if (!ready) return
    if (looking) before = form().runtime.get()
    form().runtime.set(ready)
  }
  const back = () => {
    undo()
    setPage("form")
    focus('[data-part="change"]')
  }
  createEffect(on(run, () => setPage("form"), { defer: true }))
  // Under Together the row goes when Compare is turned off, and the switch with the keyboard on it.
  const comparable = createMemo(() => !together() || form().compare.get())
  createEffect(
    on(
      comparable,
      (shown) => {
        if (shown || root?.contains(document.activeElement)) return
        focus(installed() ? "[data-search]" : '[data-part="runtime-pick"][tabindex="0"]')
      },
      { defer: true },
    ),
  )

  const unused = () => {
    const found = form().unused()
    const first = found.servers.slice(0, NAMED).join(", ")
    const rest = found.servers.length - NAMED
    const names = rest > 0 ? ctx.t("vxs.launcher.unused.more", { names: first, count: rest }) : first
    return [
      ...(found.settings ? [ctx.t("vxs.launcher.unused.settings")] : []),
      ...(found.plugins ? [ctx.t("vxs.launcher.unused.plugins")] : []),
      ...(found.servers.length ? [ctx.t("vxs.launcher.unused.servers", { names })] : []),
    ].join(" ")
  }
  const blocked = () => {
    if (ctx.bridge.workspaces.busy() || form().off()) return true
    if (run()) return !form().providerReady()
    if (form().compare.get()) return form().compareRuntimes().length < 2
    if (installed() && form().runtime.get() === "vector") return true
    return !form().runtimeReady()
  }
  const launch = async () => {
    if (launching || blocked()) return
    picked()
    const empty = !form().prompt.get().trim()
    if (empty) setPage("form")
    launching = true
    await error.during(form().launch)
    launching = false
    if (empty) return focus("textarea")
    // Busy disabled the pressed button, which dropped the keyboard.
    if (!root?.contains(document.activeElement)) focus('[type="submit"]')
  }
  const label = () => {
    if (ctx.bridge.workspaces.busy()) return ctx.t("vxs.launcher.launch.busy")
    if (run()) return ctx.t("vxs.launcher.launch.run")
    if (form().compare.get()) return ctx.t("vxs.launcher.launch.compare", { count: form().compareRuntimes().length })
    return ctx.t("vxs.launcher.launch")
  }

  return (
    <VxsDialog open onOpenChange={(open) => !open && props.close()} width={560} class="vxs-launcher">
      <form
        ref={root}
        data-vector-agent-launcher
        data-vector-agent-launcher-overlay
        aria-busy={ctx.bridge.workspaces.busy()}
        onSubmit={(event) => {
          event.preventDefault()
          void launch()
        }}
      >
        <VxsDialogHeader
          title={ctx.t(run() ? "vxs.launcher.title.run" : "vxs.launcher.title.agent")}
          description={ctx.t(run() ? "vxs.launcher.about.run" : "vxs.launcher.about.agent")}
          closeLabel={ctx.t("vxs.launcher.close")}
          closeTitle={ctx.t("vxs.launcher.closeTip")}
        />
        <VxsDialogBody>
          <Show when={!installed()}>
            <Choices<"agent" | "swarm">
              look="segments"
              strong
              fill
              label={ctx.t("vxs.launcher.mode")}
              value={form().mode.get()}
              items={[
                { id: "agent", label: ctx.t("vxs.launcher.mode.agent") },
                { id: "swarm", label: ctx.t("vxs.launcher.mode.run") },
              ]}
              onChange={(value) => form().mode.set(value)}
            />
          </Show>
          <Switch>
            <Match when={installed()}>
              <LauncherInstalled mount={panel()} onBack={back} onPick={picked} />
              <Show when={comparable()}>
                <LauncherCompare />
              </Show>
            </Match>
            <Match when={run()}>
              <Mission />
              <LauncherRun mount={panel()} />
            </Match>
            <Match when={true}>
              <Sharing />
              <Show when={together()}>
                <LauncherGroup />
              </Show>
              <LauncherRuntime mount={panel()} onInstalled={openInstalled} />
              <Show when={comparable()}>
                <LauncherCompare />
              </Show>
              <Mission />
            </Match>
          </Switch>
          <Show when={!comparing() && (run() || form().runtime.get() === "vector")}>
            <Show when={!form().providerReady()}>
              <LauncherConnect />
            </Show>
          </Show>
          <Show when={form().cores() > 0 && form().total() > form().cores()}>
            <p data-part="warning">{ctx.t("vxs.launcher.cores", { count: form().total(), cores: form().cores() })}</p>
          </Show>
          <Show when={error.text()}>
            <p data-part="error" role="alert">
              {error.text()}
            </p>
          </Show>
        </VxsDialogBody>
        {/* Outside the part that scrolls, beside the button they are about. */}
        <Show
          when={
            (comparing() ? form().compareRuntimes().includes("vector") : run() || form().runtime.get() === "vector") &&
            unused()
          }
        >
          <p data-part="note" data-vxs-launcher-unused title={form().unused().servers.join(", ")}>
            {unused()}
          </p>
        </Show>
        <Show when={form().off()}>
          <p data-part="warning" role="status" data-vxs-launcher-off>
            {form().off()}
          </p>
        </Show>
        <VxsDialogFooter>
          <VxsButton kind="ghost" onClick={() => props.close()}>
            {ctx.t("vxs.launcher.cancel")}
          </VxsButton>
          <VxsButton
            kind="primary"
            type="submit"
            disabled={blocked()}
            title={
              run()
                ? ctx.t("vxs.launcher.launch.max", { count: form().maxAgents.get() })
                : ctx.t("vxs.launcher.launch.live", { count: running() })
            }
          >
            {label()}
          </VxsButton>
        </VxsDialogFooter>
      </form>
    </VxsDialog>
  )
}

/** Alone, or together with other agents in one checkout. */
function Sharing() {
  const ctx = useFrameContext()
  const form = () => ctx.bridge.launcher
  const together = () => form().sharing.get() !== "isolated"
  const about = () =>
    form().runtime.get() === "vector"
      ? ctx.t("vxs.launcher.together.about")
      : ctx.t("vxs.launcher.together.installed", { name: form().runtimeLabel(form().runtime.get()) })
  return (
    <>
      <div data-part="label" data-hint>
        <span>{ctx.t("vxs.launcher.sharing")}</span>
        <span>{ctx.t("vxs.launcher.sharing.hint")}</span>
      </div>
      <div role="radiogroup" aria-label={ctx.t("vxs.launcher.sharing")} data-part="cards" onKeyDown={radioKeys(true)}>
        <button
          type="button"
          role="radio"
          data-part="card"
          aria-checked={!together()}
          tabIndex={together() ? -1 : 0}
          onClick={() => form().sharing.set("isolated")}
        >
          <span data-part="card-head">
            <RadioMark on={!together()} />
            <span data-part="name">{ctx.t("vxs.launcher.alone")}</span>
          </span>
          <span data-part="card-about">{ctx.t("vxs.launcher.alone.about")}</span>
        </button>
        <button
          type="button"
          role="radio"
          data-part="card"
          aria-checked={together()}
          tabIndex={together() ? 0 : -1}
          disabled={!form().sharingAvailable()}
          onClick={() => !together() && form().sharing.set("collaborative")}
        >
          <span data-part="card-head">
            <RadioMark on={together()} />
            <span data-part="name">{ctx.t("vxs.launcher.together")}</span>
          </span>
          <span data-part="card-about">{about()}</span>
        </button>
      </div>
      <Show when={!form().sharingAvailable()}>
        <p data-part="note">{ctx.t("vxs.launcher.together.off")}</p>
      </Show>
    </>
  )
}

/** The name and the instructions. The instructions take the focus when the launcher opens, not the close button. */
function Mission() {
  const ctx = useFrameContext()
  const form = () => ctx.bridge.launcher
  const run = () => form().mode.get() === "swarm"
  return (
    <>
      <label data-part="label" for="vector-agent-workspace-name">
        {ctx.t(run() ? "vxs.launcher.run" : "vxs.launcher.mission")}
      </label>
      <input
        id="vector-agent-workspace-name"
        data-part="field"
        type="text"
        autocomplete="off"
        aria-label={ctx.t(run() ? "vxs.launcher.run.name" : "vxs.launcher.name")}
        placeholder={ctx.t(run() ? "vxs.launcher.run.nameHint" : "vxs.launcher.name")}
        value={form().name.get()}
        onInput={(event) => form().name.set(event.currentTarget.value)}
      />
      <textarea
        id="vector-agent-launcher-prompt"
        data-part="field"
        data-vxs-focus
        data-run={run() ? "" : undefined}
        rows={run() ? 4 : 3}
        aria-label={ctx.t("vxs.launcher.prompt")}
        placeholder={ctx.t(run() ? "vxs.launcher.run.promptHint" : "vxs.launcher.prompt.hint")}
        value={form().prompt.get()}
        onInput={(event) => form().prompt.set(event.currentTarget.value)}
      />
    </>
  )
}

export default defineOverlay({ id: "launcher", component: LauncherOverlay })
