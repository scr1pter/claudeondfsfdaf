// Vector Local's session popover in the Signature look (Models board, view=sent; U24B): what this session sent, over the
// message box's left edge. The board opens it from the host button under the box; until that button carries the lock it
// opens from today's pill in the box (features/local/status-pill.tsx), which keeps the open state and the dialogs.

import { Popover } from "@kobalte/core/popover"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsPopover, VxsPopoverContent } from "@vectordevai/ui/signature/recipes/popover"
import type { LocalStatus } from "@vectordevai/sdk/v2/client"
import { createSignal, For, Show, Suspense } from "solid-js"
import { useLanguage } from "@/context/language"
import { createEgressSummary } from "@/features/local/egress-summary"
import { COVERS_TITLE, LOCKED, LOG_TITLE, pillText, pillTitle, popoverLines } from "@/features/local/local-model"
import type { LocalStatusReader } from "@/features/local/use-local"
import { NoticeGlyph } from "./glyphs"

const WIDTH = 320
/** Under this many pixels above the message box the popover looks for room below it. */
const ROOM = 280

type SentProps = {
  reader: LocalStatusReader
  status: LocalStatus
  sessionID?: string
  /** Opens the network log, what Vector Local covers or its settings, once the popover has gone. */
  onOpen: (view: "log" | "covers" | "settings") => void
}

export function SignatureSent(props: SentProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const language = useLanguage()
  // Kobalte places a popover on whole pixels; the message box can start between two, and the popover's edge follows it.
  const [nudge, setNudge] = createSignal(0)
  const [below, setBelow] = createSignal(false)
  // A dialog opened before the popover has left the page would lose the focus to its closing.
  const after: { open?: () => void } = {}
  return (
    <VxsPopover
      open={props.open}
      onOpenChange={props.onOpenChange}
      placement={below() ? "bottom-start" : "top-start"}
      gutter={8}
      flip={false}
      overflowPadding={8}
      getAnchorRect={(anchor) => {
        const box = (anchor?.closest('[data-vxs-composer="box"]') ?? anchor)?.getBoundingClientRect()
        if (!box) return undefined
        setNudge(box.left - Math.round(box.left))
        setBelow(box.top < ROOM && window.innerHeight - box.bottom > box.top)
        return box
      }}
    >
      <Popover.Trigger
        type="button"
        data-component="vxs-chip"
        data-kind="blend"
        data-action="prompt-local-pill"
        data-locked={props.status.policy.lock ? "" : undefined}
        title={pillTitle(props.status.policy)}
        aria-label={pillTitle(props.status.policy)}
      >
        <Show when={props.status.policy.lock}>
          <span data-slot="glyph" aria-hidden="true">
            <VxsIcon name="lock" size={14} />
          </span>
        </Show>
        <span data-slot="label">{pillText(props.status.policy, props.reader.remote())}</span>
        <Show when={props.status.held}>
          <span data-slot="local-pill-dot" role="img" aria-label={language.t("vxs.sent.held.dot")} />
        </Show>
      </Popover.Trigger>
      <VxsPopoverContent
        data-vxs-models="sent"
        data-component="local-popover"
        width={WIDTH}
        aria-label={language.t(props.sessionID ? "vxs.sent.aria" : "vxs.sent.aria.all")}
        style={{ "margin-left": `${nudge()}px` }}
        onOpenAutoFocus={(event: Event) => {
          // The popover itself takes the focus, not its first link: Enter held on the pill would press that at once.
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={() => {
          const open = after.open
          after.open = undefined
          if (open) requestAnimationFrame(open)
        }}
      >
        <Sent
          {...props}
          onOpen={(view) => {
            after.open = () => props.onOpen(view)
            props.onOpenChange(false)
          }}
        />
      </VxsPopoverContent>
    </VxsPopover>
  )
}

// Reads the counters while it is on the page, so only while the popover is open.
function Sent(props: SentProps) {
  const language = useLanguage()
  const summary = createEgressSummary(props)
  return (
    <>
      <div data-slot="head">
        <div data-slot="title">
          <span data-slot="glyph" aria-hidden="true">
            <VxsIcon name="lock" size={14} />
          </span>
          <strong>{pillText(props.status.policy, props.reader.remote())}</strong>
        </div>
        <div data-slot="about">{language.t(props.sessionID ? "vxs.sent.about" : "vxs.sent.about.all")}</div>
        <Show when={props.status.policy.lock}>
          <div data-slot="about">{LOCKED}</div>
        </Show>
      </div>
      {/* A boundary of its own: the first read would otherwise take the whole session page away until it is back. */}
      <Suspense fallback={<p data-slot="none">{language.t("vxs.sent.reading")}</p>}>
        <Show when={summary.latest} fallback={<p data-slot="none">{language.t("vxs.sent.none")}</p>}>
          {(counters) => (
            <ul data-slot="lines" aria-label={language.t(props.sessionID ? "vxs.sent.list" : "vxs.sent.list.all")}>
              <For each={popoverLines(counters(), { policy: props.status.policy, sources: props.status.sources })}>
                {(line) => <li data-line={line.id}>{line.text}</li>}
              </For>
            </ul>
          )}
        </Show>
      </Suspense>
      <Show when={props.status.held}>
        {(held) => (
          <p data-slot="held">
            <span data-slot="mark" aria-hidden="true">
              <NoticeGlyph />
            </span>
            <span>{language.t("vxs.sent.held", { changes: held().changes.join(", ") })}</span>
          </p>
        )}
      </Show>
      <div data-slot="links">
        <button
          type="button"
          data-action="local-open-log"
          title={language.t(props.sessionID ? "vxs.sent.log.title" : "vxs.sent.log.title.all")}
          onClick={() => props.onOpen("log")}
        >
          {LOG_TITLE}
        </button>
        <button type="button" title={language.t("vxs.sent.covers.title")} onClick={() => props.onOpen("covers")}>
          {COVERS_TITLE}
        </button>
        <button type="button" title={language.t("vxs.sent.settings.title")} onClick={() => props.onOpen("settings")}>
          {language.t("vxs.sent.settings")}
        </button>
      </div>
    </>
  )
}
