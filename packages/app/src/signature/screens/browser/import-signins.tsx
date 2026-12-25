// Import sign-ins from Chrome (U59, features/import-signins.md): the row in Settings › Browser › Profile with Remove
// under it, its dialog, and the link in the empty browser. The desktop's main process reads, opens and writes the
// cookies; this window gets site names and results. No board draws it: it is built from the Settings parts and recipes.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, onMount, Show, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { useRunningWork } from "@/components/settings-v2/use-running-work"
import {
  importSigninsApi,
  type ChromeProfile,
  type ChromeSite,
  type ImportedSite,
  type ImportSigninsAPI,
  type ImportSigninsProblem,
} from "@/features/browser-agent/import-signins"
import { useFrameContext } from "../../frame/frame-context"
import { SettingsNote, SettingsRow, SettingsSelect } from "../../settings/parts"
import { useStopWorkQuestion } from "../../settings/pages/stop-work"
import { settingsRest } from "../../settings/search-index"
import { lastSession, wantSite } from "./sign-in"

const [imported, setImported] = createSignal<string[]>([])

type Step = "pick" | "running" | "done" | "stopped"
const nothing = {
  open: false,
  /** Settings is left while an import runs, or for one site with more to go: the dialog is there again, once. */
  back: false,
  step: "pick" as Step,
  profiles: [] as ChromeProfile[],
  profile: "",
  /** Undefined while they are read. */
  sites: undefined as ChromeSite[] | undefined,
  picked: [] as string[],
  search: "",
  results: [] as ImportedSite[],
  problem: undefined as ImportSigninsProblem | undefined,
  /** The setting that stood in the way, by its name in the settings file. */
  setting: undefined as string | undefined,
}
// One for the window, not the page: an import goes on while Settings is left, and its result is there on the way back.
const [store, setStore] = createStore({ ...nothing })

/** Looks again which imported sites are still signed in, such as after Clear browsing data. */
export async function refreshImported() {
  const reply = await importSigninsApi()?.imported()
  if (reply?.ok) setImported(reply.sites)
}

