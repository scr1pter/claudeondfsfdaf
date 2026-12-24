// Settings › Remote (U40A, the Settings-More board): Vector Remote on this computer, pairing a phone in a dialog, and
// the paired phones. The status, the plan and every call come from the hook today's page uses
// (components/settings-v2/use-remote.ts); this file draws them, and decides when the pairing dialog is open.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
  type Accessor,
} from "solid-js"
import {
  minutesAndSeconds,
  pairedCountLine,
  pairedSince,
  PHONE_APP_ADDRESS,
  spacedCode,
  stateKind,
  stateLine,
} from "@/components/settings-v2/remote-model"
import { remoteProblem, useRemote } from "@/components/settings-v2/use-remote"
import type { RemotePlatform, RemoteStatus } from "@/context/platform"
import { useFrameContext } from "../../frame/frame-context"
import { Keyed } from "../../sidebar/tree/keyed"
import {
  SettingsCard,
  SettingsCardRow,
  SettingsNote,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
} from "../parts"
import { keepFocusWhile } from "./give-focus-back"
import { keepFocus } from "./keep-focus"
import "./remote.css"

type Remote = ReturnType<typeof useRemote>
type Shared = { remote: Remote; bridge: RemotePlatform; status: RemoteStatus }

export default function RemotePage() {
  const ctx = useFrameContext()
  const remote = useRemote()
  createEffect(() => {
    const title = remote.notice()
    if (title) showVxsToast({ title })
  })
  return (
    <SettingsPage
      eyebrow={ctx.t("vxs.settings.remote.eyebrow")}
      title={ctx.t("vxs.settings.remote.title")}
      subtitle={ctx.t("vxs.settings.remote.subtitle", { address: PHONE_APP_ADDRESS })}
    >
      <div data-vxs-remote="" ref={keepFocus}>
        <Show when={remote.remote} fallback={<SettingsNote>{ctx.t("vxs.settings.remote.desktop")}</SettingsNote>}>
          {(bridge) => (
            <Show
              when={remote.status()}
              fallback={
                <SettingsNote
                  live
                  kind={remote.unread() ? "box" : "text"}
                  actions={
                    remote.unread() ? (
                      <VxsButton size={24} onClick={remote.read}>
                        {ctx.t("vxs.settings.remote.again")}
                      </VxsButton>
                    ) : undefined
                  }
                >
                  {ctx.t(remote.unread() ? "vxs.settings.remote.unread" : "vxs.settings.remote.loading")}
                </SettingsNote>
              }
            >
              {(status) => <Sections remote={remote} bridge={bridge()} status={status()} />}
            </Show>
          )}
        </Show>
      </div>
    </SettingsPage>
  )
}

function Sections(props: Shared) {
  const ctx = useFrameContext()
  const pairing = usePairing(props)
  keepFocusWhile(props.remote.held)
  const full = () => props.status.phones.length >= props.status.limit
  const blocked = () => {
    if (!props.status.enabled) return ctx.t("vxs.settings.remote.pair.off")
    return full() ? ctx.t("vxs.settings.remote.pair.limit", { count: props.status.limit }) : undefined
  }
  const why = createUniqueId()
  const failed = () => {
    const current = props.status.pairing
    return current.state === "failed" ? current.message : undefined
  }
  // Reading a plan that is still on its way would take the page off the screen (Suspense).
  const plan = () => (props.remote.plan.state === "pending" ? undefined : props.remote.plan.latest)
  let pair: HTMLButtonElement | undefined
  return (
    <>
      {/* While the dialog is open it says what went wrong itself. */}
      <Show when={!pairing.open() && props.remote.problem()}>
        {(problem) => (
          <p data-part="error" role="alert">
            {problem()}
          </p>
        )}
      </Show>
      <SettingsSection title="vxs.settings.remote.here" description={pairedCountLine(plan())}>
        <SettingsRow
          title={ctx.t("vxs.settings.remote.switch")}
          description={
            <>
              {ctx.t("vxs.settings.remote.switch.text")}
              <StatusLine status={props.status} />
            </>
          }
        >
          {(row) => (
            <SettingsSwitch
              {...row}
              checked={props.status.enabled}
              disabled={props.remote.held()}
              onChange={(on) => void props.remote.turn(on)}
            />
          )}
        </SettingsRow>
        <Show when={props.status.state === "revoked"}>
          <SettingsRow title={ctx.t("vxs.settings.remote.over")} description={ctx.t("vxs.settings.remote.over.text")}>
            <VxsButton
              aria-disabled={props.remote.busy() || undefined}
              onClick={() =>
                void props.remote.act(() => props.bridge.disconnectAll(), ctx.t("vxs.settings.remote.over.done"))
              }
            >
              {ctx.t("vxs.settings.remote.over")}
            </VxsButton>
          </SettingsRow>
        </Show>
      </SettingsSection>

      <SettingsSection title="vxs.settings.remote.pair">
        <SettingsRow title={ctx.t("vxs.settings.remote.pair")} description={ctx.t("vxs.settings.remote.pair.text")}>
          <VxsButton
            ref={(element: HTMLButtonElement) => (pair = element)}
            disabled={Boolean(blocked())}
            aria-describedby={blocked() ? why : undefined}
            aria-disabled={props.remote.busy() || undefined}
            onClick={() => void pairing.start()}
          >
            {ctx.t("vxs.settings.remote.pair")}
          </VxsButton>
        </SettingsRow>
        <Show when={blocked()}>
          {(reason) => (
            <div id={why}>
              <SettingsNote>{reason()}</SettingsNote>
            </div>
          )}
        </Show>
        <Show when={!pairing.open() && failed()}>
          {(message) => (
            <p data-part="error" role="alert">
              {message()}
            </p>
          )}
        </Show>
      </SettingsSection>

      <SettingsSection title="vxs.settings.remote.phones" body={props.status.phones.length ? "plain" : "rows"}>
        <Show
          when={props.status.phones.length}
          fallback={<p data-part="none">{ctx.t("vxs.settings.remote.phones.none")}</p>}
        >
          <Phones {...props} />
          <DisconnectAll {...props} />
        </Show>
      </SettingsSection>

      <Show when={pairing.open()}>
        <PairDialog {...props} pairing={pairing} opener={() => pair} />
      </Show>
    </>
  )
}

