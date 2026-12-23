// Feeds: facts that must load while their screen is closed (the next automation run, what On-call is doing). One file
// per feed in signature/feeds/<id>.feed.ts. `run` is called once per window, inside the frame, while the switch is on:
// it may use hooks, provideSidebarFacts(), provideLiveSource() and provideLiveMarks(), and cleans up with onCleanup().
import { collect } from "./common"
import type { FrameContext } from "./context"

export type FeedDefinition = {
  id: string
  run(ctx: FrameContext): void
}

export function defineFeed(def: FeedDefinition): FeedDefinition {
  return def
}

export type FeedRegistry = ReturnType<typeof createFeedRegistry>

export function createFeedRegistry(defs: readonly FeedDefinition[]) {
  const list = collect("feed", defs)
  return { list: () => list }
}
