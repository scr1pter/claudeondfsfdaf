// The switches for General subagents and the specialists, and the question before a save stops running work: shared by
// today's Agents page and the Signature one, which draw the question in their own dialogs.
import { onCleanup } from "solid-js"
import { GENERAL_SUBAGENT_ID, SUBAGENT_IDENTITIES } from "@vectordevai/session-ui/subagent-identity"
import { useLanguage } from "@/context/language"
import { useServerSync } from "@/context/server-sync"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import {
  SPECIALIST_IDS,
  agentEnabled,
  createAgentSwitchSaver,
  nothingRunning,
  type RunningWork,
} from "./subagent-switches"

export type StopWorkQuestion = {
  title: string
  work: RunningWork
  /** The confirm button's label. */
  confirm: string
  onConfirm: () => void
}

export function useAgentSwitches(props: {
  currentWork: () => Promise<RunningWork>
  ask: (question: StopWorkQuestion) => void
}) {
  const serverSync = useServerSync()
  const language = useLanguage()
  // The saved values are the engine's global config, as server sync holds
  // it: a save writes its result there before it resolves. Unlike
  // serverSync().data.config, which is {} until the config arrives and so
  // reads as "on", it says whether the saved value is actually known.
  const loaded = () => serverSync().globalConfig() !== undefined
  const saver = createAgentSwitchSaver({
    saved: (id) => agentEnabled(serverSync().globalConfig() ?? {}, id),
    save: (patch) => serverSync().updateConfig(patch),
    onError: (error, ids) =>
      showToast({
        variant: "error",
        title: "Could not save your change",
        description: `${switchNames(ids)} ${ids.length === 1 ? "is" : "are"} back to the saved setting. ${formatServerError(error, language.t)}`,
      }),
  })
  // Closing Settings right after a flip still saves it.
  onCleanup(() => void saver.flush())

  const anySpecialist = () => SPECIALIST_IDS.some((id) => saver.enabled(id))
  const flip = (ids: readonly string[], enable: boolean, title: string) => {
    if (ids.every((id) => saver.enabled(id) === enable)) return
    const apply = () => saver.pick(Object.fromEntries(ids.map((id) => [id, enable])))
    // Flipping back before the save goes out saves nothing, so nothing stops.
    if (ids.every((id) => saver.committed(id) === enable)) return apply()
    void props.currentWork().then((work) => {
      if (nothingRunning(work)) return apply()
      props.ask({ work, title, confirm: enable ? "Turn on anyway" : "Turn off anyway", onConfirm: apply })
    })
  }
  // Every other save on this page (limits, workflows) also reloads the engine, so it asks the same way first (B.11).
  const confirmSave = (title: string, apply: () => void) => {
    void props.currentWork().then((work) => {
      if (nothingRunning(work)) return apply()
      props.ask({ work, title, confirm: "Save anyway", onConfirm: apply })
    })
  }
  return { loaded, saver, anySpecialist, flip, confirmSave }
}

// The switches' names for a failed save's message: "General subagents", or a
// specialist's own name, joined as "Review, Test and Debug".
function switchNames(ids: readonly string[]) {
  const names = ids.map((id) =>
    id === GENERAL_SUBAGENT_ID ? "General subagents" : (SUBAGENT_IDENTITIES[id]?.name ?? id),
  )
  if (names.length <= 1) return names.join("")
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
}