function StatusLine(props: { status: RemoteStatus }) {
  const ctx = useFrameContext()
  const kind = createMemo(() => stateKind(props.status))
  const text = () => {
    if (props.status.message && stateLine(props.status).problem) return props.status.message
    const state = kind()
    if (state === "viewing" && props.status.viewers === 1) return ctx.t("vxs.settings.remote.state.viewing.one")
    return ctx.t(`vxs.settings.remote.state.${state}`, { count: props.status.viewers })
  }
  return (
    <span data-part="state" role="status">
      <span
        data-part="dot"
        data-live={kind() === "online" || kind() === "viewing" ? "" : undefined}
        aria-hidden="true"
      />
      <span>{text()}</span>
    </span>
  )
}

function Phones(props: Shared) {
  const ctx = useFrameContext()
  const state = (phone: RemoteStatus["phones"][number]) => {
    if (phone.watching) return ctx.t("vxs.settings.remote.phones.watching")
    return ctx.t(phone.connected ? "vxs.settings.remote.phones.connected" : "vxs.settings.remote.phones.away")
  }
  return (
    <SettingsCard label={ctx.t("vxs.settings.remote.phones")}>
      <Keyed each={props.status.phones} by={(phone) => phone.device}>
        {(phone) => (
          <SettingsCardRow
            glyph="device-phone"
            title={phone().name}
            description={ctx.t("vxs.settings.remote.phones.line", {
              state: state(phone()),
              date: pairedSince(phone().pairedAt),
            })}
          >
            <VxsButton
              kind="ghost"
              size={24}
              aria-label={ctx.t("vxs.settings.remote.phones.remove.named", { phone: phone().name })}
              aria-disabled={props.remote.busy() || undefined}
              onClick={(event: MouseEvent) => {
                // The next phone moves under the pointer: a double click must not remove it too.
                if (event.detail > 1) return
                void props.remote.act(
                  () => props.bridge.unpair(phone().device),
                  ctx.t("vxs.settings.remote.phones.removed", { phone: phone().name }),
                )
              }}
            >
              {ctx.t("vxs.settings.remote.phones.remove")}
            </VxsButton>
          </SettingsCardRow>
        )}
      </Keyed>
    </SettingsCard>
  )
}

