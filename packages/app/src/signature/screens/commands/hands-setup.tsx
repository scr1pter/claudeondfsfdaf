// The first-run question of computer use and its two follow-up steps (Commands state=firstrun; Settings-More
// dialog=hands-setup and hands-try), over the same controller as today's dialog: consent, the permission checks and
// what Finish saves are the controller's, and nothing here starts computer use.
import {
  type ComponentProps,
  createEffect,
  createMemo,
  For,
  Index,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
  type JSX,
} from "solid-js"
import { createStore } from "solid-js/store"
import { Dialog } from "@kobalte/core/dialog"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { Hands } from "@vectordevai/schema/hands"
import { useLanguage } from "@/context/language"
import { ComputerInputSetup } from "@/features/computer/input-setup"
import type { ComputerOnboardingOptions } from "@/features/computer/onboarding"
import { createComputerOnboarding } from "@/features/computer/onboarding-controller"
import { ComputerOnboarding } from "@/features/computer/onboarding-model"

type Controller = ReturnType<typeof createComputerOnboarding>
type IconName = ComponentProps<typeof VxsIcon>["name"]
type Key = Parameters<ReturnType<typeof useLanguage>["t"]>[0]

/** Opens the setup dialog. Closing it cancels pending work before the exit animation, as today's opener does. */
export function showHandsSetup(dialog: ReturnType<typeof useDialog>, options: ComputerOnboardingOptions) {
  const controller = createComputerOnboarding(options.computer)
  return dialog.show(() => <HandsSetup {...options} controller={controller} />, controller.dispose)
}

// Each consent sentence with its glyph. A sentence the board does not draw keeps today's words, without a glyph.
const CONSENT: Partial<Record<ComputerOnboarding.CopyKey, { glyph: IconName; words?: Key }>> = {
  "computer.onboarding.description": { glyph: "hands", words: "vxs.commands.hands.what" },
  "computer.onboarding.indicators": { glyph: "window" },
  "computer.onboarding.screenPrivacy": { glyph: "globe" },
  "computer.onboarding.limits": { glyph: "lock" },
}

const WORDS: Partial<Record<ComputerOnboarding.CopyKey, Key>> = {
  "computer.onboarding.macos.screenRecording.description": "vxs.commands.hands.screen",
  "computer.onboarding.macos.accessibility.description": "vxs.commands.hands.accessibility",
  "computer.onboarding.macos.recordingReminder": "vxs.commands.hands.reminder",
}

const STATUS = {
  granted: "computer.status.granted",
  denied: "computer.status.denied",
  unknown: "computer.status.unknown",
  "reset-after-update": "computer.status.resetAfterUpdate",
} as const

