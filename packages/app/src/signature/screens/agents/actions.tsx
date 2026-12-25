// What a card or a row can do besides opening its agent: "Review & merge" and Remove, for the agents today's sidebar row
// offers them for (`bridge.workspaceItems`). The board draws no menu, so its button shows only under the pointer, with
// the focus, or while the menu is open.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { VxsMenu, VxsMenuContent, VxsMenuItem, VxsMenuTrigger } from "@vectordevai/ui/signature/recipes/menu"
import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { useShellBridge } from "../../frame/shell-bridge"

/** Also a merged agent whose folder the merge had to keep: nothing else in the redesign leads to that folder. */
export const canRemove = (bridge: ReturnType<typeof useShellBridge>, id: string) =>
  bridge.workspaceItems().some((item) => item.id === id && item.removable) ||
  bridge.parallelRecords().some((record) => record.id === id && record.folderKept)

export function AgentMenu(props: { id: string; name: string; onReview?: () => void; onRemove?: () => void }) {
  const language = useLanguage()
  // The menu closes and gives the focus back first: what opens next remembers the button, not a row that is gone.
  const next: { run?: () => void } = {}
  return (
    <VxsMenu placement="bottom-end">
      <VxsMenuTrigger
        as={VxsIconButton}
        data-vxs-agents="menu"
        data-agent-menu={props.id}
        name="more"
        size={24}
        label={language.t("vxs.agents.menu", { name: props.name })}
      />
      <VxsMenuContent
        width={180}
        label={language.t("vxs.agents.menu", { name: props.name })}
        onCloseAutoFocus={(event: Event) => {
          const run = next.run
          next.run = undefined
          if (!run) return
          event.preventDefault()
          document.querySelector<HTMLElement>(`[data-agent-menu="${CSS.escape(props.id)}"]`)?.focus()
          run()
        }}
      >
        <Show when={props.onReview}>
          {(review) => (
            <VxsMenuItem onSelect={() => (next.run = review())}>{language.t("vxs.agents.menu.review")}</VxsMenuItem>
          )}
        </Show>
        <Show when={props.onRemove}>
          {(remove) => (
            <VxsMenuItem danger onSelect={() => (next.run = remove())}>
              {language.t("vxs.agents.menu.remove")}
            </VxsMenuItem>
          )}
        </Show>
      </VxsMenuContent>
    </VxsMenu>
  )
}

/**
 * The second question before an agent's copy is deleted. The screen holds it, by id, so it stays about the same agent
 * when the board moves its cards. The desktop counts changed files only when a workspace is read, so it is read when
 * the question opens and again at the answer: changes that turn up make it "needs review", which can't be removed.
 */
export function RemoveDialog(props: { id: string; name: string; onClose: () => void; onRemoved: () => void }) {
  const language = useLanguage()
  const bridge = useShellBridge()
  const [check, setCheck] = createSignal<"reading" | "read" | "failed">("reading")
  const [busy, setBusy] = createSignal(false)
  // What the desktop asked instead of removing, such as the ignored files that would go. It takes only the text back.
  const [question, setQuestion] = createSignal<string>()
  let settle: ReturnType<typeof setTimeout> | undefined
  let gone = false
  onCleanup(() => {
    gone = true
    clearTimeout(settle)
  })
  const read = () =>
    bridge.workspaces.refresh(props.id).then(
      (done) => (done ? "read" : "failed"),
      () => "failed" as const,
    )
  onMount(() => void read().then(setCheck))
  const item = () => bridge.workspaceItems().find((item) => item.id === props.id)
  const removable = () => canRemove(bridge, props.id)
  const record = () => bridge.parallelRecords().find((item) => item.id === props.id)
  // Its folder stays when it is the person's own, or while someone else still has work in it or files kept there.
  const shared = () => {
    const current = record()
    if (!current) return false
    if ([current.sourcePath, current.openedPath].includes(current.isolatedPath)) return true
    return bridge
      .parallelRecords()
      .some(
        (item) =>
          item.id !== current.id && item.isolatedPath === current.isolatedPath && item.mergeState !== "discarded",
      )
  }
  const count = () => record()?.changedFilesCount ?? 0
  const finding = () => {
    if (question()) return question()
    // It just left the list.
    if (busy() && !record()) return undefined
    if (check() === "reading" || busy()) return language.t("vxs.agents.remove.checking")
    if (!removable() && item() && ["needs review", "complete"].includes(record()?.status ?? "") && count())
      return count() === 1
        ? language.t("vxs.agents.remove.review.one")
        : language.t("vxs.agents.remove.review.other", { count: count() })
    if (!removable()) return language.t("vxs.agents.remove.blocked")
    if (check() === "failed") return language.t("vxs.agents.remove.unknown")
    // What it changed is merged; only its folder is left.
    if (!count() || record()?.folderKept) return undefined
    return count() === 1
      ? language.t("vxs.agents.remove.unmerged.one")
      : language.t("vxs.agents.remove.unmerged.other", { count: count() })
  }
  const remove = async () => {
    if (busy() || !removable()) return
    const id = props.id
    const asked = question()
    const done = props.onRemoved
    const warned = check()
    setBusy(true)
    const now = await read()
    // Cancelled while it looked: nothing is removed.
    if (gone) return
    setCheck(now)
    // What this last look found was not in the question that was answered: ask again with it.
    if (!removable() || (now === "failed" && warned !== "failed")) {
      setQuestion(undefined)
      setBusy(false)
      return
    }
    bridge.workspaces.clearError()
    await bridge.workspaces.remove(id, asked)
    const error = bridge.workspaces.error()
    bridge.workspaces.clearError()
    setQuestion(error || undefined)
    // The second click of a double click is no answer to a question that came up between the two.
    if (error) {
      settle = setTimeout(() => setBusy(false), 400)
      return
    }
    if (!gone) props.onClose()
    done()
  }
  return (
    <VxsDialog open alert width={480} onOpenChange={(open) => !open && props.onClose()}>
      <VxsDialogHeader
        title={language.t("vxs.agents.remove", { name: props.name })}
        description={language.t(shared() && !question() ? "vxs.agents.remove.shared" : "vxs.agents.remove.text")}
      />
      <VxsDialogBody>
        <p data-vxs-agents="finding" role="status">
          {finding()}
        </p>
      </VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton kind="secondary" data-vxs-safe onClick={props.onClose}>
          {language.t("common.cancel")}
        </VxsButton>
        <VxsButton kind="primary" disabled={check() === "reading" || !removable()} onClick={() => void remove()}>
          {language.t("vxs.agents.remove.confirm")}
        </VxsButton>
      </VxsDialogFooter>
    </VxsDialog>
  )
}
