// Today's Connected tools list and its review settings, under the link row until the Connections place is built. Remove
// it with that place. Settings covers the session, so the list is the last used repository's and a finding has no Fix here.
import "@/components/settings-v2/settings-v2.css"
import { useRunningWork } from "@/components/settings-v2/use-running-work"
import { nothingRunning } from "@/components/settings-v2/subagent-switches"
import { useServerSync } from "@/context/server-sync"
import { ConnectedTools } from "@/features/connect/connected-tools"
import { useFrameContext } from "../../frame/frame-context"
import { useStopWorkQuestion } from "./stop-work"

export default function ConnectedToolsToday(props: { directory?: string }) {
  const ctx = useFrameContext()
  const serverSync = useServerSync()
  const running = useRunningWork({ settled: true })
  const question = useStopWorkQuestion()
  return (
    <div data-vxs-connected-tools="">
      <ConnectedTools
        directory={props.directory}
        config={serverSync().globalConfig()}
        confirm={(title, apply) =>
          void running.currentWork().then((work) => {
            if (nothingRunning(work)) return apply()
            question.ask({ work, title, confirm: ctx.t("vxs.settings.playbooks.confirm"), onConfirm: apply })
          })
        }
        save={(patch) =>
          serverSync()
            .updateConfig(patch)
            .then(() => undefined)
        }
      />
      {question.dialog()}
    </div>
  )
}