function HandsSetup(props: ComputerOnboardingOptions & { controller: Controller }) {
  const language = useLanguage()
  const dialog = useDialog()
  let content: HTMLElement | undefined
  const [store, setStore] = createStore({
    state: props.controller.state,
    // The first example is picked, as drawn. Without a handler there is nothing to insert, so none is.
    example: props.onTry ? 0 : -1,
    insertionFailed: false,
    finishing: false,
  })
  const t = (key: Key, params?: Record<string, string>) =>
    language.t(key, { name: Hands.NAME, mention: Hands.MENTION, ...params })
  const step = () => store.state.step
  const windows = () => props.controller.platform(store.state) === "windows"
  const blocked = () => props.controller.blocked(store.state)
  const ready = () => props.controller.ready(store.state)
  const busy = () => store.state.loading || store.state.saving || store.finishing
  const consent = createMemo(
    () => ComputerOnboarding.steps(windows() ? "windows" : "macos", store.state.permissions)[0]!.description,
  )
  const rows = createMemo(() => ComputerOnboarding.rowsFor(store.state.permissions, store.state.settings?.prefs ?? {}))
  const examples = createMemo(() => [
    t("computer.onboarding.example.receipts", { app: windows() ? "Excel" : "Numbers" }),
    t("vxs.commands.hands.try.chart", { app: windows() ? "PowerPoint" : "Keynote" }),
    windows()
      ? t("computer.onboarding.example.builtApp")
      : t("computer.onboarding.example.simulator", { app: "iOS Simulator" }),
  ])
  const heading = createMemo((): { title: Key; description?: Key; close: Key } => {
    if (step() === "consent") return { title: "vxs.commands.hands.title", close: "vxs.commands.hands.close" }
    if (step() === "permissions")
      return {
        title: "computer.onboarding.permissions",
        description: windows() ? "computer.onboarding.windows.description" : "computer.onboarding.macos.instruction",
        close: "vxs.commands.hands.permissions.close",
      }
    return {
      title: "computer.onboarding.tryIt",
      description: props.onTry ? "computer.onboarding.chooseExample" : "vxs.commands.hands.try.draft",
      close: "vxs.commands.hands.try.close",
    }
  })
  onMount(() => {
    onCleanup(props.controller.subscribe((state) => setStore("state", state)))
    void props.controller.start()
  })
  onCleanup(props.controller.dispose)
  // A button that is off while Vector saves, or that goes with its step, drops the focus on the page behind, where the
  // dialog's focus trap has nothing left to go back to. The dialog takes it at once, as when it opened: a Tab a moment
  // later would already be outside.
  createEffect(
    on([step, busy], ([, waiting]) => {
      if (!waiting && document.activeElement === document.body) content?.focus({ preventScroll: true })
    }),
  )

  const close = () => {
    props.controller.dispose()
    dialog.close()
  }
  const finish = async () => {
    if (store.finishing) return
    setStore({ finishing: true, insertionFailed: false })
    const saved = await props.controller.finish()
    if (!props.controller.active()) return
    if (!saved) return setStore("finishing", false)
    props.onFinished?.()
    const example = examples()[store.example]
    if (example && props.onTry) {
      const inserted = await Promise.resolve()
        .then(() => props.onTry!(example))
        .catch(() => false)
      if (!props.controller.active()) return
      // The feature is on by now; with no example picked, a second Finish closes the dialog.
      if (!inserted) return setStore({ finishing: false, insertionFailed: true, example: -1 })
    }
    close()
  }

  return (
    <div data-component="computer-onboarding" style={{ display: "contents" }}>
      <Dialog.Content
        ref={(element: HTMLElement) => {
          content = element
        }}
        data-vxs="dialog"
        data-vxs-screen="hands-setup"
        data-step={step()}
        aria-busy={busy() || undefined}
        style={{ width: "480px" }}
        onOpenAutoFocus={(event) => {
          // The dialog itself takes the focus: no button is one Enter away from the answer, and no ring is drawn.
          event.preventDefault()
          content?.focus({ preventScroll: true })
        }}
      >
        <VxsDialogHeader
          title={t(heading().title)}
          description={heading().description && t(heading().description!)}
          closeLabel={t(heading().close)}
          closeTitle={t(step() === "consent" ? "vxs.commands.hands.close" : "vxs.commands.hands.closeTitle")}
        />
        <VxsDialogBody>
          <Show when={step() === "consent"}>
            <For each={consent()}>
              {(key) => (
                <div data-part="reason">
                  <span aria-hidden="true">
                    <Show when={CONSENT[key]}>{(row) => <VxsIcon name={row().glyph} size={14} />}</Show>
                  </span>
                  <p>{t(CONSENT[key]?.words ?? key)}</p>
                </div>
              )}
            </For>
          </Show>
          <Show when={store.state.loading}>
            <p role="status" data-part="loading">
              {language.t("common.loading")}
            </p>
          </Show>
          <Show when={!store.state.loading && blocked()}>{(key) => <Alert>{t(key())}</Alert>}</Show>
          <Show when={store.state.error !== blocked() && store.state.error}>{(key) => <Alert>{t(key())}</Alert>}</Show>
          <Show when={step() !== "consent"}>
            <Show when={windows()}>
              <ComputerInputSetup
                computer={props.computer}
                value={store.state.permissions?.windows?.inputSetup}
                disabled={busy() || !!blocked()}
                onChange={props.controller.inputSetupChanged}
              />
            </Show>
            {/* The controller looks again every two seconds; Index keeps a focused button in place meanwhile. */}
            {/* Once both are granted, the last step only names them; a row that needs something keeps its card. */}
            <Show
              when={step() === "try" && rows().every((row) => !row.status || row.status === "granted")}
              fallback={
                <Index each={rows()}>
                  {(row) => (
                    <PermissionRow row={row()} t={t} busy={busy()} controller={props.controller} state={store.state} />
                  )}
                </Index>
              }
            >
              <Show when={rows().some((row) => row.status)}>
                <div role="list" aria-label={t("computer.onboarding.permissions")} data-part="granted">
                  <Index each={rows().filter((row) => row.status)}>
                    {(row) => (
                      <div role="listitem" data-onboarding-row={row().id} data-permission={row().id}>
                        <span>{t(row().title)}</span>
                        <Status status={row().status!} t={t} />
                      </div>
                    )}
                  </Index>
                </div>
              </Show>
              {/* Warnings that ask for something still show; the reminder was read one step earlier. */}
              <Index each={rows().filter((row) => !row.status && row.id !== "recording-reminder")}>
                {(row) => (
                  <PermissionRow row={row()} t={t} busy={busy()} controller={props.controller} state={store.state} />
                )}
              </Index>
            </Show>
          </Show>
          <Show when={step() === "try"}>
            <div role="group" aria-label={t("vxs.commands.hands.try.examples")} data-part="examples">
              <For each={examples()}>
                {(example, index) => (
                  <button
                    type="button"
                    aria-pressed={store.example === index()}
                    disabled={busy() || !props.onTry}
                    onClick={() =>
                      setStore({ example: store.example === index() ? -1 : index(), insertionFailed: false })
                    }
                  >
                    {example}
                  </button>
                )}
              </For>
            </div>
            <Show when={store.insertionFailed}>
              <Alert>{t("computer.onboarding.exampleNeedsComposer")}</Alert>
            </Show>
          </Show>
        </VxsDialogBody>
        <VxsDialogFooter>
          <VxsButton kind="ghost" onClick={close}>
            {t("computer.action.notNow")}
          </VxsButton>
          <Show when={step() !== "consent" || store.state.error}>
            <VxsButton disabled={busy() || store.state.checking} onClick={() => void props.controller.check()}>
              {t("computer.action.checkAgain")}
            </VxsButton>
          </Show>
          <Switch>
            <Match when={step() === "consent"}>
              <VxsButton
                kind="primary"
                disabled={busy() || !!blocked()}
                onClick={() => void props.controller.consent()}
              >
                {t("computer.onboarding.turnOn")}
              </VxsButton>
            </Match>
            <Match when={step() === "permissions"}>
              <VxsButton kind="primary" disabled={busy() || !ready()} onClick={() => props.controller.advance()}>
                {t("computer.action.continue")}
              </VxsButton>
            </Match>
            <Match when={step() === "try"}>
              <VxsButton kind="primary" disabled={busy() || !ready()} onClick={() => void finish()}>
                {t("computer.action.finish")}
              </VxsButton>
            </Match>
          </Switch>
        </VxsDialogFooter>
      </Dialog.Content>
    </div>
  )
}

