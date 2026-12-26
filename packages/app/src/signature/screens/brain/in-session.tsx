// Memory inside a session (the Brain board's tab=chat, U29B): under a reply what Vector used from memory, what it
// learned and the default it ran with; the ask before a file that shapes Vector's own instructions is changed; and
// the documents and long pasted text of the message box, with Remember. The rules and the engine calls are today's
// (features/memory, prompt-input/remember.ts, the permission dock's own answers); these only draw. Looks:
// in-session.css.

import { createMemo, createSignal, For, onMount, Show, type JSX } from "solid-js"
import type { PermissionRequest } from "@vectordevai/sdk/v2"
import type { AssistantMessage, MemoryEntry } from "@vectordevai/sdk/v2/client"
import { KnowledgeFooter } from "@vectordevai/session-ui/knowledge-footer"
import { ReplyFooter } from "@vectordevai/session-ui/message-part"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsPopover, VxsPopoverContent, VxsPopoverTrigger } from "@vectordevai/ui/signature/recipes/popover"
import { chipHint, chipLabel, documentKind, offer, PASTE_CHIP, PASTE_HINT } from "@/components/prompt-input/remember"
import { ERASE_SESSION, entryText } from "@/components/settings-v2/memory-model"
import type { ImageAttachmentPart } from "@/context/prompt"
import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"
import { showToast } from "@/utils/toast"
import { useChatSettings } from "@/features/chat-settings"
import { awaits, createLearned, outcome, type LearnedAction } from "@/features/memory/learned-chip"
import { giveFocus, SignatureAsk } from "../../composer/docks-session"
import { size } from "../../composer/box-rows"
import { useSignature } from "../../flag"
import { handFocus } from "../../frame/hand-focus"
import { DefaultChip } from "./default-chip"
import { typographic } from "./format"
import { Glyph } from "./glyph"

const EDITOR = ['[data-component="prompt-input"]']

// ---------- Under a reply ----------

/** Draws the turn's memory under its reply, in the new design only. */
export function registerSessionMemory() {
  ReplyFooter.register(SessionMemory)
}

function SessionMemory(props: { message: AssistantMessage }) {
  const signature = useSignature()
  return (
    <Show when={signature()}>
      <TurnMemory message={props.message} />
    </Show>
  )
}

function TurnMemory(props: { message: AssistantMessage }) {
  const sync = useSync()
  return (
    <div data-brain-session="turn">
      <KnowledgeFooter parts={sync().data.part?.[props.message.parentID] ?? []} />
      <div data-slot="chips">
        <LearnedChip message={props.message} />
        <DefaultChip message={props.message} />
      </div>
    </div>
  )
}

