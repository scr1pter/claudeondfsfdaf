// What a card or a row can do besides opening its agent: "Review & merge" and Remove, for the agents today's sidebar row
// offers them for (`bridge.workspaceItems`). The board draws no menu, so its button shows only under the pointer, with
// the focus, or while the menu is open.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { VxsMenu, VxsMenuContent, VxsMenuItem, VxsMenuTrigger } from "@vectordevai/ui/signature/recipes/menu"
import { Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { useShellBridge } from "../../frame/shell-bridge"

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
 * when the board moves its cards, and it asks again whether the agent can be removed at the moment of the answer.
 */
export function RemoveDialog(props: { id: string; name: string; onClose: () => void; onRemoved: () => void }) {
  const language = useLanguage()
  const bridge = useShellBridge()
  const removable = () => bridge.workspaceItems().find((item) => item.id === props.id)?.removable === true
  const record = () => bridge.parallelRecords().find((item) => item.id === props.id)
  const shared = () => Boolean(record()?.teamId) || record()?.isolatedPath === record()?.sourcePath
  const text = () => {
    if (!removable()) return language.t("vxs.agents.remove.blocked")
    if (shared()) return language.t("vxs.agents.remove.shared")
    const count = record()?.changedFilesCount ?? 0
    const lost =
      count === 1
        ? language.t("vxs.agents.remove.unmerged.one")
        : language.t("vxs.agents.remove.unmerged.other", { count })
    return [count ? lost : "", language.t("vxs.agents.remove.text")].filter(Boolean).join(" ")
  }
  const remove = async () => {
    if (!removable()) return
    const id = props.id
    const done = props.onRemoved
    props.onClose()
    // A failure says so in a toast and leaves the agent where it is.
    await bridge.workspaces.remove(id)
    done()
  }
  return (
    <VxsDialog open alert width={480} onOpenChange={(open) => !open && props.onClose()}>
      <VxsDialogHeader title={language.t("vxs.agents.remove", { name: props.name })} description={text()} />
      <VxsDialogFooter>
        <VxsButton kind="secondary" data-vxs-safe onClick={props.onClose}>
          {language.t("common.cancel")}
        </VxsButton>
        <VxsButton kind="primary" disabled={!removable()} onClick={() => void remove()}>
          {language.t("vxs.agents.remove.confirm")}
        </VxsButton>
      </VxsDialogFooter>
    </VxsDialog>
  )
}
