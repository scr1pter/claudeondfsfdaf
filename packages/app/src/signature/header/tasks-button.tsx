// The header's Tasks toggle (FRAME 4.6): the tool button recipe with the count of subagents still running. It keeps
// what today's button gives the Tasks pane and the tests (features/background-tasks/background-tasks-button.tsx): the
// [data-vector-bg-tasks-launch] hook, aria-controls and the Hands dot.
import { Hands } from "@vectordevai/schema/hands"
import { VxsBadge } from "@vectordevai/ui/signature/recipes/badge"
import { VxsChip } from "@vectordevai/ui/signature/recipes/chip"
import { Show } from "solid-js"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { BACKGROUND_TASKS_COMMAND, backgroundTasksPane } from "@/features/background-tasks/background-tasks-state"
import { cardModel } from "@/features/background-tasks/computer-card-model"
import { useBackgroundTasks } from "@/features/background-tasks/use-background-tasks"
import { useComputerState } from "@/features/computer/use-computer-state"

export function TasksButton() {
  const tasks = useBackgroundTasks()
  const command = useCommand()
  const language = useLanguage()
  const computer = useComputerState()
  const count = () => tasks?.runningCount() ?? 0
  const waiting = () => tasks?.waitingCount() ?? 0
  // The same rule as the pinned card, so the dot always leads to a card and its words follow the card's status.
  const hands = () => {
    const card = cardModel(computer?.state(), tasks?.rootID())
    if (!card?.dot) return
    if (card.status === "computer.status.needsYou")
      return language.t("vxs.header.tasks.handsNeeds", { name: Hands.NAME })
    if (card.status === "computer.status.paused")
      return language.t("vxs.header.tasks.handsPaused", { name: Hands.NAME })
    return language.t("vxs.header.tasks.handsWorking", { name: Hands.NAME })
  }
  const label = () =>
    [
      waiting() > 0
        ? language.t("vxs.header.tasks.titleWaiting", { count: count(), waiting: waiting() })
        : count() > 0
          ? language.t("vxs.header.tasks.titleRunning", { count: count() })
          : language.t("vxs.header.tasks.title"),
      hands(),
    ]
      .filter(Boolean)
      .join(", ")

  return (
    <Show when={tasks?.rootID()}>
      <VxsChip
        kind="tool"
        icon="task"
        data-vector-session-tool
        data-vector-bg-tasks-launch
        data-vxs-tool="tasks"
        data-waiting={waiting() > 0 ? "true" : undefined}
        data-computer={hands() ? "true" : undefined}
        aria-label={label()}
        aria-pressed={backgroundTasksPane.opened()}
        aria-expanded={backgroundTasksPane.opened()}
        aria-controls="vector-bg-tasks"
        title={[label(), command.keybind(BACKGROUND_TASKS_COMMAND)].filter(Boolean).join("  ")}
        onClick={() => backgroundTasksPane.toggle()}
        trailing={
          <>
            <Show when={count() > 0}>
              <VxsBadge
                tone={waiting() > 0 ? "needs" : "accent"}
                data-vector-session-count
                aria-label={language.t("vxs.header.tasks.badge", { count: count() })}
              >
                {count()}
              </VxsBadge>
            </Show>
            <Show when={hands()}>
              <span class="vector-bg-tasks-computer-dot" data-computer-dot aria-hidden="true" />
            </Show>
          </>
        }
      >
        {language.t("vxs.header.tasks")}
      </VxsChip>
    </Show>
  )
}