/** The row of Settings › Browser › Profile. Off a Mac it says what to do instead. Without the desktop app, nothing. */
export function ImportSignins() {
  const ctx = useFrameContext()
  const api = importSigninsApi()
  const [asking, setAsking] = createSignal(false)
  const work = useRunningWork()
  const question = useStopWorkQuestion()
  // The rules for the sites are saved in the engine's config. That stops background commands, so it asks first. Turns go
  // on, and the rules hold in them at once (Permission.settle).
  const reading = { now: false }
  const confirm = (title: string, confirm: string, apply: () => void) => {
    // A second press while this looks what is running: the first one's answer replaces the button, or covers it.
    if (reading.now) return
    reading.now = true
    void work
      .currentWork()
      .finally(() => (reading.now = false))
      .then((current) => {
        const commands = current.commands ?? 0
        if (commands === 0) return apply()
        question.ask({
          title,
          work: current,
          description: ctx.t(commands === 1 ? "vxs.browser.import.stops.one" : "vxs.browser.import.stops", {
            count: commands,
          }),
          confirm,
          onConfirm: apply,
        })
      })
  }
  let button: HTMLButtonElement | undefined
  let removeButton: HTMLButtonElement | undefined
  onMount(() => {
    void refreshImported()
    setStore({ open: store.back, back: false })
  })
  onCleanup(() => {
    if (store.open) setStore({ open: false, back: store.step === "running" })
  })

  const names = () =>
    imported().length <= 3
      ? imported().join(", ")
      : ctx.t("vxs.browser.import.imported.more", {
          names: imported().slice(0, 3).join(", "),
          count: imported().length - 3,
        })
  const remove = async () => {
    const reply = await api!.removeImported()
    await refreshImported()
    button?.focus()
    showVxsToast({
      title: ctx.t(reply.ok ? "vxs.browser.import.remove.done" : "vxs.browser.import.remove.failed"),
      variant: "pill",
      duration: 2400,
    })
  }

  return (
    <Show when={api}>
      {(api) => (
        <Show
          when={api().supported}
          fallback={
            <SettingsRow title={ctx.t("vxs.browser.import")} description={ctx.t("vxs.browser.import.elsewhere")} />
          }
        >
          <SettingsRow title={ctx.t("vxs.browser.import")} description={ctx.t("vxs.browser.import.text")}>
            {(row) => (
              <VxsButton
                ref={(element: HTMLButtonElement) => (button = element)}
                aria-describedby={row["aria-labelledby"]}
                onClick={() => setStore({ ...nothing, open: true })}
              >
                {ctx.t("vxs.browser.import.open")}
              </VxsButton>
            )}
          </SettingsRow>
          <Show when={imported().length > 0}>
            <SettingsRow title={ctx.t("vxs.browser.import.imported")} description={names()}>
              <VxsButton
                ref={(element: HTMLButtonElement) => (removeButton = element)}
                kind="danger"
                aria-expanded={asking()}
                onClick={() => setAsking(!asking())}
              >
                {ctx.t("vxs.browser.import.remove")}
              </VxsButton>
            </SettingsRow>
            <Show when={asking()}>
              <SettingsNote
                kind="danger"
                label={ctx.t("vxs.browser.import.remove.confirm")}
                actions={
                  <>
                    <VxsButton
                      kind="danger"
                      size={24}
                      onClick={() => {
                        setAsking(false)
                        confirm(
                          ctx.t("vxs.browser.import.remove"),
                          ctx.t("vxs.browser.import.remove.anyway"),
                          () => void remove(),
                        )
                      }}
                    >
                      {ctx.t("vxs.browser.import.remove.yes")}
                    </VxsButton>
                    <VxsButton
                      kind="ghost"
                      size={24}
                      onClick={() => {
                        setAsking(false)
                        removeButton?.focus()
                      }}
                    >
                      {ctx.t("vxs.browser.import.remove.no")}
                    </VxsButton>
                  </>
                }
              >
                {ctx.t("vxs.browser.import.remove.text")}
              </SettingsNote>
            </Show>
          </Show>
          <Show when={store.open}>
            <ImportDialog
              api={api()}
              confirm={(apply) => confirm(ctx.t("vxs.browser.import"), ctx.t("vxs.browser.import.run.anyway"), apply)}
              onClose={() => {
                setStore({ open: false })
                void refreshImported()
                button?.focus()
              }}
            />
          </Show>
          {question.dialog()}
        </Show>
      )}
    </Show>
  )
}

/** The link in a browser with no page yet (U59.5): it opens the row above. */
export function ImportSigninsLink() {
  const ctx = useFrameContext()
  return (
    <Show when={importSigninsApi()?.supported}>
      <button
        type="button"
        data-slot="import-signins"
        onClick={() => ctx.openPlace("settings", settingsRest("browser", "vxs.settings.browser.profile"))}
      >
        {ctx.t("vxs.browser.import")}
      </button>
    </Show>
  )
}