function LearnedChip(props: { message: AssistantMessage }) {
  const language = useLanguage()
  const learned = createLearned(() => props.message)
  const [open, setOpen] = createSignal(false)
  let surface: HTMLElement | undefined
  // A rejected entry is gone when the list is read again, perhaps before the answer to Reject is here. While the
  // popover is open its row stays and says so.
  const rejected = new Set<string>()
  const rows = createMemo<MemoryEntry[]>((before) => {
    const now = learned.items()
    if (!open() || (learned.notice() && !learned.failed())) return now
    const kept = before.flatMap((entry) => {
      const found = now.find((item) => item.id === entry.id)
      return found ?? (rejected.has(entry.id) ? entry : [])
    })
    return [...kept, ...now.filter((entry) => !kept.some((item) => item.id === entry.id))]
  }, [])
  const waiting = () => rows().filter((entry) => awaits(entry) && !outcome(entry, learned.done()[entry.id])).length
  // Erased, nothing is left to count: the chip keeps what it said until the popover that says so is closed.
  const count = createMemo<number>((last) => rows().length || last, 0)
  // One thing is said in full, as today; more are counted, and the dot says that some wait.
  const undone = () => {
    const [entry] = rows()
    return entry && (learned.done()[entry.id] === "undone" || entry.status === "archived") ? entry : undefined
  }
  const label = () =>
    rows().length === 1 && undone()
      ? language.t("vxs.brainSession.learned.undone", { text: typographic(entryText(undone()!)) })
      : learned.items().length === 1 && rows().length === 1
        ? typographic(learned.label())
        : language.t(count() === 1 ? "vxs.brainSession.learned.count.one" : "vxs.brainSession.learned.count.other", {
            count: count(),
          })
  // A button that was used up takes the focus with it: it goes to the popover, so Tab and Escape go on from there.
  const keep = () => {
    requestAnimationFrame(() => {
      const active = document.activeElement
      if (open() && (!active || active === document.body)) surface?.focus({ preventScroll: true })
    })
  }
  // Closed before the answer came, the popover cannot say that it failed.
  const act = (entry: MemoryEntry, action: LearnedAction) => {
    if (action === "reject") rejected.add(entry.id)
    return learned.act(entry, action).then(() => {
      keep()
      const done = learned.done()[entry.id]
      if (open() || (done !== "failed-approve" && done !== "failed-reject" && done !== "failed-undo")) return
      showToast({ title: language.t(FAILED[done]), variant: "error" })
    })
  }
  const erase = () =>
    learned.erase().then(() => {
      keep()
      if (open()) return
      showToast({ title: learned.notice(), variant: learned.failed() ? "error" : undefined })
    })
  // With everything erased or rejected the chip leaves with its popover, and takes the place the focus would go back to.
  const change = (next: boolean) => {
    if (next || learned.items().length > 0) return setOpen(next)
    handFocus(() => setOpen(false), EDITOR)
  }
  const ask = (state: "confirm" | undefined) => {
    learned.setErasing(state)
    keep()
  }

  return (
    <Show when={rows().length > 0 || (open() && (learned.notice() || learned.erasing()))}>
      <VxsPopover open={open()} onOpenChange={change} placement="top-start">
        <VxsPopoverTrigger
          type="button"
          data-brain-session="chip"
          title={rows().length === 1 ? label() : language.t("vxs.brainSession.learned.title")}
        >
          <VxsIcon name="brain" size={12} stroke={1.5} />
          <span data-slot="label">{label()}</span>
          <Show when={waiting()}>
            {(left) => (
              <span
                data-slot="waiting"
                role="img"
                aria-label={language.t(
                  left() === 1 ? "vxs.brainSession.learned.waiting.one" : "vxs.brainSession.learned.waiting.other",
                  { count: left() },
                )}
              />
            )}
          </Show>
        </VxsPopoverTrigger>
        <VxsPopoverContent
          ref={(element: HTMLElement) => (surface = element)}
          width={400}
          data-brain-session="learned"
          aria-label={language.t("vxs.brainSession.learned.dialog")}
        >
          <Show when={!learned.erasing() && rows().length > 0}>
            <ul>
              {/* By id: an entry read again is a new object, and its row must keep the focus. */}
              <For each={rows().map((entry) => entry.id)}>
                {(id) => (
                  <Show when={rows().find((entry) => entry.id === id)}>
                    {(entry) => (
                      <li>
                        <Learned
                          entry={entry()}
                          typed={learned.typed().has(id)}
                          done={learned.done()[id]}
                          act={act}
                          onLeave={() => setOpen(false)}
                        />
                      </li>
                    )}
                  </Show>
                )}
              </For>
            </ul>
          </Show>
          <div data-slot="erase" data-alone={learned.erasing() || rows().length === 0 ? "" : undefined}>
            <Show when={learned.notice()}>
              <p role="status">{learned.notice()}</p>
            </Show>
            <Show
              when={learned.erasing()}
              fallback={
                <Show when={rows().length > 0}>
                  <VxsButton kind="ghost" size={24} onClick={() => ask("confirm")}>
                    {ERASE_SESSION.action}
                  </VxsButton>
                </Show>
              }
            >
              <p>{typographic(ERASE_SESSION.confirm)}</p>
              <div data-slot="actions">
                <VxsButton kind="danger" size={24} disabled={learned.erasing() === "busy"} onClick={() => void erase()}>
                  {language.t("vxs.brainSession.learned.erase")}
                </VxsButton>
                <VxsButton
                  kind="ghost"
                  size={24}
                  disabled={learned.erasing() === "busy"}
                  onClick={() => ask(undefined)}
                >
                  {language.t("vxs.brainSession.learned.cancel")}
                </VxsButton>
              </div>
            </Show>
          </div>
        </VxsPopoverContent>
      </VxsPopover>
    </Show>
  )
}

