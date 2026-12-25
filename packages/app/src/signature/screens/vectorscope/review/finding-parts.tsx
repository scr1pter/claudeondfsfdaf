// The parts of a finding that its card on a review (finding.tsx) and its card in the conversation (chat-finding.tsx)
// have in common.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuGroup,
  VxsMenuHeading,
  VxsMenuItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { For, Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { REMEMBER_COPY, type ReviewFindingView } from "@/features/pull-requests/ai-review"
import { DISMISS_REASONS, REMEMBER, type FixStatus } from "@/features/pull-requests/finding-actions"
import { oneClick, oneKey } from "@/utils/one-press"
import { ChatComment, ChatWand, Check, Comment, Orbit, Rules, Wand, Workspace } from "../icons"

/** Text a reviewer wrote, with its `code` set apart. */
export function Ticked(props: { text: string }) {
  return (
    <For each={props.text.split("`")}>
      {(part, index) =>
        index() % 2 ? (
          <code data-vxs-part="vr-code">{part}</code>
        ) : (
          <Show when={part}>{(text) => <span>{text()}</span>}</Show>
        )
      }
    </For>
  )
}

/** The suggested change, against the lines it replaces where they are known. */
export function Suggestion(props: { fix: NonNullable<ReviewFindingView["fix"]> }) {
  const language = useLanguage()
  return (
    <div data-vxs-part="vr-suggestion">
      <div>{language.t("vxs.vectorscope.finding.suggestion")}</div>
      <div role="region" aria-label={language.t("vxs.vectorscope.finding.suggestion")} tabindex="0">
        <For each={props.fix.removed}>{(line) => <div data-del="">−{line}</div>}</For>
        <For each={props.fix.added}>{(line) => <div data-add="">+{line}</div>}</For>
      </div>
    </div>
  )
}

/**
 * The card changes its shape, so the button that was pressed is gone: the keyboard goes on from the one in its place,
 * or from `gone` when the whole card went. A person who has gone on to something else by then stays there. The screen's
 * own pane is no such place: it takes a keyboard that has nowhere to go, and can be a moment sooner.
 */
export function followFinding(card: () => HTMLElement | undefined, part: string, gone?: () => HTMLElement | null) {
  requestAnimationFrame(() => {
    const at = document.activeElement
    const kept = at && at !== document.body && !at.matches('[data-vxs-part="vs-pane"]') && !at.closest('[role="menu"]')
    if (kept && !card()?.contains(at)) return
    const next = card()?.isConnected ? card()!.querySelector<HTMLElement>(`[data-vxs-part="${part}"]`) : gone?.()
    next?.focus({ preventScroll: true })
  })
}

/** What can be done with a finding. Each part is there only where today's rules allow it. */
export function FindingActionRow(props: {
  /** The review read uncommitted changes, not a pull request. */
  changes: boolean
  /** Under a review's row in the conversation. */
  chat?: boolean
  apply: FixStatus | "idle" | undefined
  onApply: () => void
  /** "off": there, but not for this finding. */
  ask: "on" | "off" | undefined
  /** The box it opens: its id while it is open for this finding, else "closed". Without it, pressing sends at once. */
  askBox?: string
  onAsk: () => void
  onWorkspace: (() => void) | undefined
  /** "Don't flag this again" can save its rule. */
  remember: boolean
  onDismiss: (reason: string) => void
}) {
  const language = useLanguage()
  return (
    <>
      <Show when={props.apply === "changed" || props.apply === "failed"}>
        <p data-vxs-part="vr-apply-note" role="status">
          {language.t(
            props.apply === "changed" ? "vxs.vectorscope.finding.moved" : "vxs.vectorscope.finding.applyFailed",
          )}
        </p>
      </Show>
      <div data-vxs-part="vr-actions">
        <Show when={props.apply}>
          {(status) => (
            <>
              <VxsButton
                kind={status() === "applied" ? "secondary" : "primary"}
                data-vxs-part="vr-apply"
                data-status={status()}
                aria-disabled={status() === "applying" || status() === "applied" ? "true" : undefined}
                title={language.t("vxs.vectorscope.finding.apply.tip")}
                onClick={props.onApply}
              >
                <Switch fallback={props.chat ? <ChatWand /> : <Wand />}>
                  <Match when={status() === "applying"}>
                    <Orbit />
                  </Match>
                  <Match when={status() === "applied"}>
                    <Check size={12} stroke={2.25} />
                  </Match>
                </Switch>
                {language.t(
                  status() === "applying"
                    ? "vxs.vectorscope.finding.applying"
                    : status() === "applied"
                      ? "vxs.vectorscope.finding.applied"
                      : "vxs.vectorscope.finding.apply",
                )}
              </VxsButton>
              <Show when={status() === "applied"}>
                <span data-vxs-part="vs-note" data-applied role="status">
                  {language.t("vxs.vectorscope.finding.applied.note")}
                </span>
              </Show>
            </>
          )}
        </Show>
        <Show when={props.ask}>
          {(can) => (
            <VxsButton
              data-vxs-part="vr-ask"
              aria-disabled={can() === "off" ? "true" : undefined}
              aria-expanded={props.askBox && can() === "on" ? props.askBox !== "closed" : undefined}
              aria-controls={props.askBox && props.askBox !== "closed" ? props.askBox : undefined}
              title={language.t(
                can() === "off" ? "vxs.vectorscope.finding.ask.off" : "vxs.vectorscope.finding.ask.tip",
              )}
              onKeyDown={oneKey}
              onClick={oneClick(() => {
                if (can() === "on") props.onAsk()
              })}
            >
              {props.chat ? <ChatComment /> : <Comment />}
              {language.t("vxs.vectorscope.finding.ask")}
            </VxsButton>
          )}
        </Show>
        <Show when={props.onWorkspace}>
          <VxsButton
            data-vxs-part="vr-workspace"
            title={language.t("vxs.vectorscope.finding.workspace.tip")}
            onClick={() => props.onWorkspace?.()}
          >
            <Workspace />
            {language.t("vxs.vectorscope.finding.workspace")}
          </VxsButton>
        </Show>
        <span data-vxs-part="vs-gap" />
        <VxsMenu placement="top-end" modal={false}>
          <VxsMenuTrigger as={VxsButton} kind="ghost" data-vxs-part="vr-dismiss">
            {language.t("vxs.vectorscope.finding.dismiss")}
          </VxsMenuTrigger>
          <VxsMenuContent
            width={240}
            label={language.t("vxs.vectorscope.finding.dismiss.menu")}
            data-vxs-vectorscope-surface
            data-vxs-part="vr-dismiss-menu"
          >
            <VxsMenuGroup>
              <VxsMenuHeading>
                {language.t(
                  props.changes
                    ? "vxs.vectorscope.finding.dismiss.note.changes"
                    : "vxs.vectorscope.finding.dismiss.note",
                )}
              </VxsMenuHeading>
              <For each={[...DISMISS_REASONS, props.changes ? "Won't fix now" : "Won't fix in this pull request"]}>
                {(why) => <VxsMenuItem onSelect={() => props.onDismiss(why)}>{why}</VxsMenuItem>}
              </For>
            </VxsMenuGroup>
            <Show when={props.remember}>
              <VxsMenuSeparator />
              <VxsMenuItem data-lines="" icon={<Rules size={14} />} onSelect={() => props.onDismiss(REMEMBER)}>
                <span>{REMEMBER}</span>
                <span>{REMEMBER_COPY.hint}</span>
              </VxsMenuItem>
            </Show>
          </VxsMenuContent>
        </VxsMenu>
      </div>
    </>
  )
}
