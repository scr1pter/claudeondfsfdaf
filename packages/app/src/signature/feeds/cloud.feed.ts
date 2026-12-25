// The cloud computer's runs in Live: the ones the sidebar's host row counts, from the same shared reading. Watching one
// sends nothing new, so it stays possible with zero data retention on.
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { ServerConnection, useServer } from "@/context/server"
import { chatOf, loadHostedLinks } from "@/features/cloud/hosted/hosted-link"
import { decodeJobs, hostedErrorText } from "@/features/cloud/hosted/hosted-model"
import { sessionHref } from "@/utils/session-route"
import { showToast } from "@/utils/toast"
import { useCloudHost } from "../data/cloud-host"
import { provideLiveSource, type LiveSource } from "../data/live-items"
import { openDoor } from "../frame/doors"
import { defineFeed } from "../registry/feeds"

export default defineFeed({
  id: "cloud",
  run() {
    const hosted = usePlatform().hosted
    if (!hosted) return
    loadHostedLinks()
    const global = useGlobal()
    const language = useLanguage()
    const server = useServer()
    const cloud = useCloudHost()
    // Another computer started it, or it is a job for the morning. The dialog lists only the jobs, so any other run
    // shows its own screen, as Watch in Connections does.
    const show = async (run: string) => {
      const answer = await hosted.request({ kind: "jobs" }).catch(() => undefined)
      const jobs = answer?.ok ? decodeJobs(answer.body)?.jobs : undefined
      if (jobs?.some((job) => job.session === run)) return openDoor("cloud-jobs")
      const shown = await hosted.liveView({ id: run, mode: "view" }).catch(() => undefined)
      if (shown?.ok) return
      showToast({
        variant: "error",
        title: language.t("vxs.connections.failed"),
        description: hostedErrorText(shown),
      })
    }
    provideLiveSource(() =>
      cloud.runs().map((run): LiveSource => {
        const facts = {
          key: run.id,
          title: run.title || language.t("vxs.tree.host.cloud"),
          state: run.handoff ? ("needs" as const) : ("running" as const),
          kind: "cloud" as const,
          created: run.createdAt,
          updated: run.runningAt ?? run.createdAt,
        }
        const chat = chatOf(run.id)
        // Its server may have been taken out of the app since.
        const known = global.servers.list().find((item) => ServerConnection.key(item) === chat?.server)
        if (!chat || !known) return { ...facts, open: () => void show(run.id) }
        const href = sessionHref(ServerConnection.key(known), chat.session)
        const here = server.current && ServerConnection.key(server.current) === ServerConnection.key(known)
        return here ? { ...facts, key: chat.session, href, session: chat.session } : { ...facts, href }
      }),
    )
  },
})