const FAILED = {
  "failed-approve": "vxs.brainSession.learned.failed.approve",
  "failed-reject": "vxs.brainSession.learned.failed.reject",
  "failed-undo": "vxs.brainSession.learned.failed.undo",
} as const

/** One learned thing: what it is, where it came from, and what can be done to it. */
function Learned(props: {
  entry: MemoryEntry
  typed: boolean
  done: Parameters<typeof outcome>[1]
  act: (entry: MemoryEntry, action: LearnedAction) => Promise<void>
  onLeave: () => void
}) {
  const language = useLanguage()
  const settings = useChatSettings()
  const said = () => outcome(props.entry, props.done)
  const from = () =>
    [
      language.t(props.typed ? "vxs.brainSession.learned.typed" : "vxs.brainSession.learned.plan"),
      ...(props.entry.scope === "personal" ? [language.t("vxs.brainSession.learned.personal")] : []),
    ].join(" · ")
  const undo = () => (
    <Show when={props.entry.status === "active"}>
      <VxsButton kind="ghost" size={24} onClick={() => void props.act(props.entry, "undo")}>
        <Glyph name="undo" />
        {language.t(
          props.done === "failed-undo" ? "vxs.brainSession.learned.undo.again" : "vxs.brainSession.learned.undo",
        )}
      </VxsButton>
    </Show>
  )
  return (
    <Show
      when={props.entry.skill}
      fallback={
        <>
          <p data-slot="text">{typographic(entryText(props.entry))}</p>
          <p>{from()}</p>
          <Show when={!said()} fallback={<Said text={said()!} />}>
            <div data-slot="actions">
              <Show when={awaits(props.entry)} fallback={undo()}>
                <VxsButton kind="ghost" size={24} onClick={() => void props.act(props.entry, "approve")}>
                  <Glyph name="check" />
                  {language.t("vxs.brainSession.learned.approve")}
                </VxsButton>
                <VxsButton kind="ghost" size={24} onClick={() => void props.act(props.entry, "reject")}>
                  {language.t("vxs.brainSession.learned.reject")}
                </VxsButton>
              </Show>
            </div>
            <Show when={props.done === "failed-approve" || props.done === "failed-reject"}>
              <p role="alert" data-slot="failed">
                {language.t(FAILED[props.done === "failed-approve" ? "failed-approve" : "failed-reject"])}
              </p>
            </Show>
          </Show>
        </>
      }
    >
      {(skill) => (
        <>
          <p data-slot="text" title={typographic(skill().description)}>
            {language.t(
              awaits(props.entry) ? "vxs.brainSession.learned.skill.draft" : "vxs.brainSession.learned.skill.active",
            )}{" "}
            <code>{skill().name}</code>
          </p>
          <p>{language.t("vxs.brainSession.learned.skill.about")}</p>
          <Show when={said()}>{(text) => <Said text={text()} />}</Show>
          <div data-slot="actions">
            {/* A draft is read before it is approved, so its answer is given on the page that shows all of it. */}
            <VxsButton
              kind="ghost"
              size={24}
              data-tone="link"
              onClick={() => {
                props.onLeave()
                settings("memory", { rest: "memory/skills" })
              }}
            >
              {language.t(
                awaits(props.entry) ? "vxs.brainSession.learned.skill.review" : "vxs.brainSession.learned.skill.open",
              )}
              <VxsIcon name="chevron-right" size={12} />
            </VxsButton>
            <Show when={!said()}>{undo()}</Show>
          </div>
        </>
      )}
    </Show>
  )
}

function Said(props: { text: string }) {
  return (
    <p role="status" data-slot="said">
      {props.text}
    </p>
  )
}

// ---------- The ask before a file that shapes Vector's instructions is changed ----------

