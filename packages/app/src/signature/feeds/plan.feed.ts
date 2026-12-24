// The plans that wait for the person, in every repository of the selected server: "Plan ready for you" on their rows,
// and in Live as something that needs them. It reads the engine's own summary, so no messages are loaded for it.
import { createMemo } from "solid-js"
import { useLayout } from "@/context/layout"
import { useServerSync } from "@/context/server-sync"
import { roots } from "@/pages/layout/helpers"
import { legacySessionHref } from "@/utils/session-route"
import { provideLiveSource } from "../data/live-items"
import { provideLiveMarks } from "../data/live-marks"
import { defineFeed } from "../registry/feeds"
import { planSummary } from "../screens/plan/use-plan"

export default defineFeed({
  id: "plan",
  run(ctx) {
    const layout = useLayout()
    const serverSync = useServerSync()
    const ready = createMemo(() => {
      const sync = serverSync()
      return layout.projects.list().flatMap((project) =>
        [project.worktree, ...(project.sandboxes ?? [])].flatMap((directory) => {
          const [store] = sync.child(directory, { bootstrap: false })
          return roots({ session: store.session, path: { ...store.path, directory } }).filter((session) => {
            // A turn that answers a question about the plan shows as working. Once it ended without a new plan, the
            // one it was about waits again.
            const plan = planSummary(session.metadata)
            return (
              (plan?.state === "ready" || (plan?.state === "drafting" && !!plan.version)) &&
              !sync.session.data.session_working(session.id)
            )
          })
        }),
      )
    })
    provideLiveSource(() =>
      ready().map((session) => ({
        key: session.id,
        title: session.title,
        state: "needs",
        created: session.time.created,
        updated: session.time.updated ?? session.time.created,
        href: legacySessionHref(session.directory, session.id),
        session: session.id,
      })),
    )
    provideLiveMarks(() =>
      Object.fromEntries(ready().map((session) => [session.id, { line2: ctx.t("vxs.plan.live") }])),
    )
  },
})