function DisconnectAll(props: Shared) {
  const ctx = useFrameContext()
  const id = createUniqueId()
  const [asking, setAsking] = createSignal(false)
  let ask: HTMLButtonElement | undefined
  const cancel = () => {
    setAsking(false)
    ask?.focus()
  }
  // Settings leaves Escape to any question that is open on it.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || !asking()) return
    event.preventDefault()
    cancel()
  }
  window.addEventListener("keydown", onKeyDown)
  onCleanup(() => window.removeEventListener("keydown", onKeyDown))
  const disconnect = () =>
    void props.remote.act(async () => {
      const next = await props.bridge.disconnectAll()
      setAsking(false)
      // A part that did not work stays on the page; the rest is said once.
      if (next.killed) props.remote.setNotice(ctx.t("vxs.settings.remote.all.done"))
      if (!next.killed) props.remote.setProblem(ctx.t("vxs.settings.remote.all.partly"))
      return next
    })
  return (
    <Show
      when={asking()}
      fallback={
        <div data-part="all">
          <VxsButton
            ref={(element: HTMLButtonElement) => (ask = element)}
            kind="ghost"
            size={24}
            data-tone="danger"
            aria-disabled={props.remote.busy() || undefined}
            onClick={() => setAsking(true)}
          >
            {ctx.t("vxs.settings.remote.all")}
          </VxsButton>
        </div>
      }
    >
      <div data-part="question" role="alertdialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`}>
        <div id={`${id}-title`} data-part="title">
          {ctx.t("vxs.settings.remote.all.ask")}
        </div>
        <div id={`${id}-text`} data-part="text">
          {ctx.t("vxs.settings.remote.all.text")}
        </div>
        <div data-part="buttons">
          <VxsButton
            kind="ghost"
            ref={(element: HTMLButtonElement) => queueMicrotask(() => element.focus())}
            onClick={cancel}
          >
            {ctx.t("vxs.settings.remote.cancel")}
          </VxsButton>
          <VxsButton
            kind="danger"
            aria-disabled={props.remote.busy() || undefined}
            // The second press of a double click on the button that asks is not an answer.
            onClick={(event: MouseEvent) => event.detail < 2 && disconnect()}
          >
            {ctx.t("vxs.settings.remote.all")}
          </VxsButton>
        </div>
      </div>
    </Show>
  )
}

type Pairing = ReturnType<typeof usePairing>

/**
 * When the pairing dialog is open. It follows the desktop, not the buttons: as long as a pairing is under way it stays
 * open, so it never looks closed while a phone could still pair.
 */
function usePairing(props: Shared) {
  const ctx = useFrameContext()
  const [asked, setAsked] = createSignal(false)
  const [starting, setStarting] = createSignal(false)
  const [stopped, setStopped] = createSignal(false)
  const [settling, setSettling] = createSignal(false)
  const state = () => props.status.pairing.state
  const underway = () => isUnderway(props.status)

  const start = async () => {
    if (props.remote.busy()) return
    setStopped(false)
    setAsked(true)
    setStarting(true)
    await props.remote.act(async () => {
      const next = (await props.bridge.startPairing()).status
      // Given up before the desktop had a code: cancel the one that came after all.
      return stopped() && isUnderway(next) ? props.bridge.cancelPairing() : next
    })
    setStarting(false)
  }

  /** Every way to close the dialog, and "They don't match". Nothing here can confirm a phone. */
  const stop = async (done?: string) => {
    if (settling()) return
    setStopped(true)
    setAsked(false)
    if (!underway()) return
    setSettling(true)
    props.remote.setProblem(undefined)
    props.remote.setNotice(undefined)
    await props.bridge.cancelPairing().then(
      (next) => {
        props.remote.setStatus(next)
        props.remote.setNotice(done)
      },
      (cause: unknown) => props.remote.setProblem(remoteProblem(cause)),
    )
    setSettling(false)
  }

  const confirm = async (code: string) => {
    if (settling() || props.remote.busy()) return
    setSettling(true)
    await props.remote.act(() => props.bridge.confirmPairing(code))
    setSettling(false)
  }

  createEffect(
    on(state, (now, before) => {
      if (before !== "waiting" && before !== "confirm") return
      // Ran out or failed: the dialog stays to say so.
      setAsked(now === "failed")
      const current = props.status.pairing
      if (current.state === "paired")
        showVxsToast({ variant: "line", title: ctx.t("vxs.settings.remote.pair.done", { phone: current.phone }) })
    }),
  )
  // The desktop notices that a code ran out when it is asked.
  const out = createMemo(() => underway() && props.remote.left() === 0)
  createEffect(() => {
    if (out()) props.remote.read()
  })

  return {
    open: () => (asked() || underway()) && !(starting() && stopped()),
    starting,
    settling,
    start,
    stop,
    confirm,
  }
}

const isUnderway = (status: RemoteStatus) => status.pairing.state === "waiting" || status.pairing.state === "confirm"