export function SignaturePromptSourceAsk(props: {
  request: PermissionRequest
  responding: boolean
  onDecide: (response: "once" | "always" | "reject") => void | Promise<boolean>
}) {
  const language = useLanguage()
  let root!: HTMLElement
  onMount(() => giveFocus(root.querySelector("button")))
  return (
    <SignatureAsk kind="permission">
      <section
        ref={root}
        data-vxs-composer="permission"
        data-vxs-dock=""
        data-brain-session="ask"
        aria-label={language.t("notification.permission.title")}
      >
        <div data-slot="head">
          <VxsIcon name="warning" size={16} />
          <span data-slot="title">{language.t("notification.permission.title")}</span>
        </div>
        <p data-slot="files">
          {language.t(props.request.patterns.length === 1 ? "vxs.brainSession.ask.one" : "vxs.brainSession.ask.other")}
          <For each={props.request.patterns}>
            {(file) => (
              <>
                {" "}
                <code>{file}</code>
              </>
            )}
          </For>
        </p>
        <p data-slot="hint">{language.t("vxs.brainSession.ask.always")}</p>
        <div data-slot="actions">
          <VxsButton kind="ghost" disabled={props.responding} onClick={() => void props.onDecide("reject")}>
            {language.t("ui.permission.deny")}
          </VxsButton>
          <VxsButton kind="primary" disabled={props.responding} onClick={() => void props.onDecide("once")}>
            {language.t("ui.permission.allowOnce")}
          </VxsButton>
        </div>
      </section>
    </SignatureAsk>
  )
}

// ---------- The message box: documents and long pasted text ----------

/**
 * The attached documents and long pasted prose, one chip each with its Remember. An office file always goes through
 * memory, a document too large to send whole is offered it instead, as in today's box (prompt-input/remember.ts).
 */
export function SignatureDocuments(props: {
  attachments: ImageAttachmentPart[]
  onMode: (id: string, mode: ImageAttachmentPart["remember"]) => void
  onRemove: (id: string) => void
  paste?: { name: string; lines: number; busy: boolean; kept?: boolean }
  onPasteKeep: () => void
  onPasteDismiss: () => void
}) {
  const language = useLanguage()
  // By id: a choice makes a new attachment object, and the chip under the focus must not be drawn anew for it.
  const ids = createMemo(() => props.attachments.flatMap((item) => (documentKind(item) ? [item.id] : [])))
  return (
    <Show when={ids().length > 0 || props.paste}>
      <div data-brain-session="documents" data-slot="attachments">
        <For each={ids()}>
          {(id) => (
            <Show when={props.attachments.find((item) => item.id === id)}>
              {(attachment) => (
                <DocumentChip
                  attachment={attachment()}
                  onMode={(mode) => props.onMode(id, mode)}
                  onRemove={() => handFocus(() => props.onRemove(id), EDITOR)}
                />
              )}
            </Show>
          )}
        </For>
        <Show when={props.paste}>
          {(paste) => (
            <span data-slot="document" title={paste().name}>
              <svg {...STROKE} width="14" height="14" stroke-width="1.75">
                <path d="M5 6.5h14M5 10.5h14M5 14.5h14M5 18.5h8" />
              </svg>
              <span data-slot="name">{paste().name}</span>
              <span data-slot="about">
                {language.t(
                  paste().lines === 1 ? "vxs.brainSession.paste.lines.one" : "vxs.brainSession.paste.lines.other",
                  { count: paste().lines },
                )}
              </span>
              <Show
                when={!paste().kept}
                fallback={
                  <span data-slot="remember" data-on="" role="status">
                    <svg {...STROKE} width="10" height="10" stroke-width="2.5">
                      <path d="M5.5 12.5l4 4 9-9" />
                    </svg>
                    <span>{chipLabel("keep")}</span>
                  </span>
                }
              >
                <button
                  type="button"
                  data-slot="remember"
                  data-action="prompt-remember-paste"
                  title={typographic(PASTE_HINT)}
                  disabled={paste().busy}
                  // Let go at once: saving takes a while, and the offer leaves only then, with the button in it.
                  onClick={(event) =>
                    handFocus(() => {
                      event.currentTarget.blur()
                      props.onPasteKeep()
                    }, EDITOR)
                  }
                >
                  <Plus />
                  <span>{PASTE_CHIP}</span>
                </button>
              </Show>
              <Cross
                label={language.t("vxs.brainSession.paste.dismiss")}
                title={language.t("vxs.brainSession.paste.dismiss")}
                action="prompt-remember-paste-dismiss"
                onClick={() => handFocus(props.onPasteDismiss, EDITOR)}
              />
            </span>
          )}
        </Show>
      </div>
    </Show>
  )
}

