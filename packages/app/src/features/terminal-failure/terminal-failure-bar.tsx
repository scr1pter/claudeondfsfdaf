import type { PtyFailure } from "@vectordevai/sdk/v2/client"
import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js"
import { useParams } from "@solidjs/router"
import { Icon } from "@vectordevai/ui/icon"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { usePrompt } from "@/context/prompt"
import { useSDK } from "@/context/sdk"
import { useServerSDK } from "@/context/server-sdk"
import { useSync } from "@/context/sync"
import { useTerminal } from "@/context/terminal"
import { focusTerminalById } from "@/pages/session/helpers"
import { giveToBox } from "@/signature/composer/keep-keyboard"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import { commandLabel, failureAttachment, isTerminalGone, SEND_FAILURE_ID } from "./terminal-failure-model"
import "./terminal-failure.css"

const CLEAR_DELAY = 250

/**
 * The bar under the active terminal once a command the user ran there failed. It attaches the command and the end of
 * its output to the message box, and sends nothing itself. The engine keeps the failure until the next command or a
 * dismissal, so the bar is there again after a reload and gone in every window at once.
 */
export function TerminalFailureBar() {
  const terminal = useTerminal()
  const sdk = useSDK()
  const serverSDK = useServerSDK()
  const prompt = usePrompt()
  const command = useCommand()
  const language = useLanguage()
  const params = useParams()
  const sync = useSync()
  // A helper's session has no message box to put the command in.
  const boxed = () => !params.id || !sync().session.get(params.id)?.parentID
  const [failures, setFailures] = createSignal<ReadonlyMap<string, PtyFailure>>(new Map())
  const [sending, setSending] = createSignal(false)

  const note = (id: string, failure: PtyFailure | undefined) =>
    setFailures((known) => {
      if (known.get(id)?.id === failure?.id) return known
      const next = new Map(known)
      if (failure) next.set(id, failure)
      if (!failure) next.delete(id)
      return next
    })

  createEffect(() => {
    const directory = sdk()
    // Terminals an event told of since the last request: the event is newer than the answer.
    const told = new Set<string>()
    const clearing = new Map<string, ReturnType<typeof setTimeout>>()
    const state = { disposed: false }
    const load = () => {
      told.clear()
      void directory.client.pty
        .list()
        .then(async (result) => {
          if (state.disposed || !Array.isArray(result.data)) return
          for (const info of result.data) if (!told.has(info.id)) note(info.id, info.failure)
          // A terminal that ran on through a saved setting is listed no more, but still answers by its id.
          const listed = new Set(result.data.map((info) => info.id))
          await Promise.all(
            terminal
              .all()
              .filter((tab) => tab.agent === undefined && !listed.has(tab.id))
              .map(async (tab) => {
                const found = await directory.client.pty.get({ ptyID: tab.id }, { throwOnError: false })
                if (state.disposed || told.has(tab.id)) return
                if (found.data || found.response?.status === 404) note(tab.id, found.data?.failure)
              }),
          )
        })
        // The bar only offers something extra, so a list that cannot be read leaves it out. A page that reloads ends the
        // request like this too.
        .catch((error: unknown) => console.debug("[terminal-failure] failed to read the terminals", error))
    }
    // The folder's events and the server's own, both from the one stream they come on.
    const stops = [
      serverSDK().event.on(directory.directory, (event) => {
        if (event.type === "pty.exited" || event.type === "pty.deleted") return note(event.properties.id, undefined)
        if (event.type !== "pty.updated") return
        const info = event.properties.info
        told.add(info.id)
        clearTimeout(clearing.get(info.id))
        if (info.failure || !failures().has(info.id)) return note(info.id, info.failure)
        // The next command started. Its own failure may follow at once, and the terminal would resize for the bar
        // leaving and again for it coming back.
        clearing.set(
          info.id,
          setTimeout(() => note(info.id, undefined), CLEAR_DELAY),
        )
      }),
      serverSDK().event.on("global", (event) => {
        if (event.type === "global.disposed" || event.type === "server.connected") load()
      }),
    ]
    setFailures(new Map())
    load()
    onCleanup(() => {
      state.disposed = true
      stops.forEach((stop) => stop())
      clearing.forEach((timer) => clearTimeout(timer))
    })
  })

  const current = createMemo(() => {
    const id = terminal.active()
    const failure = id ? failures().get(id) : undefined
    return id && failure ? { id, failure } : undefined
  })
  const name = (failure: PtyFailure) => commandLabel(failure.command) || language.t("terminal.failure.unnamed")

  const dismiss = (item: { id: string; failure: PtyFailure }) => {
    note(item.id, undefined)
    return sdk()
      .client.pty.update({ ptyID: item.id, dismissedFailure: item.failure.id })
      .catch((error: unknown) => console.error("Failed to dismiss a failed command", error))
  }

  /** `byKey`: a key pressed the bar's button, which goes with it. */
  const send = async (byKey = false) => {
    const item = current()
    if (!item || sending()) return
    // The message being written now is the one it is for, wherever the user goes while the output is read.
    const target = prompt.capture()
    const sessionID = params.id
    setSending(true)
    const result = await sdk()
      .client.pty.failure({ ptyID: item.id })
      .catch((error: unknown) => ({ data: undefined, error }))
    setSending(false)
    if (!result.data || result.data.id !== item.failure.id) {
      const gone = isTerminalGone(result.error)
      if (gone) note(item.id, undefined)
      showToast({
        variant: "error",
        title: language.t("terminal.failure.unavailable"),
        ...(gone || !result.error ? {} : { description: formatServerError(result.error, language.t) }),
      })
      return
    }
    target.set([...target.current(), failureAttachment(result.data)], target.cursor())
    void dismiss(item)
    // The box on screen now can be another session's.
    if (params.id !== sessionID || prompt.capture() !== target) return
    // Shell mode runs a line and carries no attachments, so the message box goes back to writing a message.
    command.trigger("prompt.mode.normal")
    command.trigger("input.focus")
    // A second Enter was meant for the button. In the message box it would send what is half written there. After a click
    // of the mouse the first Enter is for the message.
    const box = document.activeElement
    if (byKey && box instanceof HTMLElement && box.matches('[data-component="prompt-input"]')) giveToBox(box)
  }

  command.register("terminal-failure", () => [
    {
      id: SEND_FAILURE_ID,
      title: language.t("command.terminal.sendFailure"),
      description: language.t("command.terminal.sendFailure.description"),
      category: language.t("command.category.terminal"),
      keybind: "mod+shift+y",
      disabled: !current() || !boxed(),
      onSelect: () => void send(),
    },
  ])

  return (
    <>
      {/* Present before there is anything to say, so a screen reader announces the text when it comes. */}
      <div role="status" class="sr-only">
        <Show when={current()}>
          {(item) =>
            language.t("terminal.failure.announce", {
              command: name(item().failure),
              code: item().failure.exitCode,
            })
          }
        </Show>
      </div>
      <Show when={current()}>
        {(item) => (
          <div data-component="terminal-failure-bar" role="group" aria-label={language.t("terminal.failure.title")}>
            <Icon name="warning" size="small" />
            <div data-slot="terminal-failure-summary">
              <span data-slot="terminal-failure-command" title={item().failure.command || undefined}>
                {name(item().failure)}
              </span>
              <span data-slot="terminal-failure-code">
                {language.t("terminal.failure.code", { code: item().failure.exitCode })}
              </span>
            </div>
            <Show when={boxed()}>
              <ButtonV2
                size="small"
                variant="outline"
                data-action="terminal-failure-send"
                disabled={sending()}
                aria-busy={sending()}
                onClick={(event: MouseEvent) => void send(event.detail === 0)}
              >
                {language.t("terminal.failure.send")}
                <Show when={command.keybind(SEND_FAILURE_ID)}>
                  {(keybind) => (
                    <kbd aria-hidden="true" data-slot="terminal-failure-keybind">
                      {keybind()}
                    </kbd>
                  )}
                </Show>
              </ButtonV2>
            </Show>
            <button
              type="button"
              data-action="terminal-failure-dismiss"
              aria-label={language.t("common.dismiss")}
              title={language.t("common.dismiss")}
              onClick={() => {
                const id = item().id
                void dismiss(item())
                focusTerminalById(id)
              }}
            >
              <Icon name="close-small" size="small" />
            </button>
          </div>
        )}
      </Show>
    </>
  )
}