function PairDialog(props: Shared & { pairing: Pairing; opener: Accessor<HTMLButtonElement | undefined> }) {
  const ctx = useFrameContext()
  const underway = () => isUnderway(props.status)
  // The desktop hands out the link only until a phone scans it; the board keeps the code beside the digits.
  const qr = createMemo<ReturnType<Remote["qr"]>>((before) => props.remote.qr() ?? (underway() ? before : undefined))
  const asks = createMemo(() => {
    const current = props.status.pairing
    return current.state === "confirm" ? current : undefined
  })
  const problem = () => {
    const current = props.status.pairing
    if (props.remote.problem()) return props.remote.problem()
    return current.state === "failed" && !props.pairing.starting() ? current.message : undefined
  }
  const square = () => {
    if (props.status.pairing.state === "waiting") return ctx.t("vxs.settings.remote.pair.undrawn")
    return underway() ? undefined : ctx.t("vxs.settings.remote.pair.starting")
  }
  let body: HTMLDivElement | undefined
  // The dialog itself takes the focus, not a button in it: an Enter meant for the page then does nothing. Kobalte gives
  // it to the first button a tick after opening, so this waits one more.
  onMount(() => setTimeout(() => setTimeout(() => body?.closest<HTMLElement>('[data-vxs="dialog"]')?.focus())))
  onCleanup(() => {
    const opener = props.opener()
    setTimeout(() => {
      const heading = opener?.closest("section")?.querySelector<HTMLElement>("h2")
      ;(opener?.disabled ? heading : opener)?.focus()
    })
  })
  return (
    <VxsDialog
      open
      width={480}
      class="vxs-remote-pair"
      onOpenChange={(open: boolean) => {
        if (!open) void props.pairing.stop()
      }}
    >
      <VxsDialogHeader
        title={ctx.t("vxs.settings.remote.pair")}
        description={ctx.t("vxs.settings.remote.pair.text")}
        closeLabel={ctx.t("vxs.settings.remote.pair.close")}
        closeTitle={ctx.t("vxs.settings.remote.pair.close.title")}
      />
      <VxsDialogBody>
        <div
          ref={(element) => {
            body = element
            keepFocus(element)
          }}
        >
          <Show when={underway() || props.pairing.starting()}>
            <div data-part="scan">
              <Show
                when={qr()}
                fallback={<Show when={square()}>{(text) => <div data-part="square">{text()}</div>}</Show>}
              >
                {(code) => (
                  <svg
                    data-part="qr"
                    viewBox={`0 0 ${code().size} ${code().size}`}
                    role="img"
                    aria-label={ctx.t("vxs.settings.remote.pair.qr")}
                    shape-rendering="crispEdges"
                  >
                    <rect width={code().size} height={code().size} />
                    <path d={code().d} />
                  </svg>
                )}
              </Show>
              <ol>
                <li>{ctx.t("vxs.settings.remote.pair.open", { address: PHONE_APP_ADDRESS })}</li>
                <li>{ctx.t("vxs.settings.remote.pair.sign-in")}</li>
                <li>{ctx.t("vxs.settings.remote.pair.scan")}</li>
              </ol>
            </div>
          </Show>
          <Show when={underway()}>
            <p data-part="left">
              {ctx.t("vxs.settings.remote.pair.left", { time: minutesAndSeconds(props.remote.left()) })}
            </p>
          </Show>
          <div aria-live="polite">
            {/* Other digits are another question: its buttons are new too, so a press never answers the wrong one. */}
            <Show when={asks()?.code} keyed>
              {(code) => (
                <div data-part="check">
                  <p>{ctx.t("vxs.settings.remote.pair.check", { phone: asks()?.phone ?? "" })}</p>
                  <div data-part="digits" role="group" aria-label={ctx.t("vxs.settings.remote.pair.code")}>
                    {spacedCode(code)}
                  </div>
                  <div data-part="buttons">
                    <VxsButton
                      kind="primary"
                      disabled={props.remote.left() === 0}
                      aria-disabled={props.pairing.settling() || props.remote.busy() || undefined}
                      onClick={() => void props.pairing.confirm(code)}
                    >
                      {ctx.t("vxs.settings.remote.pair.match")}
                    </VxsButton>
                    <VxsButton
                      aria-disabled={props.pairing.settling() || undefined}
                      onClick={() => void props.pairing.stop(ctx.t("vxs.settings.remote.pair.stopped"))}
                    >
                      {ctx.t("vxs.settings.remote.pair.differ")}
                    </VxsButton>
                  </div>
                </div>
              )}
            </Show>
          </div>
          <Show when={problem()}>
            {(text) => (
              <p data-part="error" role="alert">
                {text()}
              </p>
            )}
          </Show>
        </div>
      </VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton
          kind="ghost"
          aria-disabled={props.pairing.settling() || undefined}
          onClick={() => void props.pairing.stop()}
        >
          {ctx.t("vxs.settings.remote.cancel")}
        </VxsButton>
        <Show when={!underway() && !props.pairing.starting()}>
          <VxsButton
            kind="primary"
            disabled={!props.status.enabled}
            aria-disabled={props.remote.busy() || undefined}
            onClick={() => void props.pairing.start()}
          >
            {ctx.t("vxs.settings.remote.pair.restart")}
          </VxsButton>
        </Show>
      </VxsDialogFooter>
    </VxsDialog>
  )
}