function DocumentChip(props: {
  attachment: ImageAttachmentPart
  onMode: (mode: ImageAttachmentPart["remember"]) => void
  onRemove: () => void
}) {
  const language = useLanguage()
  const choice = createMemo(() =>
    offer({ ...props.attachment, bytes: props.attachment.bytes ?? 0 }, props.attachment.probe),
  )
  const office = () => choice().type === "office"
  const mode = () => (office() || props.attachment.remember === "instead" ? "instead" : keep())
  const keep = () => (props.attachment.remember === "keep" ? ("keep" as const) : undefined)
  // A document too large to send whole is offered memory in its place until the person chooses.
  const suggested = () => {
    const value = choice()
    return value.type === "suggest" && props.attachment.remember === undefined ? value.message : undefined
  }
  const note = () => {
    const value = choice()
    return value.type === "office" ? value.message : undefined
  }
  const about = () => {
    const pages = props.attachment.probe?.pages
    if (pages)
      return language.t(pages === 1 ? "vxs.brainSession.document.pages.one" : "vxs.brainSession.document.pages.other", {
        count: pages.toLocaleString("en-US"),
      })
    return props.attachment.bytes === undefined ? undefined : size(props.attachment.bytes)
  }
  // Two documents have the same switches: each says which one it is for.
  const named = (action: string) =>
    language.t("vxs.brainSession.document.for", { action, name: props.attachment.filename })
  const pill = (): JSX.Element => (
    <>
      <Show when={mode()} fallback={<Plus />}>
        <svg {...STROKE} width="10" height="10" stroke-width="2.5">
          <path d="M5.5 12.5l4 4 9-9" />
        </svg>
      </Show>
      <span>{chipLabel(mode())}</span>
    </>
  )
  return (
    <>
      <span data-slot="document" title={props.attachment.filename}>
        <VxsIcon name="file" size={14} />
        <span data-slot="name">{props.attachment.filename}</span>
        <Show when={about()}>{(text) => <span data-slot="about">{text()}</span>}</Show>
        <Show when={!suggested()}>
          <Show
            when={!office()}
            fallback={
              // Models cannot read an office file, so there is nothing to switch: Remove takes it off the message.
              <span
                data-slot="remember"
                data-on=""
                data-action="prompt-remember"
                title={typographic(chipHint("instead"))}
              >
                {pill()}
              </span>
            }
          >
            <button
              type="button"
              data-slot="remember"
              data-on={mode() ? "" : undefined}
              data-action="prompt-remember"
              aria-pressed={!!mode()}
              aria-label={named(chipLabel(mode()))}
              title={typographic(chipHint(mode()))}
              onClick={() => props.onMode(mode() ? undefined : "keep")}
            >
              {pill()}
            </button>
          </Show>
        </Show>
        <Cross
          label={language.t("vxs.composer.attachment.remove", { name: props.attachment.filename })}
          title={language.t("vxs.composer.attachment.removeTip")}
          onClick={props.onRemove}
        />
      </span>
      <Show when={note()}>{(text) => <span data-slot="note">{typographic(text())}</span>}</Show>
      <Show when={suggested()}>
        {(text) => (
          <span data-slot="suggest">
            <span role="status">{typographic(text())}</span>
            <VxsButton
              size={24}
              data-action="prompt-remember-instead"
              aria-label={named(language.t("vxs.brainSession.document.instead"))}
              onClick={() => handFocus(() => props.onMode("instead"), EDITOR)}
            >
              {language.t("vxs.brainSession.document.instead")}
            </VxsButton>
            <VxsButton
              kind="ghost"
              size={24}
              data-action="prompt-remember-send"
              aria-label={named(language.t("vxs.brainSession.document.send"))}
              onClick={() => handFocus(() => props.onMode("send"), EDITOR)}
            >
              {language.t("vxs.brainSession.document.send")}
            </VxsButton>
          </span>
        )}
      </Show>
    </>
  )
}

const STROKE = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": "true",
} as const

function Plus() {
  return (
    <svg {...STROKE} width="10" height="10" stroke-width="2.5">
      <path d="M12 5.5v13M5.5 12h13" />
    </svg>
  )
}

function Cross(props: { label: string; title: string; action?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      data-slot="cross"
      data-action={props.action}
      aria-label={props.label}
      title={props.title}
      onClick={props.onClick}
    >
      <svg {...STROKE} width="10" height="10" stroke-width="2.25">
        <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
      </svg>
    </button>
  )
}
