// What a session at work uses, as a sign on its row in Live (Browser-A board): a globe while it is in the browser, the
// pointer while the computer agent works. It reads the messages the app already holds, so a session nobody opened has none.
import { createMemo } from "solid-js"
import { useServerSync } from "@/context/server-sync"
import { provideLiveMarks, type LiveMark } from "../data/live-marks"
import { defineFeed } from "../registry/feeds"

const SIGNS: Record<string, LiveMark["kind"]> = { browser: "web", computer: "hands" }

export default defineFeed({
  id: "tools",
  run() {
    const serverSync = useServerSync()
    const marks = createMemo(() => {
      const data = serverSync().session.data
      return Object.fromEntries(
        Object.keys(data.session_status).flatMap((id): [string, LiveMark][] => {
          if (!data.session_working(id)) return []
          const messages = data.message[id] ?? []
          const last = messages
            .slice(messages.findLastIndex((message) => message.role === "user") + 1)
            .flatMap((message) => data.part[message.id] ?? [])
            .findLast((part) => part.type === "tool")
          const kind = last?.type === "tool" ? SIGNS[last.tool] : undefined
          return kind ? [[id, { kind }]] : []
        }),
      )
    })
    provideLiveMarks(marks)
  },
})
