import { makeEventListener } from "@solid-primitives/event-listener"
import { createEffect, createMemo, createSignal, onCleanup, Show, type JSX } from "solid-js"
import { Portal } from "solid-js/web"
import { Icon } from "@vectordevai/ui/icon"
import { PreviewReport } from "@vectordevai/core/preview-report"
import { parseKeybind, useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { usePrompt } from "@/context/prompt"
import { PreviewErrorList } from "./preview-error-list"
import {
  elementTag,
  PICK_ID,
  previewAttachment,
  previewInspectApi,
  type PreviewInspectApi,
} from "./preview-inspect-model"
import "./preview-inspect.css"

type PreviewInspectProps = {
  contextId: string
  /** The project's folder, so a picked element's source file is named by its path there. */
  directory?: string
  /** The address the Preview shows, empty while it shows no page. */
  url: string
  /** The place in Preview's toolbar for the two buttons. */
  tools?: HTMLElement
  /** The command of the panel's own picker. That one picks; this only sees that the page's keys reach it. */
  picker?: string
  /** What stands between this and the message, where the panel sends to it in its own way. */
  chat?: () => {
    /** Whether the message took it. */
    attach(
      part: ReturnType<typeof previewAttachment>,
      message: ReturnType<ReturnType<typeof usePrompt>["capture"]>,
    ): boolean
    focus(): void
    /** What each button that sends is given. */
    way(own: { disabled?: boolean }): JSX.ButtonHTMLAttributes<HTMLButtonElement>
  }
}

/**
 * Preview's tools for the page it shows: pick an element of it for the message being written, and see and send the
 * page's errors. The desktop does both (preview-picker.ts, preview-issues.ts); this only asks and shows, and sends
 * nothing itself. Where there is no desktop there is no Preview page, and nothing here shows.
 */
export default function PreviewInspect(props: PreviewInspectProps) {
  const api = previewInspectApi()
  return <Show when={api}>{(found) => <Tools {...props} api={found()} />}</Show>
}

function Tools(props: PreviewInspectProps & { api: PreviewInspectApi }) {
  const command = useCommand()
  const language = useLanguage()
  const prompt = usePrompt()
  const [picking, setPicking] = createSignal<"off" | "starting" | "on">("off")
  const [slow, setSlow] = createSignal(false)
  const [target, setTarget] = createSignal<PreviewReport.Target>()
  const [refused, setRefused] = createSignal(false)
  const [issues, setIssues] = createSignal<readonly PreviewReport.Issue[]>([])
  const [open, setOpen] = createSignal(false)
  const [said, setSaid] = createSignal("")
  // Shown between the toolbar and the page, since the page paints over a toast.
  const [notice, setNotice] = createSignal("")
  // The attachment each sent error is in, so its row knows whether the message still has it.
  const [sent, setSent] = createSignal<ReadonlyMap<string, string>>(new Map())
  const refs: { pick?: HTMLButtonElement; errors?: HTMLButtonElement } = {}
  // The message being written when picking starts is the one it is for, wherever the user goes meanwhile.
  const state = { message: prompt.capture(), fromButton: false }

  const attach = (part: ReturnType<typeof previewAttachment>, message = prompt.capture()) => {
    const other = props.chat?.()
    if (other) return other.attach(part, message)
    message.set([...message.current(), part], message.cursor())
    // Shell mode runs a line and carries no attachments, so the message box goes back to writing a message.
    command.trigger("prompt.mode.normal")
    return true
  }

  const write = () => {
    const other = props.chat?.()
    if (other) return other.focus()
    command.trigger("input.focus")
  }

  const stop = () => void props.api.previewInspect({ contextId: props.contextId, command: "stopPick" })
  const start = async (fromButton: boolean) => {
    state.message = prompt.capture()
    state.fromButton = fromButton
    setTarget(undefined)
    setRefused(false)
    setNotice("")
    setOpen(false)
    setPicking("starting")
    setSaid(language.t("preview.pick.started"))
    // Only a page that takes its time says so.
    setSlow(false)
    const timer = setTimeout(() => setSlow(true), 600)
    const result = await props.api
      .previewInspect({ contextId: props.contextId, command: "pick", root: props.directory })
      .catch((): PreviewReport.Result => ({ ok: false, reason: "failed" }))
    clearTimeout(timer)
    if (result.ok) return setPicking((now) => (now === "starting" ? "on" : now))
    if (picking() === "off") return
    ended(result.reason)
  }
  const toggle = (fromButton: boolean) => {
    if (picking() !== "off") return stop()
    if (props.url) void start(fromButton)
  }

  const ended = (reason: Extract<PreviewReport.Event, { type: "stopped" }>["reason"]) => {
    if (picking() === "off") return
    setPicking("off")
    setTarget(undefined)
    if (reason === "picked") return write()
    // The strip took the button's focus. A keyboard that has gone elsewhere since, such as to the message, stays there.
    const focused = document.activeElement
    if (state.fromButton && (!focused || focused === document.body || props.tools?.contains(focused)))
      refs.pick?.focus()
    if (reason === "agent" || reason === "failed" || reason === "private")
      return tell(language.t(`preview.pick.${reason}`))
    setSaid(language.t("preview.pick.stopped"))
  }
  const tell = (text: string) => {
    setNotice(text)
    setSaid(text)
  }

  const receive = (event: PreviewReport.Event) => {
    if (event.contextId !== props.contextId) return
    if (event.type === "issues") return setIssues(event.issues)
    if (event.type === "shortcut") return command.trigger(props.picker ?? PICK_ID, "keybind")
    if (props.picker) return
    if (event.type === "stopped") return ended(event.reason)
    if (event.type === "refused") {
      setSaid(language.t("preview.pick.refused"))
      return setRefused(true)
    }
    if (event.type === "target") {
      setPicking((now) => (now === "off" ? now : "on"))
      setTarget(event.target)
      setRefused(false)
      // The pointer says where it is itself; the arrow keys are said aloud.
      if (event.by === "keyboard" && event.target) setSaid(targetText(event.target))
      return
    }
    const tag = elementTag(event.picked.label)
    attach(
      previewAttachment({
        name: tag ? language.t("preview.element.file", { tag }) : language.t("preview.element.title"),
        text: event.picked.text,
        shot: event.picked.shot,
      }),
      state.message,
    )
    setSaid(language.t("preview.pick.added", { label: event.picked.label }))
  }
  onCleanup(props.api.onPreviewInspect(receive))
  // The desktop tells the page's errors as Preview attaches, which on a window's first Preview is before this has
  // loaded. So it is asked for them once this listens.
  void props.api.previewInspect({ contextId: props.contextId, command: "issues" }).catch(() => undefined)
  onCleanup(() => {
    if (picking() !== "off") stop()
  })

  const targetText = (item: PreviewReport.Target) =>
    item.secret
      ? language.t("preview.pick.secret", { label: item.label })
      : language.t("preview.pick.target", { label: item.label, width: item.width, height: item.height })

  command.register("preview-inspect", () => {
    if (props.picker) return []
    return [
      {
        id: PICK_ID,
        title: language.t(picking() === "off" ? "command.preview.pickElement" : "command.preview.stopPicking"),
        description: language.t("command.preview.pickElement.description"),
        category: language.t("command.category.view"),
        keybind: "mod+shift+k",
        disabled: !props.url,
        onSelect: () => toggle(false),
      },
    ]
  })

  // While the page has the keyboard this window hears no key, so the desktop watches for the same ones there.
  const keys = createMemo(() =>
    parseKeybind(command.options.find((option) => option.id === (props.picker ?? PICK_ID))?.keybind ?? "").map(
      (item) => ({
        ...item,
        key: { comma: ",", plus: "+", space: " " }[item.key] ?? item.key,
      }),
    ),
  )
  createEffect(() => {
    if (!props.url) return
    void props.api
      .previewInspect({ contextId: props.contextId, command: "shortcut", keys: keys() })
      .catch(() => undefined)
  })

  // The page has the keys back once nothing here listens for them.
  onCleanup(
    () =>
      void props.api
        .previewInspect({ contextId: props.contextId, command: "shortcut", keys: [] })
        .catch(() => undefined),
  )

  // Escape stops picking from this window too, before anything else here takes it.
  makeEventListener(
    window,
    "keydown",
    (event) => {
      if (event.key !== "Escape" || picking() === "off") return
      event.preventDefault()
      event.stopImmediatePropagation()
      stop()
    },
    { capture: true },
  )

  // The strip lies over the toolbar while picking, so nothing under it takes the keyboard.
  createEffect(() => {
    const toolbar = props.tools?.parentElement
    if (!toolbar) return
    toolbar.inert = picking() !== "off"
    onCleanup(() => {
      toolbar.inert = false
    })
  })

  // Errors a message still carries, by id: their rows say so instead of sending them twice.
  const added = createMemo(() => {
    const kept = new Set(prompt.current().flatMap((part) => (part.type === "image" ? [part.id] : [])))
    return new Set(Array.from(sent()).flatMap(([issue, attachment]) => (kept.has(attachment) ? [issue] : [])))
  })
  const send = async (list: readonly PreviewReport.Issue[]) => {
    const message = prompt.capture()
    const ids = list.map((issue) => issue.id)
    const result = await props.api
      .previewInspect({ contextId: props.contextId, command: "report", ids })
      .catch(() => undefined)
    if (!result?.ok || !result.text) {
      tell(language.t("preview.errors.gone"))
      return false
    }
    // Of more than one message carries, the newest: the text says how many it leaves out.
    const carried = ids.slice(0, PreviewReport.SENT.issues)
    const part = previewAttachment({ name: countText("preview.errors.file", carried.length), text: result.text })
    if (!attach(part, message)) return false
    setSent((known) => new Map([...known, ...carried.map((id) => [id, part.id] as const)]))
    setSaid(countText("preview.errors.added", carried.length))
    return true
  }
  const countText = (key: "preview.errors.count" | "preview.errors.file" | "preview.errors.added", count: number) =>
    language.t(count === 1 ? `${key}.one` : `${key}.other`, { count })

  // The count goes with the last error, so then the keyboard goes to the button beside it.
  const close = () => {
    const back = issues().length > 0 ? refs.errors : refs.pick
    setOpen(false)
    // The panel's own picker is beside it.
    const pick = props.tools?.parentElement?.querySelector<HTMLElement>("[data-pick]")
    if (back?.isConnected) return back.focus()
    pick?.focus()
  }

  return (
    <>
      <Show when={props.tools}>
        {(tools) => (
          <Portal mount={tools()} ref={(element) => element.classList.add("contents")}>
            <Show when={issues().length > 0 || open()}>
              <button
                ref={refs.errors}
                type="button"
                data-action="preview-errors"
                aria-expanded={open()}
                aria-label={countText("preview.errors.count", issues().length)}
                title={language.t(open() ? "preview.errors.hide" : "preview.errors.show")}
                class={`${BUTTON} flex h-7 items-center gap-1.5 px-2 text-[12px]`}
                onClick={() => setOpen((value) => !value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setOpen(false)
                }}
              >
                <span data-slot="preview-errors-dot" data-empty={issues().length === 0 || undefined} />
                <span data-slot="preview-errors-number">{issues().length > 99 ? "99+" : issues().length}</span>
                <span data-slot="preview-errors-word">
                  {language.t(issues().length === 1 ? "preview.errors.word.one" : "preview.errors.word.other")}
                </span>
              </button>
            </Show>
            <Show when={!props.picker}>
              <button
                ref={refs.pick}
                type="button"
                data-action="preview-pick"
                aria-label={language.t("command.preview.pickElement")}
                title={[language.t("command.preview.pickElement"), command.keybind(PICK_ID)]
                  .filter(Boolean)
                  .join(" · ")}
                disabled={!props.url}
                class={`${BUTTON} grid size-7 place-items-center`}
                onClick={() => toggle(true)}
              >
                <PickIcon />
              </button>
            </Show>
          </Portal>
        )}
      </Show>

      {/* Present before there is anything to say, so a screen reader announces the text when it comes. */}
      <div role="status" class="sr-only">
        {said()}
      </div>

      <Show when={picking() !== "off"}>
        <div data-component="preview-pick">
          <div
            data-slot="preview-pick-strip"
            data-refused={refused() || undefined}
            role="group"
            aria-label={language.t("command.preview.pickElement")}
          >
            <PickIcon />
            <span data-slot="preview-pick-hint" data-target={(!refused() && target() !== undefined) || undefined}>
              {language.t(
                refused()
                  ? "preview.pick.refused"
                  : picking() === "starting" && slow()
                    ? "preview.pick.starting"
                    : "preview.pick.hint",
              )}
            </span>
            <Show when={!refused() && !target()}>
              <span data-slot="preview-pick-keys">{language.t("preview.pick.keys")}</span>
            </Show>
            <Show when={!refused() && target()}>
              {(item) => (
                <span data-slot="preview-pick-target" data-secret={item().secret || undefined}>
                  <span data-slot="preview-pick-label">{item().label}</span>
                  <span data-slot="preview-pick-size">
                    {item().secret ? language.t("preview.pick.never") : `${item().width} × ${item().height}`}
                  </span>
                </span>
              )}
            </Show>
            <button type="button" data-action="preview-pick-stop" onClick={stop}>
              {language.t("preview.pick.stop")}
              <kbd aria-hidden="true">{language.t("common.key.esc")}</kbd>
            </button>
          </div>
        </div>
      </Show>

      <Show when={notice()}>
        <div data-component="preview-notice">
          <Icon name="warning" size="small" />
          <p>{notice()}</p>
          <button
            type="button"
            aria-label={language.t("common.dismiss")}
            title={language.t("common.dismiss")}
            onClick={() => setNotice("")}
          >
            <Icon name="close-small" size="small" />
          </button>
        </div>
      </Show>

      <Show when={open()}>
        <PreviewErrorList
          issues={issues()}
          page={props.url}
          added={added()}
          way={props.chat?.().way}
          onSend={(issue) => void send([issue])}
          onSendAll={() =>
            void send(issues()).then((done) => {
              if (!done) return
              setOpen(false)
              write()
            })
          }
          onClear={() => void props.api.previewInspect({ contextId: props.contextId, command: "clearIssues" })}
          onClose={close}
        />
      </Show>
    </>
  )
}

// As the buttons beside them in Preview's toolbar.
const BUTTON =
  "shrink-0 rounded-[8px] text-white/55 transition hover:bg-white/[0.07] hover:text-white disabled:pointer-events-none disabled:opacity-25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(147,116,236,0.55)]"

function PickIcon() {
  return (
    <svg viewBox="0 0 16 16" class="size-3.5 shrink-0" aria-hidden="true">
      <path
        d="M13.25 6.5V4.25a1.5 1.5 0 0 0-1.5-1.5h-7.5a1.5 1.5 0 0 0-1.5 1.5v7.5a1.5 1.5 0 0 0 1.5 1.5H6.5M7.75 7.75l2.1 5.5 1.05-2.35 2.35-1.05-5.5-2.1Z"
        fill="none"
        stroke="currentColor"
        stroke-width="1.25"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  )
}