type Translate = (key: Key, params?: Record<string, string>) => string

/** One permission with what opens or resets it; a row with neither is a plain note. */
function PermissionRow(props: {
  row: ComputerOnboarding.Row
  t: Translate
  busy: boolean
  controller: Controller
  state: Controller["state"]
}) {
  const words = (key: ComputerOnboarding.CopyKey) => props.t(WORDS[key] ?? key)
  return (
    <Show
      when={props.row.open || props.row.description}
      fallback={
        <Show
          when={props.row.id === "recording-reminder"}
          fallback={
            <div data-onboarding-row={props.row.id}>
              <Alert>{words(props.row.title)}</Alert>
            </div>
          }
        >
          <p data-part="note" data-onboarding-row={props.row.id}>
            {words(props.row.title)}
          </p>
        </Show>
      }
    >
      <div
        data-part="permission"
        data-onboarding-row={props.row.id}
        data-permission={props.row.id === "screen" || props.row.id === "accessibility" ? props.row.id : undefined}
      >
        <div data-part="permission-head">
          <span>{words(props.row.title)}</span>
          <Show when={props.row.status}>{(status) => <Status status={status()} t={props.t} />}</Show>
        </div>
        <Show when={props.row.description}>{(key) => <p>{words(key())}</p>}</Show>
        <Show when={props.row.open}>
          {(id) => (
            <div data-part="permission-actions">
              <VxsButton
                size={24}
                disabled={props.busy}
                aria-label={
                  id() === "windows-capture"
                    ? undefined
                    : props.t("vxs.commands.hands.openPane", { pane: words(props.row.title) })
                }
                onClick={() => void props.controller.openPane(id())}
              >
                {props.t(
                  id() === "windows-capture" ? "computer.action.openPrivacy" : "computer.action.openSystemSettings",
                )}
              </VxsButton>
              <Show when={props.state.permissions?.canReset && props.row.reset}>
                {(reset) => (
                  <VxsButton size={24} disabled={props.busy} onClick={() => void props.controller.reset(reset())}>
                    {props.t("computer.action.reset")}
                  </VxsButton>
                )}
              </Show>
            </div>
          )}
        </Show>
      </div>
    </Show>
  )
}

function Status(props: { status: keyof typeof STATUS; t: Translate }) {
  return (
    <span role="status" data-part="status" data-granted={props.status === "granted" ? "" : undefined}>
      <Show when={props.status === "granted"} fallback={<Diamond />}>
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          aria-hidden="true"
        >
          <circle cx="6" cy="6" r="4.75" />
          <path d="M3.9 6.1l1.4 1.4 2.8-2.9" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </Show>
      {props.t(STATUS[props.status])}
    </span>
  )
}

function Alert(props: { children: JSX.Element }) {
  return (
    <p role="alert" data-part="alert">
      <Diamond />
      <span>{props.children}</span>
    </p>
  )
}

const Diamond = () => (
  <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
    <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
  </svg>
)