function ImportDialog(props: {
  api: ImportSigninsAPI
  /** Asks first where the import would stop something. */
  confirm: (apply: () => void) => void
  onClose: () => void
}) {
  const ctx = useFrameContext()
  let body: HTMLElement | undefined

  const stop = (problem: ImportSigninsProblem, setting?: string) => setStore({ step: "stopped", problem, setting })
  const readSites = async (profile: string) => {
    setStore({ step: "pick", profile, sites: undefined, picked: [], search: "" })
    const reply = await props.api.listSites(profile)
    if (store.profile !== profile) return
    if (!reply.ok) return stop(reply.reason)
    setStore("sites", reply.sites)
  }
  const start = async () => {
    const reply = await props.api.listProfiles()
    if (!reply.ok) return stop(reply.reason)
    const first = reply.profiles[0]
    if (!first) return stop("missing")
    setStore("profiles", reply.profiles)
    await readSites(first.id)
  }
  const run = async () => {
    // The names alone go to the main process, which reads Chrome again itself.
    const sites = [...store.picked]
    setStore("step", "running")
    const reply = await props.api.importSites({ profile: store.profile, sites })
    if (!reply.ok) return stop(reply.reason, reply.setting)
    setStore({ step: "done", results: reply.sites })
  }
  onMount(() => {
    if (store.profiles.length === 0) void start()
  })
  // The button that was pressed is gone in the next step: the focus goes to the step's own, or to the step itself.
  createEffect(
    on(
      () => store.step,
      () =>
        queueMicrotask(() =>
          (body?.closest('[role="dialog"]')?.querySelector<HTMLElement>("[data-next]") ?? body)?.focus(),
        ),
      { defer: true },
    ),
  )

  const shown = createMemo(() => {
    const search = store.search.trim().toLowerCase()
    return (store.sites ?? []).filter((item) => item.site.includes(search))
  })
  const picked = createMemo(() => new Set(store.picked))
  const all = () => shown().every((item) => picked().has(item.site))
  const pick = (sites: string[], on: boolean) => {
    const changed = new Set(sites)
    setStore("picked", (before) => [...before.filter((site) => !changed.has(site)), ...(on ? sites : [])])
  }

  const count = () => store.results.filter((item) => item.ok).length
  const failures = () =>
    store.step === "stopped"
      ? store.picked.map((site) => ({ site, why: undefined }))
      : store.results.flatMap((item) =>
          item.ok ? [] : [{ site: item.site, why: ctx.t(`vxs.browser.import.${item.reason}`) }],
        )
  const title = () => {
    if (store.step === "pick") return ctx.t("vxs.browser.import")
    if (store.step === "running") return ctx.t("vxs.browser.import.running")
    if (store.step === "stopped")
      return ctx.t(
        store.problem === "failed" && store.picked.length > 0
          ? "vxs.browser.import.unfinished"
          : "vxs.browser.import.stopped",
      )
    if (count() === 0) return ctx.t("vxs.browser.import.done.none")
    if (count() === 1) return ctx.t("vxs.browser.import.done.one")
    return ctx.t("vxs.browser.import.done", { count: count() })
  }
  const description = () => {
    if (store.step === "pick") return ctx.t("vxs.browser.import.pick")
    if (store.step === "running") return ctx.t("vxs.browser.import.running.text")
    if (store.step === "stopped" && store.problem === "failed" && store.picked.length === 0)
      return ctx.t("vxs.browser.import.stopped.early")
    if (store.step === "stopped" && store.problem === "rules" && store.setting)
      return ctx.t("vxs.browser.import.stopped.setting", { setting: store.setting })
    if (store.step === "stopped") return ctx.t(`vxs.browser.import.stopped.${store.problem ?? "failed"}`)
    return count() > 0 ? ctx.t("vxs.browser.import.done.text") : undefined
  }
  // While macOS asks, the dialog stays: what it asks about is here.
  const close = () => {
    if (store.step === "running") return
    props.onClose()
  }
  const signIn = (site: string) => {
    const session = lastSession()
    if (!session) return
    const more = failures().length > 1
    props.onClose()
    setStore({
      back: more,
      picked: store.picked.filter((item) => item !== site),
      results: store.results.filter((item) => item.site !== site),
    })
    wantSite(site)
    ctx.navigate(session)
  }

  return (
    <VxsDialog
      open
      width={480}
      class="vxs-import-signins"
      onOpenChange={(open: boolean) => {
        if (!open) close()
      }}
    >
      <VxsDialogHeader
        title={<span role={store.step === "pick" ? undefined : "status"}>{title()}</span>}
        description={description()}
        closeLabel={store.step === "running" ? undefined : ctx.t("vxs.browser.import.close")}
      />
      <VxsDialogBody>
        <div ref={(element) => (body = element)} data-step={store.step} tabindex="-1">
          {/* Also where one profile could not be read: another may. */}
          <Show
            when={
              store.profiles.length > 1 &&
              (store.step === "pick" || (store.step === "stopped" && store.picked.length === 0))
            }
          >
            <div data-part="profile">
              <span aria-hidden="true">{ctx.t("vxs.browser.import.profile")}</span>
              <SettingsSelect
                aria-label={ctx.t("vxs.browser.import.profile")}
                value={store.profile}
                options={store.profiles.map((item) => ({ value: item.id, label: item.name }))}
                onChange={(profile) => void readSites(profile)}
              />
            </div>
          </Show>
          <Switch>
            <Match when={store.step === "pick"}>
              <Show
                when={store.sites}
                fallback={
                  <p role="status" data-part="quiet">
                    {ctx.t("vxs.browser.import.loading")}
                  </p>
                }
              >
                <Show
                  when={store.sites!.length > 0}
                  fallback={<p data-part="quiet">{ctx.t("vxs.browser.import.empty")}</p>}
                >
                  <VxsTextField
                    icon="search"
                    aria-label={ctx.t("vxs.browser.import.search")}
                    placeholder={ctx.t("vxs.browser.import.search")}
                    value={store.search}
                    onInput={(event) => setStore("search", event.currentTarget.value)}
                  />
                  <Show
                    when={shown().length > 0}
                    fallback={<p data-part="quiet">{ctx.t("vxs.browser.import.noMatch")}</p>}
                  >
                    <label data-part="all">
                      <input
                        type="checkbox"
                        checked={all()}
                        onChange={(event) =>
                          pick(
                            shown().map((item) => item.site),
                            event.currentTarget.checked,
                          )
                        }
                      />
                      <span data-part="name">{ctx.t("vxs.browser.import.all")}</span>
                    </label>
                    <div role="group" aria-label={ctx.t("vxs.browser.import.sites")} data-part="sites">
                      <For each={shown()}>
                        {(item) => (
                          <label data-part="site">
                            <input
                              type="checkbox"
                              checked={picked().has(item.site)}
                              onChange={(event) => pick([item.site], event.currentTarget.checked)}
                            />
                            <span data-part="name">{item.site}</span>
                            <Show when={item.mayAskAgain}>
                              <span data-part="note">{ctx.t("vxs.browser.import.again")}</span>
                            </Show>
                          </label>
                        )}
                      </For>
                    </div>
                  </Show>
                  <p data-part="keychain">{ctx.t("vxs.browser.import.keychain")}</p>
                </Show>
              </Show>
            </Match>
            <Match when={store.step !== "running" && failures().length > 0}>
              <div data-part="heading">
                {ctx.t(store.step === "stopped" ? "vxs.browser.import.picked" : "vxs.browser.import.failures")}
              </div>
              <ul data-part="sites">
                <For each={failures()}>
                  {(item) => (
                    <li data-part="failure">
                      <span data-part="name">
                        {item.site}
                        <Show when={item.why}>
                          <span data-part="note">{item.why}</span>
                        </Show>
                      </span>
                      <Show when={lastSession()}>
                        <VxsButton
                          size={24}
                          aria-label={ctx.t("vxs.browser.import.signInNamed", { site: item.site })}
                          onClick={() => signIn(item.site)}
                        >
                          {ctx.t("vxs.browser.import.signIn")}
                        </VxsButton>
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
              <Show when={!lastSession()}>
                <p data-part="keychain">{ctx.t("vxs.browser.import.signIn.none")}</p>
              </Show>
            </Match>
          </Switch>
        </div>
      </VxsDialogBody>
      <Show when={store.step !== "running"}>
        <VxsDialogFooter>
          <Switch>
            <Match when={store.step === "pick"}>
              <span role="status" data-part="count">
                {ctx.t("vxs.browser.import.count", { count: store.picked.length })}
              </span>
              <VxsButton kind="ghost" onClick={close}>
                {ctx.t("vxs.browser.import.cancel")}
              </VxsButton>
              <VxsButton
                kind="primary"
                disabled={store.picked.length === 0}
                onClick={() => props.confirm(() => void run())}
              >
                {ctx.t("vxs.browser.import.run")}
              </VxsButton>
            </Match>
            <Match when={store.step === "stopped"}>
              <Show when={store.picked.length > 0}>
                <VxsButton kind="ghost" onClick={() => setStore({ step: "pick", problem: undefined })}>
                  {ctx.t("vxs.browser.import.again.run")}
                </VxsButton>
              </Show>
              <VxsButton kind="primary" data-next="" onClick={close}>
                {ctx.t("vxs.browser.import.finish")}
              </VxsButton>
            </Match>
            <Match when={store.step === "done"}>
              <VxsButton kind="primary" data-next="" onClick={close}>
                {ctx.t("vxs.browser.import.finish")}
              </VxsButton>
            </Match>
          </Switch>
        </VxsDialogFooter>
      </Show>
    </VxsDialog>
  )
}
