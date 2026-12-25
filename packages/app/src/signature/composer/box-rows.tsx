// What the Signature composer box holds besides the editor and its buttons (FRAME 7.3, BLEND 4.3): the chips of file
// comments and the tiles of attached files above the editor, the Deep research chips under it, and the overlay while
// something is dragged over the box. The state stays in components/prompt-input.tsx; these only draw. Their look is in
// docks.css.

import { type ComponentProps, createMemo, For, Match, Show, Switch } from "solid-js"
import { getFilename, getFilenameTruncated } from "@vectordevai/core/util/path"
import type { Research } from "@vectordevai/schema/research"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuHeading,
  VxsMenuRadioGroup,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import type { ContextItem, ImageAttachmentPart } from "@/context/prompt"
import { useLanguage } from "@/context/language"
import { PreviewChips } from "@/features/preview-inspect/preview-chips"
import { isPreviewAttachment } from "@/features/preview-inspect/preview-inspect-model"
import { DEPTHS, SCOPES, scopeLabel, type Depth } from "@/features/research/research-model"
import { TerminalFailureChips } from "@/features/terminal-failure/terminal-failure-chips"
import { isFailureAttachment } from "@/features/terminal-failure/terminal-failure-model"
import { oneClick } from "@/utils/one-press"
import { ErrorGlyph, LogGlyph, TargetGlyph } from "../screens/browser/inspect/glyphs"
import { readReport, splitAttachments, type Chip } from "../screens/browser/inspect/report"
import { chipRemoved } from "../screens/browser/inspect/store"
import { PlanChip } from "../screens/plan/plan-chip"
import { ChipMenuRadioItem } from "./chip-menu"

// The board's small cross (the tile's and the chip's Remove).
const CROSS = "M6.5 6.5l11 11M17.5 6.5l-11 11"

