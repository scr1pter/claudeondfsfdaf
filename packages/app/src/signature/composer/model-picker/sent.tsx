// Vector Local's session popover in the Signature look (Models board, view=sent; U24B): what this session sent, over the
// message box's left edge. The place button under the box opens it: it carries a lock while Vector Local is on
// (composer/where-chips.tsx). Where that button is not drawn (the chat card over the Browser's full view), today's pill in
// the box does. features/local/status-pill.tsx keeps the open state and the dialogs.

import { Popover } from "@kobalte/core/popover"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsPopover, VxsPopoverContent } from "@vectordevai/ui/signature/recipes/popover"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import type { LocalStatus } from "@vectordevai/sdk/v2/client"
import { createSignal, For, Show, Suspense, type JSX } from "solid-js"
import { useLanguage } from "@/context/language"
import { createEgressSummary } from "@/features/local/egress-summary"
import {
  COVERS_TITLE,
  LOCKED,
  LOG_TITLE,
  pillText,
  pillTitle,
  popoverLines,
  WEB_ACCESS,
} from "@/features/local/local-model"
import type { LocalStatusReader } from "@/features/local/use-local"
import type { CloudPlace } from "../cloud-place"
import { NoticeGlyph } from "./glyphs"

const WIDTH = 320
/** Under this many pixels above the message box the popover looks for room below it. */
const ROOM = 280

/** Where the composer runs, for the button that shows it. */
export type SentPlace = {
  /** "This Mac"; "Cloud computer" while a draft is meant for it. */
  label: string
  /** This computer, also while the cloud one is chosen. */
  here: string
  glyph: JSX.Element
  /** Left out where the cloud computer is not offered. */
  cloud?: CloudPlace
}

type SentProps = {
  reader: LocalStatusReader
  status: LocalStatus
  sessionID?: string
  /** The place button opens it; without it, the pill does. */
  place?: SentPlace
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
  const leave = (open: () => void) => {
    after.open = open
    props.onOpenChange(false)
  }
  const web = () => {
    const policy = props.status.policy
    return WEB_ACCESS.find((item) => item.id === (policy.pending ? "none" : policy.web))?.pill
  }
  const local = () => (web() ? language.t("vxs.sent.place.web", { web: web()! }) : language.t("vxs.sent.place.local"))
  const held = () =>
    props.status.held && <span data-slot="local-pill-dot" role="img" aria-label={language.t("vxs.sent.held.dot")} />
  return (
    <VxsPopover
      open={props.open}
      onOpenChange={props.onOpenChange}
      placement={below() ? "bottom-start" : "top-start"}
      gutter={8}
      flip={false}
      overflowPadding={8}
      getAnchorRect={(anchor) => {
        const composer = anchor?.closest('[data-component="vxs-chip-row"]')?.parentElement
        const box = (
          composer?.querySelector('[data-vxs-composer="box"]') ??
          anchor?.closest('[data-vxs-composer="box"]') ??
          anchor
        )?.getBoundingClientRect()
        if (!box) return undefined
        setNudge(box.left - Math.round(box.left))
        setBelow(box.top < ROOM && window.innerHeight - box.bottom > box.top)
        return box
      }}
    >
      <Show
        when={props.place}
        fallback={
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
            {held()}
          </Popover.Trigger>
        }
      >
        {(place) => (
          <VxsTooltip
            label={language.t("vxs.sent.place.title", { place: place().label, local: local() })}
            placement="top"
          >
            <Popover.Trigger
              type="button"
              data-component="vxs-chip"
              data-kind="blend"
              data-chip="host"
              data-action="prompt-local-pill"
              data-locked={props.status.policy.lock ? "" : undefined}
              aria-label={[
                language.t(props.sessionID ? "vxs.sent.place.aria" : "vxs.sent.place.aria.all", {
                  place: place().label,
                  local: local(),
                }),
                ...(props.status.held ? [language.t("vxs.sent.held.dot")] : []),
              ].join(". ")}
            >
              {place().glyph}
              {/* The lock glyph with a heavier line, so it reads at 8 px. */}
              <span data-slot="lock" aria-hidden="true">
                <svg width="8" height="8" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M5 7V5.2a3 3 0 0 1 6 0V7M4.2 7h7.6v6H4.2z" />
                </svg>
              </span>
              {held()}
            </Popover.Trigger>
          </VxsTooltip>
        )}
      </Show>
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
        <Sent {...props} onOpen={(view) => leave(() => props.onOpen(view))} />
        <Show when={props.place}>{(place) => <RunOn place={place()} leave={leave} />}</Show>
      </VxsPopoverContent>
    </VxsPopover>
  )
}

// The place button's own menu, for as long as it has a choice: the cloud computer where Vector Local lets work go there,
// and the way back from a draft that is meant for it.
function RunOn(props: { place: SentPlace; leave: (then: () => void) => void }) {
  const language = useLanguage()
  const cloud = () => {
    const cloud = props.place.cloud
    return cloud?.shown() && (!cloud.blocked() || cloud.chosen()) ? cloud : undefined
  }
  const Row = (row: { label: string; checked: boolean; disabled?: boolean; pick: () => void }) => (
    <button
      type="button"
      data-focus-ring="inset"
      aria-pressed={row.checked}
      disabled={row.disabled}
      onClick={() => props.leave(row.pick)}
    >
      <span>{row.label}</span>
      <Show when={row.checked}>
        <VxsIcon name="check" size={14} />
      </Show>
    </button>
  )
  return (
    <Show when={cloud()}>
      {(cloud) => (
        <div data-slot="run-on" role="group" aria-label={language.t("vxs.composer.host.heading")}>
          <div data-slot="caption" aria-hidden="true">
            {language.t("vxs.composer.host.heading")}
          </div>
          <Row label={props.place.here} checked={!cloud().chosen()} pick={() => cloud().choose(false)} />
          <Row
            label={language.t("vxs.composer.host.cloud")}
            checked={cloud().chosen()}
            disabled={!!cloud().blocked()}
            pick={() => cloud().choose(true)}
          />
          <Show when={cloud().blocked()}>{(note) => <p data-slot="about">{note()}</p>}</Show>
        </div>
      )}
    </Show>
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