export const size = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * What is attached to the message: a failed terminal command or page errors as the chip that opens what will be sent
 * (today's own), what Inspect picked or read as its own chip, and every other file as a tile.
 */
export function SignatureAttachments(props: ComponentProps<typeof FileTiles>) {
  const errors = createMemo(() =>
    props.attachments.filter((attachment) => isPreviewAttachment(attachment) && !readReport(attachment)),
  )
  const files = createMemo(() =>
    props.attachments.filter((attachment) => !isFailureAttachment(attachment) && !errors().includes(attachment)),
  )
  return (
    <>
      <TerminalFailureChips attachments={props.attachments} onRemove={props.onRemove} />
      <PreviewChips attachments={errors()} onRemove={props.onRemove} />
      <FileTiles attachments={files()} onOpen={props.onOpen} onRemove={props.onRemove} />
    </>
  )
}

/** Whether exactly one of the message's files is a chip of Inspect (SignatureComposerBox `loneChip`). */
export const hasLoneChip = (attachments: ImageAttachmentPart[]) => splitAttachments(attachments).chips.length === 1

/**
 * What Inspect attached, a chip each, and the other files, one 48 px tile each: the picture (or a file mark), its name
 * along the bottom, and Remove.
 */
function FileTiles(props: {
  attachments: ImageAttachmentPart[]
  /** Open a picture at full size. */
  onOpen: (attachment: ImageAttachmentPart) => void
  onRemove: (id: string) => void
}) {
  const language = useLanguage()
  const files = createMemo(() => splitAttachments(props.attachments))
  return (
    <>
      <Show when={files().chips.length > 0}>
        <div data-slot="picks">
          {/* By the files, which stay the same objects while the message is typed. */}
          <For each={files().chips.map((chip) => chip.part)}>
            {(part) => (
              <Show when={files().chips.find((chip) => chip.part === part)}>
                {(chip) => <PickChip chip={chip()} onOpen={props.onOpen} onRemove={props.onRemove} />}
              </Show>
            )}
          </For>
        </div>
      </Show>
      <Show when={files().others.length > 0}>
        <div data-slot="attachments">
          <For each={files().others}>
            {(attachment) => {
              const picture = attachment.mime.startsWith("image/")
              return (
                <div
                  data-slot="tile"
                  title={
                    attachment.bytes === undefined
                      ? attachment.filename
                      : language.t("vxs.composer.attachment.title", {
                          name: attachment.filename,
                          size: size(attachment.bytes),
                        })
                  }
                >
                  <Show
                    when={picture}
                    fallback={
                      <div data-slot="picture" role="img" aria-label={attachment.filename}>
                        <VxsIcon name="file" size={16} />
                        <span data-slot="name">{attachment.filename}</span>
                      </div>
                    }
                  >
                    <button
                      type="button"
                      data-slot="picture"
                      aria-label={language.t("vxs.composer.attachment.open", { name: attachment.filename })}
                      onClick={() => props.onOpen(attachment)}
                    >
                      <img src={attachment.dataUrl} alt="" draggable={false} />
                      <span data-slot="name">{attachment.filename}</span>
                    </button>
                  </Show>
                  <button
                    type="button"
                    data-slot="remove"
                    aria-label={language.t("vxs.composer.attachment.remove", { name: attachment.filename })}
                    title={language.t("vxs.composer.attachment.removeTip")}
                    onClick={oneClick(() => props.onRemove(attachment.id))}
                  >
                    <svg
                      width="10"
                      height="10"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2.5"
                      stroke-linecap="round"
                      aria-hidden="true"
                    >
                      <path d={CROSS} />
                    </svg>
                  </button>
                </div>
              )
            }}
          </For>
        </div>
      </Show>
    </>
  )
}

/** What Inspect sent to the message: a picked element or area with its number and picture, or a row of the logs. */
function PickChip(props: { chip: Chip; onOpen(picture: ImageAttachmentPart): void; onRemove(id: string): void }) {
  const language = useLanguage()
  const label = () => props.chip.report.label
  return (
    <span
      data-slot="pick"
      data-picked={props.chip.number === undefined ? undefined : ""}
      data-bad={props.chip.report.bad ? "" : undefined}
      title={props.chip.report.note || label()}
    >
      <Show when={props.chip.number}>
        <span aria-hidden="true" data-slot="number">
          {props.chip.number}
        </span>
      </Show>
      <span data-slot="mark">
        <Switch fallback={<LogGlyph />}>
          <Match when={props.chip.number !== undefined}>
            <TargetGlyph />
          </Match>
          <Match when={props.chip.report.bad}>
            <ErrorGlyph />
          </Match>
        </Switch>
      </span>
      <span data-slot="label">{label()}</span>
      <Show when={props.chip.picture}>
        {(picture) => (
          <button
            type="button"
            data-slot="thumb"
            aria-label={language.t("vxs.inspect.chip.open", { label: label() })}
            title={language.t("vxs.inspect.chip.openTip")}
            onClick={() => props.onOpen(picture())}
          >
            <img src={picture().dataUrl} alt="" draggable={false} />
          </button>
        )}
      </Show>
      <button
        type="button"
        data-slot="drop-pick"
        aria-label={
          props.chip.number === undefined
            ? language.t("vxs.inspect.chip.remove", { label: label() })
            : language.t("vxs.inspect.chip.removePick", { n: props.chip.number, label: label() })
        }
        title={language.t("vxs.inspect.chip.removeTip")}
        onClick={oneClick(() => {
          const picture = props.chip.picture
          chipRemoved(props.chip.part.id)
          props.onRemove(props.chip.part.id)
          if (picture) props.onRemove(picture.id)
        })}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d={CROSS} />
        </svg>
      </button>
    </span>
  )
}

type ContextChip = ContextItem & { key: string }

/**
 * The comments sent with the message: the file and its lines, the comment under it, and Remove. Those on the plan come
 * in the order of its steps.
 */
export function SignatureContextChips(props: {
  items: ContextChip[]
  /** The comment open in the review or the file view. */
  active: (item: ContextChip) => boolean
  onOpen: (item: ContextChip) => void
  onRemove: (item: ContextChip) => void
}) {
  const language = useLanguage()
  return (
    <Show when={props.items.length > 0}>
      <div data-slot="context">
        <For each={props.items.toSorted((a, b) => (a.plan?.number ?? 0) - (b.plan?.number ?? 0))}>
          {(item) => {
            const label = () => (
              <>
                <VxsIcon name="file" size={14} />
                <span data-slot="name" title={getFilename(item.path)}>
                  {getFilenameTruncated(item.path, 14)}
                </span>
                <Show when={item.selection}>
                  {(selection) => (
                    <span data-slot="range">
                      {selection().startLine === selection().endLine
                        ? `:${selection().startLine}`
                        : `:${selection().startLine}-${selection().endLine}`}
                    </span>
                  )}
                </Show>
              </>
            )
            return (
              <Show when={!item.plan} fallback={<PlanChip item={item} onRemove={() => props.onRemove(item)} />}>
                <div
                  data-slot="chip"
                  data-active={props.active(item) ? "" : undefined}
                  data-comment={item.commentID ? "" : undefined}
                  title={item.path}
                  onClick={() => props.onOpen(item)}
                >
                  <div data-slot="file">
                    {/* A press goes up to the chip, which opens from anywhere on it. Only a comment has a place to go to. */}
                    <Show when={item.commentID} fallback={<span data-slot="open">{label()}</span>}>
                      <button
                        type="button"
                        data-slot="open"
                        aria-label={language.t("vxs.composer.context.open", { name: getFilename(item.path) })}
                      >
                        {label()}
                      </button>
                    </Show>
                    <button
                      type="button"
                      data-slot="remove"
                      aria-label={language.t("prompt.context.removeFile")}
                      onClick={(event) => {
                        event.stopPropagation()
                        oneClick(() => props.onRemove(item))(event)
                      }}
                    >
                      <svg
                        width="10"
                        height="10"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2.5"
                        stroke-linecap="round"
                        aria-hidden="true"
                      >
                        <path d={CROSS} />
                      </svg>
                    </button>
                  </div>
                  <Show when={item.comment}>{(comment) => <div data-slot="comment">{comment()}</div>}</Show>
                </div>
              </Show>
            )
          }}
        </For>
      </div>
    </Show>
  )
}

/** Deep research's chips: how deep, where Vector looks, and what stops the run. */
export function SignatureResearchChips(props: {
  depth: Depth
  scope: Research.Scope
  /** What stops the run, as the cap chip says it. */
  cap: string
  onDepth: (depth: Depth) => void
  onScope: (scope: Research.Scope) => void
}) {
  const language = useLanguage()
  const depth = () => DEPTHS.find((item) => item.value === props.depth)?.label ?? DEPTHS[0]!.label
  return (
    <div data-slot="pills" role="group" aria-label={language.t("vxs.composer.research.group")}>
      <VxsMenu placement="top-start" modal={false}>
        <VxsTooltip label={language.t("vxs.composer.research.depthTip")} placement="top">
          <VxsMenuTrigger
            type="button"
            data-slot="pill"
            aria-label={`${language.t("vxs.composer.research.depth")}: ${depth()}`}
          >
            <span data-slot="name">{language.t("vxs.composer.research.depth")}</span>
            {depth()}
            <VxsIcon name="chevron-down" size={12} />
          </VxsMenuTrigger>
        </VxsTooltip>
        <VxsMenuContent data-vxs-composer="research" width={268} label={language.t("vxs.composer.research.depthTip")}>
          <VxsMenuRadioGroup value={props.depth} onChange={(value) => props.onDepth(value as Depth)}>
            <VxsMenuHeading data-row="described">{language.t("vxs.composer.research.depth")}</VxsMenuHeading>
            <For each={DEPTHS}>
              {(option) => (
                <ChipMenuRadioItem value={option.value} data-row="described">
                  <span data-slot="name">{option.label}</span>
                  <span data-slot="about">{option.description}</span>
                </ChipMenuRadioItem>
              )}
            </For>
          </VxsMenuRadioGroup>
        </VxsMenuContent>
      </VxsMenu>
      <VxsMenu placement="top-start" modal={false}>
        <VxsTooltip label={language.t("vxs.composer.research.sourcesTip")} placement="top">
          <VxsMenuTrigger
            type="button"
            data-slot="pill"
            aria-label={`${language.t("vxs.composer.research.sources")}: ${scopeLabel(props.scope)}`}
          >
            <span data-slot="name">{language.t("vxs.composer.research.sources")}</span>
            {scopeLabel(props.scope)}
            <VxsIcon name="chevron-down" size={12} />
          </VxsMenuTrigger>
        </VxsTooltip>
        <VxsMenuContent data-vxs-composer="research" width={220} label={language.t("vxs.composer.research.sourcesTip")}>
          <VxsMenuRadioGroup value={props.scope} onChange={(value) => props.onScope(value as Research.Scope)}>
            <VxsMenuHeading>{language.t("vxs.composer.research.sources")}</VxsMenuHeading>
            <For each={SCOPES}>
              {(option) => <ChipMenuRadioItem value={option.value}>{option.label}</ChipMenuRadioItem>}
            </For>
          </VxsMenuRadioGroup>
        </VxsMenuContent>
      </VxsMenu>
      <VxsTooltip label={language.t("vxs.composer.research.capTip")} placement="top">
        <span data-slot="pill" data-static="true">
          {props.cap}
        </span>
      </VxsTooltip>
    </div>
  )
}

/** Covers the box while a file is dragged over the window: a picture for files to attach, a link for an @mention. */
export function SignatureDropOverlay(props: { type: "image" | "@mention" | null; label: string }) {
  return (
    <Show when={props.type !== null}>
      <div data-slot="drop">
        <Show
          when={props.type === "@mention"}
          fallback={
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
              <circle cx="8.75" cy="10" r="1.5" />
              <path d="M20.5 15.5l-4.5-4.5-7.5 8" />
            </svg>
          }
        >
          <VxsIcon name="link" size={24} />
        </Show>
        <span>{props.label}</span>
      </div>
    </Show>
  )
}
